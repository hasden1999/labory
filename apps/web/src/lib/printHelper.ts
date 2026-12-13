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
    const reportSampleId = isBarcode ? null : extractSampleIdFromPrintPath(urlObj.pathname);

    urlObj.searchParams.delete('autoprint');
    urlObj.searchParams.delete('embed');
    urlObj.searchParams.delete('preview');

    if (!isBarcode && !urlObj.searchParams.has('force')) {
      urlObj.searchParams.set('force', 'true');
    }

    let resolvedPaperSize: 'A4' | 'A5' | undefined;
    if (!isBarcode) {
      resolvedPaperSize = resolveSafeReportPaperSize(urlObj, options.paperSize);
      urlObj.searchParams.set('paperSize', resolvedPaperSize);
    }

    if (isBarcode && options.pageSizeMm) {
      urlObj.searchParams.set('widthMm', String(options.pageSizeMm.width));
      urlObj.searchParams.set('heightMm', String(options.pageSizeMm.height));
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
      const res = await desktop.printDocument(fullUrl, {
        silent: options.silent ?? true,
        paperSize: resolvedPaperSize,
        ...(options.pageSizeMm ? { pageSizeMm: options.pageSizeMm } : {}),
        deviceName: options.deviceName || '',
      });
      if (res && res.success) {
        notifySampleMarkedPrinted(reportSampleId, {
          source: 'electron-silent',
          section: printSection,
          paperSize: resolvedPaperSize || 'A4',
          ...(customReportDate ? { customReportDate } : {}),
        });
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
          notifySampleMarkedPrinted(reportSampleId, {
            source: 'browser-iframe',
            section: printSection,
            paperSize: resolvedPaperSize || 'A4',
            ...(customReportDate ? { customReportDate } : {}),
          });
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
