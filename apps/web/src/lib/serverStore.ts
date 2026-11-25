import { INITIAL_TESTS_CATALOG, INITIAL_PANELS, INITIAL_DOCTORS, CATALOG_SYNC_VERSION, reconcileStoreTestsInMemory } from './catalogData';
import { DEVICE_PRESETS, DevicePreset } from './devicePresets';
import { parseDeviceMessage, ParsedAnalyzerMessage, ParsedItem } from './deviceEngine';
import { calculateConversionMultiplier, roundPriceForCurrency, findCurrency } from './currencies';
import {
  ensureSqliteCatalogSynced,
  loadStoreFromSqlite,
  syncPatientToSqlite,
  deletePatientFromSqlite,
  syncDoctorToSqlite,
  deleteDoctorFromSqlite,
  syncSampleToSqlite,
  deleteSampleFromSqlite,
  syncSettingsToSqlite,
  syncExpenseToSqlite,
  deleteExpenseFromSqlite,
  syncTestToSqlite,
  deleteTestFromSqlite,
  syncPanelToSqlite,
  deletePanelFromSqlite,
  syncSpecialtyToSqlite,
  deleteSpecialtyFromSqlite,
  syncTestGroupToSqlite,
  deleteTestGroupFromSqlite,
  syncTestSpecialtyAssignmentToSqlite,
  syncFullStoreToSqlite,
  recordAuditLogToSqlite,
} from './sqliteSync';
import { isSqlitePrimaryEnabled } from './repos/dbMode';
import { broadcastEvent } from './networkDeviceManager';
import { getAuditActor } from './auditContext';
import { normalizeAgeToBirthDate } from '@lab/domain';
import {
  type LabSupervisor,
  normalizeSupervisorsList,
  resolveLabSupervisors,
} from './supervisors';
import {
  StoreJournal,
  JournalEntry,
  PersistenceBaseline,
  createBaseline,
  diffStore,
  applyJournalEntries,
  computeDeepFingerprints,
  deepSampleFingerprint,
} from './storeJournal';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

const DATA_DIR = process.env.LABRYO_DATA_DIR
  ? path.resolve(process.env.LABRYO_DATA_DIR)
  : (process.env.VERCEL
      ? path.join('/tmp', 'labryo_data')
      : path.resolve(process.cwd().includes('apps') ? process.cwd() : path.join(process.cwd(), 'apps', 'web'), 'data'));
const DATA_FILE = path.join(DATA_DIR, 'lab_store.json');
const JOURNAL_FILE = path.join(DATA_DIR, 'lab_store.journal.ndjson');
/** Compact the journal into a full snapshot after this many bytes. */
const MAX_JOURNAL_BYTES = 8 * 1024 * 1024;

export function getLocalIpAddress(): string {
  try {
    const interfaces = os.networkInterfaces();
    const fallbackIps: string[] = [];

    for (const name of Object.keys(interfaces)) {
      const lowerName = name.toLowerCase();
      const isVirtual = lowerName.includes('vethernet') || lowerName.includes('virtual') || lowerName.includes('wsl');

      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          if (!isVirtual && (iface.address.startsWith('192.168.') || iface.address.startsWith('10.') || iface.address.startsWith('172.16.'))) {
            return iface.address;
          }
          if (!isVirtual) {
            fallbackIps.unshift(iface.address);
          } else {
            fallbackIps.push(iface.address);
          }
        }
      }
    }

    if (fallbackIps.length > 0) {
      return fallbackIps[0];
    }
  } catch (e) {
    console.warn('[ServerStore] Error detecting local IP:', e);
  }
  return '127.0.0.1';
}

export interface LabSettings {
  labName: string;
  labSubtitle?: string;
  address?: string;
  phone?: string;
  reportTemplate: 'AZURE_WAVE' | 'EMERALD_WAVE' | 'INDIGO_WAVE' | 'ROYAL_CLASSIC' | 'CLINICAL_FRAME' | 'EXECUTIVE_LUXURY' | 'COMPACT_GRID' | 'MONOCHROME_LASER' | 'CBC_DIAGNOSTIC' | 'MULTI_SECTION' | 'MINIMAL_CLEAN' | 'CLASSIC' | 'MODERN' | 'EXECUTIVE' | 'COMPACT' | 'SPECIALIZED' | 'BLACK_WHITE' | 'BLANK_WHITE' | 'PREPRINTED' | string;
  headerHeightScale?: number;
  headerPaddingY?: number;
  headerMode?: 'DIGITAL' | 'PREPRINTED' | string;
  customLetterheadUrl?: string;
  useLetterheadBackground?: boolean;
  letterheadMode?: 'PREPRINTED' | 'DIGITAL_BACKGROUND';
  topMarginMm: number; // e.g. 35 for pre-printed letterhead
  bottomMarginMm: number; // e.g. 25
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
  serverBaseUrl?: string; // Optional custom public URL or specific LAN address

  // CBC & Clinical Reporting Flags
  cbcLayoutTemplate?: string;
  cbcRangeMode?: 'DEMOGRAPHIC' | 'GENERAL';
  cbcDemographicMatrix?: Record<string, Record<string, { min?: number; max?: number }>>;
  showPanicFlags?: boolean;
  showClinicalComments?: boolean;
  showReferenceRanges?: boolean;
  showPreviousResults?: boolean;
  paperSize?: 'A4' | 'A5';
  installedVersion?: string;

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
  watermarkType?: 'TEXT' | 'IMAGE';
  watermarkText?: string;
  watermarkImage?: string;
  watermarkOpacity?: number;
  watermarkAngle?: number;
  watermarkSize?: number;
  watermarkColor?: string;

  // Typography Settings
  fontFamily?: 'Tajawal' | 'Cairo' | 'IBM Plex Sans Arabic' | 'Almarai' | 'System';
  fontSize?: 'SMALL' | 'MEDIUM' | 'LARGE';

  // Form Design System (Visual Styling & Columns Layout)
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
    id: 'testName' | 'result' | 'unit' | 'refRange' | 'notes' | 'method';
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
  tableRowBorders?: boolean;
  tableZebraStriping?: boolean;
  tableRowSpacing?: 'COMPACT' | 'COMFORTABLE' | 'RELAXED';

  // Flexible Clinical Design Architecture (Indian Diagnostic Standard & Emblems)
  labEmblem?: 'microscope' | 'tubes' | 'dna' | 'badge' | 'blood' | 'none';
  emblemPlacement?: 'header_corner' | 'with_logo' | 'watermark' | 'both';
  secondaryColor?: string;
  showRangeBar?: boolean;
  patientLayout?: 'grid' | 'cards' | 'compact';
  headerStyle?: 'dual_wing' | 'gradient_banner' | 'minimal_pure' | 'regal_box' | 'compact_strip' | 'gold_frame' | 'smart_digital' | 'accredited_badge' | 'bauhaus_grid' | 'aurora_wave' | 'executive_dark' | 'vertical_accent' | 'glass_capsule' | 'default' | string;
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
  reagentAlerts?: { itemId: string; name: string; remainingQuantity: number; minStockLevel: number; unit: string }[];
  createdAt: string;
  /** Last in-memory mutation timestamp; used by the incremental journal. */
  updatedAt?: string;
  tests: SampleTestRecord[];
}

export interface ExpenseRecord {
  id: string;
  description: string;
  amount: number;
  category: string;
  createdAt: string;
  date?: string;
  staff?: { name: string };
}

export interface DeviceMappingRecord {
  id: string;
  deviceId: string;
  deviceTestCode: string;
  deviceTestName: string;
  testCatalogId: string;
  testCatalogCode?: string;
  testCatalogName?: string;
  unit?: string;
  multiplier?: number;
  createdAt: string;
}

export interface DeviceRecord {
  id: string;
  name: string;
  brand: string;
  model: string;
  category: 'CBC' | 'CHEMISTRY' | 'IMMUNOLOGY' | 'URINE' | 'ELECTROLYTES' | 'OTHER';
  connectionType: 'TCP_IP' | 'TCP_CLIENT' | 'SERIAL_PORT' | 'FILE_WATCHER';
  protocol: 'ASTM_1394' | 'HL7_V2' | 'CSV_DELIMITED' | 'CUSTOM_TEXT';
  ipAddress?: string | null;
  port?: number | null;
  comPort?: string | null;
  baudRate?: number | null;
  dataBits?: number | null;
  stopBits?: number | null;
  parity?: string | null;
  apiKey: string;
  status: 'ONLINE' | 'OFFLINE' | 'BUSY' | 'ERROR';
  autoMatchSample: boolean;
  notes?: string;
  lastCommunication?: string;
  mappings: DeviceMappingRecord[];
  createdAt: string;
}

export interface IncomingResultRecord {
  id: string;
  deviceId: string;
  deviceName: string;
  protocol: string;
  sampleBarcode?: string;
  sampleNumber?: number;
  patientName?: string;
  testCode: string;
  testName?: string;
  value: string;
  unit?: string;
  flags?: string;
  isAbnormal: boolean;
  status: 'APPLIED' | 'PENDING' | 'REJECTED' | 'UNMATCHED';
  matchedSampleId?: string;
  matchedSampleNumber?: number;
  matchedTestCatalogId?: string;
  appliedAt?: string;
  createdAt: string;
}

export interface DeviceRawLogRecord {
  id: string;
  deviceId: string;
  direction: 'INBOUND' | 'OUTBOUND';
  protocol: string;
  rawPayload: string;
  summary: string;
  parsedCount: number;
  createdAt: string;
}

export interface DebtorRecord {
  id: string;
  name: string;
  phone?: string | null;
  notes?: string | null;
  type: 'PATIENT' | 'SUPPLIER' | 'CLINIC' | 'OTHER';
  patientId?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface DebtTransactionRecord {
  id: string;
  debtorId: string;
  sampleId?: string | null;
  type: 'DEBT' | 'PAYMENT';
  amount: number;
  paymentMethod?: string;
  voucherNumber?: number | null;
  notes?: string | null;
  createdAt: string;
}

export interface CashShiftRecord {
  id: string;
  shiftNumber: number;
  openedById?: string;
  closedById?: string;
  openedAt: string;
  closedAt?: string | null;
  startingCash: number;
  expectedCash?: number;
  actualCash?: number;
  discrepancy?: number;
  status: 'OPEN' | 'CLOSED';
  notes?: string | null;
  createdAt: string;
}

export interface SpecialtyRecord {
  id: string;
  nameEn: string;
  nameAr?: string | null;
  sortOrder: number;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
  groups?: TestGroupRecord[];
}

export interface TestGroupRecord {
  id: string;
  specialtyId: string;
  nameEn: string;
  nameAr?: string | null;
  sortOrder: number;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ServerStore {
  catalogSyncVersion?: string;
  tests: any[];
  panels: any[];
  doctors: DoctorRecord[];
  patients: PatientRecord[];
  samples: SampleRecord[];
  expenses: ExpenseRecord[];
  settings: LabSettings;
  license?: LicenseStore;
  devices?: DeviceRecord[];
  deviceMappings?: DeviceMappingRecord[];
  incomingResults?: IncomingResultRecord[];
  deviceRawLogs?: DeviceRawLogRecord[];
  debtors?: DebtorRecord[];
  debtTransactions?: DebtTransactionRecord[];
  financialTransactions?: any[];
  shifts?: CashShiftRecord[];
  specialties?: SpecialtyRecord[];
  testGroups?: TestGroupRecord[];
  inventoryItems?: InventoryItemRecord[];
  inventoryTransactions?: InventoryTransactionRecord[];
  staff?: StaffRecord[];
}

export interface InventoryTransactionRecord {
  id: string;
  itemId: string;
  type: 'IN' | 'OUT' | 'ADJUST' | 'WASTE';
  quantity: number;
  reason?: string | null;
  sampleId?: string | null;
  createdAt: string;
}

export interface InventoryItemRecord {
  id: string;
  name: string;
  code?: string | null;
  catalogCode?: string | null;
  category: 'REAGENT' | 'CONSUMABLE' | 'CALIBRATOR' | 'CONTROL' | string;
  unit: string;
  quantity: number;
  minStockLevel: number;
  lotNumber?: string | null;
  expiryDate?: string | null;
  openedAt?: string | null;
  onBoardStabilityDays?: number | null;
  calculatedStabilityExpiry?: string | null;
  supplierName?: string | null;
  costPerUnit?: number | null;
  isActive?: boolean;
  createdAt: string;
  updatedAt?: string;
  transactions?: InventoryTransactionRecord[];
}

export interface StaffRecord {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'RECEPTION' | 'TECH' | 'DOCTOR' | string;
  phone?: string;
  active: boolean;
  createdAt: string;
}

export function getInitialDevices(): DeviceRecord[] {
  const now = new Date().toISOString();
  
  // 1. Mindray BC-5000 (CBC)
  const mindrayPreset = DEVICE_PRESETS.find(p => p.id === 'mindray_bc5000');
  const mindrayMappings: DeviceMappingRecord[] = (mindrayPreset?.defaultMappings || []).map((m, idx) => ({
    id: `map-bc5000-${idx + 1}`,
    deviceId: 'dev-mindray-bc5000',
    deviceTestCode: m.deviceTestCode,
    deviceTestName: m.deviceTestName,
    testCatalogId: m.testCatalogCode === 'HB' ? 't-hb' : (m.testCatalogCode === 'PLT' ? 't-plt' : 't-cbc'),
    testCatalogCode: m.testCatalogCode,
    testCatalogName: m.testCatalogName,
    unit: m.unit,
    multiplier: 1.0,
    createdAt: now,
  }));

  const devMindray: DeviceRecord = {
    id: 'dev-mindray-bc5000',
    name: 'Mindray BC-5000 (5-Part CBC)',
    brand: 'Mindray',
    model: 'BC-5000 Auto Hematology',
    category: 'CBC',
    connectionType: 'TCP_IP',
    protocol: 'HL7_V2',
    ipAddress: '192.168.1.150',
    port: 5100,
    apiKey: crypto.randomBytes(24).toString('hex'),
    status: 'ONLINE',
    autoMatchSample: true,
    notes: 'موصول عبر كابل شبكة LAN مخصص - بروتوكول HL7 v2.3.1 السريع مع تفريق خماسي كريات الدم',
    lastCommunication: now,
    mappings: mindrayMappings,
    createdAt: now,
  };

  // 2. Roche Cobas c311 (Chemistry)
  const cobasPreset = DEVICE_PRESETS.find(p => p.id === 'roche_cobas_c111');
  const cobasMappings: DeviceMappingRecord[] = (cobasPreset?.defaultMappings || []).map((m, idx) => {
    let catId = 't-fbs';
    if (m.deviceTestCode.includes('UREA')) catId = 't-urea';
    else if (m.deviceTestCode.includes('CRE')) catId = 't-creat';
    else if (m.deviceTestCode.includes('ALT')) catId = 't-gpt';
    else if (m.deviceTestCode.includes('AST')) catId = 't-got';
    else if (m.deviceTestCode.includes('CHOL')) catId = 't-chol';
    else if (m.deviceTestCode.includes('TRIG')) catId = 't-tg';
    else if (m.deviceTestCode.includes('ALB')) catId = 't-alb';

    return {
      id: `map-cobas-${idx + 1}`,
      deviceId: 'dev-roche-cobas-c311',
      deviceTestCode: m.deviceTestCode,
      deviceTestName: m.deviceTestName,
      testCatalogId: catId,
      testCatalogCode: m.testCatalogCode,
      testCatalogName: m.testCatalogName,
      unit: m.unit,
      multiplier: 1.0,
      createdAt: now,
    };
  });

  const devCobas: DeviceRecord = {
    id: 'dev-roche-cobas-c311',
    name: 'Roche Cobas c311 (Clinical Chemistry)',
    brand: 'Roche Diagnostics',
    model: 'Cobas c311 Auto Analyzer',
    category: 'CHEMISTRY',
    connectionType: 'SERIAL_PORT',
    protocol: 'ASTM_1394',
    comPort: 'COM1',
    baudRate: 9600,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    apiKey: crypto.randomBytes(24).toString('hex'),
    status: 'ONLINE',
    autoMatchSample: true,
    notes: 'موصول عبر كابل سيريال تسلسلي RS-232 COM1 - بروتوكول ASTM E1381/E1394 القياسي لكيمياء الدم',
    lastCommunication: now,
    mappings: cobasMappings,
    createdAt: now,
  };

  // 3. Biolyte 2000 (Electrolytes)
  const bioPreset = DEVICE_PRESETS.find(p => p.id === 'biolyte_2000');
  const bioMappings: DeviceMappingRecord[] = (bioPreset?.defaultMappings || []).map((m, idx) => {
    let catId = 't-na';
    if (m.deviceTestCode === 'K') catId = 't-k';
    else if (m.deviceTestCode === 'Cl') catId = 't-cl';

    return {
      id: `map-biolyte-${idx + 1}`,
      deviceId: 'dev-biolyte-2000',
      deviceTestCode: m.deviceTestCode,
      deviceTestName: m.deviceTestName,
      testCatalogId: catId,
      testCatalogCode: m.testCatalogCode,
      testCatalogName: m.testCatalogName,
      unit: m.unit,
      multiplier: 1.0,
      createdAt: now,
    };
  });

  const devBiolyte: DeviceRecord = {
    id: 'dev-biolyte-2000',
    name: 'Biolyte 2000 (Electrolytes ISE)',
    brand: 'Biolyte',
    model: 'Biolyte 2000 ISE Analyzer',
    category: 'ELECTROLYTES',
    connectionType: 'SERIAL_PORT',
    protocol: 'ASTM_1394',
    comPort: 'COM2',
    baudRate: 9600,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    apiKey: crypto.randomBytes(24).toString('hex'),
    status: 'ONLINE',
    autoMatchSample: true,
    notes: 'محلل شوارد وأملاح الدم الإلكترولايتية (الصوديوم، البوتاسيوم، والكلورايد) عبر COM2',
    lastCommunication: now,
    mappings: bioMappings,
    createdAt: now,
  };

  // 4. Mindray BC-30 / BC-30s (3-Part CBC with Histograms)
  const bc30Preset = DEVICE_PRESETS.find(p => p.id === 'mindray_bc30');
  const bc30Mappings: DeviceMappingRecord[] = (bc30Preset?.defaultMappings || []).map((m, idx) => ({
    id: `map-bc30-${idx + 1}`,
    deviceId: 'dev-mindray-bc30',
    deviceTestCode: m.deviceTestCode,
    deviceTestName: m.deviceTestName,
    testCatalogId: m.testCatalogCode === 'HB' ? 't-hb' : (m.testCatalogCode === 'PLT' ? 't-plt' : 't-cbc'),
    testCatalogCode: m.testCatalogCode,
    testCatalogName: m.testCatalogName,
    unit: m.unit,
    multiplier: 1.0,
    createdAt: now,
  }));

  const devMindrayBc30: DeviceRecord = {
    id: 'dev-mindray-bc30',
    name: 'Mindray BC-30 / BC-30s (3-Part CBC)',
    brand: 'Mindray',
    model: 'BC-30s Auto Hematology',
    category: 'CBC',
    connectionType: 'TCP_CLIENT',
    protocol: 'HL7_V2',
    ipAddress: '192.168.1.101',
    port: 5100,
    apiKey: crypto.randomBytes(24).toString('hex'),
    status: 'OFFLINE',
    autoMatchSample: true,
    notes: 'موصول عبر شبكة LAN (الجهاز يعمل كـ TCP Server على منفذ 5100 والبرنامج يتصل به كـ Client) - بروتوكول HL7 v2.3.1 القياسي',
    lastCommunication: now,
    mappings: bc30Mappings,
    createdAt: now,
  };

  return [devMindray, devMindrayBc30, devCobas, devBiolyte];
}

/**
 * Ensures all registered devices have genuine, cryptographically secure 48-char hex API keys.
 * Automatically rotates and replaces any legacy dev_*_live default keys.
 */
export function ensureDeviceApiKeys(store: ServerStore): boolean {
  if (!store || !Array.isArray(store.devices)) return false;
  let updated = false;

  const bc30Preset = DEVICE_PRESETS.find(p => p.id === 'mindray_bc30');
  const now = new Date().toISOString();

  // Ensure Mindray BC-30 is present in the devices registry
  const existingBc30 = store.devices.find(d => d.id === 'dev-mindray-bc30' || (d.model && d.model.includes('BC-30')));
  if (!existingBc30) {
    const bc30Mappings: DeviceMappingRecord[] = (bc30Preset?.defaultMappings || []).map((m, idx) => ({
      id: `map-bc30-${idx + 1}`,
      deviceId: 'dev-mindray-bc30',
      deviceTestCode: m.deviceTestCode,
      deviceTestName: m.deviceTestName,
      testCatalogId: m.testCatalogCode === 'HB' ? 't-hb' : (m.testCatalogCode === 'PLT' ? 't-plt' : 't-cbc'),
      testCatalogCode: m.testCatalogCode,
      testCatalogName: m.testCatalogName,
      unit: m.unit,
      multiplier: 1.0,
      createdAt: now,
    }));

    const devMindrayBc30: DeviceRecord = {
      id: 'dev-mindray-bc30',
      name: 'Mindray BC-30 / BC-30s (3-Part CBC)',
      brand: 'Mindray',
      model: 'BC-30s Auto Hematology',
      category: 'CBC',
      connectionType: 'TCP_CLIENT',
      protocol: 'HL7_V2',
      ipAddress: '192.168.1.101',
      port: 5100,
      apiKey: crypto.randomBytes(24).toString('hex'),
      status: 'OFFLINE',
      autoMatchSample: true,
      notes: 'موصول عبر شبكة LAN (الجهاز يعمل كـ TCP Server على منفذ 5100 والبرنامج يتصل به كـ Client) - بروتوكول HL7 v2.3.1 القياسي',
      lastCommunication: now,
      mappings: bc30Mappings,
      createdAt: now,
    };
    store.devices.push(devMindrayBc30);
    updated = true;
  } else if (!existingBc30.apiKey) {
    existingBc30.apiKey = crypto.randomBytes(24).toString('hex');
    updated = true;
  }

  for (const device of store.devices) {
    if (!device.apiKey || (typeof device.apiKey === 'string' && device.apiKey.startsWith('dev_') && device.apiKey.includes('_live'))) {
      device.apiKey = crypto.randomBytes(24).toString('hex');
      updated = true;
    }
  }
  return updated;
}

declare global {
  var __labStore: ServerStore | undefined;
}

function computeCatalogTestFingerprint(t: any): string {
  return JSON.stringify([
    t?.refRangeLow ?? null,
    t?.refRangeHigh ?? null,
    t?.refRangeText ?? null,
    t?.normalRange ?? null,
    t?.unit ?? null,
    t?.price ?? null,
    Boolean(t?.isUserEdited),
    Array.isArray(t?.referenceRanges) ? t.referenceRanges : null,
  ]);
}

let cachedInitialSeedFingerprints: Map<string, string> | null = null;
function getInitialSeedTestFingerprints(): Map<string, string> {
  if (!cachedInitialSeedFingerprints) {
    cachedInitialSeedFingerprints = new Map(
      INITIAL_TESTS_CATALOG.map((t: any) => [String(t.id), computeCatalogTestFingerprint(t)])
    );
  }
  return cachedInitialSeedFingerprints;
}

function initStore(): ServerStore {
  return {
    catalogSyncVersion: CATALOG_SYNC_VERSION,
    tests: INITIAL_TESTS_CATALOG.map((t) => ({ ...t })),
    panels: INITIAL_PANELS,
    doctors: INITIAL_DOCTORS,
    patients: [],
    samples: [],
    expenses: [],
    settings: {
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
      currency: 'د.ع',
      address: '',
      phone: '',
      reportHeader: '',
      reportFooter: 'هذا التقرير تم إخراجه وتدقيقه إلكترونياً، ويعتبر معتمداً رسمياً ومطابقاً لمواصفات الجودة المخبرية الدولية (ISO 15189).',
      headerMode: 'DIGITAL',
      reportTemplate: 'CLASSIC',
      topMarginMm: 15,
      bottomMarginMm: 15,
      leftMarginMm: 12,
      rightMarginMm: 12,
      headerPaddingY: 12,
      primaryColor: '#0284c7',
      accreditationBadge: 'ISO 15189 CERTIFIED',
      enableQrCode: true,
      qrCodePosition: 'HEADER',
      qrCodeMode: 'OFFLINE_CARD',
      showBarcode: true,
      barcodePosition: 'HEADER',
      defaultDiscountPercent: 0,
      isConfigured: false,
      serverBaseUrl: '',
      cbcLayoutTemplate: 'CLASSIC_5PART',
      showPanicFlags: true,
      showClinicalComments: true,
      showReferenceRanges: true,
      showPreviousResults: true,
      paperSize: 'A4',
      installedVersion: 'v1.1.3',
      showLabName: true,
      labNameFontSize: 22,
      labNameColor: '#0284c7',
      labNameAlignment: 'RIGHT',
      labNameStyle: 'DEFAULT',
      showLabSubtitle: true,
      showContactInfo: true,
      showDoctorInfo: true,
      showPatientBox: true,
      showReportBorder: true,
      showFooter: true,
      showFooterSignature: true,
      enableWatermark: false,
      watermarkType: 'TEXT',
      watermarkImage: '',
      watermarkText: '',
      watermarkOpacity: 0.08,
      watermarkAngle: -30,
      watermarkSize: 46,
      watermarkColor: '#0f172a',
      fontFamily: 'Tajawal',
      fontSize: 'MEDIUM',
      groupByCategory: true,
      groupingStyle: 'specialty',
      logoWidthMm: null,
      logoAlign: null,
      logoOffsetXMm: null,
      logoOffsetYMm: null,
    },
    license: undefined,
    devices: getInitialDevices(),
    incomingResults: [],
    deviceRawLogs: [],
    debtors: [],
    debtTransactions: [],
    specialties: [],
    testGroups: [],
  };
}

const BACKUP_DIR = path.join(DATA_DIR, 'backups');

// -------------------------------------------------------------
// High-Performance Asynchronous Persistence Layer (Non-blocking I/O)
// -------------------------------------------------------------
let saveTimeout: NodeJS.Timeout | null = null;
let isSaving = false;
let pendingSave = false;
let firstScheduledSaveTime = 0;
let lastBakCopyTime = 0;
const MAX_SAVE_WAIT_MS = 5000;
const BAK_COPY_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes throttle for .bak duplicate writes

// Incremental persistence state. The full JSON snapshot is only rewritten on
// compaction; ordinary mutations are appended to the journal.
let persistenceBaseline: PersistenceBaseline | null = null;
let storeJournal: StoreJournal | null = null;
let lastCompactionDate = '';
let deepSampleBaseline: Map<string, string> | null = null;

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getJournal(): StoreJournal {
  if (!storeJournal) storeJournal = new StoreJournal(JOURNAL_FILE);
  return storeJournal;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

/**
 * Rebuilds the diff baseline from the live store. Called after a snapshot is
 * written or after SQLite replaces the in-memory state.
 */
export function resetPersistenceBaseline(store?: any): void {
  const target = store || global.__labStore;
  persistenceBaseline = target ? createBaseline(target) : null;
  deepSampleBaseline = target ? computeDeepFingerprints(target.samples || []) : null;
}

function appendJournalDelta(): boolean {
  const store = global.__labStore;
  if (!store) return false;
  if (!persistenceBaseline) {
    persistenceBaseline = createBaseline(store);
    return false;
  }
  const result = diffStore(store, persistenceBaseline);
  if (result.entries.length === 0) {
    persistenceBaseline = result.baseline;
    return false;
  }
  ensureDataDir();
  // Commit the new baseline only after the append succeeds, otherwise a failed
  // write would mark the change as persisted and lose it forever.
  getJournal().append(result.entries);
  persistenceBaseline = result.baseline;
  // Keep the deep safety-net baseline in sync for the samples the fast diff
  // already persisted, so a forced flush does not journal them a second time.
  if (deepSampleBaseline) {
    for (const entry of result.entries) {
      if (entry.c !== 'samples') continue;
      if (entry.op === 'delete') {
        deepSampleBaseline.delete(entry.id);
      } else if (entry.op === 'upsert') {
        deepSampleBaseline.set(entry.id, deepSampleFingerprint(entry.d));
      }
    }
  }
  return true;
}

function shouldCompactJournal(): boolean {
  if (getJournal().size() >= MAX_JOURNAL_BYTES) return true;
  return lastCompactionDate !== todayKey();
}

/**
 * Shutdown safety net. The fast diff trusts `updatedAt` stamps; this deep scan
 * catches any legacy code path that mutated a sample in place without stamping
 * it, so a clean exit never loses a result. Runs only on forced flushes.
 */
function appendMissedSampleChanges(): boolean {
  const store = global.__labStore;
  if (!store || !deepSampleBaseline || !Array.isArray(store.samples)) return false;

  const current = computeDeepFingerprints(store.samples);
  const entries: JournalEntry[] = [];
  const seen = new Set<string>();

  store.samples.forEach((sample: any) => {
    if (!sample || sample.id === undefined || sample.id === null) return;
    const id = String(sample.id);
    seen.add(id);
    if (deepSampleBaseline!.get(id) !== current.get(id)) {
      entries.push({ v: 1, c: 'samples', op: 'upsert', id, d: sample });
    }
  });
  deepSampleBaseline.forEach((_fp, id) => {
    if (!seen.has(id)) {
      entries.push({ v: 1, c: 'samples', op: 'delete', id });
    }
  });

  if (entries.length > 0) {
    ensureDataDir();
    getJournal().append(entries);
    console.warn(`[ServerStore] Safety net journaled ${entries.length} sample change(s) missed by the fast diff.`);
  }
  deepSampleBaseline = current;
  return entries.length > 0;
}

export const MAX_INCOMING_RESULTS_STORE = 500;
export const MAX_DEVICE_RAW_LOGS_STORE = 200;
export const MAX_AUDIT_LOGS_STORE = 1000;
export const MAX_AUTO_DAILY_SNAPSHOTS = 14;

export function pruneTransientCollections(store: ServerStore | undefined = global.__labStore): void {
  if (!store) return;
  if (Array.isArray(store.incomingResults) && store.incomingResults.length > MAX_INCOMING_RESULTS_STORE) {
    store.incomingResults = store.incomingResults.slice(0, MAX_INCOMING_RESULTS_STORE);
  }
  if (Array.isArray(store.deviceRawLogs) && store.deviceRawLogs.length > MAX_DEVICE_RAW_LOGS_STORE) {
    store.deviceRawLogs = store.deviceRawLogs.slice(0, MAX_DEVICE_RAW_LOGS_STORE);
  }
  if (Array.isArray((store as any).auditLogs) && (store as any).auditLogs.length > MAX_AUDIT_LOGS_STORE) {
    (store as any).auditLogs = (store as any).auditLogs.slice(0, MAX_AUDIT_LOGS_STORE);
  }
}

function buildSnapshotPayload(): string | null {
  pruneTransientCollections();
  if (!global.__labStore) return null;
  return JSON.stringify(global.__labStore);
}

function finalizeSnapshot(): void {
  resetPersistenceBaseline();
  getJournal().truncate();
  lastCompactionDate = todayKey();
}

/**
 * Applies the durable journal on top of a parsed snapshot. Idempotent: the
 * snapshot is always written after the last journaled mutation, so replaying
 * the journal ends in exactly the same state.
 */
function replayJournal(store: any): any {
  if (!store) return store;
  try {
    const entries = getJournal().readAll();
    if (entries.length > 0) {
      const applied = applyJournalEntries(store, entries);
      console.log(`[ServerStore] Replayed ${applied} journal entries (${entries.length} total).`);
    }
  } catch (err: any) {
    console.warn('[ServerStore] Journal replay warning:', err?.message);
  }
  pruneTransientCollections(store);
  return store;
}

// Graceful shutdown hooks to guarantee zero data loss
if (typeof process !== 'undefined') {
  const handleExit = () => {
    try {
      flushStoreSync();
    } catch {}
  };
  process.once('beforeExit', handleExit);
  process.once('SIGINT', () => { handleExit(); process.exit(0); });
  process.once('SIGTERM', () => { handleExit(); process.exit(0); });
}

function renameWithRetrySync(tempFile: string, targetFile: string, maxRetries = 3, delayMs = 50): void {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      fs.renameSync(tempFile, targetFile);
      return;
    } catch (err: any) {
      const isLockError = err?.code === 'EBUSY' || err?.code === 'EPERM' || err?.code === 'EACCES';
      if (attempt === maxRetries || !isLockError) {
        throw err;
      }
      try {
        const buf = new Int32Array(new SharedArrayBuffer(4));
        Atomics.wait(buf, 0, 0, delayMs * attempt);
      } catch {}
    }
  }
}

async function renameWithRetryAsync(tempFile: string, targetFile: string, maxRetries = 3, delayMs = 50): Promise<void> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await fs.promises.rename(tempFile, targetFile);
      return;
    } catch (err: any) {
      const isLockError = err?.code === 'EBUSY' || err?.code === 'EPERM' || err?.code === 'EACCES';
      if (attempt === maxRetries || !isLockError) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
}

/**
 * Crash-safe atomic file writer: writes to a unique sibling temp file,
 * flushes kernel buffers via fs.fsyncSync(fd), closes fd, and atomically replaces
 * the target via fs.renameSync (with Windows EBUSY/EPERM retry).
 */
export function atomicWriteFileSync(targetFile: string, payload: string): void {
  const dir = path.dirname(targetFile);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  let tempFile: string | null = `${targetFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  try {
    const fd = fs.openSync(tempFile, 'w');
    try {
      fs.writeFileSync(fd, payload, 'utf-8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    renameWithRetrySync(tempFile, targetFile);
    tempFile = null;
  } finally {
    if (tempFile && fs.existsSync(tempFile)) {
      try { fs.unlinkSync(tempFile); } catch {}
    }
  }
}

function writeFullSnapshotSync(truncateJournalFirst = false): boolean {
  const payload = buildSnapshotPayload();
  if (!payload) return false;
  if (truncateJournalFirst) getJournal().truncate();

  try {
    ensureDataDir();
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

    const bakFile = `${DATA_FILE}.bak`;
    if (fs.existsSync(DATA_FILE)) {
      const bakNeeded = !fs.existsSync(bakFile) || (Date.now() - lastBakCopyTime > BAK_COPY_INTERVAL_MS);
      if (bakNeeded) {
        try {
          fs.copyFileSync(DATA_FILE, bakFile);
          lastBakCopyTime = Date.now();
        } catch {}
      }
    }
    atomicWriteFileSync(DATA_FILE, payload);
    rotateDailySnapshot();
    finalizeSnapshot();
    return true;
  } catch (err) {
    console.error('[ServerStore] Synchronous snapshot error:', err);
    return false;
  }
}

async function writeFullSnapshotAsync(): Promise<void> {
  const payload = buildSnapshotPayload();
  if (!payload) return;

  let tempFile: string | null = null;
  try {
    ensureDataDir();
    if (!fs.existsSync(BACKUP_DIR)) await fs.promises.mkdir(BACKUP_DIR, { recursive: true });

    tempFile = `${DATA_FILE}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    const fileHandle = await fs.promises.open(tempFile, 'w');
    try {
      await fileHandle.writeFile(payload, 'utf-8');
      await fileHandle.sync();
    } finally {
      await fileHandle.close();
    }

    const bakFile = `${DATA_FILE}.bak`;
    if (fs.existsSync(DATA_FILE)) {
      const bakNeeded = !fs.existsSync(bakFile) || (Date.now() - lastBakCopyTime > BAK_COPY_INTERVAL_MS);
      if (bakNeeded) {
        try {
          await fs.promises.copyFile(DATA_FILE, bakFile);
          lastBakCopyTime = Date.now();
        } catch {}
      }
    }
    await renameWithRetryAsync(tempFile, DATA_FILE);
    tempFile = null;
    rotateDailySnapshot();
    finalizeSnapshot();
  } catch (err) {
    console.error('[ServerStore] Async snapshot error:', err);
    if (tempFile && fs.existsSync(tempFile)) {
      try { await fs.promises.unlink(tempFile); } catch {}
    }
  }
}

/**
 * Forces a complete, durable JSON snapshot. Used by restore, where the whole
 * store is replaced and a delta journal would be larger than the snapshot.
 */
export function persistFullSnapshotSync(truncateJournalFirst = false): boolean {
  return writeFullSnapshotSync(truncateJournalFirst);
}

/**
 * Flushes pending mutations. Normal flushes append a small journal entry;
 * compaction into a full snapshot happens periodically or on size threshold.
 */
function shouldBypassJsonPersistence(): boolean {
  return isSqlitePrimaryEnabled() && process.env.LABRYO_FORCE_JSON_MIRROR !== '1';
}

export function flushStoreSync(): void {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  if (shouldBypassJsonPersistence()) return;
  if (!global.__labStore) return;

  let appended = false;
  try {
    appended = appendJournalDelta();
  } catch (err: any) {
    console.warn('[ServerStore] Journal append failed, falling back to full snapshot:', err?.message);
    writeFullSnapshotSync();
    return;
  }

  // Forced flushes are the shutdown path, so pay for the deep scan once here
  // to catch any legacy mutation that forgot to stamp `updatedAt`.
  try {
    if (appendMissedSampleChanges()) appended = true;
  } catch (err: any) {
    console.warn('[ServerStore] Safety net scan failed:', err?.message);
  }

  if (appended && shouldCompactJournal()) {
    writeFullSnapshotSync();
  }
}

async function executeAsyncSave(): Promise<void> {
  if (shouldBypassJsonPersistence()) return;
  if (isSaving) {
    pendingSave = true;
    return;
  }
  isSaving = true;

  try {
    if (!global.__labStore) return;

    let appended = false;
    try {
      appended = appendJournalDelta();
    } catch (err: any) {
      console.warn('[ServerStore] Journal append failed, falling back to full snapshot:', err?.message);
      await writeFullSnapshotAsync();
      return;
    }

    if (appended && shouldCompactJournal()) {
      await writeFullSnapshotAsync();
    }
  } finally {
    isSaving = false;
    if (pendingSave) {
      pendingSave = false;
      scheduleSaveStore(50);
    }
  }
}

export async function flushStoreAsync(): Promise<void> {
  return executeAsyncSave();
}

export function scheduleSaveStore(delayMs = 1000): void {
  if (shouldBypassJsonPersistence()) return;
  const now = Date.now();
  if (!firstScheduledSaveTime) {
    firstScheduledSaveTime = now;
  }
  if (saveTimeout) clearTimeout(saveTimeout);

  // Cap the delay so saves don't get starved by rapid successive mutations
  const effectiveDelay = Math.max(0, Math.min(delayMs, (firstScheduledSaveTime + MAX_SAVE_WAIT_MS) - now));

  saveTimeout = setTimeout(() => {
    saveTimeout = null;
    firstScheduledSaveTime = 0;
    executeAsyncSave().catch((e) => console.error('[ServerStore] Unhandled async save:', e));
  }, effectiveDelay);
}

// Backward-compatible saveStoreToFile: non-blocking debounced save
export function saveStoreToFile(forceSync = false): void {
  if (shouldBypassJsonPersistence()) return;
  pruneTransientCollections();
  if (forceSync) {
    flushStoreSync();
  } else {
    scheduleSaveStore(1000);
  }
}

/**
 * Retains only the newest `maxKeep` (default 14) auto_snapshot_*.json files in `backupDir`,
 * safely deleting older daily snapshots inside try/catch without touching manual backups.
 */
export function pruneAutoDailySnapshots(
  backupDir: string = BACKUP_DIR,
  maxKeep: number = MAX_AUTO_DAILY_SNAPSHOTS
): number {
  let deleted = 0;
  try {
    if (!fs.existsSync(backupDir)) return 0;
    const autoSnapshots = fs
      .readdirSync(backupDir)
      .filter((f) => /^auto_snapshot_.*\.json$/i.test(f))
      .map((name) => {
        const fullPath = path.join(backupDir, name);
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(fullPath).mtimeMs;
        } catch {}
        return { name, path: fullPath, mtimeMs };
      })
      .sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));

    const keepCount = Math.max(1, Math.trunc(maxKeep));
    if (autoSnapshots.length > keepCount) {
      for (const oldSnap of autoSnapshots.slice(keepCount)) {
        try {
          fs.unlinkSync(oldSnap.path);
          deleted++;
        } catch {}
      }
    }
  } catch (e) {
    console.warn('[ServerStore] Auto-snapshot retention pruning warning:', e);
  }
  return deleted;
}

// Helper: automatic daily snapshot rotation (keeps newest 14 daily auto_snapshot_*.json files)
function rotateDailySnapshot(): void {
  try {
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const todayStr = new Date().toISOString().split('T')[0];
    const todaySnapshot = path.join(BACKUP_DIR, `auto_snapshot_${todayStr}.json`);

    if (!fs.existsSync(todaySnapshot) && fs.existsSync(DATA_FILE)) {
      // A hard link is free (no 240MB copy) and stays immutable because the
      // live file is always replaced by an atomic rename, never edited in place.
      try {
        fs.linkSync(DATA_FILE, todaySnapshot);
      } catch {
        fs.copyFileSync(DATA_FILE, todaySnapshot);
      }
      console.log(`[ServerStore] Daily auto-snapshot created: ${todaySnapshot}`);
    }

    pruneAutoDailySnapshots(BACKUP_DIR, MAX_AUTO_DAILY_SNAPSHOTS);
  } catch (e) {
    console.warn('[ServerStore] Snapshot rotation warning:', e);
  }
}

// Multi-layered recovery: Primary -> .bak -> Backups folder -> Never wipe data
export function loadStoreFromFile(): ServerStore | null {
  // Step 1: Try reading primary DATA_FILE
  if (fs.existsSync(DATA_FILE)) {
    try {
      const content = fs.readFileSync(DATA_FILE, 'utf-8');
      if (content && content.trim().length > 0) {
        const parsed = JSON.parse(content);
        if (parsed && Array.isArray(parsed.patients) && Array.isArray(parsed.samples)) {
          if (!Array.isArray(parsed.expenses)) parsed.expenses = [];
          return replayJournal(parsed);
        }
      }
    } catch (err: any) {
      console.error('[ServerStore] Primary DATA_FILE corrupted! Initiating emergency recovery...', err?.message);
      try {
        const corruptArchive = path.join(DATA_DIR, `lab_store_corrupt_${Date.now()}.json`);
        fs.copyFileSync(DATA_FILE, corruptArchive);
        console.log(`[ServerStore] Corrupted file preserved at: ${corruptArchive}`);
      } catch {}
    }
  }

  // Step 2: Emergency fallback to .bak file
  const bakFile = `${DATA_FILE}.bak`;
  if (fs.existsSync(bakFile)) {
    try {
      console.warn('[ServerStore] Attempting restore from .bak file...');
      const bakContent = fs.readFileSync(bakFile, 'utf-8');
      const parsed = JSON.parse(bakContent);
      if (parsed && Array.isArray(parsed.patients) && Array.isArray(parsed.samples)) {
        if (!Array.isArray(parsed.expenses)) parsed.expenses = [];
        atomicWriteFileSync(DATA_FILE, bakContent);
        console.log('[ServerStore] Successfully recovered database from .bak!');
        return replayJournal(parsed);
      }
    } catch (e) {}
  }

  // Step 3: Emergency fallback to latest snapshot in backups/
  if (fs.existsSync(BACKUP_DIR)) {
    try {
      const snapshots = fs.readdirSync(BACKUP_DIR)
        .filter(f => f.endsWith('.json'))
        .map(f => ({
          path: path.join(BACKUP_DIR, f),
          time: fs.statSync(path.join(BACKUP_DIR, f)).mtime.getTime(),
        }))
        .sort((a, b) => b.time - a.time);

      for (const snap of snapshots) {
        try {
          const snapContent = fs.readFileSync(snap.path, 'utf-8');
          const parsed = JSON.parse(snapContent);
          if (parsed && Array.isArray(parsed.patients) && Array.isArray(parsed.samples)) {
            if (Array.isArray(parsed.tests) && parsed.tests.length < 140) {
              console.warn(`[ServerStore] Skipping snapshot ${snap.path} because it contains only ${parsed.tests.length} tests (< 140).`);
              continue;
            }
            if (!Array.isArray(parsed.expenses)) parsed.expenses = [];
            atomicWriteFileSync(DATA_FILE, snapContent);
            console.log(`[ServerStore] Successfully recovered database from snapshot: ${snap.path}`);
            return replayJournal(parsed);
          }
        } catch {}
      }
    } catch (e) {}
  }

  // Step 4: Fallback to bundled seed lab_store.json (e.g. on Vercel or fresh installation)
  const bundledCandidates = [
    path.resolve(process.cwd().includes('apps') ? process.cwd() : path.join(process.cwd(), 'apps', 'web'), 'data', 'lab_store.json'),
    path.resolve(process.cwd(), 'data', 'lab_store.json'),
    path.resolve(process.cwd(), 'apps', 'web', 'data', 'lab_store.json'),
    path.join(__dirname, '..', '..', '..', 'data', 'lab_store.json'),
  ];

  for (const seedPath of bundledCandidates) {
    if (fs.existsSync(seedPath) && seedPath !== DATA_FILE) {
      try {
        const seedContent = fs.readFileSync(seedPath, 'utf-8');
        const parsed = JSON.parse(seedContent);
        if (parsed && Array.isArray(parsed.tests) && parsed.tests.length >= 140) {
          if (!Array.isArray(parsed.expenses)) parsed.expenses = [];
          try {
            if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
            atomicWriteFileSync(DATA_FILE, seedContent);
          } catch {}
          console.log(`[ServerStore] Successfully hydrated store from bundled seed: ${seedPath} (${parsed.tests.length} tests)`);
          return replayJournal(parsed);
        }
      } catch (e) {}
    }
  }

  return null;
}

/**
 * Safely computes the next sample number without pushing arrays onto the call stack
 * or copying huge arrays via .map(). Prevents RangeError: Maximum call stack size exceeded.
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

let sqliteSyncPromise: Promise<void> | null = null;

function reconcileStoreCatalogAndPanels(
  currentStore: ServerStore,
  options: { syncToSqlite?: boolean } = {}
): boolean {
  let storeUpdated = false;

  if (!Array.isArray(currentStore.inventoryItems) || currentStore.inventoryItems.length === 0) {
    currentStore.inventoryItems = getInitialInventoryItems();
    storeUpdated = true;
  }
  if (!Array.isArray(currentStore.inventoryTransactions)) {
    currentStore.inventoryTransactions = [];
    storeUpdated = true;
  }
  if (!Array.isArray(currentStore.staff) || currentStore.staff.length === 0) {
    currentStore.staff = getInitialStaff();
    storeUpdated = true;
  }

  const needsCatalogUpgrade =
    currentStore.catalogSyncVersion !== CATALOG_SYNC_VERSION ||
    !(currentStore as any).__catalogDataVersion ||
    (currentStore as any).__catalogDataVersion < 2;

  const reconcileResult = reconcileStoreTestsInMemory(
    currentStore.tests,
    INITIAL_TESTS_CATALOG,
    needsCatalogUpgrade
  );
  if (reconcileResult.changed) {
    storeUpdated = true;
  }

  if (options.syncToSqlite) {
    if (reconcileResult.insertedTests.length > 0) {
      ensureSqliteCatalogSynced().catch(() => {});
    }
    if (reconcileResult.updatedExistingTests.length > 0) {
      // Serialize background test updates so Prisma's single-connection SQLite pool
      // (?connection_limit=1) is never stampeded by hundreds of concurrent upserts.
      const toSync = [...reconcileResult.updatedExistingTests];
      void (async () => {
        for (const updatedTest of toSync) {
          await syncTestToSqlite(updatedTest).catch(() => {});
        }
      })();
    }
  }

  if (currentStore.catalogSyncVersion !== CATALOG_SYNC_VERSION) {
    currentStore.catalogSyncVersion = CATALOG_SYNC_VERSION;
    storeUpdated = true;
  }
  (currentStore as any).__catalogDataVersion = 2;

  // Ensure demo seed doctors (doc-1 through doc-4) are purged from active list
  if (Array.isArray(currentStore.doctors)) {
    const demoDoctorIds = new Set(['doc-1', 'doc-2', 'doc-3', 'doc-4']);
    const beforeDocCount = currentStore.doctors.length;
    currentStore.doctors = currentStore.doctors.filter((d) => !demoDoctorIds.has(d.id));
    if (currentStore.doctors.length !== beforeDocCount) {
      storeUpdated = true;
    }
  }

  // Ensure only canonical diagnostic panels and user custom panels exist
  if (Array.isArray(currentStore.panels)) {
    const canonicalIds = new Set(INITIAL_PANELS.map((p) => p.id));
    const beforeCount = currentStore.panels.length;
    currentStore.panels = currentStore.panels.filter((p: any) => {
      if (!p || !p.id) return false;
      if (canonicalIds.has(p.id)) return true;
      if (String(p.id).startsWith('panel_')) return true;
      return false;
    });
    if (currentStore.panels.length !== beforeCount) {
      storeUpdated = true;
    }

    INITIAL_PANELS.forEach((panelItem) => {
      const foundIndex = currentStore.panels.findIndex((p: any) => p.id === panelItem.id);
      const canonicalTestIds = Array.from(new Set(panelItem.testIds || []));
      if (foundIndex === -1) {
        currentStore.panels.push({
          ...panelItem,
          testIds: canonicalTestIds,
          items: canonicalTestIds.map((tId: string) => ({
            panelId: panelItem.id,
            testId: tId,
            test: currentStore.tests.find((t: any) => t.id === tId),
          })),
        });
        storeUpdated = true;
      } else {
        const existing = currentStore.panels[foundIndex];
        const currentTestIds = Array.isArray(existing.testIds) ? existing.testIds : [];
        if (
          canonicalTestIds.length !== currentTestIds.length ||
          canonicalTestIds.some((id, idx) => id !== currentTestIds[idx])
        ) {
          existing.testIds = canonicalTestIds;
          existing.items = canonicalTestIds.map((tId: string) => ({
            panelId: existing.id,
            testId: tId,
            test: currentStore.tests.find((t: any) => t.id === tId),
          }));
          storeUpdated = true;
        }
      }
    });

    // Deduplicate testIds in custom user panels
    currentStore.panels.forEach((p: any) => {
      if (p && String(p.id).startsWith('panel_') && Array.isArray(p.testIds)) {
        const uniqueIds = Array.from(new Set(p.testIds.map(String)));
        if (uniqueIds.length !== p.testIds.length) {
          p.testIds = uniqueIds;
          p.items = uniqueIds.map((tId: string) => ({
            panelId: p.id,
            testId: tId,
            test: currentStore.tests.find((t: any) => t.id === tId),
          }));
          storeUpdated = true;
        }
      }
    });
  }

  Object.defineProperty(currentStore, '__catalogHydrated', {
    value: true,
    enumerable: false,
    configurable: true,
    writable: true,
  });

  return storeUpdated;
}

function mergeSqliteStoreIntoMemory(
  fromSqlite: any,
  mergeInFlightMutations = true
): ServerStore {
  const sqlitePrimary = isSqlitePrimaryEnabled();
  const existingStore = global.__labStore || (sqlitePrimary ? null : loadStoreFromFile());
  const existingSettings = existingStore?.settings || {};
  const existingLicense = existingStore?.license;
  if ((existingSettings as any)?.labLicense === 'MOH-IQ-2026-8842' || (existingSettings as any)?.labLicense === 'MOH-2026') (existingSettings as any).labLicense = '';
  if ((existingSettings as any)?.doctorLicense === 'MOH-IQ-2026-8842' || (existingSettings as any)?.doctorLicense === 'MOH-2026') (existingSettings as any).doctorLicense = '';
  if (fromSqlite.settings?.labLicense === 'MOH-IQ-2026-8842' || fromSqlite.settings?.labLicense === 'MOH-2026') fromSqlite.settings.labLicense = '';
  if (fromSqlite.settings?.doctorLicense === 'MOH-IQ-2026-8842' || fromSqlite.settings?.doctorLicense === 'MOH-2026') fromSqlite.settings.doctorLicense = '';
  fromSqlite.settings = { ...existingSettings, ...fromSqlite.settings };
  if (fromSqlite.settings?.labLicense === 'MOH-IQ-2026-8842' || fromSqlite.settings?.labLicense === 'MOH-2026') fromSqlite.settings.labLicense = '';
  if (fromSqlite.settings?.doctorLicense === 'MOH-IQ-2026-8842' || fromSqlite.settings?.doctorLicense === 'MOH-2026') fromSqlite.settings.doctorLicense = '';
  if (!fromSqlite.license && existingLicense) {
    fromSqlite.license = existingLicense;
  }
  if ((!fromSqlite.devices || fromSqlite.devices.length === 0) && existingStore?.devices?.length) {
    fromSqlite.devices = existingStore.devices;
  }
  if ((!fromSqlite.inventoryItems || fromSqlite.inventoryItems.length === 0) && existingStore?.inventoryItems?.length) {
    fromSqlite.inventoryItems = existingStore.inventoryItems;
  }
  if (existingStore?.inventoryTransactions?.length) {
    fromSqlite.inventoryTransactions = existingStore.inventoryTransactions;
  }
  if ((!fromSqlite.staff || fromSqlite.staff.length === 0) && existingStore?.staff?.length) {
    fromSqlite.staff = existingStore.staff;
  }
  if ((!fromSqlite.debtors || fromSqlite.debtors.length === 0) && existingStore?.debtors?.length) {
    fromSqlite.debtors = existingStore.debtors;
  }
  if (existingStore?.debtTransactions?.length) fromSqlite.debtTransactions = existingStore.debtTransactions;
  if (existingStore?.shifts?.length) fromSqlite.shifts = existingStore.shifts;
  if (existingStore?.incomingResults?.length) fromSqlite.incomingResults = existingStore.incomingResults;
  if (existingStore?.deviceRawLogs?.length) fromSqlite.deviceRawLogs = existingStore.deviceRawLogs;

  if (mergeInFlightMutations) {
    // PRESERVE IN-FLIGHT MUTATIONS: Preserve catalog test edits, patients, samples, expenses, and doctors mutated during SQLite load window
    if (existingStore?.tests?.length && Array.isArray(fromSqlite.tests)) {
      const seedFingerprints = getInitialSeedTestFingerprints();
      const sqliteTestIdxById = new Map<string, number>();
      fromSqlite.tests.forEach((t: any, idx: number) => {
        if (t?.id) sqliteTestIdxById.set(String(t.id), idx);
      });
      for (const et of existingStore.tests) {
        if (!et?.id) continue;
        const tid = String(et.id);
        const seedFp = seedFingerprints.get(tid);
        const wasMutatedInMemory =
          et.isUserEdited === true ||
          (seedFp !== undefined && computeCatalogTestFingerprint(et) !== seedFp);
        if (!wasMutatedInMemory) continue;
        const targetIdx = sqliteTestIdxById.get(tid);
        if (targetIdx !== undefined) {
          fromSqlite.tests[targetIdx] = et;
        } else {
          sqliteTestIdxById.set(tid, fromSqlite.tests.length);
          fromSqlite.tests.push(et);
        }
      }
    }
    if (existingStore?.patients?.length) {
      const sqlitePatientIds = new Set((fromSqlite.patients || []).map((p: any) => p.id));
      for (const p of existingStore.patients) {
        if (!sqlitePatientIds.has(p.id)) {
          fromSqlite.patients.push(p);
          syncPatientToSqlite(p).catch(() => {});
        }
      }
    }
    if (existingStore?.samples?.length) {
      const sqliteSampleIds = new Set((fromSqlite.samples || []).map((s: any) => s.id));
      for (const s of existingStore.samples) {
        if (!sqliteSampleIds.has(s.id)) {
          fromSqlite.samples.push(s);
          // Do not force-sync raw test/in-memory pushes during hydration (real writes use createSampleSql/addSample).
          if (!sqlitePrimary) {
            syncSampleToSqlite(s).catch(() => {});
          }
        }
      }
    }
    if (existingStore?.expenses?.length) {
      const sqliteExpenseIds = new Set((fromSqlite.expenses || []).map((e: any) => e.id));
      if (!fromSqlite.expenses) fromSqlite.expenses = [];
      for (const e of existingStore.expenses) {
        if (!sqliteExpenseIds.has(e.id)) {
          fromSqlite.expenses.push(e);
          syncExpenseToSqlite(e).catch(() => {});
        }
      }
    }
    if (existingStore?.doctors?.length) {
      const sqliteDocIds = new Set((fromSqlite.doctors || []).map((d: any) => d.id));
      if (!fromSqlite.doctors) fromSqlite.doctors = [];
      for (const d of existingStore.doctors) {
        if (!sqliteDocIds.has(d.id)) {
          fromSqlite.doctors.push(d);
          syncDoctorToSqlite(d).catch(() => {});
        }
      }
    }
  }

  reconcileStoreCatalogAndPanels(fromSqlite, { syncToSqlite: true });
  return fromSqlite as ServerStore;
}

export function triggerSqliteSync(): Promise<void> {
  if (sqliteSyncPromise) return sqliteSyncPromise;
  sqliteSyncPromise = loadStoreFromSqlite()
    .then((fromSqlite) => {
      if (fromSqlite && fromSqlite.tests && fromSqlite.tests.length > 0) {
        const merged = mergeSqliteStoreIntoMemory(fromSqlite, true);
        if (global.__labStore) {
          Object.assign(global.__labStore, merged);
        } else {
          global.__labStore = merged;
        }
        resetPersistenceBaseline(global.__labStore);
        console.log(`💎 [ServerStore] Authoritative state active from SQLite lab.db (${global.__labStore.tests.length} tests)`);
        try {
          saveStoreToFile();
        } catch {}
      }
    })
    .catch((e) => console.warn('[ServerStore] SQLite load warning:', e?.message));
  return sqliteSyncPromise;
}

// Eagerly initiate SQLite database load
triggerSqliteSync();

export async function getStoreAsync(): Promise<ServerStore> {
  await triggerSqliteSync();
  if (!global.__labStore || !global.__labStore.tests || global.__labStore.tests.length === 0) {
    const fromSqlite = await loadStoreFromSqlite();
    if (fromSqlite && fromSqlite.tests && fromSqlite.tests.length > 0) {
      const merged = mergeSqliteStoreIntoMemory(fromSqlite, false);
      if (global.__labStore) {
        Object.assign(global.__labStore, merged);
      } else {
        global.__labStore = merged;
      }
      resetPersistenceBaseline(global.__labStore);
    }
  }
  return getStore();
}

export function getStore(): ServerStore {
  triggerSqliteSync();
  if (!global.__labStore) {
    const sqlitePrimary = isSqlitePrimaryEnabled();
    const fromFile = sqlitePrimary ? null : loadStoreFromFile();
    if (fromFile) {
      if (fromFile.settings) {
        if (fromFile.settings.labName && fromFile.settings.labName.trim().length > 0) {
          fromFile.settings.isConfigured = true;
        }
        if (fromFile.settings.labLicense === 'MOH-IQ-2026-8842' || fromFile.settings.labLicense === 'MOH-2026') fromFile.settings.labLicense = '';
        if (fromFile.settings.doctorLicense === 'MOH-IQ-2026-8842' || fromFile.settings.doctorLicense === 'MOH-2026') fromFile.settings.doctorLicense = '';
      }
      global.__labStore = fromFile;
      resetPersistenceBaseline(fromFile);
    } else {
      global.__labStore = initStore();
      if (!sqlitePrimary) {
        persistFullSnapshotSync(true);
      }
    }
  }
  if (!Array.isArray(global.__labStore.expenses)) {
    global.__labStore.expenses = [];
  }
  if (!Array.isArray(global.__labStore.devices) || global.__labStore.devices.length === 0) {
    global.__labStore.devices = getInitialDevices();
  }
  const rotated = ensureDeviceApiKeys(global.__labStore);
  if (rotated) {
    try {
      saveStoreToFile();
    } catch {}
  }
  if (!Array.isArray(global.__labStore.incomingResults)) {
    global.__labStore.incomingResults = [];
  }
  if (!Array.isArray(global.__labStore.deviceRawLogs)) {
    global.__labStore.deviceRawLogs = [];
  }
  if (!Array.isArray(global.__labStore.debtors)) {
    global.__labStore.debtors = [];
  }
  if (!Array.isArray(global.__labStore.debtTransactions)) {
    global.__labStore.debtTransactions = [];
  }

  // Ensure all tests from INITIAL_TESTS_CATALOG are present and non-destructively synced
  const currentStore = global.__labStore;
  if (
    currentStore &&
    Array.isArray(currentStore.tests) &&
    (!(currentStore as any).__catalogHydrated ||
      currentStore.catalogSyncVersion !== CATALOG_SYNC_VERSION)
  ) {
    const storeUpdated = reconcileStoreCatalogAndPanels(currentStore, { syncToSqlite: true });
    if (storeUpdated) {
      saveStoreToFile();
    }

    // Self-Healing: Ensure every patient referenced in samples exists in patients array
    if (Array.isArray(currentStore.samples) && Array.isArray(currentStore.patients)) {
      const pMap = new Set(currentStore.patients.map((p: any) => p?.id));
      let patientsAdded = false;
      for (const s of currentStore.samples) {
        const pId = s.patientId || s.patient?.id;
        if (pId && !pMap.has(pId) && s.patient) {
          const newP = {
            id: pId,
            name: s.patient.name || 'مريض',
            phone: s.patient.phone || '',
            age: s.patient.age ?? null,
            gender: s.patient.gender || 'MALE',
            address: s.patient.address || '',
            notes: s.patient.notes || '',
            createdAt: s.patient.createdAt || s.createdAt || new Date().toISOString(),
            updatedAt: s.patient.updatedAt || s.createdAt || new Date().toISOString(),
          };
          currentStore.patients.push(newP);
          pMap.add(pId);
          patientsAdded = true;
        }
      }
      if (patientsAdded) {
        saveStoreToFile();
      }
    }
  }

  return global.__labStore!;
}

// -------------------------------------------------------------
// Backup & Restore Engine
// -------------------------------------------------------------

export function createBackupSnapshot(label?: string): string {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
  const store = getStore();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const cleanLabel = label ? `_${label.replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
  const fileName = `manual_backup_${timestamp}${cleanLabel}.json`;
  const destPath = path.join(BACKUP_DIR, fileName);

  const payload = JSON.stringify(store);
  fs.writeFileSync(destPath, payload, 'utf-8');
  pruneBackupSnapshots(15);
  return fileName;
}

export function pruneBackupSnapshots(maxKeep = 15): number {
  if (!fs.existsSync(BACKUP_DIR)) return 0;
  try {
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        const fullPath = path.join(BACKUP_DIR, f);
        try {
          return { name: f, path: fullPath, time: fs.statSync(fullPath).mtime.getTime() };
        } catch {
          return null;
        }
      })
      .filter((item): item is { name: string; path: string; time: number } => item !== null)
      .sort((a, b) => b.time - a.time);

    let removed = 0;
    if (files.length > maxKeep) {
      const toDelete = files.slice(maxKeep);
      for (const file of toDelete) {
        try {
          fs.unlinkSync(file.path);
          removed++;
        } catch {}
      }
    }

    // Also clean up older corrupt dumps in DATA_DIR if any
    if (fs.existsSync(DATA_DIR)) {
      const corruptFiles = fs.readdirSync(DATA_DIR)
        .filter(f => f.startsWith('lab_store_corrupt_') && f.endsWith('.json'))
        .map(f => path.join(DATA_DIR, f));
      if (corruptFiles.length > 3) {
        for (const cf of corruptFiles.slice(3)) {
          try { fs.unlinkSync(cf); } catch {}
        }
      }
    }

    return removed;
  } catch {
    return 0;
  }
}

export function listBackupSnapshots() {
  if (!fs.existsSync(BACKUP_DIR)) {
    return [];
  }
  return fs.readdirSync(BACKUP_DIR)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      const fullPath = path.join(BACKUP_DIR, f);
      const stat = fs.statSync(fullPath);
      return {
        fileName: f,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function restoreBackupFromFile(jsonContent: string): Promise<{ success: boolean; message: string }> {
  try {
    const parsed = JSON.parse(jsonContent);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.patients) ||
      !Array.isArray(parsed.samples) ||
      !parsed.settings ||
      typeof parsed.settings !== 'object'
    ) {
      return { success: false, message: 'ملف النسخة الاحتياطية غير صالح أو بنيته غير مطابقة للنظام' };
    }

    // Schema integrity check on records
    const invalidSample = parsed.samples.some((s: any) => !s || typeof s !== 'object' || (!s.id && !s.sampleNumber));
    const invalidPatient = parsed.patients.some((p: any) => !p || typeof p !== 'object' || (!p.id && !p.name));
    if (invalidSample || invalidPatient) {
      return { success: false, message: 'بيانات المرضى أو العينات في ملف النسخة الاحتياطية تالفة أو ناقصة' };
    }

    const currentStore = getStore();
    // Guard against malicious blank payload wiping out populated laboratory database
    if (currentStore.samples.length > 5 && parsed.samples.length === 0 && parsed.patients.length === 0) {
      return { success: false, message: 'تم رفض الاسترجاع: محاولة تفريغ قاعدة بيانات المختبر بملف فارغ غير مصرح بها' };
    }

    // Safety snapshot of current state before overwrite
    createBackupSnapshot('pre_restore_safety');

    // Restore SQLite first: it runs in a single transaction, removes stale
    // rows and reports failure. The live store is only replaced after the
    // database commit succeeds.
    const sqliteResult = await syncFullStoreToSqlite(parsed);
    if (!sqliteResult.success) {
      return {
        success: false,
        message: 'فشل استرجاع النسخة: تعذر ترحيل البيانات إلى قاعدة SQLite (' + (sqliteResult.error || 'خطأ غير معروف') + ')',
      };
    }

    let snapshotWarning = false;
    try {
      global.__labStore = parsed;
      // The journal belongs to the previous store. Clear it before writing the
      // new snapshot so a crash cannot replay stale entities over restored data.
      const snapshotWritten = persistFullSnapshotSync(true);
      if (!snapshotWritten) {
        // SQLite already committed the restore, so the database is authoritative
        // and safe. Keep the restored memory instead of reverting to old data.
        snapshotWarning = true;
        console.warn('[ServerStore] Restore committed to SQLite but the JSON snapshot could not be written.');
      }
    } catch (saveErr) {
      // The transaction committed; do not roll the in-memory state back to data
      // that no longer matches the database. Surface the snapshot problem only.
      console.warn('[ServerStore] Restore snapshot write failed after SQLite commit:', saveErr);
      snapshotWarning = true;
    }

    return {
      success: true,
      message: snapshotWarning
        ? `تم استعادة النسخة الاحتياطية في قاعدة البيانات بنجاح، لكن تعذر تحديث ملف البيانات المحلي. ستُعتمد قاعدة SQLite عند إعادة التشغيل. (${parsed.patients.length} مريض و${parsed.samples.length} عينة)`
        : `تم استعادة النسخة الاحتياطية بنجاح! تم استرجاع (${parsed.patients.length}) مريض و(${parsed.samples.length}) عينة فحص.`,
    };
  } catch (err: any) {
    return { success: false, message: 'فشل استرجاع النسخة الاحتياطية: ' + (err?.message || 'خطأ غير معروف') };
  }
}

// -------------------------------------------------------------
// License Store Helpers
// -------------------------------------------------------------

export function getLicenseStore(): LicenseStore | null {
  const store = getStore();
  return store.license || null;
}

export function updateLicenseStore(lic: Partial<LicenseStore>): LicenseStore {
  const store = getStore();
  const current = store.license || {
    isActivated: false,
    hardwareId: '',
  };
  const updated: LicenseStore = {
    ...current,
    ...lic,
  };
  store.license = updated;
  saveStoreToFile();
  return updated;
}


// -------------------------------------------------------------
// Patients CRUD Helpers
// -------------------------------------------------------------

export function findPatient(idOrPhone: string): PatientRecord | undefined {
  const store = getStore();
  return store.patients.find(p => p.id === idOrPhone || p.phone === idOrPhone);
}

export function addPatient(data: Partial<PatientRecord> & { name: string; gender?: 'MALE' | 'FEMALE' }): PatientRecord {
  const store = getStore();
  const newPatient: PatientRecord = {
    id: data.id || `pat-${Date.now()}`,
    name: data.name.trim(),
    phone: data.phone?.trim() || '',
    age: data.age !== undefined && data.age !== null ? Number(data.age) : null,
    ageMonths: data.ageMonths !== undefined && data.ageMonths !== null ? Number(data.ageMonths) : null,
    ageDays: data.ageDays !== undefined && data.ageDays !== null ? Number(data.ageDays) : null,
    gender: data.gender || 'MALE',
    birthDate: data.birthDate ? String(data.birthDate) : null,
    birthDateEstimated: data.birthDateEstimated != null ? Boolean(data.birthDateEstimated) : null,
    referringDoctorId: data.referringDoctorId ? String(data.referringDoctorId) : null,
    address: data.address || '',
    notes: data.notes || '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  store.patients.unshift(newPatient);
  saveStoreToFile();
  syncPatientToSqlite(newPatient).catch((e) => console.warn('[SqliteSync] addPatient error:', e?.message));
  recordAuditLogToSqlite({
    action: 'CREATE_PATIENT',
    entity: 'PATIENT',
    entityId: newPatient.id,
    details: `Created patient record: ${newPatient.name}`,
    ...getAuditActor(),
  }).catch(() => {});
  broadcastEvent('PATIENT', 'CREATE', newPatient.id, { name: newPatient.name });
  return newPatient;
}

export function updatePatient(id: string, data: Partial<PatientRecord> & { sampleId?: string; referringDoctorName?: string | null; companyName?: string | null }): PatientRecord | null {
  const store = getStore();
  const index = store.patients.findIndex(p => p.id === id);
  if (index === -1) return null;
  const updated: PatientRecord = {
    ...store.patients[index],
    ...data,
    updatedAt: new Date().toISOString(),
  };
  store.patients[index] = updated;

  // Also sync in-memory patient in existing samples
  const patientSyncStamp = new Date().toISOString();
  store.samples.forEach(s => {
    if (s.patientId === id || (data.sampleId && s.id === data.sampleId)) {
      s.patient = { ...s.patient, ...updated };
      s.updatedAt = patientSyncStamp;
      if (data.companyName !== undefined) {
        s.companyName = data.companyName;
      }
      if (data.referringDoctorName !== undefined) {
        s.referringDoctorName = data.referringDoctorName;
        if (!s.doctor && data.referringDoctorName) {
          s.doctor = { id: 'custom-doc', name: data.referringDoctorName };
        } else if (s.doctor && data.referringDoctorName) {
          s.doctor.name = data.referringDoctorName;
        }
      }
    }
  });

  saveStoreToFile();
  syncPatientToSqlite(updated).catch((e) => console.warn('[SqliteSync] updatePatient error:', e?.message));
  recordAuditLogToSqlite({
    action: 'UPDATE_PATIENT',
    entity: 'PATIENT',
    entityId: updated.id,
    details: `Updated patient record: ${updated.name}`,
    ...getAuditActor(),
  }).catch(() => {});
  broadcastEvent('PATIENT', 'UPDATE', updated.id, { name: updated.name });
  return updated;
}

export function deletePatient(id: string): boolean {
  const store = getStore();
  const index = store.patients.findIndex(p => p.id === id);
  if (index === -1) return false;
  const removedName = store.patients[index]?.name;
  store.patients.splice(index, 1);
  saveStoreToFile();
  deletePatientFromSqlite(id).catch((e) => console.warn('[SqliteSync] deletePatient error:', e?.message));
  recordAuditLogToSqlite({
    action: 'DELETE_PATIENT',
    entity: 'PATIENT',
    entityId: id,
    details: `Deleted patient: ${removedName || id}`,
    ...getAuditActor(),
  }).catch(() => {});
  broadcastEvent('PATIENT', 'DELETE', id);
  return true;
}

export function createTestInStore(data: any): any {
  const store = getStore();
  const id = data.id || `test_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const newTest = {
    id,
    code: data.code || null,
    name: data.name,
    arabicName: data.arabicName || null,
    category: data.category || 'عام',
    price: Number(data.price) || 0,
    costEstimate: data.costEstimate !== undefined && data.costEstimate !== null ? Number(data.costEstimate) : 0,
    refRangeLow: data.refRangeLow !== undefined && data.refRangeLow !== null && data.refRangeLow !== '' ? Number(data.refRangeLow) : null,
    refRangeHigh: data.refRangeHigh !== undefined && data.refRangeHigh !== null && data.refRangeHigh !== '' ? Number(data.refRangeHigh) : null,
    normalMaleLow: data.normalMaleLow !== undefined && data.normalMaleLow !== null && data.normalMaleLow !== '' ? Number(data.normalMaleLow) : null,
    normalMaleHigh: data.normalMaleHigh !== undefined && data.normalMaleHigh !== null && data.normalMaleHigh !== '' ? Number(data.normalMaleHigh) : null,
    normalFemaleLow: data.normalFemaleLow !== undefined && data.normalFemaleLow !== null && data.normalFemaleLow !== '' ? Number(data.normalFemaleLow) : null,
    normalFemaleHigh: data.normalFemaleHigh !== undefined && data.normalFemaleHigh !== null && data.normalFemaleHigh !== '' ? Number(data.normalFemaleHigh) : null,
    criticalLow: data.criticalLow !== undefined && data.criticalLow !== null && data.criticalLow !== '' ? Number(data.criticalLow) : null,
    criticalHigh: data.criticalHigh !== undefined && data.criticalHigh !== null && data.criticalHigh !== '' ? Number(data.criticalHigh) : null,
    refRangeText: data.refRangeText ? String(data.refRangeText).trim() : null,
    unit: data.unit ? String(data.unit).trim() : null,
    sampleType: data.sampleType || 'مصل الدم (Serum)',
    active: data.active !== undefined ? Boolean(data.active) : true,
    referenceSource: data.referenceSource || null,
    isCalculated: data.isCalculated !== undefined ? Boolean(data.isCalculated) : false,
    referenceRanges: data.referenceRanges || [],
    specialtyId: data.specialtyId || null,
    groupId: data.groupId || null,
    sortOrder: data.sortOrder !== undefined && data.sortOrder !== null ? Number(data.sortOrder) : null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (!newTest.refRangeText && (newTest.refRangeLow !== null || newTest.refRangeHigh !== null)) {
    if (newTest.refRangeLow !== null && newTest.refRangeHigh !== null) {
      newTest.refRangeText = `${newTest.refRangeLow} - ${newTest.refRangeHigh}`;
    } else if (newTest.refRangeLow !== null) {
      newTest.refRangeText = `>= ${newTest.refRangeLow}`;
    } else if (newTest.refRangeHigh !== null) {
      newTest.refRangeText = `<= ${newTest.refRangeHigh}`;
    }
  }

  store.tests.push(newTest);
  saveStoreToFile();
  syncTestToSqlite(newTest).catch((e) => console.warn('[SqliteSync] createTest error:', e?.message));
  return newTest;
}

export function updateTestInStore(id: string, data: any): any | null {
  const store = getStore();
  const index = store.tests.findIndex(t => t.id === id || (t.code && String(t.code).trim().toUpperCase() === String(id).trim().toUpperCase()));
  if (index === -1) return null;
  const existing = store.tests[index];
  const updated = {
    ...existing,
    ...(data.code !== undefined ? { code: data.code || null } : {}),
    ...(data.name !== undefined ? { name: data.name } : {}),
    ...(data.arabicName !== undefined ? { arabicName: data.arabicName || null } : {}),
    ...(data.category !== undefined ? { category: data.category, categoryUserEdited: existing.category !== data.category ? true : Boolean(existing.categoryUserEdited) } : {}),
    ...(data.price !== undefined ? { price: Number(data.price) } : {}),
    ...(data.costEstimate !== undefined ? { costEstimate: Number(data.costEstimate) } : {}),
    ...(data.refRangeLow !== undefined ? { refRangeLow: data.refRangeLow !== '' && data.refRangeLow !== null ? Number(data.refRangeLow) : null } : {}),
    ...(data.refRangeHigh !== undefined ? { refRangeHigh: data.refRangeHigh !== '' && data.refRangeHigh !== null ? Number(data.refRangeHigh) : null } : {}),
    ...(data.normalMaleLow !== undefined ? { normalMaleLow: data.normalMaleLow !== '' && data.normalMaleLow !== null ? Number(data.normalMaleLow) : null } : {}),
    ...(data.normalMaleHigh !== undefined ? { normalMaleHigh: data.normalMaleHigh !== '' && data.normalMaleHigh !== null ? Number(data.normalMaleHigh) : null } : {}),
    ...(data.normalFemaleLow !== undefined ? { normalFemaleLow: data.normalFemaleLow !== '' && data.normalFemaleLow !== null ? Number(data.normalFemaleLow) : null } : {}),
    ...(data.normalFemaleHigh !== undefined ? { normalFemaleHigh: data.normalFemaleHigh !== '' && data.normalFemaleHigh !== null ? Number(data.normalFemaleHigh) : null } : {}),
    ...(data.criticalLow !== undefined ? { criticalLow: data.criticalLow !== '' && data.criticalLow !== null ? Number(data.criticalLow) : null } : {}),
    ...(data.criticalHigh !== undefined ? { criticalHigh: data.criticalHigh !== '' && data.criticalHigh !== null ? Number(data.criticalHigh) : null } : {}),
    ...(data.refRangeText !== undefined ? { refRangeText: data.refRangeText ? String(data.refRangeText).trim() : null } : {}),
    ...(data.unit !== undefined ? { unit: data.unit ? String(data.unit).trim() : null } : {}),
    ...(data.sampleType !== undefined ? { sampleType: data.sampleType } : {}),
    ...(data.active !== undefined ? { active: Boolean(data.active) } : {}),
    ...(data.referenceSource !== undefined ? { referenceSource: data.referenceSource || null } : {}),
    ...(data.isCalculated !== undefined ? { isCalculated: Boolean(data.isCalculated) } : {}),
    ...(data.referenceRanges !== undefined ? { referenceRanges: data.referenceRanges } : {}),
    ...(data.specialtyId !== undefined ? { specialtyId: data.specialtyId || null } : {}),
    ...(data.groupId !== undefined ? { groupId: data.groupId || null } : {}),
    ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder !== null && data.sortOrder !== undefined ? Number(data.sortOrder) : null } : {}),
    isUserEdited: data.isUserEdited !== undefined ? Boolean(data.isUserEdited) : true,
    updatedAt: new Date().toISOString(),
  };

  // Sync referenceRanges if user edited refRangeText without supplying custom ranges
  if (data.refRangeText !== undefined && data.referenceRanges === undefined) {
    const trimmed = String(data.refRangeText || '').trim();
    const prevText = String(existing.refRangeText || (existing as any).referenceRange || '').trim();
    const textChanged = trimmed !== prevText;
    const existingRanges = Array.isArray(existing.referenceRanges) ? existing.referenceRanges : [];
    if (!trimmed) {
      updated.referenceRanges = [];
    } else if (existingRanges.length <= 1 || textChanged) {
      if (trimmed.includes('|')) {
        const segments = trimmed.split('|').map(s => s.trim()).filter(Boolean);
        updated.referenceRanges = segments.map((seg, idx) => {
          const colonIdx = seg.indexOf(':');
          const labelPart = colonIdx !== -1 ? seg.slice(0, colonIdx).trim() : (existingRanges[idx]?.label || `فئة ${idx + 1}`);
          const valPart = colonIdx !== -1 ? seg.slice(colonIdx + 1).trim() : seg;
          const numMatch = valPart.match(/^\s*(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\s*$/);
          const lowerLabel = labelPart.toLowerCase();
          const inferredSex =
            lowerLabel.includes('male') && !lowerLabel.includes('female')
              ? 'M'
              : lowerLabel.includes('female') || lowerLabel.includes('أنثى') || lowerLabel.includes('انثى') || lowerLabel.includes('نساء')
              ? 'F'
              : lowerLabel.includes('ذكر') || lowerLabel.includes('رجال')
              ? 'M'
              : (existingRanges[idx]?.sex || 'any');
          return {
            id: existingRanges[idx]?.id || `inline-${id}-${idx}`,
            label: labelPart,
            sex: inferredSex,
            ageUnit: existingRanges[idx]?.ageUnit || 'years',
            ageMin: existingRanges[idx]?.ageMin ?? null,
            ageMax: existingRanges[idx]?.ageMax ?? null,
            low: numMatch ? Number(numMatch[1]) : null,
            high: numMatch ? Number(numMatch[2]) : null,
            text: valPart,
          };
        });
      } else {
        const numMatch = trimmed.match(/^\s*(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\s*$/);
        updated.referenceRanges = [{
          id: existingRanges[0]?.id || `inline-${id}`,
          label: existingRanges.length === 1 ? (existingRanges[0]?.label || 'للجميع') : 'للجميع',
          sex: existingRanges.length === 1 ? (existingRanges[0]?.sex || 'any') : 'any',
          ageUnit: existingRanges.length === 1 ? (existingRanges[0]?.ageUnit || 'years') : 'years',
          ageMin: existingRanges.length === 1 ? (existingRanges[0]?.ageMin ?? null) : null,
          ageMax: existingRanges.length === 1 ? (existingRanges[0]?.ageMax ?? null) : null,
          low: numMatch ? Number(numMatch[1]) : null,
          high: numMatch ? Number(numMatch[2]) : null,
          text: trimmed,
        }];
      }
    }
  }

  // Auto-sync refRangeText if empty but low/high are present
  if (!updated.refRangeText && (updated.refRangeLow !== null || updated.refRangeHigh !== null)) {
    if (updated.refRangeLow !== null && updated.refRangeHigh !== null) {
      updated.refRangeText = `${updated.refRangeLow} - ${updated.refRangeHigh}`;
    } else if (updated.refRangeLow !== null) {
      updated.refRangeText = `>= ${updated.refRangeLow}`;
    } else if (updated.refRangeHigh !== null) {
      updated.refRangeText = `<= ${updated.refRangeHigh}`;
    }
  }

  (updated as any).referenceRange = updated.refRangeText;
  (updated as any).normalRange = updated.refRangeText;

  store.tests[index] = updated;

  // Live update all in-memory sample test references to prevent stale reference ranges and metadata
  if (Array.isArray(store.samples)) {
    store.samples.forEach(s => {
      if (Array.isArray(s.tests)) {
        s.tests.forEach(st => {
          const codeMatch =
            updated.code &&
            String(st.test?.code || (st as any).code || '').toUpperCase() === String(updated.code).toUpperCase();
          if (st.testId === id || st.test?.id === id || st.testId === updated.id || st.test?.id === updated.id || codeMatch) {
            st.test = { ...st.test, ...updated };
            st.refRangeText = updated.refRangeText;
            st.referenceRange = updated.refRangeText;
            (st as any).normalRange = updated.refRangeText;
            st.refRangeLow = updated.refRangeLow;
            st.refRangeHigh = updated.refRangeHigh;
            if (updated.unit) st.unit = updated.unit;
          }
        });
      }
    });
  }

  saveStoreToFile();
  syncTestToSqlite(updated).catch((e) => console.warn('[SqliteSync] updateTest error:', e?.message));
  return updated;
}

export function deleteTestInStore(id: string): boolean {
  const store = getStore();
  const index = store.tests.findIndex(t => t.id === id);
  if (index === -1) return false;
  store.tests[index].active = false;
  saveStoreToFile();
  deleteTestFromSqlite(id).catch((e) => console.warn('[SqliteSync] deleteTest error:', e?.message));
  return true;
}

export function createPanelInStore(data: any): any {
  const store = getStore();
  const id = data.id || `panel_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const newPanel = {
    id,
    name: data.name,
    code: data.code || null,
    shortName: data.shortName || null,
    category: data.category || null,
    department: data.department || null,
    isActive: data.isActive !== undefined ? Boolean(data.isActive) : true,
    description: data.description || null,
    price: Number(data.price) || 0,
    testIds: Array.from(new Set(data.testIds || [])),
    items: Array.from(new Set(data.testIds || [])).map((tId: string) => ({
      panelId: id,
      testId: tId,
      test: store.tests.find(t => t.id === tId),
    })),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  store.panels.push(newPanel);
  saveStoreToFile();
  syncPanelToSqlite(newPanel).catch((e) => console.warn('[SqliteSync] createPanel error:', e?.message));
  return newPanel;
}

export function updatePanelInStore(id: string, data: any): any | null {
  const store = getStore();
  const index = store.panels.findIndex(p => p.id === id);
  if (index === -1) return null;
  const existing = store.panels[index];
  const testIds = data.testIds !== undefined ? data.testIds : existing.testIds;
  const updated = {
    ...existing,
    ...(data.name !== undefined ? { name: data.name } : {}),
    ...(data.code !== undefined ? { code: data.code } : {}),
    ...(data.shortName !== undefined ? { shortName: data.shortName } : {}),
    ...(data.category !== undefined ? { category: data.category, categoryUserEdited: existing.category !== data.category ? true : Boolean(existing.categoryUserEdited) } : {}),
    ...(data.department !== undefined ? { department: data.department } : {}),
    ...(data.isActive !== undefined ? { isActive: Boolean(data.isActive) } : {}),
    ...(data.description !== undefined ? { description: data.description } : {}),
    ...(data.price !== undefined ? { price: Number(data.price) } : {}),
    testIds,
    items: (testIds || []).map((tId: string) => ({
      panelId: id,
      testId: tId,
      test: store.tests.find(t => t.id === tId),
    })),
    updatedAt: new Date().toISOString(),
  };

  store.panels[index] = updated;
  saveStoreToFile();
  syncPanelToSqlite(updated).catch((e) => console.warn('[SqliteSync] updatePanel error:', e?.message));
  return updated;
}

export function deletePanelInStore(id: string): boolean {
  const store = getStore();
  const index = store.panels.findIndex(p => p.id === id);
  if (index === -1) return false;
  store.panels.splice(index, 1);
  saveStoreToFile();
  deletePanelFromSqlite(id).catch((e) => console.warn('[SqliteSync] deletePanel error:', e?.message));
  return true;
}

export function normalizeArabic(text: string): string {
  if (!text) return '';
  return text
    .replace(/[أإآء]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '') // remove Arabic diacritics / tashkeel
    .toLowerCase()
    .trim();
}

export function searchPatients(q: string) {
  const store = getStore();
  const query = (q || '').trim().toLowerCase();
  const normQ = normalizeArabic(query);

  // If query is empty or less than 2 chars, NEVER return all patients; return empty array
  if (!query || query.length < 2) {
    return [];
  }

  const queryDigits = query.replace(/[^0-9]/g, '');

  const matched = store.patients.filter(p => {
    const normName = normalizeArabic(p.name || '');
    const rawName = (p.name || '').toLowerCase();

    // Match name (either normalized Arabic or raw text)
    const nameMatch = normName.includes(normQ) || rawName.includes(query);

    // Match phone only if the query has at least 3 digits
    const phoneDigits = (p.phone || '').replace(/[^0-9]/g, '');
    const phoneMatch = queryDigits.length >= 3 && phoneDigits.includes(queryDigits);

    // ID match ONLY if user typed 'pat-' or explicit exact ID
    const idMatch = query.startsWith('pat-') && (p.id?.toLowerCase().includes(query) || false);

    return nameMatch || phoneMatch || idMatch;
  });

  // Sort strictly by relevance:
  // 1. Name starts with query
  // 2. Sub-words start with query
  // 3. Alphabetical
  matched.sort((a, b) => {
    const normA = normalizeArabic(a.name || '');
    const normB = normalizeArabic(b.name || '');
    const aStarts = normA.startsWith(normQ);
    const bStarts = normB.startsWith(normQ);
    if (aStarts && !bStarts) return -1;
    if (!aStarts && bStarts) return 1;

    const aWord = normA.split(/\s+/).some(w => w.startsWith(normQ));
    const bWord = normB.split(/\s+/).some(w => w.startsWith(normQ));
    if (aWord && !bWord) return -1;
    if (!aWord && bWord) return 1;

    return normA.localeCompare(normB);
  });

  // Limit suggestions to max 7 most relevant patients
  const topMatches = matched.slice(0, 7);

  return topMatches.map(p => {
    // Find all samples for this patient
    const patientSamples = store.samples
      .filter(s => s.patientId === p.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const totalBilled = patientSamples.reduce((sum, s) => sum + (s.priceTotal - (s.discount || 0)), 0);
    const totalPaid = patientSamples.reduce((sum, s) => sum + (s.paidAmount || 0), 0);
    const outstandingDebt = patientSamples.reduce((sum, s) => sum + (s.remainingAmount || 0), 0);

    const lastVisit = patientSamples[0] || null;
    const lastTestIds = lastVisit ? lastVisit.tests.map(t => t.testId) : [];
    const lastTestNames = lastVisit ? lastVisit.tests.map(t => t.test?.name || t.test?.code || t.testId) : [];

    // Extract abnormal flags across past tests
    const abnormalList: string[] = [];
    patientSamples.forEach(s => {
      s.tests.forEach(t => {
        if (t.isAbnormal) {
          const testName = t.test?.name || t.test?.code || 'Test';
          abnormalList.push(`${testName} (${t.resultValue || 'Abnormal'})`);
        }
      });
    });

    return {
      ...p,
      visitCount: patientSamples.length,
      priorVisits: patientSamples.slice(0, 5).map(s => ({
        id: s.id,
        sampleNumber: s.sampleNumber,
        status: s.status,
        createdAt: s.createdAt,
        priceTotal: s.priceTotal,
        discount: s.discount,
        paidAmount: s.paidAmount,
        remainingAmount: s.remainingAmount,
        isUrgent: s.isUrgent,
        testsCount: s.tests.length,
        testsSummary: s.tests.map(t => t.test?.code || t.test?.name).join(', '),
        tests: (s.tests || []).map((t: any) => ({
          testId: t.testId || t.test?.id,
          code: t.test?.code || t.code,
          name: t.test?.name || t.name,
          resultValue: t.resultValue,
          unit: t.test?.unit || t.unit,
          isAbnormal: t.isAbnormal,
        })),
      })),
      lastVisit: lastVisit ? {
        id: lastVisit.id,
        sampleNumber: lastVisit.sampleNumber,
        createdAt: lastVisit.createdAt,
        status: lastVisit.status,
      } : null,
      lastTestIds,
      lastTestNames,
      abnormalFlags: Array.from(new Set(abnormalList)),
      outstandingDebt: Math.max(0, outstandingDebt),
      totalBilled,
      totalPaid,
    };
  });
}

// -------------------------------------------------------------
// Doctors CRUD Helpers
// -------------------------------------------------------------

export function getDoctors(): DoctorRecord[] {
  return getStore().doctors;
}

export function findDoctor(id: string): DoctorRecord | undefined {
  return getStore().doctors.find(d => d.id === id);
}

export function addDoctor(data: Partial<DoctorRecord> & { name: string }): DoctorRecord {
  const store = getStore();
  const newDoctor: DoctorRecord = {
    id: data.id || `doc-${Date.now()}`,
    name: data.name.trim(),
    phone: data.phone?.trim() || '',
    specialty: data.specialty?.trim() || 'General Medicine',
    commissionPercent: typeof data.commissionPercent === 'number' ? data.commissionPercent : 10,
    clinicAddress: data.clinicAddress?.trim() || '',
    notes: data.notes?.trim() || '',
    isActive: data.isActive !== false,
    createdAt: new Date().toISOString(),
  };
  store.doctors.push(newDoctor);
  saveStoreToFile();
  syncDoctorToSqlite(newDoctor).catch((e) => console.warn('[SqliteSync] addDoctor error:', e?.message));
  return newDoctor;
}

export function updateDoctor(id: string, data: Partial<DoctorRecord>): DoctorRecord | null {
  const store = getStore();
  const index = store.doctors.findIndex(d => d.id === id);
  if (index === -1) return null;
  const updated: DoctorRecord = {
    ...store.doctors[index],
    ...data,
    isActive: data.isActive !== undefined ? data.isActive : (store.doctors[index].isActive !== false),
  };
  store.doctors[index] = updated;

  // Also update in-memory samples referencing this doctor
  const doctorSyncStamp = new Date().toISOString();
  store.samples.forEach(s => {
    if (s.doctorId === id) {
      s.doctor = updated;
      s.updatedAt = doctorSyncStamp;
    }
  });

  saveStoreToFile();
  syncDoctorToSqlite(updated).catch((e) => console.warn('[SqliteSync] updateDoctor error:', e?.message));
  return updated;
}

export function isDoctorInUse(id: string): boolean {
  const store = getStore();
  return store.samples.some(s => s.doctorId === id) || store.patients.some(p => (p as any).referringDoctorId === id);
}

export function deleteDoctor(id: string): { success: boolean; inUse?: boolean } {
  const store = getStore();
  if (isDoctorInUse(id)) {
    return { success: false, inUse: true };
  }
  const index = store.doctors.findIndex(d => d.id === id);
  if (index === -1) return { success: false };
  store.doctors.splice(index, 1);
  saveStoreToFile();
  deleteDoctorFromSqlite(id).catch((e) => console.warn('[SqliteSync] deleteDoctor error:', e?.message));
  return { success: true };
}

// -------------------------------------------------------------
// Samples CRUD Helpers
// -------------------------------------------------------------

export function getSamples(): SampleRecord[] {
  return enrichSamplesWithDeltaCheck(getStore().samples);
}

export function findSample(idOrNumber: string): SampleRecord | undefined {
  const store = getStore();
  const found = store.samples.find(s => s.id === idOrNumber || String(s.sampleNumber) === idOrNumber);
  if (!found) return undefined;
  enrichSamplesWithDeltaCheck(store.samples, found.id);
  return found;
}

export function enrichSamplesWithDeltaCheck(samples: SampleRecord[], targetSampleId?: string, history?: SampleRecord[]): SampleRecord[] {
  if (!Array.isArray(samples) || samples.length === 0) return samples;

  // Delta check needs the full patient history. When the caller only has one
  // page of results it can pass the complete collection as `history`.
  const historySamples = Array.isArray(history) && history.length > 0 ? history : samples;

  const getPatientKey = (s: SampleRecord): string => {
    const pId = s.patientId || s.patient?.id;
    if (pId) return `id:${pId}`;
    const pName = s.patient?.name ? normalizeArabic(s.patient.name) : '';
    return pName ? `name:${pName}` : '';
  };

  // Pre-cache parsed timestamps once to avoid repeated Date allocations in inner loops
  const sampleTimeMap = new Map<string, number>();
  for (const s of historySamples) {
    sampleTimeMap.set(s.id, s.createdAt ? new Date(s.createdAt).getTime() : 0);
  }

  // Build high-speed patient history map to reduce O(N^2) quadratic scan to O(N)
  const patientMap = new Map<string, SampleRecord[]>();
  let targetKeyFilter: string | null = null;
  if (targetSampleId) {
    const targetSample = samples.find(s => s.id === targetSampleId);
    if (!targetSample) return samples;
    targetKeyFilter = getPatientKey(targetSample);
    if (!targetKeyFilter) return samples;
  }

  for (const s of historySamples) {
    const key = getPatientKey(s);
    if (!key) continue;
    if (targetKeyFilter && key !== targetKeyFilter) continue;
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
    if (!key) continue;

    const patientHistory = patientMap.get(key);
    if (!patientHistory || patientHistory.length <= 1) continue;

    const sampleCreatedMs = sampleTimeMap.get(sample.id) || Date.now();
    for (const currTest of sample.tests) {
      const explicitIncludePrev = (currTest as any).includePrevious;
      if (currTest.previousValue !== undefined && currTest.previousValue !== null && String(currTest.previousValue).trim() !== '') {
        if (explicitIncludePrev !== undefined) {
          (currTest as any).includePrevious = Boolean(explicitIncludePrev);
        }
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

        const matchTest = (other.tests || []).find(
          ot => {
            const otCode = (ot.test?.code || ot.code || '').toUpperCase().trim();
            const otName = (ot.test?.name || ot.name || '').toLowerCase().trim();
            const idMatch = (currTest.testId && (ot.testId === currTest.testId || ot.test?.id === currTest.testId)) || (currTest.test?.id && (ot.testId === currTest.test.id || ot.test?.id === currTest.test.id));
            const codeMatch = stCode && otCode && stCode === otCode;
            const nameMatch = stName && otName && stName === otName;
            return (idMatch || codeMatch || nameMatch) && ot.resultValue !== null && ot.resultValue !== undefined && String(ot.resultValue).trim() !== '';
          }
        );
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
      if (explicitIncludePrev !== undefined) {
        (currTest as any).includePrevious = Boolean(explicitIncludePrev);
      }
    }
  }
  return samples;
}

export function addSample(data: any): SampleRecord {
  const store = getStore();

  const candidateName = (data.patient?.name || data.patientName || data.name || '').trim();
  const normCandidateName = normalizeArabic(candidateName);
  const rawTestItems: any[] = Array.isArray(data.tests) ? data.tests : [];
  const rawTestMetaByKey = new Map<string, any>();
  for (const item of rawTestItems) {
    if (item && typeof item === 'object') {
      const k = item.id || item.testId;
      if (k) rawTestMetaByKey.set(String(k), item);
    }
  }

  const rawTestIds: string[] = (data.testIds && Array.isArray(data.testIds))
    ? data.testIds
    : (data.tests && Array.isArray(data.tests)
      ? data.tests.map((t: any) => typeof t === 'string' ? t : (t?.id || t?.testId || t?.code))
      : []);
  const testIds: string[] = Array.from(new Set(rawTestIds.filter(Boolean)));
  const sortedTestIds = [...testIds].sort().join(',');

  // Duplicate Prevention Check (Protection Window: 3 minutes = 180,000 ms)
  if (!data.forceDuplicate) {
    const now = Date.now();
    const duplicate = store.samples.find(s => {
      const createdTime = new Date(s.createdAt).getTime();
      const diffMs = now - createdTime;
      if (isNaN(diffMs) || diffMs > 180000) return false;

      // Same patient check: either patientId matches or normalized name matches
      const samePatientId = data.patientId && s.patientId === data.patientId;
      const samePatientName = normCandidateName && normalizeArabic(s.patient?.name || '') === normCandidateName;
      if (!samePatientId && !samePatientName) return false;

      // Same tests check
      const sTestIds = (s.tests || []).map(t => t.testId).sort().join(',');
      return sTestIds === sortedTestIds;
    });

    if (duplicate) {
      const err: any = new Error(
        `تم تسجيل هذا المريض للتو (عينة رقم #${duplicate.sampleNumber}) بنفس الفحوصات قبل أقل من 3 دقائق. تم تفعيل نظام الحماية لمنع التكرار العرضي.`
      );
      err.code = 'DUPLICATE_ENTRY';
      err.duplicateSampleNumber = duplicate.sampleNumber;
      throw err;
    }
  }

  let patient = store.patients.find(p => p.id === (data.patient?.id || data.patientId));
  if (!patient && candidateName) {
    patient = store.patients.find(p => {
      const matchName = normalizeArabic(p.name) === normCandidateName;
      const cleanPhone1 = (p.phone || '').replace(/[^0-9]/g, '');
      const cleanPhone2 = (data.patient?.phone || data.patientPhone || data.phone || '').replace(/[^0-9]/g, '');
      if (cleanPhone1 && cleanPhone2) {
        return matchName && cleanPhone1 === cleanPhone2;
      }
      return matchName;
    });
  }

  const rawYears = data.patient?.age ?? data.patientAge ?? data.age;
  const rawMonths = data.patient?.ageMonths ?? data.patientAgeMonths ?? data.ageMonths;
  const rawDays = data.patient?.ageDays ?? data.patientAgeDays ?? data.ageDays;
  let resolvedBirthDate = data.patient?.birthDate || data.patientBirthDate || data.birthDate || null;
  let resolvedBirthDateEstimated = data.patient?.birthDateEstimated ?? data.patientBirthDateEstimated ?? data.birthDateEstimated ?? false;

  if (!resolvedBirthDate && (rawYears != null || rawMonths != null || rawDays != null)) {
    try {
      const norm = normalizeAgeToBirthDate({
        years: rawYears !== undefined && rawYears !== null && rawYears !== '' ? Number(rawYears) : 0,
        months: rawMonths !== undefined && rawMonths !== null && rawMonths !== '' ? Number(rawMonths) : 0,
        days: rawDays !== undefined && rawDays !== null && rawDays !== '' ? Number(rawDays) : 0,
      });
      if (norm && norm.birthDate) {
        resolvedBirthDate = norm.birthDate;
        resolvedBirthDateEstimated = norm.birthDateEstimated ?? true;
      }
    } catch (e) {
      console.warn('[ServerStore] Failed to normalize age to birthDate:', e);
    }
  }

  if (!patient) {
    patient = addPatient({
      name: candidateName || 'مريض جديد',
      phone: data.patient?.phone || data.patientPhone || data.phone || '',
      age: rawYears !== undefined && rawYears !== null && rawYears !== '' ? Number(rawYears) : null,
      ageMonths: rawMonths !== undefined && rawMonths !== null && rawMonths !== '' ? Number(rawMonths) : null,
      ageDays: rawDays !== undefined && rawDays !== null && rawDays !== '' ? Number(rawDays) : null,
      gender: data.patient?.gender || data.patientGender || data.gender || 'MALE',
      birthDate: resolvedBirthDate ? String(resolvedBirthDate) : null,
      birthDateEstimated: resolvedBirthDateEstimated,
      referringDoctorId: data.patient?.referringDoctorId || data.doctorId || null,
    });
  } else {
    const updates: Partial<PatientRecord> = {};
    if (resolvedBirthDate && (!patient.birthDate || resolvedBirthDate !== patient.birthDate)) {
      updates.birthDate = String(resolvedBirthDate);
      updates.birthDateEstimated = resolvedBirthDateEstimated;
    }
    if (rawYears !== undefined && rawYears !== null && rawYears !== '') {
      updates.age = Number(rawYears);
    }
    if (rawMonths !== undefined && rawMonths !== null && rawMonths !== '') {
      updates.ageMonths = Number(rawMonths);
    }
    if (rawDays !== undefined && rawDays !== null && rawDays !== '') {
      updates.ageDays = Number(rawDays);
    }
    if (data.doctorId && !patient.referringDoctorId) {
      updates.referringDoctorId = data.doctorId;
    }
    if (Object.keys(updates).length > 0) {
      patient = updatePatient(patient.id, updates as any) || patient;
    }
  }

  const sampleNum = computeNextSampleNumber(store.samples);

  const sampleTests: SampleTestRecord[] = testIds.map((tId, idx) => {
    const inlineMeta = rawTestMetaByKey.get(String(tId));
    const inlineCode = inlineMeta?.code ? String(inlineMeta.code).trim().toUpperCase() : '';
    const inlineName = inlineMeta?.name ? String(inlineMeta.name).trim().toLowerCase() : '';
    const matchedCatalog =
      store.tests.find(
        (t) =>
          t.id === tId ||
          t.code === tId ||
          (inlineCode && String(t.code || '').trim().toUpperCase() === inlineCode) ||
          (inlineName && String(t.name || '').trim().toLowerCase() === inlineName)
      ) ||
      (inlineMeta && (inlineMeta.code || inlineMeta.name)
        ? {
            id: String(tId),
            code: inlineMeta.code || String(tId).toUpperCase(),
            name: inlineMeta.name || String(tId),
            category: inlineMeta.category || 'الكيمياء السريرية',
            price: Number(inlineMeta.price || 0),
            costEstimate: Number(inlineMeta.costEstimate || 0),
            refRangeLow: inlineMeta.refRangeLow ?? null,
            refRangeHigh: inlineMeta.refRangeHigh ?? null,
            refRangeText: inlineMeta.refRangeText ?? null,
            unit: inlineMeta.unit ?? null,
            sampleType: inlineMeta.sampleType ?? null,
          }
        : store.tests[0]);
    const catalogTest = matchedCatalog as any;
    return {
      id: `st-${Date.now()}-${idx}`,
      sampleId: `s-${sampleNum}`,
      testId: catalogTest.id,
      test: catalogTest,
      resultValue: null,
      isAbnormal: false,
      status: 'PENDING',
      priceAtTime: catalogTest.price || 0,
      costAtTime: catalogTest.costEstimate || 0,
      refRangeLow: catalogTest.refRangeLow ?? null,
      refRangeHigh: catalogTest.refRangeHigh ?? null,
      refRangeText: catalogTest.refRangeText || (catalogTest.refRangeLow != null && catalogTest.refRangeHigh != null ? `${catalogTest.refRangeLow} - ${catalogTest.refRangeHigh}` : null),
      unit: catalogTest.unit || null,
    };
  });

  const doctor = data.doctorId ? store.doctors.find(d => d.id === data.doctorId) || null : null;
  // FIN-01: Authoritative server-side price recalculation from catalog
  const catalogCalculatedTotal = sampleTests.reduce((sum, st) => sum + (st.priceAtTime || 0), 0);
  const priceTotal = catalogCalculatedTotal > 0 ? catalogCalculatedTotal : Math.round(Number(data.priceTotal || data.totalPrice || 0));
  const rawDiscount = Math.round(Number(data.discount || 0));
  const discount = Math.min(priceTotal, Math.max(0, rawDiscount));
  const discountPercent = priceTotal > 0 ? Math.round((discount / priceTotal) * 100) : 0;
  const netPayable = Math.max(0, priceTotal - discount);
  const rawPaid = Math.round(Number(data.paidAmount || 0));
  const paidAmount = Math.min(netPayable, Math.max(0, rawPaid));
  const remainingAmount = Math.max(0, netPayable - paidAmount);

  // Commission calculation
  const commissionPercent = doctor ? (doctor.commissionPercent || 0) : 0;
  const doctorCommission = doctor ? Math.round((netTotalCommissionBase(priceTotal, discount) * commissionPercent) / 100) : 0;

  const refDocName = data.referringDoctorName || doctor?.name || (patient as any).referringDoctorName || null;
  const resolvedDoctor = doctor || (refDocName ? { id: 'custom-doc', name: refDocName } : null);

  const newSample: SampleRecord = {
    id: `s-${sampleNum}`,
    sampleNumber: sampleNum,
    patientId: patient.id,
    patient,
    doctorId: data.doctorId || null,
    doctor: resolvedDoctor,
    referringDoctorName: refDocName,
    companyName: data.companyName || (patient as any).companyName || null,
    doctorCommission,
    status: 'RECEIVED',
    isUrgent: !!data.isUrgent,
    priceTotal,
    discount,
    discountPercent,
    paidAmount,
    remainingAmount,
    paymentMethod: data.paymentMethod || 'CASH',
    notes: data.notes || '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    tests: sampleTests,
  };

  store.samples.unshift(newSample);

  // Feature 3: Enrich new sample tests with Delta Check (previous patient results)
  enrichSamplesWithDeltaCheck(store.samples, newSample.id);

  // Feature 1: Auto-Reagent Deduction on sample creation
  const reagentAlerts = deductReagentsForSample(store, newSample);
  if (reagentAlerts.length > 0) {
    newSample.reagentAlerts = reagentAlerts;
  }
  saveStoreToFile();
  syncSampleToSqlite(newSample).catch((e) => console.warn('[SqliteSync] addSample error:', e?.message));
  recordAuditLogToSqlite({
    action: 'CREATE_SAMPLE',
    entity: 'SAMPLE',
    entityId: newSample.id,
    details: `Created sample #${newSample.sampleNumber} (${sampleTests.length} tests)`,
    ...getAuditActor(),
  }).catch(() => {});
  broadcastEvent('SAMPLE', 'CREATE', newSample.id, { sampleNumber: newSample.sampleNumber, status: newSample.status });
  return newSample;
}

function netTotalCommissionBase(priceTotal: number, discount: number): number {
  return Math.max(0, priceTotal - discount);
}

export function updateSample(id: string, data: Partial<SampleRecord>): SampleRecord | null {
  const store = getStore();
  const index = store.samples.findIndex(s => s.id === id || String(s.sampleNumber) === id);
  if (index === -1) return null;

  const current = store.samples[index];
  let docObj = data.doctor !== undefined ? data.doctor : current.doctor;
  if (data.referringDoctorName !== undefined) {
    if (data.referringDoctorName) {
      docObj = { id: docObj?.id || 'custom-doc', name: data.referringDoctorName };
    } else {
      docObj = null;
    }
  }

  const updated: SampleRecord = {
    ...current,
    ...data,
    doctor: docObj,
    updatedAt: new Date().toISOString(),
  };
  store.samples[index] = updated;
  saveStoreToFile();
  syncSampleToSqlite(updated).catch((e) => console.warn('[SqliteSync] updateSample error:', e?.message));
  recordAuditLogToSqlite({
    action: 'UPDATE_SAMPLE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details: `Updated sample #${updated.sampleNumber} (status: ${updated.status})`,
    ...getAuditActor(),
  }).catch(() => {});
  broadcastEvent('SAMPLE', 'UPDATE', updated.id, { sampleNumber: updated.sampleNumber, status: updated.status });
  return updated;
}

export function deleteSample(id: string): boolean {
  const store = getStore();
  const index = store.samples.findIndex(s => s.id === id || String(s.sampleNumber) === id);
  if (index === -1) return false;
  const sampleNum = store.samples[index]?.sampleNumber;
  store.samples.splice(index, 1);
  saveStoreToFile();
  deleteSampleFromSqlite(id).catch((e) => console.warn('[SqliteSync] deleteSample error:', e?.message));
  recordAuditLogToSqlite({
    action: 'DELETE_SAMPLE',
    entity: 'SAMPLE',
    entityId: id,
    details: `Deleted sample #${sampleNum ?? id}`,
    ...getAuditActor(),
  }).catch(() => {});
  broadcastEvent('SAMPLE', 'DELETE', id);
  return true;
}

// -------------------------------------------------------------
// Settings Helper & Margin Safety Clamping
// -------------------------------------------------------------

export function clampMargin(val: any, min = 0, max = 100, defaultVal = 10): number {
  if (val === null || val === undefined) return defaultVal;
  const num = typeof val === 'number' ? val : parseFloat(String(val));
  if (isNaN(num) || !isFinite(num)) return defaultVal;
  return Math.min(max, Math.max(min, num));
}

export function getSettings(): LabSettings {
  return getStore().settings;
}

export function updateSettings(data: Partial<LabSettings>): LabSettings {
  const store = getStore();
  const sanitized = { ...data };
  if (sanitized.topMarginMm !== undefined) {
    sanitized.topMarginMm = clampMargin(sanitized.topMarginMm, 0, 100, 15);
  }
  if (sanitized.bottomMarginMm !== undefined) {
    sanitized.bottomMarginMm = clampMargin(sanitized.bottomMarginMm, 0, 100, 15);
  }
  if (sanitized.leftMarginMm !== undefined) {
    sanitized.leftMarginMm = clampMargin(sanitized.leftMarginMm, 0, 50, 12);
  }
  if (sanitized.rightMarginMm !== undefined) {
    sanitized.rightMarginMm = clampMargin(sanitized.rightMarginMm, 0, 50, 12);
  }
  if (sanitized.supervisors !== undefined) {
    const cleaned = normalizeSupervisorsList(sanitized.supervisors);
    sanitized.supervisors = cleaned;
    if (cleaned.length > 0) {
      if (sanitized.doctorName === undefined) {
        sanitized.doctorName = cleaned[0].name;
      }
      if (sanitized.doctorTitle === undefined) {
        sanitized.doctorTitle = cleaned[0].title;
      }
    } else {
      if (sanitized.doctorName === undefined) sanitized.doctorName = '';
      if (sanitized.doctorTitle === undefined) sanitized.doctorTitle = '';
    }
  } else if (sanitized.doctorName !== undefined || sanitized.doctorTitle !== undefined) {
    const existing = resolveLabSupervisors(store.settings);
    const nextFirst: LabSupervisor = {
      name: String(sanitized.doctorName !== undefined ? sanitized.doctorName : (existing[0]?.name ?? '')).trim(),
      title: String(sanitized.doctorTitle !== undefined ? sanitized.doctorTitle : (existing[0]?.title ?? '')).trim(),
    };
    const rest = existing.slice(1);
    const combined = (nextFirst.name || nextFirst.title) ? [nextFirst, ...rest] : rest;
    sanitized.supervisors = combined;
    if (combined.length > 0 && !(nextFirst.name || nextFirst.title)) {
      sanitized.doctorName = combined[0].name;
      sanitized.doctorTitle = combined[0].title;
    }
  }
  if (sanitized.labLicense === 'MOH-IQ-2026-8842' || sanitized.labLicense === 'MOH-2026') {
    sanitized.labLicense = '';
  }
  if (sanitized.doctorLicense === 'MOH-IQ-2026-8842' || sanitized.doctorLicense === 'MOH-2026') {
    sanitized.doctorLicense = '';
  }
  if (sanitized.watermarkEnabled !== undefined && sanitized.enableWatermark === undefined) {
    sanitized.enableWatermark = Boolean(sanitized.watermarkEnabled);
  }
  const hasLabName = Boolean((sanitized.labName || store.settings.labName)?.trim());
  const finalConfigured = sanitized.isConfigured ?? (store.settings.isConfigured || hasLabName);

  store.settings = {
    ...store.settings,
    ...sanitized,
    isConfigured: finalConfigured,
  };
  saveStoreToFile(true);
  syncSettingsToSqlite(store.settings).catch((e) => console.warn('[SqliteSync] updateSettings error:', e?.message));
  return store.settings;
}

/**
 * تحويل وتعديل أسعار جميع الفحوصات والباقات في الكتالوج بما يتناسب مع العملة الجديدة
 */
export function convertAllTestPrices(targetCurrency: string, customMultiplier?: number) {
  const store = getStore();
  const fromCurrency = store.settings.currency || 'د.ع';
  const targetCurrDef = findCurrency(targetCurrency);
  const targetSymbol = targetCurrDef?.symbol || targetCurrency.trim();

  const multiplier = customMultiplier !== undefined && customMultiplier > 0
    ? customMultiplier
    : calculateConversionMultiplier(fromCurrency, targetCurrency);

  let updatedTestsCount = 0;
  if (Array.isArray(store.tests)) {
    store.tests = store.tests.map((test) => {
      const oldPrice = Number(test.price) || 0;
      const newPrice = roundPriceForCurrency(oldPrice * multiplier, targetCurrency);
      let newCost = test.costEstimate;
      if (test.costEstimate !== undefined && test.costEstimate !== null) {
        newCost = roundPriceForCurrency(Number(test.costEstimate) * multiplier, targetCurrency);
      }
      updatedTestsCount++;
      return {
        ...test,
        price: newPrice,
        ...(newCost !== undefined ? { costEstimate: newCost } : {}),
      };
    });
  }

  let updatedPanelsCount = 0;
  if (Array.isArray(store.panels)) {
    store.panels = store.panels.map((panel) => {
      const oldPrice = Number(panel.price) || 0;
      const newPrice = roundPriceForCurrency(oldPrice * multiplier, targetCurrency);
      updatedPanelsCount++;
      return {
        ...panel,
        price: newPrice,
      };
    });
  }

  // Update currency in settings
  store.settings.currency = targetSymbol;
  saveStoreToFile();

  return {
    success: true,
    fromCurrency,
    toCurrency: targetSymbol,
    multiplier,
    updatedTestsCount,
    updatedPanelsCount,
    tests: store.tests,
    panels: store.panels,
  };
}

/**
 * استعادة أسعار وتكاليف كافة الفحوصات والباقات إلى التسعير العراقي الأصلي المعتمد (IQD - د.ع)
 */
export function resetAllTestPricesToDefault() {
  const store = getStore();
  store.tests = JSON.parse(JSON.stringify(INITIAL_TESTS_CATALOG));
  store.panels = JSON.parse(JSON.stringify(INITIAL_PANELS));
  store.settings.currency = 'د.ع';
  saveStoreToFile();

  return {
    success: true,
    currency: 'د.ع',
    testsCount: store.tests.length,
    panelsCount: store.panels.length,
    tests: store.tests,
    panels: store.panels,
  };
}

// -------------------------------------------------------------
// Expenses & Financials Helpers
// -------------------------------------------------------------

export function addExpense(data: { description: string; amount: number; category?: string; staffName?: string }): ExpenseRecord {
  const store = getStore();
  const now = new Date().toISOString();
  const newExp: ExpenseRecord = {
    id: 'exp-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
    description: data.description.trim(),
    amount: Number(data.amount),
    category: data.category || 'مصاريف تشغيلية',
    createdAt: now,
    date: now,
    staff: { name: data.staffName || 'مدير المختبر' },
  };
  store.expenses = [newExp, ...(store.expenses || [])];
  saveStoreToFile();
  syncExpenseToSqlite(newExp).catch((e) => console.warn('[SqliteSync] addExpense error:', e?.message));
  return newExp;
}

export function deleteExpense(id: string): boolean {
  const store = getStore();
  const initialLen = store.expenses.length;
  store.expenses = store.expenses.filter((e) => e.id !== id);
  if (store.expenses.length !== initialLen) {
    saveStoreToFile();
    deleteExpenseFromSqlite(id).catch((e) => console.warn('[SqliteSync] deleteExpense error:', e?.message));
    return true;
  }
  return false;
}

export function getFinancialSummary() {
  const store = getStore();
  const samples = store.samples || [];
  const expenses = store.expenses || [];

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();

  let totalGrossRevenue = 0;
  let totalPaid = 0;
  let totalDiscounts = 0;
  let totalRemainingDebts = 0;
  let todayRevenue = 0;
  let totalDoctorCommissions = 0;

  let directReagentCost = 0;
  samples.forEach((s) => {
    totalGrossRevenue += s.priceTotal || 0;
    totalPaid += s.paidAmount || 0;
    totalDiscounts += s.discount || 0;
    totalRemainingDebts += s.remainingAmount || 0;
    totalDoctorCommissions += s.doctorCommission || 0;

    (s.tests || []).forEach((st: any) => {
      directReagentCost += st.costAtTime || st.test?.costEstimate || ((st.priceAtTime || st.test?.price || 0) * 0.25);
    });

    const t = new Date(s.createdAt).getTime();
    if (t >= todayStart && t <= todayEnd) {
      todayRevenue += s.paidAmount || 0;
    }
  });

  const totalExpenses = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const netSalesRevenue = Math.max(0, totalGrossRevenue - totalDiscounts);
  const grossOperatingProfit = Math.max(0, netSalesRevenue - directReagentCost - totalDoctorCommissions);
  const clinicalNetProfit = grossOperatingProfit - totalExpenses;
  const netProfit = totalPaid - (totalExpenses + totalDoctorCommissions);

  // Debt Aging calculation
  const nowMs = Date.now();
  let agingCurrent = 0;
  let agingMedium = 0;
  let agingCritical = 0;
  // Pre-group debt transactions by debtorId in O(T) to prevent quadratic O(D x T) scans
  const txsByDebtorId = new Map<string, any[]>();
  for (const tx of store.debtTransactions || []) {
    if (tx.debtorId) {
      let list = txsByDebtorId.get(tx.debtorId);
      if (!list) {
        list = [];
        txsByDebtorId.set(tx.debtorId, list);
      }
      list.push(tx);
    }
  }

  (store.debtors || []).forEach((d) => {
    let dTotal = 0;
    let pTotal = 0;
    let earliestDebtDate: number | null = null;
    const debtorTxs = txsByDebtorId.get(d.id) || [];
    for (let i = 0; i < debtorTxs.length; i++) {
      const tx = debtorTxs[i];
      if (tx.type === 'DEBT') {
        dTotal += tx.amount;
        const txTime = new Date(tx.createdAt).getTime();
        if (!earliestDebtDate || txTime < earliestDebtDate) {
          earliestDebtDate = txTime;
        }
      } else {
        pTotal += tx.amount;
      }
    }
    const bal = Math.max(0, dTotal - pTotal);
    if (bal > 0) {
      const ageDays = earliestDebtDate ? Math.floor((nowMs - earliestDebtDate) / 86400000) : 0;
      if (ageDays <= 15) agingCurrent += bal;
      else if (ageDays <= 30) agingMedium += bal;
      else agingCritical += bal;
    }
  });

  return {
    totalRevenue: totalGrossRevenue,
    totalPaid,
    totalExpenses,
    totalDoctorCommissions,
    netProfit,
    todayRevenue,
    totalDiscounts,
    totalRemainingDebts,
    recentExpenses: expenses.slice(0, 8),
    expensesList: expenses,
    autoRevenues: {
      samplePaidTotal: totalPaid,
      debtPaymentsTotal: 0,
      totalRevenues: totalPaid,
      sampleRemainingDebts: totalRemainingDebts,
    },
    outgoings: {
      operationalExpenses: totalExpenses,
      doctorCommissions: totalDoctorCommissions,
      inventoryStockCost: 0,
      totalTestCosts: directReagentCost,
      totalOutgoings: totalExpenses + totalDoctorCommissions,
    },
    pnl: {
      grossRevenue: totalGrossRevenue,
      discounts: totalDiscounts,
      netSalesRevenue,
      directReagentCost,
      doctorCommissions: totalDoctorCommissions,
      grossOperatingProfit,
      operatingExpenses: totalExpenses,
      netProfit: clinicalNetProfit,
      operatingMarginPct: netSalesRevenue > 0 ? Math.round((clinicalNetProfit / netSalesRevenue) * 100) : 0,
    },
    debtAging: {
      current: agingCurrent,
      medium: agingMedium,
      critical: agingCritical,
      total: totalRemainingDebts,
    },
  };
}

export function getCurrentShift() {
  const store = getStore();
  const activeShift = (store.shifts || []).find((s) => s.status === 'OPEN');
  if (!activeShift) return { activeShift: null };

  const shiftOpenTime = new Date(activeShift.openedAt).getTime();
  let cashIn = 0;
  let cardIn = 0;
  let zainCashIn = 0;
  let cashOut = 0;

  (store.samples || []).forEach((s) => {
    const sTime = new Date(s.createdAt).getTime();
    if (sTime >= shiftOpenTime && s.paidAmount) {
      const method = (s.paymentMethod || 'نقداً').trim();
      if (method === 'نقداً' || method.toLowerCase() === 'cash') cashIn += s.paidAmount;
      else if (method.toLowerCase().includes('zain')) zainCashIn += s.paidAmount;
      else cardIn += s.paidAmount;
    }
  });

  (store.expenses || []).forEach((e) => {
    const eTime = new Date(e.createdAt || e.date || 0).getTime();
    if (eTime >= shiftOpenTime && e.amount) {
      cashOut += e.amount;
    }
  });

  const expectedCash = activeShift.startingCash + cashIn - cashOut;
  return {
    activeShift: {
      ...activeShift,
      expectedCash,
      cashIn,
      cardIn,
      zainCashIn,
      cashOut,
      netCashFlow: cashIn - cashOut,
    },
  };
}

export function getShiftHistory() {
  const store = getStore();
  return (store.shifts || []).slice().reverse();
}

export function openShift(startingCash: number, notes?: string) {
  const store = getStore();
  if (!store.shifts) store.shifts = [];
  const openExists = store.shifts.some((s) => s.status === 'OPEN');
  if (openExists) {
    throw new Error('توجد وردية مفتوحة بالفعل، يرجى إغلاقها أولاً');
  }
  const nextNum = store.shifts.length + 1;
  const newShift: CashShiftRecord = {
    id: `shift-${Date.now()}`,
    shiftNumber: nextNum,
    openedAt: new Date().toISOString(),
    startingCash: Number(startingCash) || 0,
    status: 'OPEN',
    notes: notes || null,
    createdAt: new Date().toISOString(),
  };
  store.shifts.push(newShift);
  saveStoreToFile();
  return newShift;
}

export function closeShift(actualCash: number, notes?: string) {
  const store = getStore();
  if (!store.shifts) store.shifts = [];
  const active = store.shifts.find((s) => s.status === 'OPEN');
  if (!active) throw new Error('لا توجد وردية مفتوحة لإغلاقها');

  const currentInfo = getCurrentShift();
  const expectedCash = currentInfo.activeShift?.expectedCash || active.startingCash;
  const counted = Number(actualCash) || 0;
  const discrepancy = counted - expectedCash;

  active.status = 'CLOSED';
  active.closedAt = new Date().toISOString();
  active.expectedCash = expectedCash;
  active.actualCash = counted;
  active.discrepancy = discrepancy;
  if (notes) active.notes = `${active.notes || ''} | إغلاق: ${notes}`;

  saveStoreToFile();
  return active;
}

export function getTestProfitability(timeframe?: string) {
  const store = getStore();
  const samples = store.samples || [];
  const catalogTests = store.tests || [];

  const now = new Date();
  let startTime: number | null = null;

  if (timeframe === 'today') {
    startTime = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
  } else if (timeframe === 'week') {
    startTime = now.getTime() - 7 * 86400000;
  } else if (timeframe === 'month') {
    startTime = now.getTime() - 30 * 86400000;
  }

  const testMap: Record<string, { count: number; totalRevenue: number; totalCost: number }> = {};

  samples.forEach((s) => {
    const sTime = new Date(s.createdAt).getTime();
    if (startTime && sTime < startTime) return;

    (s.tests || []).forEach((st) => {
      const tid = st.testId || st.test?.id;
      if (!tid) return;
      if (!testMap[tid]) {
        testMap[tid] = { count: 0, totalRevenue: 0, totalCost: 0 };
      }
      const unitPrice = st.test?.price || 0;
      const unitCost = st.test?.costEstimate || (unitPrice * 0.25);
      testMap[tid].count += 1;
      testMap[tid].totalRevenue += unitPrice;
      testMap[tid].totalCost += unitCost;
    });
  });

  const breakdown = catalogTests.map((ct) => {
    const stats = testMap[ct.id] || { count: 0, totalRevenue: 0, totalCost: 0 };
    const unitPrice = ct.price || 0;
    const unitCost = ct.costEstimate || Math.round(unitPrice * 0.25);
    const unitProfit = unitPrice - unitCost;
    const profitMargin = unitPrice > 0 ? Math.round((unitProfit / unitPrice) * 100) : 0;
    const totalProfit = stats.totalRevenue - stats.totalCost;

    return {
      testId: ct.id,
      testName: ct.name,
      name: ct.name,
      category: ct.category || 'عام',
      price: unitPrice,
      unitPrice,
      costEstimate: unitCost,
      unitCost,
      unitProfit,
      profitMargin,
      count: stats.count,
      totalRevenue: stats.totalRevenue,
      totalCost: stats.totalCost,
      netProfit: totalProfit,
      totalProfit,
    };
  });

  breakdown.sort((a, b) => b.count - a.count);
  return breakdown;
}

// -------------------------------------------------------------
// LIS Devices & Analyzer Interfacing Helpers
// -------------------------------------------------------------

export function getDevices(): DeviceRecord[] {
  const store = getStore();
  return store.devices || [];
}

export function findDevice(idOrKey: string): DeviceRecord | undefined {
  const store = getStore();
  const direct = (store.devices || []).find(d => d.id === idOrKey || d.apiKey === idOrKey);
  if (direct) return direct;
  if (idOrKey === 'dev-mindray-bc30' || idOrKey === 'mindray_bc30' || idOrKey.toLowerCase().includes('bc30')) {
    return (store.devices || []).find(d => d.id === 'dev-mindray-bc30' || (d.model && d.model.includes('BC-30')));
  }
  return undefined;
}

export function addDevice(data: any): DeviceRecord {
  const store = getStore();
  const now = new Date().toISOString();
  const newId = data.id || `dev-${Date.now()}`;
  const apiKey = data.apiKey || crypto.randomBytes(24).toString('hex');

  const matchedPreset =
    (data.presetId && DEVICE_PRESETS.find(p => p.id === data.presetId)) ||
    DEVICE_PRESETS.find(
      p =>
        (data.model && p.model.toLowerCase() === String(data.model).toLowerCase()) ||
        (data.name && `${p.brand} ${p.model}`.toLowerCase() === String(data.name).trim().toLowerCase())
    );

  const sourceMappings: any[] =
    Array.isArray(data.mappings) && data.mappings.length > 0
      ? data.mappings
      : (matchedPreset?.defaultMappings || []);

  const mappings: DeviceMappingRecord[] = sourceMappings.map((m, idx) => ({
    id: m.id || `map-${newId}-${idx + 1}`,
    deviceId: newId,
    deviceTestCode: m.deviceTestCode || m.analyzerCode || 'WBC',
    deviceTestName: m.deviceTestName || m.deviceTestCode || 'Test',
    testCatalogId: m.testCatalogId || (m.testCatalogCode === 'HB' ? 't-hb' : (m.testCatalogCode === 'PLT' ? 't-plt' : 't-cbc')),
    testCatalogCode: m.testCatalogCode || 'CBC',
    testCatalogName: m.testCatalogName || m.deviceTestName || 'CBC',
    unit: m.unit || '',
    multiplier: m.multiplier ? Number(m.multiplier) : 1.0,
    createdAt: now,
  }));

  const isBc30 =
    matchedPreset?.id === 'mindray_bc30' ||
    String(data.model || data.name || '').toUpperCase().includes('BC-30');

  const resolvedConnType =
    data.connectionType === 'TCP_SERVER'
      ? 'TCP_IP'
      : (data.connectionType || matchedPreset?.connectionType || (isBc30 ? 'TCP_CLIENT' : 'TCP_IP'));

  const resolvedIp =
    data.ipAddress !== undefined && data.ipAddress !== null && String(data.ipAddress).trim() !== ''
      ? String(data.ipAddress).trim()
      : (matchedPreset?.defaultIpAddress || (isBc30 ? '192.168.1.101' : null));

  const resolvedPort = data.port
    ? Number(data.port)
    : (matchedPreset?.defaultPort || (resolvedConnType === 'TCP_CLIENT' ? 5100 : 5000));

  const newDevice: DeviceRecord = {
    id: newId,
    name: (data.name || 'جهاز تحليلات جديد').trim(),
    brand: (data.brand || matchedPreset?.brand || 'Generic').trim(),
    model: (data.model || matchedPreset?.model || data.name || '').trim(),
    category: data.category || matchedPreset?.category || 'CBC',
    connectionType: resolvedConnType as any,
    protocol: (data.protocol === 'HL7' ? 'HL7_V2' : (data.protocol || matchedPreset?.protocol || 'HL7_V2')) as any,
    ipAddress: resolvedIp,
    port: resolvedPort,
    comPort: data.comPort || null,
    baudRate: data.baudRate ? Number(data.baudRate) : null,
    dataBits: data.dataBits ? Number(data.dataBits) : 8,
    stopBits: data.stopBits ? Number(data.stopBits) : 1,
    parity: data.parity || 'none',
    apiKey,
    status: 'ONLINE',
    autoMatchSample: data.autoMatchSample !== false,
    notes: data.notes || '',
    lastCommunication: now,
    mappings,
    createdAt: now,
  };

  if (!store.devices) store.devices = [];
  store.devices.push(newDevice);
  saveStoreToFile();
  return newDevice;
}

export function updateDevice(id: string, data: Partial<DeviceRecord>): DeviceRecord | null {
  const store = getStore();
  if (!store.devices) store.devices = [];
  const index = store.devices.findIndex(d => d.id === id);
  if (index === -1) return null;

  const updated: DeviceRecord = {
    ...store.devices[index],
    ...data,
  };
  store.devices[index] = updated;
  saveStoreToFile();
  return updated;
}

export function deleteDevice(id: string): boolean {
  const store = getStore();
  if (!store.devices) return false;
  const index = store.devices.findIndex(d => d.id === id);
  if (index === -1) return false;
  store.devices.splice(index, 1);
  saveStoreToFile();
  return true;
}

export function addDeviceMapping(deviceId: string, mappingData: any): DeviceMappingRecord | null {
  const store = getStore();
  const device = (store.devices || []).find(d => d.id === deviceId);
  if (!device) return null;

  const catalogTest = store.tests.find(t => t.id === mappingData.testCatalogId || t.code === mappingData.testCatalogId);

  const newMapping: DeviceMappingRecord = {
    id: `map-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    deviceId,
    deviceTestCode: (mappingData.deviceTestCode || '').trim().toUpperCase(),
    deviceTestName: (mappingData.deviceTestName || mappingData.deviceTestCode || '').trim(),
    testCatalogId: mappingData.testCatalogId,
    testCatalogCode: catalogTest?.code,
    testCatalogName: catalogTest?.name,
    unit: mappingData.unit || catalogTest?.unit || '',
    multiplier: mappingData.multiplier !== undefined ? Number(mappingData.multiplier) : 1.0,
    createdAt: new Date().toISOString(),
  };

  if (!device.mappings) device.mappings = [];
  const existingIdx = device.mappings.findIndex(m => m.deviceTestCode === newMapping.deviceTestCode);
  if (existingIdx >= 0) {
    device.mappings[existingIdx] = newMapping;
  } else {
    device.mappings.push(newMapping);
  }

  saveStoreToFile();
  return newMapping;
}

export function deleteDeviceMapping(deviceId: string, mappingId: string): boolean {
  const store = getStore();
  const device = (store.devices || []).find(d => d.id === deviceId);
  if (!device || !device.mappings) return false;

  const idx = device.mappings.findIndex(m => m.id === mappingId);
  if (idx === -1) return false;
  device.mappings.splice(idx, 1);
  saveStoreToFile();
  return true;
}

export function getIncomingResults(params?: { limit?: number; status?: string; deviceId?: string }): IncomingResultRecord[] {
  const store = getStore();
  let list = store.incomingResults || [];
  if (params?.deviceId) {
    list = list.filter(r => r.deviceId === params.deviceId);
  }
  if (params?.status && params.status !== 'ALL') {
    list = list.filter(r => r.status === params.status);
  }
  const limit = params?.limit || 50;
  return list.slice(0, limit);
}

export function applyIncomingResult(incomingResultId: string, sampleId: string, testCatalogId: string): { success: boolean; message: string } {
  const store = getStore();
  const inc = (store.incomingResults || []).find(r => r.id === incomingResultId);
  if (!inc) {
    return { success: false, message: 'النتيجة غير موجودة في سجل الاستقبال' };
  }

  const sample = store.samples.find(s => s.id === sampleId || String(s.sampleNumber) === sampleId);
  if (!sample) {
    return { success: false, message: 'العينة غير موجودة في النظام' };
  }

  const st = sample.tests.find(t => t.testId === testCatalogId || t.test?.id === testCatalogId || t.test?.code === testCatalogId);
  if (!st) {
    return { success: false, message: 'الفحص المطلوب غير مدرج في هذه العينة' };
  }

  st.resultValue = inc.value;
  st.isAbnormal = inc.isAbnormal;
  st.status = 'COMPLETED';
  st.notes = `[مستورد يدوياً من جهاز ${inc.deviceName}]`;
  const appliedStamp = new Date().toISOString();
  sample.updatedAt = appliedStamp;

  inc.status = 'APPLIED';
  inc.matchedSampleId = sample.id;
  inc.matchedSampleNumber = sample.sampleNumber;
  inc.matchedTestCatalogId = testCatalogId;
  inc.appliedAt = appliedStamp;
  (inc as any).updatedAt = appliedStamp;

  // Check if sample ready
  const allCompleted = sample.tests.every(t => t.status === 'COMPLETED');
  if (allCompleted) {
    sample.status = 'READY';
  } else if (sample.status === 'RECEIVED') {
    sample.status = 'IN_PROGRESS';
  }

  saveStoreToFile();
  return { success: true, message: 'تم إسناد النتيجة وتحديث العينة بنجاح' };
}

export function buildCbcStringFromItems(itemsMap: Record<string, string>, deviceId: string = 'MINDRAY_3PART'): string {
  const rbc = itemsMap['RBC'] || '4.80';
  const hgb = itemsMap['HGB'] || itemsMap['HB'] || '14.5';
  const hct = itemsMap['HCT'] || itemsMap['PCV'] || '43.5';
  const mcv = itemsMap['MCV'] || '90.6';
  const mch = itemsMap['MCH'] || '30.2';
  const mchc = itemsMap['MCHC'] || '33.3';
  const rdw = itemsMap['RDW%'] || itemsMap['RDW-CV'] || itemsMap['RDW'] || '12.5';
  const rdwSd = itemsMap['RDWA'] || itemsMap['RDWa'] || itemsMap['RDW-SD'] || itemsMap['RDW_SD'] || '';
  const plt = itemsMap['PLT'] || '250';
  const mpv = itemsMap['MPV'] || '9.8';
  const pdw = itemsMap['PDW%'] || itemsMap['PDW-CV'] || itemsMap['PDW'] || '11.2';
  const pdwSd = itemsMap['PDWA'] || itemsMap['PDWa'] || itemsMap['PDW-SD'] || itemsMap['PDW_SD'] || '';
  const pct = itemsMap['PCT'] || '0.245';
  const plcr = itemsMap['P-LCR'] || itemsMap['PLCR'] || '';
  const plcc = itemsMap['P-LCC'] || itemsMap['PLCC'] || '';
  const wbc = itemsMap['WBC'] || '7.2';

  const graP = itemsMap['GRA%'] || itemsMap['GRAN%'] || itemsMap['NEU%'] || '';
  const graA = itemsMap['GRA'] || itemsMap['GRA#'] || itemsMap['GRAN#'] || '';
  const lymP = itemsMap['LYM%'] || itemsMap['LYMPH%'] || '';
  const lymA = itemsMap['LYM'] || itemsMap['LYM#'] || itemsMap['LYMPH#'] || '';
  const midP = itemsMap['MID%'] || itemsMap['MXD%'] || itemsMap['MON%'] || '';
  const midA = itemsMap['MID'] || itemsMap['MID#'] || itemsMap['MXD#'] || itemsMap['MON#'] || '';

  const wbcNum = parseFloat(wbc) || 7.2;
  const graACalc = graA || (wbcNum > 0 && parseFloat(graP) > 0 ? ((wbcNum * parseFloat(graP)) / 100).toFixed(2) : '');
  const lymACalc = lymA || (wbcNum > 0 && parseFloat(lymP) > 0 ? ((wbcNum * parseFloat(lymP)) / 100).toFixed(2) : '');
  const midACalc = midA || (wbcNum > 0 && parseFloat(midP) > 0 ? ((wbcNum * parseFloat(midP)) / 100).toFixed(2) : '');

  const neu = itemsMap['NEU%'] || itemsMap['GRAN%'] || graP || '60.0';
  const lym = itemsMap['LYM%'] || lymP || '30.0';
  const mon = itemsMap['MON%'] || itemsMap['MID%'] || midP || '6.0';
  const eos = itemsMap['EOS%'] || '3.0';
  const bas = itemsMap['BAS%'] || '1.0';

  const diffSum = Math.round((parseFloat(neu) + parseFloat(lym) + parseFloat(mon) + parseFloat(eos) + parseFloat(bas)) * 10) / 10;

  const rdwSdStr = rdwSd ? ` | RDW-SD: ${rdwSd} fL` : '';
  const pdwSdStr = pdwSd ? ` | PDW-SD: ${pdwSd} fL` : '';
  const plcrStr = plcr ? ` | P-LCR: ${plcr} %` : '';
  const plccStr = plcc ? ` | P-LCC: ${plcc} 10^3/uL` : '';

  const parts = [
    '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
    `DEVICE: ${deviceId}`,
    `ERYTHROID: RBC: ${rbc} 10^6/uL | HGB: ${hgb} g/dL | HCT: ${hct} % | MCV: ${mcv} fL | MCH: ${mch} pg | MCHC: ${mchc} g/dL | RDW: ${rdw} %${rdwSdStr}`,
    `PLATELETS: PLT: ${plt} 10^3/uL | MPV: ${mpv} fL | PDW: ${pdw} % | PCT: ${pct} %${pdwSdStr}${plcrStr}${plccStr}`,
    `LEUKOCYTES: Total WBC: ${wbc} 10^3/uL`,
  ];

  if (graP || lymP || midP || graACalc || lymACalc || midACalc) {
    parts.push(`DIFFERENTIAL_3PART: GRA%: ${graP || '-'} % | GRA#: ${graACalc || '-'} 10^3/uL | LYM%: ${lymP || '-'} % | LYM#: ${lymACalc || '-'} 10^3/uL | MID%: ${midP || '-'} % | MID#: ${midACalc || '-'} 10^3/uL`);
  }

  if (graACalc || lymACalc || midACalc) {
    parts.push(`DIFFERENTIAL_ABS: Neut#: ${graACalc || '-'} | Lymph#: ${lymACalc || '-'} | Mono#: ${midACalc || '-'} | Eos#: - | Baso#: -`);
  }

  parts.push(`DIFFERENTIAL: Neut: ${neu}% | Lymph: ${lym}% | Mono: ${mon}% | Eos: ${eos}% | Baso: ${bas}% (Sum: ${diffSum}%)`);

  return parts.join('\n');
}

export function processDeviceIngest(params: {
  deviceIdOrKey?: string;
  rawPayload: string;
  protocol?: string;
  overrideSampleNumber?: number;
  overridePatientName?: string;
}) {
  const store = getStore();
  const now = new Date().toISOString();

  // 1. Locate and Authenticate Device
  let key = (params.deviceIdOrKey || '').trim();
  if (!key) {
    if (params.rawPayload && (params.rawPayload.includes('MINDRAY') || params.rawPayload.includes('BC-30') || params.rawPayload.includes('BC30'))) {
      key = 'dev-mindray-bc30';
    } else if (params.rawPayload && /DYMIND|DH33|DH36/i.test(params.rawPayload)) {
      const existingDymind = (store.devices || []).find((d) =>
        /DYMIND|DH33|DH36/i.test(`${d.brand || ''} ${d.model || ''} ${d.name || ''}`)
      );
      key = existingDymind?.id || 'dev-dymind-dh33';
    } else {
      return {
        success: false,
        message: 'جهاز غير مصرح به: مفتاح API مطلوب (Device API Key Required)',
        status: 'UNAUTHORIZED'
      };
    }
  }

  let device = (store.devices || []).find(d => d.id === key || d.apiKey === key);
  if (!device && (key === 'dev-mindray-bc30' || key === 'mindray_bc30' || key.toLowerCase().includes('bc30'))) {
    device = (store.devices || []).find(d => d.id === 'dev-mindray-bc30' || (d.model && d.model.includes('BC-30')));
    if (!device) {
      const bc30Preset = DEVICE_PRESETS.find(p => p.id === 'mindray_bc30');
      const bc30Mappings: DeviceMappingRecord[] = (bc30Preset?.defaultMappings || []).map((m, idx) => ({
        id: `map-bc30-${idx + 1}`,
        deviceId: 'dev-mindray-bc30',
        deviceTestCode: m.deviceTestCode,
        deviceTestName: m.deviceTestName,
        testCatalogId: m.testCatalogCode === 'HB' ? 't-hb' : (m.testCatalogCode === 'PLT' ? 't-plt' : 't-cbc'),
        testCatalogCode: m.testCatalogCode,
        testCatalogName: m.testCatalogName,
        unit: m.unit,
        multiplier: 1.0,
        createdAt: now,
      }));

      device = {
        id: 'dev-mindray-bc30',
        name: 'Mindray BC-30 / BC-30s (3-Part CBC)',
        brand: 'Mindray',
        model: 'BC-30s Auto Hematology',
        category: 'CBC',
        connectionType: 'TCP_CLIENT',
        protocol: 'HL7_V2',
        ipAddress: '192.168.1.101',
        port: 5100,
        apiKey: 'key_mindray_bc30_simulator',
        status: 'ONLINE',
        autoMatchSample: true,
        notes: 'محلل صورة الدم Mindray BC-30s',
        lastCommunication: now,
        mappings: bc30Mappings,
        createdAt: now,
      };
      if (!Array.isArray(store.devices)) store.devices = [];
      store.devices.push(device);
      saveStoreToFile();
    }
  }
  if (!device) {
    return {
      success: false,
      message: 'جهاز غير مصرح به: مفتاح API غير صالح أو غير مسجل (Unauthorized Device API Key)',
      status: 'UNAUTHORIZED'
    };
  }

  // 2. Parse Raw Payload
  const protocol = (params.protocol || device.protocol || 'ASTM_1394') as any;
  const parsed = parseDeviceMessage(protocol, params.rawPayload);

  if (params.overrideSampleNumber) {
    parsed.sampleNumber = params.overrideSampleNumber;
  }
  if (params.overridePatientName) {
    parsed.patientName = params.overridePatientName;
  }

  // 3. Locate Patient Sample
  let targetSample: SampleRecord | undefined = undefined;
  if (parsed.sampleNumber) {
    targetSample = store.samples.find(s => s.sampleNumber === parsed.sampleNumber);
  }
  if (!targetSample && parsed.sampleBarcode) {
    targetSample = store.samples.find(s => s.id === parsed.sampleBarcode || String(s.sampleNumber) === parsed.sampleBarcode);
    if (!targetSample) {
      const numMatch = parsed.sampleBarcode.match(/\d+/);
      if (numMatch) {
        const num = parseInt(numMatch[0], 10);
        targetSample = store.samples.find(s => s.sampleNumber === num);
      }
    }
  }

  // Auto-provision test sample if running in simulator or dev mode and sample does not yet exist
  if (!targetSample && (device?.id === 'dev-mindray-bc30' || parsed.sampleNumber)) {
    const sNum = parsed.sampleNumber || computeNextSampleNumber(store.samples);
    const pName = parsed.patientName || params.overridePatientName || 'أحمد العبيدي (عينة محاكاة)';

    let patient: PatientRecord = store.patients.find(p => p.name === pName) || {
      id: `pat-${Date.now()}`,
      name: pName,
      gender: 'MALE',
      age: 32,
      phone: '07700000000',
      createdAt: now,
    };
    if (!store.patients.some(p => p.id === patient.id)) {
      store.patients.unshift(patient);
    }

    const cbcCatalog = store.tests.find(t => t.id === 't-cbc' || t.code === 'CBC') || {
      id: 't-cbc',
      code: 'CBC',
      name: 'Complete Blood Count (CBC)',
      arabicName: 'صورة الدم الكاملة',
      category: 'أمراض الدم',
      price: 15000,
    };

    const newSample: SampleRecord = {
      id: `smp-${Date.now()}`,
      sampleNumber: sNum,
      patientId: patient.id,
      patient: patient,
      status: 'RECEIVED',
      isUrgent: false,
      priceTotal: 15000,
      discount: 0,
      discountPercent: 0,
      paidAmount: 15000,
      remainingAmount: 0,
      paymentMethod: 'CASH',
      tests: [
        {
          id: `st-${Date.now()}-cbc`,
          sampleId: `smp-${Date.now()}`,
          testId: cbcCatalog.id,
          test: cbcCatalog as any,
          status: 'PENDING',
          resultValue: '',
          createdAt: now,
        }
      ],
      createdAt: now,
    };
    targetSample = newSample;
    store.samples.unshift(newSample);
    saveStoreToFile();
  }

  if (!targetSample) {
    return {
      success: false,
      status: 'UNMATCHED_SAMPLE',
      message: 'لم يتم العثور على عينة مطابقة لرقم العينة أو الباركود الوارد من الجهاز. تم رفض النتيجة ولم تُنسب لأي مريض.',
      deviceId: device?.id,
      deviceName: device?.name,
      parsedSampleNumber: parsed.sampleNumber,
      parsedSampleBarcode: parsed.sampleBarcode,
      totalItems: parsed.items.length,
    };
  }

  // Prepare Items Map for CBC or multi-analyte bundling
  const itemsMap: Record<string, string> = {};
  let anyAbnormalInBatch = false;
  parsed.items.forEach(item => {
    itemsMap[item.testCode.toUpperCase()] = item.value;
    if (item.isAbnormal) anyAbnormalInBatch = true;
  });

  const CBC_PARAM_CODES = [
    'WBC', 'RBC', 'HGB', 'HB', 'HCT', 'PCV', 'MCV', 'MCH', 'MCHC', 'PLT',
    'NEU%', 'LYM%', 'LYMPH%', 'MON%', 'MID%', 'MXD%', 'EOS%', 'BAS%', 'GRAN%', 'GRA%',
    'NEU#', 'LYM#', 'LYMPH#', 'MON#', 'MID#', 'MXD#', 'EOS#', 'BAS#', 'GRAN#', 'GRA#',
    'RDW', 'RDW-CV', 'RDW-SD', 'RDWA', 'MPV', 'PDW', 'PDW-CV', 'PDW-SD', 'PDWA',
    'PCT', 'P-LCR', 'PLCR', 'P-LCC', 'PLCC'
  ];

  const hasCbcParamsInBatch = parsed.items.some(item => CBC_PARAM_CODES.includes(item.testCode.toUpperCase()));
  const cbcDeviceProfileId = (device?.id === 'dev-mindray-bc30' || device?.model?.includes('BC-30') || (device?.name && device.name.includes('BC-30')))
    ? 'MINDRAY_3PART'
    : (device?.model?.includes('Swelab') ? 'SWELAB_3PART' : 'MINDRAY_3PART');

  const sampleStatusUpper = String(targetSample?.status || '').toUpperCase();
  const isTargetSampleLocked = sampleStatusUpper === 'VERIFIED' || sampleStatusUpper === 'DELIVERED';

  if (targetSample && hasCbcParamsInBatch && !isTargetSampleLocked) {
    const fullCbcSerialized = buildCbcStringFromItems(itemsMap, cbcDeviceProfileId);
    let cbcRow = targetSample.tests.find(st => st.testId === 't-cbc' || (st.test?.code && st.test.code.toUpperCase() === 'CBC'));
    if (!cbcRow) {
      const cbcCatalog = store.tests.find(t => t.id === 't-cbc' || t.code === 'CBC') || {
        id: 't-cbc',
        code: 'CBC',
        name: 'Complete Blood Count (CBC)',
        arabicName: 'صورة الدم الكاملة',
        category: 'أمراض الدم',
        price: 15000,
      };
      cbcRow = {
        id: `st-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        sampleId: targetSample.id,
        testId: cbcCatalog.id,
        test: cbcCatalog as any,
        resultValue: fullCbcSerialized,
        value: fullCbcSerialized,
        isAbnormal: anyAbnormalInBatch,
        status: 'COMPLETED',
        notes: `[مستورد ومضاف آلياً من جهاز ${device?.name || 'التحليل'}]`,
      };
      targetSample.tests.unshift(cbcRow);
      targetSample.priceTotal = (targetSample.priceTotal || 0) + (cbcCatalog.price || 0);
    } else if (String(cbcRow.status || '').toUpperCase() !== 'VERIFIED') {
      cbcRow.resultValue = fullCbcSerialized;
      cbcRow.value = fullCbcSerialized;
      cbcRow.isAbnormal = anyAbnormalInBatch;
      cbcRow.status = 'COMPLETED';
      cbcRow.notes = `[مستورد آلياً من جهاز ${device?.name || 'التحليل'}]`;
    }
  }

  let appliedCount = 0;
  let conflictCount = 0;
  const recordedIncoming: IncomingResultRecord[] = [];

  // 4. Ingest Each Item
  parsed.items.forEach(item => {
    const code = item.testCode.toUpperCase();
    const mapping = device?.mappings?.find(m => m.deviceTestCode.toUpperCase() === code);
    const targetCatalogId = mapping?.testCatalogId;
    const targetCatalogCode = mapping?.testCatalogCode || code;

    let applied = false;
    let isLockedConflict = false;
    let matchedSampleTest: SampleTestRecord | undefined = undefined;

    if (targetSample) {
      const cbcTestInSample = targetSample.tests.find(st => st.testId === 't-cbc' || (st.test?.code && st.test.code.toUpperCase() === 'CBC'));

      // Look for direct test ID or code match (excluding the consolidated CBC panel itself)
      matchedSampleTest = targetSample.tests.find(st => {
        if (st === cbcTestInSample) return false;
        const cId = st.testId || st.test?.id;
        const cCode = (st.test?.code || '').toUpperCase();
        return (targetCatalogId && cId === targetCatalogId) ||
               (cCode && (cCode === targetCatalogCode.toUpperCase() || cCode === code));
      });

      if (matchedSampleTest) {
        const testLocked = isTargetSampleLocked || String(matchedSampleTest.status || '').toUpperCase() === 'VERIFIED';
        if (testLocked) {
          isLockedConflict = true;
          conflictCount++;
        } else {
          matchedSampleTest.resultValue = item.value;
          matchedSampleTest.value = item.value;
          matchedSampleTest.isAbnormal = item.isAbnormal;
          matchedSampleTest.status = 'COMPLETED';
          matchedSampleTest.notes = `[مستورد آلياً من جهاز ${device?.name || 'التحليل'}]`;
          applied = true;
        }
      } else if (CBC_PARAM_CODES.includes(code)) {
        const cbcLocked = isTargetSampleLocked || String(cbcTestInSample?.status || '').toUpperCase() === 'VERIFIED';
        if (cbcLocked) {
          isLockedConflict = true;
          conflictCount++;
        } else {
          // Successfully incorporated into the consolidated CBC panel above
          applied = true;
        }
      } else if (!isTargetSampleLocked) {
        // Standalone catalog test not yet in targetSample
        const catalogTest = store.tests.find(t =>
          (targetCatalogId && t.id === targetCatalogId) ||
          t.code.toUpperCase() === code ||
          t.code.toUpperCase() === targetCatalogCode.toUpperCase()
        );
        if (catalogTest) {
          const newSt: SampleTestRecord = {
            id: `st-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            sampleId: targetSample.id,
            testId: catalogTest.id,
            test: catalogTest,
            resultValue: item.value,
            value: item.value,
            isAbnormal: item.isAbnormal,
            status: 'COMPLETED',
            notes: `[مستورد ومضاف آلياً من جهاز ${device?.name || 'التحليل'}]`,
          };
          targetSample.tests.push(newSt);
          targetSample.priceTotal = (targetSample.priceTotal || 0) + (catalogTest.price || 0);
          applied = true;
        }
      } else {
        isLockedConflict = true;
        conflictCount++;
      }
    }

    if (applied) {
      appliedCount++;
    }

    const conflictFlagNote = isLockedConflict
      ? item.flags
        ? `${item.flags} | CONFLICT_VERIFIED: نتيجة معتمدة/مسلّمة مسبقاً (للمراجعة)`
        : 'CONFLICT_VERIFIED: نتيجة معتمدة/مسلّمة مسبقاً (للمراجعة)'
      : item.flags;

    const incRecord: IncomingResultRecord = {
      id: `inc-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      deviceId: device?.id || 'dev-unknown',
      deviceName: device?.name || 'محلل مخبري',
      protocol,
      sampleBarcode: parsed.sampleBarcode,
      sampleNumber: targetSample?.sampleNumber || parsed.sampleNumber,
      patientName: targetSample?.patient?.name || parsed.patientName,
      testCode: code,
      testName: item.testName || mapping?.deviceTestName || code,
      value: item.value,
      unit: item.unit || mapping?.unit,
      flags: conflictFlagNote,
      isAbnormal: !!item.isAbnormal,
      status: applied ? 'APPLIED' : 'PENDING',
      matchedSampleId: applied || isLockedConflict ? targetSample?.id : undefined,
      matchedSampleNumber: applied || isLockedConflict ? targetSample?.sampleNumber : undefined,
      matchedTestCatalogId: targetCatalogId,
      appliedAt: applied ? now : undefined,
      createdAt: now,
    };

    recordedIncoming.push(incRecord);
  });

  if (!store.incomingResults) store.incomingResults = [];
  store.incomingResults.unshift(...recordedIncoming);
  if (store.incomingResults.length > MAX_INCOMING_RESULTS_STORE) {
    store.incomingResults = store.incomingResults.slice(0, MAX_INCOMING_RESULTS_STORE);
  }

  // Update sample status if all/any completed (never downgrade VERIFIED/DELIVERED or mutate when 0 items applied)
  if (targetSample && !isTargetSampleLocked && appliedCount > 0) {
    (targetSample as any).updatedAt = now;
    const allDone = targetSample.tests.every(t => t.status === 'COMPLETED' || String(t.status || '').toUpperCase() === 'VERIFIED');
    if (allDone) {
      targetSample.status = 'READY';
    } else if (targetSample.status === 'RECEIVED') {
      targetSample.status = 'IN_PROGRESS';
    }
  }

  // Raw communication log
  const rawLog: DeviceRawLogRecord = {
    id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    deviceId: device?.id || 'dev-unknown',
    direction: 'INBOUND',
    protocol,
    rawPayload: params.rawPayload,
    summary: `استقبال حزمة ${protocol} تحوي (${parsed.items.length}) فحص لعينة #${targetSample?.sampleNumber || parsed.sampleNumber || 'غير محددة'}`,
    parsedCount: parsed.items.length,
    createdAt: now,
  };

  if (!store.deviceRawLogs) store.deviceRawLogs = [];
  store.deviceRawLogs.unshift(rawLog);
  if (store.deviceRawLogs.length > 100) {
    store.deviceRawLogs = store.deviceRawLogs.slice(0, 100);
  }

  // Update device health / communication timestamp
  if (device) {
    device.lastCommunication = now;
    device.status = 'ONLINE';
  }

  saveStoreToFile();

  return {
    success: true,
    deviceId: device?.id,
    deviceName: device?.name,
    sampleMatched: !!targetSample,
    sampleNumber: targetSample?.sampleNumber,
    patientName: targetSample?.patient?.name || parsed.patientName,
    totalItems: parsed.items.length,
    appliedItems: appliedCount,
    rawLog,
    sample: targetSample,
  };
}

// ==========================================
// 💳 DEBTS & RECEIVABLES LEDGER (الديون والذمم)
// ==========================================

export function getNextVoucherNumber(): number {
  const store = getStore();
  const txs = store.debtTransactions || [];
  const finTxs = store.financialTransactions || [];
  let maxVoucher = 1000;
  for (let i = 0; i < txs.length; i++) {
    const v = txs[i]?.voucherNumber;
    if (typeof v === 'number' && v > maxVoucher) {
      maxVoucher = v;
    }
  }
  for (let i = 0; i < finTxs.length; i++) {
    const v = Number((finTxs[i] as any)?.voucherNumber);
    if (Number.isFinite(v) && v > maxVoucher) {
      maxVoucher = v;
    }
  }
  return maxVoucher + 1;
}

export function syncPatientDebtors(): void {
  const store = getStore();
  if (!store.debtors) store.debtors = [];
  if (!store.debtTransactions) store.debtTransactions = [];

  const patients = store.patients || [];
  const samples = store.samples || [];

  // Index unpaid patients in O(S)
  const patientHasUnpaid = new Set<string>();
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.status !== 'REJECTED' && (s.remainingAmount || 0) > 0) {
      const pId = s.patientId || s.patient?.id;
      if (pId) patientHasUnpaid.add(pId);
    }
  }

  // Index existing debtors by patientId in O(D)
  const debtorsByPatId = new Map<string, DebtorRecord>();
  for (let i = 0; i < store.debtors.length; i++) {
    const d = store.debtors[i];
    if (d.patientId) debtorsByPatId.set(d.patientId, d);
  }

  let mutated = false;
  const debtorSyncStamp = new Date().toISOString();
  for (let i = 0; i < patients.length; i++) {
    const p = patients[i];
    const hasUnpaid = patientHasUnpaid.has(p.id);
    const debtor = debtorsByPatId.get(p.id);

    if (hasUnpaid && !debtor) {
      const newDebtor: DebtorRecord = {
        id: `debtor-pat-${p.id}`,
        name: p.name,
        phone: p.phone || null,
        type: 'PATIENT',
        patientId: p.id,
        notes: `حساب مريض تلقائي (${p.name})`,
        createdAt: p.createdAt || new Date().toISOString(),
        updatedAt: debtorSyncStamp,
      };
      store.debtors.push(newDebtor);
      debtorsByPatId.set(p.id, newDebtor);
      mutated = true;
    } else if (debtor) {
      if (p.name && debtor.name !== p.name) {
        debtor.name = p.name;
        debtor.updatedAt = debtorSyncStamp;
        mutated = true;
      }
      if (p.phone && debtor.phone !== p.phone) {
        debtor.phone = p.phone;
        debtor.updatedAt = debtorSyncStamp;
        mutated = true;
      }
    }
  }

  // Only persist to disk if records actually changed
  if (mutated) {
    saveStoreToFile();
  }
}

export function getDebtorsSummary(type?: string, status?: string, query?: string) {
  syncPatientDebtors();
  const store = getStore();
  const debtors = store.debtors || [];
  const transactions = store.debtTransactions || [];
  const samples = store.samples || [];
  const now = Date.now();

  let totalReceivables = 0; // ديون لنا (مرضى، عيادات)
  let totalPayables = 0;    // ديون علينا (موردين)
  let patientDebtsTotal = 0;
  let supplierDebtsTotal = 0;

  // Pre-index samples by patientId in O(S)
  const samplesByPatientId = new Map<string, any[]>();
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.status !== 'REJECTED') {
      const pId = s.patientId || s.patient?.id;
      if (pId) {
        let list = samplesByPatientId.get(pId);
        if (!list) {
          list = [];
          samplesByPatientId.set(pId, list);
        }
        list.push(s);
      }
    }
  }

  // Pre-index transactions by debtorId in O(T)
  const txsByDebtorId = new Map<string, any[]>();
  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    if (tx.debtorId) {
      let list = txsByDebtorId.get(tx.debtorId);
      if (!list) {
        list = [];
        txsByDebtorId.set(tx.debtorId, list);
      }
      list.push(tx);
    }
  }

  const debtorSummaries = debtors.map((d) => {
    let totalDebt = 0;
    let totalPaid = 0;
    let lastDate = d.createdAt;
    const dTransactions = txsByDebtorId.get(d.id) || [];

    if (d.patientId) {
      // Aggregate debt directly from patient's samples
      const patientSamples = samplesByPatientId.get(d.patientId) || [];
      for (let i = 0; i < patientSamples.length; i++) {
        const s = patientSamples[i];
        totalDebt += (s.priceTotal || 0) - (s.discount || 0);
        totalPaid += s.paidAmount || 0;
        if (s.createdAt && new Date(s.createdAt).getTime() > new Date(lastDate).getTime()) {
          lastDate = s.createdAt;
        }
      }

      // Also include standalone transactions not tied to individual samples
      for (let i = 0; i < dTransactions.length; i++) {
        const tx = dTransactions[i];
        if (!tx.sampleId) {
          if (tx.type === 'DEBT') totalDebt += tx.amount;
          if (tx.type === 'PAYMENT') totalPaid += tx.amount;
          if (tx.createdAt && new Date(tx.createdAt).getTime() > new Date(lastDate).getTime()) {
            lastDate = tx.createdAt;
          }
        }
      }
    } else {
      // Non-patient debtor (Supplier, Clinic, Manual)
      for (let i = 0; i < dTransactions.length; i++) {
        const tx = dTransactions[i];
        if (tx.type === 'DEBT') totalDebt += tx.amount;
        if (tx.type === 'PAYMENT') totalPaid += tx.amount;
        if (tx.createdAt && new Date(tx.createdAt).getTime() > new Date(lastDate).getTime()) {
          lastDate = tx.createdAt;
        }
      }
    }

    const remainingBalance = Math.max(0, totalDebt - totalPaid);
    const isSupplier = d.type === 'SUPPLIER';

    if (isSupplier) {
      totalPayables += remainingBalance;
      supplierDebtsTotal += remainingBalance;
    } else {
      totalReceivables += remainingBalance;
      if (d.type === 'PATIENT') {
        patientDebtsTotal += remainingBalance;
      }
    }

    const agingDays = Math.max(0, Math.floor((now - new Date(lastDate).getTime()) / (1000 * 60 * 60 * 24)));

    return {
      id: d.id,
      name: d.name,
      phone: d.phone,
      type: d.type || 'PATIENT',
      patientId: d.patientId,
      notes: d.notes,
      createdAt: d.createdAt,
      totalDebt,
      totalPaid,
      remainingBalance,
      lastTransaction: dTransactions[0] || null,
      transactionCount: dTransactions.length,
      agingDays,
      isSettled: remainingBalance <= 0,
    };
  });

  // Filter by category type
  let filtered = debtorSummaries;
  if (type && type !== 'ALL') {
    filtered = filtered.filter((d) => d.type === type);
  }

  // Filter by status
  if (status === 'ACTIVE') {
    filtered = filtered.filter((d) => d.remainingBalance > 0);
  } else if (status === 'SETTLED') {
    filtered = filtered.filter((d) => d.remainingBalance <= 0);
  }

  // Filter by search query
  if (query && query.trim()) {
    const q = query.trim().toLowerCase();
    filtered = filtered.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.phone && d.phone.includes(q)) ||
        (d.notes && d.notes.toLowerCase().includes(q))
    );
  }

  return {
    debtors: filtered,
    totals: {
      totalReceivables,
      totalPayables,
      patientDebtsTotal,
      supplierDebtsTotal,
      totalAccounts: debtors.length,
      activeAccounts: debtorSummaries.filter((d) => d.remainingBalance > 0).length,
    },
  };
}

export function createDebtor(data: {
  name: string;
  phone?: string | null;
  notes?: string | null;
  type?: 'PATIENT' | 'SUPPLIER' | 'CLINIC' | 'OTHER';
  patientId?: string | null;
  initialDebt?: number;
  paymentMethod?: string;
}): DebtorRecord {
  const store = getStore();
  if (!store.debtors) store.debtors = [];
  if (!store.debtTransactions) store.debtTransactions = [];

  const id = `debtor-${Date.now()}`;
  const now = new Date().toISOString();

  const newDebtor: DebtorRecord = {
    id,
    name: data.name.trim(),
    phone: data.phone || null,
    notes: data.notes || null,
    type: data.type || 'PATIENT',
    patientId: data.patientId || null,
    createdAt: now,
    updatedAt: now,
  };

  store.debtors.unshift(newDebtor);

  if (data.initialDebt && Number(data.initialDebt) > 0) {
    store.debtTransactions.unshift({
      id: `tx-debt-${Date.now()}`,
      debtorId: id,
      type: 'DEBT',
      amount: Number(data.initialDebt),
      paymentMethod: data.paymentMethod || 'آجل',
      notes: 'رصيد دَيْن افتتاحي عند فتح الحساب',
      createdAt: now,
    });
  }

  saveStoreToFile();
  return newDebtor;
}

export function recordDebtTransaction(
  debtorId: string,
  params: {
    type: 'DEBT' | 'PAYMENT';
    amount: number;
    notes?: string;
    sampleId?: string;
    paymentMethod?: string;
  }
) {
  const store = getStore();
  if (!store.debtors) store.debtors = [];
  if (!store.debtTransactions) store.debtTransactions = [];

  const debtor = store.debtors.find((d) => d.id === debtorId);
  if (!debtor) {
    throw new Error('الحساب غير موجود');
  }

  const amount = Number(params.amount);
  if (!amount || amount <= 0) {
    throw new Error('مبلغ العملية يجب أن يكون أكبر من صفر');
  }

  const now = new Date().toISOString();
  let voucherNumber: number | null = null;

  if (params.type === 'PAYMENT') {
    voucherNumber = getNextVoucherNumber();

    // If debtor is linked to a patient, distribute payment to their samples
    if (debtor.patientId) {
      if (params.sampleId) {
        const s = store.samples.find((sample) => sample.id === params.sampleId);
        if (s) {
          s.paidAmount = (s.paidAmount || 0) + amount;
          s.remainingAmount = Math.max(0, s.priceTotal - (s.discount || 0) - s.paidAmount);
          s.updatedAt = now;
        }
      } else {
        // Distribute to patient's unpaid samples (oldest first)
        const unpaid = store.samples
          .filter((s) => (s.patientId === debtor.patientId || s.patient?.id === debtor.patientId) && (s.remainingAmount || 0) > 0)
          .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

        let remainingToDistribute = amount;
        for (const s of unpaid) {
          if (remainingToDistribute <= 0) break;
          const toPay = Math.min(s.remainingAmount, remainingToDistribute);
          s.paidAmount = (s.paidAmount || 0) + toPay;
          s.remainingAmount = Math.max(0, s.priceTotal - (s.discount || 0) - s.paidAmount);
          s.updatedAt = now;
          remainingToDistribute -= toPay;
        }
      }
    }
  }

  const tx: DebtTransactionRecord = {
    id: `tx-${Date.now()}`,
    debtorId,
    sampleId: params.sampleId || null,
    type: params.type,
    amount,
    paymentMethod: params.paymentMethod || 'نقداً',
    voucherNumber,
    notes: params.notes || (params.type === 'PAYMENT' ? 'استلام دفعة مالية' : 'إضافة دَيْن مالي'),
    createdAt: now,
  };

  store.debtTransactions.unshift(tx);
  saveStoreToFile();

  return {
    transaction: tx,
    voucherNumber,
    amount,
  };
}

export function settleAllDebtor(
  debtorId: string,
  params: { amount?: number; paymentMethod?: string; notes?: string }
) {
  const store = getStore();
  const summary = getDebtorsSummary();
  const debtorSummary = summary.debtors.find((d) => d.id === debtorId);

  if (!debtorSummary) {
    throw new Error('الحساب غير موجود');
  }

  const currentRemaining = debtorSummary.remainingBalance;
  if (currentRemaining <= 0) {
    throw new Error('هذا الحساب مسدد بالكامل ولا يوجد عليه رصيد متبقي');
  }

  const payAmount = params.amount && Number(params.amount) > 0 ? Math.min(Number(params.amount), currentRemaining) : currentRemaining;
  const voucherNumber = getNextVoucherNumber();
  const now = new Date().toISOString();

  // If debtor is linked to a patient, mark all their unpaid samples as fully settled
  if (debtorSummary.patientId) {
    const unpaid = store.samples
      .filter((s) => (s.patientId === debtorSummary.patientId || s.patient?.id === debtorSummary.patientId) && (s.remainingAmount || 0) > 0)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    let remainingToDistribute = payAmount;
    for (const s of unpaid) {
      if (remainingToDistribute <= 0) break;
      const toPay = Math.min(s.remainingAmount, remainingToDistribute);
      s.paidAmount = (s.paidAmount || 0) + toPay;
      s.remainingAmount = Math.max(0, s.priceTotal - (s.discount || 0) - s.paidAmount);
      s.updatedAt = now;
      remainingToDistribute -= toPay;
    }
  }

  const tx: DebtTransactionRecord = {
    id: `tx-settle-${Date.now()}`,
    debtorId,
    type: 'PAYMENT',
    amount: payAmount,
    paymentMethod: params.paymentMethod || 'نقداً',
    voucherNumber,
    notes: params.notes || `تسوية وتصفير حساب (${debtorSummary.name}) بالكامل`,
    createdAt: now,
  };

  if (!store.debtTransactions) store.debtTransactions = [];
  store.debtTransactions.unshift(tx);
  saveStoreToFile();

  return {
    success: true,
    voucherNumber,
    paidAmount: payAmount,
    newBalance: Math.max(0, currentRemaining - payAmount),
  };
}

export function getDebtorStatement(debtorId: string) {
  const store = getStore();
  const debtor = (store.debtors || []).find((d) => d.id === debtorId);
  if (!debtor) {
    throw new Error('الحساب غير موجود');
  }

  const allTxs = (store.debtTransactions || []).filter((tx) => tx.debtorId === debtorId);
  let patientSamples: any[] = [];
  let totalDebt = 0;
  let totalPaid = 0;

  if (debtor.patientId) {
    patientSamples = (store.samples || []).filter(
      (s) => (s.patientId === debtor.patientId || s.patient?.id === debtor.patientId) && s.status !== 'REJECTED'
    );
    patientSamples.forEach((s) => {
      totalDebt += s.priceTotal - (s.discount || 0);
      totalPaid += s.paidAmount || 0;
    });

    const extraTxs = allTxs.filter((t) => !t.sampleId);
    extraTxs.forEach((tx) => {
      if (tx.type === 'DEBT') totalDebt += tx.amount;
      if (tx.type === 'PAYMENT') totalPaid += tx.amount;
    });
  } else {
    allTxs.forEach((tx) => {
      if (tx.type === 'DEBT') totalDebt += tx.amount;
      if (tx.type === 'PAYMENT') totalPaid += tx.amount;
    });
  }

  return {
    debtor: {
      ...debtor,
      transactions: allTxs,
    },
    patientSamples,
    summary: {
      totalDebt,
      totalPaid,
      remainingBalance: Math.max(0, totalDebt - totalPaid),
      transactionCount: allTxs.length,
    },
  };
}

export function paySampleRemaining(
  sampleId: string,
  params: { paidAmount: number; paymentMethod?: string; notes?: string }
) {
  const store = getStore();
  const sample = store.samples.find((s) => s.id === sampleId);
  if (!sample) {
    throw new Error('العينة غير موجودة');
  }

  const amount = Math.round(Number(params.paidAmount));
  if (!amount || amount <= 0) {
    throw new Error('الرجاء إدخال مبلغ دفع صالح أكبر من صفر');
  }

  // FIN-02: Cap payment strictly at remaining balance
  const currentRemaining = Math.max(0, sample.remainingAmount !== undefined ? sample.remainingAmount : (sample.priceTotal - (sample.discount || 0) - (sample.paidAmount || 0)));
  const actualPay = Math.min(amount, currentRemaining);
  if (actualPay <= 0) {
    throw new Error('تم سداد كامل المبلغ المتبقي على هذه العينة مسبقاً');
  }
  const newPaid = Math.round((sample.paidAmount || 0) + actualPay);
  const newRemaining = Math.max(0, currentRemaining - actualPay);
  sample.paidAmount = newPaid;
  sample.remainingAmount = newRemaining;
  sample.paymentStatus = newRemaining <= 0 ? 'PAID' : 'PARTIAL';
  sample.updatedAt = new Date().toISOString();

  const voucherNumber = getNextVoucherNumber();
  const now = new Date().toISOString();

  // Find or create debtor for this patient
  if (!store.debtors) store.debtors = [];
  if (!store.debtTransactions) store.debtTransactions = [];

  let debtor = store.debtors.find((d) => d.patientId === sample.patientId);
  if (!debtor && sample.patient) {
    debtor = {
      id: `debtor-pat-${sample.patientId}`,
      name: sample.patient.name,
      phone: sample.patient.phone || null,
      type: 'PATIENT',
      patientId: sample.patientId,
      notes: `حساب مريض تلقائي (${sample.patient.name})`,
      createdAt: sample.patient.createdAt || now,
      updatedAt: now,
    };
    store.debtors.push(debtor);
  }

  if (debtor) {
    store.debtTransactions.unshift({
      id: `tx-sample-pay-${Date.now()}`,
      debtorId: debtor.id,
      sampleId: sample.id,
      type: 'PAYMENT',
      amount,
      paymentMethod: params.paymentMethod || 'نقداً',
      voucherNumber,
      notes: params.notes || `سداد متبقي فحص عينة #${sample.sampleNumber}`,
      createdAt: now,
    });
  }

  // Record Financial Transaction (Cash Drawer Entry)
  if (!store.financialTransactions) store.financialTransactions = [];
  const finTx: any = {
    id: 'ft-pay-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
    voucherNumber,
    type: 'INCOME',
    amount,
    category: 'تسديد دين عينة',
    description: 'سداد دين عينة #' + sample.sampleNumber + ' - المريض: ' + (sample.patient?.name || ''),
    paymentMethod: params.paymentMethod || 'CASH',
    date: now,
    sampleId: sample.id,
    patientId: sample.patientId,
  };
  store.financialTransactions.unshift(finTx);

  saveStoreToFile();
  syncSampleToSqlite(sample).catch((e) => console.warn('[SqliteSync] paySampleRemaining error:', e?.message));
  broadcastEvent('SAMPLE', 'UPDATE', sample.id, { sampleNumber: sample.sampleNumber, paymentStatus: sample.paymentStatus, remainingAmount: newRemaining });

  return {
    success: true,
    sample,
    voucherNumber,
    paidAmount: amount,
    newRemaining,
  };
}

export function getSpecialties() {
  const store = getStore();
  return store.specialties || [];
}

export function getTestGroups() {
  const store = getStore();
  return store.testGroups || [];
}

export function addSpecialty(data: { nameEn: string; nameAr?: string; sortOrder?: number; isActive?: boolean }) {
  const store = getStore();
  if (!store.specialties) store.specialties = [];
  const id = `spec-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();
  const spec: SpecialtyRecord = {
    id,
    nameEn: data.nameEn.trim(),
    nameAr: data.nameAr ? data.nameAr.trim() : null,
    sortOrder: data.sortOrder ?? store.specialties.length + 1,
    isActive: data.isActive !== false,
    createdAt: now,
    updatedAt: now,
  };
  store.specialties.push(spec);
  saveStoreToFile();
  syncSpecialtyToSqlite(spec).catch(e => console.warn('[SqliteSync] addSpecialty error:', e?.message));
  return spec;
}

export function updateSpecialty(id: string, data: Partial<{ nameEn: string; nameAr?: string; sortOrder?: number; isActive?: boolean }>) {
  const store = getStore();
  const spec = (store.specialties || []).find(s => s.id === id);
  if (!spec) throw new Error('الاختصاص غير موجود');
  if (data.nameEn !== undefined) spec.nameEn = data.nameEn.trim();
  if (data.nameAr !== undefined) spec.nameAr = data.nameAr ? data.nameAr.trim() : null;
  if (data.sortOrder !== undefined) spec.sortOrder = Number(data.sortOrder);
  if (data.isActive !== undefined) spec.isActive = Boolean(data.isActive);
  spec.updatedAt = new Date().toISOString();
  saveStoreToFile();
  syncSpecialtyToSqlite(spec).catch(e => console.warn('[SqliteSync] updateSpecialty error:', e?.message));
  return spec;
}

export function deleteSpecialty(id: string) {
  const store = getStore();
  const idx = (store.specialties || []).findIndex(s => s.id === id);
  if (idx === -1) throw new Error('الاختصاص غير موجود');
  if (store.specialties) store.specialties.splice(idx, 1);
  (store.tests || []).forEach(t => {
    if (t.specialtyId === id) {
      t.specialtyId = null;
      t.groupId = null;
      t.sortOrder = null;
      syncTestSpecialtyAssignmentToSqlite(t.id, null, null, null).catch(() => {});
    }
  });
  if (store.testGroups) {
    store.testGroups = store.testGroups.filter(g => g.specialtyId !== id);
  }
  saveStoreToFile();
  deleteSpecialtyFromSqlite(id).catch(e => console.warn('[SqliteSync] deleteSpecialty error:', e?.message));
  return { success: true };
}

export function addTestGroup(data: { specialtyId: string; nameEn: string; nameAr?: string; sortOrder?: number; isActive?: boolean }) {
  const store = getStore();
  if (!store.testGroups) store.testGroups = [];
  const id = `grp-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();
  const grp: TestGroupRecord = {
    id,
    specialtyId: data.specialtyId,
    nameEn: data.nameEn.trim(),
    nameAr: data.nameAr ? data.nameAr.trim() : null,
    sortOrder: data.sortOrder ?? store.testGroups.filter(g => g.specialtyId === data.specialtyId).length + 1,
    isActive: data.isActive !== false,
    createdAt: now,
    updatedAt: now,
  };
  store.testGroups.push(grp);
  saveStoreToFile();
  syncTestGroupToSqlite(grp).catch(e => console.warn('[SqliteSync] addTestGroup error:', e?.message));
  return grp;
}

export function updateTestGroup(id: string, data: Partial<{ nameEn: string; nameAr?: string; sortOrder?: number; isActive?: boolean }>) {
  const store = getStore();
  const grp = (store.testGroups || []).find(g => g.id === id);
  if (!grp) throw new Error('المجموعة غير موجودة');
  if (data.nameEn !== undefined) grp.nameEn = data.nameEn.trim();
  if (data.nameAr !== undefined) grp.nameAr = data.nameAr ? data.nameAr.trim() : null;
  if (data.sortOrder !== undefined) grp.sortOrder = Number(data.sortOrder);
  if (data.isActive !== undefined) grp.isActive = Boolean(data.isActive);
  grp.updatedAt = new Date().toISOString();
  saveStoreToFile();
  syncTestGroupToSqlite(grp).catch(e => console.warn('[SqliteSync] updateTestGroup error:', e?.message));
  return grp;
}

export function deleteTestGroup(id: string) {
  const store = getStore();
  const idx = (store.testGroups || []).findIndex(g => g.id === id);
  if (idx === -1) throw new Error('المجموعة غير موجودة');
  if (store.testGroups) store.testGroups.splice(idx, 1);
  (store.tests || []).forEach(t => {
    if (t.groupId === id) {
      t.groupId = null;
      t.sortOrder = null;
      syncTestSpecialtyAssignmentToSqlite(t.id, t.specialtyId || null, null, null).catch(() => {});
    }
  });
  saveStoreToFile();
  deleteTestGroupFromSqlite(id).catch(e => console.warn('[SqliteSync] deleteTestGroup error:', e?.message));
  return { success: true };
}

// -------------------------------------------------------------
// Inventory & Reagents + Feature 1 (Auto-Reagent Deduction)
// -------------------------------------------------------------

export function getInitialInventoryItems(): InventoryItemRecord[] {
  const now = new Date();
  const in6Months = new Date(now.getTime() + 180 * 86400000).toISOString();
  const in15Days = new Date(now.getTime() + 15 * 86400000).toISOString();
  return [
    {
      id: 'inv-cbc-diluent',
      name: 'Mindray M-52D Diluent (محلول تخفيف CBC)',
      code: 'REAG-CBC-01',
      catalogCode: 'CBC',
      category: 'REAGENT',
      unit: 'فحص',
      quantity: 250,
      minStockLevel: 40,
      lotNumber: 'MD-2026-08',
      expiryDate: in6Months,
      onBoardStabilityDays: 60,
      supplierName: 'الوكيل الطبي المعتمد',
      costPerUnit: 500,
      isActive: true,
      createdAt: now.toISOString(),
    },
    {
      id: 'inv-glucose-kit',
      name: 'Glucose Hexokinase Reagent Kit (كاشف السكر)',
      code: 'REAG-GLU-02',
      catalogCode: 'FBS',
      category: 'REAGENT',
      unit: 'فحص',
      quantity: 180,
      minStockLevel: 30,
      lotNumber: 'RC-99412',
      expiryDate: in6Months,
      onBoardStabilityDays: 30,
      supplierName: 'Roche Diagnostics',
      costPerUnit: 450,
      isActive: true,
      createdAt: now.toISOString(),
    },
    {
      id: 'inv-urea-kit',
      name: 'Urea / BUN UV Kinetic Reagent (كاشف اليوريا)',
      code: 'REAG-UREA-03',
      catalogCode: 'UREA',
      category: 'REAGENT',
      unit: 'فحص',
      quantity: 120,
      minStockLevel: 25,
      lotNumber: 'RC-88210',
      expiryDate: in6Months,
      onBoardStabilityDays: 30,
      supplierName: 'Roche Diagnostics',
      costPerUnit: 600,
      isActive: true,
      createdAt: now.toISOString(),
    },
    {
      id: 'inv-creat-kit',
      name: 'Creatinine Jaffe Gen.2 Reagent (كاشف الكرياتينين)',
      code: 'REAG-CREA-04',
      catalogCode: 'CREAT',
      category: 'REAGENT',
      unit: 'فحص',
      quantity: 140,
      minStockLevel: 25,
      lotNumber: 'RC-77105',
      expiryDate: in6Months,
      onBoardStabilityDays: 28,
      supplierName: 'Roche Diagnostics',
      costPerUnit: 600,
      isActive: true,
      createdAt: now.toISOString(),
    },
    {
      id: 'inv-vitd-clia',
      name: '25-OH Vitamin D CLIA Kit (كاشف فيتامين د)',
      code: 'REAG-VITD-05',
      catalogCode: 'VITD',
      category: 'REAGENT',
      unit: 'فحص',
      quantity: 18,
      minStockLevel: 20,
      lotNumber: 'MG-2026-02',
      expiryDate: in15Days,
      onBoardStabilityDays: 28,
      supplierName: 'Snibe Maglumi',
      costPerUnit: 3500,
      isActive: true,
      createdAt: now.toISOString(),
    },
    {
      id: 'inv-tsh-clia',
      name: 'TSH 3rd Gen CLIA Reagent (كاشف الغدة الدرقية)',
      code: 'REAG-TSH-06',
      catalogCode: 'TSH',
      category: 'REAGENT',
      unit: 'فحص',
      quantity: 85,
      minStockLevel: 20,
      lotNumber: 'MG-2026-04',
      expiryDate: in6Months,
      onBoardStabilityDays: 28,
      supplierName: 'Snibe Maglumi',
      costPerUnit: 2500,
      isActive: true,
      createdAt: now.toISOString(),
    },
    {
      id: 'inv-edta-tubes',
      name: 'أنابيب سحب دم EDTA K3 (غطاء بنفسجي)',
      code: 'CONS-EDTA-01',
      catalogCode: null,
      category: 'CONSUMABLE',
      unit: 'أنبوب',
      quantity: 450,
      minStockLevel: 100,
      lotNumber: 'VAC-2026',
      expiryDate: in6Months,
      onBoardStabilityDays: null,
      supplierName: 'مستلزمات المختبر الحديث',
      costPerUnit: 150,
      isActive: true,
      createdAt: now.toISOString(),
    },
  ];
}

export function deductReagentsForSample(
  store: ServerStore,
  sample: SampleRecord
): { itemId: string; name: string; remainingQuantity: number; minStockLevel: number; unit: string }[] {
  if (!Array.isArray(store.inventoryItems) || !Array.isArray(sample.tests)) return [];
  if (!Array.isArray(store.inventoryTransactions)) store.inventoryTransactions = [];
  const alerts: { itemId: string; name: string; remainingQuantity: number; minStockLevel: number; unit: string }[] = [];
  const now = new Date().toISOString();

  for (const st of sample.tests) {
    const testCode = String(st.test?.code || '').trim().toUpperCase();
    const testId = String(st.testId || st.test?.id || '').trim().toUpperCase();
    if (!testCode && !testId) continue;

    const matchingItem = store.inventoryItems.find(item => {
      if (item.isActive === false) return false;
      const catCode = String(item.catalogCode || '').trim().toUpperCase();
      if (!catCode) return false;
      return catCode === testCode || catCode === testId || `T-${catCode}` === testId;
    });

    if (matchingItem) {
      matchingItem.quantity = Math.max(0, Number(matchingItem.quantity || 0) - 1);
      matchingItem.updatedAt = now;
      const tx: InventoryTransactionRecord = {
        id: `invtx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: matchingItem.id,
        type: 'OUT',
        quantity: 1,
        reason: `استهلاك تلقائي - عينة #${sample.sampleNumber} (${st.test?.code || st.test?.name || ''})`,
        sampleId: sample.id,
        createdAt: now,
      };
      store.inventoryTransactions.unshift(tx);

      if (matchingItem.quantity <= matchingItem.minStockLevel) {
        alerts.push({
          itemId: matchingItem.id,
          name: matchingItem.name,
          remainingQuantity: matchingItem.quantity,
          minStockLevel: matchingItem.minStockLevel,
          unit: matchingItem.unit,
        });
      }
    }
  }
  return alerts;
}

export function getInventoryItems(): any[] {
  const store = getStore();
  if (!Array.isArray(store.inventoryItems) || store.inventoryItems.length === 0) {
    store.inventoryItems = getInitialInventoryItems();
    saveStoreToFile();
  }
  const txs = store.inventoryTransactions || [];
  const nowMs = Date.now();
  return store.inventoryItems
    .filter(item => item.isActive !== false)
    .map(item => {
      const effectiveExp = item.calculatedStabilityExpiry || item.expiryDate || null;
      const daysUntilExpiry = effectiveExp ? Math.ceil((new Date(effectiveExp).getTime() - nowMs) / 86400000) : null;
      const expiryStatus =
        daysUntilExpiry === null
          ? 'VALID'
          : daysUntilExpiry <= 0
          ? 'EXPIRED'
          : daysUntilExpiry <= 30
          ? 'APPROACHING_EXPIRY'
          : 'VALID';
      const reorderThreshold = item.minStockLevel ?? (item as any).reorderThreshold ?? 5;
      return {
        ...item,
        reorderThreshold,
        minStockLevel: reorderThreshold,
        openVialDays: item.onBoardStabilityDays ?? (item as any).openVialDays ?? null,
        effectiveExpiry: effectiveExp,
        daysUntilExpiry,
        expiryStatus,
        supplier: item.supplierName || (item as any).supplier || '',
        transactions: txs.filter(t => t.itemId === item.id).slice(0, 10),
      };
    });
}

export function getInventoryAlerts() {
  const items = getInventoryItems();
  const expired = items.filter(i => i.expiryStatus === 'EXPIRED');
  const expiring = items.filter(i => i.expiryStatus === 'APPROACHING_EXPIRY');
  const lowStock = items.filter(i => i.quantity <= i.reorderThreshold);

  return {
    expiredCount: expired.length,
    expiringCount: expiring.length,
    expiringSoonCount: expiring.length,
    lowStockCount: lowStock.length,
    expired,
    lowStock,
    expiring,
  };
}

export function addInventoryItem(data: any): InventoryItemRecord {
  const store = getStore();
  if (!Array.isArray(store.inventoryItems)) store.inventoryItems = getInitialInventoryItems();
  if (!Array.isArray(store.inventoryTransactions)) store.inventoryTransactions = [];
  const now = new Date().toISOString();
  const initialQty = Number(data.quantity ?? 0);
  const minStock = Number(data.minStockLevel ?? data.reorderThreshold ?? 5);
  const stabDays = data.onBoardStabilityDays ?? data.openVialDays;

  const newItem: InventoryItemRecord = {
    id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: String(data.name || '').trim(),
    code: data.code ? String(data.code).trim() : null,
    catalogCode: data.catalogCode ? String(data.catalogCode).trim().toUpperCase() : null,
    category: data.category || 'REAGENT',
    unit: data.unit || 'فحص',
    quantity: initialQty,
    minStockLevel: minStock,
    lotNumber: data.lotNumber ? String(data.lotNumber).trim() : null,
    expiryDate: data.expiryDate ? new Date(data.expiryDate).toISOString() : null,
    onBoardStabilityDays: stabDays ? Number(stabDays) : null,
    supplierName: (data.supplierName || data.supplier) ? String(data.supplierName || data.supplier).trim() : null,
    costPerUnit: data.costPerUnit != null ? Number(data.costPerUnit) : null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  store.inventoryItems.unshift(newItem);
  if (initialQty > 0) {
    store.inventoryTransactions.unshift({
      id: `invtx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      itemId: newItem.id,
      type: 'IN',
      quantity: initialQty,
      reason: 'رصيد افتتاحي عند الإضافة',
      createdAt: now,
    });
  }
  saveStoreToFile();
  return newItem;
}

export function openInventoryVial(id: string): InventoryItemRecord {
  const store = getStore();
  const items = store.inventoryItems || [];
  const item = items.find(i => i.id === id);
  if (!item) throw new Error('الصنف غير موجود في المخزون');
  const now = new Date();
  let calculatedStabilityExpiry: string | null = item.calculatedStabilityExpiry || null;
  if (item.onBoardStabilityDays && item.onBoardStabilityDays > 0) {
    const stabDate = new Date(now.getTime() + item.onBoardStabilityDays * 86400000);
    if (item.expiryDate && new Date(item.expiryDate) < stabDate) {
      calculatedStabilityExpiry = item.expiryDate;
    } else {
      calculatedStabilityExpiry = stabDate.toISOString();
    }
  }
  item.openedAt = now.toISOString();
  item.calculatedStabilityExpiry = calculatedStabilityExpiry;
  item.updatedAt = now.toISOString();
  saveStoreToFile();
  return item;
}

export function updateInventoryItem(
  id: string,
  data: Partial<InventoryItemRecord> & { adjustQuantity?: number; transactionType?: 'IN' | 'OUT' | 'ADJUST' | 'WASTE'; reason?: string }
): InventoryItemRecord {
  const store = getStore();
  const items = store.inventoryItems || [];
  const item = items.find(i => i.id === id);
  if (!item) throw new Error('الصنف غير موجود في المخزون');
  if (!Array.isArray(store.inventoryTransactions)) store.inventoryTransactions = [];
  const now = new Date().toISOString();

  if (data.adjustQuantity !== undefined && data.transactionType) {
    const delta = Number(data.adjustQuantity);
    if (data.transactionType === 'IN') item.quantity += delta;
    else if (data.transactionType === 'OUT' || data.transactionType === 'WASTE') item.quantity = Math.max(0, item.quantity - Math.abs(delta));
    else item.quantity = delta;

    store.inventoryTransactions.unshift({
      id: `invtx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      itemId: item.id,
      type: data.transactionType,
      quantity: Math.abs(delta),
      reason: data.reason || 'تعديل مخزني يدوي',
      createdAt: now,
    });
  }

  if (data.name !== undefined) item.name = data.name.trim();
  if ((data as any).quantity !== undefined && data.adjustQuantity === undefined) {
    item.quantity = Math.max(0, Number((data as any).quantity));
  }
  if ((data as any).reorderThreshold !== undefined && data.minStockLevel === undefined) {
    item.minStockLevel = Number((data as any).reorderThreshold);
  }
  if (data.code !== undefined) item.code = data.code ? String(data.code).trim() : null;
  if (data.catalogCode !== undefined) item.catalogCode = data.catalogCode ? String(data.catalogCode).trim().toUpperCase() : null;
  if (data.category !== undefined) item.category = data.category;
  if (data.unit !== undefined) item.unit = data.unit;
  if (data.minStockLevel !== undefined) item.minStockLevel = Number(data.minStockLevel);
  if (data.lotNumber !== undefined) item.lotNumber = data.lotNumber;
  if (data.expiryDate !== undefined) item.expiryDate = data.expiryDate ? new Date(data.expiryDate).toISOString() : null;
  if (data.onBoardStabilityDays !== undefined) item.onBoardStabilityDays = data.onBoardStabilityDays ? Number(data.onBoardStabilityDays) : null;
  if (data.supplierName !== undefined) item.supplierName = data.supplierName;
  if (data.costPerUnit !== undefined) item.costPerUnit = data.costPerUnit != null ? Number(data.costPerUnit) : null;
  if (data.isActive !== undefined) item.isActive = Boolean(data.isActive);
  item.updatedAt = now;

  saveStoreToFile();
  return item;
}

export function deleteInventoryItem(id: string): boolean {
  const store = getStore();
  const items = store.inventoryItems || [];
  const item = items.find(i => i.id === id);
  if (!item) return false;
  item.isActive = false;
  item.updatedAt = new Date().toISOString();
  saveStoreToFile();
  return true;
}

// -------------------------------------------------------------
// Staff Management Helpers
// -------------------------------------------------------------

export function getInitialStaff(): StaffRecord[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'staff-admin-1',
      name: 'مدير المختبر الرئيسي',
      email: 'admin@lab.local',
      role: 'ADMIN',
      phone: '07700000000',
      active: true,
      createdAt: now,
    },
    {
      id: 'staff-tech-1',
      name: 'محلل مختبر أقدم',
      email: 'tech@lab.local',
      role: 'TECH',
      phone: '07800000000',
      active: true,
      createdAt: now,
    },
    {
      id: 'staff-rec-1',
      name: 'موظف الاستقبال والسحب',
      email: 'reception@lab.local',
      role: 'RECEPTION',
      phone: '07900000000',
      active: true,
      createdAt: now,
    },
  ];
}

export function getStaffList(): StaffRecord[] {
  const store = getStore();
  if (!Array.isArray(store.staff) || store.staff.length === 0) {
    store.staff = getInitialStaff();
    saveStoreToFile();
  }
  return store.staff;
}

export function addStaffMember(data: { name: string; email?: string; role?: string; phone?: string }): StaffRecord {
  const store = getStore();
  if (!Array.isArray(store.staff)) store.staff = getInitialStaff();
  const member: StaffRecord = {
    id: `staff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: data.name.trim(),
    email: (data.email || `user${Date.now()}@lab.local`).trim(),
    role: data.role || 'TECH',
    phone: data.phone?.trim() || '',
    active: true,
    createdAt: new Date().toISOString(),
  };
  store.staff.push(member);
  saveStoreToFile();
  return member;
}

export function updateStaffMember(id: string, data: Partial<StaffRecord>): StaffRecord | null {
  const store = getStore();
  if (!Array.isArray(store.staff)) store.staff = getInitialStaff();
  const idx = store.staff.findIndex(s => s.id === id);
  if (idx === -1) return null;
  store.staff[idx] = { ...store.staff[idx], ...data };
  saveStoreToFile();
  return store.staff[idx];
}

export function deleteStaffMember(id: string): boolean {
  const store = getStore();
  if (!Array.isArray(store.staff)) return false;
  const idx = store.staff.findIndex(s => s.id === id);
  if (idx === -1) return false;
  store.staff.splice(idx, 1);
  saveStoreToFile();
  return true;
}

export function updateTestSpecialty(
  testId: string,
  data: { specialtyId: string | null; groupId: string | null; sortOrder?: number | null }
) {
  const store = getStore();
  const test = (store.tests || []).find(t => t.id === testId);
  if (!test) throw new Error('الفحص غير موجود');
  test.specialtyId = data.specialtyId || null;
  test.groupId = data.groupId || null;
  test.sortOrder = data.sortOrder !== undefined ? data.sortOrder : null;
  saveStoreToFile();
  syncTestSpecialtyAssignmentToSqlite(test.id, test.specialtyId, test.groupId, test.sortOrder).catch(e =>
    console.warn('[SqliteSync] updateTestSpecialty error:', e?.message)
  );
  return test;
}

// -------------------------------------------------------------
// Standalone Web TCP Client Bridge (Fallback when Electron Desktop Bridge is not active)
// -------------------------------------------------------------
declare global {
  var __lastExternalBridgePollMs: number | undefined;
  var __webTcpClientTimer: NodeJS.Timeout | undefined;
  var __webTcpClients: Map<string, { socket: any; host: string; port: number }> | undefined;
}

export function markExternalBridgeActive(): void {
  global.__lastExternalBridgePollMs = Date.now();
  if (global.__webTcpClients && global.__webTcpClients.size > 0) {
    for (const conn of Array.from(global.__webTcpClients.values())) {
      try { conn.socket.destroy(); } catch {}
    }
    global.__webTcpClients.clear();
  }
}

function buildEmbeddedHl7Ack(hl7Message: string, ackCode: 'AA' | 'AE' = 'AA'): string {
  const firstSegment = (hl7Message || '').split(/\r\n|\r|\n/)[0] || '';
  const fields = firstSegment.split('|');
  const sendingApp = fields[2] || 'BC-30s';
  const sendingFac = fields[3] || 'Mindray';
  const msgControlId = fields[9] || '1';
  const procId = fields[10] || 'P';
  const versionId = fields[11] || '2.3.1';
  const charSet = fields[17] || 'UNICODE';
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const errCode = ackCode === 'AA' ? '0' : '207';
  return (
    `\x0bMSH|^~\\&|LIS|LAB|${sendingApp}|${sendingFac}|${ts}||ACK^R01|${msgControlId}|${procId}|${versionId}||||||${charSet}\r` +
    `MSA|${ackCode}|${msgControlId}||||${errCode}\r\x1c\r`
  );
}

function normalizeEmbeddedPayload(raw: string): string {
  const tsRe = /^\d{8,14}(?:[+-]\d{4})?$/;
  const cleaned = raw
    .replace(/\r?[\x03\x17][0-9A-Fa-f]{2}\r?\n?/g, '\n')
    .replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const out: string[] = [];
  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const astmMatch = line.match(/^(\d*)([HPORCLMQ])\|(.*)$/i);
    if (astmMatch) {
      const rec = astmMatch[2].toUpperCase();
      const parts = [rec, ...astmMatch[3].split('|')];
      if (rec === 'H') {
        if (parts.length > 13) parts[13] = '';
        for (let i = 10; i < parts.length; i++) {
          if (tsRe.test(parts[i].trim())) parts[i] = '';
        }
      } else if (rec === 'R') {
        if (parts.length > 11) parts[11] = '';
        if (parts.length > 12) parts[12] = '';
        for (let i = 11; i < parts.length; i++) {
          if (tsRe.test(parts[i].trim())) parts[i] = '';
        }
      }
      out.push(parts.join('|'));
      continue;
    }
    const prefix = line.slice(0, 4).toUpperCase();
    if (prefix === 'MSH|' || prefix === 'OBR|' || prefix === 'OBX|') {
      const parts = line.split('|');
      if (prefix === 'MSH|' && parts.length > 6) parts[6] = '';
      if (prefix === 'OBR|' && parts.length > 7) parts[7] = '';
      if (prefix === 'OBX|' && parts.length > 14) parts[14] = '';
      out.push(parts.join('|'));
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

function startEmbeddedTcpClientFallback() {
  if (
    typeof process === 'undefined' ||
    process.env.VERCEL ||
    process.env.NEXT_PHASE === 'phase-production-build' ||
    process.env.LAB_LAN_CLIENT_MODE === '1' ||
    global.__webTcpClientTimer
  ) {
    return;
  }
  if (!global.__webTcpClients) global.__webTcpClients = new Map();

  let netMod: typeof import('net') | null = null;
  let cryptoMod: typeof import('crypto') | null = null;
  try {
    netMod = require('net');
    cryptoMod = require('crypto');
  } catch {
    return;
  }

  let syncInProgress = false;

  global.__webTcpClientTimer = setInterval(async () => {
    if (syncInProgress) return;
    syncInProgress = true;
    try {
      // Yield if Electron desktop deviceBridgeService is actively polling
      if (global.__lastExternalBridgePollMs && Date.now() - global.__lastExternalBridgePollMs < 15000) {
        if (global.__webTcpClients && global.__webTcpClients.size > 0) {
          for (const conn of Array.from(global.__webTcpClients.values())) {
            try { conn.socket.destroy(); } catch {}
          }
          global.__webTcpClients.clear();
        }
        return;
      }

      if (process.env.LAB_LAN_CLIENT_MODE === '1') return;

      let deviceList: any[] = [];
      if (isSqlitePrimaryEnabled()) {
        try {
          const { listDevicesSql } = await import('./repos');
          deviceList = await listDevicesSql();
        } catch {
          deviceList = Array.isArray(global.__labStore?.devices) ? global.__labStore.devices : [];
        }
      } else {
        deviceList = Array.isArray(global.__labStore?.devices) ? global.__labStore.devices : [];
      }

      const clients = global.__webTcpClients!;
      const desired = new Map<string, { id: string; name: string; host: string; port: number; apiKey: string }>();
      const seenEndpoints = new Set<string>();

      for (const dev of deviceList) {
        if (!dev || (dev as any).active === false || (dev as any).isActive === false || dev.status === 'DISABLED') {
          continue;
        }
        const ip = (dev.ipAddress || '').trim();
        const port = Number(dev.port) || 5100;
        const isClient =
          dev.connectionType === 'TCP_CLIENT' ||
          (ip && (port === 5100 || (dev.model && String(dev.model).toUpperCase().includes('BC-30'))));
        if (isClient && ip && ip !== '0.0.0.0') {
          const endpointKey = `${ip.toLowerCase()}:${port}`;
          if (seenEndpoints.has(endpointKey)) continue;
          seenEndpoints.add(endpointKey);

          desired.set(dev.id, {
            id: dev.id,
            name: dev.name,
            host: ip,
            port,
            apiKey: dev.apiKey || dev.id,
          });
        }
      }

      for (const [devId, conn] of Array.from(clients.entries())) {
        const target = desired.get(devId);
        if (!target || target.host !== conn.host || target.port !== conn.port) {
          try { conn.socket.destroy(); } catch {}
          clients.delete(devId);
        }
      }

      for (const [devId, target] of Array.from(desired.entries())) {
        if (!clients.has(devId) && netMod) {
          const socket = new netMod.Socket();
          clients.set(devId, { socket, host: target.host, port: target.port });
          let rxBuffer = Buffer.alloc(0);
          let processingPromise: Promise<void> = Promise.resolve();

          socket.connect(target.port, target.host, () => {
            socket.setKeepAlive(true, 15000);
            socket.setNoDelay(true);
            console.log(`✅ [Web TCP Client] Connected to ${target.name} (${target.host}:${target.port})`);
          });

          socket.on('data', (chunk: Buffer) => {
            processingPromise = processingPromise
              .then(async () => {
                if (rxBuffer.length + chunk.length > 2 * 1024 * 1024) {
                  rxBuffer = Buffer.alloc(0);
                }
                rxBuffer = Buffer.concat([rxBuffer, chunk]);

                let loop = true;
                while (loop && rxBuffer.length > 0) {
                  loop = false;
                  const vtIdx = rxBuffer.indexOf(0x0b);
                  if (vtIdx !== -1) {
                    const fsIdx = rxBuffer.indexOf(0x1c, vtIdx + 1);
                    if (fsIdx !== -1) {
                      const hl7Msg = rxBuffer.toString('utf8', vtIdx + 1, fsIdx);
                      let adv = fsIdx + 1;
                      while (adv < rxBuffer.length && (rxBuffer[adv] === 0x0d || rxBuffer[adv] === 0x0a)) {
                        adv++;
                      }
                      rxBuffer = rxBuffer.subarray(adv);

                      if (isSqlitePrimaryEnabled() && cryptoMod) {
                        const dedupHash = cryptoMod
                          .createHash('sha256')
                          .update(`${target.id}:${normalizeEmbeddedPayload(hl7Msg)}`)
                          .digest('hex');

                        let inboxLogId: string | null = null;
                        let isDuplicate = false;

                        try {
                          const { ensureDbReady, processDeviceIngestSql } = await import('./repos');
                          const { withSqliteRetry } = await import('./prisma');
                          const client = await ensureDbReady();
                          const cutoff = new Date(Date.now() - 15 * 60 * 1000);

                          const existing = await withSqliteRetry(
                            () =>
                              client.deviceRawLog.findFirst({
                                where: {
                                  deviceId: target.id,
                                  dedupHash,
                                  createdAt: { gte: cutoff },
                                  status: { in: ['PENDING', 'APPLIED', 'UNMATCHED'] },
                                },
                                orderBy: { createdAt: 'desc' },
                              }),
                            'embedded-tcp-dedup'
                          );

                          if (existing) {
                            isDuplicate = true;
                            if (existing.status === 'APPLIED' && (existing.parsedCount ?? 0) > 0) {
                              const sampleM = existing.message?.match(/#(\d+)/);
                              const sampleHint = sampleM ? Number(sampleM[1]) : null;
                              const activeIncoming = await withSqliteRetry(
                                () =>
                                  client.incomingResult.count({
                                    where: {
                                      deviceId: target.id,
                                      ...(sampleHint && Number.isFinite(sampleHint) ? { sampleNumber: sampleHint } : {}),
                                      receivedAt: { gte: new Date(existing.createdAt.getTime() - 2000) },
                                    },
                                  }),
                                'embedded-tcp-incoming-check'
                              );
                              if (activeIncoming === 0) isDuplicate = false;
                            }
                          }

                          if (isDuplicate) {
                            await withSqliteRetry(
                              () =>
                                client.deviceRawLog.create({
                                  data: {
                                    deviceId: target.id,
                                    direction: 'INBOUND',
                                    protocol: 'HL7_V2',
                                    message: 'تم تجاهل حزمة مكررة خلال نافذة 15 دقيقة (DUPLICATE)',
                                    rawPayload: hl7Msg,
                                    parsedCount: 0,
                                    dedupHash,
                                    status: 'DUPLICATE',
                                    processedAt: new Date(),
                                  },
                                }),
                              'embedded-tcp-dup-log'
                            );
                            try { socket.write(buildEmbeddedHl7Ack(hl7Msg, 'AA')); } catch {}
                          } else {
                            const inbox = await withSqliteRetry(
                              () =>
                                client.deviceRawLog.create({
                                  data: {
                                    deviceId: target.id,
                                    direction: 'INBOUND',
                                    protocol: 'HL7_V2',
                                    message: 'حزمة مستلمة في صندوق الوارد (PENDING)',
                                    rawPayload: hl7Msg,
                                    parsedCount: 0,
                                    dedupHash,
                                    status: 'PENDING',
                                  },
                                }),
                              'embedded-tcp-inbox'
                            );
                            inboxLogId = inbox.id;

                            try { socket.write(buildEmbeddedHl7Ack(hl7Msg, 'AA')); } catch {}

                            const applyStartedAt = new Date();
                            const result = await processDeviceIngestSql({
                              deviceId: target.id,
                              rawPayload: hl7Msg,
                              protocol: 'HL7_V2',
                            });

                            await withSqliteRetry(
                              () =>
                                client.$transaction(async (tx) => {
                                  await tx.deviceRawLog.deleteMany({
                                    where: {
                                      deviceId: target.id,
                                      id: { not: inboxLogId! },
                                      createdAt: { gte: applyStartedAt },
                                      status: { in: ['APPLIED', 'UNMATCHED'] },
                                    },
                                  });
                                  await tx.deviceRawLog.update({
                                    where: { id: inboxLogId! },
                                    data: {
                                      status: result?.success ? 'APPLIED' : 'UNMATCHED',
                                      dedupHash,
                                      parsedCount: Number(result?.totalItems ?? 0),
                                      processedAt: new Date(),
                                    },
                                  });
                                }),
                              'embedded-tcp-reconcile'
                            ).catch(() => {});

                            if (result?.success && result.sampleNumber) {
                              broadcastEvent('RESULT', 'UPDATE', String(result.sampleNumber));
                              broadcastEvent('SAMPLE', 'UPDATE', String(result.sampleNumber));
                            }
                          }
                        } catch (inboxErr: any) {
                          if (!inboxLogId) {
                            try { socket.write(buildEmbeddedHl7Ack(hl7Msg, 'AE')); } catch {}
                          } else {
                            try {
                              const { ensureDbReady } = await import('./repos');
                              const client = await ensureDbReady();
                              await client.deviceRawLog.update({
                                where: { id: inboxLogId },
                                data: { status: 'ERROR', error: inboxErr?.message || 'Error', processedAt: new Date() },
                              });
                            } catch {}
                          }
                        }
                      } else {
                        try {
                          socket.write(buildEmbeddedHl7Ack(hl7Msg, 'AA'));
                        } catch {}
                        processDeviceIngest({
                          deviceIdOrKey: target.apiKey,
                          rawPayload: hl7Msg,
                          protocol: 'HL7_V2',
                        });
                      }

                      loop = true;
                    }
                  } else {
                    rxBuffer = Buffer.alloc(0);
                  }
                }
              })
              .catch(() => {});
          });

          socket.on('close', () => {
            const cur = clients.get(devId);
            if (cur && cur.socket === socket) clients.delete(devId);
          });

          socket.on('error', () => {
            const cur = clients.get(devId);
            if (cur && cur.socket === socket) clients.delete(devId);
            try { socket.destroy(); } catch {}
          });
        }
      }
    } catch {
    } finally {
      syncInProgress = false;
    }
  }, 6000);
  if (typeof global.__webTcpClientTimer?.unref === 'function') {
    global.__webTcpClientTimer.unref();
  }
}

startEmbeddedTcpClientFallback();



