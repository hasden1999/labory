const { autoUpdater } = require('electron-updater');
const { app, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { execFile } = require('child_process');
const { writeFileAtomicDurable, assertSufficientSpaceForBackup } = require('./desktopFsGuard');

const ROLLOUT_MANIFEST_URL = 'https://github.com/hasden1999/lab-releases/releases/latest/download/latest.json';
const TRUSTED_RELEASE_URL_PREFIX = 'https://github.com/hasden1999/lab-releases/releases/';
const MAX_UPDATER_LOG_BYTES = 5 * 1024 * 1024;
const MAX_PATCH_SIZE_BYTES = 40 * 1024 * 1024;

function isValidSha256Hex(val) {
  return typeof val === 'string' && /^[0-9a-f]{64}$/i.test(val.trim());
}

/**
 * Pure policy evaluator deciding whether a client can safely use the lightweight
 * NSIS Patch Installer (~4-8 MB) instead of the full Setup installer (~131 MB).
 * Fails closed to `{ eligible: false }` (automatic full-installer fallback) on ANY mismatch.
 */
function resolveLightweightPatchPlan({
  channel = 'stable',
  currentVersion = '',
  targetVersion = '',
  isLegacy = false,
  isWin7X64 = false,
  isLanClient = false,
  localBaseRuntimeHash = null,
  manifest = null,
} = {}) {
  if (isLegacy || isWin7X64 || isLanClient) {
    return { eligible: false, reason: 'profile_excluded' };
  }
  if (channel !== 'stable' && channel !== 'beta') {
    return { eligible: false, reason: 'channel_excluded' };
  }
  if (!manifest || typeof manifest !== 'object') {
    return { eligible: false, reason: 'manifest_unavailable' };
  }

  // Instant kill-switch in latest.json (`rollout.patchEnabled === false` or per-channel override)
  const rollout = manifest.rollout;
  if (rollout && typeof rollout === 'object') {
    if (rollout.patchEnabled === false) {
      return { eligible: false, reason: 'patch_globally_disabled' };
    }
    if (rollout[channel] && rollout[channel].patchEnabled === false) {
      return { eligible: false, reason: 'patch_channel_disabled' };
    }
  }

  const patch =
    channel === 'beta' && manifest.betaPatch && typeof manifest.betaPatch === 'object'
      ? manifest.betaPatch
      : manifest.modern && manifest.modern.patch && typeof manifest.modern.patch === 'object'
        ? manifest.modern.patch
        : null;
  if (!patch) {
    return { eligible: false, reason: 'no_patch_published' };
  }

  const cleanTarget = String(targetVersion || '').trim().replace(/^v/i, '');
  const cleanPatchVer = String(patch.version || '').trim().replace(/^v/i, '');
  const cleanCurrent = String(currentVersion || '').trim().replace(/^v/i, '');

  if (!cleanPatchVer || (cleanTarget && cleanPatchVer !== cleanTarget)) {
    return { eligible: false, reason: 'patch_version_mismatch' };
  }
  if (cleanCurrent && compareSemver(cleanPatchVer, cleanCurrent) <= 0) {
    return { eligible: false, reason: 'already_up_to_date' };
  }
  if (patch.minShellVersion && cleanCurrent && compareSemver(cleanCurrent, String(patch.minShellVersion)) < 0) {
    return { eligible: false, reason: 'min_shell_version_unmet' };
  }

  if (!isValidSha256Hex(localBaseRuntimeHash) || !isValidSha256Hex(patch.requiredBaseRuntimeHash)) {
    return { eligible: false, reason: 'missing_base_runtime_hash' };
  }
  if (localBaseRuntimeHash.trim().toLowerCase() !== patch.requiredBaseRuntimeHash.trim().toLowerCase()) {
    return { eligible: false, reason: 'base_runtime_hash_mismatch' };
  }

  const patchUrl = String(patch.url || patch.downloadUrl || '').trim();
  if (!patchUrl.startsWith(TRUSTED_RELEASE_URL_PREFIX) || !/\.exe$/i.test(patchUrl)) {
    return { eligible: false, reason: 'untrusted_patch_url' };
  }
  if (!isValidSha256Hex(patch.sha256)) {
    return { eligible: false, reason: 'invalid_patch_sha256' };
  }
  const sizeBytes = Number(patch.sizeBytes || 0);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_PATCH_SIZE_BYTES) {
    return { eligible: false, reason: 'invalid_patch_size' };
  }

  return {
    eligible: true,
    reason: 'matched',
    patch: {
      version: cleanPatchVer,
      filename: String(patch.filename || `Labryo.LIMS.Patch.${cleanPatchVer}.exe`).trim(),
      url: patchUrl,
      sha256: patch.sha256.trim().toLowerCase(),
      sizeBytes,
      requiredBaseRuntimeHash: patch.requiredBaseRuntimeHash.trim().toLowerCase(),
      minShellVersion: patch.minShellVersion ? String(patch.minShellVersion).trim() : null,
    },
  };
}

function hashFileSha256Sync(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(256 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function downloadFileWithSha256(url, destPath, expectedSha256, { onProgress, timeoutMs = 120000, maxRedirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const partPath = `${destPath}.part`;
    const cleanupPart = () => {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {}
    };

    const requestUrl = (currentUrl, redirectsLeft) => {
      let parsed;
      try {
        parsed = new URL(currentUrl);
      } catch (err) {
        cleanupPart();
        return reject(new Error(`Invalid patch URL: ${err.message}`));
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        cleanupPart();
        return reject(new Error(`Unsupported protocol for patch download: ${parsed.protocol}`));
      }
      // Allow http ONLY for loopback unit-test servers; production redirects MUST stay https:
      if (parsed.protocol === 'http:' && parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        cleanupPart();
        return reject(new Error('Refusing non-HTTPS patch download URL'));
      }

      const clientMod = parsed.protocol === 'https:' ? https : require('http');
      const req = clientMod.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: parsed.pathname + parsed.search,
          method: 'GET',
          headers: {
            'User-Agent': 'Labryo-LIMS-PatchUpdater',
            Accept: 'application/octet-stream',
          },
          timeout: timeoutMs,
        },
        (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
            res.resume();
            const nextUrl = new URL(res.headers.location, currentUrl).toString();
            return requestUrl(nextUrl, redirectsLeft - 1);
          }
          if (res.statusCode !== 200) {
            res.resume();
            cleanupPart();
            return reject(new Error(`Patch download returned HTTP ${res.statusCode}`));
          }

          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          const totalBytes = Number(res.headers['content-length'] || 0);
          const hash = crypto.createHash('sha256');
          const out = fs.createWriteStream(partPath);
          let transferred = 0;
          const startedAt = Date.now();
          let lastEmit = 0;

          res.on('data', (chunk) => {
            transferred += chunk.length;
            if (transferred > MAX_PATCH_SIZE_BYTES + 1024 * 1024) {
              req.destroy(new Error('Patch download exceeded maximum allowed size'));
              return;
            }
            hash.update(chunk);
            const now = Date.now();
            if (typeof onProgress === 'function' && (now - lastEmit >= 150 || (totalBytes > 0 && transferred >= totalBytes))) {
              lastEmit = now;
              const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
              const bytesPerSecond = Math.round(transferred / elapsedSec);
              const percent = totalBytes > 0 ? Math.min(99.9, (transferred / totalBytes) * 100) : 0;
              onProgress({ percent, bytesPerSecond, transferred, total: totalBytes || transferred });
            }
          });

          out.on('error', (err) => {
            cleanupPart();
            reject(err);
          });

          res.on('error', (err) => {
            out.destroy();
            cleanupPart();
            reject(err);
          });

          out.on('finish', () => {
            const actualSha = hash.digest('hex').toLowerCase();
            if (isValidSha256Hex(expectedSha256) && actualSha !== expectedSha256.trim().toLowerCase()) {
              cleanupPart();
              return reject(new Error(`Patch SHA-256 mismatch (expected ${expectedSha256}, got ${actualSha})`));
            }
            try {
              if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
              fs.renameSync(partPath, destPath);
              resolve({ filePath: destPath, sha256: actualSha, sizeBytes: transferred });
            } catch (err) {
              cleanupPart();
              reject(err);
            }
          });

          res.pipe(out);
        }
      );

      req.on('error', (err) => {
        cleanupPart();
        reject(err);
      });
      req.on('timeout', () => {
        req.destroy(new Error('Patch download timed out'));
      });
      req.end();
    };

    requestUrl(url, maxRedirects);
  });
}

function execFileAsync(file, args, options = {}) {
  return new Promise((resolve) => {
    try {
      execFile(file, args, { windowsHide: true, timeout: 2500, ...options }, (err, stdout, stderr) => {
        resolve({ ok: !err, err, stdout: stdout || '', stderr: stderr || '' });
      });
    } catch (err) {
      resolve({ ok: false, err, stdout: '', stderr: '' });
    }
  });
}

function parseSemverParts(v) {
  const clean = String(v || '').trim().replace(/^v/i, '');
  const [corePart, prePart = ''] = clean.split('-', 2);
  const core = corePart.split('.').map((n) => parseInt(n, 10) || 0);
  const pre = prePart
    ? prePart.split('.').map((seg) => (/^\d+$/.test(seg) ? Number(seg) : seg))
    : [];
  return { core, pre };
}

function compareSemver(v1, v2) {
  if (!v1 || !v2) return 0;
  const p1 = parseSemverParts(v1);
  const p2 = parseSemverParts(v2);
  const maxCore = Math.max(p1.core.length, p2.core.length, 3);
  for (let i = 0; i < maxCore; i++) {
    const num1 = p1.core[i] || 0;
    const num2 = p2.core[i] || 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }
  if (p1.pre.length === 0 && p2.pre.length === 0) return 0;
  if (p1.pre.length === 0) return 1; // stable > prerelease
  if (p2.pre.length === 0) return -1;
  const maxPre = Math.max(p1.pre.length, p2.pre.length);
  for (let i = 0; i < maxPre; i++) {
    const a = p1.pre[i];
    const b = p2.pre[i];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (typeof a === 'number' && typeof b === 'number') {
      if (a > b) return 1;
      if (a < b) return -1;
    } else {
      const sa = String(a);
      const sb = String(b);
      if (sa > sb) return 1;
      if (sa < sb) return -1;
    }
  }
  return 0;
}

function fetchJsonHttps(url, timeoutMs = 3000, maxRedirects = 5) {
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
            'User-Agent': 'Labryo-LIMS-Updater',
            Accept: 'application/json',
            'Cache-Control': 'no-cache',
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
            resolve(fetchJsonHttps(nextUrl, timeoutMs, maxRedirects - 1));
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
        try {
          req.destroy();
        } catch {}
        resolve(null);
      });
      req.end();
    } catch {
      resolve(null);
    }
  });
}

function evaluateRolloutKillSwitch(channel, targetVersion, manifest) {
  if (!manifest || typeof manifest !== 'object') {
    return { blocked: false, reason: null };
  }
  const rollout = manifest.rollout;
  if (!rollout || typeof rollout !== 'object') {
    return { blocked: false, reason: null };
  }

  const normalizedTarget = targetVersion ? String(targetVersion).trim().replace(/^v/i, '') : '';

  if (rollout.globalPaused === true) {
    return {
      blocked: true,
      reason:
        (typeof rollout.message === 'string' && rollout.message.trim()) ||
        'تم إيقاف طرح التحديثات مؤقتاً من فريق الدعم الفني لحماية استقرار المختبرات.',
    };
  }

  const policy = rollout[channel];
  if (!policy || typeof policy !== 'object') {
    return { blocked: false, reason: null };
  }

  if (policy.paused === true) {
    return {
      blocked: true,
      reason:
        (typeof policy.message === 'string' && policy.message.trim()) ||
        `تم إيقاف التحديثات مؤقتاً على قناة (${channel}) من فريق الدعم الفني.`,
    };
  }

  if (normalizedTarget && Array.isArray(policy.blockedVersions)) {
    const blockedSet = new Set(
      policy.blockedVersions.map((v) => String(v || '').trim().replace(/^v/i, '')).filter(Boolean)
    );
    if (blockedSet.has(normalizedTarget)) {
      return {
        blocked: true,
        reason:
          (typeof policy.message === 'string' && policy.message.trim()) ||
          `تم سحب الإصدار (${normalizedTarget}) وإيقاف تثبيته مؤقتاً لضمان سلامة النظام.`,
      };
    }
  }

  return { blocked: false, reason: null };
}

class UpdateService {
  constructor() {
    this.state = {
      status: 'idle', // 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'error'
      currentVersion: app.getVersion(),
      latestVersion: null,
      releaseNotes: null,
      releaseDate: null,
      isCritical: false,
      channel: this.isLegacyProfile() ? 'legacy' : this.isWin7X64Profile() ? 'win7x64' : 'stable',
      progress: {
        percent: 0,
        bytesPerSecond: 0,
        transferred: 0,
        total: 0,
      },
      error: null,
      lastChecked: null,
      loopDetected: false,
      manualDownloadUrl: null,
      rolloutPaused: false,
      rolloutNotice: null,
      updateMode: 'full', // 'full' | 'patch'
      downloadSizeBytes: 0,
    };

    this.checkTimer = null;
    this.isManualCheck = false;
    this.logFile = null;
    this.mainWindow = null;
    this.listeners = new Set();
    this.beforeInstallHandler = null;
    this.backupFailureRecoveryHandler = null;
    this.webPortProvider = null;
    this.backendPidProvider = null;
    this.lanClientModeProvider = null;
    this.rolloutManifestFetcher = null;
    this.localBaseRuntimeHashProvider = null;
    this.patchDownloader = null;
    this.patchLauncher = null;
    this.activePatchPlan = null;
    this.downloadedPatchPath = null;
    this.downloadedPatchSha256 = null;
    this.updateHistory = null;
    this.isLoopLocked = false;
  }

  isLegacyProfile() {
    let appName = '';
    try {
      appName = typeof app?.getName === 'function' ? String(app.getName() || '') : '';
    } catch {}
    return (
      appName.toLowerCase().includes('legacy') ||
      process.env.LABRYO_LEGACY_EDITION === '1' ||
      process.arch === 'ia32'
    );
  }

  isWin7X64Profile() {
    if (this.isLegacyProfile()) return false;
    let appName = '';
    try {
      appName = typeof app?.getName === 'function' ? String(app.getName() || '') : '';
    } catch {}
    return (
      appName.toLowerCase().includes('win7x64') ||
      process.env.LABRYO_WIN7_X64_EDITION === '1' ||
      Boolean(process.versions && process.versions.electron && process.versions.electron.startsWith('22.'))
    );
  }

  buildManualDownloadUrl(targetVersion) {
    const isValidTarget =
      typeof targetVersion === 'string' &&
      /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(targetVersion.trim().replace(/^v/i, ''));
    const safeTarget = isValidTarget ? targetVersion.trim().replace(/^v/i, '') : null;
    if (!safeTarget) {
      return 'https://github.com/hasden1999/lab-releases/releases/latest';
    }
    const useUniversalAsset = this.isLegacyProfile() || this.state.channel === 'legacy';
    const useWin7X64Asset = !useUniversalAsset && (this.isWin7X64Profile() || this.state.channel === 'win7x64');
    const assetName = useUniversalAsset
      ? `Labryo.LIMS.Universal.Setup.${safeTarget}.exe`
      : useWin7X64Asset
        ? `Labryo.LIMS.Win7x64.Setup.${safeTarget}.exe`
        : `Labryo.LIMS.Setup.${safeTarget}.exe`;
    return `https://github.com/hasden1999/lab-releases/releases/download/v${safeTarget}/${assetName}`;
  }

  setBeforeInstallHandler(fn) {
    this.beforeInstallHandler = fn;
  }

  setBackupFailureRecoveryHandler(fn) {
    this.backupFailureRecoveryHandler = fn;
  }

  setWebPortProvider(fn) {
    this.webPortProvider = fn;
  }

  setBackendPidProvider(fn) {
    this.backendPidProvider = fn;
  }

  setLanClientModeProvider(fn) {
    this.lanClientModeProvider = fn;
  }

  setRolloutManifestFetcher(fn) {
    this.rolloutManifestFetcher = fn;
  }

  setLocalBaseRuntimeHashProvider(fn) {
    this.localBaseRuntimeHashProvider = fn;
  }

  setPatchDownloader(fn) {
    this.patchDownloader = fn;
  }

  setPatchLauncher(fn) {
    this.patchLauncher = fn;
  }

  readLocalBaseRuntimeHash() {
    try {
      if (typeof this.localBaseRuntimeHashProvider === 'function') {
        const val = this.localBaseRuntimeHashProvider();
        return isValidSha256Hex(val) ? val.trim().toLowerCase() : null;
      }
      const resourcesPath = process.resourcesPath || '';
      if (!resourcesPath) return null;
      const manifestPath = path.join(resourcesPath, 'engine', 'base-runtime.json');
      if (!fs.existsSync(manifestPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      return isValidSha256Hex(parsed?.baseRuntimeHash) ? parsed.baseRuntimeHash.trim().toLowerCase() : null;
    } catch {
      return null;
    }
  }

  resolvePatchEligibility(targetVersion, manifest) {
    return resolveLightweightPatchPlan({
      channel: this.state.channel,
      currentVersion: this.state.currentVersion,
      targetVersion,
      isLegacy: this.isLegacyProfile(),
      isWin7X64: this.isWin7X64Profile(),
      isLanClient: this.isLanClientMode(),
      localBaseRuntimeHash: this.readLocalBaseRuntimeHash(),
      manifest,
    });
  }

  resolveInstalledAppDir() {
    try {
      const candidates = [];
      if (process.resourcesPath) candidates.push(path.dirname(process.resourcesPath));
      if (process.execPath) candidates.push(path.dirname(process.execPath));
      for (const cand of candidates) {
        if (cand && fs.existsSync(path.join(cand, 'resources', 'engine', 'base-runtime.json'))) {
          return cand.replace(/[\\\/]+$/, '');
        }
      }
    } catch {}
    return null;
  }

  async launchDownloadedPatch(patchPath) {
    const installDir = this.resolveInstalledAppDir();
    if (typeof this.patchLauncher === 'function') {
      return await Promise.resolve(this.patchLauncher(patchPath, { installDir }));
    }
    const escaped = String(patchPath).replace(/'/g, "''");
    if (installDir) {
      // Pass NSIS /D=<dir> (unquoted, last argument per NSIS spec) so custom install paths work directly.
      const escapedArg = `/D=${installDir}`.replace(/'/g, "''");
      const res = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          `Start-Process -FilePath '${escaped}' -ArgumentList '${escapedArg}' -Verb RunAs`,
        ],
        { timeout: 10000 }
      );
      if (res.ok) {
        return { ok: true, method: 'powershell.Start-Process', installDir };
      }
      const errText = `${res.stderr || ''} ${res.err?.message || ''}`;
      if (/canceled by the user|1223/i.test(errText)) {
        throw new Error(errText.trim() || 'User canceled elevation for lightweight patch installer');
      }
      this.log(
        `Elevated Start-Process with /D failed (${errText.trim()}); falling back to shell.openPath...`,
        'WARN'
      );
    }
    if (shell && typeof shell.openPath === 'function') {
      const errMsg = await shell.openPath(patchPath);
      if (!errMsg) return { ok: true, method: 'shell.openPath' };
      this.log(`shell.openPath returned error for patch (${errMsg}); trying elevated Start-Process fallback...`, 'WARN');
    }
    const res = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `Start-Process -FilePath '${escaped}' -Verb RunAs`],
      { timeout: 10000 }
    );
    if (!res.ok) {
      throw new Error(res.stderr || res.err?.message || 'Failed launching lightweight patch installer');
    }
    return { ok: true, method: 'powershell.Start-Process' };
  }

  isLanClientMode() {
    try {
      if (typeof this.lanClientModeProvider === 'function') {
        return Boolean(this.lanClientModeProvider());
      }
    } catch {}
    return process.env.LAB_LAN_CLIENT_MODE === '1';
  }

  async fetchRolloutManifest(timeoutMs = 3000) {
    try {
      if (typeof this.rolloutManifestFetcher === 'function') {
        return await Promise.resolve(this.rolloutManifestFetcher());
      }
      return await fetchJsonHttps(ROLLOUT_MANIFEST_URL, timeoutMs);
    } catch {
      return null;
    }
  }

  getTrackedBackendPid() {
    try {
      if (typeof this.backendPidProvider !== 'function') return null;
      const pid = Number(this.backendPidProvider());
      if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) {
        return null;
      }
      return pid;
    } catch {
      return null;
    }
  }

  getState() {
    return this.state;
  }

  getChannel() {
    return this.state.channel;
  }

  setChannel(newChannel) {
    if (this.isLegacyProfile()) {
      if (newChannel !== 'legacy') {
        this.log(`Blocked channel switch to '${newChannel}' on legacy profile (locked to 'legacy').`, 'WARN');
        return {
          success: false,
          channel: 'legacy',
          error: 'قناة التحديث مقفلة على قناة legacy للنسخة الشاملة (32-bit/Legacy) لحماية توافق النظام.',
        };
      }
      this.state.channel = 'legacy';
      autoUpdater.channel = 'legacy';
      autoUpdater.allowPrerelease = false;
      this.saveSettings();
      this.broadcastState();
      return { success: true, channel: 'legacy' };
    }

    if (this.isWin7X64Profile()) {
      if (newChannel !== 'win7x64') {
        this.log(`Blocked channel switch to '${newChannel}' on Win7/8 x64 profile (locked to 'win7x64').`, 'WARN');
        return {
          success: false,
          channel: 'win7x64',
          error: 'قناة التحديث مقفلة على قناة win7x64 لنسخة Windows 7/8/8.1 (64-bit) لحماية توافق المحرك.',
        };
      }
      this.state.channel = 'win7x64';
      autoUpdater.channel = 'win7x64';
      autoUpdater.allowPrerelease = false;
      this.saveSettings();
      this.broadcastState();
      return { success: true, channel: 'win7x64' };
    }

    if (newChannel === 'stable' || newChannel === 'beta') {
      this.state.channel = newChannel;
      autoUpdater.channel = newChannel;
      autoUpdater.allowPrerelease = newChannel === 'beta';
      this.saveSettings();
      this.broadcastState();
      this.log(`Update channel changed to: ${newChannel}`);
      return { success: true, channel: newChannel };
    }
    return { success: false, error: 'Invalid channel' };
  }

  resetLoopLock() {
    this.isLoopLocked = false;
    this.updateHistory = null;
    this.saveSettings();
    this.updateState({
      status: 'idle',
      loopDetected: false,
      manualDownloadUrl: null,
      error: null,
    });
    this.log('Update loop lock cleared; automatic update retries re-enabled.');
    return { success: true };
  }

  onStateChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  init(mainWindow) {
    this.mainWindow = mainWindow;
    this.setupLogging();
    this.cleanupOldDownloads();
    this.loadSettings();
    this.verifyPostUpdateStatus();
    this.configureAutoUpdater();
    this.setupIpcHandlers();
    this.scheduleChecks();
    this.log(`UpdateService initialized. Version: ${this.state.currentVersion}`);
  }

  cleanupOldDownloads() {
    try {
      const downloadsDir = path.join(app.getPath('userData'), 'data', 'downloads');
      if (fs.existsSync(downloadsDir)) {
        const files = fs.readdirSync(downloadsDir);
        for (const file of files) {
          if (file.endsWith('.exe')) {
            const filePath = path.join(downloadsDir, file);
            try {
              fs.unlinkSync(filePath);
              this.log(`Cleaned up old downloaded installer: ${file}`);
            } catch (err) {}
          }
        }
      }
    } catch (e) {
      console.warn('[UpdateService] Error cleaning downloads directory:', e);
    }
  }

  rotateUpdaterLogIfNeeded() {
    if (!this.logFile) return;
    try {
      if (fs.existsSync(this.logFile)) {
        const st = fs.statSync(this.logFile);
        if (st.size > MAX_UPDATER_LOG_BYTES) {
          const oldPath = `${this.logFile}.old`;
          try {
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
          } catch {}
          fs.renameSync(this.logFile, oldPath);
        }
      }
    } catch {}
  }

  setupLogging() {
    try {
      const logsDir = path.join(app.getPath('userData'), 'logs');
      if (!fs.existsSync(logsDir)) {
        fs.mkdirSync(logsDir, { recursive: true });
      }
      this.logFile = path.join(logsDir, 'updater.log');
      this.rotateUpdaterLogIfNeeded();
    } catch (e) {
      console.warn('[UpdateService] Failed to create logs directory:', e);
    }
  }

  log(msg, level = 'INFO') {
    const timestamp = new Date().toISOString();
    const line = `[${timestamp}] [${level}] ${msg}\n`;
    console.log(`[UpdateService] ${line.trim()}`);
    if (this.logFile) {
      try {
        this.rotateUpdaterLogIfNeeded();
        fs.appendFileSync(this.logFile, line, 'utf-8');
      } catch (e) {}
    }
  }

  loadSettings() {
    try {
      const settingsPath = path.join(app.getPath('userData'), 'updater_settings.json');
      if (fs.existsSync(settingsPath)) {
        const raw = fs.readFileSync(settingsPath, 'utf-8');
        const data = JSON.parse(raw);
        const isLegacyMachine = this.isLegacyProfile();
        const isWin7X64Machine = this.isWin7X64Profile();
        if (isLegacyMachine) {
          this.state.channel = 'legacy';
        } else if (isWin7X64Machine) {
          this.state.channel = 'win7x64';
        } else if (data.channel === 'beta' || data.channel === 'stable') {
          this.state.channel = data.channel;
        }
        if (data.updateHistory) {
          this.updateHistory = data.updateHistory;
        }
      }
    } catch (e) {
      this.log('Error loading updater settings: ' + e.message, 'WARN');
    }
  }

  saveSettings() {
    try {
      const settingsPath = path.join(app.getPath('userData'), 'updater_settings.json');
      const payload = {
        channel: this.state.channel,
        updateHistory: this.updateHistory,
      };
      writeFileAtomicDurable(settingsPath, JSON.stringify(payload, null, 2), 'utf8');
    } catch (e) {
      this.log('Error saving updater settings: ' + e.message, 'WARN');
    }
  }

  // Check if previous restart attempted an update and whether it succeeded
  verifyPostUpdateStatus() {
    if (!this.updateHistory || !this.updateHistory.targetVersion) return;

    const target = this.updateHistory.targetVersion;
    const current = this.state.currentVersion;
    const comparison = compareSemver(current, target);

    if (comparison >= 0) {
      this.log(`✅ Previous update to version ${target} verified successfully! Current version is now ${current}.`);
      this.updateHistory = null;
      this.saveSettings();
    } else {
      this.log(`⚠️ Previous update targeted ${target}, but current version is still ${current}. Attempt count: ${this.updateHistory.attempts || 1}`, 'WARN');
      if ((this.updateHistory.attempts || 1) >= 2) {
        this.isLoopLocked = true;
        this.state.loopDetected = true;
        this.state.status = 'error';
        this.state.latestVersion = target;
        this.state.error = `تعذر استكمال التحديث التلقائي إلى الإصدار (${target}) لاحتمال وجود ملفات أو خدمات ويندوز قيد الاستخدام. يرجى تثبيت التحديث يدوياً عبر المثبت الكامل أدناه.`;
        this.state.manualDownloadUrl = this.buildManualDownloadUrl(target);
        this.log(`[LOOP-PREVENTION] Update loop locked for ${target}. Auto-prompt suppressed.`, 'WARN');
      }
    }
  }

  configureAutoUpdater() {
    if (this.isLegacyProfile()) {
      this.state.channel = 'legacy';
      this.log('Legacy profile detected: auto-update channel locked to legacy');
    } else if (this.isWin7X64Profile()) {
      this.state.channel = 'win7x64';
      this.log('Win7/8 x64 profile detected: auto-update channel locked to win7x64');
    }

    autoUpdater.autoDownload = false;
    // SECURITY: updates must be explicitly approved by the operator before download.
    // A future release will also verify the installer signature before installation.
    // Disable silent quit-install to prevent non-elevated corruption in C:\Program Files
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
    // Prevent double-download UX (0->100% differential blockmap pass failing SHA-512 on solid LZMA NSIS
    // archives and falling back to a second full 0->100% download). Perform one clean, verified download.
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.allowPrerelease = this.state.channel === 'beta';
    autoUpdater.channel = this.state.channel;

    autoUpdater.logger = {
      info: (m) => this.log(typeof m === 'object' ? JSON.stringify(m) : m, 'INFO'),
      warn: (m) => this.log(typeof m === 'object' ? JSON.stringify(m) : m, 'WARN'),
      error: (m) => this.log(typeof m === 'object' ? JSON.stringify(m) : m, 'ERROR'),
    };

    autoUpdater.on('checking-for-update', () => {
      this.updateState({ status: 'checking', error: null });
      this.log('Checking for updates...');
    });

    autoUpdater.on('update-available', async (info) => {
      this.log(`Update available: ${info.version} (current: ${this.state.currentVersion})`);

      // Check instant kill-switch in latest.json BEFORE broadcasting update-available
      const rolloutManifest = await this.fetchRolloutManifest(2500);
      const killCheck = evaluateRolloutKillSwitch(this.state.channel, info?.version, rolloutManifest);
      if (killCheck.blocked) {
        this.log(`[KILL-SWITCH] Suppressed update ${info?.version} on channel '${this.state.channel}': ${killCheck.reason}`, 'WARN');
        this.updateState({
          status: 'idle',
          latestVersion: this.state.currentVersion,
          lastChecked: new Date().toISOString(),
          rolloutPaused: true,
          rolloutNotice: killCheck.reason,
          error: null,
        });
        return;
      }

      // If loop protection is active for this version, do not prompt user to install again!
      if (this.isLoopLocked && this.updateHistory?.targetVersion === info.version) {
        this.updateState({
          status: 'error',
          latestVersion: info.version,
          error: `تعذر التثبيت التلقائي للإصدار (${info.version}). يرجى تحميل المثبت الكامل وتثبيته يدوياً لحل التعارض.`,
          loopDetected: true,
          manualDownloadUrl: this.buildManualDownloadUrl(info.version),
        });
        return;
      }

      const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes : (Array.isArray(info.releaseNotes) ? info.releaseNotes.map(n => n.note).join('\n') : '');
      const isCritical = /\[critical\]|\[mandatory\]|\[إلزامي\]/i.test(notes || info.releaseName || '');

      const patchDecision = this.resolvePatchEligibility(info?.version, rolloutManifest);
      if (patchDecision.eligible) {
        this.activePatchPlan = patchDecision.patch;
        this.log(
          `Lightweight patch eligible for ${info.version} (${(patchDecision.patch.sizeBytes / (1024 * 1024)).toFixed(2)} MB vs full installer).`
        );
      } else {
        this.activePatchPlan = null;
        this.log(`Using full installer for ${info.version} (patch reason: ${patchDecision.reason}).`);
      }
      this.downloadedPatchPath = null;
      this.downloadedPatchSha256 = null;

      this.updateState({
        status: 'available',
        latestVersion: info.version,
        releaseNotes: notes || 'تحسينات واستقرار في أداء النظام',
        releaseDate: info.releaseDate || new Date().toISOString(),
        isCritical,
        progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 },
        loopDetected: false,
        rolloutPaused: false,
        rolloutNotice: null,
        updateMode: patchDecision.eligible ? 'patch' : 'full',
        downloadSizeBytes: patchDecision.eligible
          ? patchDecision.patch.sizeBytes
          : Number(info?.files?.[0]?.size || rolloutManifest?.modern?.sizeBytes || 0),
      });
    });

    autoUpdater.on('update-not-available', (info) => {
      this.log(`System is up to date (${this.state.currentVersion}).`);
      // If we were previously pending an update that never arrived or is up-to-date, clear history
      if (this.updateHistory && compareSemver(this.state.currentVersion, this.updateHistory.targetVersion) >= 0) {
        this.updateHistory = null;
        this.isLoopLocked = false;
        this.saveSettings();
      }

      this.updateState({
        status: 'idle',
        latestVersion: info?.version || this.state.currentVersion,
        lastChecked: new Date().toISOString(),
        error: null,
      });
    });

    autoUpdater.on('download-progress', (progressObj) => {
      if (this.isLoopLocked) return;
      this.updateState({
        status: 'downloading',
        progress: {
          percent: Math.round(progressObj.percent * 10) / 10,
          bytesPerSecond: progressObj.bytesPerSecond,
          transferred: progressObj.transferred,
          total: progressObj.total,
        },
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      this.log(`Update ${info.version} downloaded and verified (SHA-512 check passed). Ready to install.`);
      if (this.isLoopLocked && this.updateHistory?.targetVersion === info.version) {
        this.log(`Update ${info.version} downloaded, but loop lock is active. Suppressing prompt.`, 'WARN');
        return;
      }

      this.updateState({
        status: 'downloaded',
        latestVersion: info.version,
        progress: { percent: 100, bytesPerSecond: 0, transferred: this.state.progress.total, total: this.state.progress.total },
      });
    });

    autoUpdater.on('error', (err) => {
      const msg = err?.message || String(err);
      if (this.isLegacyProfile() && /ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|legacy\.yml.*404|Cannot find legacy\.yml/i.test(msg)) {
        this.log('Legacy channel metadata file (legacy.yml) absent on latest modern-only release; fallback handled via latest.json.', 'INFO');
        return;
      }
      if (this.isWin7X64Profile() && /ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|win7x64\.yml.*404|Cannot find win7x64\.yml/i.test(msg)) {
        this.log('Win7 x64 channel metadata file (win7x64.yml) absent on latest release; fallback handled via latest.json.', 'INFO');
        return;
      }
      this.log(`Update error: ${msg}`, 'ERROR');
      
      const isNetworkError = /net::ERR|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|socket hang up|offline/i.test(msg);
      this.updateState({
        status: 'error',
        error: isNetworkError ? 'تعذر الاتصال بخادم التحديثات (الرجاء التحقق من الإنترنت)' : msg,
      });
    });
  }

  updateState(partial) {
    this.state = { ...this.state, ...partial };
    this.broadcastState();
  }

  broadcastState() {
    if (this.listeners) {
      for (const listener of this.listeners) {
        try { listener(this.state); } catch (e) {}
      }
    }
    if (this.mainWindow && (typeof this.mainWindow.isDestroyed !== 'function' || !this.mainWindow.isDestroyed())) {
      try {
        this.mainWindow.webContents?.send?.('updater:state-changed', this.state);
      } catch (e) {}
    }
  }

  scheduleChecks() {
    // 1. Initial check 30 seconds after app startup
    setTimeout(() => {
      if (app.isPackaged && !this.isLoopLocked) {
        this.checkForUpdates(false);
      } else {
        this.log('Automatic update check skipped (unpackaged or loop-locked).');
      }
    }, 30000);

    // 2. Periodic check every 4 hours
    this.checkTimer = setInterval(() => {
      if (app.isPackaged && !this.isLoopLocked) {
        this.checkForUpdates(false);
      }
    }, 4 * 60 * 60 * 1000);
  }

  async checkForUpdates(isManual = true) {
    const isBench = process.env.LABRYO_STARTUP_BENCHMARK === '1' || process.env.DEBUG_STARTUP_BENCHMARK === '1';
    const t0 = isBench ? process.hrtime.bigint() : 0n;
    this.isManualCheck = isManual;
    if (!app.isPackaged) {
      if (isBench) {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        console.log(`⏱️ [BENCHMARK] فحص التحديثات: ${ms.toFixed(2)}ms (unpackaged)`);
      }
      this.log('Cannot check for updates in unpackaged mode.', 'WARN');
      return { success: false, message: 'التحديث التلقائي يعمل في النسخة المثبتة فقط' };
    }

    if (this.isLoopLocked && !isManual) {
      if (isBench) {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        console.log(`⏱️ [BENCHMARK] فحص التحديثات: ${ms.toFixed(2)}ms (loop-locked)`);
      }
      this.log('Skipping automatic check: update loop lock is active.', 'WARN');
      return { success: false, loopDetected: true, message: this.state.error };
    }

    try {
      this.log(`Initiating update check (manual: ${isManual}, channel: ${this.state.channel})...`);
      const res = await autoUpdater.checkForUpdates();
      if (isBench) {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        console.log(`⏱️ [BENCHMARK] فحص التحديثات: ${ms.toFixed(2)}ms`);
      }
      return { success: true, updateInfo: res?.updateInfo };
    } catch (err) {
      if (isBench) {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        console.log(`⏱️ [BENCHMARK] فحص التحديثات: ${ms.toFixed(2)}ms (failed)`);
      }
      const msg = err?.message || String(err);

      // Clean 404 fallback via latest.json for dedicated locked channels (`legacy` ia32 & `win7x64`)
      const isMissingLegacyYml =
        this.isLegacyProfile() &&
        /ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|legacy\.yml.*404|Cannot find legacy\.yml/i.test(msg);
      const isMissingWin7X64Yml =
        this.isWin7X64Profile() &&
        /ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|win7x64\.yml.*404|Cannot find win7x64\.yml/i.test(msg);

      if (isMissingLegacyYml || isMissingWin7X64Yml) {
        const channelKey = isMissingWin7X64Yml ? 'win7x64' : 'legacy';
        const defaultNotes = isMissingWin7X64Yml
          ? 'تحديث متوفر لنسخة Windows 7/8/8.1 (64-bit)'
          : 'تحديث متوفر لنسخة الأجهزة القديمة (Universal LTS)';
        const manifest = await this.fetchRolloutManifest(3500);
        const channelInfo =
          manifest && manifest[channelKey] && typeof manifest[channelKey] === 'object'
            ? manifest[channelKey]
            : null;
        if (channelInfo && channelInfo.version) {
          const killCheck = evaluateRolloutKillSwitch(channelKey, channelInfo.version, manifest);
          if (killCheck.blocked) {
            this.updateState({
              status: 'idle',
              latestVersion: this.state.currentVersion,
              lastChecked: new Date().toISOString(),
              rolloutPaused: true,
              rolloutNotice: killCheck.reason,
              error: null,
            });
            return { success: true, upToDate: true, rolloutPaused: true, source: 'latest.json' };
          }
          if (compareSemver(channelInfo.version, this.state.currentVersion) <= 0) {
            this.updateState({
              status: 'idle',
              latestVersion: this.state.currentVersion,
              lastChecked: new Date().toISOString(),
              error: null,
            });
            return { success: true, upToDate: true, source: 'latest.json' };
          }
          this.updateState({
            status: 'available',
            latestVersion: channelInfo.version,
            releaseNotes: manifest.releaseNotes || defaultNotes,
            releaseDate: channelInfo.releaseDate || new Date().toISOString(),
            manualDownloadUrl:
              channelInfo.url || channelInfo.downloadUrl || this.buildManualDownloadUrl(channelInfo.version),
            lastChecked: new Date().toISOString(),
            error: null,
          });
          return { success: true, updateInfo: channelInfo, source: 'latest.json' };
        }
        if (isMissingWin7X64Yml) {
          // Graceful up-to-date state if win7x64 is not published on this release yet
          this.updateState({
            status: 'idle',
            latestVersion: this.state.currentVersion,
            lastChecked: new Date().toISOString(),
            error: null,
          });
          return { success: true, upToDate: true, source: 'latest.json' };
        }
      }

      this.log(`Failed checking for updates: ${msg}`, 'WARN');
      const isNetworkError = /net::ERR|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|socket hang up|offline/i.test(msg);
      const activeVersion =
        this.state.currentVersion ||
        (typeof app?.getVersion === 'function' ? app.getVersion() : '') ||
        'current';
      const friendlyError = isNetworkError
        ? `تعذر الوصول لمستودع التحديثات الخارجي (انتهت مهلة الاتصال). النظام يعمل محلياً بكامل كفاءته بالإصدار المثبت حالياً (${activeVersion}).`
        : msg;
      return { success: false, error: friendlyError, rawError: msg };
    }
  }

  async downloadUpdate() {
    if (!app.isPackaged) return { success: false, message: 'Unpackaged mode' };
    try {
      const rolloutManifest = await this.fetchRolloutManifest(2500);
      const killCheck = evaluateRolloutKillSwitch(this.state.channel, this.state.latestVersion, rolloutManifest);
      if (killCheck.blocked) {
        this.log(`[KILL-SWITCH] Blocked downloadUpdate on channel '${this.state.channel}': ${killCheck.reason}`, 'WARN');
        this.updateState({
          status: 'idle',
          rolloutPaused: true,
          rolloutNotice: killCheck.reason,
          error: null,
        });
        return { success: false, error: 'KILL_SWITCH_ACTIVE', message: killCheck.reason };
      }

      // Re-evaluate lightweight patch eligibility right before download (honors instant kill-switch)
      const patchDecision = this.resolvePatchEligibility(this.state.latestVersion, rolloutManifest);
      if (patchDecision.eligible) {
        const patch = patchDecision.patch;
        this.activePatchPlan = patch;
        const downloadsDir = path.join(app.getPath('userData'), 'data', 'downloads');
        const safeFileName = path.basename(patch.filename).replace(/[^a-zA-Z0-9._-]/g, '_');
        const destPath = path.join(downloadsDir, safeFileName);
        this.log(
          `Manual download triggered (lightweight patch mode: ${safeFileName}, ${(patch.sizeBytes / (1024 * 1024)).toFixed(2)} MB)...`
        );
        this.updateState({
          status: 'downloading',
          updateMode: 'patch',
          downloadSizeBytes: patch.sizeBytes,
          error: null,
          progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: patch.sizeBytes },
        });
        try {
          const downloader =
            typeof this.patchDownloader === 'function' ? this.patchDownloader : downloadFileWithSha256;
          const dlRes = await downloader(patch.url, destPath, patch.sha256, {
            onProgress: (p) => {
              if (this.isLoopLocked) return;
              this.updateState({
                status: 'downloading',
                updateMode: 'patch',
                progress: {
                  percent: Math.round(p.percent * 10) / 10,
                  bytesPerSecond: p.bytesPerSecond,
                  transferred: p.transferred,
                  total: p.total,
                },
              });
            },
          });
          this.downloadedPatchPath = dlRes.filePath || destPath;
          this.downloadedPatchSha256 = (dlRes.sha256 || patch.sha256).toLowerCase();
          this.log(
            `Lightweight patch ${patch.version} downloaded and SHA-256 verified (${dlRes.sizeBytes || patch.sizeBytes} bytes). Ready to install.`
          );
          this.updateState({
            status: 'downloaded',
            updateMode: 'patch',
            latestVersion: patch.version,
            downloadSizeBytes: dlRes.sizeBytes || patch.sizeBytes,
            progress: {
              percent: 100,
              bytesPerSecond: 0,
              transferred: dlRes.sizeBytes || patch.sizeBytes,
              total: dlRes.sizeBytes || patch.sizeBytes,
            },
          });
          return { success: true, mode: 'patch', filePath: this.downloadedPatchPath };
        } catch (patchErr) {
          this.log(
            `Lightweight patch download/verification failed (${patchErr.message}); automatically falling back to full installer.`,
            'WARN'
          );
          this.activePatchPlan = null;
          this.downloadedPatchPath = null;
          this.downloadedPatchSha256 = null;
          this.updateState({
            status: 'downloading',
            updateMode: 'full',
            error: null,
            progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 },
          });
          // Seamless fallback to full electron-updater installer
        }
      } else {
        this.activePatchPlan = null;
        this.downloadedPatchPath = null;
        this.downloadedPatchSha256 = null;
        this.updateState({ updateMode: 'full' });
      }

      this.log('Manual download triggered (full installer mode).');
      await autoUpdater.downloadUpdate();
      return { success: true, mode: 'full' };
    } catch (err) {
      this.log(`Download failed: ${err.message}`, 'ERROR');
      return { success: false, error: err.message };
    }
  }

  isLiveDbLockHeld(baseDir) {
    try {
      const lockPath = path.join(baseDir, 'lab.db.lock');
      if (!fs.existsSync(lockPath)) return { held: false, pid: null };
      const raw = fs.readFileSync(lockPath, 'utf8');
      const parsed = JSON.parse(raw);
      const pid = Number(parsed?.pid);
      if (!Number.isInteger(pid) || pid <= 0) return { held: false, pid: null };
      try {
        process.kill(pid, 0);
        return { held: true, pid };
      } catch (err) {
        if (err && err.code === 'EPERM') return { held: true, pid };
        return { held: false, pid };
      }
    } catch {
      return { held: false, pid: null };
    }
  }

  waitForDatabaseQuiescence(baseDir, timeoutMs = 2500) {
    const lockPath = path.join(baseDir, 'lab.db.lock');
    if (!fs.existsSync(lockPath)) {
      return Promise.resolve(true);
    }

    const startedAt = Date.now();
    let fallbackShutdownSent = false;

    const triggerLoopbackShutdownFallback = () => {
      if (fallbackShutdownSent) return;
      fallbackShutdownSent = true;
      try {
        const httpMod = require('http');
        const ports = new Set();
        try {
          const providedPort = typeof this.webPortProvider === 'function' ? Number(this.webPortProvider()) : 0;
          if (Number.isInteger(providedPort) && providedPort > 0) ports.add(providedPort);
        } catch {}
        const envPort = Number(process.env.PORT || process.env.WEB_PORT || 0);
        if (Number.isFinite(envPort) && envPort > 0) ports.add(envPort);
        try {
          const url = this.mainWindow?.webContents?.getURL?.();
          if (url) {
            const parsed = new URL(url);
            if ((parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') && parsed.port) {
              ports.add(Number(parsed.port));
            }
          }
        } catch {}
        if (ports.size === 0) ports.add(8080);

        for (const port of ports) {
          const req = httpMod.request(
            {
              hostname: '127.0.0.1',
              port,
              path: '/api/internal/shutdown',
              method: 'POST',
              headers: {
                'x-labryo-exit': '1',
                Connection: 'close',
              },
              timeout: 600,
            },
            (res) => res.resume()
          );
          req.on('error', () => {});
          req.on('timeout', () => req.destroy());
          req.end();
        }
      } catch {}
    };

    const isLockPidAlive = () => {
      try {
        if (!fs.existsSync(lockPath)) return false;
        const raw = fs.readFileSync(lockPath, 'utf8');
        const parsed = JSON.parse(raw);
        const pid = Number(parsed?.pid);
        if (!Number.isInteger(pid) || pid <= 0) return false;
        process.kill(pid, 0);
        return true;
      } catch (err) {
        if (err && err.code === 'EPERM') return true;
        return false;
      }
    };

    return new Promise((resolve) => {
      const poll = () => {
        if (!fs.existsSync(lockPath)) {
          resolve(true);
          return;
        }
        const elapsed = Date.now() - startedAt;
        if (elapsed >= 300 && !fallbackShutdownSent) {
          triggerLoopbackShutdownFallback();
        }
        if (!isLockPidAlive() && elapsed >= 250) {
          resolve(false);
          return;
        }
        if (elapsed >= timeoutMs) {
          resolve(false);
          return;
        }
        setTimeout(poll, 50);
      };
      poll();
    });
  }

  pruneOldPreUpdateBackups(backupsDir, keepGroups = 5, protectedStamp = null) {
    try {
      const entries = fs.readdirSync(backupsDir);
      const groups = new Map();
      const pattern = /^pre_update_(\d{4}-\d{2}-\d{2}T[\d-]+Z)_(.+)$/;
      for (const name of entries) {
        const match = pattern.exec(name);
        if (!match) continue;
        const stamp = match[1];
        if (!groups.has(stamp)) groups.set(stamp, []);
        groups.get(stamp).push(name);
      }
      const sortedStamps = Array.from(groups.keys()).sort((a, b) => {
        if (protectedStamp) {
          if (a === protectedStamp && b !== protectedStamp) return -1;
          if (b === protectedStamp && a !== protectedStamp) return 1;
        }
        return b.localeCompare(a);
      });
      for (const oldStamp of sortedStamps.slice(keepGroups)) {
        if (protectedStamp && oldStamp === protectedStamp) continue;
        for (const fileName of groups.get(oldStamp) || []) {
          try {
            fs.unlinkSync(path.join(backupsDir, fileName));
          } catch {}
        }
      }

      // Also prune safety_restore_* artifacts keeping at most 2 newest (AUD-109)
      const safetyItems = entries
        .filter((f) => f.toLowerCase().startsWith('safety_restore_'))
        .map((f) => {
          const full = path.join(backupsDir, f);
          try {
            return { full, mtime: fs.statSync(full).mtimeMs };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.mtime - a.mtime);
      for (const oldSafety of safetyItems.slice(2)) {
        try {
          fs.rmSync(oldSafety.full, { recursive: true, force: true });
        } catch {}
      }
    } catch {}
  }

  // Atomic and non-blocking async backup after backend quiescence: lab.db, lab.db-wal, lab.db-shm, lab_store.json
  // Uses fs.promises.copyFile so multi-hundred-MB SQLite databases never freeze the Electron main process UI.
  async createPreUpdateBackup(meta = {}) {
    try {
      this.log('Creating full async pre-update database backup (SQLite WAL/SHM + JSON + SHA-256 manifest)...');
      const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
      const baseDir = process.env.LABRYO_DATA_DIR || path.join(app.getPath('userData'), 'data');
      const backupsDir = path.join(baseDir, 'backups');
      await fs.promises.mkdir(backupsDir, { recursive: true });

      let copiedFiles = 0;
      const manifestFiles = [];
      // Win7/8 x64 (Electron 22 + x64) uses SQLite `lab.db`; only 32-bit `ia32` legacy uses `lab_store.json`.
      const isIa32 = process.arch === 'ia32' || this.isLegacyProfile();
      const primaryDbName = isIa32 ? 'lab_store.json' : 'lab.db';
      const primaryDbExisted = fs.existsSync(path.join(baseDir, primaryDbName));
      let primaryDbCopied = false;

      // Batch 4 (AUD-11): Streaming 1 MiB chunked SHA-256 prevents V8 2 GiB Buffer OOM on multi-year DBs
      const hashFileAsync = (filePath) =>
        new Promise((resolve, reject) => {
          const hash = crypto.createHash('sha256');
          let sizeBytes = 0;
          const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
          stream.on('data', (chunk) => {
            sizeBytes += chunk.length;
            hash.update(chunk);
          });
          stream.on('error', reject);
          stream.on('end', () => resolve({ sizeBytes, sha256: hash.digest('hex') }));
        });

      const copyAtomicAsync = async (srcPath, destPath, logicalName) => {
        const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}`;
        try {
          await fs.promises.copyFile(srcPath, tmpPath);
          let fh = null;
          try {
            fh = await fs.promises.open(tmpPath, 'r+');
            await fh.sync();
          } catch {
            // Best-effort fsync
          } finally {
            if (fh) {
              try {
                await fh.close();
              } catch {}
            }
          }
          await fs.promises.rename(tmpPath, destPath);
          const digest = await hashFileAsync(destPath);
          manifestFiles.push({
            logicalName,
            fileName: path.basename(destPath),
            sizeBytes: digest.sizeBytes,
            sha256: digest.sha256,
          });
        } catch (err) {
          try {
            await fs.promises.unlink(tmpPath);
          } catch {}
          throw err;
        }
      };

      // 1. Backup SQLite lab.db and all WAL/SHM journal files asynchronously
      const sqliteFiles = ['lab.db', 'lab.db-wal', 'lab.db-shm', 'lab.db-journal'];
      for (const f of sqliteFiles) {
        const fullPath = path.join(baseDir, f);
        if (fs.existsSync(fullPath)) {
          await copyAtomicAsync(fullPath, path.join(backupsDir, `pre_update_${dateStr}_${f}`), f);
          copiedFiles++;
          if (f === primaryDbName) primaryDbCopied = true;
        }
      }

      // 2. Backup lab_store.json, lab_store.json.bak, and config_lock_snapshot.json asynchronously
      const jsonFiles = ['lab_store.json', 'lab_store.json.bak', 'config_lock_snapshot.json'];
      for (const f of jsonFiles) {
        const fullPath = path.join(baseDir, f);
        if (fs.existsSync(fullPath)) {
          await copyAtomicAsync(fullPath, path.join(backupsDir, `pre_update_${dateStr}_${f}`), f);
          copiedFiles++;
          if (f === primaryDbName) primaryDbCopied = true;
        }
      }

      // 3. Backup Electron userData display-zoom.json preference alongside DB snapshot
      try {
        const userDataDir = app.getPath('userData');
        const zoomPrefPath = path.join(userDataDir, 'display-zoom.json');
        if (fs.existsSync(zoomPrefPath)) {
          await copyAtomicAsync(
            zoomPrefPath,
            path.join(backupsDir, `pre_update_${dateStr}_display-zoom.json`),
            'display-zoom.json'
          );
          copiedFiles++;
        }
      } catch {}

      if (copiedFiles === 0 || (primaryDbExisted && !primaryDbCopied)) {
        this.log(
          `Pre-update backup rejected: copiedFiles=${copiedFiles}, primaryDbExisted=${primaryDbExisted}, primaryDbCopied=${primaryDbCopied}`,
          'ERROR'
        );
        return false;
      }

      // 4. Write atomic SHA-256 manifest for integrity verification during IPC restore
      const manifestPayload = {
        schemaVersion: 1,
        snapshotId: dateStr,
        createdAt: new Date().toISOString(),
        fromVersion: meta.fromVersion || this.state.currentVersion || null,
        targetVersion: meta.targetVersion || this.state.latestVersion || null,
        channel: this.state.channel || 'stable',
        arch: process.arch,
        quiesced: Boolean(meta.quiesced),
        files: manifestFiles,
      };
      const manifestPath = path.join(backupsDir, `pre_update_${dateStr}_manifest.json`);
      writeFileAtomicDurable(manifestPath, JSON.stringify(manifestPayload, null, 2), 'utf8');

      this.pruneOldPreUpdateBackups(backupsDir, 5, dateStr);
      this.log(`Pre-update backup completed safely in: ${backupsDir} (${copiedFiles} files + manifest secured).`);
      return true;
    } catch (e) {
      this.log(`Critical warning during pre-update backup: ${e.message}`, 'ERROR');
      return false;
    }
  }

  verifyBackupDestinationWritable(baseDir) {
    try {
      const backupsDir = path.join(baseDir, 'backups');
      if (!fs.existsSync(backupsDir)) {
        fs.mkdirSync(backupsDir, { recursive: true });
      }
      // Batch 4 (AUD-18): Enforce real free-space threshold (>= 2.2x DB + 200 MiB) instead of 2-byte dummy probe
      const isIa32 = process.arch === 'ia32' || this.isLegacyProfile();
      const primaryDbPath = path.join(baseDir, isIa32 ? 'lab_store.json' : 'lab.db');
      assertSufficientSpaceForBackup(backupsDir, primaryDbPath);

      const probePath = path.join(backupsDir, `.write_probe_${process.pid}_${Date.now()}`);
      fs.writeFileSync(probePath, 'ok', 'utf8');
      fs.unlinkSync(probePath);
      return true;
    } catch (e) {
      this.log(`Pre-flight backup writability/space check failed: ${e.message}`, 'ERROR');
      return false;
    }
  }

  async quitAndInstall() {
    this.log('Preparing to quit and install update...');

    // 0a. Enforce rollout kill-switch right before installing
    const rolloutManifest = await this.fetchRolloutManifest(2500);
    const killCheck = evaluateRolloutKillSwitch(this.state.channel, this.state.latestVersion, rolloutManifest);
    if (killCheck.blocked) {
      this.log(`[KILL-SWITCH] Blocked quitAndInstall on channel '${this.state.channel}': ${killCheck.reason}`, 'WARN');
      this.updateState({
        status: 'idle',
        rolloutPaused: true,
        rolloutNotice: killCheck.reason,
        error: null,
      });
      return { success: false, error: 'KILL_SWITCH_ACTIVE', message: killCheck.reason };
    }

    // 0b-patch. If installing a downloaded lightweight patch, re-verify SHA-256 on disk BEFORE stopping backend (TOCTOU guard)
    const isPatchInstall =
      this.state.updateMode === 'patch' &&
      Boolean(this.downloadedPatchPath) &&
      isValidSha256Hex(this.downloadedPatchSha256);
    if (isPatchInstall) {
      if (!fs.existsSync(this.downloadedPatchPath)) {
        this.log('Aborting patch quitAndInstall: downloaded patch file disappeared before install.', 'ERROR');
        this.downloadedPatchPath = null;
        this.downloadedPatchSha256 = null;
        this.updateState({
          status: 'error',
          updateMode: 'full',
          error: 'تعذر العثور على ملف التحديث الخفيف المحمّل. يرجى إعادة التحميل.',
        });
        return { success: false, error: 'PATCH_FILE_MISSING' };
      }
      const onDiskSha = hashFileSha256Sync(this.downloadedPatchPath);
      if (onDiskSha !== this.downloadedPatchSha256.toLowerCase()) {
        this.log(`Aborting patch quitAndInstall: SHA-256 TOCTOU mismatch (${onDiskSha} !== ${this.downloadedPatchSha256})`, 'ERROR');
        try { fs.unlinkSync(this.downloadedPatchPath); } catch {}
        this.downloadedPatchPath = null;
        this.downloadedPatchSha256 = null;
        this.updateState({
          status: 'error',
          updateMode: 'full',
          error: 'فشل التحقق من سلامة ملف التحديث الخفيف (SHA-256). تم إلغاء التثبيت لحماية النظام.',
        });
        return { success: false, error: 'PATCH_SHA256_MISMATCH' };
      }
    }

    // 0b. LAN Client Mode has no local lab.db or backend server -> skip DB backup & service stops cleanly
    if (this.isLanClientMode()) {
      this.log('LAN Client Mode active: skipping local DB quiescence & pre-update backup before installer launch.');
      if (this.state.latestVersion) {
        const isSameVersion = this.updateHistory?.targetVersion === this.state.latestVersion;
        const currentAttempts = isSameVersion ? (this.updateHistory.attempts || 1) + 1 : 1;
        this.updateHistory = {
          targetVersion: this.state.latestVersion,
          attempts: currentAttempts,
          lastAttemptTime: new Date().toISOString(),
        };
        this.saveSettings();
      }
      setTimeout(() => {
        try {
          autoUpdater.quitAndInstall(false, true);
        } catch (err) {
          this.log('Error executing quitAndInstall (LAN client): ' + err.message, 'ERROR');
        }
      }, 400);
      return { success: true, lanClient: true };
    }

    const baseDir = process.env.LABRYO_DATA_DIR || path.join(app.getPath('userData'), 'data');

    // 0c. Pre-flight check BEFORE stopping backend: ensure backup directory is writable so we abort cleanly while app stays running
    if (!this.verifyBackupDestinationWritable(baseDir)) {
      this.log('Aborting quitAndInstall before shutdown: backup destination is not writable!', 'ERROR');
      this.updateState({
        status: 'error',
        error: 'فشل إنشاء نسخة احتياطية لقاعدة البيانات قبل التحديث (مجلد النسخ الاحتياطي غير قابل للكتابة). تم إلغاء التحديث وإبقاء النظام قيد العمل.',
      });
      return { success: false, error: 'Backup failed' };
    }

    // 1. Record update attempt in settings for loop detection (remember prior state for rollback on backup failure)
    const previousHistory = this.updateHistory ? { ...this.updateHistory } : null;
    if (this.state.latestVersion) {
      const isSameVersion = this.updateHistory?.targetVersion === this.state.latestVersion;
      const currentAttempts = isSameVersion ? (this.updateHistory.attempts || 1) + 1 : 1;
      this.updateHistory = {
        targetVersion: this.state.latestVersion,
        attempts: currentAttempts,
        lastAttemptTime: new Date().toISOString(),
      };
      this.saveSettings();
    }

    const abortAndRecover = async (errorCode, userMessage) => {
      this.updateHistory = previousHistory;
      this.saveSettings();
      if (typeof this.backupFailureRecoveryHandler === 'function') {
        try {
          await Promise.resolve(this.backupFailureRecoveryHandler());
        } catch (recErr) {
          this.log('Warning in backupFailureRecoveryHandler: ' + recErr.message, 'WARN');
        }
      }
      this.updateState({
        status: 'error',
        error: userMessage,
      });
      return { success: false, error: errorCode };
    };

    // 2. Gracefully quiesce backend FIRST so SQLite checkpoints WAL (TRUNCATE) and releases lab.db.lock
    if (typeof this.beforeInstallHandler === 'function') {
      try {
        this.log('Calling beforeInstallHandler to gracefully quiesce backend server before backup...');
        await Promise.resolve(this.beforeInstallHandler());
      } catch (e) {
        this.log('Warning in beforeInstallHandler: ' + e.message, 'WARN');
      }
    }

    // 2b. Stop Windows background services BEFORE quiescence check & SQLite backup so no service holds open WAL handles
    if (process.platform === 'win32' && process.env.LABRYO_SKIP_WIN_SERVICES !== '1') {
      try {
        await execFileAsync('net.exe', ['stop', 'LabryoLIMS'], { timeout: 2500 });
        await execFileAsync('net.exe', ['stop', 'LabryoService'], { timeout: 2500 });
      } catch (e) {}
    }

    // Wait for graceful shutdown & WAL flush (lab.db.lock release) before copying SQLite files
    const quiesced = await this.waitForDatabaseQuiescence(baseDir, 4000);
    if (!quiesced) {
      const liveLock = this.isLiveDbLockHeld(baseDir);
      if (liveLock.held) {
        this.log(
          `Aborting quitAndInstall: lab.db.lock is still held by active PID ${liveLock.pid} after quiescence window! Refusing torn SQLite backup.`,
          'ERROR'
        );
        return await abortAndRecover(
          'DB_LOCK_HELD',
          `تعذر إيقاف عملية قاعدة البيانات (PID ${liveLock.pid}) قبل أخذ النسخة الاحتياطية. تم إلغاء التحديث لحماية بيانات المختبر.`
        );
      }
      this.log('Stale lab.db.lock remained with dead PID; proceeding safely with pre-update backup.', 'WARN');
    }

    // 3. Take atomic non-blocking pre-update database backup BEFORE forcefully killing tracked backend PID!
    const backupOk = this.createPreUpdateBackup({
      fromVersion: this.state.currentVersion,
      targetVersion: this.state.latestVersion,
      quiesced,
    });
    const backupCompleted = await Promise.resolve(backupOk);
    if (!backupCompleted) {
      this.log('Aborting quitAndInstall: Pre-update backup failed! Skipping forceful process kill and restoring backend.', 'ERROR');
      return await abortAndRecover(
        'Backup failed',
        'فشل إنشاء نسخة احتياطية لقاعدة البيانات قبل التحديث. تم إلغاء العملية لحماية بيانات المختبر.'
      );
    }

    // 4. ONLY AFTER backup succeeds: stop ONLY the exact tracked backend PID (safe under ELECTRON_RUN_AS_NODE=1; never kills parent Electron or unrelated node processes)
    if (process.platform === 'win32') {
      try {
        const trackedBackendPid = this.getTrackedBackendPid();
        if (trackedBackendPid && trackedBackendPid !== process.pid) {
          this.log(`Force-stopping residual tracked backend PID ${trackedBackendPid} before installer launch.`);
          await execFileAsync('taskkill.exe', ['/PID', String(trackedBackendPid), '/T', '/F'], { timeout: 2500 });
          await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-Command', `Stop-Process -Force -Id ${trackedBackendPid} -ErrorAction SilentlyContinue`],
            { timeout: 2500 }
          );
        }
      } catch (e) {}
    }

    // 5. Allow 800ms for windows and process handles to completely close before launching installer
    const patchPathToLaunch = isPatchInstall ? this.downloadedPatchPath : null;
    setTimeout(async () => {
      try {
        if (patchPathToLaunch) {
          this.log(`Launching verified lightweight patch installer: ${patchPathToLaunch}`);
          await this.launchDownloadedPatch(patchPathToLaunch);
          if (app && typeof app.quit === 'function') {
            app.quit();
          }
          return;
        }
        // isSilent = false (Display official NSIS setup wizard with Windows UAC Administrator Elevation)
        // isForceRunAfter = true (Re-launch application immediately after install)
        autoUpdater.quitAndInstall(false, true);
      } catch (err) {
        this.log('Error executing quitAndInstall: ' + err.message, 'ERROR');
      }
    }, 800);

    return { success: true, mode: patchPathToLaunch ? 'patch' : 'full' };
  }

  setupIpcHandlers() {
    ipcMain.handle('updater:get-state', () => this.state);

    ipcMain.handle('updater:check', async () => {
      return await this.checkForUpdates(true);
    });

    ipcMain.handle('updater:download', async () => {
      return await this.downloadUpdate();
    });

    ipcMain.handle('updater:quit-and-install', async () => {
      return await this.quitAndInstall();
    });

    ipcMain.handle('updater:reset-loop-lock', () => {
      return this.resetLoopLock();
    });

    ipcMain.handle('updater:get-channel', () => this.state.channel);

    ipcMain.handle('updater:set-channel', (_event, newChannel) => {
      return this.setChannel(newChannel);
    });
  }
}

const updateService = new UpdateService();
module.exports = updateService;
module.exports.UpdateService = UpdateService;
module.exports.compareSemver = compareSemver;
module.exports.evaluateRolloutKillSwitch = evaluateRolloutKillSwitch;
module.exports.resolveLightweightPatchPlan = resolveLightweightPatchPlan;
module.exports.downloadFileWithSha256 = downloadFileWithSha256;
module.exports.default = updateService;
