'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { writeFileAtomicDurable } = require('./desktopFsGuard');

const TASK_NAME = 'LabryoLIMSAutoStart';
const CONFIG_FILENAME = 'autostart-config.json';

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getAutostartConfigPath(userDataDir) {
  if (!userDataDir) return '';
  return path.join(userDataDir, CONFIG_FILENAME);
}

function loadAutostartPreference(userDataDir, defaultEnabled = true) {
  const fallback = {
    enabled: Boolean(defaultEnabled),
    mode: 'TASK_SCHEDULER',
    configuredByUser: false,
    updatedAt: null,
  };
  const cfgPath = getAutostartConfigPath(userDataDir);
  if (!cfgPath || !fs.existsSync(cfgPath)) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && typeof parsed.enabled === 'boolean') {
      return {
        enabled: parsed.enabled,
        mode: typeof parsed.mode === 'string' ? parsed.mode : 'TASK_SCHEDULER',
        configuredByUser: Boolean(parsed.configuredByUser),
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      };
    }
  } catch {}
  return fallback;
}

function saveAutostartPreference(userDataDir, pref) {
  const cfgPath = getAutostartConfigPath(userDataDir);
  if (!cfgPath) return false;
  try {
    const payload = {
      enabled: Boolean(pref?.enabled),
      mode: typeof pref?.mode === 'string' ? pref.mode : 'TASK_SCHEDULER',
      configuredByUser: Boolean(pref?.configuredByUser),
      updatedAt: new Date().toISOString(),
    };
    writeFileAtomicDurable(cfgPath, JSON.stringify(payload, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Removes legacy broken Startup/Labryo_LIMS.url internet shortcut (AUD-63).
 */
function cleanupLegacyStartupUrlShortcut(env = process.env) {
  if (process.platform !== 'win32') return false;
  const appData = env && env.APPDATA ? String(env.APPDATA) : '';
  if (!appData) return false;
  const legacyPath = path.join(
    appData,
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'Labryo_LIMS.url'
  );
  try {
    if (fs.existsSync(legacyPath)) {
      fs.unlinkSync(legacyPath);
      return true;
    }
  } catch {}
  return false;
}

/**
 * Generates Windows Task Scheduler XML (v1.2) with:
 * - Delayed boot trigger (PT30S) when elevated OR LogonTrigger (PT10S)
 * - Unlimited execution time (PT0S)
 * - Auto-restart on failure (every 1 min, up to 999 times)
 * - IgnoreNew multiple instances policy (prevents duplicate collision)
 * - Battery-safe (starts and stays running on UPS / laptop battery)
 */
function buildStartupTaskXml({
  exePath,
  args = '--hidden',
  triggerMode = 'BOOT_AND_LOGON',
  delaySeconds = 30,
  runHighest = false,
} = {}) {
  const safeExe = escapeXml(String(exePath || '').trim());
  const safeArgs = escapeXml(String(args || '--hidden').trim());
  const safeDelay = `PT${Math.max(5, Math.min(300, Number(delaySeconds) || 30))}S`;
  const runLevel = runHighest ? 'HighestAvailable' : 'LeastPrivilege';

  const bootTriggerBlock =
    triggerMode === 'BOOT_AND_LOGON'
      ? `    <BootTrigger>
      <Enabled>true</Enabled>
      <Delay>${safeDelay}</Delay>
    </BootTrigger>
`
      : '';

  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Labryo LIMS 24/7 Clinical Laboratory Server Auto-Start and Recovery</Description>
  </RegistrationInfo>
  <Triggers>
${bootTriggerBlock}    <LogonTrigger>
      <Enabled>true</Enabled>
      <Delay>PT10S</Delay>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>${runLevel}</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${safeExe}</Command>
      <Arguments>${safeArgs}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

function isWindowsStartupTaskInstalled(taskName = TASK_NAME) {
  if (process.platform !== 'win32') return false;
  try {
    execFileSync('schtasks.exe', ['/Query', '/TN', taskName], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 4000,
    });
    return true;
  } catch {
    return false;
  }
}

function isWindowsStartupTaskInstalledAsync(taskName = TASK_NAME) {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      execFile(
        'schtasks.exe',
        ['/Query', '/TN', taskName],
        { windowsHide: true, timeout: 4000 },
        (err) => {
          resolve(!err);
        }
      );
    } catch {
      resolve(false);
    }
  });
}

async function installWindowsStartupTaskAsync({ exePath, taskName = TASK_NAME, delaySeconds = 30 } = {}) {
  if (process.platform !== 'win32' || !exePath) {
    return { ok: false, mode: 'UNSUPPORTED', error: 'Not running on Windows or missing exePath' };
  }

  cleanupLegacyStartupUrlShortcut();

  const tryCreateWithModeAsync = (triggerMode, runHighest) =>
    new Promise((resolve) => {
      const tmpXml = path.join(os.tmpdir(), `labryo-task-${process.pid}-${Date.now()}.xml`);
      const cleanupTmp = () => {
        fs.promises.unlink(tmpXml).catch(() => {});
      };
      try {
        const xml = buildStartupTaskXml({ exePath, args: '--hidden', triggerMode, delaySeconds, runHighest });
        const bom = Buffer.from([0xff, 0xfe]);
        const body = Buffer.from(xml, 'utf16le');
        fs.promises
          .writeFile(tmpXml, Buffer.concat([bom, body]))
          .then(() => {
            execFile(
              'schtasks.exe',
              ['/Create', '/TN', taskName, '/XML', tmpXml, '/F'],
              { windowsHide: true, timeout: 6000 },
              (err) => {
                cleanupTmp();
                resolve(!err);
              }
            );
          })
          .catch(() => {
            cleanupTmp();
            resolve(false);
          });
      } catch {
        cleanupTmp();
        resolve(false);
      }
    });

  if (await tryCreateWithModeAsync('BOOT_AND_LOGON', true)) {
    return { ok: true, mode: 'TASK_SCHEDULER_BOOT', taskName };
  }
  if (await tryCreateWithModeAsync('LOGON_ONLY', false)) {
    return { ok: true, mode: 'TASK_SCHEDULER_LOGON', taskName };
  }
  return { ok: false, mode: 'LOGIN_ITEM_FALLBACK' };
}

function installWindowsStartupTask({ exePath, taskName = TASK_NAME, delaySeconds = 30 } = {}) {
  if (process.platform !== 'win32' || !exePath) {
    return { ok: false, mode: 'UNSUPPORTED', error: 'Not running on Windows or missing exePath' };
  }

  cleanupLegacyStartupUrlShortcut();

  const tryCreateWithMode = (triggerMode, runHighest) => {
    const tmpXml = path.join(os.tmpdir(), `labryo-task-${process.pid}-${Date.now()}.xml`);
    try {
      const xml = buildStartupTaskXml({ exePath, args: '--hidden', triggerMode, delaySeconds, runHighest });
      // Task Scheduler XML expects UTF-16LE with BOM
      const bom = Buffer.from([0xff, 0xfe]);
      const body = Buffer.from(xml, 'utf16le');
      fs.writeFileSync(tmpXml, Buffer.concat([bom, body]));
      execFileSync('schtasks.exe', ['/Create', '/TN', taskName, '/XML', tmpXml, '/F'], {
        stdio: 'pipe',
        windowsHide: true,
        timeout: 6000,
      });
      return true;
    } catch {
      return false;
    } finally {
      try {
        if (fs.existsSync(tmpXml)) fs.unlinkSync(tmpXml);
      } catch {}
    }
  };

  // 1. Prefer full BootTrigger (PT30S delayed) + LogonTrigger (works when elevated / installed by setup)
  if (tryCreateWithMode('BOOT_AND_LOGON', true)) {
    return { ok: true, mode: 'TASK_SCHEDULER_BOOT', taskName };
  }

  // 2. Fallback to standard user LogonTrigger task (no UAC needed, still has RestartOnFailure PT1M x999)
  if (tryCreateWithMode('LOGON_ONLY', false)) {
    return { ok: true, mode: 'TASK_SCHEDULER_LOGON', taskName };
  }

  return { ok: false, mode: 'LOGIN_ITEM_FALLBACK' };
}

function removeWindowsStartupTask(taskName = TASK_NAME) {
  cleanupLegacyStartupUrlShortcut();
  if (process.platform !== 'win32') return true;
  try {
    execFileSync('schtasks.exe', ['/Delete', '/TN', taskName, '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 5000,
    });
    return true;
  } catch {
    // Task may already be absent
    return !isWindowsStartupTaskInstalled(taskName);
  }
}

module.exports = {
  TASK_NAME,
  CONFIG_FILENAME,
  loadAutostartPreference,
  saveAutostartPreference,
  cleanupLegacyStartupUrlShortcut,
  buildStartupTaskXml,
  isWindowsStartupTaskInstalled,
  isWindowsStartupTaskInstalledAsync,
  installWindowsStartupTask,
  installWindowsStartupTaskAsync,
  removeWindowsStartupTask,
};
