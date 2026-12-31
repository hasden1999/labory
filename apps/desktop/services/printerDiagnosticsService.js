'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { resolveTargetPrinterName } = require('./cashDrawerService');

const INSPECT_TIMEOUT_MS = 10000;
const OPEN_SETTINGS_COOLDOWN_MS = 600;
const VALID_SETTINGS_MODES = new Set(['preferences', 'properties']);

function normalizePrinterSettingsMode(mode) {
  const normalized = typeof mode === 'string' ? mode.trim().toLowerCase() : '';
  return VALID_SETTINGS_MODES.has(normalized) ? normalized : 'preferences';
}

function resolvePrinterInspectScriptPath(options = {}) {
  const isPackaged = Boolean(options.isPackaged);
  const resourcesPath =
    typeof options.resourcesPath === 'string' ? options.resourcesPath : process.resourcesPath || '';
  const baseDir = typeof options.baseDir === 'string' && options.baseDir ? options.baseDir : __dirname;
  const fsMod = options.fs || fs;
  const osMod = options.os || os;

  const candidates = [];
  if (isPackaged && resourcesPath) {
    candidates.push(path.join(resourcesPath, 'app.asar.unpacked', 'services', 'printerInspect.ps1'));
    candidates.push(path.join(resourcesPath, 'services', 'printerInspect.ps1'));
    candidates.push(
      path.join(resourcesPath, 'engine', 'standalone', 'apps', 'desktop', 'services', 'printerInspect.ps1')
    );
  }
  candidates.push(path.join(baseDir, 'printerInspect.ps1'));
  candidates.push(path.join(baseDir, 'services', 'printerInspect.ps1'));

  const found =
    candidates.find((candidate) => {
      try {
        return Boolean(candidate && fsMod.existsSync(candidate));
      } catch {
        return false;
      }
    }) || null;

  if (!found) return null;

  if (found.includes('app.asar') && !found.includes('app.asar.unpacked')) {
    try {
      const tempScript = path.join(osMod.tmpdir(), 'labryo-printerInspect.ps1');
      fsMod.writeFileSync(tempScript, fsMod.readFileSync(found));
      return tempScript;
    } catch {
      return null;
    }
  }

  return found;
}

function parsePrinterInspectJson(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && typeof parsed.ok === 'boolean') {
        return parsed;
      }
    } catch {}
  }
  return null;
}

function createPrinterDiagnosticsController(deps = {}) {
  const execFileFn = typeof deps.execFile === 'function' ? deps.execFile : childProcess.execFile;
  const spawnFn = typeof deps.spawn === 'function' ? deps.spawn : childProcess.spawn;
  const platform = typeof deps.platform === 'string' ? deps.platform : process.platform;
  const nowFn = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const timeoutMs =
    deps.timeoutMs !== undefined && Number.isFinite(Number(deps.timeoutMs)) && Number(deps.timeoutMs) > 0
      ? Number(deps.timeoutMs)
      : INSPECT_TIMEOUT_MS;
  const cooldownMs =
    deps.cooldownMs !== undefined && Number.isFinite(Number(deps.cooldownMs))
      ? Math.max(0, Number(deps.cooldownMs))
      : OPEN_SETTINGS_COOLDOWN_MS;
  const resolveScriptPathFn =
    typeof deps.resolveScriptPath === 'function'
      ? deps.resolveScriptPath
      : () =>
          resolvePrinterInspectScriptPath({
            isPackaged: Boolean(deps.isPackaged),
            resourcesPath: deps.resourcesPath,
            baseDir: deps.baseDir,
            fs: deps.fs,
            os: deps.os,
          });
  const logger = deps.logger || console;

  let lastOpenAt = 0;

  function validatePrinterRequest(params) {
    const safeParams = params && typeof params === 'object' ? params : {};
    const installedPrinters = Array.isArray(safeParams.installedPrinters) ? safeParams.installedPrinters : [];
    const requestedName =
      safeParams.deviceName !== undefined ? safeParams.deviceName : safeParams.printerName;
    const hasRequestedName = typeof requestedName === 'string' && requestedName.trim().length > 0;
    const verifiedPrinterName = resolveTargetPrinterName(requestedName, installedPrinters);

    if (!verifiedPrinterName) {
      if (installedPrinters.length === 0) {
        return { ok: false, error: 'لا توجد طابعات مثبّتة على هذا الحاسوب.' };
      }
      if (hasRequestedName) {
        return { ok: false, error: 'الطابعة المحددة غير موجودة ضمن الطابعات المثبّتة حالياً.' };
      }
      return { ok: false, error: 'لم يتم تحديد طابعة ولا توجد طابعة افتراضية على النظام.' };
    }

    return { ok: true, printerName: verifiedPrinterName };
  }

  const inFlightInspects = new Map();

  async function inspectPrinter(params = {}) {
    if (platform !== 'win32') {
      return {
        success: false,
        error: 'فحص إعدادات طابعة ويندوز متاح على نظام ويندوز فقط.',
      };
    }

    const check = validatePrinterRequest(params);
    if (!check.ok) {
      return { success: false, error: check.error };
    }

    const scriptPath = resolveScriptPathFn();
    if (!scriptPath) {
      return {
        success: false,
        error: 'تعذر العثور على أداة فحص الطابعة (printerInspect.ps1).',
      };
    }

    const inflightKey = check.printerName.toLowerCase();
    const existingPromise = inFlightInspects.get(inflightKey);
    if (existingPromise) {
      return await existingPromise;
    }

    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-PrinterName',
      check.printerName,
    ];

    const runPromise = new Promise((resolve) => {
      try {
        execFileFn(
          'powershell.exe',
          args,
          { timeout: timeoutMs, windowsHide: true },
          (err, stdout, stderr) => {
            const parsed = parsePrinterInspectJson(typeof stdout === 'string' ? stdout : String(stdout || ''));
            if (parsed && parsed.ok === true && !err) {
              const paperWidthMm = Number.isFinite(Number(parsed.paperWidthMm)) ? Number(parsed.paperWidthMm) : 0;
              const paperHeightMm = Number.isFinite(Number(parsed.paperHeightMm)) ? Number(parsed.paperHeightMm) : 0;
              const landscape = Boolean(parsed.landscape);
              const boundsWidthMm =
                Number.isFinite(Number(parsed.boundsWidthMm)) && Number(parsed.boundsWidthMm) > 0
                  ? Number(parsed.boundsWidthMm)
                  : landscape
                    ? paperHeightMm
                    : paperWidthMm;
              const boundsHeightMm =
                Number.isFinite(Number(parsed.boundsHeightMm)) && Number(parsed.boundsHeightMm) > 0
                  ? Number(parsed.boundsHeightMm)
                  : landscape
                    ? paperWidthMm
                    : paperHeightMm;
              resolve({
                success: true,
                printerName: String(parsed.printerName || check.printerName),
                paperName: String(parsed.paperName || ''),
                paperWidthMm,
                paperHeightMm,
                boundsWidthMm,
                boundsHeightMm,
                landscape,
                dpiX: Number.isFinite(Number(parsed.dpiX)) ? Number(parsed.dpiX) : 0,
                dpiY: Number.isFinite(Number(parsed.dpiY)) ? Number(parsed.dpiY) : 0,
                hardMarginXMm: Number.isFinite(Number(parsed.hardMarginXMm)) ? Number(parsed.hardMarginXMm) : 0,
                hardMarginYMm: Number.isFinite(Number(parsed.hardMarginYMm)) ? Number(parsed.hardMarginYMm) : 0,
              });
              return;
            }
            if (parsed && parsed.ok === false) {
              resolve({
                success: false,
                error: parsed.message
                  ? `تعذر قراءة إعدادات الطابعة: ${String(parsed.message)}`
                  : 'تعذر قراءة إعدادات الطابعة من نظام الطباعة.',
              });
              return;
            }
            if (err) {
              const isTimeout = Boolean(err.killed || err.code === 'ETIMEDOUT');
              logger?.warn?.(
                `[PrinterDiagnostics] Inspect failed (code=${err.code || '?'}): ${String(
                  stderr || err.message || ''
                ).slice(0, 180)}`
              );
              resolve({
                success: false,
                error: isTimeout
                  ? 'انتهت مهلة قراءة إعدادات الطابعة من ويندوز.'
                  : 'تعذر قراءة إعدادات الطابعة من نظام ويندوز.',
              });
              return;
            }
            resolve({
              success: false,
              error: 'استجابة غير متوقعة من أداة فحص الطابعة.',
            });
          }
        );
      } catch (invokeErr) {
        resolve({
          success: false,
          error: invokeErr?.message || 'تعذر تشغيل فحص الطابعة.',
        });
      }
    });

    inFlightInspects.set(inflightKey, runPromise);
    try {
      return await runPromise;
    } finally {
      if (inFlightInspects.get(inflightKey) === runPromise) {
        inFlightInspects.delete(inflightKey);
      }
    }
  }

  function openPrinterSettings(params = {}) {
    if (platform !== 'win32') {
      return {
        success: false,
        error: 'فتح إعدادات الطابعة متاح على نظام ويندوز فقط.',
      };
    }

    const nowMs = Number(nowFn());
    if (lastOpenAt > 0 && cooldownMs > 0 && nowMs - lastOpenAt < cooldownMs) {
      return {
        success: false,
        error: 'جاري فتح نافذة إعدادات الطابعة بالفعل.',
      };
    }

    const check = validatePrinterRequest(params);
    if (!check.ok) {
      return { success: false, error: check.error };
    }

    const safeMode = normalizePrinterSettingsMode(params?.mode);
    const modeFlag = safeMode === 'properties' ? '/p' : '/e';
    const args = ['printui.dll,PrintUIEntry', modeFlag, '/n', check.printerName];

    try {
      const child = spawnFn('rundll32.exe', args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      lastOpenAt = nowMs;
      if (child && typeof child.on === 'function') {
        child.on('error', (err) => {
          logger?.warn?.('[PrinterDiagnostics] Failed to launch rundll32 printui:', err?.message || err);
        });
      }
      if (child && typeof child.unref === 'function') {
        child.unref();
      }
      return {
        success: true,
        printerName: check.printerName,
        mode: safeMode,
      };
    } catch (err) {
      return {
        success: false,
        error: err?.message || 'تعذر فتح نافذة إعدادات الطابعة في ويندوز.',
      };
    }
  }

  return {
    inspectPrinter,
    openPrinterSettings,
  };
}

module.exports = {
  INSPECT_TIMEOUT_MS,
  OPEN_SETTINGS_COOLDOWN_MS,
  normalizePrinterSettingsMode,
  resolvePrinterInspectScriptPath,
  parsePrinterInspectJson,
  createPrinterDiagnosticsController,
};
