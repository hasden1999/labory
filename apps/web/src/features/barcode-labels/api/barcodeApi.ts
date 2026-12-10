import {
  resolveBarcodeLabelDimensions,
  type BarcodeFormatMode,
  type TubeCode,
  type TubeStatus,
} from '@lab-manager/domain';
import { apiRequest } from '../../../lib/api';
import {
  printUrlDirectly,
  resolveConfiguredBarcodePrinter,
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

export function buildSampleBarcodeUrl(params: {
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
}): string {
  const dims = resolveBarcodeLabelDimensions(params.labProfile);
  const qs = new URLSearchParams();
  qs.set('widthMm', String(dims.widthMm));
  qs.set('heightMm', String(dims.heightMm));
  const resolvedOffsetX = params.offsetXMm ?? Number(params.labProfile?.barcodeOffsetXMm ?? 0);
  const resolvedOffsetY = params.offsetYMm ?? Number(params.labProfile?.barcodeOffsetYMm ?? 0);
  if (Number.isFinite(resolvedOffsetX) && resolvedOffsetX !== 0) {
    qs.set('offsetXMm', String(Math.max(-10, Math.min(10, resolvedOffsetX))));
  }
  if (Number.isFinite(resolvedOffsetY) && resolvedOffsetY !== 0) {
    qs.set('offsetYMm', String(Math.max(-10, Math.min(10, resolvedOffsetY))));
  }
  const resolvedScale = params.scale ?? Number(params.labProfile?.barcodePrintScale ?? 100);
  if (Number.isFinite(resolvedScale) && resolvedScale >= 65 && resolvedScale <= 115 && resolvedScale !== 100) {
    qs.set('scale', String(Math.round(resolvedScale)));
  }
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

export async function printSampleBarcodeLabels(params: {
  sampleId: string;
  tubeId?: string;
  tubeIds?: string[];
  copies?: number;
  extraOnly?: boolean;
  includeExtra?: boolean;
  labProfile?: any;
  silent?: boolean;
}): Promise<DirectPrintResult> {
  const dims = resolveBarcodeLabelDimensions(params.labProfile);
  const deviceName = resolveConfiguredBarcodePrinter(params.labProfile);
  const url = buildSampleBarcodeUrl({
    sampleId: params.sampleId,
    tubeId: params.tubeId,
    tubeIds: params.tubeIds,
    copies: params.copies,
    extraOnly: params.extraOnly,
    includeExtra: params.includeExtra,
    trackPrint: !params.extraOnly,
    labProfile: params.labProfile,
  });

  // Outside Electron desktop (standard LAN web browser), hidden-iframe window.print()
  // blocks the browser main thread for 60s+. Open the clean preview/print tab instead.
  if (!isElectronSilentPrinterAvailable() && typeof window !== 'undefined') {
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

  return printUrlDirectly(url, {
    isBarcode: true,
    silent: params.silent ?? true,
    deviceName,
    pageSizeMm: { width: dims.widthMm, height: dims.heightMm },
  });
}

export async function printBarcodeTestLabel(params: {
  labProfile?: any;
  widthMm?: number;
  heightMm?: number;
  offsetXMm?: number;
  offsetYMm?: number;
  scale?: number;
  format?: BarcodeFormatMode;
  deviceName?: string;
  silent?: boolean;
}): Promise<DirectPrintResult> {
  const dims = resolveBarcodeLabelDimensions(params.labProfile);
  const widthMm = params.widthMm ?? dims.widthMm;
  const heightMm = params.heightMm ?? dims.heightMm;
  const offsetXMm = params.offsetXMm ?? Number(params.labProfile?.barcodeOffsetXMm || 0);
  const offsetYMm = params.offsetYMm ?? Number(params.labProfile?.barcodeOffsetYMm || 0);
  const scale = Math.max(
    65,
    Math.min(115, Math.round(Number(params.scale ?? params.labProfile?.barcodePrintScale ?? 100) || 100))
  );
  const format = params.format ?? params.labProfile?.barcodeFormat ?? 'SHORT_DASH';
  const deviceName =
    params.deviceName !== undefined
      ? params.deviceName
      : resolveConfiguredBarcodePrinter(params.labProfile);

  const qs = new URLSearchParams({
    widthMm: String(widthMm),
    heightMm: String(heightMm),
    offsetXMm: String(offsetXMm),
    offsetYMm: String(offsetYMm),
    scale: String(scale),
    format: String(format),
  });

  const testUrl = `/api/barcode/test-label?${qs.toString()}`;
  if (!isElectronSilentPrinterAvailable() && typeof window !== 'undefined') {
    const popup = window.open(testUrl, '_blank', 'noopener,noreferrer');
    return popup
      ? { success: true, mode: 'browser-fallback' }
      : { success: false, mode: 'browser-fallback', error: 'تعذر فتح نافذة ملصق المعايرة' };
  }

  return printUrlDirectly(testUrl, {
    isBarcode: true,
    silent: params.silent ?? true,
    deviceName,
    pageSizeMm: { width: widthMm, height: heightMm },
  });
}
