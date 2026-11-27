const { autoUpdater } = require('electron-updater');
const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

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

function compareSemver(v1, v2) {
  if (!v1 || !v2) return 0;
  const parse = (v) => String(v).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const p1 = parse(v1);
  const p2 = parse(v2);
  for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
    const num1 = p1[i] || 0;
    const num2 = p2[i] || 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }
  return 0;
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
      channel: this.isLegacyProfile() ? 'legacy' : 'stable',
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
      process.arch === 'ia32' ||
      Boolean(process.versions && process.versions.electron && process.versions.electron.startsWith('22.'))
    );
  }

  buildManualDownloadUrl(targetVersion) {
    const isValidTarget =
      typeof targetVersion === 'string' && /^\d+\.\d+\.\d+$/.test(targetVersion.trim().replace(/^v/i, ''));
    const safeTarget = isValidTarget ? targetVersion.trim().replace(/^v/i, '') : null;
    if (!safeTarget) {
      return 'https://github.com/hasden1999/lab-releases/releases/latest';
    }
    const useUniversalAsset = this.isLegacyProfile() || this.state.channel === 'legacy';
    const assetName = useUniversalAsset
      ? `Labryo.LIMS.Universal.Setup.${safeTarget}.exe`
      : `Labryo.LIMS.Setup.${safeTarget}.exe`;
    return `https://github.com/hasden1999/lab-releases/releases/latest/download/${assetName}`;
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

  setupLogging() {
    try {
      const logsDir = path.join(app.getPath('userData'), 'logs');
      if (!fs.existsSync(logsDir)) {
        fs.mkdirSync(logsDir, { recursive: true });
      }
      this.logFile = path.join(logsDir, 'updater.log');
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
        if (data.channel === 'beta' || data.channel === 'stable' || data.channel === 'legacy') {
          this.state.channel = isLegacyMachine ? 'legacy' : data.channel;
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
      fs.writeFileSync(settingsPath, JSON.stringify(payload, null, 2), 'utf-8');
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
    }

    autoUpdater.autoDownload = false;
    // SECURITY: updates must be explicitly approved by the operator before download.
    // A future release will also verify the installer signature before installation.
    // Disable silent quit-install to prevent non-elevated corruption in C:\Program Files
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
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

    autoUpdater.on('update-available', (info) => {
      this.log(`Update available: ${info.version} (current: ${this.state.currentVersion})`);
      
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

      this.updateState({
        status: 'available',
        latestVersion: info.version,
        releaseNotes: notes || 'تحسينات واستقرار في أداء النظام',
        releaseDate: info.releaseDate || new Date().toISOString(),
        isCritical,
        progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 },
        loopDetected: false,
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
      this.log('Manual download triggered.');
      await autoUpdater.downloadUpdate();
      return { success: true };
    } catch (err) {
      this.log(`Download failed: ${err.message}`, 'ERROR');
      return { success: false, error: err.message };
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

  pruneOldPreUpdateBackups(backupsDir, keepGroups = 5) {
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
      const sortedStamps = Array.from(groups.keys()).sort((a, b) => b.localeCompare(a));
      for (const oldStamp of sortedStamps.slice(keepGroups)) {
        for (const fileName of groups.get(oldStamp) || []) {
          try {
            fs.unlinkSync(path.join(backupsDir, fileName));
          } catch {}
        }
      }
    } catch {}
  }

  // Atomic and non-blocking async backup after backend quiescence: lab.db, lab.db-wal, lab.db-shm, lab_store.json
  // Uses fs.promises.copyFile so multi-hundred-MB SQLite databases never freeze the Electron main process UI.
  async createPreUpdateBackup() {
    try {
      this.log('Creating full async pre-update database backup (SQLite WAL/SHM + JSON)...');
      const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
      const baseDir = process.env.LABRYO_DATA_DIR || path.join(app.getPath('userData'), 'data');
      const backupsDir = path.join(baseDir, 'backups');
      await fs.promises.mkdir(backupsDir, { recursive: true });

      let copiedFiles = 0;

      const copyAtomicAsync = async (srcPath, destPath) => {
        const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}`;
        try {
          await fs.promises.copyFile(srcPath, tmpPath);
          await fs.promises.rename(tmpPath, destPath);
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
          await copyAtomicAsync(fullPath, path.join(backupsDir, `pre_update_${dateStr}_${f}`));
          copiedFiles++;
        }
      }

      // 2. Backup lab_store.json, lab_store.json.bak, and config_lock_snapshot.json asynchronously
      const jsonFiles = ['lab_store.json', 'lab_store.json.bak', 'config_lock_snapshot.json'];
      for (const f of jsonFiles) {
        const fullPath = path.join(baseDir, f);
        if (fs.existsSync(fullPath)) {
          await copyAtomicAsync(fullPath, path.join(backupsDir, `pre_update_${dateStr}_${f}`));
          copiedFiles++;
        }
      }

      // 3. Backup Electron userData display-zoom.json preference alongside DB snapshot
      try {
        const userDataDir = app.getPath('userData');
        const zoomPrefPath = path.join(userDataDir, 'display-zoom.json');
        if (fs.existsSync(zoomPrefPath)) {
          await copyAtomicAsync(
            zoomPrefPath,
            path.join(backupsDir, `pre_update_${dateStr}_display-zoom.json`)
          );
          copiedFiles++;
        }
      } catch {}

      this.pruneOldPreUpdateBackups(backupsDir, 5);
      this.log(`Pre-update backup completed safely in: ${backupsDir} (${copiedFiles} files secured).`);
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
      const probePath = path.join(backupsDir, `.write_probe_${process.pid}_${Date.now()}`);
      fs.writeFileSync(probePath, 'ok', 'utf8');
      fs.unlinkSync(probePath);
      return true;
    } catch (e) {
      this.log(`Pre-flight backup writability check failed: ${e.message}`, 'ERROR');
      return false;
    }
  }

  async quitAndInstall() {
    this.log('Preparing to quit and install update...');
    const baseDir = process.env.LABRYO_DATA_DIR || path.join(app.getPath('userData'), 'data');

    // 0. Pre-flight check BEFORE stopping backend: ensure backup directory is writable so we abort cleanly while app stays running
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

    // 2. Gracefully quiesce backend FIRST so SQLite checkpoints WAL (TRUNCATE) and releases lab.db.lock
    if (typeof this.beforeInstallHandler === 'function') {
      try {
        this.log('Calling beforeInstallHandler to gracefully quiesce backend server before backup...');
        await Promise.resolve(this.beforeInstallHandler());
      } catch (e) {
        this.log('Warning in beforeInstallHandler: ' + e.message, 'WARN');
      }
    }

    // Wait for graceful shutdown & WAL flush (lab.db.lock release) before copying SQLite files
    const quiesced = await this.waitForDatabaseQuiescence(baseDir, 2500);
    if (!quiesced) {
      this.log('Database lock remained after graceful shutdown window; proceeding cautiously with pre-update backup.', 'WARN');
    }

    // 3. Take atomic non-blocking pre-update database backup BEFORE forcefully killing tracked backend PID / Windows services!
    const backupOk = this.createPreUpdateBackup();
    const backupCompleted = await Promise.resolve(backupOk);
    if (!backupCompleted) {
      this.log('Aborting quitAndInstall: Pre-update backup failed! Skipping forceful process kill and restoring backend.', 'ERROR');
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
        error: 'فشل إنشاء نسخة احتياطية لقاعدة البيانات قبل التحديث. تم إلغاء العملية لحماية بيانات المختبر.',
      });
      return { success: false, error: 'Backup failed' };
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
        await execFileAsync('net.exe', ['stop', 'LabryoLIMS'], { timeout: 2000 });
        await execFileAsync('net.exe', ['stop', 'LabryoService'], { timeout: 2000 });
      } catch (e) {}
    }

    // 5. Allow 800ms for windows and process handles to completely close before launching installer
    setTimeout(() => {
      try {
        // isSilent = false (Display official NSIS setup wizard with Windows UAC Administrator Elevation)
        // isForceRunAfter = true (Re-launch application immediately after install)
        autoUpdater.quitAndInstall(false, true);
      } catch (err) {
        this.log('Error executing quitAndInstall: ' + err.message, 'ERROR');
      }
    }, 800);

    return { success: true };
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
module.exports.default = updateService;
