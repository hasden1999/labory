'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

const CASH_DRAWER_COOLDOWN_MS = 800;
const CASH_DRAWER_EXEC_TIMEOUT_MS = 6000;
const VALID_CASH_DRAWER_PINS = new Set(['pin2', 'pin5', 'both']);
const CONTROL_CHARS_RE = /[\r\n\0]/;

function normalizeCashDrawerPin(pin) {
  const normalized = typeof pin === 'string' ? pin.trim().toLowerCase() : '';
  return VALID_CASH_DRAWER_PINS.has(normalized) ? normalized : 'pin2';
}

/**
 * Strictly validates the requested printer name against live installed Windows printers.
 * - Non-empty requestedName MUST match an installed printer's exact `p.name`.
 * - Empty/omitted requestedName falls back ONLY to the printer marked `p.isDefault === true`.
 * - Unknown names, control characters, or spoofed strings are rejected (returns null).
 */
function resolveTargetPrinterName(requestedName, installedPrinters) {
  if (!Array.isArray(installedPrinters) || installedPrinters.length === 0) {
    return null;
  }

  const validPrinters = installedPrinters.filter(
    (p) =>
      p &&
      typeof p.name === 'string' &&
      p.name.trim().length > 0 &&
      !CONTROL_CHARS_RE.test(p.name)
  );
  if (validPrinters.length === 0) {
    return null;
  }

  const hasRawRequested = typeof requestedName === 'string' && requestedName.trim().length > 0;
  if (!hasRawRequested) {
    const defaultPrinter = validPrinters.find((p) => Boolean(p.isDefault));
    return defaultPrinter ? defaultPrinter.name : null;
  }

  if (CONTROL_CHARS_RE.test(requestedName)) {
    return null;
  }

  const trimmedRequested = requestedName.trim();
  const matched = validPrinters.find(
    (p) => p.name === requestedName || p.name === trimmedRequested
  );
  return matched ? matched.name : null;
}

/**
 * Resolves cashDrawerKick.ps1 across packaged (app.asar.unpacked -> resources/services)
 * and dev (__dirname) layouts, with a safe temp-copy fallback if resolved inside an .asar archive.
 */
function resolveCashDrawerScriptPath(options = {}) {
  const isPackaged = Boolean(options.isPackaged);
  const resourcesPath =
    typeof options.resourcesPath === 'string' ? options.resourcesPath : process.resourcesPath || '';
  const baseDir = typeof options.baseDir === 'string' && options.baseDir ? options.baseDir : __dirname;
  const fsMod = options.fs || fs;
  const osMod = options.os || os;

  const candidates = [];
  if (isPackaged && resourcesPath) {
    candidates.push(path.join(resourcesPath, 'app.asar.unpacked', 'services', 'cashDrawerKick.ps1'));
    candidates.push(path.join(resourcesPath, 'services', 'cashDrawerKick.ps1'));
    candidates.push(
      path.join(resourcesPath, 'engine', 'standalone', 'apps', 'desktop', 'services', 'cashDrawerKick.ps1')
    );
  }
  candidates.push(path.join(baseDir, 'cashDrawerKick.ps1'));
  candidates.push(path.join(baseDir, 'services', 'cashDrawerKick.ps1'));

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
      const tempScript = path.join(osMod.tmpdir(), 'labryo-cashDrawerKick.ps1');
      fsMod.writeFileSync(tempScript, fsMod.readFileSync(found));
      return tempScript;
    } catch {
      return null;
    }
  }

  return found;
}

function parseCashDrawerJsonOutput(stdout) {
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

function formatCashDrawerFailureMessage(parsed) {
  const code = Number(parsed?.win32Error || 0);
  const rawMsg = typeof parsed?.message === 'string' ? parsed.message.trim() : '';
  if (code === 1801) {
    return 'اسم الطابعة غير صالح أو لم تعد الطابعة متاحة في نظام الطباعة (Win32 1801).';
  }
  if (code === 5) {
    return 'لا توجد صلاحية كافية للوصول إلى طابعة الفواتير (Win32 5).';
  }
  if (code === 1804) {
    return 'تعريف الطابعة يرفض أوامر RAW/XPS_PASS المباشرة لفتح الدرج (Win32 1804).';
  }
  if (rawMsg) {
    return `تعذر إرسال أمر فتح درج النقد: ${rawMsg}`;
  }
  return 'تعذر إرسال أمر فتح درج النقد إلى الطابعة.';
}

function createCashDrawerController(deps = {}) {
  const execFileFn = typeof deps.execFile === 'function' ? deps.execFile : childProcess.execFile;
  const platform = typeof deps.platform === 'string' ? deps.platform : process.platform;
  const nowFn = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const cooldownMs =
    deps.cooldownMs !== undefined && Number.isFinite(Number(deps.cooldownMs))
      ? Math.max(0, Number(deps.cooldownMs))
      : CASH_DRAWER_COOLDOWN_MS;
  const timeoutMs =
    deps.timeoutMs !== undefined && Number.isFinite(Number(deps.timeoutMs)) && Number(deps.timeoutMs) > 0
      ? Number(deps.timeoutMs)
      : CASH_DRAWER_EXEC_TIMEOUT_MS;
  const resolveScriptPathFn =
    typeof deps.resolveScriptPath === 'function'
      ? deps.resolveScriptPath
      : () =>
          resolveCashDrawerScriptPath({
            isPackaged: Boolean(deps.isPackaged),
            resourcesPath: deps.resourcesPath,
            baseDir: deps.baseDir,
            fs: deps.fs,
            os: deps.os,
          });
  const logger = deps.logger || console;

  let lastKickAt = 0;
  let inFlight = false;

  async function openCashDrawer(params = {}) {
    if (platform !== 'win32') {
      return {
        success: false,
        error: 'فتح درج النقد متاح على نظام ويندوز فقط.',
      };
    }

    if (inFlight) {
      return {
        success: false,
        error: 'جاري إرسال أمر فتح درج النقد بالفعل، يرجى الانتظار لحظة.',
      };
    }

    const nowMs = Number(nowFn());
    if (lastKickAt > 0 && cooldownMs > 0 && nowMs - lastKickAt < cooldownMs) {
      return {
        success: false,
        error: 'يرجى الانتظار لحظة قصيرة قبل فتح درج النقد مرة أخرى.',
      };
    }

    const safeParams = params && typeof params === 'object' ? params : {};
    const installedPrinters = Array.isArray(safeParams.installedPrinters) ? safeParams.installedPrinters : [];
    const requestedName =
      safeParams.deviceName !== undefined ? safeParams.deviceName : safeParams.printerName;
    const hasRequestedName = typeof requestedName === 'string' && requestedName.trim().length > 0;

    const verifiedPrinterName = resolveTargetPrinterName(requestedName, installedPrinters);
    if (!verifiedPrinterName) {
      if (installedPrinters.length === 0) {
        return {
          success: false,
          error: 'لا توجد طابعات مثبّتة على هذا الحاسوب.',
        };
      }
      if (hasRequestedName) {
        return {
          success: false,
          error: 'الطابعة المحددة غير موجودة ضمن الطابعات المثبّتة حالياً.',
        };
      }
      return {
        success: false,
        error: 'لم يتم تحديد طابعة فواتير ولا توجد طابعة افتراضية على النظام.',
      };
    }

    const safePin = normalizeCashDrawerPin(safeParams.pin);
    const scriptPath = resolveScriptPathFn();
    if (!scriptPath) {
      return {
        success: false,
        error: 'تعذر العثور على ملف تشغيل درج النقد (cashDrawerKick.ps1).',
      };
    }

    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-PrinterName',
      verifiedPrinterName,
      '-Pin',
      safePin,
    ];

    inFlight = true;
    lastKickAt = nowMs;

    try {
      return await new Promise((resolve) => {
        try {
          execFileFn(
            'powershell.exe',
            args,
            { timeout: timeoutMs, windowsHide: true },
            (err, stdout, stderr) => {
              const parsed = parseCashDrawerJsonOutput(typeof stdout === 'string' ? stdout : String(stdout || ''));
              if (parsed) {
                const datatype = typeof parsed.datatype === 'string' ? parsed.datatype : '';
                const win32Error = Number.isFinite(Number(parsed.win32Error)) ? Number(parsed.win32Error) : 0;
                if (parsed.ok === true && !err) {
                  resolve({
                    success: true,
                    datatype: datatype || 'RAW',
                    win32Error: 0,
                  });
                  return;
                }
                resolve({
                  success: false,
                  ...(datatype ? { datatype } : {}),
                  win32Error,
                  error: formatCashDrawerFailureMessage(parsed),
                });
                return;
              }

              if (err) {
                const isTimeout = Boolean(err.killed || err.code === 'ETIMEDOUT');
                logger?.warn?.(
                  `[CashDrawer] PowerShell execution failed (code=${err.code || '?'}): ${String(
                    stderr || err.message || ''
                  ).slice(0, 180)}`
                );
                resolve({
                  success: false,
                  error: isTimeout
                    ? 'انتهت مهلة الاتصال بطابعة الفواتير لفتح درج النقد.'
                    : 'تعذر تنفيذ أمر فتح درج النقد عبر نظام الطباعة في ويندوز.',
                });
                return;
              }

              resolve({
                success: false,
                error: 'استجابة غير متوقعة من خدمة فتح درج النقد.',
              });
            }
          );
        } catch (invokeErr) {
          resolve({
            success: false,
            error: invokeErr?.message || 'تعذر تشغيل أمر فتح درج النقد.',
          });
        }
      });
    } finally {
      inFlight = false;
    }
  }

  return {
    openCashDrawer,
  };
}

module.exports = {
  CASH_DRAWER_COOLDOWN_MS,
  CASH_DRAWER_EXEC_TIMEOUT_MS,
  normalizeCashDrawerPin,
  resolveTargetPrinterName,
  resolveCashDrawerScriptPath,
  parseCashDrawerJsonOutput,
  createCashDrawerController,
};
