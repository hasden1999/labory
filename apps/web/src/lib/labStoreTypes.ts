import { normalizeArabic } from './dbMigration';
import type { LabSupervisor } from './supervisors';
import type {
  PosReceiptAlignment,
  PosReceiptBarcodeSize,
  PosReceiptCashDrawerPin,
  PosReceiptDensity,
  PosReceiptPaperWidth,
  PosReceiptPriceMode,
  PosReceiptQrSize,
} from './posReceiptConfig';
import type { PairedDeviceRole } from './lanDeviceRoles';
import type { BarcodeLabelSizePreset } from '@lab-manager/domain';
import type {
  BarcodeBarHeightMode,
  BarcodeDriverMode,
  BarcodeLayoutStyle,
  BarcodePrintMode,
  BarcodeQuietZoneMode,
  BarcodeRotationDeg,
  BarcodeTimeFormat,
  BarcodeTubeTagLang,
} from './barcodeConfig';
export { getLocalIpAddress } from './networkDeviceManager';

export type AntibioticCategory = 'gram_negative' | 'gram_positive' | 'broad_spectrum' | 'antifungal';

export interface CustomAntibioticItem {
  name: string;
  disk: string;
  category: AntibioticCategory;
}

export interface LabSettings {
  labName: string;
  labSubtitle?: string;
  address?: string;
  phone?: string;
  reportTemplate: string;
  headerHeightScale?: number;
  headerPaddingY?: number;
  headerMode?: 'DIGITAL' | 'PREPRINTED' | string;
  customLetterheadUrl?: string;
  useLetterheadBackground?: boolean;
  letterheadMode?: 'PREPRINTED' | 'DIGITAL_BACKGROUND';
  topMarginMm: number;
  bottomMarginMm: number;
  leftMarginMm: number;
  rightMarginMm: number;
  primaryColor?: string;
  doctorLicense?: string;
  doctorName?: string;
  doctorTitle?: string;
  supervisors?: LabSupervisor[];
  labLicense?: string;
  whatsappNumber?: string;
  whatsappAutoSendEnabled?: boolean;
  autoUpdateEnabled?: boolean;
  currency?: string;
  reportHeader?: string;
  reportFooter?: string;
  accreditationBadge?: string;
  enableQrCode: boolean;
  qrCodePosition?: 'HEADER' | 'FOOTER';
  qrCodeMode?: 'OFFLINE_CARD' | 'WHATSAPP_LINK' | 'VERIFY_URL';
  showBarcode?: boolean;
  barcodePosition?: 'HEADER' | 'PATIENT_BOX' | 'FOOTER';
  defaultDiscountPercent?: number;
  isConfigured?: boolean;
  serverBaseUrl?: string;
  authMode?: 'SINGLE_USER' | 'MULTI_USER';
  defaultLanDeviceRole?: PairedDeviceRole;
  lockReportsAfterPrint?: boolean;
  cbcLayoutTemplate?: string;
  cbcRangeMode?: 'DEMOGRAPHIC' | 'GENERAL';
  cbcDemographicMatrix?: Record<string, Record<string, { min?: number; max?: number }>>;
  showPanicFlags?: boolean;
  showClinicalComments?: boolean;
  enableCbcDiagnosticReport?: boolean;
  showManualCbcHistograms?: boolean;
  enableSfaDiagnosticReport?: boolean;
  sfaReportTemplate?: 'CLASSIC_2PAGE' | 'ADVANCED_3PAGE';
  showReferenceRanges?: boolean;
  showPreviousResults?: boolean;
  paperSize?: 'A4' | 'A5';
  installedVersion?: string;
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
  watermarkEnabled?: boolean;
  testNameFontWeight?: 'normal' | 'bold';
  resultValueFontWeight?: 'normal' | 'bold';
  tableColumns?: {
    id: 'testName' | 'result' | 'previous' | 'unit' | 'refRange' | 'notes' | 'method';
    label: string;
    visible: boolean;
    align: 'left' | 'center' | 'right';
  }[];
  groupByCategory?: boolean;
  groupingStyle?: 'category' | 'specialty';
  logoWidthMm?: number | null;
  logoAlign?: 'left' | 'center' | 'right' | null;
  logoOffsetXMm?: number | null;
  logoOffsetYMm?: number | null;
  logoUrl?: string | null;
  logoPath?: string | null;
  printRangeScope?: string;
  tableRowBorders?: boolean;
  tableZebraStriping?: boolean;
  tableRowSpacing?: 'COMPACT' | 'COMFORTABLE' | 'RELAXED';
  labEmblem?: 'microscope' | 'tubes' | 'dna' | 'badge' | 'blood' | 'none';
  emblemPlacement?: 'header_corner' | 'with_logo' | 'watermark' | 'both';
  secondaryColor?: string;
  showRangeBar?: boolean;
  patientLayout?: 'grid' | 'cards' | 'compact' | 'classic_box' | 'editorial_ribbon';
  headerStyle?: string;
  tableStyle?: 'zebra' | 'grid' | 'clean_lines' | 'compact';

  // Atelier Pro Architectural Designer (all strictly optional — stored in extendedJson, zero legacy drift)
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
  secondaryBackupDir?: string;
  cbcConfig?: Record<string, any>;
  specializedFormRanges?: Record<string, any>;
  printerPrefs?: Record<string, any>;
  // Tube Barcode & Thermal Label Settings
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
  // Extra Custom Patient / Info Barcode Label Settings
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

export interface LicenseStore {
  isActivated: boolean;
  hardwareId: string;
  licenseKey?: string;
  tier?: 'TWO_DAYS' | 'WEEKLY' | 'TRIAL' | 'MONTHLY' | 'YEARLY' | 'LIFETIME' | string;
  expiryDate?: string;
  activatedAt?: string;
  labName?: string;
  firstRunDate?: string;
  trialExpiresAt?: string;
  lastClockCheck?: string;
  maxMonotonicTime?: string;
  tamperSeal?: string;
  isTampered?: boolean;
  isClockTampered?: boolean;
  trialFinished?: boolean;
  isRevoked?: boolean;
  revokedAt?: string;
  revokedReason?: string;
  revocationSeal?: string;
  lastRevocationCheck?: string;
}

export interface TestItem {
  id: string;
  code?: string;
  name: string;
  arabicName?: string;
  category: string;
  price: number;
  costEstimate?: number;
  unit?: string | null;
  refRangeLow?: number | null;
  refRangeHigh?: number | null;
  normalMaleLow?: number | null;
  normalMaleHigh?: number | null;
  normalFemaleLow?: number | null;
  normalFemaleHigh?: number | null;
  criticalLow?: number | null;
  criticalHigh?: number | null;
  refRangeText?: string | null;
  sampleType?: string | null;
  tubeType?: string | null;
  active?: boolean;
  specialtyId?: string | null;
  groupId?: string | null;
  sortOrder?: number | null;
  referenceRanges?: any[];
}

export interface PatientRecord {
  id: string;
  name: string;
  phone?: string;
  age?: number | null;
  ageMonths?: number | null;
  ageDays?: number | null;
  gender: 'MALE' | 'FEMALE';
  birthDate?: string | null;
  birthDateEstimated?: boolean | null;
  referringDoctorId?: string | null;
  referringDoctorName?: string | null;
  companyName?: string | null;
  address?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface DoctorRecord {
  id: string;
  name: string;
  phone?: string;
  specialty?: string;
  commissionPercent?: number;
  clinicAddress?: string;
  notes?: string;
  isActive?: boolean;
  createdAt?: string;
}

export interface SampleTestRecord {
  id: string;
  sampleId: string;
  testId: string;
  test: any;
  resultValue?: string | null;
  isAbnormal?: boolean;
  interpretation?: string | null;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
  notes?: string;
  completedAt?: string;
  previousValue?: string | null;
  previousDate?: string | null;
  previousSampleNumber?: number | null;
  [key: string]: any;
}

export interface CriticalCallLog {
  id: string;
  sampleId: string;
  testName: string;
  resultValue: string;
  physicianName: string;
  physicianPhone?: string;
  callerName: string;
  calledAt: string;
  readBackConfirmed: boolean;
  actionTaken?: string;
  notes?: string;
}

export interface SampleRecord {
  id: string;
  sampleNumber: number;
  patientId: string;
  patient: PatientRecord;
  doctorId?: string | null;
  doctor?: DoctorRecord | null;
  referringDoctorName?: string | null;
  companyName?: string | null;
  doctorCommission?: number;
  status: 'RECEIVED' | 'IN_PROGRESS' | 'READY' | 'DELIVERED' | 'REJECTED' | 'COMPLETED';
  isUrgent: boolean;
  priceTotal: number;
  discount: number;
  discountPercent: number;
  paidAmount: number;
  remainingAmount: number;
  paymentStatus?: 'PAID' | 'PARTIAL' | 'PENDING' | string;
  paymentMethod: 'CASH' | 'DEBT' | 'CARD';
  notes?: string;
  rejectionReason?: string | null;
  rejectionNotes?: string | null;
  rejectedAt?: string | null;
  rejectedBy?: string | null;
  criticalCallLogs?: CriticalCallLog[];
  reagentAlerts?: {
    itemId: string;
    name: string;
    remainingQuantity: number;
    minStockLevel: number;
    unit: string;
    severity?: 'LOW_STOCK' | 'OUT_OF_STOCK' | 'NEEDS_OPEN_PACK' | 'EXPIRED_OPEN_VIAL' | 'AUTO_OPENED_PACK';
    message?: string;
    openBalance?: number;
    sealedPacks?: number;
    consumptionUnit?: string;
  }[];
  createdAt: string;
  updatedAt?: string;
  tests: SampleTestRecord[];
}

/**
 * Pure iterative sample number calculation (avoids Math.max(...spread) call-stack limits on 150K+ arrays).
 */
export function computeNextSampleNumber(samples?: { sampleNumber?: number }[]): number {
  if (!samples || samples.length === 0) return 1001;
  let max = 1000;
  for (let i = 0; i < samples.length; i++) {
    const num = samples[i]?.sampleNumber;
    if (typeof num === 'number' && Number.isFinite(num) && num > max) {
      max = num;
    }
  }
  return max + 1;
}

/**
 * Pure O(N) patient-indexed Delta Check enrichment over an in-memory array of samples.
 */
export function enrichSamplesWithDeltaCheck(
  samples: SampleRecord[],
  targetSampleId?: string,
  history?: SampleRecord[]
): SampleRecord[] {
  if (!Array.isArray(samples) || samples.length === 0) return samples;
  const historySamples = Array.isArray(history) && history.length > 0 ? history : samples;

  const getPatientKey = (s: SampleRecord): string => {
    const pId = s.patientId || s.patient?.id;
    if (pId) return `id:${pId}`;
    const pName = s.patient?.name ? normalizeArabic(s.patient.name) : '';
    return pName ? `name:${pName}` : '';
  };

  const sampleTimeMap = new Map<string, number>();
  for (const s of historySamples) {
    sampleTimeMap.set(s.id, s.createdAt ? new Date(s.createdAt).getTime() : 0);
  }

  let targetKeyFilter: string | null = null;
  if (targetSampleId) {
    const targetSample = samples.find((s) => s.id === targetSampleId);
    if (!targetSample) return samples;
    targetKeyFilter = getPatientKey(targetSample);
    if (!targetKeyFilter) return samples;
  }

  const patientMap = new Map<string, SampleRecord[]>();
  for (const s of historySamples) {
    const key = getPatientKey(s);
    if (!key || (targetKeyFilter && key !== targetKeyFilter)) continue;
    let list = patientMap.get(key);
    if (!list) {
      list = [];
      patientMap.set(key, list);
    }
    list.push(s);
  }

  for (const sample of samples) {
    if (targetSampleId && sample.id !== targetSampleId) continue;
    if (!Array.isArray(sample.tests)) continue;
    const key = getPatientKey(sample);
    const patientHistory = key ? patientMap.get(key) : undefined;
    if (!patientHistory || patientHistory.length <= 1) continue;

    const sampleCreatedMs = sampleTimeMap.get(sample.id) || Date.now();
    for (const currTest of sample.tests) {
      const explicitIncludePrev = (currTest as any).includePrevious;
      if (currTest.previousValue != null && String(currTest.previousValue).trim() !== '') {
        if (explicitIncludePrev !== undefined) (currTest as any).includePrevious = Boolean(explicitIncludePrev);
        continue;
      }
      let latestPrevVal: string | null = null;
      let latestPrevDate: string | null = null;
      let latestPrevNum: number | null = null;
      let latestMs = -1;

      const stCode = (currTest.test?.code || currTest.code || '').toUpperCase().trim();
      const stName = (currTest.test?.name || currTest.name || '').toLowerCase().trim();

      for (const other of patientHistory) {
        if (other.id === sample.id) continue;
        const otherMs = sampleTimeMap.get(other.id) || 0;
        if (otherMs >= sampleCreatedMs || otherMs <= latestMs) continue;

        const matchTest = (other.tests || []).find((ot) => {
          const otCode = (ot.test?.code || ot.code || '').toUpperCase().trim();
          const otName = (ot.test?.name || ot.name || '').toLowerCase().trim();
          const idMatch =
            (currTest.testId && (ot.testId === currTest.testId || ot.test?.id === currTest.testId)) ||
            (currTest.test?.id && (ot.testId === currTest.test.id || ot.test?.id === currTest.test.id));
          return (
            (idMatch || (stCode && otCode && stCode === otCode) || (stName && otName && stName === otName)) &&
            ot.resultValue != null &&
            String(ot.resultValue).trim() !== ''
          );
        });
        if (matchTest) {
          latestMs = otherMs;
          latestPrevVal = String(matchTest.resultValue);
          latestPrevDate = other.createdAt;
          latestPrevNum = other.sampleNumber;
        }
      }
      if (latestPrevVal !== null) {
        currTest.previousValue = latestPrevVal;
        currTest.previousDate = latestPrevDate;
        currTest.previousSampleNumber = latestPrevNum;
      }
      if (explicitIncludePrev !== undefined) (currTest as any).includePrevious = Boolean(explicitIncludePrev);
    }
  }
  return samples;
}
