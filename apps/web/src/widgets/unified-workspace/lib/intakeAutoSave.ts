/**
 * Intake Auto-Save Helpers & Navigation Flush Coordinator
 * FSD Layer: widgets/unified-workspace/lib/intakeAutoSave.ts
 */

import {
  UnifiedCartItem,
  UnifiedInvoiceState,
  UnifiedPatientState,
  UnifiedResultItem,
} from '../model/types';
import {
  serializeSampleClinicalContext,
  type SampleClinicalContext,
} from '@lab-manager/domain';

export type IntakeAutoSaveReason = 'debounce' | 'new-patient' | 'navigation' | 'unload';

export type IntakeAutoSaveAction =
  | 'NONE'
  | 'SAVE_PATIENT_CREATE'
  | 'SAVE_PATIENT_UPDATE'
  | 'SAVE_SAMPLE_CREATE'
  | 'SAVE_SAMPLE_LIVE_SYNC'
  | 'SAVE_SAMPLE_SYNC'
  | 'NEEDS_NAME_WARNING';

export interface IntakeFlushResult {
  saved: boolean;
  kind: 'none' | 'patient' | 'sample' | 'warning' | 'error';
  patientId?: string | null;
  sampleId?: string | null;
  sampleNumber?: string | number | null;
  errorMessage?: string;
}

export type IntakeFlushHandler = (reason: IntakeAutoSaveReason) => Promise<IntakeFlushResult>;
export type IntakePendingChecker = () => boolean;

let _registeredFlushHandler: IntakeFlushHandler | null = null;
let _registeredPendingChecker: IntakePendingChecker | null = null;

export function registerIntakeAutoSaveFlush(
  handler: IntakeFlushHandler,
  hasPendingChecker?: IntakePendingChecker
): () => void {
  _registeredFlushHandler = handler;
  _registeredPendingChecker = hasPendingChecker ?? null;
  return () => {
    if (_registeredFlushHandler === handler) {
      _registeredFlushHandler = null;
      _registeredPendingChecker = null;
    }
  };
}

export function hasRegisteredIntakeFlush(): boolean {
  return _registeredFlushHandler !== null;
}

export function hasPendingIntakeChanges(): boolean {
  if (!_registeredFlushHandler) return false;
  if (!_registeredPendingChecker) return true;
  try {
    return Boolean(_registeredPendingChecker());
  } catch {
    return true;
  }
}

export const LAST_SAVED_SAMPLE_STORAGE_KEY = 'labryo_last_saved_sample_id_v1';

interface LastSavedSampleRecord {
  sampleId: string;
  recordedAt: number;
}

let _inMemoryLastSavedSample: LastSavedSampleRecord | null = null;

/**
 * Records the most recently saved/created sample ID from reception so that
 * navigating to `/patients` immediately highlights that exact patient/sample
 * instead of retaining a stale cached selection from an earlier visit.
 */
export function recordLastSavedSampleId(sampleId: string | null | undefined, nowMs = Date.now()): void {
  const clean = String(sampleId ?? '').trim();
  if (!clean) return;
  const record: LastSavedSampleRecord = { sampleId: clean, recordedAt: nowMs };
  _inMemoryLastSavedSample = record;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(LAST_SAVED_SAMPLE_STORAGE_KEY, JSON.stringify(record));
    }
  } catch {
    // Ignore storage quota/privacy mode errors; in-memory fallback remains active
  }
}

function readLastSavedSampleRecord(): LastSavedSampleRecord | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(LAST_SAVED_SAMPLE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.sampleId === 'string' && parsed.sampleId.trim()) {
          return {
            sampleId: parsed.sampleId.trim(),
            recordedAt: Number(parsed.recordedAt) || 0,
          };
        }
      }
    }
  } catch {
    // Fallback to in-memory record
  }
  return _inMemoryLastSavedSample;
}

export function clearLastSavedSampleId(): void {
  _inMemoryLastSavedSample = null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(LAST_SAVED_SAMPLE_STORAGE_KEY);
    }
  } catch {}
}

export function peekLastSavedSampleId(maxAgeMs = 15 * 60 * 1000, nowMs = Date.now()): string | null {
  const rec = readLastSavedSampleRecord();
  if (!rec || !rec.sampleId) return null;
  if (maxAgeMs > 0 && rec.recordedAt > 0 && nowMs - rec.recordedAt > maxAgeMs) {
    clearLastSavedSampleId();
    return null;
  }
  return rec.sampleId;
}

export function consumeLastSavedSampleId(maxAgeMs = 15 * 60 * 1000, nowMs = Date.now()): string | null {
  const id = peekLastSavedSampleId(maxAgeMs, nowMs);
  if (id) {
    clearLastSavedSampleId();
  }
  return id;
}

export interface ResolvePatientsLogSelectionInput {
  sampleIds: string[];
  prevSelectedId: string | null;
  explicitTargetId: string | null;
  isInitialMountLoad: boolean;
  hasUserExplicitSelection: boolean;
  page: number;
  hasSearchQuery: boolean;
  previousSnapshotTopId?: string | null;
}

/**
 * Pure selection resolver for `/patients`:
 * 1. Explicit URL/just-saved sample target always wins.
 * 2. On fresh entry to `/patients` (before the user clicks a specific row) on page 1 without search,
 *    always highlight the latest registered patient (`sampleIds[0]`) instead of keeping a stale
 *    snapshot selection (which would otherwise land on the 2nd patient after a new registration).
 * 3. While staying on `/patients` and browsing manually, preserve the user's chosen row if present.
 * 4. Fallback to `sampleIds[0]`.
 */
export function resolvePatientsLogSelectedSampleId(
  input: ResolvePatientsLogSelectionInput
): string | null {
  const {
    sampleIds,
    prevSelectedId,
    explicitTargetId,
    isInitialMountLoad,
    hasUserExplicitSelection,
    page,
    hasSearchQuery,
    previousSnapshotTopId,
  } = input;

  if (explicitTargetId) {
    return explicitTargetId;
  }

  if (sampleIds.length === 0) {
    return null;
  }

  const topId = sampleIds[0];

  if (isInitialMountLoad && !hasUserExplicitSelection && page === 1 && !hasSearchQuery) {
    return topId;
  }

  if (
    !hasUserExplicitSelection &&
    page === 1 &&
    !hasSearchQuery &&
    previousSnapshotTopId &&
    topId !== previousSnapshotTopId
  ) {
    return topId;
  }

  if (prevSelectedId && sampleIds.includes(prevSelectedId)) {
    return prevSelectedId;
  }

  return topId;
}

export async function flushIntakeBeforeNavigation(timeoutMs = 8000): Promise<IntakeFlushResult> {
  const handler = _registeredFlushHandler;
  if (!handler) {
    return { saved: false, kind: 'none' };
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const flushPromise = handler('navigation');
    const timeoutPromise = new Promise<IntakeFlushResult>((resolve) => {
      timer = setTimeout(() => {
        resolve({ saved: false, kind: 'error', errorMessage: 'timeout' });
      }, timeoutMs);
    });
    return await Promise.race([flushPromise, timeoutPromise]);
  } catch (err: any) {
    return {
      saved: false,
      kind: 'error',
      errorMessage: err?.message || 'flush-failed',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function computePatientProfileFingerprint(patient: UnifiedPatientState): string {
  return JSON.stringify({
    name: String(patient.name || '').trim(),
    phone: String(patient.phone || '').trim(),
    gender: patient.gender || '',
    ageYears: patient.ageYears === '' ? '' : Number(patient.ageYears),
    ageMonths: patient.ageMonths === '' ? '' : Number(patient.ageMonths),
    ageDays: patient.ageDays === '' ? '' : Number(patient.ageDays),
    birthDate: String(patient.birthDate || '').trim(),
    birthDateEstimated: Boolean(patient.birthDateEstimated),
    doctorId: patient.doctorId || '',
    doctorName: String(patient.doctorName || '').trim(),
    companyName: String(patient.companyName || '').trim(),
    notes: String(patient.notes || '').trim(),
  });
}

export function computeResultsFingerprint(
  selectedTests: UnifiedCartItem[],
  results: Record<string, UnifiedResultItem>,
  clinicalContext?: SampleClinicalContext | null
): string {
  const entries = selectedTests.map((t) => {
    const r = results[t.id];
    return {
      id: String(t.id),
      v: r ? String(r.value ?? '').trim() : '',
      s: r ? String(r.status || 'NONE') : 'NONE',
      ...(r?.manualFlagOverride && r.manualFlagOverride !== 'AUTO' ? { f: r.manualFlagOverride } : {}),
    };
  });
  const serializedCtx = serializeSampleClinicalContext(clinicalContext);
  if (serializedCtx) {
    return JSON.stringify({ entries, clinicalContextJson: serializedCtx });
  }
  return JSON.stringify(entries);
}

export function computeSampleSyncFingerprint(params: {
  patient: UnifiedPatientState;
  selectedTests: UnifiedCartItem[];
  results: Record<string, UnifiedResultItem>;
  invoice: UnifiedInvoiceState;
  clinicalContext?: SampleClinicalContext | null;
}): string {
  const { patient, selectedTests, results, invoice, clinicalContext } = params;
  return JSON.stringify({
    patient: computePatientProfileFingerprint(patient),
    isUrgent: Boolean(patient.isUrgent),
    clinicalContextJson: serializeSampleClinicalContext(clinicalContext) || '',
    tests: selectedTests.map((t) => ({
      id: String(t.id),
      price: Number(t.price) || 0,
      autoIncludedBy: t.autoIncludedBy || '',
    })),
    results: computeResultsFingerprint(selectedTests, results, clinicalContext),
    discountAmount: Number(invoice.discountAmount) || 0,
    discountPercent: Number(invoice.discountPercent) || 0,
    paidAmount: Number(invoice.paidAmount) || 0,
    paymentMethod: invoice.paymentMethod || 'CASH',
  });
}

export function buildPatientApiPayload(
  patient: UnifiedPatientState,
  doctors?: Array<{ id?: string; name?: string }>
): Record<string, any> {
  const matchedDoc =
    patient.doctorId && Array.isArray(doctors)
      ? doctors.find((d) => String(d.id) === String(patient.doctorId))
      : undefined;

  return {
    name: patient.name.trim(),
    phone: patient.phone.trim() || undefined,
    age: typeof patient.ageYears === 'number' ? patient.ageYears : undefined,
    ageMonths: typeof patient.ageMonths === 'number' ? patient.ageMonths : undefined,
    ageDays: typeof patient.ageDays === 'number' ? patient.ageDays : undefined,
    birthDate: patient.birthDate || undefined,
    birthDateEstimated: patient.birthDateEstimated,
    gender: patient.gender || undefined,
    referringDoctorId: patient.doctorId || undefined,
    referringDoctorName: patient.doctorName || matchedDoc?.name || undefined,
    companyName: patient.companyName || undefined,
    notes: patient.notes.trim() || undefined,
  };
}

export function buildSampleCreatePayload(
  patient: UnifiedPatientState,
  selectedTests: UnifiedCartItem[],
  invoice: UnifiedInvoiceState,
  doctors?: Array<{ id?: string; name?: string }>,
  clinicalContext?: SampleClinicalContext | null
): Record<string, any> {
  const matchedDoc =
    patient.doctorId && Array.isArray(doctors)
      ? doctors.find((d) => String(d.id) === String(patient.doctorId))
      : undefined;
  const serializedCtx = serializeSampleClinicalContext(clinicalContext);

  return {
    patientId: patient.id || undefined,
    patientName: patient.name.trim(),
    patientPhone: patient.phone.trim() || undefined,
    patientGender: patient.gender || undefined,
    patientAge: typeof patient.ageYears === 'number' ? String(patient.ageYears) : undefined,
    patientAgeMonths: typeof patient.ageMonths === 'number' ? String(patient.ageMonths) : undefined,
    patientAgeDays: typeof patient.ageDays === 'number' ? String(patient.ageDays) : undefined,
    patientBirthDate: patient.birthDate || undefined,
    patientBirthDateEstimated: patient.birthDateEstimated,
    doctorId: patient.doctorId || undefined,
    referringDoctorName: patient.doctorName || matchedDoc?.name || undefined,
    companyName: patient.companyName || undefined,
    isUrgent: patient.isUrgent,
    tests: selectedTests.map((t) => t.id),
    testIds: selectedTests.map((t) => t.id),
    discount: invoice.discountAmount || 0,
    discountPercent: invoice.discountPercent || 0,
    priceTotal: invoice.grossTotal,
    paidAmount: invoice.paidAmount,
    remainingAmount: invoice.remainingBalance,
    paymentMethod: invoice.paymentMethod,
    notes: patient.notes.trim() || undefined,
    ...(serializedCtx ? { clinicalContextJson: serializedCtx, clinicalContext: clinicalContext || undefined } : {}),
  };
}

export interface EvaluateIntakeAutoSaveInput {
  patient: UnifiedPatientState;
  selectedTests: UnifiedCartItem[];
  savedSampleId: string | null;
  lastSavedPatientFp: string | null;
  lastSavedResultsFp: string | null;
  lastSavedSampleFp: string | null;
  currentPatientFp: string;
  currentResultsFp: string;
  currentSampleFp: string;
  reason: IntakeAutoSaveReason;
}

export function evaluateIntakeAutoSaveAction(
  input: EvaluateIntakeAutoSaveInput
): IntakeAutoSaveAction {
  const {
    patient,
    selectedTests,
    savedSampleId,
    lastSavedPatientFp,
    lastSavedResultsFp,
    lastSavedSampleFp,
    currentPatientFp,
    currentResultsFp,
    currentSampleFp,
    reason,
  } = input;

  const trimmedName = String(patient.name || '').trim();
  const hasName = trimmedName.length > 0;
  const hasAge = Boolean(
    patient.ageYears !== '' ||
      patient.ageMonths !== '' ||
      patient.ageDays !== '' ||
      patient.birthDate
  );
  const hasSex = patient.gender === 'MALE' || patient.gender === 'FEMALE';
  const hasTests = selectedTests.length > 0;
  const patientDirty = currentPatientFp !== lastSavedPatientFp;
  const resultsDirty = currentResultsFp !== lastSavedResultsFp;
  const sampleDirty = currentSampleFp !== lastSavedSampleFp;

  if (!hasName) {
    if (reason === 'new-patient' && hasTests) {
      return 'NEEDS_NAME_WARNING';
    }
    return 'NONE';
  }

  if (savedSampleId) {
    if (reason === 'debounce') {
      if (patientDirty || resultsDirty) {
        return 'SAVE_SAMPLE_LIVE_SYNC';
      }
      return 'NONE';
    }
    if (sampleDirty || patientDirty || resultsDirty) {
      return 'SAVE_SAMPLE_SYNC';
    }
    return 'NONE';
  }

  // No sample saved yet in this session
  if (reason === 'debounce') {
    if (!patient.id) {
      return trimmedName.length >= 2 && hasAge && hasSex ? 'SAVE_PATIENT_CREATE' : 'NONE';
    }
    return patientDirty ? 'SAVE_PATIENT_UPDATE' : 'NONE';
  }

  // Explicit transition: new-patient, navigation, or page unload
  if (hasTests) {
    return 'SAVE_SAMPLE_CREATE';
  }

  if (!patient.id) {
    return 'SAVE_PATIENT_CREATE';
  }
  return patientDirty ? 'SAVE_PATIENT_UPDATE' : 'NONE';
}
