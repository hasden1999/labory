'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import nextDynamic from 'next/dynamic';
import {
  Save,
  Printer,
  Receipt,
  ReceiptText,
  Send,
  FileDown,
  UserPlus,
  Loader2,
  CheckCircle2,
  Banknote,
  X,
  Barcode,
  SlidersHorizontal,
  Stethoscope,
  UserCheck,
  Lock,
} from 'lucide-react';
import ConfirmModal from '../../../components/ConfirmModal';
const PrintPreviewModal = nextDynamic(
  () => import('../../../components/common/PrintPreviewModal'),
  { ssr: false }
);
const BarcodePrintModal = nextDynamic(
  () => import('../../../features/barcode-labels').then((m) => m.BarcodePrintModal),
  { ssr: false }
);
const PosReceiptSettingsModal = nextDynamic(
  () => import('../../../features/pos-receipt').then((m) => m.PosReceiptSettingsModal),
  { ssr: false }
);
const SupervisorReviewModal = nextDynamic(
  () => import('../../../features/supervisor-review').then((m) => m.SupervisorReviewModal),
  { ssr: false }
);
import { printSampleBarcodeLabels } from '../../../features/barcode-labels';
import { printSamplePosReceipt } from '../../../features/pos-receipt';
import { showGentleReagentAlerts } from '../../../features/inventory-management';
import { UnifiedWorkspaceReturn } from '../model/types';
import { parseIraqiPriceInput } from '../lib/discountPricing';
import { useToast } from '../../../components/Toast';
import { useLab } from '../../../components/LabContext';
import { apiRequest, getAuthToken } from '../../../lib/api';
import {
  clearingResults, confirmResultClear, emptyResult, reconcileResults, resultChanged,
  resultTag, resultWriteOptions, staleResultMessage,
} from '../../../lib/resultSafety';
import {
  buildPatientApiPayload,
  buildSampleCreatePayload,
  computePatientProfileFingerprint,
  computeResultsFingerprint,
  computeSampleSyncFingerprint,
  evaluateIntakeAutoSaveAction,
  IntakeAutoSaveReason,
  IntakeFlushResult,
  recordLastSavedSampleId,
  registerIntakeAutoSaveFlush,
} from '../lib/intakeAutoSave';
import {
  shareReportToWhatsApp,
  autoSendReportViaWhatsAppWeb,
  downloadReportPdf,
} from '../../../lib/shareReportToWhatsApp';
import {
  normalizeIraqiPhone,
  isValidWhatsAppPhone,
  buildWhatsAppMessage,
  buildDoctorResultWhatsAppMessage,
  formatReferringDoctorLabel,
  buildWaLink,
  getMissingTests,
  isPlaceholderMissing,
  isOrderComplete,
} from '../../../lib/orderHelpers';
import { toEnglishDigits, formatClinicalAge } from '../../../lib/formatters';
import { serializeSampleClinicalContext } from '@lab-manager/domain';

export interface UnifiedActionBarProps {
  workspace: UnifiedWorkspaceReturn;
  onSavedSample?: (sample: any) => void;
  className?: string;
  style?: React.CSSProperties;
}

export default function UnifiedActionBar({
  workspace,
  onSavedSample,
  className,
  style,
}: UnifiedActionBarProps) {
  const toast = useToast();
  const { labProfile, updateLabProfile } = useLab();
  const [savedSample, setSavedSample] = useState<any>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isAutoSaving, setIsAutoSaving] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isSendingWhatsApp, setIsSendingWhatsApp] = useState(false);
  const [isSendingDoctorWhatsApp, setIsSendingDoctorWhatsApp] = useState(false);
  const [pendingIncompleteDoctorSendFormat, setPendingIncompleteDoctorSendFormat] = useState<'image' | 'pdf' | null>(null);
  const [waFormat, setWaFormat] = useState<'image' | 'pdf'>('image');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [sameDayVisitCandidate, setSameDayVisitCandidate] = useState<{
    sampleId: string;
    sampleNumber: string | number;
  } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [barcodeModalSampleId, setBarcodeModalSampleId] = useState<string | null>(null);
  const [showPosReceiptSettings, setShowPosReceiptSettings] = useState<boolean>(false);
  const [isPrintingPosReceipt, setIsPrintingPosReceipt] = useState<boolean>(false);
  const [supervisorReviewTarget, setSupervisorReviewTarget] = useState<{
    sampleId: string;
    sampleNumber?: number | string;
  } | null>(null);
  const [amendModalOpen, setAmendModalOpen] = useState(false);
  const [amendReason, setAmendReason] = useState('');
  const [amendingReport, setAmendingReport] = useState(false);
  const [isPrintingBarcode, setIsPrintingBarcode] = useState<boolean>(false);
  const [netPriceDraft, setNetPriceDraft] = useState<string>('');
  const [isEditingNetPrice, setIsEditingNetPrice] = useState<boolean>(false);
  const netPriceBeforeEditRef = React.useRef<{
    mode: 'PERCENT' | 'CUSTOM_NET';
    percent: number;
    netTotal: number;
  } | null>(null);
  const [paidAmountDraft, setPaidAmountDraft] = useState<string>('');
  const [isEditingPaidAmount, setIsEditingPaidAmount] = useState<boolean>(false);
  const paidAmountBeforeEditRef = React.useRef<number | null>(null);

  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveRef = useRef<Promise<any> | null>(null);
  const lastSavedPatientFpRef = useRef<string | null>(null);
  const lastSavedResultsFpRef = useRef<string | null>(null);
  const lastSavedSampleFpRef = useRef<string | null>(null);
  const knownPatientIdRef = useRef<string | null>(null);
  const resetWorkspaceAfterPrintRef = useRef<boolean>(false);
  const printingSampleNumberRef = useRef<string | number | null>(null);
  const autoSentSampleKeyRef = useRef<string | null>(null);
  const lastAutoPrintedPosReceiptFpRef = useRef<string | null>(null);
  const isSendingWhatsAppRef = useRef(false);
  const isSendingDoctorWhatsAppRef = useRef(false);

  const { patient, selectedTests, results, invoice, doctors, clinicalContext } = workspace;

  const commitNetPriceInput = useCallback(
    (rawValue: string) => {
      const trimmed = rawValue.trim();
      if (!trimmed) {
        return;
      }
      const parsed = parseIraqiPriceInput(trimmed);
      if (parsed === null) {
        return;
      }
      if (parsed > invoice.grossTotal) {
        workspace.setNetTotal(invoice.grossTotal);
        toast.warning(
          `السعر بعد الخصم لا يمكن أن يتجاوز الإجمالي (${invoice.grossTotal.toLocaleString('en-US')} د.ع)`
        );
        return;
      }
      workspace.setNetTotal(parsed);
    },
    [invoice.grossTotal, workspace, toast]
  );

  const commitPaidAmountInput = useCallback(
    (rawValue: string) => {
      const trimmed = rawValue.trim();
      if (!trimmed) {
        if (paidAmountBeforeEditRef.current !== null) {
          workspace.setPaidAmount(paidAmountBeforeEditRef.current);
        }
        return;
      }
      const parsed = parseIraqiPriceInput(trimmed);
      if (parsed === null) {
        if (paidAmountBeforeEditRef.current !== null) {
          workspace.setPaidAmount(paidAmountBeforeEditRef.current);
        }
        return;
      }
      if (parsed > invoice.netTotal) {
        workspace.setPaidAmount(invoice.netTotal);
        toast.warning(
          `المبلغ المستلم لا يمكن أن يتجاوز الصافي (${invoice.netTotal.toLocaleString('en-US')} د.ع)`
        );
        return;
      }
      workspace.setPaidAmount(parsed);
    },
    [invoice.netTotal, workspace, toast]
  );

  // --------------------------------------------------------------------------
  // Validation States
  // --------------------------------------------------------------------------
  const hasName = Boolean(patient.name && patient.name.trim().length > 0);
  const hasAge = Boolean(
    patient.ageYears !== '' ||
      patient.ageMonths !== '' ||
      patient.ageDays !== '' ||
      patient.birthDate
  );
  const hasSex = patient.gender === 'MALE' || patient.gender === 'FEMALE';
  const hasTests = selectedTests.length > 0;

  // Save is enabled ONLY with name + age + sex + at least 1 test
  const canSave = hasName && hasAge && hasSex && hasTests && !isProcessing;

  const currentPatientFp = useMemo(() => computePatientProfileFingerprint(patient), [patient]);
  const currentResultsFp = useMemo(
    () => computeResultsFingerprint(selectedTests, results, clinicalContext),
    [selectedTests, results, clinicalContext]
  );
  const currentSampleFp = useMemo(
    () => computeSampleSyncFingerprint({ patient, selectedTests, results, invoice, clinicalContext }),
    [patient, selectedTests, results, invoice, clinicalContext]
  );

  // Calculate completeness for WhatsApp
  const resultsMap: Record<string, { resultValue: string }> = {};
  Object.entries(results).forEach(([id, r]) => {
    resultsMap[id] = { resultValue: r.value };
  });

  const sampleTestsForCheck = selectedTests.map((t) => ({
    id: t.id,
    test: t,
    resultValue: results[t.id]?.value || '',
  }));

  const completedCount = selectedTests.filter((t) => {
    const val = results[t.id]?.value;
    return val !== undefined && val !== null && !isPlaceholderMissing(val) && !emptyResult(val);
  }).length;
  const missingDoctorTestsCount = getMissingTests(sampleTestsForCheck, resultsMap).length;
  const remainingCount = selectedTests.length - completedCount;
  const isComplete = hasTests && remainingCount === 0 && isOrderComplete(sampleTestsForCheck, resultsMap);

  const normalizedPhone = normalizeIraqiPhone(patient.phone);
  const hasPhone = Boolean(normalizedPhone);

  const selectedDoctor = useMemo(() => {
    if (patient.doctorId && Array.isArray(doctors)) {
      const found = doctors.find((d) => String(d.id) === String(patient.doctorId));
      if (found) return found;
    }
    if (
      savedSample?.doctor &&
      (!patient.doctorId || String(savedSample.doctor.id) === String(patient.doctorId))
    ) {
      return savedSample.doctor;
    }
    if (
      !savedSample?.doctorId &&
      savedSample?.patient?.referringDoctor &&
      (!patient.doctorId || String(savedSample.patient.referringDoctor.id) === String(patient.doctorId))
    ) {
      return savedSample.patient.referringDoctor;
    }
    return null;
  }, [patient.doctorId, doctors, savedSample]);

  const doctorDisplayName = String(
    selectedDoctor?.name || patient.doctorName || savedSample?.referringDoctorName || ''
  ).trim();
  const normalizedDoctorPhone = normalizeIraqiPhone(selectedDoctor?.phone || '');
  const hasDoctorSelected = Boolean(patient.doctorId || doctorDisplayName);
  const hasDoctorPhone = isValidWhatsAppPhone(selectedDoctor?.phone || '');
  const canSendDoctorWhatsApp =
    hasDoctorPhone &&
    completedCount > 0 &&
    !isProcessing &&
    !isSendingDoctorWhatsApp;

  // WhatsApp enabled only when ALL results are complete and phone exists
  const canWhatsApp = hasTests && isComplete && hasPhone && !isProcessing;

  // Print enabled once an order is saved OR ready to be saved
  const canPrint = (Boolean(savedSample?.id) || canSave) && !isProcessing;

  const isBoundSampleLocked = Boolean(
    savedSample &&
      (Boolean(labProfile?.lockReportsAfterPrint) ||
        Boolean(savedSample.tests?.some((t: any) => t.isAutoImported))) &&
      (Number(savedSample.printCount || 0) > 0 ||
        savedSample.printedAt ||
        savedSample.verifiedAt ||
        savedSample.status === 'VERIFIED' ||
        savedSample.status === 'DELIVERED')
  );
  const canOverrideBoundLock =
    labProfile?.authMode !== 'MULTI_USER' ||
    workspace.userRole === 'OWNER' ||
    workspace.userRole === 'PATHOLOGIST';

  const latestRef = useRef({
    patient,
    selectedTests,
    results,
    invoice,
    doctors,
    clinicalContext,
    savedSample,
    isComplete,
    hasPhone,
    normalizedPhone,
    currentPatientFp,
    currentResultsFp,
    currentSampleFp,
  });
  latestRef.current = {
    patient,
    selectedTests,
    results,
    invoice,
    doctors,
    clinicalContext,
    savedSample,
    isComplete,
    hasPhone,
    normalizedPhone,
    currentPatientFp,
    currentResultsFp,
    currentSampleFp,
  };

  // Refresh the bound results only. Never reload the patient, cart or invoice over a draft.
  const amendmentBase = useRef<any>(null);
  const [workspaceResultConflict, setWorkspaceResultConflict] = useState<string | null>(null);
  const handleReloadConflictingSample = useCallback(async () => {
    const targetId = latestRef.current.savedSample?.id;
    if (!targetId) {
      setWorkspaceResultConflict(null);
      return;
    }
    try {
      const fresh = await apiRequest(`/samples/${encodeURIComponent(targetId)}`, 'GET', undefined, {
        forceRevalidate: true,
      });
      if (fresh?.id) {
        workspace.loadSampleIntoWorkspace?.(fresh);
        latestRef.current.savedSample = fresh;
        setSavedSample(fresh);
        setWorkspaceResultConflict(null);
        toast.info('تم تحميل أحدث النتائج المحفوظة من الخادم.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تحميل أحدث نسخة من العينة.');
    }
  }, [workspace, toast]);

  useEffect(() => {
    setWorkspaceResultConflict(null);
  }, [savedSample?.id]);

  useEffect(() => {
    if (!savedSample?.id) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let sequence = 0;
    const schedule = (event: Event) => {
      const record = (event as CustomEvent).detail?.recordId;
      if (record && String(record) !== savedSample.id && String(record) !== String(savedSample.sampleNumber)) return;
      const seq = ++sequence;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          if (inFlightSaveRef.current) await inFlightSaveRef.current;
          const fresh = await apiRequest(`/samples/${encodeURIComponent(savedSample.id)}`, 'GET', undefined,
            { forceRevalidate: true, signal: controller.signal });
          const snap = latestRef.current;
          const base = snap.savedSample;
          if (controller.signal.aborted || seq !== sequence || !base || base.id !== fresh?.id ||
              new Date(fresh.updatedAt ?? fresh.createdAt).getTime() < new Date(base.updatedAt ?? base.createdAt).getTime() ||
              resultTag(fresh) === resultTag(base) || !Array.isArray(fresh.tests)) return;
          const rows = base.tests || [];
          const { conflicts, retained } = reconcileResults(rows, fresh.tests, row => {
            const local = snap.results[row.testId];
            return !local || String(local.value ?? '') !== String(row.resultValue ?? '') ||
              (local.technicianNotes ?? null) !== (row.technicianNotes ?? null) ||
              Boolean(local.isDirectOverride) !== Boolean(row.isDirectOverride);
          });
          if (conflicts.length || rows.length !== fresh.tests.length ||
              rows.some((row: any) => !fresh.tests.some((next: any) => next.id === row.id)) ||
              (base.clinicalContextJson ?? null) !== (fresh.clinicalContextJson ?? null)) {
            setWorkspaceResultConflict(staleResultMessage);
            toast.warning(staleResultMessage);
            return;
          }
          const mergedResultsForFp = { ...snap.results };
          for (const next of fresh.tests) {
            const prior = rows.find((row: any) => row.id === next.id);
            if (!retained.has(next.id) && resultChanged(prior, next)) {
              workspace.updateResultValue(next.testId, next.resultValue ?? '', Boolean(next.isDirectOverride));
              if (mergedResultsForFp[next.testId]) {
                mergedResultsForFp[next.testId] = {
                  ...mergedResultsForFp[next.testId],
                  value: next.resultValue ?? '',
                  isDirectOverride: Boolean(next.isDirectOverride),
                };
              }
            }
          }
          if (retained.size === 0) {
            lastSavedResultsFpRef.current = computeResultsFingerprint(
              snap.selectedTests,
              mergedResultsForFp,
              snap.clinicalContext
            );
            lastSavedSampleFpRef.current = computeSampleSyncFingerprint({
              patient: snap.patient,
              selectedTests: snap.selectedTests,
              results: mergedResultsForFp,
              invoice: snap.invoice,
              clinicalContext: snap.clinicalContext,
            });
          }
          setWorkspaceResultConflict(null);
          latestRef.current.savedSample = fresh;
          setSavedSample(fresh);
        } catch {
          if (!controller.signal.aborted) toast.warning('تعذّر تحديث نتائج العينة. تحقق من الاتصال قبل الحفظ.');
        }
      }, 180);
    };
    window.addEventListener('labryo:result', schedule);
    window.addEventListener('labryo:sync-reconnect', schedule);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('labryo:result', schedule);
      window.removeEventListener('labryo:sync-reconnect', schedule);
    };
  }, [savedSample?.id, savedSample?.sampleNumber, workspace.updateResultValue, toast]);

  // Detect external existing-patient selection or reset so we don't fire redundant PATCHes
  useEffect(() => {
    const pid = patient.id || null;
    if (!pid) {
      knownPatientIdRef.current = null;
      lastSavedPatientFpRef.current = null;
      return;
    }
    if (pid !== knownPatientIdRef.current) {
      knownPatientIdRef.current = pid;
      lastSavedPatientFpRef.current = currentPatientFp;
      if (savedSample?.patientId && savedSample.patientId !== pid) {
        setSavedSample(null);
        lastSavedSampleFpRef.current = null;
        lastSavedResultsFpRef.current = null;
      }
    }
  }, [patient.id, currentPatientFp, savedSample?.patientId]);

  // --------------------------------------------------------------------------
  // Actions
  // --------------------------------------------------------------------------

  // Helper: detect if the selected existing patient already has a visit recorded today
  const findSameDayExistingVisit = useCallback((): { sampleId: string; sampleNumber: string | number } | null => {
    const priorVisits = Array.isArray(patient.priorVisits) ? patient.priorVisits : [];
    if (priorVisits.length === 0) return null;
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    for (const pv of priorVisits) {
      if (!pv?.id || !pv?.createdAt) continue;
      const d = new Date(pv.createdAt);
      if (isNaN(d.getTime())) continue;
      const dKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (dKey === todayKey) {
        return { sampleId: String(pv.id), sampleNumber: pv.sampleNumber || pv.id };
      }
    }
    return null;
  }, [patient.priorVisits]);

  // Helper: persist or update patient profile record silently (zero financial side effects)
  const persistPatientProfile = useCallback(
    async (targetPatient = latestRef.current.patient): Promise<string | null> => {
      if (!targetPatient?.name?.trim()) return null;
      const fp = computePatientProfileFingerprint(targetPatient);
      const payload = buildPatientApiPayload(targetPatient, latestRef.current.doctors);

      if (!targetPatient.id) {
        try {
          const created = await apiRequest('/patients', 'POST', payload);
          const createdId = created?.id ? String(created.id) : null;
          if (createdId) {
            knownPatientIdRef.current = createdId;
            lastSavedPatientFpRef.current = fp;
            latestRef.current.patient = { ...latestRef.current.patient, id: createdId };
            workspace.updatePatientField('id', createdId);
          }
          return createdId;
        } catch (err: any) {
          if (err?.status === 409 && err?.duplicatePatientId) {
            const dupId = String(err.duplicatePatientId);
            knownPatientIdRef.current = dupId;
            lastSavedPatientFpRef.current = fp;
            latestRef.current.patient = { ...latestRef.current.patient, id: dupId };
            workspace.updatePatientField('id', dupId);
            return dupId;
          }
          throw err;
        }
      }

      if (fp === lastSavedPatientFpRef.current) {
        return targetPatient.id;
      }

      await apiRequest(`/patients/${encodeURIComponent(targetPatient.id)}`, 'PATCH', payload);
      lastSavedPatientFpRef.current = fp;
      return targetPatient.id;
    },
    [workspace]
  );

  // Helper: append/remove cart tests, sync patient edits, sample metadata, and entered results into an already-saved sample
  const syncIntoExistingSample = useCallback(
    async (
      targetSampleId: string,
      existingTests: any[] = [],
      options?: { syncTestsAndMeta?: boolean; manualSave?: boolean }
    ): Promise<any | null> => {
      const syncTestsAndMeta = options?.syncTestsAndMeta !== false;
      const snap = latestRef.current;

      if (snap.patient.id && snap.currentPatientFp !== lastSavedPatientFpRef.current) {
        try {
          await persistPatientProfile(snap.patient);
        } catch (patErr) {
          console.warn('[AutoSave] Patient profile sync note:', patErr);
        }
      }

      let currentSample: any = snap.savedSample?.id === targetSampleId ? snap.savedSample : null;

      const baseline = currentSample;
      if (syncTestsAndMeta) {
        const baseTests =
          Array.isArray(currentSample?.tests) && currentSample.tests.length > 0
            ? currentSample.tests
            : existingTests || [];
        const existingIds = new Set(
          baseTests.map((st: any) => String(st.testId || st.test?.id || ''))
        );
        const missingCartItems = snap.selectedTests.filter((t) => !existingIds.has(String(t.id)));

        if (missingCartItems.length > 0) {
          const priceOverrides: Record<string, number> = {};
          for (const item of missingCartItems) {
            if (item.autoIncludedBy || item.price === 0) {
              priceOverrides[item.id] = Number(item.price) || 0;
            }
          }
          const boundLocked = Boolean(
            (labProfile?.lockReportsAfterPrint === true ||
              Boolean(currentSample?.tests?.some((t: any) => t.isAutoImported))) &&
              currentSample &&
              (Number(currentSample.printCount || 0) > 0 ||
                currentSample.printedAt ||
                currentSample.verifiedAt ||
                currentSample.status === 'VERIFIED' ||
                currentSample.status === 'DELIVERED')
          );
          currentSample = await apiRequest(`/samples/${encodeURIComponent(targetSampleId)}/tests`, 'POST', {
            testIds: missingCartItems.map((t) => t.id),
            paymentMode: snap.invoice.paymentMethod === 'DEBT' ? 'DEBT' : 'CASH',
            ...(boundLocked && canOverrideBoundLock ? { allowAddOnAfterPrint: true } : {}),
            ...(Object.keys(priceOverrides).length > 0 ? { priceOverrides } : {}),
          });
        } else if (!currentSample) {
          currentSample = await apiRequest(`/samples/${encodeURIComponent(targetSampleId)}`);
        }

        // Remove tests that were deleted from cart (keeping at least 1 test per API constraint)
        if (baseline && currentSample?.id && Array.isArray(currentSample.tests) && snap.selectedTests.length >= 1) {
          const selectedIdSet = new Set(snap.selectedTests.map((t) => String(t.id)));
          const removedRows = currentSample.tests.filter(
            (st: any) => !selectedIdSet.has(String(st.testId || st.test?.id || '')) &&
              baseline.tests?.some((previous: any) => previous.id === st.id && !resultChanged(previous, st))
          );
          for (const rm of removedRows) {
            if ((currentSample.tests || []).length <= 1) break;
            try {
              const delRes = await apiRequest(
                `/samples/${encodeURIComponent(currentSample.id)}/tests?sampleTestId=${encodeURIComponent(rm.id)}`,
                'DELETE'
              );
              if (delRes?.sample?.id) {
                currentSample = delRes.sample;
              }
            } catch (delErr) {
              console.warn('[AutoSave] Removed test sync note:', delErr);
            }
          }
        }

        // Sync sample-level metadata (doctor, notes, urgency, discount, payment) if modified
        if (currentSample?.id) {
          const matchedDoc =
            snap.patient.doctorId && Array.isArray(snap.doctors)
              ? snap.doctors.find((d) => String(d.id) === String(snap.patient.doctorId))
              : undefined;
          const nextDoctorId = snap.patient.doctorId || null;
          const nextNotes = snap.patient.notes.trim() || null;
          const nextUrgent = Boolean(snap.patient.isUrgent);
          const nextDiscount = Number(snap.invoice.discountAmount || 0);
          const nextDiscountPct = Number(snap.invoice.discountPercent || 0);
          const nextPaid = Number(snap.invoice.paidAmount || 0);
          const nextMethod = snap.invoice.paymentMethod;
          const metaChanged =
            (currentSample.doctorId || null) !== nextDoctorId ||
            (currentSample.notes || null) !== nextNotes ||
            Boolean(currentSample.isUrgent) !== nextUrgent ||
            Number(currentSample.discount || 0) !== nextDiscount ||
            Number(currentSample.discountPercent || 0) !== nextDiscountPct ||
            Number(currentSample.paidAmount || 0) !== nextPaid ||
            String(currentSample.paymentMethod || '') !== String(nextMethod);

          if (metaChanged) {
            try {
              const patched = await apiRequest(`/samples/${encodeURIComponent(currentSample.id)}`, 'PATCH', {
                doctorId: nextDoctorId,
                referringDoctorName: snap.patient.doctorName || matchedDoc?.name || null,
                notes: nextNotes,
                isUrgent: nextUrgent,
                discount: nextDiscount,
                discountPercent: nextDiscountPct,
                paidAmount: nextPaid,
                paymentMethod: nextMethod,
              });
              if (patched?.id) currentSample = patched;
            } catch (patchErr) {
              console.warn('[AutoSave] Sample metadata sync note:', patchErr);
            }
          }
        }
      } else if (!currentSample) {
        currentSample = await apiRequest(`/samples/${encodeURIComponent(targetSampleId)}`);
      }

      if (currentSample?.id && Array.isArray(currentSample.tests)) {
        // A cart or billing update may have returned a newer clinical snapshot.
        // Do not treat that response as consent to overwrite the new results.
        if (baseline && currentSample !== baseline && (
          (currentSample.clinicalContextJson ?? null) !== (baseline.clinicalContextJson ?? null) ||
          currentSample.tests.some((row: any) => {
          const old = baseline.tests?.find((t: any) => row.id === t.id);
          return old ? resultChanged(old, row) : Boolean(String(row.resultValue ?? '').trim());
        }))) {
          setWorkspaceResultConflict(staleResultMessage);
          throw Object.assign(new Error(staleResultMessage), { status: 412 });
        }
        const resultsPayload = currentSample.tests
          .map((st: any) => {
            const testId = st.testId || st.test?.id;
            const testCode = (st.test?.code || '').toUpperCase().trim();
            const entered =
              snap.results[testId] ||
              (testCode
                ? Object.values(snap.results).find((r) => (r.testCode || '').toUpperCase().trim() === testCode)
                : undefined);
            const enteredValue = entered ? String(entered.value ?? '').trim() : '';
            if (!entered) return null;
            const serverValue = String(st.resultValue ?? '').trim();
            if (!baseline && serverValue && enteredValue !== serverValue) {
              if (!enteredValue) return null;
              throw new Error(staleResultMessage);
            }
            if (enteredValue === serverValue &&
                (entered.technicianNotes === undefined || (entered.technicianNotes ?? null) === (st.technicianNotes ?? null)) &&
                (entered.isDirectOverride === undefined || Boolean(entered.isDirectOverride) === Boolean(st.isDirectOverride))) return null;
            return {
              sampleTestId: st.id,
              testId: st.testId,
              testCode: st.test?.code,
              resultValue: enteredValue ? entered!.value : '',
              isAbnormal: enteredValue
                ? entered!.status === 'HIGH' || entered!.status === 'LOW' || entered!.status === 'PANIC'
                : false,
              interpretation: enteredValue ? entered!.interpretation || entered!.status || 'Normal' : 'Normal',
              ...(entered?.isDirectOverride !== undefined ? { isDirectOverride: Boolean(entered.isDirectOverride) } : {}),
              ...(entered?.technicianNotes !== undefined ? { technicianNotes: entered.technicianNotes } : {}),
            };
          })
          .filter(Boolean);

        const nextClinicalContextJson = serializeSampleClinicalContext(snap.clinicalContext);
        const currentClinicalContextJson = serializeSampleClinicalContext(
          currentSample.clinicalContextJson ?? currentSample.clinicalContext
        );
        const clinicalContextChanged = (currentClinicalContextJson || null) !== (nextClinicalContextJson || null);

        if (resultsPayload.length > 0 || clinicalContextChanged) {
          if (clearingResults(currentSample.tests, resultsPayload).length && !isBoundSampleLocked) {
            if (!options?.manualSave) {
              throw Object.assign(
                new Error('توجد نتيجة محفوظة تم تفريغها. استخدم زر الحفظ لتأكيد المسح أو أعد القيمة.'),
                { status: 422 }
              );
            }
            if (!confirmResultClear(currentSample.tests, resultsPayload)) return null;
          }
          let updated: any;
          try {
            updated = await apiRequest(`/samples/${encodeURIComponent(currentSample.id)}/results`, 'PUT', {
              results: resultsPayload,
              tests: resultsPayload,
              clinicalContextJson: nextClinicalContextJson,
              status: snap.isComplete ? 'COMPLETED' : 'IN_PROGRESS',
              markReady: snap.isComplete,
            }, resultWriteOptions(currentSample));
          } catch (putErr: any) {
            if (putErr?.status === 412) {
              setWorkspaceResultConflict(putErr?.message || staleResultMessage);
            }
            throw putErr;
          }
          if (updated?.id) {
            currentSample = updated;
            setWorkspaceResultConflict(null);
          }
          if (Array.isArray(updated?.reagentAlerts) && updated.reagentAlerts.length > 0) {
            showGentleReagentAlerts(updated.reagentAlerts, toast);
          }
        }
      }

      if (currentSample?.id) {
        if (currentSample.patientId && !snap.patient.id) {
          knownPatientIdRef.current = currentSample.patientId;
          latestRef.current.patient = { ...latestRef.current.patient, id: currentSample.patientId };
          workspace.updatePatientField('id', currentSample.patientId);
        }
        lastSavedResultsFpRef.current = snap.currentResultsFp;
        if (syncTestsAndMeta) {
          lastSavedSampleFpRef.current = snap.currentSampleFp;
        }
        latestRef.current.savedSample = currentSample;
        setSavedSample(currentSample);
        workspace.setActiveSampleId?.(String(currentSample.id));
        if (currentSample.sampleNumber != null) {
          workspace.setActiveSampleNumber?.(currentSample.sampleNumber);
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('labryo-sample-saved', { detail: { sample: currentSample } }));
        }
        if (onSavedSample) onSavedSample(currentSample);
      }
      return currentSample;
    },
    [persistPatientProfile, workspace, onSavedSample, isBoundSampleLocked]
  );

  const triggerAutoWhatsAppIfEligible = useCallback(
    (
      sampleObj: any,
      snap: {
        isComplete: boolean;
        hasPhone: boolean;
        normalizedPhone: string;
        patientName: string;
        currentResultsFp: string;
      }
    ) => {
      if (
        !sampleObj?.id ||
        !snap.isComplete ||
        !snap.hasPhone ||
        !snap.normalizedPhone ||
        !labProfile?.whatsappAutoSendEnabled
      ) {
        return;
      }
      const dedupKey = `${sampleObj.id}::${snap.currentResultsFp}`;
      if (autoSentSampleKeyRef.current === dedupKey) {
        return;
      }
      autoSentSampleKeyRef.current = dedupKey;

      const currentLabName = labProfile?.labName || 'مختبر لابريو للتحليلات الطبية';
      const caption = `مرحباً ${snap.patientName || 'المريض'}، يسر (${currentLabName}) إرفاق نتائج تحاليلكم الطبية المعتمدة للعينة رقم (#${sampleObj.sampleNumber || sampleObj.id}). نتمنى لكم دوام الصحة والعافية.`;
      toast.info('جارٍ إرسال النتيجة تلقائياً عبر واتساب ويب المربوط...');
      void autoSendReportViaWhatsAppWeb({
        sampleId: String(sampleObj.id),
        phone: snap.normalizedPhone,
        caption,
        format: waFormat,
        paperSize: labProfile?.paperSize || 'A4',
      }).then((waRes) => {
        if (waRes.ok && waRes.deliveryState === 'queued') {
          toast.warning(waRes.message, 'واتساب التلقائي');
        } else if (waRes.ok) {
          toast.success(waRes.message, 'واتساب التلقائي');
        } else {
          toast.warning(waRes.message, 'واتساب التلقائي');
        }
      });
    },
    [labProfile?.whatsappAutoSendEnabled, labProfile?.labName, labProfile?.paperSize, waFormat, toast]
  );

  const buildPosReceiptPrintFingerprint = useCallback((sampleObj: any): string | null => {
    const sid = sampleObj?.id ? String(sampleObj.id) : '';
    if (!sid) return null;
    const snap = latestRef.current;
    const netTotal = Number(
      sampleObj.finalAmount ??
        sampleObj.totalAmount ??
        (sampleObj.priceTotal !== undefined
          ? Math.max(0, Number(sampleObj.priceTotal || 0) - Number(sampleObj.discount || 0))
          : snap.invoice.netTotal)
    );
    const paidAmount = Number(sampleObj.paidAmount ?? snap.invoice.paidAmount ?? 0);
    const testsCount = Array.isArray(sampleObj.tests)
      ? sampleObj.tests.length
      : snap.selectedTests.length;
    return `${sid}|${netTotal}|${paidAmount}|${testsCount}`;
  }, []);

  const triggerAutoPosReceiptIfEligible = useCallback(
    (sampleObj: any) => {
      if (!sampleObj?.id || !labProfile?.posReceiptAutoPrintOnSave) return;
      const fp = buildPosReceiptPrintFingerprint(sampleObj);
      if (!fp || lastAutoPrintedPosReceiptFpRef.current === fp) return;
      lastAutoPrintedPosReceiptFpRef.current = fp;

      void printSamplePosReceipt({
        sampleId: String(sampleObj.id),
        labProfile,
      }).then((res) => {
        if (res.success) {
          toast.info(
            `تمت طباعة الفاتورة الحرارية للعينة #${sampleObj.sampleNumber || sampleObj.id} تلقائياً`
          );
        } else if (res.error) {
          toast.warning(res.error, 'الفاتورة الحرارية');
        }
      });
    },
    [buildPosReceiptPrintFingerprint, labProfile, toast]
  );

  // Save Order (F9) or Auto-Save Sample Creation
  const executeCreateNewSample = useCallback(
    async (options?: {
      silent?: boolean;
      throwOnError?: boolean;
      suppressSuccessToast?: boolean;
      skipAutoWhatsApp?: boolean;
      skipAutoPosReceipt?: boolean;
    }) => {
      const silent = Boolean(options?.silent);
      const suppressSuccessToast = Boolean(options?.suppressSuccessToast);
      const skipAutoWhatsApp = Boolean(options?.skipAutoWhatsApp);
      const skipAutoPosReceipt = Boolean(options?.skipAutoPosReceipt);
      const runCreate = async () => {
      setIsProcessing(true);
      workspace.setIsSaving(true);

      try {
        const snap = latestRef.current;

        // If patient profile already exists and was edited, sync it first so reference ranges use latest age/gender
        if (snap.patient.id && snap.currentPatientFp !== lastSavedPatientFpRef.current) {
          try {
            await persistPatientProfile(snap.patient);
          } catch (patErr) {
            console.warn('[AutoSave] Pre-sample patient sync note:', patErr);
          }
        }

        const currentPatient = latestRef.current.patient;
        const payload = buildSampleCreatePayload(
          currentPatient,
          snap.selectedTests,
          snap.invoice,
          snap.doctors,
          snap.clinicalContext
        );

        let result: any;
        try {
          result = await apiRequest('/samples', 'POST', payload);
        } catch (postErr: any) {
          if (silent && postErr?.status === 409 && postErr?.duplicate) {
            lastSavedSampleFpRef.current = snap.currentSampleFp;
            lastSavedResultsFpRef.current = snap.currentResultsFp;
            return {
              id: postErr.duplicateSampleId || null,
              sampleNumber: postErr.duplicateSampleNumber || null,
              patientId: currentPatient.id || null,
              duplicate: true,
            };
          }
          throw postErr;
        }

        let finalSample = result;

        // Immediately bind resolved patientId so subsequent actions never create a duplicate Patient row
        if (result?.patientId) {
          knownPatientIdRef.current = result.patientId;
          lastSavedPatientFpRef.current = computePatientProfileFingerprint(currentPatient);
          if (!currentPatient.id) {
            latestRef.current.patient = { ...latestRef.current.patient, id: result.patientId };
            workspace.updatePatientField('id', result.patientId);
          }
        }

        // Persist results if any were entered
        if (result?.id && result.tests && Array.isArray(result.tests)) {
          const resultsPayload = result.tests.map((st: any) => {
            const testId = st.testId || st.test?.id;
            const testCode = (st.test?.code || '').toUpperCase().trim();
            const entered =
              snap.results[testId] ||
              (testCode
                ? Object.values(snap.results).find((r) => (r.testCode || '').toUpperCase().trim() === testCode)
                : undefined);
            const selTest = snap.selectedTests.find(
              (t) => t.id === testId || (testCode && (t.code || '').toUpperCase().trim() === testCode)
            );
            const prevVal = (selTest as any)?.previousValue;
            const prevDate = (selTest as any)?.previousDate;
            return {
              sampleTestId: st.id,
              testId: st.testId,
              testCode: st.test?.code,
              resultValue: entered ? entered.value : '',
              isAbnormal: entered
                ? entered.status === 'HIGH' || entered.status === 'LOW' || entered.status === 'PANIC'
                : false,
              interpretation: entered ? entered.interpretation || entered.status : 'Normal',
              ...(entered?.isDirectOverride !== undefined ? { isDirectOverride: Boolean(entered.isDirectOverride) } : {}),
              ...(entered?.technicianNotes !== undefined ? { technicianNotes: entered.technicianNotes } : {}),
              previousValue: prevVal,
              previousDate: prevDate,
              ...(prevVal ? { includePrevious: true } : {}),
            };
          });

          const hasAnyEnteredResult = resultsPayload.some(
            (r: any) => String(r.resultValue ?? '').trim() !== ''
          );

          if (resultsPayload.length > 0 && hasAnyEnteredResult) {
            try {
              const updated = await apiRequest(`/samples/${result.id}/results`, 'PUT', {
                results: resultsPayload,
                tests: resultsPayload,
                clinicalContextJson: serializeSampleClinicalContext(snap.clinicalContext),
                status: snap.isComplete ? 'COMPLETED' : 'IN_PROGRESS',
                markReady: snap.isComplete,
              }, resultWriteOptions(result));
              if (updated && updated.id) {
                finalSample = updated;
              }
              if (Array.isArray(updated?.reagentAlerts) && updated.reagentAlerts.length > 0) {
                showGentleReagentAlerts(updated.reagentAlerts, toast);
              }
            } catch (resErr) {
              // The visit exists. Keep the draft bound for a retry; never print/reset on failure.
              latestRef.current.savedSample = result;
              setSavedSample(result);
              workspace.setActiveSampleId?.(String(result.id));
              workspace.setActiveSampleNumber?.(result.sampleNumber);
              throw resErr;
            }
          }
        }

        lastSavedResultsFpRef.current = snap.currentResultsFp;
        lastSavedSampleFpRef.current = snap.currentSampleFp;
        latestRef.current.savedSample = finalSample;
        setSavedSample(finalSample);
        if (finalSample?.id) {
          recordLastSavedSampleId(String(finalSample.id));
        }
        workspace.setActiveSampleId?.(String(finalSample.id));
        if (finalSample?.sampleNumber != null) {
          workspace.setActiveSampleNumber?.(finalSample.sampleNumber);
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('labryo-sample-saved', { detail: { sample: finalSample } }));
        }
        if (onSavedSample) onSavedSample(finalSample);

        if (!silent) {
          if (!suppressSuccessToast) {
            toast.success(`تم حفظ الطلب #${result.sampleNumber || result.id} بنجاح (F9)`);
          }
          if (labProfile?.autoPrintBarcodeOnSave && finalSample?.id) {
            void printSampleBarcodeLabels({
              sampleId: String(finalSample.id),
              labProfile,
              silent: true,
            }).then((bcRes) => {
              if (bcRes.success) {
                toast.info(`تمت طباعة ملصقات باركود الأنابيب للعينة #${result.sampleNumber || result.id} تلقائياً`);
              }
            });
          }
        }

        // Auto-send via linked WhatsApp Web on explicit save/print (not silent 900ms typing debounce)
        if (!silent && !skipAutoWhatsApp) {
          triggerAutoWhatsAppIfEligible(finalSample, {
            isComplete: snap.isComplete,
            hasPhone: snap.hasPhone,
            normalizedPhone: snap.normalizedPhone,
            patientName: currentPatient.name,
            currentResultsFp: snap.currentResultsFp,
          });
        }

        // Auto-print thermal POS receipt on explicit save (not silent 900ms typing debounce)
        if (!silent && !skipAutoPosReceipt) {
          triggerAutoPosReceiptIfEligible(finalSample);
        }

        return finalSample;
      } catch (err: any) {
        if (!silent) {
          toast.error(err.message || 'فشل حفظ الطلب');
        }
        if (options?.throwOnError) {
          throw err;
        }
        return null;
      } finally {
        setIsProcessing(false);
        workspace.setIsSaving(false);
      }
      };

      const prevInFlight = inFlightSaveRef.current;
      const wrappedPromise = runCreate();
      if (!prevInFlight) {
        inFlightSaveRef.current = wrappedPromise as any;
      }
      try {
        return await wrappedPromise;
      } finally {
        if (inFlightSaveRef.current === (wrappedPromise as any)) {
          inFlightSaveRef.current = null;
        }
      }
    },
    [
      persistPatientProfile,
      labProfile,
      onSavedSample,
      toast,
      workspace,
      triggerAutoWhatsAppIfEligible,
      triggerAutoPosReceiptIfEligible,
    ]
  );

  // Unified serialized auto-save / flush coordinator
  const flushCurrentPatient = useCallback(
    async (reason: IntakeAutoSaveReason): Promise<IntakeFlushResult> => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }

      if (inFlightSaveRef.current) {
        try {
          await inFlightSaveRef.current;
        } catch {
          // Ignore previous transient failure before re-evaluating latest snapshot
        }
      }

      const snap = latestRef.current;
      const action = evaluateIntakeAutoSaveAction({
        patient: snap.patient,
        selectedTests: snap.selectedTests,
        savedSampleId: snap.savedSample?.id || null,
        lastSavedPatientFp: lastSavedPatientFpRef.current,
        lastSavedResultsFp: lastSavedResultsFpRef.current,
        lastSavedSampleFp: lastSavedSampleFpRef.current,
        currentPatientFp: snap.currentPatientFp,
        currentResultsFp: snap.currentResultsFp,
        currentSampleFp: snap.currentSampleFp,
        reason,
      });

      if (action === 'NONE') {
        return { saved: false, kind: 'none' };
      }

      if (action === 'NEEDS_NAME_WARNING') {
        return { saved: false, kind: 'warning' };
      }

      const run = async (): Promise<IntakeFlushResult> => {
        setIsAutoSaving(true);
        try {
          if (action === 'SAVE_PATIENT_CREATE' || action === 'SAVE_PATIENT_UPDATE') {
            const patientId = await persistPatientProfile(latestRef.current.patient);
            if (reason === 'navigation' && patientId) {
              toast.success(`تم حفظ بيانات المريض (${latestRef.current.patient.name.trim()}) تلقائياً`);
            }
            return { saved: Boolean(patientId), kind: 'patient', patientId };
          }

          if (action === 'SAVE_SAMPLE_CREATE') {
            const created = await executeCreateNewSample({ silent: true, throwOnError: true });
            if (reason === 'navigation' && created) {
              toast.success(
                `تم حفظ المريض (${latestRef.current.patient.name.trim()}) — العينة #${created.sampleNumber || created.id} تلقائياً`
              );
            }
            return {
              saved: Boolean(created),
              kind: 'sample',
              patientId: created?.patientId || latestRef.current.patient.id,
              sampleId: created?.id || null,
              sampleNumber: created?.sampleNumber || null,
            };
          }

          if (action === 'SAVE_SAMPLE_LIVE_SYNC' || action === 'SAVE_SAMPLE_SYNC') {
            const targetSample = latestRef.current.savedSample;
            if (!targetSample?.id) return { saved: false, kind: 'none' };
            const synced = await syncIntoExistingSample(
              targetSample.id,
              targetSample.tests || [],
              { syncTestsAndMeta: action === 'SAVE_SAMPLE_SYNC' }
            );
            if (synced?.id) {
              recordLastSavedSampleId(String(synced.id));
            }
            if (reason === 'navigation' && synced?.id) {
              toast.success(
                `تم حفظ تحديثات المريض (${latestRef.current.patient.name.trim()}) — العينة #${synced.sampleNumber || synced.id} تلقائياً`
              );
            }
            return {
              saved: Boolean(synced?.id),
              kind: 'sample',
              patientId: synced?.patientId || latestRef.current.patient.id,
              sampleId: synced?.id || targetSample.id,
              sampleNumber: synced?.sampleNumber || targetSample.sampleNumber || null,
            };
          }

          return { saved: false, kind: 'none' };
        } catch (err: any) {
          if (reason === 'debounce' && (err?.status === 412 || err?.status === 422 ||
              err?.code === 'LOCKED_AFTER_PRINT')) toast.warning(err.message);
          if (reason !== 'debounce') {
            console.warn(`[AutoSave:${reason}] Save failed:`, err);
          }
          return {
            saved: false,
            kind: 'error',
            errorMessage: err?.message || 'تعذر الحفظ التلقائي للمريض الحالي',
          };
        } finally {
          setIsAutoSaving(false);
        }
      };

      const promise = run();
      inFlightSaveRef.current = promise;
      try {
        return await promise;
      } finally {
        if (inFlightSaveRef.current === promise) {
          inFlightSaveRef.current = null;
        }
      }
    },
    [persistPatientProfile, executeCreateNewSample, syncIntoExistingSample, toast]
  );

  // Debounced live auto-save as soon as patient info is entered (or results edited on saved sample)
  useEffect(() => {
    if (isProcessing || isBoundSampleLocked) return;
    const action = evaluateIntakeAutoSaveAction({
      patient,
      selectedTests,
      savedSampleId: savedSample?.id || null,
      lastSavedPatientFp: lastSavedPatientFpRef.current,
      lastSavedResultsFp: lastSavedResultsFpRef.current,
      lastSavedSampleFp: lastSavedSampleFpRef.current,
      currentPatientFp,
      currentResultsFp,
      currentSampleFp,
      reason: 'debounce',
    });

    if (action === 'NONE') return;

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void flushCurrentPatient('debounce');
    }, 900);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    patient,
    selectedTests,
    savedSample?.id,
    currentPatientFp,
    currentResultsFp,
    currentSampleFp,
    isProcessing,
    flushCurrentPatient,
  ]);

  // Register navigation flush coordinator + pagehide keepalive fallback
  useEffect(() => {
    const unregister = registerIntakeAutoSaveFlush(
      (reason) => flushCurrentPatient(reason),
      () => {
        if (inFlightSaveRef.current) return true;
        const snap = latestRef.current;
        const action = evaluateIntakeAutoSaveAction({
          patient: snap.patient,
          selectedTests: snap.selectedTests,
          savedSampleId: snap.savedSample?.id || null,
          lastSavedPatientFp: lastSavedPatientFpRef.current,
          lastSavedResultsFp: lastSavedResultsFpRef.current,
          lastSavedSampleFp: lastSavedSampleFpRef.current,
          currentPatientFp: snap.currentPatientFp,
          currentResultsFp: snap.currentResultsFp,
          currentSampleFp: snap.currentSampleFp,
          reason: 'navigation',
        });
        return action !== 'NONE' && action !== 'NEEDS_NAME_WARNING';
      }
    );

    const handlePageHide = () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (inFlightSaveRef.current) return;

      const snap = latestRef.current;
      const snapLocked = Boolean(
        snap.savedSample &&
          (Number(snap.savedSample.printCount || 0) > 0 ||
            snap.savedSample.printedAt ||
            snap.savedSample.verifiedAt ||
            snap.savedSample.status === 'VERIFIED' ||
            snap.savedSample.status === 'DELIVERED')
      );
      if (snapLocked) return;

      const action = evaluateIntakeAutoSaveAction({
        patient: snap.patient,
        selectedTests: snap.selectedTests,
        savedSampleId: snap.savedSample?.id || null,
        lastSavedPatientFp: lastSavedPatientFpRef.current,
        lastSavedResultsFp: lastSavedResultsFpRef.current,
        lastSavedSampleFp: lastSavedSampleFpRef.current,
        currentPatientFp: snap.currentPatientFp,
        currentResultsFp: snap.currentResultsFp,
        currentSampleFp: snap.currentSampleFp,
        reason: 'unload',
      });

      if (action === 'NONE' || action === 'NEEDS_NAME_WARNING') return;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = getAuthToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
      try {
        const deviceToken = localStorage.getItem('labryo_device_token');
        if (deviceToken) headers['x-device-token'] = deviceToken;
      } catch {}

      const baseUrl = (process.env.NEXT_PUBLIC_API_URL || '/api').replace(/\/$/, '');

      try {
        if (action === 'SAVE_PATIENT_CREATE') {
          const body = JSON.stringify(buildPatientApiPayload(snap.patient, snap.doctors));
          void fetch(`${baseUrl}/patients`, { method: 'POST', headers, body, keepalive: true });
        } else if (action === 'SAVE_PATIENT_UPDATE' && snap.patient.id) {
          const body = JSON.stringify(buildPatientApiPayload(snap.patient, snap.doctors));
          void fetch(`${baseUrl}/patients/${encodeURIComponent(snap.patient.id)}`, {
            method: 'PATCH',
            headers,
            body,
            keepalive: true,
          });
        } else if (action === 'SAVE_SAMPLE_CREATE') {
          const body = JSON.stringify(
            buildSampleCreatePayload(snap.patient, snap.selectedTests, snap.invoice, snap.doctors, snap.clinicalContext)
          );
          void fetch(`${baseUrl}/samples`, { method: 'POST', headers, body, keepalive: true });
        } else if (
          (action === 'SAVE_SAMPLE_SYNC' || action === 'SAVE_SAMPLE_LIVE_SYNC') &&
          snap.savedSample?.id
        ) {
          if (snap.patient.id && snap.currentPatientFp !== lastSavedPatientFpRef.current) {
            const pBody = JSON.stringify(buildPatientApiPayload(snap.patient, snap.doctors));
            void fetch(`${baseUrl}/patients/${encodeURIComponent(snap.patient.id)}`, {
              method: 'PATCH',
              headers,
              body: pBody,
              keepalive: true,
            });
          }
          if (Array.isArray(snap.savedSample.tests)) {
            const resultsPayload = snap.savedSample.tests
              .map((st: any) => {
                const tid = st.testId || st.test?.id;
                const entered = snap.results[tid];
                if (!entered || String(entered.value || '').trim() === '') return null;
                return {
                  sampleTestId: st.id,
                  testId: st.testId,
                  testCode: st.test?.code,
                  resultValue: entered.value,
                  isAbnormal:
                    entered.status === 'HIGH' || entered.status === 'LOW' || entered.status === 'PANIC',
                  interpretation: entered.interpretation || entered.status || 'Normal',
                  ...(entered.isDirectOverride !== undefined ? { isDirectOverride: Boolean(entered.isDirectOverride) } : {}),
                  ...(entered.technicianNotes !== undefined ? { technicianNotes: entered.technicianNotes } : {}),
                };
              })
              .filter(Boolean);
            if (resultsPayload.length > 0 && resultTag(snap.savedSample)) {
              headers['If-Match'] = resultTag(snap.savedSample);
              const rBody = JSON.stringify({
                results: resultsPayload,
                tests: resultsPayload,
                clinicalContextJson: serializeSampleClinicalContext(snap.clinicalContext),
                status: snap.isComplete ? 'COMPLETED' : 'IN_PROGRESS',
                markReady: snap.isComplete,
              });
              void fetch(`${baseUrl}/samples/${encodeURIComponent(snap.savedSample.id)}/results`, {
                method: 'PUT',
                headers,
                body: rBody,
                keepalive: true,
              });
            }
          }
        }
      } catch {
        // Best-effort unload flush
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    return () => {
      unregister();
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushCurrentPatient]);

  // Execute safe reset for starting a fresh patient
  const executeNewPatientReset = useCallback(
    (customToast?: { type: 'success' | 'info'; message: string }) => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      knownPatientIdRef.current = null;
      lastSavedPatientFpRef.current = null;
      lastSavedResultsFpRef.current = null;
      lastSavedSampleFpRef.current = null;
      latestRef.current.savedSample = null;
      resetWorkspaceAfterPrintRef.current = false;
      printingSampleNumberRef.current = null;
      autoSentSampleKeyRef.current = null;
      lastAutoPrintedPosReceiptFpRef.current = null;

      workspace.resetPatient();
      workspace.setActiveSampleId?.(null);
      workspace.setActiveSampleNumber?.(null);
      setSavedSample(null);
      setPreviewUrl(null);
      setIsEditingNetPrice(false);
      setNetPriceDraft('');
      netPriceBeforeEditRef.current = null;
      setIsEditingPaidAmount(false);
      setPaidAmountDraft('');
      paidAmountBeforeEditRef.current = null;
      setIsProcessing(false);
      workspace.setIsSaving(false);

      // Focus patient name input
      setTimeout(() => {
        const nameInput = document.querySelector('input[name="patientName"]') as HTMLInputElement | null;
        if (nameInput) {
          nameInput.focus();
          nameInput.select();
        }
      }, 60);

      if (customToast) {
        if (customToast.type === 'success') {
          toast.success(customToast.message);
        } else {
          toast.info(customToast.message);
        }
      } else {
        toast.info('جاهز لإدخال مريض جديد (F1)');
      }
    },
    [workspace, toast]
  );

  const handleSave = useCallback(async () => {
    if (!canSave) {
      if (!hasName) toast.warning('اسم المريض مطلوب');
      else if (!hasAge) toast.warning('عمر المريض مطلوب');
      else if (!hasSex) toast.warning('جنس المريض مطلوب لتحديد المعدلات الطبيعية');
      else if (!hasTests) toast.warning('يرجى اختيار فحص واحد على الأقل للحفظ');
      return null;
    }

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (inFlightSaveRef.current) {
      try {
        await inFlightSaveRef.current;
      } catch {}
    }

    const activeSample = latestRef.current.savedSample;

    // If this session already saved a sample, update it instead of creating a duplicate visit/patient,
    // then automatically trigger WhatsApp auto-send (if enabled & complete) and reset workspace for next patient.
    if (activeSample?.id) {
      setIsProcessing(true);
      workspace.setIsSaving(true);
      try {
        const preSaveSnap = {
          isComplete: latestRef.current.isComplete,
          hasPhone: latestRef.current.hasPhone,
          normalizedPhone: latestRef.current.normalizedPhone,
          patientName: latestRef.current.patient.name,
          currentResultsFp: latestRef.current.currentResultsFp,
        };
        const synced = await syncIntoExistingSample(activeSample.id, activeSample.tests || [], {
          syncTestsAndMeta: true, manualSave: true,
        });
        if (synced?.id) {
          recordLastSavedSampleId(synced.id);
          triggerAutoWhatsAppIfEligible(synced, preSaveSnap);
          triggerAutoPosReceiptIfEligible(synced);
          executeNewPatientReset({
            type: 'success',
            message: `تم حفظ العينة #${synced.sampleNumber || synced.id} بنجاح — جاهز لمريض جديد`,
          });
        }
        return synced;
      } catch (err: any) {
        if (err?.code === 'LOCKED_AFTER_PRINT') {
          if (canOverrideBoundLock) {
            amendmentBase.current = activeSample;
            setAmendReason('');
            setAmendModalOpen(true);
            toast.info('التقرير مقفول بعد الطباعة — أدخل سبب التعديل الرسمي لحفظ التغييرات وتوثيقها.');
          } else {
            toast.error('التقرير مقفول بعد الطباعة — التعديل الرسمي يتطلب صلاحية المدير أو الطبيب المختص.');
          }
          return null;
        }
        toast.error(err.message || 'فشل تحديث العينة');
        return null;
      } finally {
        setIsProcessing(false);
        workspace.setIsSaving(false);
      }
    }

    // If an existing patient already has a visit today, prompt to merge into today's visit instead of duplicating
    const todayVisit = findSameDayExistingVisit();
    if (todayVisit) {
      setSameDayVisitCandidate(todayVisit);
      return null;
    }

    const created = await executeCreateNewSample({ suppressSuccessToast: true });
    if (created?.id) {
      executeNewPatientReset({
        type: 'success',
        message: `تم حفظ الطلب #${created.sampleNumber || created.id} بنجاح — جاهز لمريض جديد`,
      });
    }
    return created;
  }, [
    canSave,
    hasName,
    hasAge,
    hasSex,
    hasTests,
    syncIntoExistingSample,
    findSameDayExistingVisit,
    executeCreateNewSample,
    executeNewPatientReset,
    triggerAutoWhatsAppIfEligible,
    triggerAutoPosReceiptIfEligible,
    toast,
    workspace,
  ]);

  const handleSubmitWorkspaceAmend = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const activeSample = latestRef.current.savedSample;
      if (!activeSample?.id) return;
      const trimmedReason = amendReason.trim();
      if (trimmedReason.length < 5) {
        toast.warning('يرجى كتابة سبب واضح للتعديل الرسمي (5 أحرف على الأقل).');
        return;
      }
      setAmendingReport(true);
      try {
        const snap = latestRef.current;
        const freshSample = Array.isArray(activeSample.tests) && activeSample.tests.length > 0
          ? activeSample
          : await apiRequest(`/samples/${encodeURIComponent(activeSample.id)}`);
        const resultsPayload = (freshSample?.tests || [])
          .map((st: any) => {
            const testId = st.testId || st.test?.id;
            const testCode = (st.test?.code || '').toUpperCase().trim();
            const entered =
              snap.results[testId] ||
              (testCode
                ? Object.values(snap.results).find((r) => (r.testCode || '').toUpperCase().trim() === testCode)
                : undefined);
            const enteredValue = entered ? String(entered.value ?? '').trim() : '';
            const hadServerResult = String(st.resultValue ?? '').trim() !== '';
            if (!entered || (!enteredValue && !hadServerResult)) return null;
            return {
              sampleTestId: st.id,
              testId: st.testId,
              testCode: st.test?.code,
              resultValue: enteredValue ? entered!.value : '',
              isAbnormal: enteredValue
                ? entered!.status === 'HIGH' || entered!.status === 'LOW' || entered!.status === 'PANIC'
                : false,
              interpretation: enteredValue ? entered!.interpretation || entered!.status || 'Normal' : 'Normal',
              ...(entered?.isDirectOverride !== undefined ? { isDirectOverride: Boolean(entered.isDirectOverride) } : {}),
              ...(entered?.technicianNotes !== undefined ? { technicianNotes: entered.technicianNotes } : {}),
            };
          })
          .filter(Boolean);

        if (amendmentBase.current?.id !== activeSample.id ||
            resultTag(amendmentBase.current) !== resultTag(freshSample)) throw new Error(staleResultMessage);
        if (!confirmResultClear(freshSample.tests, resultsPayload)) return;
        const amended = await apiRequest(`/samples/${encodeURIComponent(activeSample.id)}/amend`, 'POST', {
          reason: trimmedReason,
          results: resultsPayload,
          notes: snap.patient.notes.trim() || undefined,
          clinicalContextJson: serializeSampleClinicalContext(snap.clinicalContext),
          status: snap.isComplete ? 'COMPLETED' : 'IN_PROGRESS',
        }, resultWriteOptions(freshSample));

        setAmendModalOpen(false);
        setAmendReason('');
        if (amended?.id) {
          amendmentBase.current = amended;
          latestRef.current.savedSample = amended;
          setSavedSample(amended);
          setWorkspaceResultConflict(null);
          lastSavedResultsFpRef.current = snap.currentResultsFp;
          lastSavedSampleFpRef.current = snap.currentSampleFp;
          onSavedSample?.(amended);
        }
        const rev = Number(amended?.reportVersion || Number(activeSample.reportVersion || 1) + 1);
        toast.success(`تم حفظ التعديل الرسمي بنجاح وتحديث رقم النسخة إلى (Rev #${rev})`);
      } catch (err: any) {
        toast.error(err?.message || 'تعذر حفظ التعديل الرسمي للتقرير');
      } finally {
        setAmendingReport(false);
      }
    },
    [amendReason, onSavedSample, toast]
  );

  const handleMergeIntoSameDayVisit = useCallback(async () => {
    if (!sameDayVisitCandidate) return;
    const candidate = sameDayVisitCandidate;
    setSameDayVisitCandidate(null);
    setIsProcessing(true);
    workspace.setIsSaving(true);
    try {
      const preMergeSnap = {
        isComplete: latestRef.current.isComplete,
        hasPhone: latestRef.current.hasPhone,
        normalizedPhone: latestRef.current.normalizedPhone,
        patientName: latestRef.current.patient.name,
        currentResultsFp: latestRef.current.currentResultsFp,
      };
      const existing = await apiRequest(`/samples/${encodeURIComponent(candidate.sampleId)}`);
      const merged = await syncIntoExistingSample(candidate.sampleId, existing?.tests || []);
      if (merged?.id) {
        recordLastSavedSampleId(merged.id);
        triggerAutoWhatsAppIfEligible(merged, preMergeSnap);
        triggerAutoPosReceiptIfEligible(merged);
        executeNewPatientReset({
          type: 'success',
          message: `تمت إضافة الفحوصات إلى زيارة اليوم #${merged.sampleNumber || candidate.sampleNumber} بنجاح — جاهز لمريض جديد`,
        });
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر دمج الفحوصات في زيارة اليوم');
    } finally {
      setIsProcessing(false);
      workspace.setIsSaving(false);
    }
  }, [sameDayVisitCandidate, syncIntoExistingSample, triggerAutoWhatsAppIfEligible, triggerAutoPosReceiptIfEligible, executeNewPatientReset, toast, workspace]);

  // Print Report (F10) - Strictly blocks empty reports; prints only completed tests,
  // triggers WhatsApp Web auto-send when enabled & complete, then resets workspace after confirmed printing.
  const handlePrint = useCallback(async () => {
    if (previewUrl) {
      window.dispatchEvent(new CustomEvent('labryo-preview-print'));
      return;
    }
    if (completedCount === 0) {
      toast.warning('لا يمكن طباعة التقرير: يرجى إدخال نتيجة لفحص واحد على الأقل أولاً.');
      return;
    }
    const prePrintSnap = {
      isComplete: latestRef.current.isComplete,
      hasPhone: latestRef.current.hasPhone,
      normalizedPhone: latestRef.current.normalizedPhone,
      patientName: latestRef.current.patient.name,
      currentResultsFp: latestRef.current.currentResultsFp,
    };
    let target = savedSample;
    if (!target?.id) {
      if (!canSave) {
        if (!hasName) toast.warning('يرجى إدخال اسم المريض أولاً');
        else if (!hasAge) toast.warning('يرجى إدخال عمر المريض');
        else if (!hasSex) toast.warning('يرجى تحديد جنس المريض');
        else if (!hasTests) toast.warning('يرجى اختيار فحص واحد على الأقل');
        return;
      }
      target = await executeCreateNewSample();
      if (!target?.id) return;
    } else {
      try {
        target = (await syncIntoExistingSample(target.id, target.tests || [])) || target;
      } catch (err: any) {
        toast.error(err?.message || 'تعذّر حفظ النتائج قبل الطباعة');
        return;
      }
      triggerAutoWhatsAppIfEligible(target, prePrintSnap);
    }
    const completedTestIds = selectedTests
      .filter((t) => {
        const val = results[t.id]?.value;
        return val !== undefined && val !== null && String(val).trim() !== '';
      })
      .map((t) => t.id);

    if (remainingCount > 0) {
      toast.info(`تم استبعاد ${remainingCount} فحص بدون نتيجة تلقائياً من الطباعة.`);
    }

    const currentSize = labProfile?.paperSize || 'A4';
    const qs = new URLSearchParams({
      force: 'true',
      paperSize: currentSize,
      _t: String(Date.now()),
    });
    if (completedTestIds.length > 0) {
      qs.set('testIds', completedTestIds.join(','));
    }
    const printUrl = `/api/samples/${target.id}/print?${qs.toString()}`;
    resetWorkspaceAfterPrintRef.current = true;
    printingSampleNumberRef.current = target.sampleNumber || target.id;
    setPreviewUrl(printUrl);
  }, [
    previewUrl,
    completedCount,
    remainingCount,
    savedSample,
    canSave,
    hasName,
    hasAge,
    hasSex,
    hasTests,
    executeCreateNewSample,
    syncIntoExistingSample,
    triggerAutoWhatsAppIfEligible,
    selectedTests,
    results,
    labProfile?.paperSize,
    toast,
  ]);

  // Download PDF directly
  const handleDownloadPdf = useCallback(async () => {
    if (isDownloadingPdf) return;
    if (completedCount === 0) {
      toast.warning('لا يمكن تصدير PDF: يرجى إدخال نتيجة لفحص واحد على الأقل أولاً.');
      return;
    }
    setIsDownloadingPdf(true);
    try {
      let target = savedSample;
      if (!target?.id) {
        if (!canSave) {
          toast.warning('يرجى إكمال بيانات المريض أولاً قبل حفظ ملف PDF.');
          return;
        }
        target = await executeCreateNewSample();
        if (!target?.id) return;
      } else {
        target = (await syncIntoExistingSample(target.id, target.tests || [])) || target;
      }
      const completedTestIds = selectedTests
        .filter((t) => {
          const val = results[t.id]?.value;
          return val !== undefined && val !== null && String(val).trim() !== '';
        })
        .map((t) => t.id);
      const res = await downloadReportPdf({
        sampleId: target.id,
        sampleNumber: target.sampleNumber,
        patientName: patient.name,
        paperSize: labProfile?.paperSize || 'A4',
        testIds: completedTestIds.length > 0 ? completedTestIds : undefined,
      });
      if (res.ok) {
        toast.success(res.message, 'حفظ PDF');
      } else {
        toast.error(res.message, 'تعذر حفظ PDF');
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر حفظ النتائج قبل التصدير');
    } finally {
      setIsDownloadingPdf(false);
    }
  }, [
    isDownloadingPdf,
    completedCount,
    savedSample,
    canSave,
    executeCreateNewSample,
    syncIntoExistingSample,
    selectedTests,
    results,
    patient.name,
    labProfile?.paperSize,
    toast,
  ]);

  // Print Social Security Receipt (F7)
  const handleReceipt = useCallback(async () => {
    let target = savedSample;
    if (!target?.id) {
      if (!canSave) {
        if (!hasName) toast.warning('يرجى إدخال اسم المريض أولاً');
        else if (!hasAge) toast.warning('يرجى إدخال عمر المريض');
        else if (!hasSex) toast.warning('يرجى تحديد جنس المريض');
        else if (!hasTests) toast.warning('يرجى اختيار فحص واحد على الأقل');
        return;
      }
      target = await executeCreateNewSample({ skipAutoWhatsApp: true });
      if (!target?.id) return;
    } else {
      try {
        target = (await syncIntoExistingSample(target.id, target.tests || [])) || target;
      } catch (err) {
        console.warn('[Receipt] Failed pre-print sample sync:', err);
      }
    }
    const currentSize = labProfile?.paperSize || 'A5';
    const receiptUrl = `/api/samples/${target.id}/receipt?force=true&paperSize=${currentSize}&_t=${Date.now()}`;
    resetWorkspaceAfterPrintRef.current = false;
    printingSampleNumberRef.current = null;
    setPreviewUrl(receiptUrl);
  }, [savedSample, canSave, hasName, hasAge, hasSex, hasTests, executeCreateNewSample, syncIntoExistingSample, labProfile?.paperSize, toast]);

  // Print Thermal POS Invoice Receipt (F4 = instant print, Shift+F4 = POS printer settings)
  const handlePosReceipt = useCallback(async () => {
    if (isPrintingPosReceipt) return;
    let target = savedSample;
    if (!target?.id) {
      if (!canSave) {
        if (!hasName) toast.warning('يرجى إدخال اسم المريض أولاً لطباعة الفاتورة الحرارية');
        else if (!hasAge) toast.warning('يرجى إدخال عمر المريض');
        else if (!hasSex) toast.warning('يرجى تحديد جنس المريض');
        else if (!hasTests) toast.warning('يرجى اختيار فحص واحد على الأقل');
        return;
      }
      target = await executeCreateNewSample({
        skipAutoWhatsApp: true,
        skipAutoPosReceipt: true,
      });
      if (!target?.id) return;
    } else {
      try {
        target = (await syncIntoExistingSample(target.id, target.tests || [])) || target;
      } catch (err) {
        console.warn('[PosReceipt] Failed pre-print sample sync:', err);
      }
    }

    setIsPrintingPosReceipt(true);
    try {
      const res = await printSamplePosReceipt({
        sampleId: String(target.id),
        labProfile,
      });
      if (res.success) {
        lastAutoPrintedPosReceiptFpRef.current = buildPosReceiptPrintFingerprint(target);
        toast.success(`تم إرسال الفاتورة الحرارية (#${target.sampleNumber || target.id}) للطباعة`);
      } else {
        toast.error(res.error || 'تعذر طباعة الفاتورة الحرارية');
      }
    } finally {
      setIsPrintingPosReceipt(false);
    }
  }, [
    isPrintingPosReceipt,
    savedSample,
    canSave,
    hasName,
    hasAge,
    hasSex,
    hasTests,
    executeCreateNewSample,
    syncIntoExistingSample,
    labProfile,
    buildPosReceiptPrintFingerprint,
    toast,
  ]);

  // Print Tube Barcodes (F6 = instant thermal silent print, Shift+F6 = open tube manager modal)
  const handleBarcode = useCallback(
    async (openModal = false) => {
      if (isPrintingBarcode) return;
      let target = savedSample;
      if (!target?.id) {
        if (!canSave) {
          if (!hasName) toast.warning('يرجى إدخال اسم المريض أولاً لطباعة الباركود');
          else if (!hasAge) toast.warning('يرجى إدخال عمر المريض');
          else if (!hasSex) toast.warning('يرجى تحديد جنس المريض');
          else if (!hasTests) toast.warning('يرجى اختيار فحص واحد على الأقل');
          return;
        }
        target = await executeCreateNewSample({ skipAutoWhatsApp: true });
        if (!target?.id) return;
      } else {
        try {
          target = (await syncIntoExistingSample(target.id, target.tests || [])) || target;
        } catch (err) {
          console.warn('[Barcode] Failed pre-print sample sync:', err);
        }
      }

      const hasElectronSilentPrint =
        typeof window !== 'undefined' &&
        Boolean((window as any).electronDesktop && typeof (window as any).electronDesktop.printDocument === 'function');

      if (openModal || !hasElectronSilentPrint) {
        setBarcodeModalSampleId(String(target.id));
        return;
      }

      setIsPrintingBarcode(true);
      try {
        const res = await printSampleBarcodeLabels({
          sampleId: String(target.id),
          labProfile,
          silent: true,
        });
        if (res.success) {
          toast.success(`تم إرسال ملصقات باركود الأنابيب (#${target.sampleNumber || target.id}) للطباعة`);
        } else {
          toast.warning(res.error || 'تعذرت الطباعة الصامتة — تم فتح نافذة إدارة الأنابيب');
          setBarcodeModalSampleId(String(target.id));
        }
      } finally {
        setIsPrintingBarcode(false);
      }
    },
    [
      isPrintingBarcode,
      savedSample,
      canSave,
      hasName,
      hasAge,
      hasSex,
      hasTests,
      executeCreateNewSample,
      syncIntoExistingSample,
      labProfile,
      toast,
    ]
  );

  // Open non-blocking Supervisor Review & Direct WhatsApp Share Modal
  const handleOpenSupervisorReview = useCallback(async () => {
    let target = savedSample;
    if (!target?.id) {
      if (!canSave) {
        if (!hasName) toast.warning('يرجى إدخال اسم المريض أولاً لمشاركة التقرير مع المشرف');
        else if (!hasAge) toast.warning('يرجى إدخال عمر المريض');
        else if (!hasSex) toast.warning('يرجى تحديد جنس المريض');
        else if (!hasTests) toast.warning('يرجى اختيار فحص واحد على الأقل');
        return;
      }
      target = await executeCreateNewSample({ skipAutoWhatsApp: true });
      if (!target?.id) return;
    } else {
      try {
        const synced = await syncIntoExistingSample(target.id, target.tests || []);
        if (!synced?.id) return;
        target = synced;
      } catch (err: any) {
        toast.error(err?.message || 'تعذر حفظ التعديلات قبل مشاركة التقرير مع المشرف');
        return;
      }
    }
    setSupervisorReviewTarget({
      sampleId: String(target.id),
      sampleNumber: target.sampleNumber,
    });
  }, [savedSample, canSave, hasName, hasAge, hasSex, hasTests, executeCreateNewSample, syncIntoExistingSample, toast]);

  // Send WhatsApp (F8) - Supports image or PDF format
  const handleWhatsApp = useCallback(async (overrideFormat?: 'image' | 'pdf') => {
    if (isSendingWhatsAppRef.current) return;
    const activeFormat = overrideFormat || waFormat;
    if (!hasPhone) {
      toast.warning('رقم هاتف المريض مطلوب للإرسال عبر واتساب');
      return;
    }
    if (completedCount === 0) {
      toast.warning('لا يمكن إرسال واتساب: يرجى إدخال نتيجة لفحص واحد على الأقل أولاً.');
      return;
    }

    isSendingWhatsAppRef.current = true;
    setIsSendingWhatsApp(true);
    try {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (inFlightSaveRef.current) {
        try {
          await inFlightSaveRef.current;
        } catch {}
      }

      let target = latestRef.current.savedSample;
      if (!target?.id) {
        if (!canSave) {
          toast.warning('يرجى إكمال بيانات المريض أولاً قبل الإرسال.');
          return;
        }
        target = await executeCreateNewSample({ skipAutoWhatsApp: true });
      } else {
        target = (await syncIntoExistingSample(target.id, target.tests || [])) || target;
      }
      if (!target?.id) return;

      const snap = latestRef.current;
      const completedTestIds = snap.selectedTests
        .filter((t) => {
          const val = snap.results[t.id]?.value;
          return val !== undefined && val !== null && String(val).trim() !== '';
        })
        .map((t) => t.id);

      const currentLabName = labProfile?.labName || 'مختبر لابريو للتحليلات الطبية';
      const caption = `مرحباً ${snap.patient.name}، يسر ${currentLabName} إرفاق نتائج فحصكم رقم (#${target.sampleNumber || target.id}). نتمنى لكم دوام الصحة والعافية.`;
      const phone = snap.normalizedPhone || normalizedPhone;

      toast.info(
        activeFormat === 'pdf'
          ? 'جاري تجهيز ملف PDF وإرساله عبر واتساب...'
          : 'جاري تجهيز صورة التقرير وفتح واتساب لمحادثة المريض...'
      );
      const shareResult = await shareReportToWhatsApp({
        sampleId: target.id,
        phone,
        caption,
        format: activeFormat,
        paperSize: labProfile?.paperSize || 'A4',
        testIds: completedTestIds.length > 0 ? completedTestIds : undefined,
      });
      if (
        shareResult.ok &&
        (shareResult.deliveryState === 'queued' || shareResult.deliveryState === 'opened_manual')
      ) {
        toast.warning(shareResult.message, 'واتساب');
      } else if (shareResult.ok) {
        toast.success(shareResult.message);
      } else {
        toast.error(shareResult.message, 'واتساب');
      }
    } catch (err: any) {
      toast.error(err?.message || 'فشل في إرسال التقرير عبر واتساب');
    } finally {
      isSendingWhatsAppRef.current = false;
      setIsSendingWhatsApp(false);
    }
  }, [
    waFormat,
    hasPhone,
    completedCount,
    canSave,
    executeCreateNewSample,
    syncIntoExistingSample,
    labProfile,
    normalizedPhone,
    toast,
  ]);

  // Execute manual WhatsApp send to the referring doctor (never marks patient sample DELIVERED)
  const executeDoctorWhatsAppSend = useCallback(
    async (activeFormat: 'image' | 'pdf') => {
      if (isSendingDoctorWhatsAppRef.current) return;
      const snapPre = latestRef.current;
      const matchedDoc =
        (snapPre.patient.doctorId && Array.isArray(snapPre.doctors)
          ? snapPre.doctors.find((d) => String(d.id) === String(snapPre.patient.doctorId))
          : null) ||
        (snapPre.savedSample?.doctor &&
        (!snapPre.patient.doctorId || String(snapPre.savedSample.doctor.id) === String(snapPre.patient.doctorId))
          ? snapPre.savedSample.doctor
          : null) ||
        (!snapPre.savedSample?.doctorId &&
        snapPre.savedSample?.patient?.referringDoctor &&
        (!snapPre.patient.doctorId ||
          String(snapPre.savedSample.patient.referringDoctor.id) === String(snapPre.patient.doctorId))
          ? snapPre.savedSample.patient.referringDoctor
          : null);
      const docPhone = isValidWhatsAppPhone(matchedDoc?.phone || '')
        ? normalizeIraqiPhone(matchedDoc?.phone || '')
        : '';
      const docName = String(
        matchedDoc?.name || snapPre.patient.doctorName || snapPre.savedSample?.referringDoctorName || ''
      ).trim();

      if (!docPhone) {
        toast.warning(
          docName
            ? `لا يوجد رقم هاتف صحيح مسجل للطبيب (${formatReferringDoctorLabel(docName)})`
            : 'يرجى اختيار الطبيب المحيل والتأكد من توفر رقم هاتفه أولاً.'
        );
        return;
      }

      isSendingDoctorWhatsAppRef.current = true;
      setIsSendingDoctorWhatsApp(true);
      try {
        if (autoSaveTimerRef.current) {
          clearTimeout(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
        }
        if (inFlightSaveRef.current) {
          try {
            await inFlightSaveRef.current;
          } catch {}
        }

        let target = latestRef.current.savedSample;
        if (!target?.id) {
          const liveNow = latestRef.current;
          const liveHasName = liveNow.patient.name.trim().length > 0;
          const liveHasAge = Boolean(
            liveNow.patient.ageYears !== '' ||
              liveNow.patient.ageMonths !== '' ||
              liveNow.patient.ageDays !== '' ||
              liveNow.patient.birthDate
          );
          const liveHasSex = liveNow.patient.gender === 'MALE' || liveNow.patient.gender === 'FEMALE';
          const liveHasTests = liveNow.selectedTests.length > 0;
          if (!(liveHasName && liveHasAge && liveHasSex && liveHasTests)) {
            toast.warning('يرجى إكمال بيانات المريض أولاً قبل الإرسال للطبيب.');
            return;
          }
          target = await executeCreateNewSample({ skipAutoWhatsApp: true, skipAutoPosReceipt: true });
        } else {
          target = (await syncIntoExistingSample(target.id, target.tests || [])) || target;
        }
        if (!target?.id) return;

        const snap = latestRef.current;
        const completedTestsList = snap.selectedTests.filter((t) => {
          const val = snap.results[t.id]?.value;
          return val !== undefined && val !== null && !isPlaceholderMissing(val);
        });
        const completedTestIds = completedTestsList.map((t) => t.id);
        if (completedTestIds.length === 0) {
          toast.warning('لا يمكن الإرسال للطبيب: يرجى إدخال نتيجة لفحص واحد على الأقل أولاً.');
          return;
        }

        const currentLabName = labProfile?.labName || 'مختبر لابريو للتحليلات الطبية';
        const ageStr = formatClinicalAge({
          ageYears: snap.patient.ageYears === '' ? undefined : Number(snap.patient.ageYears),
          ageMonths: snap.patient.ageMonths === '' ? undefined : Number(snap.patient.ageMonths),
          ageDays: snap.patient.ageDays === '' ? undefined : Number(snap.patient.ageDays),
          birthDate: snap.patient.birthDate || undefined,
        });
        const sexStr = snap.patient.gender === 'FEMALE' ? 'أنثى' : snap.patient.gender === 'MALE' ? 'ذكر' : '';
        const patientMeta = [ageStr && ageStr !== '-' ? ageStr : '', sexStr].filter(Boolean).join(' • ');
        const waLines = completedTestsList.map((t) => {
          const r = snap.results[t.id];
          const rawVal = String(r?.value || '').trim();
          const isStructured = rawVal.startsWith('{') || rawVal.startsWith('[') || rawVal.includes('\n');
          let resolvedFlag: string | undefined;
          if (!isStructured && r) {
            if (r.status === 'LOW') {
              resolvedFlag = 'LOW';
            } else if (r.status === 'HIGH') {
              resolvedFlag = 'HIGH';
            } else if (r.status === 'PANIC') {
              resolvedFlag = r.arrow === '↓' ? 'PANIC_LOW' : 'PANIC_HIGH';
            }
          }
          return {
            name: t.name || t.code || 'Test',
            value: isStructured ? 'التفاصيل الكاملة مرفقة في التقرير المصوّر أدناه' : rawVal,
            unit: isStructured ? '' : (r?.unit || t.unit || ''),
            flag: resolvedFlag,
          };
        });
        const caption = buildDoctorResultWhatsAppMessage({
          labName: currentLabName,
          doctorName: docName,
          patientName: snap.patient.name || 'المريض',
          patientMeta,
          sampleNumber: target.sampleNumber || target.id,
          lines: waLines,
        });

        const docLabel = formatReferringDoctorLabel(docName);
        toast.info(
          activeFormat === 'pdf'
            ? `جاري تجهيز ملف PDF وإرساله إلى واتساب ${docLabel}...`
            : `جاري تجهيز التقرير وإرساله إلى واتساب ${docLabel}...`
        );
        const shareResult = await shareReportToWhatsApp({
          sampleId: target.id,
          phone: docPhone,
          caption,
          format: activeFormat,
          paperSize: labProfile?.paperSize || 'A4',
          testIds: completedTestIds,
          recipientRole: 'DOCTOR',
          doctorName: docName || undefined,
          markDelivered: false,
        });
        if (
          shareResult.ok &&
          (shareResult.deliveryState === 'queued' || shareResult.deliveryState === 'opened_manual')
        ) {
          toast.warning(shareResult.message, 'واتساب الطبيب');
        } else if (shareResult.ok) {
          toast.success(shareResult.message, 'واتساب الطبيب');
        } else {
          toast.error(shareResult.message, 'واتساب الطبيب');
        }
      } catch (err: any) {
        toast.error(err?.message || 'فشل في إرسال التقرير للطبيب المحيل عبر واتساب');
      } finally {
        isSendingDoctorWhatsAppRef.current = false;
        setIsSendingDoctorWhatsApp(false);
      }
    },
    [canSave, executeCreateNewSample, syncIntoExistingSample, labProfile, toast]
  );

  // Manual Send to Referring Doctor: 1-click direct when complete; confirm ONLY if tests are incomplete
  const handleDoctorWhatsApp = useCallback(
    (overrideFormat?: 'image' | 'pdf') => {
      if (isSendingDoctorWhatsAppRef.current) return;
      const activeFormat = overrideFormat || waFormat;
      if (!hasDoctorSelected) {
        toast.warning('يرجى اختيار الطبيب المحيل أولاً في بطاقة المريض.');
        return;
      }
      if (!hasDoctorPhone) {
        toast.warning(
          `لا يوجد رقم هاتف مسجل للطبيب (${formatReferringDoctorLabel(doctorDisplayName)}) — يمكنك إضافة رقمه من بطاقة المريض.`
        );
        return;
      }
      if (completedCount === 0) {
        toast.warning('لا يمكن الإرسال للطبيب: يرجى إدخال نتيجة لفحص واحد على الأقل أولاً.');
        return;
      }
      if (missingDoctorTestsCount > 0) {
        setPendingIncompleteDoctorSendFormat(activeFormat);
        return;
      }
      void executeDoctorWhatsAppSend(activeFormat);
    },
    [
      waFormat,
      hasDoctorSelected,
      hasDoctorPhone,
      doctorDisplayName,
      completedCount,
      missingDoctorTestsCount,
      executeDoctorWhatsAppSend,
      toast,
    ]
  );

  // New Patient (F1): automatically saves current patient/order before starting a fresh patient
  const handleNewPatient = useCallback(async () => {
    const patientNameBeforeSave = latestRef.current.patient.name.trim();
    const flushRes = await flushCurrentPatient('new-patient');

    if (flushRes.kind === 'warning') {
      setShowResetConfirm(true);
      return;
    }

    if (flushRes.kind === 'error') {
      toast.error(flushRes.errorMessage || 'تعذر حفظ المريض الحالي قبل الانتقال لمريض جديد');
      return;
    }

    if (flushRes.saved && flushRes.kind === 'sample') {
      const label = flushRes.sampleNumber ? ` (#${flushRes.sampleNumber})` : '';
      executeNewPatientReset({
        type: 'success',
        message: `تم حفظ المريض (${patientNameBeforeSave})${label} تلقائياً — جاهز لمريض جديد`,
      });
      return;
    }

    if (flushRes.saved && flushRes.kind === 'patient') {
      executeNewPatientReset({
        type: 'success',
        message: `تم حفظ بيانات المريض (${patientNameBeforeSave}) تلقائياً — جاهز لمريض جديد`,
      });
      return;
    }

    executeNewPatientReset();
  }, [flushCurrentPatient, executeNewPatientReset, toast]);

  // --------------------------------------------------------------------------
  // Keyboard Shortcuts Listener (F1, F4, F6, F7, F8, F9, F10)
  // --------------------------------------------------------------------------
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F9') {
        e.preventDefault();
        handleSave();
      } else if (e.key === 'F10') {
        e.preventDefault();
        handlePrint();
      } else if (e.key === 'F4' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (e.shiftKey) {
          setShowPosReceiptSettings(true);
        } else {
          void handlePosReceipt();
        }
      } else if (e.key === 'F6') {
        e.preventDefault();
        void handleBarcode(Boolean(e.shiftKey));
      } else if (e.key === 'F7') {
        e.preventDefault();
        handleReceipt();
      } else if (e.key === 'F8') {
        e.preventDefault();
        handleWhatsApp();
      } else if (e.key === 'F1') {
        e.preventDefault();
        handleNewPatient();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSave, handlePrint, handlePosReceipt, handleBarcode, handleReceipt, handleWhatsApp, handleNewPatient]);

  // Synchronize Top Header Actions (New Patient, Print, Barcode, POS Receipt, WhatsApp) & Today's Patients binding
  useEffect(() => {
    const handleLabryoAction = (e: any) => {
      const action = e.detail?.action;
      if (action === 'new-patient') {
        handleNewPatient();
      } else if (action === 'print') {
        handlePrint();
      } else if (action === 'barcode') {
        void handleBarcode(Boolean(e.detail?.openModal));
      } else if (action === 'pos-receipt') {
        if (e.detail?.openSettings) {
          setShowPosReceiptSettings(true);
        } else {
          void handlePosReceipt();
        }
      } else if (action === 'receipt') {
        handleReceipt();
      } else if (action === 'whatsapp') {
        handleWhatsApp();
      } else if (action === 'doctor-whatsapp') {
        handleDoctorWhatsApp();
      } else if (action === 'save') {
        handleSave();
      }
    };

    const handleBindSavedSample = (e: any) => {
      const sample = e.detail?.sample;
      const mode = e.detail?.mode as 'EDIT' | 'PRINT' | 'WHATSAPP' | undefined;
      if (!sample?.id) return;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      const pId = sample.patientId || sample.patient?.id || null;
      knownPatientIdRef.current = pId ? String(pId) : null;
      lastAutoPrintedPosReceiptFpRef.current = null;
      latestRef.current.savedSample = sample;
      setSavedSample(sample);
      setIsEditingNetPrice(false);
      setIsEditingPaidAmount(false);
      workspace.setActiveSampleId?.(String(sample.id));

      // Defer fingerprint sync slightly so React commits workspace state before marking clean
      setTimeout(() => {
        const snap = latestRef.current;
        lastSavedPatientFpRef.current = snap.currentPatientFp;
        lastSavedResultsFpRef.current = snap.currentResultsFp;
        lastSavedSampleFpRef.current = snap.currentSampleFp;

        if (mode === 'PRINT') {
          const currentSize = labProfile?.paperSize || 'A4';
          const completedIds = (Array.isArray(sample.tests) ? sample.tests : [])
            .filter((st: any) => st?.resultValue !== undefined && st?.resultValue !== null && String(st.resultValue).trim() !== '')
            .map((st: any) => st.testId || st.test?.id)
            .filter(Boolean);
          if (completedIds.length === 0) {
            toast.warning('لا يمكن طباعة التقرير: يرجى إدخال نتيجة لفحص واحد على الأقل أولاً.');
            return;
          }
          const qs = new URLSearchParams({
            force: 'true',
            paperSize: currentSize,
            testIds: completedIds.join(','),
            _t: String(Date.now()),
          });
          resetWorkspaceAfterPrintRef.current = true;
          printingSampleNumberRef.current = sample.sampleNumber || sample.id;
          setPreviewUrl(`/api/samples/${encodeURIComponent(sample.id)}/print?${qs.toString()}`);
        } else if (mode === 'WHATSAPP') {
          const phone = normalizeIraqiPhone(sample.patient?.phone || '');
          const completedIds = (Array.isArray(sample.tests) ? sample.tests : [])
            .filter((st: any) => st?.resultValue !== undefined && st?.resultValue !== null && String(st.resultValue).trim() !== '')
            .map((st: any) => st.testId || st.test?.id)
            .filter(Boolean);
          if (!phone) {
            toast.warning('رقم هاتف المريض مطلوب للإرسال عبر واتساب');
            return;
          }
          if (completedIds.length === 0) {
            toast.warning('لا يمكن إرسال واتساب: يرجى إدخال نتيجة لفحص واحد على الأقل أولاً.');
            return;
          }
          const currentLabName = labProfile?.labName || 'مختبر لابريو للتحليلات الطبية';
          const caption = `مرحباً ${sample.patient?.name || ''}، يسر ${currentLabName} إرفاق نتائج فحصكم رقم (#${sample.sampleNumber || sample.id}). نتمنى لكم دوام الصحة والعافية.`;
          toast.info('جاري تجهيز التقرير وإرساله عبر واتساب...');
          void shareReportToWhatsApp({
            sampleId: sample.id,
            phone,
            caption,
            format: waFormat,
            paperSize: labProfile?.paperSize || 'A4',
            testIds: completedIds,
          }).then((shareResult) => {
            if (
              shareResult.ok &&
              (shareResult.deliveryState === 'queued' || shareResult.deliveryState === 'opened_manual')
            ) {
              toast.warning(shareResult.message, 'واتساب');
            } else if (shareResult.ok) {
              toast.success(shareResult.message);
            } else {
              toast.error(shareResult.message, 'واتساب');
            }
          });
        }
      }, 60);
    };

    window.addEventListener('labryo-action', handleLabryoAction);
    window.addEventListener('labryo-bind-saved-sample', handleBindSavedSample);
    return () => {
      window.removeEventListener('labryo-action', handleLabryoAction);
      window.removeEventListener('labryo-bind-saved-sample', handleBindSavedSample);
    };
  }, [handleNewPatient, handlePrint, handleBarcode, handlePosReceipt, handleReceipt, handleWhatsApp, handleDoctorWhatsApp, handleSave, labProfile, waFormat, toast, workspace]);

  return (
    <div
      className="unified-action-bar"
      style={{
        height: '50px',
        minHeight: '50px',
        maxHeight: '50px',
        backgroundColor: 'var(--bg-card)',
        borderTop: '1px solid var(--border-color)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'nowrap',
        gap: '8px',
        padding: '0 10px',
        boxSizing: 'border-box',
        flexShrink: 0,
        overflowX: 'auto',
        overflowY: 'hidden',
        zIndex: 20,
        transition: 'background-color 0.15s ease, border-color 0.15s ease',
        ...style,
      }}
    >
      {/* 1. Right to Left Actions (In RTL layout: Save is rightmost) */}
      <div
        className="unified-action-bar-group"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          flexWrap: 'nowrap',
          flexShrink: 0,
        }}
      >
        {/* Save (F9) Primary Teal */}
        <button
          type="button"
          data-shift-nav="save-btn"
          onClick={handleSave}
          disabled={!canSave}
          title="حفظ الطلب والنتائج (F9)"
          style={{
            height: '34px',
            padding: '0 10px',
            backgroundColor: canSave ? '#0f766e' : 'var(--border-color)',
            color: canSave ? '#ffffff' : 'var(--text-dim)',
            border: 'none',
            borderRadius: '7px',
            fontSize: '12.5px',
            fontWeight: 700,
            cursor: canSave ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            transition: 'background-color 0.15s ease',
          }}
        >
          {isProcessing ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          <span>حفظ</span>
          <span
            className="action-kbd-hint"
            style={{
              fontSize: '10px',
              backgroundColor: canSave ? '#0b5f58' : 'var(--bg-card-subtle)',
              color: canSave ? '#ffffff' : 'var(--text-dim)',
              padding: '1px 4px',
              borderRadius: '4px',
              direction: 'ltr',
              unicodeBidi: 'isolate',
            }}
          >
            F9
          </span>
        </button>

        {/* Print report (F10) */}
        <button
          type="button"
          onClick={handlePrint}
          disabled={!canPrint}
          title="طباعة التقرير (F10)"
          style={{
            height: '34px',
            padding: '0 7px',
            backgroundColor: canPrint ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
            color: canPrint ? 'var(--text-main)' : 'var(--text-dim)',
            border: '1px solid var(--border-color)',
            borderRadius: '7px',
            fontSize: '12px',
            fontWeight: 600,
            cursor: canPrint ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            transition: 'all 0.15s ease',
          }}
        >
          <Printer size={13} />
          <span>طباعة</span>
          <span
            className="action-kbd-hint"
            style={{
              fontSize: '10px',
              color: 'var(--text-muted)',
              backgroundColor: 'var(--bg-card-hover)',
              padding: '1px 4px',
              borderRadius: '4px',
              direction: 'ltr',
              unicodeBidi: 'isolate',
            }}
          >
            F10
          </span>
        </button>

        {/* Barcode Tube Labels Split Button (F6 = Instant Print, Icon = Manage Tubes Modal) */}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => void handleBarcode(false)}
            disabled={!canPrint || isPrintingBarcode}
            title="طباعة ملصقات باركود الأنابيب مباشرة على الطابعة الحرارية (F6) — أو Shift+F6 لإدارة الأنابيب"
            style={{
              height: '34px',
              padding: '0 7px',
              backgroundColor: canPrint ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
              color: canPrint ? 'var(--text-main)' : 'var(--text-dim)',
              border: '1px solid var(--border-color)',
              borderRadius: '7px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: canPrint && !isPrintingBarcode ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              whiteSpace: 'nowrap',
              flexShrink: 0,
              transition: 'all 0.15s ease',
            }}
          >
            {isPrintingBarcode ? (
              <Loader2 size={13} className="animate-spin" color="#7c3aed" />
            ) : (
              <Barcode size={13} color="#7c3aed" />
            )}
            <span>باركود</span>
            <span
              className="action-kbd-hint"
              style={{
                fontSize: '10px',
                color: 'var(--text-muted)',
                backgroundColor: 'var(--bg-card-hover)',
                padding: '1px 4px',
                borderRadius: '4px',
                direction: 'ltr',
                unicodeBidi: 'isolate',
              }}
            >
              F6
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleBarcode(true)}
            disabled={!canPrint || isPrintingBarcode}
            aria-label="إدارة أنابيب وملصقات الباركود"
            title="فتح نافذة إدارة الأنابيب (سحب، طباعة أنبوب منفرد، رفض وإعادة سحب، أنبوب فرعي)"
            style={{
              height: '34px',
              width: '28px',
              padding: 0,
              backgroundColor: canPrint ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
              color: canPrint ? '#7c3aed' : 'var(--text-dim)',
              border: '1px solid var(--border-color)',
              borderRadius: '7px',
              cursor: canPrint && !isPrintingBarcode ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              transition: 'all 0.15s ease',
            }}
          >
            <SlidersHorizontal size={13} />
          </button>
        </div>

        {/* Social Security Receipt (F7) */}
        <button
          type="button"
          onClick={handleReceipt}
          disabled={!canPrint}
          title="طباعة وصل مالي رسمي لغرض الضمان الاجتماعي أو التأمين (F7)"
          style={{
            height: '34px',
            padding: '0 7px',
            backgroundColor: canPrint ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
            color: canPrint ? 'var(--text-main)' : 'var(--text-dim)',
            border: '1px solid var(--border-color)',
            borderRadius: '7px',
            fontSize: '12px',
            fontWeight: 600,
            cursor: canPrint ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            transition: 'all 0.15s ease',
          }}
        >
          <Receipt size={13} color="#0284c7" />
          <span>وصل ضمان</span>
          <span
            className="action-kbd-hint"
            style={{
              fontSize: '10px',
              color: 'var(--text-muted)',
              backgroundColor: 'var(--bg-card-hover)',
              padding: '1px 4px',
              borderRadius: '4px',
              direction: 'ltr',
              unicodeBidi: 'isolate',
            }}
          >
            F7
          </span>
        </button>

        {/* Thermal POS Invoice Split Button (F4 = Instant Print, Icon = POS Printer Settings) */}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => void handlePosReceipt()}
            disabled={!canPrint || isPrintingPosReceipt}
            title="طباعة فاتورة كاشير حرارية مباشرة (F4) — أو Shift+F4 لإعدادات الطابعة الحرارية"
            style={{
              height: '34px',
              padding: '0 7px',
              backgroundColor: canPrint ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-card-subtle)',
              color: canPrint ? '#0f766e' : 'var(--text-dim)',
              border: canPrint ? '1px solid rgba(15, 118, 110, 0.42)' : '1px solid var(--border-color)',
              borderRadius: '7px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: canPrint && !isPrintingPosReceipt ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              whiteSpace: 'nowrap',
              flexShrink: 0,
              transition: 'all 0.15s ease',
            }}
          >
            {isPrintingPosReceipt ? (
              <Loader2 size={13} className="animate-spin" color="#0f766e" />
            ) : (
              <ReceiptText size={13} color="#0f766e" />
            )}
            <span>فاتورة</span>
            <span
              className="action-kbd-hint"
              style={{
                fontSize: '10px',
                color: canPrint ? '#0f766e' : 'var(--text-muted)',
                backgroundColor: canPrint ? 'rgba(15, 118, 110, 0.14)' : 'var(--bg-card-hover)',
                padding: '1px 4px',
                borderRadius: '4px',
                direction: 'ltr',
                unicodeBidi: 'isolate',
              }}
            >
              F4
            </span>
          </button>
          <button
            type="button"
            onClick={() => setShowPosReceiptSettings(true)}
            aria-label="إعدادات طابعة الفواتير الحرارية"
            title="إعدادات طابعة الفواتير الحرارية (80mm / 58mm ودرج النقود) — Shift+F4"
            style={{
              height: '34px',
              width: '28px',
              padding: 0,
              backgroundColor: 'var(--bg-input)',
              color: '#0f766e',
              border: '1px solid rgba(15, 118, 110, 0.35)',
              borderRadius: '7px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              transition: 'all 0.15s ease',
            }}
          >
            <SlidersHorizontal size={13} />
          </button>
        </div>

        {/* Save PDF */}
        <button
          type="button"
          onClick={handleDownloadPdf}
          disabled={completedCount === 0 || isProcessing || isDownloadingPdf}
          title={
            completedCount === 0
              ? 'أدخل نتيجة لفحص واحد على الأقل لحفظ ملف PDF'
              : 'حفظ النتيجة كملف PDF'
          }
          style={{
            height: '34px',
            padding: '0 7px',
            backgroundColor: completedCount > 0 ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
            color: completedCount > 0 ? 'var(--text-main)' : 'var(--text-dim)',
            border: '1px solid var(--border-color)',
            borderRadius: '7px',
            fontSize: '12px',
            fontWeight: 600,
            cursor: completedCount > 0 && !isDownloadingPdf ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            transition: 'all 0.15s ease',
          }}
        >
          {isDownloadingPdf ? <Loader2 size={13} className="animate-spin" /> : <FileDown size={13} color="#dc2626" />}
          <span>PDF</span>
        </button>

        {/* WhatsApp (F8) + Image/PDF toggle */}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => handleWhatsApp()}
            disabled={!(hasPhone && completedCount > 0 && !isProcessing && !isSendingWhatsApp)}
            title={
              !hasPhone
                ? 'أدخل رقم هاتف المريض للإرسال عبر واتساب'
                : completedCount === 0
                ? 'أدخل نتيجة لفحص واحد على الأقل للإرسال عبر واتساب'
                : waFormat === 'pdf'
                ? 'إرسال التقرير كملف PDF عبر واتساب (F8)'
                : 'إرسال التقرير كصورة عبر واتساب (F8)'
            }
            style={{
              height: '34px',
              padding: '0 7px',
              backgroundColor: hasPhone && completedCount > 0 ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
              color: hasPhone && completedCount > 0 ? 'var(--text-main)' : 'var(--text-dim)',
              border: '1px solid var(--border-color)',
              borderRadius: '7px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: hasPhone && completedCount > 0 && !isProcessing && !isSendingWhatsApp ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              whiteSpace: 'nowrap',
              flexShrink: 0,
              transition: 'all 0.15s ease',
            }}
          >
            {isSendingWhatsApp ? (
              <Loader2 size={13} className="animate-spin" color="#16a34a" />
            ) : (
              <Send size={13} color="#16a34a" />
            )}
            <span>واتساب</span>
            <span
              className="action-kbd-hint"
              style={{
                fontSize: '10px',
                color: 'var(--text-muted)',
                backgroundColor: 'var(--bg-card-hover)',
                padding: '1px 4px',
                borderRadius: '4px',
                direction: 'ltr',
                unicodeBidi: 'isolate',
              }}
            >
              F8
            </span>
          </button>
          <button
            type="button"
            onClick={() => setWaFormat((prev) => (prev === 'image' ? 'pdf' : 'image'))}
            title={waFormat === 'image' ? 'التبديل لإرسال النتيجة كملف PDF' : 'التبديل لإرسال النتيجة كصورة'}
            style={{
              height: '34px',
              padding: '0 6px',
              backgroundColor: waFormat === 'pdf' ? 'rgba(220, 38, 38, 0.1)' : 'var(--bg-input)',
              color: waFormat === 'pdf' ? '#dc2626' : 'var(--text-muted)',
              border: waFormat === 'pdf' ? '1px solid rgba(220, 38, 38, 0.35)' : '1px solid var(--border-color)',
              borderRadius: '7px',
              fontSize: '10.5px',
              fontWeight: 800,
              whiteSpace: 'nowrap',
              flexShrink: 0,
              cursor: 'pointer',
            }}
          >
            {waFormat === 'pdf' ? 'PDF' : 'صورة'}
          </button>
          <button
            type="button"
            onClick={() => handleDoctorWhatsApp()}
            disabled={!canSendDoctorWhatsApp}
            aria-label="إرسال النتيجة يدوياً للطبيب المحيل عبر واتساب"
            title={
              !hasDoctorSelected
                ? 'اختر الطبيب المحيل أولاً من بطاقة المريض'
                : !hasDoctorPhone
                  ? `لا يوجد رقم هاتف مسجل للطبيب (${formatReferringDoctorLabel(doctorDisplayName)})`
                  : completedCount === 0
                    ? 'أدخل نتيجة لفحص واحد على الأقل للإرسال للطبيب المحيل'
                    : `إرسال التقرير يدوياً (${waFormat === 'pdf' ? 'PDF' : 'صورة'}) إلى واتساب ${formatReferringDoctorLabel(doctorDisplayName)} (${selectedDoctor?.phone || normalizedDoctorPhone})`
            }
            style={{
              height: '34px',
              padding: '0 7px',
              backgroundColor: canSendDoctorWhatsApp ? 'rgba(2, 132, 199, 0.12)' : 'var(--bg-card-subtle)',
              color: canSendDoctorWhatsApp ? '#0284c7' : 'var(--text-dim)',
              border: canSendDoctorWhatsApp
                ? '1px solid rgba(2, 132, 199, 0.45)'
                : '1px solid var(--border-color)',
              borderRadius: '7px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: canSendDoctorWhatsApp ? 'pointer' : 'not-allowed',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              whiteSpace: 'nowrap',
              flexShrink: 0,
              transition: 'all 0.15s ease',
            }}
          >
            {isSendingDoctorWhatsApp ? (
              <Loader2 size={13} className="animate-spin" color="#0284c7" />
            ) : (
              <Stethoscope size={13} color={canSendDoctorWhatsApp ? '#0284c7' : 'currentColor'} />
            )}
            <span>للطبيب</span>
            {hasDoctorPhone && (
              <span
                aria-hidden="true"
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  backgroundColor: completedCount > 0 ? '#16a34a' : '#0284c7',
                  flexShrink: 0,
                }}
              />
            )}
          </button>
        </div>

        {/* Advisory Supervisor Review & Direct WhatsApp Share (non-blocking) */}
        <button
          type="button"
          onClick={() => void handleOpenSupervisorReview()}
          disabled={!(completedCount > 0 && !isProcessing)}
          title="مراجعة المشرف داخل البرنامج أو مشاركة التقرير مباشرةً لواتساب المشرف (بدون قفل التسليم)"
          style={{
            height: '34px',
            padding: '0 7px',
            backgroundColor: completedCount > 0 ? 'rgba(217, 119, 6, 0.1)' : 'var(--bg-card-subtle)',
            color: completedCount > 0 ? '#b45309' : 'var(--text-dim)',
            border: completedCount > 0 ? '1px solid rgba(217, 119, 6, 0.4)' : '1px solid var(--border-color)',
            borderRadius: '7px',
            fontSize: '12px',
            fontWeight: 700,
            cursor: completedCount > 0 && !isProcessing ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            transition: 'all 0.15s ease',
          }}
        >
          <UserCheck size={13} />
          <span>المشرف</span>
        </button>

        {/* New patient (F1) */}
        <button
          type="button"
          onClick={handleNewPatient}
          title="بدء مريض جديد (F1)"
          style={{
            height: '34px',
            padding: '0 7px',
            backgroundColor: 'var(--bg-input)',
            color: 'var(--text-main)',
            border: '1px solid var(--border-color)',
            borderRadius: '7px',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            transition: 'all 0.15s ease',
          }}
        >
          <UserPlus size={13} />
          <span>مريض جديد</span>
          <span
            className="action-kbd-hint"
            style={{
              fontSize: '10px',
              color: 'var(--text-muted)',
              backgroundColor: 'var(--bg-card-hover)',
              padding: '1px 4px',
              borderRadius: '4px',
              direction: 'ltr',
              unicodeBidi: 'isolate',
            }}
          >
            F1
          </span>
        </button>
      </div>

      {/* 2. Middle & Left Side: Discount Control + Compact Sample Pill + Test Count + Total */}
      <div
        className="unified-action-bar-group"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexWrap: 'nowrap',
          justifyContent: 'flex-end',
          flexShrink: 0,
        }}
      >
        {/* Interactive Payment & Discount Controls: Received Amount Input + Direct Post-Discount Net Price Input */}
        {invoice.canSeePrices && invoice.grossTotal > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: 'var(--bg-card-subtle)',
              border:
                invoice.remainingBalance > 0
                  ? '1px solid rgba(220, 38, 38, 0.45)'
                  : '1px solid var(--border-color)',
              borderRadius: '7px',
              padding: '2px 7px',
              height: '34px',
              flexShrink: 0,
            }}
          >
            {/* Received Amount Input (defaults to full netTotal; editing below netTotal records debt) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
              <label
                htmlFor="labryo-paid-amount-input"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  fontSize: '11px',
                  fontWeight: 700,
                  color: invoice.remainingBalance > 0 ? '#dc2626' : 'var(--text-muted)',
                  whiteSpace: 'nowrap',
                }}
              >
                <Banknote size={12} color={invoice.remainingBalance > 0 ? '#dc2626' : 'var(--accent-teal)'} />
                <span>المستلم:</span>
              </label>
              <input
                id="labryo-paid-amount-input"
                type="text"
                lang="en"
                inputMode="numeric"
                aria-label="المبلغ المستلم من الزبون"
                title="المبلغ المستلم من الزبون بالدينار العراقي (الافتراضي كامل المبلغ؛ عند كتابة مبلغ أقل يُسجّل المتبقي كدين)"
                value={isEditingPaidAmount ? paidAmountDraft : invoice.paidAmount.toLocaleString('en-US')}
                onFocus={(e) => {
                  paidAmountBeforeEditRef.current = invoice.paidAmount;
                  setIsEditingPaidAmount(true);
                  setPaidAmountDraft(String(invoice.paidAmount));
                  requestAnimationFrame(() => e.target.select());
                }}
                onChange={(e) => {
                  const raw = toEnglishDigits(e.target.value);
                  setPaidAmountDraft(raw);
                  if (!raw.trim()) return;
                  const parsed = parseIraqiPriceInput(raw);
                  if (parsed !== null && parsed <= invoice.netTotal) {
                    workspace.setPaidAmount(parsed);
                  }
                }}
                onBlur={() => {
                  if (isEditingPaidAmount) {
                    commitPaidAmountInput(paidAmountDraft);
                    setIsEditingPaidAmount(false);
                    paidAmountBeforeEditRef.current = null;
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitPaidAmountInput(paidAmountDraft);
                    setIsEditingPaidAmount(false);
                    paidAmountBeforeEditRef.current = null;
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    const prevPaid = paidAmountBeforeEditRef.current;
                    paidAmountBeforeEditRef.current = null;
                    setIsEditingPaidAmount(false);
                    if (prevPaid !== null) {
                      workspace.setPaidAmount(prevPaid);
                      setPaidAmountDraft(String(prevPaid));
                    }
                    e.currentTarget.blur();
                  }
                }}
                style={{
                  width: '68px',
                  height: '24px',
                  padding: '0 5px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  color: invoice.remainingBalance > 0 ? '#dc2626' : 'var(--text-main)',
                  backgroundColor: 'var(--bg-input)',
                  border:
                    invoice.remainingBalance > 0
                      ? '1.5px solid #dc2626'
                      : '1px solid var(--border-color)',
                  borderRadius: '5px',
                  outline: 'none',
                  textAlign: 'center',
                  direction: 'ltr',
                  unicodeBidi: 'isolate',
                  boxSizing: 'border-box',
                }}
              />
              {invoice.remainingBalance > 0 && (
                <span
                  title={`المتبقي غير المسدد (دين على المريض): ${invoice.remainingBalance.toLocaleString('en-US')} د.ع`}
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 800,
                    color: '#dc2626',
                    backgroundColor: 'rgba(220, 38, 38, 0.1)',
                    border: '1px solid rgba(220, 38, 38, 0.3)',
                    borderRadius: '5px',
                    padding: '1px 5px',
                    whiteSpace: 'nowrap',
                  }}
                >
                  دين:{' '}
                  <span style={{ direction: 'ltr', unicodeBidi: 'isolate', display: 'inline-block' }}>
                    {invoice.remainingBalance.toLocaleString('en-US')}
                  </span>
                </span>
              )}
            </div>

            {/* Divider */}
            <span
              aria-hidden="true"
              style={{
                width: '1px',
                height: '18px',
                backgroundColor: 'var(--border-color)',
                flexShrink: 0,
              }}
            />

            {/* Direct Post-Discount Net Price Input */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
              <label
                htmlFor="labryo-net-price-input"
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  color: invoice.discountMode === 'CUSTOM_NET' ? 'var(--accent-teal)' : 'var(--text-muted)',
                  whiteSpace: 'nowrap',
                }}
              >
                بعد الخصم:
              </label>
              <input
                id="labryo-net-price-input"
                type="text"
                lang="en"
                inputMode="numeric"
                aria-label="السعر بعد الخصم"
                title="اكتب السعر النهائي المطلوب بعد الخصم مباشرة (بالدينار العراقي)"
                value={isEditingNetPrice ? netPriceDraft : invoice.netTotal.toLocaleString('en-US')}
                onFocus={(e) => {
                  netPriceBeforeEditRef.current = {
                    mode: invoice.discountMode,
                    percent: invoice.discountPercent,
                    netTotal: invoice.netTotal,
                  };
                  setIsEditingNetPrice(true);
                  setNetPriceDraft(String(invoice.netTotal));
                  requestAnimationFrame(() => e.target.select());
                }}
                onChange={(e) => {
                  const raw = toEnglishDigits(e.target.value);
                  setNetPriceDraft(raw);
                  if (!raw.trim()) return;
                  const parsed = parseIraqiPriceInput(raw);
                  if (parsed !== null && parsed <= invoice.grossTotal) {
                    workspace.setNetTotal(parsed);
                  }
                }}
                onBlur={() => {
                  if (isEditingNetPrice) {
                    commitNetPriceInput(netPriceDraft);
                    setIsEditingNetPrice(false);
                    netPriceBeforeEditRef.current = null;
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitNetPriceInput(netPriceDraft);
                    setIsEditingNetPrice(false);
                    netPriceBeforeEditRef.current = null;
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    const prevSnap = netPriceBeforeEditRef.current;
                    netPriceBeforeEditRef.current = null;
                    setIsEditingNetPrice(false);
                    if (prevSnap) {
                      if (prevSnap.mode === 'PERCENT') {
                        workspace.setDiscountPercent(prevSnap.percent);
                      } else {
                        workspace.setNetTotal(prevSnap.netTotal);
                      }
                      setNetPriceDraft(String(prevSnap.netTotal));
                    }
                    e.currentTarget.blur();
                  }
                }}
                style={{
                  width: '66px',
                  height: '24px',
                  padding: '0 5px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  color: invoice.discountMode === 'CUSTOM_NET' ? 'var(--accent-teal)' : 'var(--text-main)',
                  backgroundColor: 'var(--bg-input)',
                  border:
                    invoice.discountMode === 'CUSTOM_NET'
                      ? '1.5px solid var(--accent-teal)'
                      : '1px solid var(--border-color)',
                  borderRadius: '5px',
                  outline: 'none',
                  textAlign: 'center',
                  direction: 'ltr',
                  unicodeBidi: 'isolate',
                  boxSizing: 'border-box',
                }}
              />
              {invoice.discountAmount > 0 && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
                  <span
                    title={`قيمة الخصم: ${invoice.discountAmount.toLocaleString('en-US')} د.ع (${invoice.discountPercent}%)`}
                    style={{
                      fontSize: '10.5px',
                      fontWeight: 700,
                      color: '#f59e0b',
                      direction: 'ltr',
                      unicodeBidi: 'isolate',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    -{invoice.discountAmount.toLocaleString('en-US')} ({invoice.discountPercent}%)
                  </span>
                  <button
                    type="button"
                    aria-label="إلغاء الخصم"
                    title="إلغاء الخصم وإعادة السعر الأصلي"
                    onClick={() => {
                      setIsEditingNetPrice(false);
                      workspace.setDiscountPercent(0);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: '2px',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      borderRadius: '4px',
                    }}
                  >
                    <X size={11} />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Compact Save Indicator (only shown when actively saving or editing a bound sample; never shows redundant patient auto-save phrase) */}
        {(isAutoSaving || isProcessing || savedSample) && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '11.5px',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            {isAutoSaving || isProcessing ? (
              <span
                title={isAutoSaving ? 'جارٍ الحفظ التلقائي...' : 'جارٍ حفظ الطلب...'}
                aria-label={isAutoSaving ? 'جارٍ الحفظ التلقائي' : 'جارٍ حفظ الطلب'}
                style={{ color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center' }}
              >
                <Loader2 size={13} className="animate-spin" />
              </span>
            ) : savedSample ? (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span
                  title={`تم الحفظ على هذا الجهاز (#${savedSample.sampleNumber || savedSample.id})`}
                  style={{
                    color: 'var(--accent-teal)',
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    backgroundColor: 'rgba(13, 148, 136, 0.09)',
                    border: '1px solid rgba(13, 148, 136, 0.25)',
                    borderRadius: '6px',
                    padding: '2px 6px',
                    direction: 'ltr',
                    unicodeBidi: 'isolate',
                  }}
                >
                  <CheckCircle2 size={12} color="var(--accent-teal)" />
                  #{savedSample.sampleNumber || savedSample.id}
                </span>
                {workspaceResultConflict && (
                  <button
                    type="button"
                    onClick={() => void handleReloadConflictingSample()}
                    title={workspaceResultConflict}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '2px 7px',
                      borderRadius: '6px',
                      border: '1px solid rgba(220, 38, 38, 0.45)',
                      backgroundColor: 'rgba(220, 38, 38, 0.12)',
                      color: '#b91c1c',
                      fontSize: '10.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span>تعارض — تحميل المحفوظ</span>
                  </button>
                )}
                {isBoundSampleLocked && (
                  <button
                    type="button"
                    onClick={() => {
                      if (canOverrideBoundLock) {
                        amendmentBase.current = savedSample;
                        setAmendReason('');
                        setAmendModalOpen(true);
                      } else {
                        toast.warning('التقرير مقفول بعد الطباعة — التعديل الرسمي يتطلب صلاحية المدير أو الطبيب المختص.');
                      }
                    }}
                    title={
                      canOverrideBoundLock
                        ? 'التقرير مقفول بعد الطباعة — اضغط لفتح نافذة التعديل الرسمي (Amend Report)'
                        : 'التقرير مقفول سريرياً بعد الطباعة'
                    }
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      padding: '2px 7px',
                      borderRadius: '6px',
                      border: '1px solid rgba(217, 119, 6, 0.4)',
                      backgroundColor: 'rgba(217, 119, 6, 0.14)',
                      color: '#b45309',
                      fontSize: '10.5px',
                      fontWeight: 800,
                      cursor: canOverrideBoundLock ? 'pointer' : 'default',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Lock size={11} />
                    <span>
                      مقفولة
                      {Number(savedSample.reportVersion || 1) > 1
                        ? ` Rev #${Number(savedSample.reportVersion)}`
                        : ''}
                    </span>
                  </button>
                )}
              </div>
            ) : null}
          </div>
        )}

        {/* Test Count */}
        <div
          style={{
            fontSize: '12px',
            fontWeight: 600,
            color: 'var(--text-muted)',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          {selectedTests.length} فحص
        </div>

        {/* Total (Leftmost, LTR isolate, dynamic with discount) */}
        <div
          dir="ltr"
          style={{
            fontSize: '15px',
            fontWeight: 800,
            color: 'var(--text-main)',
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            direction: 'ltr',
            unicodeBidi: 'isolate',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
            الإجمالي:
          </span>
          {invoice.discountAmount > 0 && (
            <span
              style={{
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--text-dim)',
                textDecoration: 'line-through',
                direction: 'ltr',
                unicodeBidi: 'isolate',
                whiteSpace: 'nowrap',
              }}
            >
              {invoice.grossTotal.toLocaleString('en-US')}
            </span>
          )}
          <span
            style={{
              color: 'var(--accent-teal)',
              fontSize: '15.5px',
              fontWeight: 900,
              direction: 'ltr',
              unicodeBidi: 'isolate',
              whiteSpace: 'nowrap',
            }}
          >
            {invoice.netTotal.toLocaleString('en-US')} د.ع
          </span>
        </div>
      </div>

      {pendingIncompleteDoctorSendFormat && (
        <ConfirmModal
          isOpen={Boolean(pendingIncompleteDoctorSendFormat)}
          title="توجد فحوصات غير مكتملة"
          message={`لا يزال هناك (${remainingCount}) فحص بدون نتيجة. هل تريد إرسال الفحوصات المكتملة فقط (${completedCount}/${selectedTests.length}) إلى واتساب ${formatReferringDoctorLabel(doctorDisplayName)} (${selectedDoctor?.phone || normalizedDoctorPhone})؟`}
          confirmText="نعم، إرسال المكتمل للطبيب"
          cancelText="إلغاء"
          onConfirm={() => {
            const fmt = pendingIncompleteDoctorSendFormat;
            setPendingIncompleteDoctorSendFormat(null);
            if (fmt) {
              void executeDoctorWhatsAppSend(fmt);
            }
          }}
          onCancel={() => setPendingIncompleteDoctorSendFormat(null)}
        />
      )}

      {showResetConfirm && (
        <ConfirmModal
          isOpen={showResetConfirm}
          title="بدء مريض جديد"
          message="لم يتم إدخال اسم المريض بعد. هل تريد مسح الفحوصات المختارة والبدء بمريض جديد؟"
          confirmText="نعم، بدء مريض جديد"
          cancelText="إلغاء والعودة"
          onConfirm={() => {
            setShowResetConfirm(false);
            executeNewPatientReset();
          }}
          onCancel={() => setShowResetConfirm(false)}
        />
      )}

      {sameDayVisitCandidate && (
        <ConfirmModal
          isOpen={Boolean(sameDayVisitCandidate)}
          title="توجد زيارة مسجلة لهذا المريض اليوم"
          message={`المريض (${patient.name}) مسجل لديه زيارة اليوم بالفعل (عينة #${sameDayVisitCandidate.sampleNumber}). هل تريد إضافة هذه الفحوصات إلى نفس زيارة اليوم (بدون تكرار المريض)، أم فتح زيارة جديدة منفصلة؟`}
          confirmText="نعم، إضافة لنفس زيارة اليوم"
          cancelText="لا، فتح زيارة جديدة"
          onConfirm={handleMergeIntoSameDayVisit}
          onCancel={async () => {
            setSameDayVisitCandidate(null);
            const created = await executeCreateNewSample({ suppressSuccessToast: true });
            if (created?.id) {
              executeNewPatientReset({
                type: 'success',
                message: `تم حفظ الطلب #${created.sampleNumber || created.id} بنجاح — جاهز لمريض جديد`,
              });
            }
          }}
        />
      )}

      {/* Print Preview Modal */}
      {previewUrl && (
        <PrintPreviewModal
          previewUrl={previewUrl}
          onClose={() => {
            resetWorkspaceAfterPrintRef.current = false;
            printingSampleNumberRef.current = null;
            setPreviewUrl(null);
          }}
          onAfterPrint={(info) => {
            if (resetWorkspaceAfterPrintRef.current && !info.isReceipt && !info.isBarcode && !info.isBlank) {
              const num = printingSampleNumberRef.current;
              executeNewPatientReset({
                type: info.mode === 'electron-silent' ? 'info' : 'success',
                message: num
                  ? `تم حفظ وطباعة التقرير #${num} بنجاح — جاهز لمريض جديد`
                  : 'تم حفظ وطباعة التقرير بنجاح — جاهز لمريض جديد',
              });
            }
          }}
          onChangeUrl={setPreviewUrl}
          defaultPaperSize={labProfile?.paperSize || 'A4'}
        />
      )}

      {/* Tube Barcode & Phlebotomy Management Modal */}
      {barcodeModalSampleId && (
        <BarcodePrintModal
          isOpen={true}
          sampleId={barcodeModalSampleId}
          labProfile={labProfile}
          onClose={() => setBarcodeModalSampleId(null)}
          onNotify={(type, msg) => {
            if (type === 'success') toast.success(msg);
            else if (type === 'error') toast.error(msg);
            else if (type === 'warning') toast.warning(msg);
            else toast.info(msg);
          }}
        />
      )}

      {/* Thermal POS Receipt Printer Settings Modal */}
      {showPosReceiptSettings && (
        <PosReceiptSettingsModal
          isOpen={showPosReceiptSettings}
          onClose={() => setShowPosReceiptSettings(false)}
          labProfile={labProfile}
          updateLabProfile={updateLabProfile}
          onNotify={(type, msg) => {
            if (type === 'success') toast.success(msg);
            else if (type === 'error') toast.error(msg);
            else if (type === 'warning') toast.warning(msg);
            else toast.info(msg);
          }}
        />
      )}
      {amendModalOpen && savedSample && (
        <div
          dir="rtl"
          onClick={() => !amendingReport && setAmendModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 140,
            padding: '20px',
            backdropFilter: 'blur(3px)',
          }}
        >
          <form
            onSubmit={handleSubmitWorkspaceAmend}
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'var(--bg-card, #ffffff)',
              border: '1px solid var(--border-color, #e2e8f0)',
              borderRadius: '16px',
              width: '100%',
              maxWidth: '520px',
              boxShadow: '0 24px 48px -12px rgba(15, 23, 42, 0.35)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '15px 18px',
                borderBottom: '1px solid var(--border-color)',
                backgroundColor: 'rgba(217, 119, 6, 0.1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 900, color: 'var(--text-main)' }}>
                  🔓 تعديل رسمي لتقرير مطبوع (Amend Report)
                </h3>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '3px', fontWeight: 600 }}>
                  العينة #{savedSample.sampleNumber || savedSample.id} • النسخة الحالية: Rev #{Number(savedSample.reportVersion || 1)}
                </div>
              </div>
              <button
                type="button"
                disabled={amendingReport}
                onClick={() => setAmendModalOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div
                style={{
                  fontSize: '12px',
                  color: 'var(--text-muted)',
                  backgroundColor: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '9px 12px',
                  lineHeight: 1.6,
                  fontWeight: 600,
                }}
              >
                سيتم حفظ التعديلات الحالية مع الاحتفاظ بالنسخة السابقة في سجل التعديلات ورفع رقم الإصدار تلقائياً.
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)', marginBottom: '6px' }}>
                  سبب التعديل الرسمي (مطلوب — 5 أحرف على الأقل):
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px', marginBottom: '8px' }}>
                  {[
                    'تصحيح خطأ إدخال رقمي',
                    'إعادة فحص العينة للتأكيد',
                    'تحديث القيمة بعد المراجعة السريرية',
                    'تعديل بناءً على طلب الطبيب المعالج',
                  ].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setAmendReason(chip)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '999px',
                        border: amendReason === chip ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                        backgroundColor: amendReason === chip ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-input)',
                        color: amendReason === chip ? '#0f766e' : 'var(--text-main)',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
                <textarea
                  value={amendReason}
                  onChange={(e) => setAmendReason(e.target.value)}
                  rows={3}
                  placeholder="اكتب سبب التعديل الرسمي هنا..."
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    fontFamily: 'inherit',
                    resize: 'vertical',
                  }}
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  disabled={amendingReport}
                  onClick={() => setAmendModalOpen(false)}
                  style={{
                    padding: '8px 15px',
                    borderRadius: '9px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'transparent',
                    color: 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={amendingReport || amendReason.trim().length < 5}
                  style={{
                    padding: '8px 18px',
                    borderRadius: '9px',
                    border: 'none',
                    backgroundColor: amendReason.trim().length < 5 ? '#94a3b8' : '#0f766e',
                    color: '#ffffff',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: amendingReport || amendReason.trim().length < 5 ? 'not-allowed' : 'pointer',
                  }}
                >
                  {amendingReport ? 'جاري اعتماد التعديل...' : 'حفظ واعتماد التعديل الرسمي'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Supervisor Advisory Review & Direct WhatsApp Share Modal */}
      {supervisorReviewTarget && (
        <SupervisorReviewModal
          isOpen={true}
          sampleId={supervisorReviewTarget.sampleId}
          sampleNumber={supervisorReviewTarget.sampleNumber}
          patientName={patient.name}
          patientAgeSex={
            patient.ageYears
              ? `${patient.ageYears}y/${patient.gender === 'FEMALE' ? 'F' : 'M'}`
              : patient.gender === 'FEMALE'
                ? 'أنثى'
                : 'ذكر'
          }
          abnormalTests={selectedTests
            .filter((t) => {
              const st = results[t.id]?.status;
              return st === 'HIGH' || st === 'LOW' || st === 'PANIC';
            })
            .map((t) => t.code || t.name)}
          hasCritical={selectedTests.some((t) => results[t.id]?.status === 'PANIC')}
          labProfile={labProfile}
          onUpdateLabProfile={updateLabProfile}
          onClose={() => setSupervisorReviewTarget(null)}
          onNotify={(type, msg) => {
            if (type === 'success') toast.success(msg);
            else if (type === 'error') toast.error(msg);
            else if (type === 'warning') toast.warning(msg);
            else toast.info(msg);
          }}
        />
      )}
    </div>
  );
}
