import {
  type BarcodeFormatMode,
  type TubeCode,
  type TubeStatus,
} from '@lab-manager/domain';
import { apiRequest } from '../../../lib/api';
import {
  DEFAULT_BARCODE_ADVANCED_CONFIG,
  resolveEffectiveBarcodeProfile,
  type BarcodeBarHeightMode,
  type BarcodeDriverMode,
  type BarcodeLayoutStyle,
  type BarcodePrintMode,
  type BarcodeQuietZoneMode,
  type BarcodeRotationDeg,
  type BarcodeTimeFormat,
  type BarcodeTubeTagLang,
} from '../../../lib/barcodeConfig';
import {
  getWorkstationId,
  printUrlDirectly,
  type DirectPrintResult,
} from '../../../lib/printHelper';

export interface TubeTestRef {
  sampleTestId?: string;
  testId?: string;
  code: string;
  name: string;
}

export interface SampleTubeItem {
  id: string;
  sampleId: string;
  sampleNumber?: number;
  tubeSequence: number;
  barcode: string;
  printBarcode: string;
  tubeCode: TubeCode;
  tubeLabel: string;
  capColorAr: string;
  capColorEn: string;
  shortTagAr: string;
  shortTagEn: string;
  departmentName: string;
  colorHex: string;
  bgTint: string;
  isContainer: boolean;
  handlingNoteAr?: string;
  tests: TubeTestRef[];
  status: TubeStatus;
  collectedAt: string | null;
  collectedBy: string | null;
  receivedAt: string | null;
  receivedBy: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  rejectionReason: string | null;
  isRecollection: boolean;
  parentTubeId: string | null;
  printCount: number;
  lastPrintedAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SampleTubesResponse {
  sampleId: string;
  sampleNumber: number;
  isUrgent: boolean;
  patient: {
    id: string;
    name: string;
    age: number | null;
    ageMonths?: number | null;
    ageDays?: number | null;
    gender: string | null;
    phone: string | null;
  } | null;
  tubes: SampleTubeItem[];
}

export interface PhlebotomyQueueItem {
  sampleId: string;
  sampleNumber: number;
  createdAt: string;
  isUrgent: boolean;
  sampleStatus: string;
  patient: {
    id: string;
    name: string;
    age: number | null;
    ageMonths?: number | null;
    ageDays?: number | null;
    gender: string | null;
    phone: string | null;
  };
  tubes: SampleTubeItem[];
  pendingCount: number;
  collectedCount: number;
  receivedCount: number;
  rejectedCount: number;
}

export interface PhlebotomyQueueResponse {
  items: PhlebotomyQueueItem[];
  stats: {
    totalSamples: number;
    pendingSamples: number;
    collectedSamples: number;
    totalPendingTubes: number;
    urgentPendingSamples: number;
  };
}

export interface TubeLookupResponse {
  matchedBy: 'EXACT_TUBE_BARCODE' | 'SAMPLE_NUMBER_FALLBACK';
  tube: SampleTubeItem | null;
  allTubes: SampleTubeItem[];
  sample: {
    id: string;
    sampleNumber: number;
    status: string;
    isUrgent: boolean;
    createdAt: string;
    patient: {
      id: string;
      name: string;
      age: number | null;
      ageMonths?: number | null;
      ageDays?: number | null;
      gender: string | null;
      phone: string | null;
    } | null;
    testsCount: number;
  };
}

export interface BarcodeVisualOverrideParams {
  rotationDeg?: BarcodeRotationDeg;
  driverMode?: BarcodeDriverMode;
  printMode?: BarcodePrintMode;
  layoutStyle?: BarcodeLayoutStyle;
  barHeightMode?: BarcodeBarHeightMode;
  quietZoneMode?: BarcodeQuietZoneMode;
  highContrast?: boolean;
  fontScale?: number;
  showHumanText?: boolean;
  tubeTagLang?: BarcodeTubeTagLang;
  timeFormat?: BarcodeTimeFormat;
}

export async function fetchSampleTubes(sampleId: string): Promise<SampleTubesResponse> {
  return apiRequest(`/samples/${encodeURIComponent(sampleId)}/tubes`);
}

export async function collectAllSampleTubes(
  sampleId: string,
  actorName?: string
): Promise<{ success: boolean; tubes: SampleTubeItem[] }> {
  return apiRequest(`/samples/${encodeURIComponent(sampleId)}/tubes`, 'POST', {
    action: 'COLLECT_ALL',
    actorName,
  });
}

export async function createAliquotTube(
  sampleId: string,
  payload: {
    tubeCode?: TubeCode;
    departmentName?: string;
    notes?: string;
    parentTubeId?: string;
    tests?: TubeTestRef[];
  }
): Promise<{ success: boolean; tube: SampleTubeItem }> {
  return apiRequest(`/samples/${encodeURIComponent(sampleId)}/tubes`, 'POST', {
    action: 'ADD_ALIQUOT',
    ...payload,
  });
}

export async function updateTubeStatus(
  tubeId: string,
  payload: {
    action: 'COLLECT' | 'RECEIVE' | 'IN_ANALYSIS' | 'REJECT' | 'RESET' | 'NOTE';
    actorName?: string;
    rejectionReason?: string;
    notes?: string;
    createRecollection?: boolean;
  }
): Promise<{ success: boolean; tube: SampleTubeItem; recollectionTube: SampleTubeItem | null }> {
  return apiRequest(`/tubes/${encodeURIComponent(tubeId)}`, 'PATCH', payload);
}

export async function lookupTubeByBarcode(barcode: string): Promise<TubeLookupResponse> {
  return apiRequest(`/tubes/lookup?barcode=${encodeURIComponent(barcode)}`);
}

export async function scanTubeAction(
  barcode: string,
  action: 'RECEIVE' | 'COLLECT' | 'IN_ANALYSIS' = 'RECEIVE',
  actorName?: string
): Promise<{
  success: boolean;
  tube: SampleTubeItem;
  sample: { id: string; sampleNumber: number; patientName: string };
}> {
  return apiRequest('/tubes/lookup', 'POST', { barcode, action, actorName });
}

export async function fetchPhlebotomyQueue(params?: {
  dateFilter?: 'today' | 'week' | 'all';
  status?: 'PENDING' | 'COLLECTED' | 'ALL';
  query?: string;
  limit?: number;
}): Promise<PhlebotomyQueueResponse> {
  const qs = new URLSearchParams();
  if (params?.dateFilter) qs.set('dateFilter', params.dateFilter);
  if (params?.status) qs.set('status', params.status);
  if (params?.query) qs.set('query', params.query);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiRequest(`/tubes/queue${suffix}`);
}

function appendAdvancedBarcodeQueryParams(
  qs: URLSearchParams,
  effective: ReturnType<typeof resolveEffectiveBarcodeProfile>,
  overrides?: BarcodeVisualOverrideParams,
  includeAllExplicit = false
): void {
  const rotation = overrides?.rotationDeg ?? effective.barcodeRotationDeg;
  const driverMode = overrides?.driverMode ?? effective.barcodeDriverMode;
  const layoutStyle = overrides?.layoutStyle ?? effective.barcodeLayoutStyle;
  const barHeightMode = overrides?.barHeightMode ?? effective.barcodeBarHeightMode;
  const quietZoneMode = overrides?.quietZoneMode ?? effective.barcodeQuietZoneMode;
  const highContrast = overrides?.highContrast ?? effective.barcodeHighContrast;
  const fontScale = overrides?.fontScale ?? effective.barcodeFontScale;
  const showHumanText = overrides?.showHumanText ?? effective.barcodeShowHumanText;
  const tubeTagLang = overrides?.tubeTagLang ?? effective.barcodeTubeTagLang;
  const timeFormat = overrides?.timeFormat ?? effective.barcodeTimeFormat;

  const alwaysEmitLocal = includeAllExplicit || effective.barcodeLocalOverrideEnabled;

  if (alwaysEmitLocal || rotation !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeRotationDeg) {
    qs.set('rotation', String(rotation));
  }
  if (alwaysEmitLocal || driverMode !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeDriverMode) {
    qs.set('driverMode', driverMode);
  }
  if (includeAllExplicit || layoutStyle !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeLayoutStyle) {
    qs.set('layout', layoutStyle);
  }
  if (includeAllExplicit || barHeightMode !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeBarHeightMode) {
    qs.set('barHeight', barHeightMode);
  }
  if (includeAllExplicit || quietZoneMode !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeQuietZoneMode) {
    qs.set('quietZone', quietZoneMode);
  }
  if (includeAllExplicit || highContrast !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeHighContrast) {
    qs.set('highContrast', highContrast ? '1' : '0');
  }
  if (includeAllExplicit || fontScale !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeFontScale) {
    qs.set('fontScale', String(fontScale));
  }
  if (includeAllExplicit || showHumanText !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeShowHumanText) {
    qs.set('showHumanText', showHumanText ? '1' : '0');
  }
  if (includeAllExplicit || tubeTagLang !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeTubeTagLang) {
    qs.set('tubeTagLang', tubeTagLang);
  }
  if (includeAllExplicit || timeFormat !== DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeTimeFormat) {
    qs.set('timeFormat', timeFormat);
  }
}

export function buildSampleBarcodeUrl(
  params: {
    sampleId: string;
    tubeId?: string;
    tubeIds?: string[];
    copies?: number;
    offsetXMm?: number;
    offsetYMm?: number;
    scale?: number;
    trackPrint?: boolean;
    extraOnly?: boolean;
    includeExtra?: boolean;
    labProfile?: any;
  } & BarcodeVisualOverrideParams
): string {
  const effective = resolveEffectiveBarcodeProfile(params.labProfile, getWorkstationId());
  const qs = new URLSearchParams();
  qs.set('widthMm', String(effective.barcodeLabelWidthMm));
  qs.set('heightMm', String(effective.barcodeLabelHeightMm));
  const resolvedOffsetX = params.offsetXMm ?? effective.barcodeOffsetXMm;
  const resolvedOffsetY = params.offsetYMm ?? effective.barcodeOffsetYMm;
  if (Number.isFinite(resolvedOffsetX) && (resolvedOffsetX !== 0 || effective.barcodeLocalOverrideEnabled)) {
    qs.set('offsetXMm', String(Math.max(-10, Math.min(10, resolvedOffsetX))));
  }
  if (Number.isFinite(resolvedOffsetY) && (resolvedOffsetY !== 0 || effective.barcodeLocalOverrideEnabled)) {
    qs.set('offsetYMm', String(Math.max(-10, Math.min(10, resolvedOffsetY))));
  }
  const resolvedScale = params.scale ?? effective.barcodePrintScale;
  if (
    Number.isFinite(resolvedScale) &&
    resolvedScale >= 65 &&
    resolvedScale <= 115 &&
    (resolvedScale !== 100 || effective.barcodeLocalOverrideEnabled)
  ) {
    qs.set('scale', String(Math.round(resolvedScale)));
  }
  appendAdvancedBarcodeQueryParams(qs, effective, params, false);
  if (params.tubeId) qs.set('tubeId', params.tubeId);
  if (params.tubeIds && params.tubeIds.length > 0) qs.set('tubeIds', params.tubeIds.join(','));
  if (params.copies && params.copies >= 1) qs.set('copies', String(params.copies));
  if (params.extraOnly) qs.set('extraOnly', '1');
  if (params.includeExtra !== undefined) qs.set('includeExtra', params.includeExtra ? '1' : '0');
  if (params.trackPrint !== false && !params.extraOnly) qs.set('trackPrint', '1');
  return `/api/samples/${encodeURIComponent(params.sampleId)}/barcode?${qs.toString()}`;
}

function isElectronSilentPrinterAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as any).electronDesktop && typeof (window as any).electronDesktop.printDocument === 'function')
  );
}

export async function printSampleBarcodeLabels(
  params: {
    sampleId: string;
    tubeId?: string;
    tubeIds?: string[];
    copies?: number;
    extraOnly?: boolean;
    includeExtra?: boolean;
    labProfile?: any;
    silent?: boolean;
  } & BarcodeVisualOverrideParams
): Promise<DirectPrintResult> {
  const effective = resolveEffectiveBarcodeProfile(params.labProfile, getWorkstationId());
  const resolvedPrintMode: BarcodePrintMode = params.printMode ?? effective.barcodePrintMode;
  const resolvedDriverMode: BarcodeDriverMode = params.driverMode ?? effective.barcodeDriverMode;
  const resolvedRotation: BarcodeRotationDeg = params.rotationDeg ?? effective.barcodeRotationDeg;
  const deviceName = effective.barcodePrinterName;
  const url = buildSampleBarcodeUrl({
    sampleId: params.sampleId,
    tubeId: params.tubeId,
    tubeIds: params.tubeIds,
    copies: params.copies,
    extraOnly: params.extraOnly,
    includeExtra: params.includeExtra,
    trackPrint: !params.extraOnly,
    labProfile: params.labProfile,
    rotationDeg: resolvedRotation,
    driverMode: resolvedDriverMode,
    printMode: resolvedPrintMode,
    layoutStyle: params.layoutStyle,
    barHeightMode: params.barHeightMode,
    quietZoneMode: params.quietZoneMode,
    highContrast: params.highContrast,
    fontScale: params.fontScale,
    showHumanText: params.showHumanText,
    tubeTagLang: params.tubeTagLang,
    timeFormat: params.timeFormat,
  });

  // Outside Electron desktop (standard LAN web browser) or when Preview Tab mode is configured,
  // open the clean preview/print tab instead of silent printing.
  if (
    (resolvedPrintMode === 'PREVIEW_TAB' || !isElectronSilentPrinterAvailable()) &&
    typeof window !== 'undefined'
  ) {
    const popup = window.open(url, '_blank', 'noopener,noreferrer');
    if (popup) {
      return { success: true, mode: 'browser-fallback' };
    }
    return {
      success: false,
      mode: 'browser-fallback',
      error: 'يرجى السماح بالنوافذ المنبثقة لفتح معاينة طباعة الباركود',
    };
  }

  const effectiveSilent =
    resolvedPrintMode === 'SYSTEM_DIALOG' ? false : params.silent ?? true;

  return printUrlDirectly(url, {
    isBarcode: true,
    silent: effectiveSilent,
    deviceName,
    pageSizeMm: { width: effective.barcodeLabelWidthMm, height: effective.barcodeLabelHeightMm },
    barcodeDriverMode: resolvedDriverMode,
    barcodeRotationDeg: resolvedRotation,
  });
}

export function buildBarcodeTestLabelUrl(
  params: {
    labProfile?: any;
    widthMm?: number;
    heightMm?: number;
    offsetXMm?: number;
    offsetYMm?: number;
    scale?: number;
    format?: BarcodeFormatMode;
  } & BarcodeVisualOverrideParams
): string {
  const effective = resolveEffectiveBarcodeProfile(params.labProfile, getWorkstationId());
  const widthMm = params.widthMm ?? effective.barcodeLabelWidthMm;
  const heightMm = params.heightMm ?? effective.barcodeLabelHeightMm;
  const offsetXMm = params.offsetXMm ?? effective.barcodeOffsetXMm;
  const offsetYMm = params.offsetYMm ?? effective.barcodeOffsetYMm;
  const scale = Math.max(
    65,
    Math.min(115, Math.round(Number(params.scale ?? effective.barcodePrintScale) || 100))
  );
  const format = params.format ?? params.labProfile?.barcodeFormat ?? 'SHORT_DASH';

  const qs = new URLSearchParams({
    widthMm: String(widthMm),
    heightMm: String(heightMm),
    offsetXMm: String(offsetXMm),
    offsetYMm: String(offsetYMm),
    scale: String(scale),
    format: String(format),
  });
  appendAdvancedBarcodeQueryParams(qs, effective, params, true);
  return `/api/barcode/test-label?${qs.toString()}`;
}

export async function printBarcodeTestLabel(
  params: {
    labProfile?: any;
    widthMm?: number;
    heightMm?: number;
    offsetXMm?: number;
    offsetYMm?: number;
    scale?: number;
    format?: BarcodeFormatMode;
    deviceName?: string;
    silent?: boolean;
  } & BarcodeVisualOverrideParams
): Promise<DirectPrintResult> {
  const effective = resolveEffectiveBarcodeProfile(params.labProfile, getWorkstationId());
  const widthMm = params.widthMm ?? effective.barcodeLabelWidthMm;
  const heightMm = params.heightMm ?? effective.barcodeLabelHeightMm;
  const resolvedDriverMode: BarcodeDriverMode = params.driverMode ?? effective.barcodeDriverMode;
  const resolvedRotation: BarcodeRotationDeg = params.rotationDeg ?? effective.barcodeRotationDeg;
  const resolvedPrintMode: BarcodePrintMode = params.printMode ?? effective.barcodePrintMode;
  const deviceName =
    params.deviceName !== undefined ? params.deviceName : effective.barcodePrinterName;

  const testUrl = buildBarcodeTestLabelUrl(params);

  // Explicit `silent === false` forces the OS system dialog directly when Electron is available.
  const forceSystemDialog = params.silent === false;
  if (
    ((!forceSystemDialog && resolvedPrintMode === 'PREVIEW_TAB') ||
      !isElectronSilentPrinterAvailable()) &&
    typeof window !== 'undefined'
  ) {
    const popup = window.open(testUrl, '_blank', 'noopener,noreferrer');
    return popup
      ? { success: true, mode: 'browser-fallback' }
      : { success: false, mode: 'browser-fallback', error: 'تعذر فتح نافذة ملصق المعايرة' };
  }

  const effectiveSilent = forceSystemDialog
    ? false
    : resolvedPrintMode === 'SYSTEM_DIALOG'
      ? false
      : params.silent ?? true;

  return printUrlDirectly(testUrl, {
    isBarcode: true,
    silent: effectiveSilent,
    deviceName,
    pageSizeMm: { width: widthMm, height: heightMm },
    barcodeDriverMode: resolvedDriverMode,
    barcodeRotationDeg: resolvedRotation,
  });
}
