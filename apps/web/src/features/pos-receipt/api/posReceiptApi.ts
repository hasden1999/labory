import {
  readPosReceiptConfig,
  type PosReceiptAlignment,
  type PosReceiptBarcodeSize,
  type PosReceiptCashDrawerPin,
  type PosReceiptDensity,
  type PosReceiptPaperWidth,
  type PosReceiptPriceMode,
  type PosReceiptQrSize,
} from '../../../lib/posReceiptConfig';
import {
  openDesktopCashDrawer,
  printUrlDirectly,
  resolveConfiguredPosReceiptPrinter,
  type DirectPrintResult,
} from '../../../lib/printHelper';

export interface PosReceiptQueryOverrides {
  width?: PosReceiptPaperWidth;
  printableWidthMm?: number;
  offsetXMm?: number;
  topMarginMm?: number;
  sidePaddingMm?: number;
  alignment?: PosReceiptAlignment;
  fontScale?: number;
  density?: PosReceiptDensity;
  boldMode?: boolean;
  barcodeSize?: PosReceiptBarcodeSize;
  qrSize?: PosReceiptQrSize;
  priceMode?: PosReceiptPriceMode;
  feedExtraMm?: number;
  receiptTitle?: string;
  showLabContact?: boolean;
  showPatientPhone?: boolean;
  showTestIndex?: boolean;
  showSignatureLine?: boolean;
  showBarcode?: boolean;
  showQr?: boolean;
  showDoctor?: boolean;
  showAgeGender?: boolean;
  showCashier?: boolean;
  showPaymentDetails?: boolean;
  headerNote?: string;
  footerText?: string;
  embed?: boolean;
}

export interface CashDrawerOpenResult {
  success: boolean;
  mode: 'electron-desktop' | 'unsupported';
  datatype?: string;
  win32Error?: number;
  error?: string;
}

export interface PosReceiptPrintResult extends DirectPrintResult {
  cashDrawerOpened?: boolean;
  cashDrawerError?: string;
}

export function isElectronPosPrinterAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(
      (window as any).electronDesktop &&
        typeof (window as any).electronDesktop.printDocument === 'function'
    )
  );
}

function buildPosReceiptSearchParams(params: {
  labProfile?: any;
  preview?: boolean;
  embed?: boolean;
  autoprint?: boolean;
  overrides?: PosReceiptQueryOverrides;
}): URLSearchParams {
  const cfg = readPosReceiptConfig(params.labProfile);
  const ov = params.overrides;
  const qs = new URLSearchParams();

  const width = ov?.width ?? cfg.posReceiptPaperWidth;
  const printableWidthMm = ov?.printableWidthMm ?? cfg.posReceiptPrintableWidthMm;
  const offsetXMm = ov?.offsetXMm ?? cfg.posReceiptOffsetXMm;
  const topMarginMm = ov?.topMarginMm ?? cfg.posReceiptTopMarginMm;
  const sidePaddingMm = ov?.sidePaddingMm ?? cfg.posReceiptSidePaddingMm;
  const alignment = ov?.alignment ?? cfg.posReceiptAlignment;
  const fontScale = ov?.fontScale ?? cfg.posReceiptFontScale;
  const density = ov?.density ?? cfg.posReceiptDensity;
  const boldMode = ov?.boldMode ?? cfg.posReceiptBoldMode;
  const barcodeSize = ov?.barcodeSize ?? cfg.posReceiptBarcodeSize;
  const qrSize = ov?.qrSize ?? cfg.posReceiptQrSize;
  const priceMode = ov?.priceMode ?? cfg.posReceiptPriceMode;
  const feedExtraMm = ov?.feedExtraMm ?? cfg.posReceiptFeedExtraMm;
  const showLabContact = ov?.showLabContact ?? cfg.posReceiptShowLabContact;
  const showPatientPhone = ov?.showPatientPhone ?? cfg.posReceiptShowPatientPhone;
  const showTestIndex = ov?.showTestIndex ?? cfg.posReceiptShowTestIndex;
  const showSignatureLine = ov?.showSignatureLine ?? cfg.posReceiptShowSignatureLine;
  const showBarcode = ov?.showBarcode ?? cfg.posReceiptShowBarcode;
  const showQr = ov?.showQr ?? cfg.posReceiptShowQr;
  const showDoctor = ov?.showDoctor ?? cfg.posReceiptShowDoctor;
  const showAgeGender = ov?.showAgeGender ?? cfg.posReceiptShowAgeGender;
  const showCashier = ov?.showCashier ?? cfg.posReceiptShowCashier;
  const showPaymentDetails = ov?.showPaymentDetails ?? cfg.posReceiptShowPaymentDetails;

  qs.set('width', width);
  qs.set('printableWidthMm', String(printableWidthMm));
  qs.set('offsetXMm', String(offsetXMm));
  qs.set('topMarginMm', String(topMarginMm));
  qs.set('sidePaddingMm', String(sidePaddingMm));
  qs.set('alignment', alignment);
  qs.set('fontScale', String(fontScale));
  qs.set('density', density);
  qs.set('boldMode', boldMode ? '1' : '0');
  qs.set('barcodeSize', barcodeSize);
  qs.set('qrSize', qrSize);
  qs.set('priceMode', priceMode);
  qs.set('feedExtraMm', String(feedExtraMm));
  qs.set('showLabContact', showLabContact ? '1' : '0');
  qs.set('showPatientPhone', showPatientPhone ? '1' : '0');
  qs.set('showTestIndex', showTestIndex ? '1' : '0');
  qs.set('showSignatureLine', showSignatureLine ? '1' : '0');
  qs.set('showBarcode', showBarcode ? '1' : '0');
  qs.set('showQr', showQr ? '1' : '0');
  qs.set('showDoctor', showDoctor ? '1' : '0');
  qs.set('showAgeGender', showAgeGender ? '1' : '0');
  qs.set('showCashier', showCashier ? '1' : '0');
  qs.set('showPaymentDetails', showPaymentDetails ? '1' : '0');

  if (ov?.receiptTitle !== undefined) {
    qs.set('receiptTitle', ov.receiptTitle);
  } else if (cfg.posReceiptTitle) {
    qs.set('receiptTitle', cfg.posReceiptTitle);
  }

  if (ov?.headerNote !== undefined) {
    qs.set('headerNote', ov.headerNote);
  } else if (cfg.posReceiptHeaderNote) {
    qs.set('headerNote', cfg.posReceiptHeaderNote);
  }

  if (ov?.footerText !== undefined) {
    qs.set('footerText', ov.footerText);
  } else if (cfg.posReceiptFooterText !== undefined) {
    qs.set('footerText', cfg.posReceiptFooterText);
  }

  if (params.preview) qs.set('preview', '1');
  if (params.embed || ov?.embed) qs.set('embed', '1');
  if (params.autoprint) qs.set('autoprint', '1');

  return qs;
}

export function buildSamplePosReceiptUrl(params: {
  sampleId: string;
  labProfile?: any;
  preview?: boolean;
  embed?: boolean;
  autoprint?: boolean;
  overrides?: PosReceiptQueryOverrides;
}): string {
  const qs = buildPosReceiptSearchParams({
    labProfile: params.labProfile,
    preview: params.preview,
    embed: params.embed,
    autoprint: params.autoprint,
    overrides: params.overrides,
  });
  return `/api/samples/${encodeURIComponent(params.sampleId)}/pos-receipt?${qs.toString()}`;
}

export function buildPosReceiptTestUrl(params?: {
  labProfile?: any;
  preview?: boolean;
  embed?: boolean;
  autoprint?: boolean;
  overrides?: PosReceiptQueryOverrides;
}): string {
  const qs = buildPosReceiptSearchParams({
    labProfile: params?.labProfile,
    preview: params?.preview,
    embed: params?.embed,
    autoprint: params?.autoprint,
    overrides: params?.overrides,
  });
  return `/api/pos-receipt/test-print?${qs.toString()}`;
}

export async function openConfiguredCashDrawer(params?: {
  labProfile?: any;
  deviceName?: string;
  pin?: PosReceiptCashDrawerPin;
}): Promise<CashDrawerOpenResult> {
  const cfg = readPosReceiptConfig(params?.labProfile);
  const resolvedDeviceName =
    params?.deviceName !== undefined
      ? params.deviceName
      : resolveConfiguredPosReceiptPrinter(params?.labProfile);
  const resolvedPin = params?.pin ?? cfg.posReceiptCashDrawerPin;

  return openDesktopCashDrawer({
    deviceName: resolvedDeviceName,
    pin: resolvedPin,
  });
}

export async function printSamplePosReceipt(params: {
  sampleId: string;
  labProfile?: any;
  silent?: boolean;
  triggerCashDrawer?: boolean;
  deviceName?: string;
  overrides?: PosReceiptQueryOverrides;
}): Promise<PosReceiptPrintResult> {
  const cfg = readPosReceiptConfig(params.labProfile);
  const resolvedDeviceName =
    params.deviceName !== undefined
      ? params.deviceName
      : resolveConfiguredPosReceiptPrinter(params.labProfile);
  const effectiveWidth = params.overrides?.width ?? cfg.posReceiptPaperWidth;
  const thermalWidthMm: 80 | 58 = effectiveWidth === '58mm' ? 58 : 80;
  const feedExtraMm = params.overrides?.feedExtraMm ?? cfg.posReceiptFeedExtraMm;
  const copies = Math.max(1, Math.min(3, Math.trunc(Number(cfg.posReceiptCopies) || 1)));

  // Outside Electron desktop (LAN browser), open clean print tab instead of blocking main thread
  if (!isElectronPosPrinterAvailable() && typeof window !== 'undefined') {
    const browserUrl = buildSamplePosReceiptUrl({
      sampleId: params.sampleId,
      labProfile: params.labProfile,
      autoprint: true,
      overrides: params.overrides,
    });
    const popup = window.open(browserUrl, '_blank', 'noopener,noreferrer');
    if (popup) {
      return { success: true, mode: 'browser-fallback' };
    }
    return {
      success: false,
      mode: 'browser-fallback',
      error: 'يرجى السماح بالنوافذ المنبثقة لفتح معاينة طباعة الفاتورة الحرارية',
    };
  }

  const url = buildSamplePosReceiptUrl({
    sampleId: params.sampleId,
    labProfile: params.labProfile,
    overrides: params.overrides,
  });

  const printRes = await printUrlDirectly(url, {
    isThermalReceipt: true,
    thermalWidthMm,
    copies,
    feedExtraMm,
    silent: params.silent ?? cfg.posReceiptSilentPrint,
    deviceName: resolvedDeviceName,
  });

  const shouldOpenDrawer =
    printRes.success &&
    (params.triggerCashDrawer === true ||
      (params.triggerCashDrawer !== false &&
        cfg.posReceiptCashDrawerEnabled &&
        cfg.posReceiptCashDrawerAutoOnPrint));

  if (shouldOpenDrawer) {
    try {
      const drawerRes = await openDesktopCashDrawer({
        deviceName: resolvedDeviceName,
        pin: cfg.posReceiptCashDrawerPin,
      });
      return {
        ...printRes,
        cashDrawerOpened: Boolean(drawerRes?.success),
        ...(drawerRes && !drawerRes.success && drawerRes.error
          ? { cashDrawerError: drawerRes.error }
          : {}),
      };
    } catch (err: any) {
      return {
        ...printRes,
        cashDrawerOpened: false,
        cashDrawerError: err?.message || 'تعذر إرسال أمر فتح درج النقود',
      };
    }
  }

  return printRes;
}

export async function printPosReceiptTestPage(params?: {
  labProfile?: any;
  deviceName?: string;
  overrides?: PosReceiptQueryOverrides;
  silent?: boolean;
}): Promise<DirectPrintResult> {
  const cfg = readPosReceiptConfig(params?.labProfile);
  const resolvedDeviceName =
    params?.deviceName !== undefined
      ? params.deviceName
      : resolveConfiguredPosReceiptPrinter(params?.labProfile);
  const effectiveWidth = params?.overrides?.width ?? cfg.posReceiptPaperWidth;
  const thermalWidthMm: 80 | 58 = effectiveWidth === '58mm' ? 58 : 80;
  const feedExtraMm = params?.overrides?.feedExtraMm ?? cfg.posReceiptFeedExtraMm;

  if (!isElectronPosPrinterAvailable() && typeof window !== 'undefined') {
    const browserTestUrl = buildPosReceiptTestUrl({
      labProfile: params?.labProfile,
      autoprint: true,
      overrides: params?.overrides,
    });
    const popup = window.open(browserTestUrl, '_blank', 'noopener,noreferrer');
    return popup
      ? { success: true, mode: 'browser-fallback' }
      : {
          success: false,
          mode: 'browser-fallback',
          error: 'يرجى السماح بالنوافذ المنبثقة لفتح الفاتورة التجريبية',
        };
  }

  const testUrl = buildPosReceiptTestUrl({
    labProfile: params?.labProfile,
    overrides: params?.overrides,
  });

  return printUrlDirectly(testUrl, {
    isThermalReceipt: true,
    thermalWidthMm,
    copies: 1,
    feedExtraMm,
    silent: params?.silent ?? cfg.posReceiptSilentPrint,
    deviceName: resolvedDeviceName,
  });
}
