'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import nextDynamic from 'next/dynamic';
import {
  Save,
  Printer,
  Receipt,
  Send,
  FileDown,
  UserPlus,
  Loader2,
  CheckCircle2,
  Percent,
} from 'lucide-react';
import ConfirmModal from '../../../components/ConfirmModal';
const PrintPreviewModal = nextDynamic(
  () => import('../../../components/common/PrintPreviewModal'),
  { ssr: false }
);
import { UnifiedWorkspaceReturn } from '../model/types';
import { useToast } from '../../../components/Toast';
import { useLab } from '../../../components/LabContext';
import { apiRequest } from '../../../lib/api';
import {
  shareReportToWhatsApp,
  autoSendReportViaWhatsAppWeb,
  downloadReportPdf,
} from '../../../lib/shareReportToWhatsApp';
import {
  normalizeIraqiPhone,
  buildWhatsAppMessage,
  buildWaLink,
  isOrderComplete,
} from '../../../lib/orderHelpers';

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
  const { labProfile } = useLab();
  const [savedSample, setSavedSample] = useState<any>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [waFormat, setWaFormat] = useState<'image' | 'pdf'>('image');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [sameDayVisitCandidate, setSameDayVisitCandidate] = useState<{
    sampleId: string;
    sampleNumber: string | number;
  } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const { patient, selectedTests, results, invoice } = workspace;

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
    return val !== undefined && val !== null && String(val).trim() !== '';
  }).length;
  const remainingCount = selectedTests.length - completedCount;
  const isComplete = hasTests && remainingCount === 0 && isOrderComplete(sampleTestsForCheck, resultsMap);

  const normalizedPhone = normalizeIraqiPhone(patient.phone);
  const hasPhone = Boolean(normalizedPhone);

  // WhatsApp enabled only when ALL results are complete and phone exists
  const canWhatsApp = hasTests && isComplete && hasPhone && !isProcessing;

  // Print enabled once an order is saved OR ready to be saved
  const canPrint = (Boolean(savedSample?.id) || canSave) && !isProcessing;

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

  // Helper: append new cart tests and sync entered results into an already-saved sample (zero duplicate patients/samples)
  const syncIntoExistingSample = useCallback(
    async (targetSampleId: string, existingTests: any[] = []): Promise<any | null> => {
      const existingIds = new Set(
        (existingTests || []).map((st: any) => String(st.testId || st.test?.id || ''))
      );
      const missingCartItems = selectedTests.filter((t) => !existingIds.has(String(t.id)));
      let currentSample: any = savedSample?.id === targetSampleId ? savedSample : null;

      if (missingCartItems.length > 0) {
        const priceOverrides: Record<string, number> = {};
        for (const item of missingCartItems) {
          if (item.autoIncludedBy || item.price === 0) {
            priceOverrides[item.id] = Number(item.price) || 0;
          }
        }
        currentSample = await apiRequest(`/samples/${encodeURIComponent(targetSampleId)}/tests`, 'POST', {
          testIds: missingCartItems.map((t) => t.id),
          paymentMode: invoice.paymentMethod === 'DEBT' ? 'DEBT' : 'CASH',
          ...(Object.keys(priceOverrides).length > 0 ? { priceOverrides } : {}),
        });
      } else if (!currentSample) {
        currentSample = await apiRequest(`/samples/${encodeURIComponent(targetSampleId)}`);
      }

      if (currentSample?.id && Array.isArray(currentSample.tests)) {
        const resultsPayload = currentSample.tests
          .map((st: any) => {
            const testId = st.testId || st.test?.id;
            const testCode = (st.test?.code || '').toUpperCase().trim();
            const entered =
              results[testId] ||
              (testCode
                ? Object.values(results).find((r) => (r.testCode || '').toUpperCase().trim() === testCode)
                : undefined);
            if (!entered || String(entered.value || '').trim() === '') return null;
            return {
              sampleTestId: st.id,
              testId: st.testId,
              testCode: st.test?.code,
              resultValue: entered.value,
              isAbnormal: entered.status === 'HIGH' || entered.status === 'LOW' || entered.status === 'PANIC',
              interpretation: entered.status || 'Normal',
            };
          })
          .filter(Boolean);

        if (resultsPayload.length > 0) {
          const updated = await apiRequest(`/samples/${encodeURIComponent(currentSample.id)}/results`, 'PUT', {
            results: resultsPayload,
            tests: resultsPayload,
            status: isComplete ? 'COMPLETED' : 'IN_PROGRESS',
            markReady: isComplete,
          });
          if (updated?.id) currentSample = updated;
        }
      }

      if (currentSample?.id) {
        if (currentSample.patientId && !patient.id) {
          workspace.updatePatientField('id', currentSample.patientId);
        }
        setSavedSample(currentSample);
        if (onSavedSample) onSavedSample(currentSample);
      }
      return currentSample;
    },
    [savedSample, selectedTests, invoice.paymentMethod, results, isComplete, patient.id, workspace, onSavedSample]
  );

  // Save Order (F9)
  const executeCreateNewSample = useCallback(async () => {
    setIsProcessing(true);
    workspace.setIsSaving(true);

    try {
      const payload: any = {
        patientId: patient.id || undefined,
        patientName: patient.name.trim(),
        patientPhone: patient.phone.trim() || undefined,
        patientGender: patient.gender,
        patientAge: typeof patient.ageYears === 'number' ? String(patient.ageYears) : undefined,
        patientAgeMonths: typeof patient.ageMonths === 'number' ? String(patient.ageMonths) : undefined,
        patientAgeDays: typeof patient.ageDays === 'number' ? String(patient.ageDays) : undefined,
        patientBirthDate: patient.birthDate || undefined,
        patientBirthDateEstimated: patient.birthDateEstimated,
        doctorId: patient.doctorId || undefined,
        referringDoctorName: patient.doctorName || undefined,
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
      };

      const result = await apiRequest('/samples', 'POST', payload);
      let finalSample = result;

      // Immediately bind resolved patientId so subsequent actions never create a duplicate Patient row
      if (result?.patientId && !patient.id) {
        workspace.updatePatientField('id', result.patientId);
      }

      // Persist results if any were entered
      if (result?.id && result.tests && Array.isArray(result.tests)) {
        const resultsPayload = result.tests.map((st: any) => {
          const testId = st.testId || st.test?.id;
          const testCode = (st.test?.code || '').toUpperCase().trim();
          const entered = results[testId] || (testCode ? Object.values(results).find((r) => (r.testCode || '').toUpperCase().trim() === testCode) : undefined);
          const selTest = selectedTests.find((t) => t.id === testId || (testCode && (t.code || '').toUpperCase().trim() === testCode));
          const prevVal = (selTest as any)?.previousValue;
          const prevDate = (selTest as any)?.previousDate;
          return {
            sampleTestId: st.id,
            testId: st.testId,
            testCode: st.test?.code,
            resultValue: entered ? entered.value : '',
            isAbnormal: entered ? entered.status === 'HIGH' || entered.status === 'LOW' || entered.status === 'PANIC' : false,
            interpretation: entered ? entered.status : 'Normal',
            previousValue: prevVal,
            previousDate: prevDate,
            includePrevious: Boolean(prevVal),
          };
        });

        if (resultsPayload.length > 0) {
          try {
            const updated = await apiRequest(`/samples/${result.id}/results`, 'PUT', {
              results: resultsPayload,
              tests: resultsPayload,
              status: isComplete ? 'COMPLETED' : 'IN_PROGRESS',
              markReady: isComplete,
            });
            if (updated && updated.id) {
              finalSample = updated;
            }
          } catch (resErr) {
            console.warn('Results sync note:', resErr);
          }
        }
      }

      setSavedSample(finalSample);
      if (onSavedSample) onSavedSample(finalSample);

      toast.success(`تم حفظ الطلب #${result.sampleNumber || result.id} بنجاح (F9)`);

      // Auto-send via linked WhatsApp Web if enabled and all results are complete
      if (isComplete && labProfile?.whatsappAutoSendEnabled && hasPhone) {
        const currentLabName = labProfile?.labName || 'مختبر لابريو للتحليلات الطبية';
        const caption = `مرحباً ${patient.name}، يسر (${currentLabName}) إرفاق نتائج تحاليلكم الطبية المعتمدة للعينة رقم (#${result.sampleNumber || result.id}). نتمنى لكم دوام الصحة والعافية.`;
        toast.info('جارٍ إرسال النتيجة تلقائياً عبر واتساب ويب المربوط...');
        autoSendReportViaWhatsAppWeb({
          sampleId: result.id,
          phone: normalizedPhone,
          caption,
          format: waFormat,
          paperSize: labProfile?.paperSize || 'A4',
        }).then((waRes) => {
          if (waRes.ok) {
            toast.success(waRes.message, 'واتساب التلقائي');
          } else {
            toast.warning(waRes.message, 'واتساب التلقائي');
          }
        });
      }

      return finalSample;
    } catch (err: any) {
      toast.error(err.message || 'فشل حفظ الطلب');
      return null;
    } finally {
      setIsProcessing(false);
      workspace.setIsSaving(false);
    }
  }, [
    patient,
    selectedTests,
    results,
    invoice,
    isComplete,
    hasPhone,
    normalizedPhone,
    labProfile,
    waFormat,
    onSavedSample,
    toast,
    workspace,
  ]);

  const handleSave = useCallback(async () => {
    if (!canSave) {
      if (!hasName) toast.warning('اسم المريض مطلوب');
      else if (!hasAge) toast.warning('عمر المريض مطلوب');
      else if (!hasSex) toast.warning('جنس المريض مطلوب لتحديد المعدلات الطبيعية');
      else if (!hasTests) toast.warning('يرجى اختيار فحص واحد على الأقل للحفظ');
      return null;
    }

    // If this session already saved a sample, update it instead of creating a duplicate visit/patient
    if (savedSample?.id) {
      setIsProcessing(true);
      workspace.setIsSaving(true);
      try {
        const synced = await syncIntoExistingSample(savedSample.id, savedSample.tests || []);
        if (synced?.id) {
          toast.success(`تم تحديث العينة #${synced.sampleNumber || synced.id} بنجاح بدون تكرار`);
        }
        return synced;
      } catch (err: any) {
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

    return await executeCreateNewSample();
  }, [
    canSave,
    hasName,
    hasAge,
    hasSex,
    hasTests,
    savedSample,
    syncIntoExistingSample,
    findSameDayExistingVisit,
    executeCreateNewSample,
    toast,
    workspace,
  ]);

  const handleMergeIntoSameDayVisit = useCallback(async () => {
    if (!sameDayVisitCandidate) return;
    const candidate = sameDayVisitCandidate;
    setSameDayVisitCandidate(null);
    setIsProcessing(true);
    workspace.setIsSaving(true);
    try {
      const existing = await apiRequest(`/samples/${encodeURIComponent(candidate.sampleId)}`);
      const merged = await syncIntoExistingSample(candidate.sampleId, existing?.tests || []);
      if (merged?.id) {
        toast.success(`تمت إضافة الفحوصات إلى زيارة اليوم #${merged.sampleNumber || candidate.sampleNumber} بنجاح ✓`);
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر دمج الفحوصات في زيارة اليوم');
    } finally {
      setIsProcessing(false);
      workspace.setIsSaving(false);
    }
  }, [sameDayVisitCandidate, syncIntoExistingSample, toast, workspace]);

  // Print Report (F10) - Strictly blocks empty reports; prints only completed tests
  const handlePrint = useCallback(async () => {
    if (previewUrl) {
      window.dispatchEvent(new CustomEvent('labryo-preview-print'));
      return;
    }
    if (completedCount === 0) {
      toast.warning('لا يمكن طباعة التقرير: يرجى إدخال نتيجة لفحص واحد على الأقل أولاً.');
      return;
    }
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
      } catch (err) {
        console.warn('Failed to auto-sync latest results before print:', err);
      }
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
      target = await executeCreateNewSample();
      if (!target?.id) return;
    }
    const currentSize = labProfile?.paperSize || 'A5';
    const receiptUrl = `/api/samples/${target.id}/receipt?force=true&paperSize=${currentSize}&_t=${Date.now()}`;
    setPreviewUrl(receiptUrl);
  }, [savedSample, canSave, hasName, hasAge, hasSex, hasTests, executeCreateNewSample, labProfile?.paperSize, toast]);

  // Send WhatsApp (F8) - Supports image or PDF format
  const handleWhatsApp = useCallback(async (overrideFormat?: 'image' | 'pdf') => {
    const activeFormat = overrideFormat || waFormat;
    if (!hasPhone) {
      toast.warning('رقم هاتف المريض مطلوب للإرسال عبر واتساب');
      return;
    }
    if (completedCount === 0) {
      toast.warning('لا يمكن إرسال واتساب: يرجى إدخال نتيجة لفحص واحد على الأقل أولاً.');
      return;
    }

    let target = savedSample;
    if (!target?.id) {
      if (!canSave) {
        toast.warning('يرجى إكمال بيانات المريض أولاً قبل الإرسال.');
        return;
      }
      target = await executeCreateNewSample();
    } else {
      target = (await syncIntoExistingSample(target.id, target.tests || [])) || target;
    }
    if (!target?.id) return;

    try {
      const completedTestIds = selectedTests
        .filter((t) => {
          const val = results[t.id]?.value;
          return val !== undefined && val !== null && String(val).trim() !== '';
        })
        .map((t) => t.id);

      const currentLabName = labProfile?.labName || 'مختبر لابريو للتحليلات الطبية';
      const caption = `مرحباً ${patient.name}، يسر ${currentLabName} إرفاق نتائج فحصكم رقم (#${target.sampleNumber || target.id}). نتمنى لكم دوام الصحة والعافية.`;

      toast.info(
        activeFormat === 'pdf'
          ? 'جاري تجهيز ملف PDF وإرساله عبر واتساب...'
          : 'جاري تجهيز صورة التقرير وفتح واتساب لمحادثة المريض...'
      );
      const shareResult = await shareReportToWhatsApp({
        sampleId: target.id,
        phone: normalizedPhone,
        caption,
        format: activeFormat,
        paperSize: labProfile?.paperSize || 'A4',
        testIds: completedTestIds.length > 0 ? completedTestIds : undefined,
      });
      if (shareResult.ok) {
        toast.success(shareResult.message);
      } else {
        toast.error(shareResult.message, 'واتساب');
      }
    } catch (err: any) {
      toast.error('فشل في إرسال التقرير عبر واتساب');
    }
  }, [
    waFormat,
    hasPhone,
    completedCount,
    savedSample,
    canSave,
    executeCreateNewSample,
    syncIntoExistingSample,
    selectedTests,
    results,
    patient.name,
    labProfile,
    normalizedPhone,
    toast,
  ]);

  // Execute safe reset for starting a fresh patient
  const executeNewPatientReset = useCallback(() => {
    workspace.resetPatient();
    setSavedSample(null);
    setPreviewUrl(null);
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

    toast.info('جاهز لإدخال مريض جديد (F1)');
  }, [workspace, toast]);

  // New Patient (F1)
  const handleNewPatient = useCallback(() => {
    const hasUnsaved = (hasName || hasTests) && !savedSample;
    if (hasUnsaved) {
      setShowResetConfirm(true);
      return;
    }

    executeNewPatientReset();
  }, [hasName, hasTests, savedSample, executeNewPatientReset]);

  // --------------------------------------------------------------------------
  // Keyboard Shortcuts Listener (F1, F7, F8, F9, F10)
  // --------------------------------------------------------------------------
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F9') {
        e.preventDefault();
        handleSave();
      } else if (e.key === 'F10') {
        e.preventDefault();
        handlePrint();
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
  }, [handleSave, handlePrint, handleReceipt, handleWhatsApp, handleNewPatient]);

  // Synchronize Top Header Actions (New Patient, Print, WhatsApp)
  useEffect(() => {
    const handleLabryoAction = (e: any) => {
      const action = e.detail?.action;
      if (action === 'new-patient') {
        handleNewPatient();
      } else if (action === 'print') {
        handlePrint();
      } else if (action === 'receipt') {
        handleReceipt();
      } else if (action === 'whatsapp') {
        handleWhatsApp();
      } else if (action === 'save') {
        handleSave();
      }
    };

    window.addEventListener('labryo-action', handleLabryoAction);
    return () => window.removeEventListener('labryo-action', handleLabryoAction);
  }, [handleNewPatient, handlePrint, handleReceipt, handleWhatsApp, handleSave]);

  return (
    <div
      className="unified-action-bar"
      style={{
        height: '56px',
        backgroundColor: 'var(--bg-card)',
        borderTop: '1px solid var(--border-color)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 16px',
        boxSizing: 'border-box',
        flexShrink: 0,
        zIndex: 20,
        transition: 'background-color 0.15s ease, border-color 0.15s ease',
        ...style,
      }}
    >
      {/* 1. Right to Left Actions (In RTL layout: Save is rightmost) */}
      <div className="unified-action-bar-group" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {/* Save (F9) Primary Teal */}
        <button
          type="button"
          data-shift-nav="save-btn"
          onClick={handleSave}
          disabled={!canSave}
          style={{
            height: '38px',
            padding: '0 18px',
            backgroundColor: canSave ? '#0f766e' : 'var(--border-color)',
            color: canSave ? '#ffffff' : 'var(--text-dim)',
            border: 'none',
            borderRadius: '8px',
            fontSize: '13.5px',
            fontWeight: 700,
            cursor: canSave ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            transition: 'background-color 0.15s ease',
          }}
        >
          {isProcessing ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
          <span>حفظ</span>
          <span
            style={{
              fontSize: '11px',
              backgroundColor: canSave ? '#0b5f58' : 'var(--bg-card-subtle)',
              color: canSave ? '#ffffff' : 'var(--text-dim)',
              padding: '1px 5px',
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
          style={{
            height: '38px',
            padding: '0 14px',
            backgroundColor: canPrint ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
            color: canPrint ? 'var(--text-main)' : 'var(--text-dim)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 600,
            cursor: canPrint ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            transition: 'all 0.15s ease',
          }}
        >
          <Printer size={15} />
          <span>طباعة التقرير</span>
          <span
            style={{
              fontSize: '11px',
              color: 'var(--text-muted)',
              backgroundColor: 'var(--bg-card-hover)',
              padding: '1px 5px',
              borderRadius: '4px',
              direction: 'ltr',
              unicodeBidi: 'isolate',
            }}
          >
            F10
          </span>
        </button>

        {/* Social Security Receipt (F7) */}
        <button
          type="button"
          onClick={handleReceipt}
          disabled={!canPrint}
          title="طباعة وصل مالي رسمي لغرض الضمان الاجتماعي أو التأمين"
          style={{
            height: '38px',
            padding: '0 12px',
            backgroundColor: canPrint ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
            color: canPrint ? 'var(--text-main)' : 'var(--text-dim)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 600,
            cursor: canPrint ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            transition: 'all 0.15s ease',
          }}
        >
          <Receipt size={15} color="#0284c7" />
          <span>وصل ضمان</span>
          <span
            style={{
              fontSize: '11px',
              color: 'var(--text-muted)',
              backgroundColor: 'var(--bg-card-hover)',
              padding: '1px 5px',
              borderRadius: '4px',
              direction: 'ltr',
              unicodeBidi: 'isolate',
            }}
          >
            F7
          </span>
        </button>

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
            height: '38px',
            padding: '0 12px',
            backgroundColor: completedCount > 0 ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
            color: completedCount > 0 ? 'var(--text-main)' : 'var(--text-dim)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 600,
            cursor: completedCount > 0 && !isDownloadingPdf ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            transition: 'all 0.15s ease',
          }}
        >
          {isDownloadingPdf ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} color="#dc2626" />}
          <span>PDF</span>
        </button>

        {/* WhatsApp (F8) + Image/PDF toggle */}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
          <button
            type="button"
            onClick={() => handleWhatsApp()}
            disabled={!(hasPhone && completedCount > 0 && !isProcessing)}
            title={
              !hasPhone
                ? 'أدخل رقم هاتف المريض للإرسال عبر واتساب'
                : completedCount === 0
                ? 'أدخل نتيجة لفحص واحد على الأقل للإرسال عبر واتساب'
                : waFormat === 'pdf'
                ? 'إرسال التقرير كملف PDF عبر واتساب'
                : 'إرسال التقرير كصورة عبر واتساب'
            }
            style={{
              height: '38px',
              padding: '0 12px',
              backgroundColor: hasPhone && completedCount > 0 ? 'var(--bg-input)' : 'var(--bg-card-subtle)',
              color: hasPhone && completedCount > 0 ? 'var(--text-main)' : 'var(--text-dim)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: hasPhone && completedCount > 0 && !isProcessing ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
            }}
          >
            <Send size={15} color="#16a34a" />
            <span>{waFormat === 'pdf' ? 'واتساب PDF' : 'واتساب'}</span>
            <span
              style={{
                fontSize: '11px',
                color: 'var(--text-muted)',
                backgroundColor: 'var(--bg-card-hover)',
                padding: '1px 5px',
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
              height: '38px',
              padding: '0 8px',
              backgroundColor: waFormat === 'pdf' ? 'rgba(220, 38, 38, 0.1)' : 'var(--bg-input)',
              color: waFormat === 'pdf' ? '#dc2626' : 'var(--text-muted)',
              border: waFormat === 'pdf' ? '1px solid rgba(220, 38, 38, 0.35)' : '1px solid var(--border-color)',
              borderRadius: '8px',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            {waFormat === 'pdf' ? 'PDF' : 'صورة'}
          </button>
        </div>

        {/* New patient (F1) */}
        <button
          type="button"
          onClick={handleNewPatient}
          style={{
            height: '38px',
            padding: '0 12px',
            backgroundColor: 'var(--bg-input)',
            color: 'var(--text-main)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            transition: 'all 0.15s ease',
          }}
        >
          <UserPlus size={15} />
          <span>مريض جديد</span>
          <span
            style={{
              fontSize: '11px',
              color: 'var(--text-muted)',
              backgroundColor: 'var(--bg-card-hover)',
              padding: '1px 5px',
              borderRadius: '4px',
              direction: 'ltr',
              unicodeBidi: 'isolate',
            }}
          >
            F1
          </span>
        </button>
      </div>

      {/* 2. Middle & Left Side: Discount Control + Status + Test Count + Total */}
      <div className="unified-action-bar-group" style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        {/* Interactive Discount Slider & Quick Pills */}
        {invoice.canSeePrices && invoice.grossTotal > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              backgroundColor: 'var(--bg-card-subtle)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '3px 10px',
              height: '38px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)' }}>
              <Percent size={13} color="var(--accent-teal)" />
              <span>خصم:</span>
            </div>

            {/* Quick Preset Buttons */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
              {[0, 10, 20, 25, 50, 100].map((pct) => {
                const isActive = invoice.discountPercent === pct;
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => workspace.setDiscountPercent(pct)}
                    style={{
                      padding: '2px 5px',
                      fontSize: '11px',
                      fontWeight: isActive ? 800 : 600,
                      borderRadius: '4px',
                      border: isActive ? '1px solid var(--accent-teal)' : '1px solid transparent',
                      backgroundColor: isActive ? 'rgba(20, 184, 166, 0.2)' : 'transparent',
                      color: isActive ? 'var(--accent-teal)' : 'var(--text-muted)',
                      cursor: 'pointer',
                      transition: 'all 0.12s ease',
                    }}
                  >
                    {pct === 100 ? 'إعفاء' : `${pct}%`}
                  </button>
                );
              })}
            </div>

            {/* Range Slider & Discount Amount */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={invoice.discountPercent}
                onChange={(e) => workspace.setDiscountPercent(Number(e.target.value))}
                title={`نسبة الخصم: ${invoice.discountPercent}%`}
                style={{
                  width: '85px',
                  height: '4px',
                  accentColor: 'var(--accent-teal)',
                  cursor: 'pointer',
                }}
              />
              {invoice.discountAmount > 0 && (
                <span
                  style={{
                    fontSize: '11.5px',
                    fontWeight: 700,
                    color: '#f59e0b',
                    direction: 'ltr',
                    unicodeBidi: 'isolate',
                    whiteSpace: 'nowrap',
                  }}
                >
                  -{invoice.discountAmount.toLocaleString()} د.ع
                </span>
              )}
            </div>
          </div>
        )}

        {/* Real Status Indicator */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px' }}>
          {savedSample ? (
            <span style={{ color: 'var(--accent-teal)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <CheckCircle2 size={14} color="var(--accent-teal)" />
              تم الحفظ على هذا الجهاز (#{savedSample.sampleNumber || savedSample.id})
            </span>
          ) : isProcessing ? (
            <span style={{ color: 'var(--text-muted)' }}>جارٍ حفظ الطلب...</span>
          ) : (
            <span style={{ color: 'var(--text-muted)' }}>جاهز</span>
          )}
        </div>

        {/* Test Count */}
        <div
          style={{
            fontSize: '13px',
            fontWeight: 600,
            color: 'var(--text-muted)',
          }}
        >
          {selectedTests.length} فحص
        </div>

        {/* Total (Leftmost, LTR isolate, dynamic with discount) */}
        <div
          dir="ltr"
          style={{
            fontSize: '16px',
            fontWeight: 800,
            color: 'var(--text-main)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            direction: 'ltr',
            unicodeBidi: 'isolate',
          }}
        >
          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-muted)' }}>الإجمالي:</span>
          {invoice.discountAmount > 0 && (
            <span
              style={{
                fontSize: '13px',
                fontWeight: 600,
                color: 'var(--text-dim)',
                textDecoration: 'line-through',
                direction: 'ltr',
                unicodeBidi: 'isolate',
              }}
            >
              {invoice.grossTotal.toLocaleString()}
            </span>
          )}
          <span
            style={{
              color: 'var(--accent-teal)',
              fontSize: '17px',
              fontWeight: 900,
              direction: 'ltr',
              unicodeBidi: 'isolate',
            }}
          >
            {invoice.netTotal.toLocaleString()} د.ع
          </span>
        </div>
      </div>

      {showResetConfirm && (
        <ConfirmModal
          isOpen={showResetConfirm}
          title="بدء مريض جديد"
          message="هل تريد إلغاء البيانات الحالية غير المحفوظة والبدء بمريض جديد؟"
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
          onCancel={() => {
            setSameDayVisitCandidate(null);
            executeCreateNewSample();
          }}
        />
      )}

      {/* Print Preview Modal */}
      {previewUrl && (
        <PrintPreviewModal
          previewUrl={previewUrl}
          onClose={() => setPreviewUrl(null)}
          onChangeUrl={setPreviewUrl}
          defaultPaperSize={labProfile?.paperSize || 'A4'}
        />
      )}
    </div>
  );
}
