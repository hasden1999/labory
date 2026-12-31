export interface ElectronPrinterInfo {
  name: string;
  displayName: string;
  description?: string;
  status: number;
  isDefault: boolean;
}

export interface DirectPrintOptions {
  silent?: boolean;
  paperSize?: 'A4' | 'A5';
  pageSizeMm?: { width: number; height: number };
  deviceName?: string;
  isBarcode?: boolean;
  barcodeDriverMode?: 'AUTO_EXACT' | 'FORCE_LANDSCAPE' | 'USE_DRIVER_DEFAULTS';
  barcodeRotationDeg?: 0 | 90 | 180 | 270;
  isThermalReceipt?: boolean;
  thermalWidthMm?: 80 | 58;
  copies?: number;
  feedExtraMm?: number;
}

export function getWorkstationId(): string {
  if (typeof window === 'undefined') return 'default';
  try {
    let wsId = window.localStorage.getItem('labryo_workstation_id');
    if (!wsId) {
      wsId = `ws-${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem('labryo_workstation_id', wsId);
    }
    return wsId;
  } catch {
    return 'default';
  }
}

export function resolveConfiguredBarcodePrinter(labProfile?: any): string {
  if (!labProfile) return '';
  try {
    const wsId = getWorkstationId();
    const wsPref = labProfile?.printerPrefs?.[wsId];
    if (wsPref && typeof wsPref.barcodePrinterName === 'string' && wsPref.barcodePrinterName.trim()) {
      return wsPref.barcodePrinterName.trim();
    }
  } catch {}
  return typeof labProfile?.barcodePrinterName === 'string' ? labProfile.barcodePrinterName.trim() : '';
}

export function resolveConfiguredPosReceiptPrinter(labProfile?: any): string {
  if (!labProfile) return '';
  try {
    const wsId = getWorkstationId();
    const wsPref = labProfile?.printerPrefs?.[wsId];
    if (wsPref && typeof wsPref.posReceiptPrinterName === 'string' && wsPref.posReceiptPrinterName.trim()) {
      return wsPref.posReceiptPrinterName.trim();
    }
  } catch {}
  return typeof labProfile?.posReceiptPrinterName === 'string'
    ? labProfile.posReceiptPrinterName.trim()
    : '';
}

export interface OpenCashDrawerResult {
  success: boolean;
  mode: 'electron-desktop' | 'unsupported';
  datatype?: string;
  win32Error?: number;
  error?: string;
}

export async function openDesktopCashDrawer(params?: {
  deviceName?: string;
  pin?: 'pin2' | 'pin5' | 'both';
}): Promise<OpenCashDrawerResult> {
  if (typeof window === 'undefined') {
    return {
      success: false,
      mode: 'unsupported',
      error: 'فتح درج النقود متاح فقط من تطبيق سطح المكتب.',
    };
  }
  try {
    const desktop = (window as any).electronDesktop;
    if (!desktop || typeof desktop.openCashDrawer !== 'function') {
      return {
        success: false,
        mode: 'unsupported',
        error: 'فتح درج النقود غير مدعوم في المتصفح — يتطلب تطبيق سطح المكتب.',
      };
    }
    const safePin = params?.pin === 'pin5' || params?.pin === 'both' ? params.pin : 'pin2';
    const res = await desktop.openCashDrawer({
      deviceName: typeof params?.deviceName === 'string' ? params.deviceName.trim() : '',
      pin: safePin,
    });
    if (res && res.success) {
      return {
        success: true,
        mode: 'electron-desktop',
        ...(typeof res.datatype === 'string' ? { datatype: res.datatype } : {}),
        ...(typeof res.win32Error === 'number' ? { win32Error: res.win32Error } : {}),
      };
    }
    return {
      success: false,
      mode: 'electron-desktop',
      ...(typeof res?.datatype === 'string' ? { datatype: res.datatype } : {}),
      ...(typeof res?.win32Error === 'number' ? { win32Error: res.win32Error } : {}),
      error: res?.error || 'تعذر إرسال أمر فتح درج النقود إلى الطابعة.',
    };
  } catch (err: any) {
    return {
      success: false,
      mode: 'electron-desktop',
      error: err?.message || 'حدث خطأ أثناء محاولة فتح درج النقود.',
    };
  }
}

export interface DirectPrintResult {
  success: boolean;
  mode: 'electron-silent' | 'browser-fallback';
  error?: string;
}

/**
 * Extracts sampleId from `/api/samples/<id>/print` URLs (ignoring barcode/receipt endpoints).
 */
export function extractSampleIdFromPrintPath(pathname: string): string | null {
  const m = /^\/api\/samples\/([^/]+)\/print\/?$/i.exec(String(pathname || '').trim());
  if (!m || !m[1]) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/**
 * Best-effort notification to stamp printedAt / increment printCount & freeze demographic snapshots (AUD-31 / AUD-123).
 */
function notifySampleMarkedPrinted(
  sampleId: string | null,
  meta: { source: string; section?: string; paperSize?: string; customReportDate?: string }
): void {
  if (!sampleId || typeof fetch !== 'function') return;
  try {
    void fetch(`/api/samples/${encodeURIComponent(sampleId)}/mark-printed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meta),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

/**
 * Always resolves a concrete paper size ('A4' | 'A5') for non-barcode print jobs so Electron
 * never omits `pageSize` and falls back to Windows default US Letter (which is 17.6mm shorter
 * than A4 and clips/drops report footers).
 */
export function resolveSafeReportPaperSize(
  urlObj: Pick<URL, 'pathname' | 'searchParams'>,
  explicitPaperSize?: 'A4' | 'A5'
): 'A4' | 'A5' {
  if (explicitPaperSize === 'A5' || explicitPaperSize === 'A4') {
    return explicitPaperSize;
  }
  const paramSize = urlObj.searchParams.get('paperSize')?.toUpperCase().trim();
  if (paramSize === 'A5' || paramSize === 'A4') {
    return paramSize;
  }
  if (urlObj.pathname.includes('/receipt')) {
    return 'A5';
  }
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem('labryo_default_paper_size')?.toUpperCase().trim();
      if (stored === 'A5' || stored === 'A4') {
        return stored;
      }
    } catch {}
  }
  return 'A4';
}

/**
 * Direct printing utility.
 * - Inside Electron desktop: sends a silent print job directly to the selected
 *   (or Windows default) printer with the exact requested paper size (A4/A5),
 *   without displaying the OS print dialog.
 * - In standard LAN browsers: falls back to hidden in-page iframe printing.
 */
export async function printUrlDirectly(
  rawUrl: string,
  options: DirectPrintOptions = {}
): Promise<DirectPrintResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { success: false, mode: 'browser-fallback', error: 'No browser environment' };
  }

  try {
    const urlObj = new URL(rawUrl, window.location.origin);
    const isBarcode = Boolean(options.isBarcode || urlObj.pathname.includes('/barcode'));
    const isThermalReceipt = Boolean(
      options.isThermalReceipt || urlObj.pathname.includes('/pos-receipt')
    );
    const reportSampleId =
      isBarcode || isThermalReceipt ? null : extractSampleIdFromPrintPath(urlObj.pathname);

    urlObj.searchParams.delete('autoprint');
    urlObj.searchParams.delete('embed');
    urlObj.searchParams.delete('preview');

    if (isThermalReceipt) {
      // Render flush receipt content without preview chrome so Electron measures exact roll height
      urlObj.searchParams.set('embed', '1');
      if (options.thermalWidthMm && !urlObj.searchParams.has('width')) {
        urlObj.searchParams.set('width', `${options.thermalWidthMm}mm`);
      }
      if (typeof options.feedExtraMm === 'number' && !urlObj.searchParams.has('feedExtraMm')) {
        urlObj.searchParams.set('feedExtraMm', String(options.feedExtraMm));
      }
    }

    if (!isBarcode && !isThermalReceipt && !urlObj.searchParams.has('force')) {
      urlObj.searchParams.set('force', 'true');
    }

    let resolvedPaperSize: 'A4' | 'A5' | undefined;
    if (!isBarcode && !isThermalReceipt) {
      resolvedPaperSize = resolveSafeReportPaperSize(urlObj, options.paperSize);
      urlObj.searchParams.set('paperSize', resolvedPaperSize);
    }

    if (isBarcode && options.pageSizeMm) {
      if (!urlObj.searchParams.has('widthMm')) {
        urlObj.searchParams.set('widthMm', String(options.pageSizeMm.width));
      }
      if (!urlObj.searchParams.has('heightMm')) {
        urlObj.searchParams.set('heightMm', String(options.pageSizeMm.height));
      }
    }
    if (isBarcode && options.barcodeDriverMode && options.barcodeDriverMode !== 'AUTO_EXACT') {
      if (!urlObj.searchParams.has('driverMode')) {
        urlObj.searchParams.set('driverMode', options.barcodeDriverMode);
      }
    }
    if (isBarcode && options.barcodeRotationDeg) {
      if (!urlObj.searchParams.has('rotation')) {
        urlObj.searchParams.set('rotation', String(options.barcodeRotationDeg));
      }
    }

    // Prevent double-counting printCount when we explicitly call /mark-printed after confirmed dispatch
    if (reportSampleId) {
      urlObj.searchParams.set('skipMarkPrinted', '1');
    }

    urlObj.searchParams.set('_t', String(Date.now()));
    const finalPath = urlObj.pathname + urlObj.search;
    const printSection = urlObj.searchParams.get('section') || 'all';
    const customReportDate = urlObj.searchParams.get('reportDate')?.trim() || undefined;

    const desktop = (window as any).electronDesktop;
    if (desktop && typeof desktop.printDocument === 'function') {
      const fullUrl = window.location.origin + finalPath;
      let storedDeviceToken = '';
      try {
        const rawTok = window.localStorage.getItem('labryo_device_token');
        if (rawTok && /^lab_[0-9a-f]{48}$/.test(rawTok.trim())) {
          storedDeviceToken = rawTok.trim();
        }
      } catch {}
      const printPayload = isThermalReceipt
        ? {
            silent: options.silent ?? true,
            isThermalReceipt: true,
            thermalWidthMm: options.thermalWidthMm,
            copies: options.copies,
            feedExtraMm: options.feedExtraMm,
            deviceName: options.deviceName || '',
            ...(storedDeviceToken ? { deviceToken: storedDeviceToken } : {}),
          }
        : {
            silent: options.silent ?? true,
            paperSize: resolvedPaperSize,
            ...(options.pageSizeMm ? { pageSizeMm: options.pageSizeMm } : {}),
            ...(isBarcode && options.barcodeDriverMode
              ? { barcodeDriverMode: options.barcodeDriverMode }
              : {}),
            ...(isBarcode && options.barcodeRotationDeg !== undefined
              ? { barcodeRotationDeg: options.barcodeRotationDeg }
              : {}),
            deviceName: options.deviceName || '',
            ...(storedDeviceToken ? { deviceToken: storedDeviceToken } : {}),
          };
      const res = await desktop.printDocument(fullUrl, printPayload);
      if (res && res.success) {
        if (!isThermalReceipt && reportSampleId) {
          notifySampleMarkedPrinted(reportSampleId, {
            source: 'electron-silent',
            section: printSection,
            paperSize: resolvedPaperSize || 'A4',
            ...(customReportDate ? { customReportDate } : {}),
          });
        }
        return { success: true, mode: 'electron-silent' };
      }
      return {
        success: false,
        mode: 'electron-silent',
        error: res?.failureReason || res?.error || 'تعذر إرسال أمر الطباعة إلى الطابعة',
      };
    }

    // Standard web browser fallback (outside Electron desktop)
    const frameId = 'labryo-direct-print-iframe';
    const existing = document.getElementById(frameId);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }

    const iframe = document.createElement('iframe');
    iframe.id = frameId;
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.zIndex = '-1';

    let hasPrinted = false;
    const triggerPrint = () => {
      if (hasPrinted) return;
      hasPrinted = true;
      try {
        const cw = iframe.contentWindow;
        if (cw) {
          if (!isThermalReceipt && reportSampleId) {
            notifySampleMarkedPrinted(reportSampleId, {
              source: 'browser-iframe',
              section: printSection,
              paperSize: resolvedPaperSize || 'A4',
              ...(customReportDate ? { customReportDate } : {}),
            });
          }
          cw.focus();
          cw.print();
        }
      } catch (err) {
        console.warn('[DirectPrint] iframe print error:', err);
      }
    };

    iframe.onload = () => {
      try {
        const cw = iframe.contentWindow as any;
        const doc = cw?.document;
        if (doc?.fonts?.ready) {
          doc.fonts.ready
            .then(() => setTimeout(triggerPrint, 120))
            .catch(() => setTimeout(triggerPrint, 150));
        } else {
          setTimeout(triggerPrint, 180);
        }
      } catch {
        setTimeout(triggerPrint, 200);
      }
    };

    iframe.src = finalPath;
    document.body.appendChild(iframe);
    return { success: true, mode: 'browser-fallback' };
  } catch (err: any) {
    console.error('[DirectPrint] Failed to initialize direct print:', err);
    return { success: false, mode: 'browser-fallback', error: err?.message || 'Print initialization failed' };
  }
}

export async function getDesktopPrinters(): Promise<ElectronPrinterInfo[]> {
  if (typeof window === 'undefined') return [];
  try {
    const desktop = (window as any).electronDesktop;
    if (desktop && typeof desktop.getPrinters === 'function') {
      const res = await desktop.getPrinters();
      return Array.isArray(res?.printers) ? res.printers : [];
    }
  } catch {}
  return [];
}

export interface DesktopPrinterInspectionResult {
  success: boolean;
  mode: 'electron-desktop' | 'unsupported';
  printerName?: string;
  paperName?: string;
  paperWidthMm?: number;
  paperHeightMm?: number;
  boundsWidthMm?: number;
  boundsHeightMm?: number;
  landscape?: boolean;
  dpiX?: number;
  dpiY?: number;
  hardMarginXMm?: number;
  hardMarginYMm?: number;
  error?: string;
}

export interface DesktopOpenPrinterSettingsResult {
  success: boolean;
  mode: 'electron-desktop' | 'unsupported';
  printerName?: string;
  settingsMode?: 'preferences' | 'properties';
  error?: string;
}

export function isDesktopPrinterToolsAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  const desktop = (window as any).electronDesktop;
  return Boolean(
    desktop &&
      typeof desktop.inspectPrinter === 'function' &&
      typeof desktop.openPrinterSettings === 'function'
  );
}

export async function inspectDesktopPrinter(
  deviceName?: string
): Promise<DesktopPrinterInspectionResult> {
  if (typeof window === 'undefined') {
    return {
      success: false,
      mode: 'unsupported',
      error: 'فحص إعدادات الطابعة متاح فقط داخل تطبيق سطح المكتب.',
    };
  }
  try {
    const desktop = (window as any).electronDesktop;
    if (!desktop || typeof desktop.inspectPrinter !== 'function') {
      return {
        success: false,
        mode: 'unsupported',
        error: 'فحص الطابعة غير متاح في المتصفح — يتطلب تطبيق سطح المكتب.',
      };
    }
    const res = await desktop.inspectPrinter({
      deviceName: typeof deviceName === 'string' ? deviceName.trim() : '',
    });
    if (res && res.success) {
      return {
        success: true,
        mode: 'electron-desktop',
        printerName: typeof res.printerName === 'string' ? res.printerName : '',
        paperName: typeof res.paperName === 'string' ? res.paperName : '',
        paperWidthMm: Number.isFinite(Number(res.paperWidthMm)) ? Number(res.paperWidthMm) : 0,
        paperHeightMm: Number.isFinite(Number(res.paperHeightMm)) ? Number(res.paperHeightMm) : 0,
        ...(Number.isFinite(Number(res.boundsWidthMm)) ? { boundsWidthMm: Number(res.boundsWidthMm) } : {}),
        ...(Number.isFinite(Number(res.boundsHeightMm)) ? { boundsHeightMm: Number(res.boundsHeightMm) } : {}),
        landscape: Boolean(res.landscape),
        dpiX: Number.isFinite(Number(res.dpiX)) ? Number(res.dpiX) : 0,
        dpiY: Number.isFinite(Number(res.dpiY)) ? Number(res.dpiY) : 0,
        hardMarginXMm: Number.isFinite(Number(res.hardMarginXMm)) ? Number(res.hardMarginXMm) : 0,
        hardMarginYMm: Number.isFinite(Number(res.hardMarginYMm)) ? Number(res.hardMarginYMm) : 0,
      };
    }
    return {
      success: false,
      mode: 'electron-desktop',
      error: res?.error || 'تعذر قراءة إعدادات الطابعة من ويندوز.',
    };
  } catch (err: any) {
    return {
      success: false,
      mode: 'electron-desktop',
      error: err?.message || 'حدث خطأ أثناء فحص إعدادات الطابعة.',
    };
  }
}

export async function openDesktopPrinterSettings(params?: {
  deviceName?: string;
  mode?: 'preferences' | 'properties';
}): Promise<DesktopOpenPrinterSettingsResult> {
  if (typeof window === 'undefined') {
    return {
      success: false,
      mode: 'unsupported',
      error: 'فتح إعدادات الطابعة متاح فقط داخل تطبيق سطح المكتب.',
    };
  }
  try {
    const desktop = (window as any).electronDesktop;
    if (!desktop || typeof desktop.openPrinterSettings !== 'function') {
      return {
        success: false,
        mode: 'unsupported',
        error: 'فتح إعدادات الطابعة غير متاح في المتصفح — يتطلب تطبيق سطح المكتب.',
      };
    }
    const safeMode = params?.mode === 'properties' ? 'properties' : 'preferences';
    const res = await desktop.openPrinterSettings({
      deviceName: typeof params?.deviceName === 'string' ? params.deviceName.trim() : '',
      mode: safeMode,
    });
    if (res && res.success) {
      return {
        success: true,
        mode: 'electron-desktop',
        printerName: typeof res.printerName === 'string' ? res.printerName : '',
        settingsMode: safeMode,
      };
    }
    return {
      success: false,
      mode: 'electron-desktop',
      error: res?.error || 'تعذر فتح نافذة إعدادات الطابعة في ويندوز.',
    };
  } catch (err: any) {
    return {
      success: false,
      mode: 'electron-desktop',
      error: err?.message || 'حدث خطأ أثناء فتح إعدادات الطابعة.',
    };
  }
}
