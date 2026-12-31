import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import {
  normalizeBarcodeMaxTestsPerTube,
  sanitizeTubeSectionRules,
  TEMPLATE_TO_HEADER_STYLE_MAP,
} from '@lab-manager/domain';
import { APP_RUNTIME_VERSION } from '../appVersion';
import { SYSTEM_KV_KEYS, toEpochMs } from '../dbMigration';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../sqliteLock';
import { scheduleConfigLockSnapshotCapture } from '../configLockSnapshot';
import type { AntibioticCategory, CustomAntibioticItem, LabSettings, LicenseStore } from '../labStoreTypes';
import {
  mergeSpecializedFormRangesPatch,
  sanitizeSpecializedFormRanges,
} from '../specializedFormRanges';
import { sanitizePrintDesignExtensionsInPlace } from '../printDesignExtensions';
import { sanitizeAppearancePackExtensionsInPlace } from '../appearanceThemePack';
import { sanitizeCustomSimpleFormsRegistry } from '../customSimpleForms';
import {
  DEFAULT_POS_RECEIPT_CONFIG,
  sanitizePosReceiptSettingsInPlace,
} from '../posReceiptConfig';
import {
  DEFAULT_BARCODE_ADVANCED_CONFIG,
  sanitizeBarcodeAdvancedSettingsInPlace,
} from '../barcodeConfig';
import {
  DEFAULT_PAIRED_DEVICE_ROLE,
  normalizePairedDeviceRole,
} from '../lanDeviceRoles';
import {
  type LabSupervisor,
  normalizeSupervisorsList,
  resolveLabSupervisors,
} from '../supervisors';
import {
  IMAGE_MAX_BYTES_LETTERHEAD,
  IMAGE_MAX_BYTES_LOGO,
  InvalidUploadedImageError,
  validateUploadedImageDataUrl,
} from '../imageUploadValidator';
import {
  ensureDbReady,
  isSqlitePrimaryEnabled,
  parseJsonSafe,
  toIsoString,
} from './dbMode';

export class CbcMigrationConflictError extends Error {
  readonly status = 409;
  readonly code = 'CBC_MIGRATION_CONFLICT';
  readonly serverCbcConfig: Record<string, any> | undefined;
  readonly serverSettingsRevision: number;

  constructor(serverCbcConfig: Record<string, any> | undefined, serverSettingsRevision: number) {
    super('تم ترحيل إعدادات CBC مسبقاً من جهاز آخر — يرجى اختيار الإعدادات المعتمدة.');
    this.name = 'CbcMigrationConflictError';
    this.serverCbcConfig = serverCbcConfig;
    this.serverSettingsRevision = serverSettingsRevision;
  }
}

export interface SqlLicenseRecord {
  id: string;
  hardwareId: string;
  signature: string;
  expiryDate: string;
  tier: string;
}

const DEFAULT_SETTINGS_SNAPSHOT: LabSettings = {
  labName: '',
  labSubtitle: 'فحوصات مرضية وتطبيقية دقيقة - تشخيص إلكتروني متكامل ومعتمد',
  doctorName: '',
  doctorTitle: 'استشاري التحليلات المرضية والمناعة السريرية',
  supervisors: [],
  doctorLicense: '',
  labLicense: '',
  whatsappNumber: '',
  whatsappAutoSendEnabled: false,
  autoUpdateEnabled: true,
  defaultLanDeviceRole: DEFAULT_PAIRED_DEVICE_ROLE,
  lockReportsAfterPrint: false,
  currency: 'د.ع',
  address: '',
  phone: '',
  reportHeader: '',
  reportFooter:
    'هذا التقرير تم إخراجه وتدقيقه إلكترونياً، ويعتبر معتمداً رسمياً ومطابقاً لمواصفات الجودة المخبرية.',
  headerMode: 'DIGITAL',
  letterheadMode: 'DIGITAL_BACKGROUND',
  useLetterheadBackground: false,
  headerStyle: 'sana_editorial_sweep',
  reportTemplate: 'SANA_EDITORIAL_SWEEP',
  topMarginMm: 6,
  bottomMarginMm: 5,
  leftMarginMm: 3,
  rightMarginMm: 3,
  headerPaddingY: 6,
  primaryColor: '#1e3a8a',
  secondaryColor: '#3b82f6',
  formBgColor: '#ffffff',
  headerBgColor: '#1e3a8a',
  headerTextColor: '#ffffff',
  textColor: '#0f172a',
  borderColor: '#e2e8f0',
  logoSource: 'library',
  emblemId: 'dna_orb_crest',
  emblemColorMode: 'auto',
  logoFrame: 'auto',
  headerMotif: 'ecg',
  motifOpacity: 22,
  showEdgeArt: true,
  footerContactStyle: 'ribbon',
  contactFontSize: 12.5,
  ownerCardStyle: 'signature_card',
  accreditationBadge: '',
  enableQrCode: false,
  qrCodePosition: 'HEADER',
  qrCodeMode: 'OFFLINE_CARD',
  showBarcode: false,
  barcodePosition: 'HEADER',
  defaultDiscountPercent: 0,
  isConfigured: false,
  serverBaseUrl: '',
  cbcLayoutTemplate: 'CLASSIC_5PART',
  showPanicFlags: true,
  showClinicalComments: true,
  enableCbcDiagnosticReport: false,
  showManualCbcHistograms: false,
  enableSfaDiagnosticReport: false,
  sfaReportTemplate: 'ADVANCED_3PAGE',
  showReferenceRanges: true,
  showPreviousResults: true,
  paperSize: 'A4',
  installedVersion: `v${APP_RUNTIME_VERSION}`,
  showLabName: true,
  labNameFontSize: 30,
  labNameColor: '#1e3a8a',
  labNameAlignment: 'RIGHT',
  labNameStyle: 'BOLD',
  showLabSubtitle: true,
  showContactInfo: true,
  showDoctorInfo: true,
  showPatientBox: true,
  showReportBorder: false,
  showFooter: false,
  showFooterSignature: false,
  enableWatermark: true,
  watermarkType: 'TEXT',
  watermarkImage: '',
  watermarkText: '',
  watermarkOpacity: 0.23,
  watermarkAngle: -30,
  watermarkSize: 75,
  watermarkColor: '#0f172a',
  fontFamily: 'Alexandria',
  headerFontFamily: 'Alexandria',
  fontSize: 'LARGE',
  reportTitleFontSize: 20,
  testNameFontSize: 14,
  resultValueFontSize: 14.5,
  unitFontSize: 13,
  refRangeFontSize: 13,
  specialFormFontSize: 14,
  print_special_form_font_size: 14,
  patientNameFontSize: 16,
  patientInfoFontSize: 12,
  testNameFontWeight: 'bold',
  resultValueFontWeight: 'bold',
  ...({
    unitFontWeight: 'bold',
    refRangeFontWeight: 'bold',
    printColorMode: 'COLOR',
    receiptDisplayMode: 'DETAILED',
    specialFormLineSpacingPct: 100,
  } as Record<string, any>),
  groupByCategory: false,
  groupingStyle: 'specialty',
  printRangeScope: 'APPLICABLE_ONLY',
  tableRowBorders: false,
  tableZebraStriping: true,
  tableFullGrid: false,
  tableRowSpacing: 'RELAXED',
  showRangeBar: false,
  patientLayout: 'cards',
  tableStyle: 'zebra',
  tableHeadStyle: 'gradient',
  logoWidthMm: null,
  logoAlign: null,
  logoOffsetXMm: null,
  logoOffsetYMm: null,
  favoriteTestIds: [],
  hiddenQuickBundles: [],
  customAntibiotics: [],
  settingsRevision: 0,
  barcodePrinterName: '',
  barcodeLabelSize: '50x25',
  barcodeLabelWidthMm: 50,
  barcodeLabelHeightMm: 25,
  barcodeFormat: 'SHORT_DASH',
  barcodeSymbology: 'CODE128',
  autoPrintBarcodeOnSave: false,
  tubeGroupingMode: 'UNIFIED_BY_TUBE',
  splitHormonesTube: false,
  separateEsrTube: false,
  mergeSerumCompatibleIntoGel: true,
  splitByCustomDepartment: false,
  barcodeMaxTestsPerTube: 0,
  tubeSectionRules: {},
  barcodeCopiesPerTube: 1,
  barcodeOffsetXMm: 0,
  barcodeOffsetYMm: 0,
  barcodePrintScale: 100,
  ...DEFAULT_BARCODE_ADVANCED_CONFIG,
  barcodeShowLabName: true,
  barcodeShowAgeSex: true,
  barcodeShowTime: true,
  barcodeShowTestCodes: true,
  barcodeShowTubeColor: true,
  barcodeExtraLabelEnabled: false,
  barcodeExtraLabelAutoWithTubes: true,
  barcodeExtraLabelCopies: 1,
  barcodeExtraLabelPreset: 'PATIENT_INFO',
  barcodeExtraLabelTitle: 'بطاقة تعريف المريض',
  barcodeExtraLabelCustomNote: '',
  barcodeExtraLabelShowAgeSex: true,
  barcodeExtraLabelShowPhone: true,
  barcodeExtraLabelShowDoctor: true,
  barcodeExtraLabelShowAllTests: true,
  barcodeExtraLabelShowPayment: false,
  barcodeExtraLabelShowBarcode: true,
  barcodeExtraLabelShowTime: true,
  ...DEFAULT_POS_RECEIPT_CONFIG,
};

function normalizeFavoriteTestIds(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of val) {
    const id = String(item ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    cleaned.push(id);
  }
  return cleaned;
}

function normalizeHiddenQuickBundles(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of val) {
    const key = String(item ?? '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    cleaned.push(key);
  }
  return cleaned;
}

const VALID_ANTIBIOTIC_CATEGORIES = new Set<AntibioticCategory>([
  'gram_negative',
  'gram_positive',
  'broad_spectrum',
  'antifungal',
]);

export function sanitizeCustomAntibioticItem(val: unknown): CustomAntibioticItem | null {
  if (!val || typeof val !== 'object') return null;
  const raw = val as Record<string, unknown>;
  const name = String(raw.name ?? '')
    .replace(/[\r\n|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (!name) return null;
  const disk = String(raw.disk ?? '')
    .replace(/[()|\r\n]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
  const rawCat = String(raw.category ?? '').trim() as AntibioticCategory;
  const category: AntibioticCategory = VALID_ANTIBIOTIC_CATEGORIES.has(rawCat)
    ? rawCat
    : 'broad_spectrum';
  return { name, disk, category };
}

export function normalizeCustomAntibiotics(val: unknown): CustomAntibioticItem[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const cleaned: CustomAntibioticItem[] = [];
  for (const entry of val) {
    const item = sanitizeCustomAntibioticItem(entry);
    if (!item) continue;
    const key = item.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(item);
    if (cleaned.length >= 200) break;
  }
  return cleaned;
}

function isPlainRecord(val: unknown): val is Record<string, any> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function normalizeSettingsRevision(val: unknown): number {
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
}

function deepMergePlainObjects(
  base: Record<string, any> | undefined,
  patch: Record<string, any>
): Record<string, any> {
  const out: Record<string, any> = isPlainRecord(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) {
      delete out[k];
    } else if (isPlainRecord(v) && isPlainRecord(out[k])) {
      out[k] = deepMergePlainObjects(out[k], v);
    } else if (isPlainRecord(v)) {
      out[k] = deepMergePlainObjects({}, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function isProtectedNonEmptyImage(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  return trimmed.startsWith('data:') || trimmed.length > 1024;
}

const PLACEHOLDER_LICENSES = new Set(['MOH-IQ-2026-8842', 'MOH-2026']);

function clampMarginValue(val: unknown, min: number, max: number, fallback: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  const num = typeof val === 'number' ? val : parseFloat(String(val));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeLabLicensePlaceholder(settings: Record<string, any>): void {
  if (typeof settings.labLicense === 'string' && PLACEHOLDER_LICENSES.has(settings.labLicense.trim())) {
    settings.labLicense = '';
  }
  if (typeof settings.doctorLicense === 'string' && PLACEHOLDER_LICENSES.has(settings.doctorLicense.trim())) {
    settings.doctorLicense = '';
  }
}

export function hydrateSettingsFromRow(row: any | null): LabSettings {
  const base: Record<string, any> = { ...DEFAULT_SETTINGS_SNAPSHOT };
  if (!row) return base as LabSettings;

  const hasExtended = Boolean(row.extendedJson && String(row.extendedJson).trim().length > 0);
  const extended = parseJsonSafe<Record<string, any>>(row.extendedJson, {});

  // Apply explicit typed SQLite columns first, then let extendedJson overlay user-saved values
  // (important so explicit empty strings stored in extendedJson aren't clobbered by Prisma schema defaults).
  const typedCols: Record<string, any> = {
    labName: row.labName,
    labSubtitle: row.labSubtitle,
    doctorName: row.doctorName,
    doctorTitle: row.doctorTitle,
    labLicense: row.labLicense,
    whatsappNumber: row.whatsappNumber,
    currency: row.currency,
    logoPath: row.logoPath,
    logoUrl: row.logoUrl,
    enableWatermark: row.enableWatermark,
    address: row.address,
    phone: row.phone,
    reportHeader: row.reportHeader,
    reportFooter: row.reportFooter,
    reportTemplate: row.reportTemplate,
    cbcLayoutTemplate: row.cbcLayoutTemplate,
    showPanicFlags: row.showPanicFlags,
    showClinicalComments: row.showClinicalComments,
    showReferenceRanges: row.showReferenceRanges,
    fontFamily: row.fontFamily,
    fontSize: row.fontSize,
    installedVersion: row.installedVersion,
    printRangeScope: row.printRangeScope,
    groupingStyle: row.groupingStyle,
    logoWidthMm: row.logoWidthMm,
    logoAlign: row.logoAlign,
    logoOffsetXMm: row.logoOffsetXMm,
    logoOffsetYMm: row.logoOffsetYMm,
  };

  for (const [key, value] of Object.entries(typedCols)) {
    if (value !== undefined) {
      base[key] = value;
    }
  }

  if (hasExtended && extended && typeof extended === 'object') {
    Object.assign(base, extended);
  }

  // Existing-user protection: if an existing DB row stored reportTemplate without an explicit
  // extendedJson.headerStyle, derive headerStyle from the stored template rather than drifting
  // to the fresh-install default ('sana_editorial_sweep').
  const hasExplicitExtendedHeaderStyle =
    hasExtended &&
    extended &&
    typeof extended.headerStyle === 'string' &&
    extended.headerStyle.trim().length > 0;
  if (!hasExplicitExtendedHeaderStyle && typeof row.reportTemplate === 'string' && row.reportTemplate.trim().length > 0) {
    const savedTpl = row.reportTemplate.trim();
    base.headerStyle = TEMPLATE_TO_HEADER_STYLE_MAP[savedTpl] || 'default';
  }

  // Always preserve SQLite-typed visual logo columns if present and non-empty
  if (row.logoUrl && !base.logoUrl) base.logoUrl = row.logoUrl;
  if (row.logoPath !== undefined && base.logoPath === undefined) base.logoPath = row.logoPath;
  if (base.watermarkEnabled === true && base.enableWatermark !== true) {
    base.enableWatermark = true;
  }

  sanitizeLabLicensePlaceholder(base);
  base.favoriteTestIds = normalizeFavoriteTestIds(base.favoriteTestIds);
  base.hiddenQuickBundles = normalizeHiddenQuickBundles(base.hiddenQuickBundles);
  base.customAntibiotics = normalizeCustomAntibiotics(base.customAntibiotics);
  base.settingsRevision = normalizeSettingsRevision(base.settingsRevision);
  base.defaultLanDeviceRole = normalizePairedDeviceRole(
    base.defaultLanDeviceRole,
    DEFAULT_PAIRED_DEVICE_ROLE
  );
  base.lockReportsAfterPrint = base.lockReportsAfterPrint === true;
  base.enableCbcDiagnosticReport = base.enableCbcDiagnosticReport === true;
  base.showManualCbcHistograms = base.showManualCbcHistograms === true;
  base.enableSfaDiagnosticReport = base.enableSfaDiagnosticReport === true;
  base.sfaReportTemplate =
    base.sfaReportTemplate === 'CLASSIC_2PAGE' ? 'CLASSIC_2PAGE' : 'ADVANCED_3PAGE';
  sanitizePrintDesignExtensionsInPlace(base);
  sanitizeAppearancePackExtensionsInPlace(base);
  if (base.customSimpleForms !== undefined) {
    base.customSimpleForms = sanitizeCustomSimpleFormsRegistry(base.customSimpleForms);
  }
  sanitizePosReceiptSettingsInPlace(base);
  sanitizeBarcodeAdvancedSettingsInPlace(base);
  base.cbcConfig = isPlainRecord(base.cbcConfig) ? base.cbcConfig : undefined;
  base.specializedFormRanges = sanitizeSpecializedFormRanges(base.specializedFormRanges);
  base.printerPrefs = isPlainRecord(base.printerPrefs) ? base.printerPrefs : undefined;

  // Backward-compatible read-time resolution for unified tube barcode default (Option A — zero DB mutation on upgrade):
  // - New labs and existing labs that NEVER customized Barcode Settings adopt the Unified Default (one Gel Tube for all serum tests).
  // - Existing labs that explicitly customized Barcode Settings previously while keeping splitHormonesTube=true preserve their split choice.
  // - Once `tubeGroupingMode` is explicitly saved by the new Barcode Settings UI, it is always honored verbatim.
  const hasExplicitGroupingMode =
    hasExtended &&
    extended &&
    (extended.tubeGroupingMode === 'UNIFIED_BY_TUBE' || extended.tubeGroupingMode === 'SPLIT_BY_SECTION');

  if (!hasExplicitGroupingMode && hasExtended && extended && typeof extended === 'object') {
    if (extended.splitHormonesTube === true) {
      const hasExplicitLegacyBarcodeCustomization =
        Boolean(String(extended.barcodePrinterName || '').trim()) ||
        (typeof extended.barcodeLabelSize === 'string' && extended.barcodeLabelSize !== '50x25') ||
        (typeof extended.barcodeFormat === 'string' && extended.barcodeFormat !== 'SHORT_DASH') ||
        extended.barcodeSymbology === 'CODE128_WITH_QR' ||
        extended.autoPrintBarcodeOnSave === true ||
        extended.separateEsrTube === true ||
        (extended.barcodeMaxTestsPerTube !== undefined && Number(extended.barcodeMaxTestsPerTube) !== 10) ||
        Number(extended.barcodeCopiesPerTube ?? 1) !== 1 ||
        Number(extended.barcodeOffsetXMm ?? 0) !== 0 ||
        Number(extended.barcodeOffsetYMm ?? 0) !== 0 ||
        Number(extended.barcodePrintScale ?? 100) !== 100 ||
        extended.barcodeExtraLabelEnabled === true ||
        extended.barcodeShowLabName === false ||
        extended.barcodeShowAgeSex === false ||
        extended.barcodeShowTime === false ||
        extended.barcodeShowTestCodes === false ||
        extended.barcodeShowTubeColor === false;

      if (hasExplicitLegacyBarcodeCustomization) {
        base.tubeGroupingMode = 'SPLIT_BY_SECTION';
        base.splitHormonesTube = true;
        base.mergeSerumCompatibleIntoGel = extended.mergeSerumCompatibleIntoGel === true;
        base.splitByCustomDepartment = extended.splitByCustomDepartment === true;
        base.barcodeMaxTestsPerTube = normalizeBarcodeMaxTestsPerTube(extended.barcodeMaxTestsPerTube, 10);
      } else {
        base.tubeGroupingMode = 'UNIFIED_BY_TUBE';
        base.splitHormonesTube = false;
        base.mergeSerumCompatibleIntoGel = true;
        base.splitByCustomDepartment = false;
        base.barcodeMaxTestsPerTube = 0;
      }
    } else if (extended.splitHormonesTube === false) {
      base.tubeGroupingMode = 'UNIFIED_BY_TUBE';
      base.splitHormonesTube = false;
      base.mergeSerumCompatibleIntoGel = extended.mergeSerumCompatibleIntoGel !== false;
      base.splitByCustomDepartment = extended.splitByCustomDepartment === true;
      base.barcodeMaxTestsPerTube = normalizeBarcodeMaxTestsPerTube(
        extended.barcodeMaxTestsPerTube === 10 ? 0 : extended.barcodeMaxTestsPerTube,
        0
      );
    }
  } else {
    base.tubeGroupingMode =
      base.tubeGroupingMode === 'SPLIT_BY_SECTION' ? 'SPLIT_BY_SECTION' : 'UNIFIED_BY_TUBE';
    base.splitHormonesTube = base.splitHormonesTube === true;
    base.mergeSerumCompatibleIntoGel = base.mergeSerumCompatibleIntoGel !== false;
    base.splitByCustomDepartment = base.splitByCustomDepartment === true;
    base.barcodeMaxTestsPerTube = normalizeBarcodeMaxTestsPerTube(
      base.barcodeMaxTestsPerTube,
      base.tubeGroupingMode === 'SPLIT_BY_SECTION' ? 10 : 0
    );
  }
  base.tubeSectionRules = sanitizeTubeSectionRules(base.tubeSectionRules);
  return base as LabSettings;
}

function mirrorSettingsToGlobalStore(settings: LabSettings): void {
  const g = globalThis as any;
  if (g.__labStore && typeof g.__labStore === 'object') {
    g.__labStore.settings = settings;
  }
}

function mirrorLicenseToGlobalStore(license: LicenseStore | undefined): void {
  const g = globalThis as any;
  if (g.__labStore && typeof g.__labStore === 'object') {
    g.__labStore.license = license;
  }
}

/**
 * Reads a parsed JSON value from SystemKV by key.
 */
export async function getKvValueSql<T = unknown>(key: string, clientOverride?: PrismaClient): Promise<T | null> {
  const client = clientOverride ?? (await ensureDbReady());
  const rows: any[] = await withSqliteRetry(
    () => client.$queryRawUnsafe('SELECT "valueJson" FROM "SystemKV" WHERE "key" = ? LIMIT 1;', key),
    `kv-get-${key}`
  );
  if (!Array.isArray(rows) || rows.length === 0 || rows[0]?.valueJson == null) return null;
  return parseJsonSafe<T | null>(String(rows[0].valueJson), null);
}

/**
 * Upserts a JSON value into SystemKV inside an atomic statement.
 */
export async function setKvValueSql(key: string, value: unknown, clientOverride?: PrismaClient): Promise<void> {
  const client = clientOverride ?? (await ensureDbReady());
  const serialized = JSON.stringify(value ?? null);
  const nowMs = Date.now();
  await withSqliteRetry(
    () =>
      client.$executeRawUnsafe(
        `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
         ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
        key,
        serialized,
        nowMs
      ),
    `kv-set-${key}`
  );
}

/**
 * Fetches laboratory settings from SQLite Settings singleton (preserving full extendedJson properties).
 */
export async function getSettingsSql(): Promise<LabSettings> {
  if (!isSqlitePrimaryEnabled()) {
    return { ...DEFAULT_SETTINGS_SNAPSHOT };
  }

  const client = await ensureDbReady();
  const row = await withSqliteRetry(
    () => client.settings.findUnique({ where: { id: 'singleton' } }),
    'settings-get'
  );
  const hydrated = hydrateSettingsFromRow(row);
  // Preserve explicit in-process overrides on __labStore.settings when already initialized.
  const g = globalThis as any;
  if (g.__labStore && typeof g.__labStore === 'object' && !g.__labStore.settings) {
    mirrorSettingsToGlobalStore(hydrated);
  }
  return hydrated;
}

/**
 * Atomically merges and persists laboratory settings into SQLite Settings typed columns + extendedJson.
 */
export async function updateSettingsSql(patch: Partial<LabSettings> & Record<string, any>): Promise<LabSettings> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existingRow = await tx.settings.findUnique({ where: { id: 'singleton' } });
        const current = hydrateSettingsFromRow(existingRow);
        const rawPatch: Record<string, any> = isPlainRecord(patch) ? patch : {};
        const prevExt = parseJsonSafe<Record<string, any>>(existingRow?.extendedJson, {});
        const prevRevision = Math.max(
          normalizeSettingsRevision(prevExt?.settingsRevision),
          normalizeSettingsRevision(current.settingsRevision)
        );

        // Strip undefined keys so partial updates never wipe unspecified keys in extendedJson
        const sanitizedPatch: Record<string, any> = {};
        for (const [k, v] of Object.entries(rawPatch)) {
          if (v !== undefined) {
            sanitizedPatch[k] = v;
          }
        }
        // Never allow incoming patches to control or roll back settingsRevision
        delete sanitizedPatch.settingsRevision;

        const expectedSettingsRevision =
          typeof rawPatch.expectedSettingsRevision === 'number' &&
          Number.isFinite(rawPatch.expectedSettingsRevision)
            ? Math.floor(rawPatch.expectedSettingsRevision)
            : null;
        const favoriteTestOp = isPlainRecord(rawPatch.favoriteTestOp)
          ? rawPatch.favoriteTestOp
          : null;
        const customAntibioticOp = isPlainRecord(rawPatch.customAntibioticOp)
          ? rawPatch.customAntibioticOp
          : null;
        delete sanitizedPatch.expectedSettingsRevision;
        delete sanitizedPatch.favoriteTestOp;
        delete sanitizedPatch.customAntibioticOp;

        // Optimistic concurrency guard for one-time CBC migration (only active when caller supplies expectedSettingsRevision)
        if (
          expectedSettingsRevision !== null &&
          prevRevision !== expectedSettingsRevision &&
          isPlainRecord(current.cbcConfig) &&
          Boolean((current.cbcConfig as Record<string, any>)._migrationV1)
        ) {
          throw new CbcMigrationConflictError(current.cbcConfig, prevRevision);
        }

        const clearLogoUrl = sanitizedPatch.clearLogoUrl === true;
        const clearWatermarkImage = sanitizedPatch.clearWatermarkImage === true;
        const clearCustomLetterheadUrl = sanitizedPatch.clearCustomLetterheadUrl === true;
        const isExplicitStrippedSnapshot = sanitizedPatch.__strippedLocalSnapshot === true;
        delete sanitizedPatch.clearLogoUrl;
        delete sanitizedPatch.clearWatermarkImage;
        delete sanitizedPatch.clearCustomLetterheadUrl;
        delete sanitizedPatch.__strippedLocalSnapshot;
        delete sanitizedPatch.detectedLanIp;
        delete sanitizedPatch.detectedPort;
        delete sanitizedPatch.detectedLanUrl;
        delete sanitizedPatch.activeBaseUrl;

        // Protect large image fields from accidental wipes caused by stale stripped localStorage snapshots,
        // while preserving intentional clears (explicit null, explicit clear flag, targeted partial patch,
        // or PaperDesignerV2 saves which do not carry full-snapshot metadata).
        const rawPatchKeys = Object.keys(rawPatch).filter((k) => rawPatch[k] !== undefined);
        const looksLikeFullSnapshot =
          isExplicitStrippedSnapshot ||
          (rawPatchKeys.length > 3 &&
            (Object.prototype.hasOwnProperty.call(rawPatch, 'isConfigured') ||
              Object.prototype.hasOwnProperty.call(rawPatch, 'settingsRevision') ||
              Object.prototype.hasOwnProperty.call(rawPatch, 'detectedLanIp') ||
              Object.prototype.hasOwnProperty.call(rawPatch, 'detectedLanUrl') ||
              Object.prototype.hasOwnProperty.call(rawPatch, 'activeBaseUrl') ||
              Object.prototype.hasOwnProperty.call(rawPatch, 'installedVersion')));

        const protectImageField = (
          field: 'logoUrl' | 'watermarkImage' | 'customLetterheadUrl' | 'customStampUrl',
          explicitClear: boolean
        ) => {
          if (explicitClear || sanitizedPatch[field] === null) {
            sanitizedPatch[field] = '';
            return;
          }
          if (
            sanitizedPatch[field] === '' &&
            looksLikeFullSnapshot &&
            isProtectedNonEmptyImage(current[field])
          ) {
            delete sanitizedPatch[field];
          }
        };

        protectImageField('logoUrl', clearLogoUrl);
        protectImageField('watermarkImage', clearWatermarkImage);
        protectImageField('customLetterheadUrl', clearCustomLetterheadUrl);
        protectImageField('customStampUrl', Boolean(rawPatch.clearCustomStampUrl));
        delete sanitizedPatch.clearCustomStampUrl;

        // AUD-50: Strict Magic-Byte + MIME + Size validation on all uploaded image fields
        const imageFieldLimits: Array<['logoUrl' | 'watermarkImage' | 'customStampUrl' | 'customLetterheadUrl', number]> = [
          ['logoUrl', IMAGE_MAX_BYTES_LOGO],
          ['watermarkImage', IMAGE_MAX_BYTES_LOGO],
          ['customStampUrl', IMAGE_MAX_BYTES_LOGO],
          ['customLetterheadUrl', IMAGE_MAX_BYTES_LETTERHEAD],
        ];
        for (const [imgField, maxBytes] of imageFieldLimits) {
          if (Object.prototype.hasOwnProperty.call(sanitizedPatch, imgField) && sanitizedPatch[imgField] !== '') {
            const check = validateUploadedImageDataUrl(sanitizedPatch[imgField], maxBytes);
            if (!check.ok) {
              throw new InvalidUploadedImageError(imgField, check.reason || 'ملف الصورة غير صالح.');
            }
            sanitizedPatch[imgField] = check.value ?? '';
          }
        }

        // If a caller uploads/updates a non-empty logoUrl without explicitly specifying logoSource,
        // promote logoSource to 'upload' so a stale default 'library' never hides the uploaded logo.
        if (
          typeof sanitizedPatch.logoUrl === 'string' &&
          sanitizedPatch.logoUrl.trim().length > 0 &&
          !Object.prototype.hasOwnProperty.call(rawPatch, 'logoSource')
        ) {
          sanitizedPatch.logoSource = 'upload';
        }

        if (sanitizedPatch.topMarginMm !== undefined) {
          sanitizedPatch.topMarginMm = clampMarginValue(sanitizedPatch.topMarginMm, 0, 100, 15);
        }
        if (sanitizedPatch.bottomMarginMm !== undefined) {
          sanitizedPatch.bottomMarginMm = clampMarginValue(sanitizedPatch.bottomMarginMm, 0, 100, 15);
        }
        if (sanitizedPatch.leftMarginMm !== undefined) {
          sanitizedPatch.leftMarginMm = clampMarginValue(sanitizedPatch.leftMarginMm, 0, 50, 12);
        }
        if (sanitizedPatch.rightMarginMm !== undefined) {
          sanitizedPatch.rightMarginMm = clampMarginValue(sanitizedPatch.rightMarginMm, 0, 50, 12);
        }

        if (sanitizedPatch.supervisors !== undefined) {
          const cleaned = normalizeSupervisorsList(sanitizedPatch.supervisors);
          sanitizedPatch.supervisors = cleaned;
          if (cleaned.length > 0) {
            if (sanitizedPatch.doctorName === undefined) {
              sanitizedPatch.doctorName = cleaned[0].name;
            }
            if (sanitizedPatch.doctorTitle === undefined) {
              sanitizedPatch.doctorTitle = cleaned[0].title;
            }
          } else {
            if (sanitizedPatch.doctorName === undefined) sanitizedPatch.doctorName = '';
            if (sanitizedPatch.doctorTitle === undefined) sanitizedPatch.doctorTitle = '';
          }
        } else if (sanitizedPatch.doctorName !== undefined || sanitizedPatch.doctorTitle !== undefined) {
          const existingSups = resolveLabSupervisors(current);
          const nextFirst: LabSupervisor = {
            name: String(
              sanitizedPatch.doctorName !== undefined ? sanitizedPatch.doctorName : (existingSups[0]?.name ?? '')
            ).trim(),
            title: String(
              sanitizedPatch.doctorTitle !== undefined ? sanitizedPatch.doctorTitle : (existingSups[0]?.title ?? '')
            ).trim(),
            ...(existingSups[0]?.phone ? { phone: existingSups[0].phone } : {}),
          };
          const rest = existingSups.slice(1);
          const combined = nextFirst.name || nextFirst.title ? [nextFirst, ...rest] : rest;
          sanitizedPatch.supervisors = combined;
          if (combined.length > 0 && !(nextFirst.name || nextFirst.title)) {
            sanitizedPatch.doctorName = combined[0].name;
            sanitizedPatch.doctorTitle = combined[0].title;
          }
        }

        if (sanitizedPatch.watermarkEnabled !== undefined && sanitizedPatch.enableWatermark === undefined) {
          sanitizedPatch.enableWatermark = Boolean(sanitizedPatch.watermarkEnabled);
        }
        if (sanitizedPatch.enableWatermark !== undefined) {
          sanitizedPatch.watermarkEnabled = Boolean(sanitizedPatch.enableWatermark);
        }

        if (favoriteTestOp && (favoriteTestOp.action === 'add' || favoriteTestOp.action === 'remove')) {
          const targetId = String(favoriteTestOp.testId ?? '').trim();
          const targetCodeUpper = String(favoriteTestOp.testCode ?? '').toUpperCase().trim();
          const baseFavs = normalizeFavoriteTestIds(current.favoriteTestIds);
          if (targetId) {
            if (favoriteTestOp.action === 'add') {
              const already = baseFavs.some(
                (entry) =>
                  entry === targetId ||
                  (Boolean(targetCodeUpper) && entry.toUpperCase().trim() === targetCodeUpper)
              );
              sanitizedPatch.favoriteTestIds = already ? baseFavs : [...baseFavs, targetId];
            } else {
              sanitizedPatch.favoriteTestIds = baseFavs.filter(
                (entry) =>
                  entry !== targetId &&
                  (!targetCodeUpper || entry.toUpperCase().trim() !== targetCodeUpper)
              );
            }
          } else {
            delete sanitizedPatch.favoriteTestIds;
          }
        } else if (
          Object.prototype.hasOwnProperty.call(rawPatch, 'favoriteTestIds') &&
          Array.isArray(rawPatch.favoriteTestIds)
        ) {
          sanitizedPatch.favoriteTestIds = normalizeFavoriteTestIds(rawPatch.favoriteTestIds);
        } else {
          delete sanitizedPatch.favoriteTestIds;
        }

        if (Object.prototype.hasOwnProperty.call(rawPatch, 'cbcConfig') && isPlainRecord(rawPatch.cbcConfig)) {
          sanitizedPatch.cbcConfig = deepMergePlainObjects(
            isPlainRecord(current.cbcConfig) ? current.cbcConfig : undefined,
            rawPatch.cbcConfig
          );
        } else {
          delete sanitizedPatch.cbcConfig;
        }

        if (Object.prototype.hasOwnProperty.call(rawPatch, 'specializedFormRanges')) {
          if (rawPatch.specializedFormRanges === null) {
            sanitizedPatch.specializedFormRanges = undefined;
          } else if (isPlainRecord(rawPatch.specializedFormRanges)) {
            sanitizedPatch.specializedFormRanges = mergeSpecializedFormRangesPatch(
              current.specializedFormRanges,
              rawPatch.specializedFormRanges
            );
          } else {
            delete sanitizedPatch.specializedFormRanges;
          }
        } else {
          delete sanitizedPatch.specializedFormRanges;
        }

        if (Object.prototype.hasOwnProperty.call(rawPatch, 'printerPrefs') && isPlainRecord(rawPatch.printerPrefs)) {
          sanitizedPatch.printerPrefs = deepMergePlainObjects(
            isPlainRecord(current.printerPrefs) ? current.printerPrefs : undefined,
            rawPatch.printerPrefs
          );
        } else {
          delete sanitizedPatch.printerPrefs;
        }

        if (
          Object.prototype.hasOwnProperty.call(rawPatch, 'hiddenQuickBundles') &&
          Array.isArray(rawPatch.hiddenQuickBundles)
        ) {
          sanitizedPatch.hiddenQuickBundles = normalizeHiddenQuickBundles(rawPatch.hiddenQuickBundles);
        } else {
          delete sanitizedPatch.hiddenQuickBundles;
        }

        if (customAntibioticOp && (customAntibioticOp.action === 'add' || customAntibioticOp.action === 'remove')) {
          const baseCustom = normalizeCustomAntibiotics(current.customAntibiotics);
          if (customAntibioticOp.action === 'add') {
            const candidate = sanitizeCustomAntibioticItem(customAntibioticOp.item ?? customAntibioticOp);
            if (candidate) {
              const key = candidate.name.toLowerCase();
              const existingIdx = baseCustom.findIndex((entry) => entry.name.toLowerCase() === key);
              if (existingIdx >= 0) {
                const nextList = [...baseCustom];
                nextList[existingIdx] = candidate;
                sanitizedPatch.customAntibiotics = nextList;
              } else {
                sanitizedPatch.customAntibiotics = normalizeCustomAntibiotics([...baseCustom, candidate]);
              }
            } else {
              delete sanitizedPatch.customAntibiotics;
            }
          } else {
            const targetName = String(customAntibioticOp.name ?? customAntibioticOp.item?.name ?? '')
              .trim()
              .toLowerCase();
            if (targetName) {
              sanitizedPatch.customAntibiotics = baseCustom.filter(
                (entry) => entry.name.toLowerCase() !== targetName
              );
            } else {
              delete sanitizedPatch.customAntibiotics;
            }
          }
        } else if (
          Object.prototype.hasOwnProperty.call(rawPatch, 'customAntibiotics') &&
          Array.isArray(rawPatch.customAntibiotics)
        ) {
          sanitizedPatch.customAntibiotics = normalizeCustomAntibiotics(rawPatch.customAntibiotics);
        } else {
          delete sanitizedPatch.customAntibiotics;
        }

        const merged: Record<string, any> = {
          ...prevExt,
          ...current,
          ...sanitizedPatch,
          settingsRevision: prevRevision + 1,
        };
        sanitizeLabLicensePlaceholder(merged);
        merged.favoriteTestIds = normalizeFavoriteTestIds(merged.favoriteTestIds);
        merged.hiddenQuickBundles = normalizeHiddenQuickBundles(merged.hiddenQuickBundles);
        merged.customAntibiotics = normalizeCustomAntibiotics(merged.customAntibiotics);
        merged.cbcConfig = isPlainRecord(merged.cbcConfig) ? merged.cbcConfig : undefined;
        merged.specializedFormRanges = sanitizeSpecializedFormRanges(merged.specializedFormRanges);
        merged.printerPrefs = isPlainRecord(merged.printerPrefs) ? merged.printerPrefs : undefined;
        sanitizePrintDesignExtensionsInPlace(merged);
        sanitizeAppearancePackExtensionsInPlace(merged);
        if (merged.customSimpleForms !== undefined) {
          merged.customSimpleForms = sanitizeCustomSimpleFormsRegistry(merged.customSimpleForms);
        }
        sanitizePosReceiptSettingsInPlace(merged);
        sanitizeBarcodeAdvancedSettingsInPlace(merged);
        merged.defaultLanDeviceRole = normalizePairedDeviceRole(
          merged.defaultLanDeviceRole,
          DEFAULT_PAIRED_DEVICE_ROLE
        );
        if (Object.prototype.hasOwnProperty.call(sanitizedPatch, 'tubeSectionRules')) {
          merged.tubeSectionRules = sanitizeTubeSectionRules(sanitizedPatch.tubeSectionRules);
        } else if (merged.tubeSectionRules !== undefined) {
          merged.tubeSectionRules = sanitizeTubeSectionRules(merged.tubeSectionRules);
        }
        if (Object.prototype.hasOwnProperty.call(sanitizedPatch, 'barcodeMaxTestsPerTube')) {
          merged.barcodeMaxTestsPerTube = normalizeBarcodeMaxTestsPerTube(
            sanitizedPatch.barcodeMaxTestsPerTube,
            0
          );
        }
        const extendedJson = JSON.stringify(merged);

        await tx.settings.upsert({
          where: { id: 'singleton' },
          create: {
            id: 'singleton',
            labName: String(merged.labName || ''),
            labSubtitle: merged.labSubtitle ?? null,
            doctorName: merged.doctorName ?? null,
            doctorTitle: merged.doctorTitle ?? null,
            labLicense: merged.labLicense ?? null,
            whatsappNumber: merged.whatsappNumber ?? null,
            currency: String(merged.currency || 'د.ع'),
            logoPath: merged.logoPath ?? null,
            logoUrl: merged.logoUrl ?? null,
            enableWatermark: Boolean(merged.enableWatermark),
            address: merged.address ?? null,
            phone: merged.phone ?? null,
            reportHeader: merged.reportHeader ?? null,
            reportFooter: merged.reportFooter ?? null,
            reportTemplate: merged.reportTemplate ?? 'SANA_EDITORIAL_SWEEP',
            cbcLayoutTemplate: merged.cbcLayoutTemplate ?? 'CLASSIC_5PART',
            showPanicFlags: merged.showPanicFlags !== false,
            showClinicalComments: merged.showClinicalComments !== false,
            showReferenceRanges: merged.showReferenceRanges !== false,
            fontFamily: merged.fontFamily ?? 'Alexandria',
            fontSize: merged.fontSize ?? 'LARGE',
            installedVersion: String(merged.installedVersion || `v${APP_RUNTIME_VERSION}`),
            printRangeScope: merged.printRangeScope ?? 'APPLICABLE_ONLY',
            groupingStyle: merged.groupingStyle ?? 'specialty',
            logoWidthMm: merged.logoWidthMm != null ? Number(merged.logoWidthMm) : null,
            logoAlign: merged.logoAlign ?? null,
            logoOffsetXMm: merged.logoOffsetXMm != null ? Number(merged.logoOffsetXMm) : null,
            logoOffsetYMm: merged.logoOffsetYMm != null ? Number(merged.logoOffsetYMm) : null,
            extendedJson,
          },
          update: {
            labName: String(merged.labName || ''),
            labSubtitle: merged.labSubtitle ?? null,
            doctorName: merged.doctorName ?? null,
            doctorTitle: merged.doctorTitle ?? null,
            labLicense: merged.labLicense ?? null,
            whatsappNumber: merged.whatsappNumber ?? null,
            currency: String(merged.currency || 'د.ع'),
            logoPath: merged.logoPath ?? null,
            logoUrl: merged.logoUrl ?? null,
            enableWatermark: Boolean(merged.enableWatermark),
            address: merged.address ?? null,
            phone: merged.phone ?? null,
            reportHeader: merged.reportHeader ?? null,
            reportFooter: merged.reportFooter ?? null,
            reportTemplate: merged.reportTemplate ?? 'SANA_EDITORIAL_SWEEP',
            cbcLayoutTemplate: merged.cbcLayoutTemplate ?? 'CLASSIC_5PART',
            showPanicFlags: merged.showPanicFlags !== false,
            showClinicalComments: merged.showClinicalComments !== false,
            showReferenceRanges: merged.showReferenceRanges !== false,
            fontFamily: merged.fontFamily ?? 'Alexandria',
            fontSize: merged.fontSize ?? 'LARGE',
            installedVersion: String(merged.installedVersion || `v${APP_RUNTIME_VERSION}`),
            printRangeScope: merged.printRangeScope ?? 'APPLICABLE_ONLY',
            groupingStyle: merged.groupingStyle ?? 'specialty',
            logoWidthMm: merged.logoWidthMm != null ? Number(merged.logoWidthMm) : null,
            logoAlign: merged.logoAlign ?? null,
            logoOffsetXMm: merged.logoOffsetXMm != null ? Number(merged.logoOffsetXMm) : null,
            logoOffsetYMm: merged.logoOffsetYMm != null ? Number(merged.logoOffsetYMm) : null,
            extendedJson,
          },
        });

        return merged as LabSettings;
      }, SQLITE_TX_OPTIONS),
    'settings-update'
  );

  mirrorSettingsToGlobalStore(updated);
  scheduleConfigLockSnapshotCapture(client);
  return updated;
}

/**
 * Reads persisted license metadata and monotonic anti-tamper keys from SystemKV & License table.
 */
/**
 * Reads LicenseStore directly from SystemKV (with License table fallback) using the supplied client.
 */
export async function readLicenseFromKvWithClient(
  client: Pick<PrismaClient, '$queryRawUnsafe' | 'license'>
): Promise<LicenseStore | null> {
  const keys = [
    SYSTEM_KV_KEYS.LICENSE_META,
    SYSTEM_KV_KEYS.LICENSE_FIRST_RUN_DATE,
    SYSTEM_KV_KEYS.LICENSE_TRIAL_EXPIRES_AT,
    SYSTEM_KV_KEYS.LICENSE_TAMPER_SEAL,
    SYSTEM_KV_KEYS.LICENSE_MAX_MONOTONIC_TIME,
  ];
  const placeholders = keys.map(() => '?').join(',');
  const rows: Array<{ key: string; valueJson: string }> = await client.$queryRawUnsafe(
    `SELECT "key", "valueJson" FROM "SystemKV" WHERE "key" IN (${placeholders});`,
    ...keys
  );

  const kvMap = new Map<string, any>();
  for (const r of rows || []) {
    kvMap.set(r.key, parseJsonSafe(r.valueJson, null));
  }

  const meta = kvMap.get(SYSTEM_KV_KEYS.LICENSE_META);
  const firstRunDate = kvMap.get(SYSTEM_KV_KEYS.LICENSE_FIRST_RUN_DATE);
  const trialExpiresAt = kvMap.get(SYSTEM_KV_KEYS.LICENSE_TRIAL_EXPIRES_AT);
  const tamperSeal = kvMap.get(SYSTEM_KV_KEYS.LICENSE_TAMPER_SEAL);
  const maxMonotonicTime = kvMap.get(SYSTEM_KV_KEYS.LICENSE_MAX_MONOTONIC_TIME);

  let result: LicenseStore | null =
    meta && typeof meta === 'object' ? { ...(meta as LicenseStore) } : null;

  if (!result && (firstRunDate || trialExpiresAt || tamperSeal || maxMonotonicTime)) {
    result = {
      isActivated: false,
      hardwareId: '',
    };
  }

  if (result) {
    if (typeof firstRunDate === 'string' && firstRunDate) result.firstRunDate = firstRunDate;
    if (typeof trialExpiresAt === 'string' && trialExpiresAt) result.trialExpiresAt = trialExpiresAt;
    if (typeof tamperSeal === 'string' && tamperSeal) result.tamperSeal = tamperSeal;
    if (typeof maxMonotonicTime === 'string' && maxMonotonicTime) result.maxMonotonicTime = maxMonotonicTime;
    return result;
  }

  const latestLic = await client.license.findFirst({
    where: {
      tier: { not: 'TRIAL' },
      OR: [
        { signature: { startsWith: 'LIC2-' } },
        { signature: { startsWith: 'LIC-' } },
      ],
    },
    orderBy: { expiryDate: 'desc' },
  });
  if (latestLic) {
    const normalizedTier = String(latestLic.tier ?? '').trim().toUpperCase();
    const signature = String(latestLic.signature ?? '').trim();
    const isRealActivatedKey =
      normalizedTier !== 'TRIAL' &&
      !signature.startsWith('INITIAL_') &&
      (signature.startsWith('LIC2-') || signature.startsWith('LIC-'));
    if (isRealActivatedKey) {
      return {
        isActivated: true,
        hardwareId: latestLic.hardwareId,
        licenseKey: signature,
        tier: latestLic.tier,
        expiryDate: latestLic.expiryDate.toISOString(),
      };
    }
  }

  return null;
}

/**
 * Reads LicenseStore from SystemKV keys (falling back to normalized License table if needed).
 */
export async function getLicenseStoreSql(): Promise<LicenseStore | null> {
  if (!isSqlitePrimaryEnabled()) {
    return null;
  }

  const client = await ensureDbReady();
  const result = await withSqliteRetry(
    () => readLicenseFromKvWithClient(client),
    'license-kv-read'
  );

  mirrorLicenseToGlobalStore(result ?? undefined);
  return result;
}

/**
 * Persists LicenseStore updates across SystemKV keys and the normalized License table atomically.
 */
export async function updateLicenseStoreSql(
  patchOrFull: Partial<LicenseStore>,
  options?: { replace?: boolean }
): Promise<LicenseStore> {
  const client = await ensureDbReady();
  const saved = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existingRows: any[] = await tx.$queryRawUnsafe(
          'SELECT "valueJson" FROM "SystemKV" WHERE "key" = ? LIMIT 1;',
          SYSTEM_KV_KEYS.LICENSE_META
        );
        const existing =
          Array.isArray(existingRows) && existingRows[0]?.valueJson
            ? parseJsonSafe<Partial<LicenseStore>>(existingRows[0].valueJson, {})
            : {};

        const merged: LicenseStore = options?.replace
          ? ({ isActivated: false, hardwareId: '', ...patchOrFull } as LicenseStore)
          : ({ isActivated: false, hardwareId: '', ...existing, ...patchOrFull } as LicenseStore);

        const nowMs = Date.now();
        const upsertKv = async (key: string, val: unknown) => {
          await tx.$executeRawUnsafe(
            `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
             ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
            key,
            JSON.stringify(val ?? null),
            nowMs
          );
        };

        await upsertKv(SYSTEM_KV_KEYS.LICENSE_META, merged);
        if (merged.firstRunDate !== undefined) {
          await upsertKv(SYSTEM_KV_KEYS.LICENSE_FIRST_RUN_DATE, merged.firstRunDate);
        }
        if (merged.trialExpiresAt !== undefined) {
          await upsertKv(SYSTEM_KV_KEYS.LICENSE_TRIAL_EXPIRES_AT, merged.trialExpiresAt);
        }
        if (merged.tamperSeal !== undefined) {
          await upsertKv(SYSTEM_KV_KEYS.LICENSE_TAMPER_SEAL, merged.tamperSeal);
        }
        if (merged.maxMonotonicTime !== undefined) {
          await upsertKv(SYSTEM_KV_KEYS.LICENSE_MAX_MONOTONIC_TIME, merged.maxMonotonicTime);
        }

        if (merged.isActivated && merged.licenseKey && merged.hardwareId) {
          const detId =
            'lic-' +
            crypto
              .createHash('sha256')
              .update(`${String(merged.hardwareId)}:${String(merged.licenseKey)}`)
              .digest('hex')
              .slice(0, 20);
          const expiryMs = toEpochMs(merged.expiryDate) ?? Date.parse('2099-12-31T23:59:59.000Z');
          await tx.$executeRawUnsafe(
            `INSERT INTO "License" ("id", "hardwareId", "signature", "expiryDate", "tier")
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT("id") DO UPDATE SET
               "hardwareId" = excluded."hardwareId",
               "signature" = excluded."signature",
               "expiryDate" = excluded."expiryDate",
               "tier" = excluded."tier";`,
            detId,
            String(merged.hardwareId),
            String(merged.licenseKey),
            expiryMs,
            String(merged.tier || 'LIFETIME')
          );
        }

        return merged;
      }, SQLITE_TX_OPTIONS),
    'license-kv-update'
  );

  mirrorLicenseToGlobalStore(saved);
  return saved;
}

/**
 * Returns the maximum historical activity epoch timestamp (ms) across Sample, Patient, and AuditLog
 * using SQLite indexes without loading table collections into memory.
 */
export async function getMaxHistoricalActivityTimeMsSql(): Promise<number> {
  if (!isSqlitePrimaryEnabled()) {
    return 0;
  }

  const client = await ensureDbReady();
  const rows: Array<{ rawT: unknown }> = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe(`
        SELECT "createdAt" AS rawT FROM (
          SELECT "createdAt" FROM "Sample" ORDER BY "createdAt" DESC LIMIT 1
        )
        UNION ALL
        SELECT "createdAt" AS rawT FROM (
          SELECT "createdAt" FROM "Patient" WHERE "isDeleted" = 0 ORDER BY "createdAt" DESC LIMIT 1
        )
        UNION ALL
        SELECT "createdAt" AS rawT FROM (
          SELECT "createdAt" FROM "Patient" WHERE "isDeleted" = 1 ORDER BY "createdAt" DESC LIMIT 1
        )
        UNION ALL
        SELECT "createdAt" AS rawT FROM (
          SELECT "createdAt" FROM "AuditLog" ORDER BY "createdAt" DESC LIMIT 1
        );
      `),
    'license-max-activity-time'
  );

  let maxTime = 0;
  for (const r of rows || []) {
    const raw = typeof r?.rawT === 'bigint' ? Number(r.rawT) : r?.rawT;
    const ms = toEpochMs(raw);
    if (ms != null && Number.isFinite(ms) && ms > maxTime) {
      maxTime = ms;
    }
  }
  return maxTime;
}

/**
 * Lists all activated license rows stored in SQLite License table, newest expiry first.
 */
export async function findActiveSqlLicenses(): Promise<SqlLicenseRecord[]> {
  if (!isSqlitePrimaryEnabled()) return [];
  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () => client.license.findMany({ orderBy: { expiryDate: 'desc' } }),
    'license-find-all'
  );
  return rows.map((r) => ({
    id: r.id,
    hardwareId: r.hardwareId,
    signature: r.signature,
    expiryDate: toIsoString(r.expiryDate) || new Date(r.expiryDate).toISOString(),
    tier: r.tier,
  }));
}

/**
 * Checks whether a prior license or trial entry exists in SQLite/SystemKV for the given hardwareId.
 */
export async function findPriorTrialByHwid(
  hardwareId: string
): Promise<{ hardwareId: string; firstRunDate?: string; trialExpiresAt?: string; isActivated?: boolean } | null> {
  if (!hardwareId || !isSqlitePrimaryEnabled()) return null;

  const lic = await getLicenseStoreSql();
  if (lic && lic.hardwareId === hardwareId) {
    return {
      hardwareId: lic.hardwareId,
      firstRunDate: lic.firstRunDate,
      trialExpiresAt: lic.trialExpiresAt,
      isActivated: lic.isActivated,
    };
  }

  const client = await ensureDbReady();
  const row = await withSqliteRetry(
    () => client.license.findFirst({ where: { hardwareId } }),
    'license-find-by-hwid'
  );
  if (!row) return null;
  const sig = String(row.signature ?? '').trim();
  const tier = String(row.tier ?? '').trim().toUpperCase();
  const isActivated =
    tier !== 'TRIAL' &&
    !sig.startsWith('INITIAL_') &&
    (sig.startsWith('LIC2-') || sig.startsWith('LIC-'));
  return {
    hardwareId: row.hardwareId,
    trialExpiresAt: isActivated ? undefined : (toIsoString(row.expiryDate) || undefined),
    isActivated,
  };
}

/**
 * Resolves the earliest observed installation/activity timestamp (epoch ms) from SystemKV or historical records.
 */
export async function getFirstInstallationTimestampSql(): Promise<number | null> {
  if (!isSqlitePrimaryEnabled()) {
    return null;
  }

  const lic = await getLicenseStoreSql();
  if (lic?.firstRunDate) {
    const ms = Date.parse(lic.firstRunDate);
    if (Number.isFinite(ms)) return ms;
  }

  const client = await ensureDbReady();
  const rows: Array<{ minT: number | string | null }> = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe(`
        SELECT MIN(t) AS minT FROM (
          SELECT MIN(
            CASE
              WHEN typeof("createdAt") IN ('integer', 'real') THEN CAST("createdAt" AS REAL)
              ELSE unixepoch("createdAt") * 1000.0
            END
          ) AS t FROM "Sample"
          UNION ALL
          SELECT MIN(
            CASE
              WHEN typeof("createdAt") IN ('integer', 'real') THEN CAST("createdAt" AS REAL)
              ELSE unixepoch("createdAt") * 1000.0
            END
          ) AS t FROM "Patient"
        );
      `),
    'license-first-install-ts'
  );
  const num = Number(rows?.[0]?.minT);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Inserts or updates an activated row in the SQLite License table.
 */
export async function recordLicenseRowSql(data: {
  hardwareId: string;
  signature: string;
  expiryDate: Date | number | string;
  tier: string;
}): Promise<SqlLicenseRecord> {
  const client = await ensureDbReady();
  const expiryMs = toEpochMs(data.expiryDate) ?? Date.parse('2099-12-31T23:59:59.000Z');
  const detId =
    'lic-' +
    crypto
      .createHash('sha256')
      .update(`${String(data.hardwareId)}:${String(data.signature)}`)
      .digest('hex')
      .slice(0, 20);

  await withSqliteRetry(
    () =>
      client.$executeRawUnsafe(
        `INSERT INTO "License" ("id", "hardwareId", "signature", "expiryDate", "tier")
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT("id") DO UPDATE SET
           "hardwareId" = excluded."hardwareId",
           "signature" = excluded."signature",
           "expiryDate" = excluded."expiryDate",
           "tier" = excluded."tier";`,
        detId,
        String(data.hardwareId),
        String(data.signature),
        expiryMs,
        String(data.tier || 'LIFETIME')
      ),
    'license-row-upsert'
  );

  return {
    id: detId,
    hardwareId: String(data.hardwareId),
    signature: String(data.signature),
    expiryDate: new Date(expiryMs).toISOString(),
    tier: String(data.tier || 'LIFETIME'),
  };
}
