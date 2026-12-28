'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import { APP_RUNTIME_VERSION } from '../lib/appVersion';
import { hydrateCbcConfigFromServer } from '../lib/cbcDeviceConfig';
import { type LabSupervisor, hasConfiguredSupervisor } from '../lib/supervisors';
import type { CustomAntibioticItem } from '../lib/labStoreTypes';
import {
  DEFAULT_POS_RECEIPT_CONFIG,
  type PosReceiptAlignment,
  type PosReceiptBarcodeSize,
  type PosReceiptCashDrawerPin,
  type PosReceiptDensity,
  type PosReceiptPaperWidth,
  type PosReceiptPriceMode,
  type PosReceiptQrSize,
} from '../lib/posReceiptConfig';
import type { BarcodeLabelSizePreset } from '@lab-manager/domain';
import {
  DEFAULT_BARCODE_ADVANCED_CONFIG,
  type BarcodeBarHeightMode,
  type BarcodeDriverMode,
  type BarcodeLayoutStyle,
  type BarcodePrintMode,
  type BarcodeQuietZoneMode,
  type BarcodeRotationDeg,
  type BarcodeTimeFormat,
  type BarcodeTubeTagLang,
} from '../lib/barcodeConfig';
import {
  DEFAULT_PAIRED_DEVICE_ROLE,
  type PairedDeviceRole,
} from '../lib/lanDeviceRoles';
import type { SpecializedFormRangesConfig } from '../lib/specializedFormRanges';
import {
  ensureClientCacheVersionSynced,
  inspectServerVersionHeaders,
} from '../lib/versionHandshake';

export type { LabSupervisor };

export interface LabProfile {
  labName: string;
  labSubtitle: string;
  doctorName: string;
  doctorTitle: string;
  supervisors?: LabSupervisor[];
  labLicense: string;
  whatsappNumber: string;
  whatsappAutoSendEnabled?: boolean;
  autoUpdateEnabled?: boolean;
  authMode?: 'SINGLE_USER' | 'MULTI_USER';
  defaultLanDeviceRole?: PairedDeviceRole;
  lockReportsAfterPrint?: boolean;
  currency: string;
  address: string;
  phone: string;
  reportHeader: string;
  reportFooter?: string;
  reportTemplate: 'AZURE_WAVE' | 'EMERALD_WAVE' | 'INDIGO_WAVE' | 'ROYAL_CLASSIC' | 'CLINICAL_FRAME' | 'EXECUTIVE_LUXURY' | 'COMPACT_GRID' | 'MONOCHROME_LASER' | 'CBC_DIAGNOSTIC' | 'MULTI_SECTION' | 'MINIMAL_CLEAN' | 'CLASSIC' | 'MODERN' | 'EXECUTIVE' | 'COMPACT' | 'SPECIALIZED' | 'BLACK_WHITE' | 'BLANK_WHITE' | 'PREPRINTED' | string;
  headerHeightScale?: number;
  headerPaddingY?: number;
  headerMode?: 'DIGITAL' | 'PREPRINTED';
  customLetterheadUrl?: string;
  useLetterheadBackground?: boolean;
  letterheadMode?: 'PREPRINTED' | 'DIGITAL_BACKGROUND';
  topMarginMm?: number;
  bottomMarginMm?: number;
  leftMarginMm?: number;
  rightMarginMm?: number;
  primaryColor?: string;
  enableQrCode?: boolean;
  qrCodePosition?: 'HEADER' | 'FOOTER';
  qrCodeMode?: 'OFFLINE_CARD' | 'WHATSAPP_LINK' | 'VERIFY_URL';
  showBarcode?: boolean;
  barcodePosition?: 'HEADER' | 'PATIENT_BOX' | 'FOOTER';
  accreditationBadge?: string;
  logoPath?: string;
  logoUrl?: string;
  isConfigured: boolean;
  serverBaseUrl?: string;
  detectedLanIp?: string;
  detectedPort?: number;
  detectedLanUrl?: string;

  // Sheet Elements & Watermark Customization
  showLabName?: boolean;
  labNameFontSize?: number;
  labNameColor?: string;
  labNameAlignment?: 'RIGHT' | 'CENTER' | 'LEFT';
  labNameStyle?: 'DEFAULT' | 'BOLD' | 'MODERN_BADGE' | 'ELEGANT_BORDER';
  showLabSubtitle?: boolean;
  showContactInfo?: boolean;
  showDoctorInfo?: boolean;
  showPatientBox?: boolean;
  showReportBorder?: boolean;
  showFooter?: boolean;
  showFooterSignature?: boolean;
  enableWatermark?: boolean;
  watermarkType?: 'TEXT' | 'IMAGE' | 'EMBLEM';
  watermarkText?: string;
  watermarkImage?: string;
  watermarkOpacity?: number;
  watermarkAngle?: number;
  watermarkSize?: number;
  watermarkColor?: string;
  fontFamily?: string;
  headerFontFamily?: string;
  fontSize?: 'SMALL' | 'MEDIUM' | 'LARGE';
  installedVersion?: string;

  // Milestone: Two-Tab Form Design System (Visual Styling & Columns Layout)
  formBgColor?: string;
  headerBgColor?: string;
  headerTextColor?: string;
  textColor?: string;
  borderColor?: string;
  reportTitleFontSize?: number;
  testNameFontSize?: number;
  resultValueFontSize?: number;
  unitFontSize?: number;
  refRangeFontSize?: number;
  specialFormFontSize?: number;
  print_special_form_font_size?: number;
  patientNameFontSize?: number;
  patientInfoFontSize?: number;
  testNameFontWeight?: 'normal' | 'bold';
  resultValueFontWeight?: 'normal' | 'bold';
  tableColumns?: FormTableColumn[];
  groupByCategory?: boolean;
  groupingStyle?: 'category' | 'specialty';
  logoWidthMm?: number | null;
  logoAlign?: 'left' | 'center' | 'right' | null;
  logoOffsetXMm?: number | null;
  logoOffsetYMm?: number | null;
  tableRowBorders?: boolean;
  tableZebraStriping?: boolean;
  tableRowSpacing?: 'COMPACT' | 'COMFORTABLE' | 'RELAXED';
  printRangeScope?: 'ALL' | 'APPLICABLE_ONLY';
  showPreviousResults?: boolean;
  enableCbcDiagnosticReport?: boolean;
  showManualCbcHistograms?: boolean;
  enableSfaDiagnosticReport?: boolean;
  sfaReportTemplate?: 'CLASSIC_2PAGE' | 'ADVANCED_3PAGE';
  paperSize?: 'A4' | 'A5';

  // Flexible Clinical Design Architecture (Indian Diagnostic Standard & Emblems)
  labEmblem?: 'microscope' | 'tubes' | 'dna' | 'badge' | 'blood' | 'none';
  emblemPlacement?: 'header_corner' | 'with_logo' | 'watermark' | 'both';
  secondaryColor?: string;
  showRangeBar?: boolean;
  patientLayout?: 'grid' | 'cards' | 'compact' | 'classic_box' | 'editorial_ribbon';
  headerStyle?: 'dual_wing' | 'gradient_banner' | 'minimal_pure' | 'regal_box' | 'compact_strip' | 'gold_frame' | 'smart_digital' | 'accredited_badge' | 'bauhaus_grid' | 'aurora_wave' | 'executive_dark' | 'vertical_accent' | 'glass_capsule' | 'default' | string;
  tableStyle?: 'zebra' | 'grid' | 'clean_lines' | 'compact';
  // Atelier Pro Architectural Designer (optional extendedJson fields)
  labNameEn?: string;
  labTagline?: string;
  workingHours?: string;
  showLabNameEn?: boolean;
  showTagline?: boolean;
  showLabLicense?: boolean;
  showEdgeArt?: boolean;
  logoSource?: 'library' | 'upload' | 'none';
  emblemId?: string;
  emblemColorMode?: 'auto' | 'brand' | 'gold' | 'white' | 'mono';
  monogramText?: string;
  logoFrame?: 'auto' | 'none' | 'white_badge' | 'frosted' | 'circle' | 'shield';
  headerMotif?: 'dna' | 'hex' | 'ecg' | 'rings' | 'dots' | 'none';
  motifOpacity?: number;
  contactPlacement?: 'header' | 'footer' | 'both' | 'none';
  footerContactStyle?: 'editorial_sweep' | 'ribbon' | 'framed' | 'minimal';
  contactFontSize?: number;
  showAddress?: boolean;
  showPhone?: boolean;
  showWhatsapp?: boolean;
  showWorkingHours?: boolean;
  ownerPlacement?: 'header' | 'footer' | 'both' | 'none';
  ownerAlign?: 'right' | 'center' | 'left';
  ownerCardStyle?: 'editorial_clean' | 'signature_card' | 'double_frame' | 'classic_clean';
  showSignLine?: boolean;
  showStamp?: boolean;
  customStampUrl?: string;
  tableHeadStyle?: 'editorial_tint' | 'gradient' | 'journal_rules' | 'solid_dark';
  tableFullGrid?: boolean;
  favoriteTestIds?: string[];
  hiddenQuickBundles?: string[];
  customAntibiotics?: CustomAntibioticItem[];
  settingsRevision?: number;
  cbcRangeMode?: 'DEMOGRAPHIC' | 'GENERAL';
  cbcDemographicMatrix?: Record<string, Record<string, { min?: number; max?: number }>>;
  cbcConfig?: Record<string, any>;
  specializedFormRanges?: SpecializedFormRangesConfig;
  printerPrefs?: Record<string, any>;
  barcodePrinterName?: string;
  barcodeLabelSize?: BarcodeLabelSizePreset;
  barcodeLabelWidthMm?: number;
  barcodeLabelHeightMm?: number;
  barcodeFormat?: 'SHORT_DASH' | 'NUMERIC_COMPACT' | 'PREFIXED' | 'SAMPLE_ONLY';
  barcodeSymbology?: 'CODE128' | 'CODE128_WITH_QR';
  autoPrintBarcodeOnSave?: boolean;
  tubeGroupingMode?: 'UNIFIED_BY_TUBE' | 'SPLIT_BY_SECTION';
  splitHormonesTube?: boolean;
  separateEsrTube?: boolean;
  mergeSerumCompatibleIntoGel?: boolean;
  splitByCustomDepartment?: boolean;
  barcodeMaxTestsPerTube?: number;
  tubeSectionRules?: Record<string, string>;
  barcodeCopiesPerTube?: number;
  barcodeOffsetXMm?: number;
  barcodeOffsetYMm?: number;
  barcodePrintScale?: number;
  barcodeRotationDeg?: BarcodeRotationDeg;
  barcodeDriverMode?: BarcodeDriverMode;
  barcodePrintMode?: BarcodePrintMode;
  barcodeLayoutStyle?: BarcodeLayoutStyle;
  barcodeBarHeightMode?: BarcodeBarHeightMode;
  barcodeQuietZoneMode?: BarcodeQuietZoneMode;
  barcodeHighContrast?: boolean;
  barcodeFontScale?: number;
  barcodeShowHumanText?: boolean;
  barcodeTubeTagLang?: BarcodeTubeTagLang;
  barcodeTimeFormat?: BarcodeTimeFormat;
  barcodeShowLabName?: boolean;
  barcodeShowAgeSex?: boolean;
  barcodeShowTime?: boolean;
  barcodeShowTestCodes?: boolean;
  barcodeShowTubeColor?: boolean;
  barcodeExtraLabelEnabled?: boolean;
  barcodeExtraLabelAutoWithTubes?: boolean;
  barcodeExtraLabelCopies?: number;
  barcodeExtraLabelPreset?: 'PATIENT_INFO' | 'WORKSHEET_SLIP' | 'CUSTOM';
  barcodeExtraLabelTitle?: string;
  barcodeExtraLabelCustomNote?: string;
  barcodeExtraLabelShowAgeSex?: boolean;
  barcodeExtraLabelShowPhone?: boolean;
  barcodeExtraLabelShowDoctor?: boolean;
  barcodeExtraLabelShowAllTests?: boolean;
  barcodeExtraLabelShowPayment?: boolean;
  barcodeExtraLabelShowBarcode?: boolean;
  barcodeExtraLabelShowTime?: boolean;
  // Thermal POS Receipt Printer Settings (80mm / 58mm, no lab logo)
  posReceiptPrinterName?: string;
  posReceiptPaperWidth?: PosReceiptPaperWidth;
  posReceiptPrintableWidthMm?: number;
  posReceiptOffsetXMm?: number;
  posReceiptTopMarginMm?: number;
  posReceiptSidePaddingMm?: number;
  posReceiptAlignment?: PosReceiptAlignment;
  posReceiptFontScale?: number;
  posReceiptDensity?: PosReceiptDensity;
  posReceiptBoldMode?: boolean;
  posReceiptBarcodeSize?: PosReceiptBarcodeSize;
  posReceiptQrSize?: PosReceiptQrSize;
  posReceiptCopies?: number;
  posReceiptFeedExtraMm?: number;
  posReceiptSilentPrint?: boolean;
  posReceiptPriceMode?: PosReceiptPriceMode;
  posReceiptAutoPrintOnSave?: boolean;
  posReceiptTitle?: string;
  posReceiptShowLabContact?: boolean;
  posReceiptShowPatientPhone?: boolean;
  posReceiptShowTestIndex?: boolean;
  posReceiptShowSignatureLine?: boolean;
  posReceiptShowBarcode?: boolean;
  posReceiptShowQr?: boolean;
  posReceiptShowDoctor?: boolean;
  posReceiptShowAgeGender?: boolean;
  posReceiptShowCashier?: boolean;
  posReceiptShowPaymentDetails?: boolean;
  posReceiptHeaderNote?: string;
  posReceiptFooterText?: string;
  posReceiptCashDrawerEnabled?: boolean;
  posReceiptCashDrawerAutoOnPrint?: boolean;
  posReceiptCashDrawerPin?: PosReceiptCashDrawerPin;
}

export interface FormTableColumn {
  id: 'testName' | 'result' | 'previous' | 'unit' | 'refRange' | 'notes' | 'method';
  label: string;
  visible: boolean;
  align: 'left' | 'center' | 'right';
}

export const DEFAULT_TABLE_COLUMNS: FormTableColumn[] = [
  { id: 'testName', label: 'INVESTIGATION (اسم التحليل)', visible: true, align: 'left' },
  { id: 'result', label: 'RESULT (النتيجة)', visible: true, align: 'left' },
  { id: 'previous', label: 'PREVIOUS (النتيجة السابقة)', visible: true, align: 'left' },
  { id: 'unit', label: 'UNIT (الوحدة)', visible: true, align: 'left' },
  { id: 'refRange', label: 'REFERENCE RANGE (المعدل الطبيعي)', visible: true, align: 'left' },
  { id: 'method', label: 'METHOD (طريقة الفحص والتقنية)', visible: false, align: 'left' },
  { id: 'notes', label: 'NOTES (الملاحظات السريرية)', visible: false, align: 'left' },
];

export const DEFAULT_LAB_PROFILE: LabProfile = {
  labName: '',
  labSubtitle: '',
  doctorName: '',
  doctorTitle: 'استشاري التحليلات المرضية والمخبرية',
  supervisors: [],
  labLicense: '',
  whatsappNumber: '',
  whatsappAutoSendEnabled: false,
  autoUpdateEnabled: true,
  authMode: 'SINGLE_USER',
  defaultLanDeviceRole: DEFAULT_PAIRED_DEVICE_ROLE,
  lockReportsAfterPrint: false,
  currency: 'د.ع',
  address: '',
  phone: '',
  reportHeader: '',
  reportFooter: 'هذا التقرير تم إخراجه وتدقيقه إلكترونياً، ويعتبر معتمداً رسمياً ومطابقاً لمواصفات الجودة المخبرية.',
  reportTemplate: 'SANA_EDITORIAL_SWEEP',
  headerMode: 'DIGITAL',
  customLetterheadUrl: '',
  useLetterheadBackground: false,
  letterheadMode: 'DIGITAL_BACKGROUND',
  topMarginMm: 6,
  bottomMarginMm: 5,
  leftMarginMm: 3,
  rightMarginMm: 3,
  headerPaddingY: 6,
  primaryColor: '#1e3a8a',
  enableQrCode: false,
  qrCodePosition: 'HEADER',
  qrCodeMode: 'OFFLINE_CARD',
  showBarcode: false,
  barcodePosition: 'HEADER',
  accreditationBadge: 'ISO 15189 Certified Lab',
  isConfigured: false,
  serverBaseUrl: '',
  fontFamily: 'Alexandria',
  headerFontFamily: 'Alexandria',
  fontSize: 'LARGE',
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
  logoUrl: '',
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

  // Form Design Defaults
  formBgColor: '#ffffff',
  headerBgColor: '#1e3a8a',
  headerTextColor: '#ffffff',
  textColor: '#0f172a',
  borderColor: '#e2e8f0',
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
  tableColumns: DEFAULT_TABLE_COLUMNS,
  groupByCategory: false,
  tableRowBorders: false,
  tableZebraStriping: true,
  tableFullGrid: false,
  tableRowSpacing: 'RELAXED',
  printRangeScope: 'APPLICABLE_ONLY',
  showPreviousResults: true,
  enableCbcDiagnosticReport: false,
  showManualCbcHistograms: false,
  enableSfaDiagnosticReport: false,
  sfaReportTemplate: 'ADVANCED_3PAGE',
  paperSize: 'A4',

  // Flexible Clinical Defaults
  labEmblem: 'microscope',
  emblemPlacement: 'header_corner',
  secondaryColor: '#3b82f6',
  showRangeBar: false,
  patientLayout: 'cards',
  headerStyle: 'sana_editorial_sweep',
  tableStyle: 'zebra',
  tableHeadStyle: 'gradient',
  favoriteTestIds: [],
  hiddenQuickBundles: [],
  customAntibiotics: [],
  ...DEFAULT_BARCODE_ADVANCED_CONFIG,
  ...DEFAULT_POS_RECEIPT_CONFIG,
};

interface LabContextType {
  labProfile: LabProfile;
  isServerSynced: boolean;
  updateLabProfile: (profile: Partial<LabProfile>, syncRemote?: boolean) => Promise<void>;
  applyServerSettingsSnapshot: (serverSettings: Partial<LabProfile> | null | undefined) => void;
  showSetupModal: boolean;
  setShowSetupModal: (show: boolean) => void;
  openSetupWizard: () => void;
  dismissSetupWizard: () => Promise<void>;
}

const MAX_LOCALSTORAGE_IMAGE_LENGTH = 64 * 1024;

function sanitizePlaceholderLicense(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s || s.toUpperCase() === 'MOH-IQ-2026-8842' || s.toUpperCase() === 'MOH-2026') {
    return '';
  }
  return s;
}

function stripLargeImagesForLocalStorage(profile: LabProfile): Record<string, any> {
  const copy: Record<string, any> = { ...profile, __cacheVersion: APP_RUNTIME_VERSION };
  if (typeof copy.logoUrl === 'string' && copy.logoUrl.length > MAX_LOCALSTORAGE_IMAGE_LENGTH) {
    copy.logoUrl = '';
  }
  if (typeof copy.watermarkImage === 'string' && copy.watermarkImage.length > MAX_LOCALSTORAGE_IMAGE_LENGTH) {
    copy.watermarkImage = '';
  }
  if (typeof copy.customLetterheadUrl === 'string' && copy.customLetterheadUrl.length > MAX_LOCALSTORAGE_IMAGE_LENGTH) {
    copy.customLetterheadUrl = '';
  }
  if (typeof copy.customStampUrl === 'string' && copy.customStampUrl.length > MAX_LOCALSTORAGE_IMAGE_LENGTH) {
    copy.customStampUrl = '';
  }
  return copy;
}

function areValuesDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!areValuesDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
    const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i++) {
      const key = keysA[i];
      if (!areValuesDeepEqual(objA[key], objB[key])) return false;
    }
    return true;
  }
  return false;
}

function normalizeAuthMode(val: unknown, fallback: 'SINGLE_USER' | 'MULTI_USER' = 'SINGLE_USER'): 'SINGLE_USER' | 'MULTI_USER' {
  if (val === 'MULTI_USER') return 'MULTI_USER';
  if (val === 'SINGLE_USER') return 'SINGLE_USER';
  return fallback;
}

function saveProfileToLocalStorageSafe(profile: LabProfile) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('lab_profile_settings', JSON.stringify(stripLargeImagesForLocalStorage(profile)));
    if (profile.paperSize === 'A5' || profile.paperSize === 'A4') {
      localStorage.setItem('labryo_default_paper_size', profile.paperSize);
    }
  } catch (e) {
    console.warn('Failed to save lab profile to localStorage:', e);
  }
}

/**
 * Pure reconciliation helper exported for unit testing and shared between initial sync,
 * SSE reconnect, and direct mutation responses.
 *
 * SQLite (`remote`) is the SOLE Source of Truth:
 * - Builds on `DEFAULT_LAB_PROFILE` (never spreading stale `prev` keys removed on server).
 * - Never drops a lower `settingsRevision` on cold boot or after `serverBootChanged` / DB restore.
 * - Never lets stale `localStorage['lab_setup_completed']` override localhost `remote.isConfigured === false`.
 */
export function reconcileAuthoritativeServerSettings(params: {
  prev: LabProfile;
  remote: Record<string, any>;
  isClientDevice: boolean;
  hasConfirmedServerSync: boolean;
  bypassRevisionDowngradeGuard?: boolean;
}): { accepted: boolean; merged: LabProfile; isConfigured: boolean } {
  const { prev, remote, isClientDevice, hasConfirmedServerSync, bypassRevisionDowngradeGuard } = params;

  if (
    hasConfirmedServerSync &&
    !bypassRevisionDowngradeGuard &&
    typeof prev.settingsRevision === 'number' &&
    typeof remote.settingsRevision === 'number' &&
    remote.settingsRevision < prev.settingsRevision
  ) {
    return { accepted: false, merged: prev, isConfigured: prev.isConfigured };
  }

  const hasAuthoritativeIdentity = Boolean(
    remote.isConfigured === true ||
      (typeof remote.labName === 'string' && remote.labName.trim().length > 0) ||
      hasConfiguredSupervisor(remote)
  );
  const isConfig = Boolean(isClientDevice || hasAuthoritativeIdentity);

  const merged: LabProfile = {
    ...DEFAULT_LAB_PROFILE,
    ...remote,
    authMode: normalizeAuthMode(remote.authMode, 'SINGLE_USER'),
    labLicense: sanitizePlaceholderLicense(remote.labLicense),
    logoUrl: remote.logoUrl !== undefined ? (remote.logoUrl || '') : '',
    watermarkImage: remote.watermarkImage !== undefined ? (remote.watermarkImage || '') : '',
    customLetterheadUrl:
      remote.customLetterheadUrl !== undefined ? (remote.customLetterheadUrl || '') : '',
    enableWatermark:
      remote.enableWatermark !== undefined
        ? Boolean(remote.enableWatermark)
        : remote.watermarkEnabled !== undefined
          ? Boolean(remote.watermarkEnabled)
          : false,
    isConfigured: isConfig,
    tableColumns:
      remote.tableColumns && Array.isArray(remote.tableColumns) && remote.tableColumns.length > 0
        ? remote.tableColumns
        : DEFAULT_TABLE_COLUMNS,
  };

  // Strip internal cache version marker if present on remote
  delete (merged as any).__cacheVersion;

  return { accepted: true, merged, isConfigured: isConfig };
}

const LabContext = createContext<LabContextType>({
  labProfile: DEFAULT_LAB_PROFILE,
  isServerSynced: false,
  updateLabProfile: async () => {},
  applyServerSettingsSnapshot: () => {},
  showSetupModal: false,
  setShowSetupModal: () => {},
  openSetupWizard: () => {},
  dismissSetupWizard: async () => {},
});

export function LabProvider({ children }: { children: React.ReactNode }) {
  const [labProfile, setLabProfile] = useState<LabProfile>(DEFAULT_LAB_PROFILE);
  const [showSetupModal, setShowSetupModal] = useState(false);
  const [isServerSynced, setIsServerSynced] = useState(false);
  const latestProfileRef = useRef<LabProfile>(DEFAULT_LAB_PROFILE);
  const syncSeqRef = useRef<number>(0);
  const hasConfirmedServerSyncRef = useRef<boolean>(false);

  const isClientDeviceRuntime = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1' &&
      window.location.hostname !== '[::1]'
    );
  }, []);

  const commitAuthoritativeServerSnapshot = useCallback(
    (
      remote: Record<string, any> | null | undefined,
      options?: { bypassRevisionDowngradeGuard?: boolean; updateSetupModal?: boolean }
    ) => {
      if (!remote || typeof remote !== 'object') return false;
      const isClientDevice = isClientDeviceRuntime();
      const prev = latestProfileRef.current;

      const reconciled = reconcileAuthoritativeServerSettings({
        prev,
        remote,
        isClientDevice,
        hasConfirmedServerSync: hasConfirmedServerSyncRef.current,
        bypassRevisionDowngradeGuard: options?.bypassRevisionDowngradeGuard,
      });

      if (!reconciled.accepted) return false;

      if (typeof window !== 'undefined') {
        try {
          if (reconciled.isConfigured) {
            if (localStorage.getItem('lab_setup_completed') !== 'true') {
              localStorage.setItem('lab_setup_completed', 'true');
            }
          } else if (!isClientDevice) {
            localStorage.removeItem('lab_setup_completed');
          }
        } catch {}
      }

      hydrateCbcConfigFromServer(remote);

      if (!areValuesDeepEqual(prev, reconciled.merged)) {
        latestProfileRef.current = reconciled.merged;
        setLabProfile(reconciled.merged);
        saveProfileToLocalStorageSafe(reconciled.merged);
      }

      hasConfirmedServerSyncRef.current = true;
      setIsServerSynced(true);

      if (options?.updateSetupModal) {
        if (!reconciled.isConfigured && !isClientDevice) {
          setShowSetupModal(true);
        } else {
          setShowSetupModal(false);
        }
      }

      return true;
    },
    [isClientDeviceRuntime]
  );

  useEffect(() => {
    const isClientDevice = isClientDeviceRuntime();

    // 0. Auto-purge Class (D) + versioned Class (C) caches if bundle version changed
    ensureClientCacheVersionSynced();

    // 1. Read version-tagged localStorage strictly as temporary first-paint placeholder before server sync
    try {
      const savedProfile = localStorage.getItem('lab_profile_settings');
      if (savedProfile) {
        const parsed = JSON.parse(savedProfile);
        if (parsed && typeof parsed === 'object' && parsed.__cacheVersion === APP_RUNTIME_VERSION) {
          const cleanParsed = { ...parsed };
          delete cleanParsed.__cacheVersion;
          const hydrated: LabProfile = {
            ...DEFAULT_LAB_PROFILE,
            ...cleanParsed,
            authMode: normalizeAuthMode(cleanParsed.authMode, 'SINGLE_USER'),
            labLicense: sanitizePlaceholderLicense(cleanParsed.labLicense),
            isConfigured: Boolean(
              isClientDevice ||
                cleanParsed.isConfigured === true ||
                (cleanParsed.labName && cleanParsed.labName.trim().length > 0)
            ),
          };
          latestProfileRef.current = hydrated;
          setLabProfile(hydrated);
        } else {
          // Stale unversioned or prior-version cache -> drop immediately
          localStorage.removeItem('lab_profile_settings');
        }
      }
    } catch (e) {
      console.warn('Could not read lab profile from localStorage:', e);
    }

    const syncFromServer = (opts?: { bypassRevisionDowngradeGuard?: boolean }) => {
      const seq = ++syncSeqRef.current;
      const headers: Record<string, string> = {};
      if (typeof window !== 'undefined') {
        try {
          const deviceToken = localStorage.getItem('labryo_device_token');
          if (deviceToken) headers['x-device-token'] = deviceToken;
        } catch {}
      }

      fetch('/api/settings', { cache: 'no-store', credentials: 'same-origin', headers })
        .then((res) => {
          inspectServerVersionHeaders(res.headers);
          return res.ok ? res.json() : null;
        })
        .then((remote) => {
          // Only accept authoritative responses matching the latest sequence; never mark synced on error/null
          if (!remote || typeof remote !== 'object') return;
          if (seq !== syncSeqRef.current) return;

          commitAuthoritativeServerSnapshot(remote, {
            bypassRevisionDowngradeGuard: opts?.bypassRevisionDowngradeGuard,
            updateSetupModal: true,
          });
        })
        .catch(() => {
          // Intentionally keep isServerSynced unchanged on network/server failure so stale localStorage never masks DB state
        });
    };

    // 2. Sync from backend settings API (cold boot always bypasses revision downgrade guard)
    syncFromServer({ bypassRevisionDowngradeGuard: true });

    // 3. Re-sync automatically when server settings update via SSE, reconnect, or after device pairing
    const handleSettingEvent = () => syncFromServer();
    const handleReconnectEvent = () => {
      // Always bypass revision downgrade on reconnect/boot-change so restored older DBs apply cleanly
      syncFromServer({
        bypassRevisionDowngradeGuard: true,
      });
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('labryo:setting', handleSettingEvent);
      window.addEventListener('labryo:auth-changed', handleSettingEvent);
      window.addEventListener('labryo:device-paired', handleReconnectEvent);
      window.addEventListener('labryo:sync-reconnect', handleReconnectEvent);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('labryo:setting', handleSettingEvent);
        window.removeEventListener('labryo:auth-changed', handleSettingEvent);
        window.removeEventListener('labryo:device-paired', handleReconnectEvent);
        window.removeEventListener('labryo:sync-reconnect', handleReconnectEvent);
      }
    };
  }, [commitAuthoritativeServerSnapshot, isClientDeviceRuntime]);

  const applyServerSettingsSnapshot = useCallback(
    (serverSettings: Partial<LabProfile> | null | undefined) => {
      if (!serverSettings || typeof serverSettings !== 'object') return;
      syncSeqRef.current += 1;
      commitAuthoritativeServerSnapshot(serverSettings as Record<string, any>, {
        bypassRevisionDowngradeGuard: false,
        updateSetupModal: false,
      });
    },
    [commitAuthoritativeServerSnapshot]
  );

  const updateLabProfile = useCallback(
    async (newFields: Partial<LabProfile>, syncRemote = true) => {
      const localSeq = ++syncSeqRef.current;
      const prev = latestProfileRef.current;
      const updated: LabProfile = {
        ...prev,
        ...newFields,
        authMode: normalizeAuthMode(newFields.authMode ?? prev.authMode, 'SINGLE_USER'),
        isConfigured: true,
      };

      latestProfileRef.current = updated;
      setLabProfile(updated);

      // Save slim version-tagged copy to localStorage (stripping >64KB Base64 blobs so quota never overflows)
      saveProfileToLocalStorageSafe(updated);
      try {
        if (localStorage.getItem('lab_setup_completed') !== 'true') {
          localStorage.setItem('lab_setup_completed', 'true');
        }
      } catch {}

      // Sync ONLY the partial changed fields to backend API (never overwrite DB with a full local snapshot)
      if (syncRemote) {
        try {
          const serverUpdated = await apiRequest<Partial<LabProfile>>('/settings', 'PATCH', {
            ...newFields,
            isConfigured: true,
          });
          if (serverUpdated && typeof serverUpdated === 'object' && localSeq === syncSeqRef.current) {
            commitAuthoritativeServerSnapshot(serverUpdated as Record<string, any>, {
              bypassRevisionDowngradeGuard: false,
              updateSetupModal: false,
            });
          }
        } catch (err) {
          console.warn('Failed to sync settings to server:', err);
        }
      }
    },
    [commitAuthoritativeServerSnapshot]
  );

  const dismissSetupWizard = useCallback(async () => {
    setShowSetupModal(false);
    try {
      syncSeqRef.current += 1;
      const updated: LabProfile = { ...latestProfileRef.current, isConfigured: true };
      latestProfileRef.current = updated;
      setLabProfile(updated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('lab_setup_completed', 'true');
        saveProfileToLocalStorageSafe(updated);
      }
      const saved = await apiRequest<Partial<LabProfile>>('/settings', 'PATCH', {
        isConfigured: true,
      });
      if (saved && typeof saved === 'object') {
        commitAuthoritativeServerSnapshot(saved as Record<string, any>, {
          bypassRevisionDowngradeGuard: false,
          updateSetupModal: false,
        });
      }
    } catch (e) {
      console.warn('Failed to dismiss setup wizard cleanly:', e);
    }
  }, [commitAuthoritativeServerSnapshot]);

  const openSetupWizard = useCallback(() => setShowSetupModal(true), []);

  const value = useMemo(
    () => ({
      labProfile,
      isServerSynced,
      updateLabProfile,
      applyServerSettingsSnapshot,
      showSetupModal,
      setShowSetupModal,
      openSetupWizard,
      dismissSetupWizard,
    }),
    [
      labProfile,
      isServerSynced,
      updateLabProfile,
      applyServerSettingsSnapshot,
      showSetupModal,
      openSetupWizard,
      dismissSetupWizard,
    ]
  );

  return <LabContext.Provider value={value}>{children}</LabContext.Provider>;
}

export function useLab() {
  return useContext(LabContext);
}
