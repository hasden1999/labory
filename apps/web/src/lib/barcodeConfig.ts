/**
 * Thermal Barcode Label Printer advanced configuration, clamping, normalization,
 * per-workstation calibration overrides, rotation geometry, and query-param helpers.
 *
 * Persisted inside `Settings.extendedJson` (and optional per-PC overrides in
 * `printerPrefs[workstationId]`) with zero Prisma schema changes.
 */

import {
  BARCODE_LABEL_PRESETS,
  resolveBarcodeLabelDimensions,
  type BarcodeLabelSizePreset,
} from '@lab-manager/domain';

export type BarcodeRotationDeg = 0 | 90 | 180 | 270;
export type BarcodeDriverMode = 'AUTO_EXACT' | 'FORCE_LANDSCAPE' | 'USE_DRIVER_DEFAULTS';
export type BarcodePrintMode = 'SILENT' | 'SYSTEM_DIALOG' | 'PREVIEW_TAB';
export type BarcodeLayoutStyle = 'CLASSIC' | 'ANALYZER_FIRST' | 'LARGE_PATIENT';
export type BarcodeBarHeightMode = 'COMPACT' | 'STANDARD' | 'TALL';
export type BarcodeQuietZoneMode = 'STANDARD' | 'WIDE';
export type BarcodeTubeTagLang = 'AR' | 'EN' | 'BOTH';
export type BarcodeTimeFormat = 'DATE_TIME' | 'DATE_ONLY' | 'TIME_ONLY' | 'NONE';

export interface BarcodeAdvancedConfig {
  barcodeRotationDeg: BarcodeRotationDeg;
  barcodeDriverMode: BarcodeDriverMode;
  barcodePrintMode: BarcodePrintMode;
  barcodeLayoutStyle: BarcodeLayoutStyle;
  barcodeBarHeightMode: BarcodeBarHeightMode;
  barcodeQuietZoneMode: BarcodeQuietZoneMode;
  barcodeHighContrast: boolean;
  barcodeFontScale: number;
  barcodeShowHumanText: boolean;
  barcodeTubeTagLang: BarcodeTubeTagLang;
  barcodeTimeFormat: BarcodeTimeFormat;
}

export interface WorkstationBarcodeOverride {
  barcodePrinterName?: string;
  barcodeLocalOverrideEnabled?: boolean;
  barcodeLabelSize?: BarcodeLabelSizePreset;
  barcodeLabelWidthMm?: number;
  barcodeLabelHeightMm?: number;
  barcodeOffsetXMm?: number;
  barcodeOffsetYMm?: number;
  barcodePrintScale?: number;
  barcodeRotationDeg?: BarcodeRotationDeg;
  barcodeDriverMode?: BarcodeDriverMode;
  barcodePrintMode?: BarcodePrintMode;
}

export interface ResolvedBarcodePrintProfile extends BarcodeAdvancedConfig {
  barcodePrinterName: string;
  barcodeLabelSize: BarcodeLabelSizePreset;
  barcodeLabelWidthMm: number;
  barcodeLabelHeightMm: number;
  barcodeOffsetXMm: number;
  barcodeOffsetYMm: number;
  barcodePrintScale: number;
  barcodeShowLabName: boolean;
  barcodeShowAgeSex: boolean;
  barcodeShowTime: boolean;
  barcodeShowTestCodes: boolean;
  barcodeShowTubeColor: boolean;
  barcodeLocalOverrideEnabled: boolean;
}

export const DEFAULT_BARCODE_ADVANCED_CONFIG: BarcodeAdvancedConfig = {
  barcodeRotationDeg: 0,
  barcodeDriverMode: 'AUTO_EXACT',
  barcodePrintMode: 'SILENT',
  barcodeLayoutStyle: 'CLASSIC',
  barcodeBarHeightMode: 'STANDARD',
  barcodeQuietZoneMode: 'STANDARD',
  barcodeHighContrast: false,
  barcodeFontScale: 100,
  barcodeShowHumanText: true,
  barcodeTubeTagLang: 'AR',
  barcodeTimeFormat: 'DATE_TIME',
};

export interface BarcodePrinterQuickPreset {
  id:
    | 'STANDARD_50X25'
    | 'WIDE_SHIPPING_DRIVER'
    | 'FORCE_LANDSCAPE_GDI'
    | 'VERTICAL_ROLL_90'
    | 'ANALYZER_HIGH_PRECISION';
  labelAr: string;
  subtitleAr: string;
  patch: Partial<
    BarcodeAdvancedConfig & {
      barcodeLabelSize: BarcodeLabelSizePreset;
      barcodeLabelWidthMm: number;
      barcodeLabelHeightMm: number;
      barcodeOffsetXMm: number;
      barcodeOffsetYMm: number;
      barcodePrintScale: number;
    }
  >;
}

export const BARCODE_PRINTER_QUICK_PRESETS: readonly BarcodePrinterQuickPreset[] = [
  {
    id: 'STANDARD_50X25',
    labelAr: 'قياسي 50×25 (Xprinter / Zebra / TSC)',
    subtitleAr: 'أفقي 0° · مقاس مباشر · تخطيط متوازن',
    patch: {
      barcodeLabelSize: '50x25',
      barcodeLabelWidthMm: 50,
      barcodeLabelHeightMm: 25,
      barcodeOffsetXMm: 0,
      barcodeOffsetYMm: 0,
      barcodePrintScale: 100,
      barcodeRotationDeg: 0,
      barcodeDriverMode: 'AUTO_EXACT',
      barcodePrintMode: 'SILENT',
      barcodeLayoutStyle: 'CLASSIC',
      barcodeBarHeightMode: 'STANDARD',
      barcodeQuietZoneMode: 'STANDARD',
      barcodeHighContrast: false,
      barcodeFontScale: 100,
      barcodeShowHumanText: true,
    },
  },
  {
    id: 'WIDE_SHIPPING_DRIVER',
    labelAr: 'طابعات الشحن العريضة (LABEL 8 / XP-420B)',
    subtitleAr: 'اعتماد مقاس تعريف ويندوز + تباين عالٍ',
    patch: {
      barcodeLabelSize: '50x25',
      barcodeLabelWidthMm: 50,
      barcodeLabelHeightMm: 25,
      barcodeRotationDeg: 0,
      barcodeDriverMode: 'USE_DRIVER_DEFAULTS',
      barcodePrintMode: 'SILENT',
      barcodeQuietZoneMode: 'WIDE',
      barcodeHighContrast: true,
    },
  },
  {
    id: 'FORCE_LANDSCAPE_GDI',
    labelAr: 'تصحيح الدوران الأفقي (Landscape GDI)',
    subtitleAr: 'يحل طباعة الملصق بالطول على تعريفات ويندوز العنيدة',
    patch: {
      barcodeRotationDeg: 0,
      barcodeDriverMode: 'FORCE_LANDSCAPE',
      barcodePrintMode: 'SILENT',
    },
  },
  {
    id: 'VERTICAL_ROLL_90',
    labelAr: 'رول عمودي 25×50 (تدوير 90°)',
    subtitleAr: 'للرولات التي تخرج عمودياً من الطابعة',
    patch: {
      barcodeLabelSize: '25x50',
      barcodeLabelWidthMm: 25,
      barcodeLabelHeightMm: 50,
      barcodeRotationDeg: 90,
      barcodeDriverMode: 'AUTO_EXACT',
      barcodePrintMode: 'SILENT',
    },
  },
  {
    id: 'ANALYZER_HIGH_PRECISION',
    labelAr: 'أجهزة التحليل الصارمة (Mindray / Cobas / Sysmex)',
    subtitleAr: 'باركود مرتفع + هامش أبيض واسع + شارة إنكليزية',
    patch: {
      barcodeRotationDeg: 0,
      barcodeLayoutStyle: 'ANALYZER_FIRST',
      barcodeBarHeightMode: 'TALL',
      barcodeQuietZoneMode: 'WIDE',
      barcodeHighContrast: true,
      barcodeShowHumanText: true,
      barcodeTubeTagLang: 'EN',
    },
  },
];

function asRecord(val: unknown): Record<string, any> | null {
  return val && typeof val === 'object' ? (val as Record<string, any>) : null;
}

function clampDecimal(val: unknown, min: number, max: number, fallback: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(Math.min(max, Math.max(min, num)) * 10) / 10;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function normalizeBarcodeRotationDeg(raw: unknown): BarcodeRotationDeg {
  const n = Number(raw);
  if (n === 90 || n === 180 || n === 270) return n;
  return 0;
}

export function normalizeBarcodeDriverMode(raw: unknown): BarcodeDriverMode {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'FORCE_LANDSCAPE') return 'FORCE_LANDSCAPE';
  if (upper === 'USE_DRIVER_DEFAULTS') return 'USE_DRIVER_DEFAULTS';
  return 'AUTO_EXACT';
}

export function normalizeBarcodePrintMode(raw: unknown): BarcodePrintMode {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'SYSTEM_DIALOG') return 'SYSTEM_DIALOG';
  if (upper === 'PREVIEW_TAB') return 'PREVIEW_TAB';
  return 'SILENT';
}

export function normalizeBarcodeLayoutStyle(raw: unknown): BarcodeLayoutStyle {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'ANALYZER_FIRST') return 'ANALYZER_FIRST';
  if (upper === 'LARGE_PATIENT') return 'LARGE_PATIENT';
  return 'CLASSIC';
}

export function normalizeBarcodeBarHeightMode(raw: unknown): BarcodeBarHeightMode {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'COMPACT') return 'COMPACT';
  if (upper === 'TALL') return 'TALL';
  return 'STANDARD';
}

export function normalizeBarcodeQuietZoneMode(raw: unknown): BarcodeQuietZoneMode {
  return String(raw ?? '').trim().toUpperCase() === 'WIDE' ? 'WIDE' : 'STANDARD';
}

export function normalizeBarcodeTubeTagLang(raw: unknown): BarcodeTubeTagLang {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'EN') return 'EN';
  if (upper === 'BOTH') return 'BOTH';
  return 'AR';
}

export function normalizeBarcodeTimeFormat(
  raw: unknown,
  legacyShowTime?: unknown
): BarcodeTimeFormat {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'DATE_TIME') return 'DATE_TIME';
  if (upper === 'DATE_ONLY') return 'DATE_ONLY';
  if (upper === 'TIME_ONLY') return 'TIME_ONLY';
  if (upper === 'NONE') return 'NONE';
  if (legacyShowTime === false) return 'NONE';
  return 'DATE_TIME';
}

export function normalizeBarcodeLabelSizePreset(raw: unknown): BarcodeLabelSizePreset {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === 'custom') return 'custom';
  if (Object.prototype.hasOwnProperty.call(BARCODE_LABEL_PRESETS, trimmed)) {
    return trimmed as BarcodeLabelSizePreset;
  }
  return '50x25';
}

export function readBarcodeAdvancedConfig(settings: unknown): BarcodeAdvancedConfig {
  const rec = asRecord(settings);
  const timeFormat = normalizeBarcodeTimeFormat(rec?.barcodeTimeFormat, rec?.barcodeShowTime);
  return {
    barcodeRotationDeg: normalizeBarcodeRotationDeg(rec?.barcodeRotationDeg),
    barcodeDriverMode: normalizeBarcodeDriverMode(rec?.barcodeDriverMode),
    barcodePrintMode: normalizeBarcodePrintMode(rec?.barcodePrintMode),
    barcodeLayoutStyle: normalizeBarcodeLayoutStyle(rec?.barcodeLayoutStyle),
    barcodeBarHeightMode: normalizeBarcodeBarHeightMode(rec?.barcodeBarHeightMode),
    barcodeQuietZoneMode: normalizeBarcodeQuietZoneMode(rec?.barcodeQuietZoneMode),
    barcodeHighContrast: rec?.barcodeHighContrast === true,
    barcodeFontScale: clampInt(
      rec?.barcodeFontScale,
      85,
      120,
      DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeFontScale
    ),
    barcodeShowHumanText: rec?.barcodeShowHumanText !== false,
    barcodeTubeTagLang: normalizeBarcodeTubeTagLang(rec?.barcodeTubeTagLang),
    barcodeTimeFormat: timeFormat,
  };
}

export function sanitizeBarcodeAdvancedSettingsInPlace(target: Record<string, any>): void {
  const normalized = readBarcodeAdvancedConfig(target);
  Object.assign(target, normalized);
  // Keep legacy barcodeShowTime flag synchronized with barcodeTimeFormat
  if (Object.prototype.hasOwnProperty.call(target, 'barcodeTimeFormat')) {
    target.barcodeShowTime = normalized.barcodeTimeFormat !== 'NONE';
  }
  if (target.barcodeLabelSize !== undefined) {
    target.barcodeLabelSize = normalizeBarcodeLabelSizePreset(target.barcodeLabelSize);
  }
  if (target.barcodeLabelWidthMm !== undefined) {
    target.barcodeLabelWidthMm = clampDecimal(target.barcodeLabelWidthMm, 20, 110, 50);
  }
  if (target.barcodeLabelHeightMm !== undefined) {
    target.barcodeLabelHeightMm = clampDecimal(target.barcodeLabelHeightMm, 15, 110, 25);
  }
  if (target.barcodeOffsetXMm !== undefined) {
    target.barcodeOffsetXMm = clampDecimal(target.barcodeOffsetXMm, -10, 10, 0);
  }
  if (target.barcodeOffsetYMm !== undefined) {
    target.barcodeOffsetYMm = clampDecimal(target.barcodeOffsetYMm, -10, 10, 0);
  }
  if (target.barcodePrintScale !== undefined) {
    target.barcodePrintScale = clampInt(target.barcodePrintScale, 65, 115, 100);
  }

  // Sanitize optional per-workstation barcode overrides inside printerPrefs without touching other printer keys
  if (target.printerPrefs && typeof target.printerPrefs === 'object') {
    for (const wsKey of Object.keys(target.printerPrefs)) {
      const entry = target.printerPrefs[wsKey];
      if (!entry || typeof entry !== 'object') continue;
      if (entry.barcodeLocalOverrideEnabled !== undefined) {
        entry.barcodeLocalOverrideEnabled = entry.barcodeLocalOverrideEnabled === true;
      }
      if (entry.barcodeLabelSize !== undefined) {
        entry.barcodeLabelSize = normalizeBarcodeLabelSizePreset(entry.barcodeLabelSize);
      }
      if (entry.barcodeLabelWidthMm !== undefined) {
        entry.barcodeLabelWidthMm = clampDecimal(entry.barcodeLabelWidthMm, 20, 110, 50);
      }
      if (entry.barcodeLabelHeightMm !== undefined) {
        entry.barcodeLabelHeightMm = clampDecimal(entry.barcodeLabelHeightMm, 15, 110, 25);
      }
      if (entry.barcodeOffsetXMm !== undefined) {
        entry.barcodeOffsetXMm = clampDecimal(entry.barcodeOffsetXMm, -10, 10, 0);
      }
      if (entry.barcodeOffsetYMm !== undefined) {
        entry.barcodeOffsetYMm = clampDecimal(entry.barcodeOffsetYMm, -10, 10, 0);
      }
      if (entry.barcodePrintScale !== undefined) {
        entry.barcodePrintScale = clampInt(entry.barcodePrintScale, 65, 115, 100);
      }
      if (entry.barcodeRotationDeg !== undefined) {
        entry.barcodeRotationDeg = normalizeBarcodeRotationDeg(entry.barcodeRotationDeg);
      }
      if (entry.barcodeDriverMode !== undefined) {
        entry.barcodeDriverMode = normalizeBarcodeDriverMode(entry.barcodeDriverMode);
      }
      if (entry.barcodePrintMode !== undefined) {
        entry.barcodePrintMode = normalizeBarcodePrintMode(entry.barcodePrintMode);
      }
    }
  }
}

/**
 * Resolves the effective barcode printer & calibration profile for the active workstation.
 * When `printerPrefs[workstationId].barcodeLocalOverrideEnabled === true`, local size,
 * offsets, scale, rotation, driver mode, and print mode take precedence over global settings.
 */
export function resolveEffectiveBarcodeProfile(
  labProfile: unknown,
  workstationId?: string
): ResolvedBarcodePrintProfile {
  const rec = asRecord(labProfile) || {};
  const adv = readBarcodeAdvancedConfig(rec);
  const wsPrefs =
    workstationId && rec.printerPrefs && typeof rec.printerPrefs === 'object'
      ? asRecord(rec.printerPrefs[workstationId])
      : null;

  const localPrinter =
    wsPrefs && typeof wsPrefs.barcodePrinterName === 'string' && wsPrefs.barcodePrinterName.trim()
      ? wsPrefs.barcodePrinterName.trim()
      : '';
  const globalPrinter =
    typeof rec.barcodePrinterName === 'string' ? rec.barcodePrinterName.trim() : '';

  const localOverrideActive = Boolean(wsPrefs && wsPrefs.barcodeLocalOverrideEnabled === true);

  const labelSize = normalizeBarcodeLabelSizePreset(
    localOverrideActive && wsPrefs?.barcodeLabelSize !== undefined
      ? wsPrefs.barcodeLabelSize
      : rec.barcodeLabelSize
  );
  const rawWidth =
    localOverrideActive && wsPrefs?.barcodeLabelWidthMm !== undefined
      ? wsPrefs.barcodeLabelWidthMm
      : rec.barcodeLabelWidthMm;
  const rawHeight =
    localOverrideActive && wsPrefs?.barcodeLabelHeightMm !== undefined
      ? wsPrefs.barcodeLabelHeightMm
      : rec.barcodeLabelHeightMm;
  const dims = resolveBarcodeLabelDimensions({
    barcodeLabelSize: labelSize,
    barcodeLabelWidthMm: rawWidth,
    barcodeLabelHeightMm: rawHeight,
  });

  const offsetXMm = clampDecimal(
    localOverrideActive && wsPrefs?.barcodeOffsetXMm !== undefined
      ? wsPrefs.barcodeOffsetXMm
      : rec.barcodeOffsetXMm,
    -10,
    10,
    0
  );
  const offsetYMm = clampDecimal(
    localOverrideActive && wsPrefs?.barcodeOffsetYMm !== undefined
      ? wsPrefs.barcodeOffsetYMm
      : rec.barcodeOffsetYMm,
    -10,
    10,
    0
  );
  const printScale = clampInt(
    localOverrideActive && wsPrefs?.barcodePrintScale !== undefined
      ? wsPrefs.barcodePrintScale
      : rec.barcodePrintScale,
    65,
    115,
    100
  );
  const rotationDeg = normalizeBarcodeRotationDeg(
    localOverrideActive && wsPrefs?.barcodeRotationDeg !== undefined
      ? wsPrefs.barcodeRotationDeg
      : adv.barcodeRotationDeg
  );
  const driverMode = normalizeBarcodeDriverMode(
    localOverrideActive && wsPrefs?.barcodeDriverMode !== undefined
      ? wsPrefs.barcodeDriverMode
      : adv.barcodeDriverMode
  );
  const printMode = normalizeBarcodePrintMode(
    localOverrideActive && wsPrefs?.barcodePrintMode !== undefined
      ? wsPrefs.barcodePrintMode
      : adv.barcodePrintMode
  );

  return {
    ...adv,
    barcodePrinterName: localPrinter || globalPrinter,
    barcodeLabelSize: dims.preset,
    barcodeLabelWidthMm: dims.widthMm,
    barcodeLabelHeightMm: dims.heightMm,
    barcodeOffsetXMm: offsetXMm,
    barcodeOffsetYMm: offsetYMm,
    barcodePrintScale: printScale,
    barcodeRotationDeg: rotationDeg,
    barcodeDriverMode: driverMode,
    barcodePrintMode: printMode,
    barcodeShowLabName: rec.barcodeShowLabName !== false,
    barcodeShowAgeSex: rec.barcodeShowAgeSex !== false,
    barcodeShowTime: adv.barcodeTimeFormat !== 'NONE',
    barcodeShowTestCodes: rec.barcodeShowTestCodes !== false,
    barcodeShowTubeColor: rec.barcodeShowTubeColor !== false,
    barcodeLocalOverrideEnabled: localOverrideActive,
  };
}

/**
 * Computes physical page dimensions vs. logical content canvas dimensions for any rotation.
 * - 0° / 180°: physical page === logical content (widthMm × heightMm).
 * - 90° / 270°:
 *   - Wide selection (e.g. 50×25) -> tall physical page (25×50), wide logical content (50×25).
 *   - Vertical roll selection (e.g. 25×50) -> physical page stays 25×50, wide logical content (50×25).
 */
export function resolveBarcodePhysicalGeometry(
  widthMm: number,
  heightMm: number,
  rotationDeg: BarcodeRotationDeg
): {
  pageWidthMm: number;
  pageHeightMm: number;
  contentWidthMm: number;
  contentHeightMm: number;
  isQuarterTurn: boolean;
} {
  if (rotationDeg === 90 || rotationDeg === 270) {
    if (widthMm >= heightMm) {
      return {
        pageWidthMm: heightMm,
        pageHeightMm: widthMm,
        contentWidthMm: widthMm,
        contentHeightMm: heightMm,
        isQuarterTurn: true,
      };
    }
    return {
      pageWidthMm: widthMm,
      pageHeightMm: heightMm,
      contentWidthMm: heightMm,
      contentHeightMm: widthMm,
      isQuarterTurn: true,
    };
  }
  return {
    pageWidthMm: widthMm,
    pageHeightMm: heightMm,
    contentWidthMm: widthMm,
    contentHeightMm: heightMm,
    isQuarterTurn: false,
  };
}

function parseBoolParam(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  const clean = raw.trim().toLowerCase();
  if (clean === '1' || clean === 'true' || clean === 'yes' || clean === 'on') return true;
  if (clean === '0' || clean === 'false' || clean === 'no' || clean === 'off') return false;
  return undefined;
}

/**
 * Applies optional query-string overrides on top of a base `BarcodeAdvancedConfig`.
 */
export function applyBarcodeQueryOverrides(
  baseConfig: BarcodeAdvancedConfig,
  searchParams: URLSearchParams
): BarcodeAdvancedConfig {
  const merged: Record<string, any> = { ...baseConfig };

  const rot = searchParams.get('rotation');
  if (rot !== null && rot.trim() !== '') merged.barcodeRotationDeg = rot;

  const dm = searchParams.get('driverMode');
  if (dm !== null && dm.trim() !== '') merged.barcodeDriverMode = dm;

  const pm = searchParams.get('printMode');
  if (pm !== null && pm.trim() !== '') merged.barcodePrintMode = pm;

  const layout = searchParams.get('layout');
  if (layout !== null && layout.trim() !== '') merged.barcodeLayoutStyle = layout;

  const barH = searchParams.get('barHeight');
  if (barH !== null && barH.trim() !== '') merged.barcodeBarHeightMode = barH;

  const qz = searchParams.get('quietZone');
  if (qz !== null && qz.trim() !== '') merged.barcodeQuietZoneMode = qz;

  const hc = parseBoolParam(searchParams.get('highContrast'));
  if (hc !== undefined) merged.barcodeHighContrast = hc;

  const fs = searchParams.get('fontScale');
  if (fs !== null && fs.trim() !== '') merged.barcodeFontScale = fs;

  const ht = parseBoolParam(searchParams.get('showHumanText'));
  if (ht !== undefined) merged.barcodeShowHumanText = ht;

  const tagLang = searchParams.get('tubeTagLang');
  if (tagLang !== null && tagLang.trim() !== '') merged.barcodeTubeTagLang = tagLang;

  const tf = searchParams.get('timeFormat');
  if (tf !== null && tf.trim() !== '') merged.barcodeTimeFormat = tf;

  return readBarcodeAdvancedConfig(merged);
}

/**
 * Formats a CSS font size in `pt` scaled by `fontScale` (85..120).
 * Preserves the exact original numeric formatting when `fontScale === 100`.
 */
export function formatScaledBarcodePt(basePt: number, fontScale: number): string {
  const clampedScale = clampInt(fontScale, 85, 120, 100);
  if (clampedScale === 100) {
    return `${basePt}pt`;
  }
  const scaled = Math.round(basePt * (clampedScale / 100) * 100) / 100;
  return `${scaled}pt`;
}

/**
 * Formats tube tag text according to selected language preference (`AR` | `EN` | `BOTH`).
 */
export function formatBarcodeTubeTag(
  shortTagAr: string | null | undefined,
  shortTagEn: string | null | undefined,
  fallbackLabel: string | null | undefined,
  lang: BarcodeTubeTagLang
): string {
  const ar = String(shortTagAr || fallbackLabel || '').trim();
  const en = String(shortTagEn || '').trim();
  if (lang === 'EN') {
    return en || ar;
  }
  if (lang === 'BOTH') {
    if (ar && en && ar.toLowerCase() !== en.toLowerCase()) {
      return `${ar} · ${en}`;
    }
    return ar || en;
  }
  return ar || en;
}

/**
 * Formats sample timestamp according to `BarcodeTimeFormat`.
 */
export function formatBarcodeTimestamp(
  dateStr: string,
  timeStr: string,
  format: BarcodeTimeFormat
): string {
  if (format === 'NONE') return '';
  if (format === 'DATE_ONLY') return dateStr;
  if (format === 'TIME_ONLY') return timeStr;
  return `${dateStr} ${timeStr}`;
}
