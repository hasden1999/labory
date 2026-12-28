/**
 * Thermal POS Receipt Printer configuration, clamping, normalization,
 * and query-string override helpers (80mm & 58mm, no lab logo).
 *
 * Persisted inside `Settings.extendedJson` with zero Prisma schema changes.
 */

export type PosReceiptPaperWidth = '80mm' | '58mm';
export type PosReceiptPriceMode = 'DETAILED' | 'TOTAL_ONLY';
export type PosReceiptCashDrawerPin = 'pin2' | 'pin5' | 'both';
export type PosReceiptAlignment = 'LEFT' | 'CENTER';
export type PosReceiptDensity = 'COMPACT' | 'NORMAL' | 'RELAXED';
export type PosReceiptBarcodeSize = 'COMPACT' | 'NORMAL' | 'TALL';
export type PosReceiptQrSize = 'SMALL' | 'MEDIUM' | 'LARGE';

export interface PosReceiptConfig {
  posReceiptPrinterName: string;
  posReceiptPaperWidth: PosReceiptPaperWidth;
  posReceiptPrintableWidthMm: number;
  posReceiptOffsetXMm: number;
  posReceiptTopMarginMm: number;
  posReceiptSidePaddingMm: number;
  posReceiptAlignment: PosReceiptAlignment;
  posReceiptFontScale: number;
  posReceiptDensity: PosReceiptDensity;
  posReceiptBoldMode: boolean;
  posReceiptBarcodeSize: PosReceiptBarcodeSize;
  posReceiptQrSize: PosReceiptQrSize;
  posReceiptCopies: number;
  posReceiptFeedExtraMm: number;
  posReceiptSilentPrint: boolean;
  posReceiptPriceMode: PosReceiptPriceMode;
  posReceiptAutoPrintOnSave: boolean;
  posReceiptTitle: string;
  posReceiptShowLabContact: boolean;
  posReceiptShowPatientPhone: boolean;
  posReceiptShowTestIndex: boolean;
  posReceiptShowSignatureLine: boolean;
  posReceiptShowBarcode: boolean;
  posReceiptShowQr: boolean;
  posReceiptShowDoctor: boolean;
  posReceiptShowAgeGender: boolean;
  posReceiptShowCashier: boolean;
  posReceiptShowPaymentDetails: boolean;
  posReceiptHeaderNote: string;
  posReceiptFooterText: string;
  posReceiptCashDrawerEnabled: boolean;
  posReceiptCashDrawerAutoOnPrint: boolean;
  posReceiptCashDrawerPin: PosReceiptCashDrawerPin;
}

export const DEFAULT_POS_RECEIPT_CONFIG: PosReceiptConfig = {
  posReceiptPrinterName: '',
  posReceiptPaperWidth: '80mm',
  posReceiptPrintableWidthMm: 72,
  posReceiptOffsetXMm: 0,
  posReceiptTopMarginMm: 2,
  posReceiptSidePaddingMm: 1.5,
  posReceiptAlignment: 'LEFT',
  posReceiptFontScale: 100,
  posReceiptDensity: 'NORMAL',
  posReceiptBoldMode: false,
  posReceiptBarcodeSize: 'NORMAL',
  posReceiptQrSize: 'MEDIUM',
  posReceiptCopies: 1,
  posReceiptFeedExtraMm: 8,
  posReceiptSilentPrint: true,
  posReceiptPriceMode: 'DETAILED',
  posReceiptAutoPrintOnSave: false,
  posReceiptTitle: '',
  posReceiptShowLabContact: true,
  posReceiptShowPatientPhone: false,
  posReceiptShowTestIndex: true,
  posReceiptShowSignatureLine: false,
  posReceiptShowBarcode: true,
  posReceiptShowQr: true,
  posReceiptShowDoctor: true,
  posReceiptShowAgeGender: true,
  posReceiptShowCashier: true,
  posReceiptShowPaymentDetails: true,
  posReceiptHeaderNote: '',
  posReceiptFooterText: 'يرجى الاحتفاظ بالوصل لاستلام النتيجة — نتمنى لكم دوام الصحة والعافية',
  posReceiptCashDrawerEnabled: false,
  posReceiptCashDrawerAutoOnPrint: true,
  posReceiptCashDrawerPin: 'pin2',
};

export interface PosReceiptQuickPreset {
  id: 'STANDARD_80' | 'COMPACT_80' | 'BOLD_CLEAR_80' | 'MINI_58';
  labelAr: string;
  subtitleAr: string;
  patch: Partial<PosReceiptConfig>;
}

export const POS_RECEIPT_QUICK_PRESETS: readonly PosReceiptQuickPreset[] = [
  {
    id: 'STANDARD_80',
    labelAr: '80mm قياسي متوازن',
    subtitleAr: 'عرض 72mm · خط 100% · مسافات قياسية',
    patch: {
      posReceiptPaperWidth: '80mm',
      posReceiptPrintableWidthMm: 72,
      posReceiptOffsetXMm: 0,
      posReceiptTopMarginMm: 2,
      posReceiptSidePaddingMm: 1.5,
      posReceiptAlignment: 'LEFT',
      posReceiptFontScale: 100,
      posReceiptDensity: 'NORMAL',
      posReceiptBoldMode: false,
      posReceiptBarcodeSize: 'NORMAL',
      posReceiptQrSize: 'MEDIUM',
      posReceiptFeedExtraMm: 8,
    },
  },
  {
    id: 'COMPACT_80',
    labelAr: '80mm اقتصادي (توفير ورق)',
    subtitleAr: 'مضغوط · خط 95% · باركود وQR مصغّر',
    patch: {
      posReceiptPaperWidth: '80mm',
      posReceiptPrintableWidthMm: 74,
      posReceiptOffsetXMm: 0,
      posReceiptTopMarginMm: 1,
      posReceiptSidePaddingMm: 1,
      posReceiptAlignment: 'LEFT',
      posReceiptFontScale: 95,
      posReceiptDensity: 'COMPACT',
      posReceiptBoldMode: false,
      posReceiptBarcodeSize: 'COMPACT',
      posReceiptQrSize: 'SMALL',
      posReceiptFeedExtraMm: 5,
    },
  },
  {
    id: 'BOLD_CLEAR_80',
    labelAr: '80mm خط كبير وغامق',
    subtitleAr: 'خط 115% · حبر غامق · مسافات مريحة',
    patch: {
      posReceiptPaperWidth: '80mm',
      posReceiptPrintableWidthMm: 72,
      posReceiptOffsetXMm: 0,
      posReceiptTopMarginMm: 2,
      posReceiptSidePaddingMm: 1.5,
      posReceiptAlignment: 'LEFT',
      posReceiptFontScale: 115,
      posReceiptDensity: 'RELAXED',
      posReceiptBoldMode: true,
      posReceiptBarcodeSize: 'TALL',
      posReceiptQrSize: 'LARGE',
      posReceiptFeedExtraMm: 10,
    },
  },
  {
    id: 'MINI_58',
    labelAr: '58mm ميني (طابعة صغيرة)',
    subtitleAr: 'عرض 48mm · خط 95% · تخطيط مضغوط',
    patch: {
      posReceiptPaperWidth: '58mm',
      posReceiptPrintableWidthMm: 48,
      posReceiptOffsetXMm: 0,
      posReceiptTopMarginMm: 1.5,
      posReceiptSidePaddingMm: 1,
      posReceiptAlignment: 'LEFT',
      posReceiptFontScale: 95,
      posReceiptDensity: 'COMPACT',
      posReceiptBoldMode: false,
      posReceiptBarcodeSize: 'COMPACT',
      posReceiptQrSize: 'SMALL',
      posReceiptFeedExtraMm: 8,
    },
  },
];

function asRecord(val: unknown): Record<string, any> | null {
  return val && typeof val === 'object' ? (val as Record<string, any>) : null;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function clampDecimal(val: unknown, min: number, max: number, fallback: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.min(max, Math.max(min, num));
  return Math.round(clamped * 10) / 10;
}

function normalizePaperWidth(raw: unknown): PosReceiptPaperWidth {
  if (raw === '58mm' || raw === 58) return '58mm';
  const str = String(raw ?? '').trim().toLowerCase();
  if (str === '58mm' || str === '58') return '58mm';
  return '80mm';
}

function normalizePriceMode(raw: unknown): PosReceiptPriceMode {
  return String(raw ?? '').trim().toUpperCase() === 'TOTAL_ONLY' ? 'TOTAL_ONLY' : 'DETAILED';
}

function normalizeCashDrawerPin(raw: unknown): PosReceiptCashDrawerPin {
  const str = String(raw ?? '').trim().toLowerCase();
  if (str === 'pin5') return 'pin5';
  if (str === 'both') return 'both';
  return 'pin2';
}

function normalizeAlignment(raw: unknown): PosReceiptAlignment {
  return String(raw ?? '').trim().toUpperCase() === 'CENTER' ? 'CENTER' : 'LEFT';
}

function normalizeDensity(raw: unknown): PosReceiptDensity {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'COMPACT') return 'COMPACT';
  if (upper === 'RELAXED') return 'RELAXED';
  return 'NORMAL';
}

function normalizeBarcodeSize(raw: unknown): PosReceiptBarcodeSize {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'COMPACT') return 'COMPACT';
  if (upper === 'TALL') return 'TALL';
  return 'NORMAL';
}

function normalizeQrSize(raw: unknown): PosReceiptQrSize {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'SMALL') return 'SMALL';
  if (upper === 'LARGE') return 'LARGE';
  return 'MEDIUM';
}

export function getDefaultSidePaddingMm(paperWidth: PosReceiptPaperWidth): number {
  return paperWidth === '58mm' ? 1 : 1.5;
}

function sanitizeNoteText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r/g, '').trim().slice(0, maxLen);
}

/**
 * Returns the default printable content width in mm for a thermal roll width.
 * Standard 80mm thermal printers print 72mm; standard 58mm thermal printers print 48mm.
 */
export function getDefaultPrintableWidthMm(paperWidth: PosReceiptPaperWidth): number {
  return paperWidth === '58mm' ? 48 : 72;
}

function normalizePrintableWidthMm(raw: unknown, paperWidth: PosReceiptPaperWidth): number {
  if (raw === undefined || raw === null || raw === '') {
    return getDefaultPrintableWidthMm(paperWidth);
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return getDefaultPrintableWidthMm(paperWidth);
  }
  const rounded = Math.round(num * 10) / 10;
  // Global safe clamp 40..84, then paper-specific safe clamp:
  // 58mm -> 40..56mm, 80mm -> 58..80mm
  const globallyClamped = Math.min(84, Math.max(40, rounded));
  if (paperWidth === '58mm') {
    return Math.min(56, Math.max(40, globallyClamped));
  }
  return Math.min(80, Math.max(58, globallyClamped));
}

/**
 * Reads and strictly normalizes all Thermal POS Receipt settings from any settings/profile object.
 */
export function readPosReceiptConfig(settings: unknown): PosReceiptConfig {
  const rec = asRecord(settings);
  const paperWidth = normalizePaperWidth(rec?.posReceiptPaperWidth);
  const printableWidthMm = normalizePrintableWidthMm(rec?.posReceiptPrintableWidthMm, paperWidth);

  const hasExplicitFooter =
    Boolean(rec) &&
    Object.prototype.hasOwnProperty.call(rec, 'posReceiptFooterText') &&
    typeof rec?.posReceiptFooterText === 'string';

  return {
    posReceiptPrinterName:
      typeof rec?.posReceiptPrinterName === 'string'
        ? rec.posReceiptPrinterName.trim().slice(0, 180)
        : DEFAULT_POS_RECEIPT_CONFIG.posReceiptPrinterName,
    posReceiptPaperWidth: paperWidth,
    posReceiptPrintableWidthMm: printableWidthMm,
    posReceiptOffsetXMm: clampDecimal(
      rec?.posReceiptOffsetXMm,
      -10,
      15,
      DEFAULT_POS_RECEIPT_CONFIG.posReceiptOffsetXMm
    ),
    posReceiptTopMarginMm: clampDecimal(
      rec?.posReceiptTopMarginMm,
      0,
      20,
      DEFAULT_POS_RECEIPT_CONFIG.posReceiptTopMarginMm
    ),
    posReceiptSidePaddingMm: clampDecimal(
      rec?.posReceiptSidePaddingMm,
      0,
      8,
      getDefaultSidePaddingMm(paperWidth)
    ),
    posReceiptAlignment: normalizeAlignment(rec?.posReceiptAlignment),
    posReceiptFontScale: clampInt(
      rec?.posReceiptFontScale,
      70,
      140,
      DEFAULT_POS_RECEIPT_CONFIG.posReceiptFontScale
    ),
    posReceiptDensity: normalizeDensity(rec?.posReceiptDensity),
    posReceiptBoldMode: rec?.posReceiptBoldMode === true,
    posReceiptBarcodeSize: normalizeBarcodeSize(rec?.posReceiptBarcodeSize),
    posReceiptQrSize: normalizeQrSize(rec?.posReceiptQrSize),
    posReceiptCopies: clampInt(
      rec?.posReceiptCopies,
      1,
      3,
      DEFAULT_POS_RECEIPT_CONFIG.posReceiptCopies
    ),
    posReceiptFeedExtraMm: clampInt(
      rec?.posReceiptFeedExtraMm,
      0,
      30,
      DEFAULT_POS_RECEIPT_CONFIG.posReceiptFeedExtraMm
    ),
    posReceiptSilentPrint: rec?.posReceiptSilentPrint !== false,
    posReceiptPriceMode: normalizePriceMode(rec?.posReceiptPriceMode),
    posReceiptAutoPrintOnSave: rec?.posReceiptAutoPrintOnSave === true,
    posReceiptTitle: sanitizeNoteText(rec?.posReceiptTitle, 80),
    posReceiptShowLabContact: rec?.posReceiptShowLabContact !== false,
    posReceiptShowPatientPhone: rec?.posReceiptShowPatientPhone === true,
    posReceiptShowTestIndex: rec?.posReceiptShowTestIndex !== false,
    posReceiptShowSignatureLine: rec?.posReceiptShowSignatureLine === true,
    posReceiptShowBarcode: rec?.posReceiptShowBarcode !== false,
    posReceiptShowQr: rec?.posReceiptShowQr !== false,
    posReceiptShowDoctor: rec?.posReceiptShowDoctor !== false,
    posReceiptShowAgeGender: rec?.posReceiptShowAgeGender !== false,
    posReceiptShowCashier: rec?.posReceiptShowCashier !== false,
    posReceiptShowPaymentDetails: rec?.posReceiptShowPaymentDetails !== false,
    posReceiptHeaderNote: sanitizeNoteText(rec?.posReceiptHeaderNote, 160),
    posReceiptFooterText: hasExplicitFooter
      ? sanitizeNoteText(rec?.posReceiptFooterText, 260)
      : DEFAULT_POS_RECEIPT_CONFIG.posReceiptFooterText,
    posReceiptCashDrawerEnabled: rec?.posReceiptCashDrawerEnabled === true,
    posReceiptCashDrawerAutoOnPrint: rec?.posReceiptCashDrawerAutoOnPrint !== false,
    posReceiptCashDrawerPin: normalizeCashDrawerPin(rec?.posReceiptCashDrawerPin),
  };
}

/**
 * Normalizes all `posReceipt*` fields in-place on a settings/extendedJson record
 * during hydration or persistence.
 */
export function sanitizePosReceiptSettingsInPlace(target: Record<string, any>): void {
  const normalized = readPosReceiptConfig(target);
  Object.assign(target, normalized);
}

function parseBoolQueryParam(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  const clean = raw.trim().toLowerCase();
  if (clean === '1' || clean === 'true' || clean === 'yes' || clean === 'on') return true;
  if (clean === '0' || clean === 'false' || clean === 'no' || clean === 'off') return false;
  return undefined;
}

/**
 * Applies optional query-string preview/calibration overrides on top of a persisted `PosReceiptConfig`.
 */
export function applyPosReceiptQueryOverrides(
  baseConfig: PosReceiptConfig,
  searchParams: URLSearchParams
): PosReceiptConfig {
  const merged: Record<string, any> = { ...baseConfig };

  const widthParam = searchParams.get('width');
  const hasWidthParam = widthParam !== null && widthParam.trim() !== '';
  const printableParam = searchParams.get('printableWidthMm');
  const hasPrintableParam = printableParam !== null && printableParam.trim() !== '';
  const sidePaddingParam = searchParams.get('sidePaddingMm');
  const hasSidePaddingParam = sidePaddingParam !== null && sidePaddingParam.trim() !== '';

  if (hasWidthParam) {
    const nextWidth = normalizePaperWidth(widthParam);
    merged.posReceiptPaperWidth = nextWidth;
    if (!hasPrintableParam && nextWidth !== baseConfig.posReceiptPaperWidth) {
      merged.posReceiptPrintableWidthMm = getDefaultPrintableWidthMm(nextWidth);
    }
    if (!hasSidePaddingParam && nextWidth !== baseConfig.posReceiptPaperWidth) {
      merged.posReceiptSidePaddingMm = getDefaultSidePaddingMm(nextWidth);
    }
  }
  if (hasPrintableParam) {
    merged.posReceiptPrintableWidthMm = printableParam;
  }
  if (hasSidePaddingParam) {
    merged.posReceiptSidePaddingMm = sidePaddingParam;
  }

  const offsetXParam = searchParams.get('offsetXMm');
  if (offsetXParam !== null && offsetXParam.trim() !== '') {
    merged.posReceiptOffsetXMm = offsetXParam;
  }

  const topMarginParam = searchParams.get('topMarginMm');
  if (topMarginParam !== null && topMarginParam.trim() !== '') {
    merged.posReceiptTopMarginMm = topMarginParam;
  }

  const alignmentParam = searchParams.get('alignment');
  if (alignmentParam !== null && alignmentParam.trim() !== '') {
    merged.posReceiptAlignment = alignmentParam;
  }

  const fontScaleParam = searchParams.get('fontScale');
  if (fontScaleParam !== null && fontScaleParam.trim() !== '') {
    merged.posReceiptFontScale = fontScaleParam;
  }

  const densityParam = searchParams.get('density');
  if (densityParam !== null && densityParam.trim() !== '') {
    merged.posReceiptDensity = densityParam;
  }

  const barcodeSizeParam = searchParams.get('barcodeSize');
  if (barcodeSizeParam !== null && barcodeSizeParam.trim() !== '') {
    merged.posReceiptBarcodeSize = barcodeSizeParam;
  }

  const qrSizeParam = searchParams.get('qrSize');
  if (qrSizeParam !== null && qrSizeParam.trim() !== '') {
    merged.posReceiptQrSize = qrSizeParam;
  }

  const copiesParam = searchParams.get('copies');
  if (copiesParam !== null && copiesParam.trim() !== '') {
    merged.posReceiptCopies = copiesParam;
  }

  const feedExtraParam = searchParams.get('feedExtraMm');
  if (feedExtraParam !== null && feedExtraParam.trim() !== '') {
    merged.posReceiptFeedExtraMm = feedExtraParam;
  }

  const priceModeParam = searchParams.get('priceMode');
  if (priceModeParam !== null && priceModeParam.trim() !== '') {
    merged.posReceiptPriceMode = priceModeParam;
  }

  const boolMap: Array<[string, keyof PosReceiptConfig]> = [
    ['boldMode', 'posReceiptBoldMode'],
    ['showLabContact', 'posReceiptShowLabContact'],
    ['showPatientPhone', 'posReceiptShowPatientPhone'],
    ['showTestIndex', 'posReceiptShowTestIndex'],
    ['showSignatureLine', 'posReceiptShowSignatureLine'],
    ['showBarcode', 'posReceiptShowBarcode'],
    ['showQr', 'posReceiptShowQr'],
    ['showDoctor', 'posReceiptShowDoctor'],
    ['showAgeGender', 'posReceiptShowAgeGender'],
    ['showCashier', 'posReceiptShowCashier'],
    ['showPaymentDetails', 'posReceiptShowPaymentDetails'],
  ];
  for (const [paramKey, configKey] of boolMap) {
    const parsed = parseBoolQueryParam(searchParams.get(paramKey));
    if (parsed !== undefined) {
      merged[configKey] = parsed;
    }
  }

  if (searchParams.has('receiptTitle')) {
    merged.posReceiptTitle = searchParams.get('receiptTitle') ?? '';
  }
  if (searchParams.has('headerNote')) {
    merged.posReceiptHeaderNote = searchParams.get('headerNote') ?? '';
  }
  if (searchParams.has('footerText')) {
    merged.posReceiptFooterText = searchParams.get('footerText') ?? '';
  }

  return readPosReceiptConfig(merged);
}
