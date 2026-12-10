'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Printer,
  Barcode,
  CheckCircle2,
  AlertTriangle,
  Plus,
  RefreshCw,
  Loader2,
  ExternalLink,
  CheckCheck,
  PackageCheck,
} from 'lucide-react';
import {
  TUBE_REJECTION_REASONS,
  TUBE_TYPE_OPTIONS,
  type TubeCode,
  type TubeRejectionReasonCode,
} from '@lab-manager/domain';
import {
  buildSampleBarcodeUrl,
  collectAllSampleTubes,
  createAliquotTube,
  fetchSampleTubes,
  printSampleBarcodeLabels,
  updateTubeStatus,
  type SampleTubeItem,
  type SampleTubesResponse,
} from '../api/barcodeApi';

export interface BarcodePrintModalProps {
  isOpen: boolean;
  sampleId: string | null;
  labProfile?: any;
  onClose: () => void;
  onUpdated?: (tubes: SampleTubeItem[]) => void;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

const STATUS_BADGES: Record<string, { label: string; color: string; bg: string }> = {
  PENDING_DRAW: { label: 'بانتظار السحب', color: '#d97706', bg: 'rgba(217, 119, 6, 0.14)' },
  COLLECTED: { label: 'تم السحب ✓', color: '#0284c7', bg: 'rgba(2, 132, 199, 0.14)' },
  RECEIVED: { label: 'مستلم بالقسم', color: '#059669', bg: 'rgba(5, 150, 105, 0.14)' },
  IN_ANALYSIS: { label: 'قيد التحليل', color: '#7c3aed', bg: 'rgba(124, 58, 237, 0.14)' },
  REJECTED: { label: 'مرفوض ✗', color: '#dc2626', bg: 'rgba(220, 38, 38, 0.14)' },
};

export default function BarcodePrintModal({
  isOpen,
  sampleId,
  labProfile,
  onClose,
  onUpdated,
  onNotify,
}: BarcodePrintModalProps) {
  const [data, setData] = useState<SampleTubesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyTubeId, setBusyTubeId] = useState<string | null>(null);
  const [printingAll, setPrintingAll] = useState(false);
  const [printingExtra, setPrintingExtra] = useState(false);
  const [collectingAll, setCollectingAll] = useState(false);
  const [copies, setCopies] = useState<number>(Number(labProfile?.barcodeCopiesPerTube || 1));

  // Reject inline state
  const [rejectingTubeId, setRejectingTubeId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState<TubeRejectionReasonCode>('HEMOLYZED');

  // Add Aliquot inline state
  const [showAddAliquot, setShowAddAliquot] = useState(false);
  const [aliquotType, setAliquotType] = useState<TubeCode>('SST');
  const [aliquotNote, setAliquotNote] = useState('');
  const [creatingAliquot, setCreatingAliquot] = useState(false);

  const loadTubes = useCallback(async () => {
    if (!sampleId) return;
    setLoading(true);
    try {
      const res = await fetchSampleTubes(sampleId);
      setData(res);
      onUpdated?.(res.tubes);
    } catch (err: any) {
      onNotify?.('error', err?.message || 'تعذر تحميل أنابيب العينة');
    } finally {
      setLoading(false);
    }
  }, [sampleId, onUpdated, onNotify]);

  useEffect(() => {
    if (isOpen && sampleId) {
      setRejectingTubeId(null);
      setShowAddAliquot(false);
      void loadTubes();
    }
  }, [isOpen, sampleId, loadTubes]);

  if (!isOpen || !sampleId) return null;

  const tubes = data?.tubes || [];
  const activeTubes = tubes.filter((t) => t.status !== 'REJECTED');
  const pendingCount = tubes.filter((t) => t.status === 'PENDING_DRAW').length;
  const extraAutoCount =
    Boolean(labProfile?.barcodeExtraLabelEnabled) && labProfile?.barcodeExtraLabelAutoWithTubes !== false
      ? Math.max(1, Math.min(3, Math.trunc(Number(labProfile?.barcodeExtraLabelCopies || 1))))
      : 0;
  const totalAllLabelsCount = activeTubes.length * copies + extraAutoCount;

  const handlePrintAll = async () => {
    setPrintingAll(true);
    try {
      const res = await printSampleBarcodeLabels({
        sampleId,
        copies,
        labProfile,
        silent: true,
      });
      if (res.success) {
        onNotify?.(
          'success',
          extraAutoCount > 0
            ? `تم إرسال ${totalAllLabelsCount} ملصق باركود للطباعة (شاملاً ${extraAutoCount} ملصق تعريفي إضافي)`
            : `تم إرسال ${activeTubes.length * copies} ملصق باركود للطباعة`
        );
        void loadTubes();
      } else {
        onNotify?.('error', res.error || 'تعذر إرسال ملصقات الباركود للطباعة');
      }
    } finally {
      setPrintingAll(false);
    }
  };

  const handlePrintExtraLabelOnly = async () => {
    setPrintingExtra(true);
    try {
      const res = await printSampleBarcodeLabels({
        sampleId,
        extraOnly: true,
        labProfile,
        silent: true,
      });
      if (res.success) {
        onNotify?.('success', 'تم إرسال الملصق التعريفي الإضافي للمريض للطباعة');
      } else {
        onNotify?.('error', res.error || 'تعذر طباعة الملصق التعريفي الإضافي');
      }
    } finally {
      setPrintingExtra(false);
    }
  };

  const handlePrintSingle = async (tube: SampleTubeItem) => {
    setBusyTubeId(tube.id);
    try {
      const res = await printSampleBarcodeLabels({
        sampleId,
        tubeId: tube.id,
        copies,
        labProfile,
        silent: true,
      });
      if (res.success) {
        onNotify?.('success', `تمت طباعة ملصق الأنبوب (${tube.barcode})`);
        void loadTubes();
      } else {
        onNotify?.('error', res.error || 'تعذر طباعة ملصق الأنبوب');
      }
    } finally {
      setBusyTubeId(null);
    }
  };

  const handleCollectAllAndPrint = async () => {
    setCollectingAll(true);
    try {
      await collectAllSampleTubes(sampleId);
      const res = await printSampleBarcodeLabels({
        sampleId,
        copies,
        labProfile,
        silent: true,
      });
      if (res.success) {
        onNotify?.('success', 'تم تأكيد سحب كافة الأنابيب وإرسال الملصقات للطباعة');
      } else {
        onNotify?.('warning', 'تم تأكيد سحب الأنابيب، لكن تعذر الطباعة الصامتة');
      }
      await loadTubes();
    } catch (err: any) {
      onNotify?.('error', err?.message || 'فشل تأكيد سحب الأنابيب');
    } finally {
      setCollectingAll(false);
    }
  };

  const handleTubeAction = async (
    tube: SampleTubeItem,
    action: 'COLLECT' | 'RECEIVE' | 'RESET'
  ) => {
    setBusyTubeId(tube.id);
    try {
      await updateTubeStatus(tube.id, { action });
      await loadTubes();
      if (action === 'COLLECT') onNotify?.('success', `تم تأكيد سحب الأنبوب ${tube.barcode}`);
      if (action === 'RECEIVE') onNotify?.('success', `تم استلام الأنبوب ${tube.barcode} في القسم`);
    } catch (err: any) {
      onNotify?.('error', err?.message || 'تعذر تحديث حالة الأنبوب');
    } finally {
      setBusyTubeId(null);
    }
  };

  const handleConfirmReject = async (tube: SampleTubeItem) => {
    if (busyTubeId === tube.id || tube.status === 'REJECTED') return;
    setBusyTubeId(tube.id);
    try {
      const res = await updateTubeStatus(tube.id, {
        action: 'REJECT',
        rejectionReason: rejectReason,
        createRecollection: true,
      });
      setRejectingTubeId(null);
      await loadTubes();
      if (res.recollectionTube) {
        onNotify?.(
          'warning',
          `تم رفض الأنبوب ${tube.barcode} وتوليد أنبوب إعادة سحب جديد (${res.recollectionTube.barcode})`
        );
      }
    } catch (err: any) {
      onNotify?.('error', err?.message || 'تعذر رفض الأنبوب');
    } finally {
      setBusyTubeId(null);
    }
  };

  const handleCreateAliquot = async () => {
    setCreatingAliquot(true);
    try {
      const res = await createAliquotTube(sampleId, {
        tubeCode: aliquotType,
        notes: aliquotNote.trim() || undefined,
      });
      setShowAddAliquot(false);
      setAliquotNote('');
      await loadTubes();
      onNotify?.('success', `تمت إضافة الأنبوب الإضافي (${res.tube.barcode}) بنجاح`);
    } catch (err: any) {
      onNotify?.('error', err?.message || 'تعذر إضافة أنبوب إضافي');
    } finally {
      setCreatingAliquot(false);
    }
  };

  const handleOpenPreviewTab = () => {
    const url = buildSampleBarcodeUrl({ sampleId, copies, trackPrint: false, labProfile });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(2, 6, 23, 0.72)',
        backdropFilter: 'blur(4px)',
        zIndex: 9500,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '760px',
          maxHeight: '88vh',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '14px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.45)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            backgroundColor: 'var(--bg-card-subtle)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '10px',
                backgroundColor: 'rgba(15, 118, 110, 0.14)',
                color: '#0f766e',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Barcode size={20} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '15px', fontWeight: 900, color: 'var(--text-main)' }}>
                  أنابيب وملصقات باركود العينة {data ? `#${data.sampleNumber}` : ''}
                </span>
                {data?.isUrgent && (
                  <span
                    style={{
                      backgroundColor: '#dc2626',
                      color: '#fff',
                      fontSize: '10px',
                      fontWeight: 900,
                      padding: '2px 7px',
                      borderRadius: '999px',
                    }}
                  >
                    STAT طارئ
                  </span>
                )}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                {data?.patient?.name || '...'} — مرتبة تلقائياً وفق تسلسل السحب العالمي (CLSI Order of Draw)
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Action Toolbar */}
        <div
          style={{
            padding: '10px 18px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handlePrintAll}
              disabled={printingAll || activeTubes.length === 0}
              style={{
                height: '34px',
                padding: '0 14px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              {printingAll ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
              <span>طباعة كافة الملصقات ({totalAllLabelsCount})</span>
            </button>

            <button
              type="button"
              onClick={handlePrintExtraLabelOnly}
              disabled={printingExtra}
              title="طباعة ملصق تعريفي إضافي يحمل اسم المريض وتفاصيله المخصصة"
              style={{
                height: '34px',
                padding: '0 12px',
                borderRadius: '8px',
                border: '1px solid rgba(15, 118, 110, 0.45)',
                backgroundColor: 'rgba(15, 118, 110, 0.1)',
                color: '#0f766e',
                fontSize: '12px',
                fontWeight: 800,
                cursor: printingExtra ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              {printingExtra ? <Loader2 size={14} className="animate-spin" /> : <Barcode size={14} />}
              <span>ملصق المريض الإضافي</span>
            </button>

            {pendingCount > 0 && (
              <button
                type="button"
                onClick={handleCollectAllAndPrint}
                disabled={collectingAll}
                style={{
                  height: '34px',
                  padding: '0 13px',
                  borderRadius: '8px',
                  border: '1px solid rgba(2, 132, 199, 0.45)',
                  backgroundColor: 'rgba(2, 132, 199, 0.12)',
                  color: '#0284c7',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                {collectingAll ? <Loader2 size={14} className="animate-spin" /> : <CheckCheck size={14} />}
                <span>تأكيد سحب الكل + طباعة</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAddAliquot((prev) => !prev)}
              style={{
                height: '34px',
                padding: '0 11px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <Plus size={14} />
              <span>أنبوب إضافي (Aliquot)</span>
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)' }}>
              <span>النسخ:</span>
              <select
                value={copies}
                onChange={(e) => setCopies(Number(e.target.value))}
                style={{
                  height: '30px',
                  padding: '0 6px',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 800,
                }}
              >
                {[1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={handleOpenPreviewTab}
              title="فتح نافذة معاينة وطباعة المتصفح"
              style={{
                height: '30px',
                padding: '0 9px',
                borderRadius: '7px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-muted)',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <ExternalLink size={13} />
              <span>معاينة</span>
            </button>
          </div>
        </div>

        {/* Optional Add Aliquot Bar */}
        {showAddAliquot && (
          <div
            style={{
              padding: '10px 18px',
              borderBottom: '1px solid var(--border-color)',
              backgroundColor: 'rgba(15, 118, 110, 0.05)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <select
              value={aliquotType}
              onChange={(e) => setAliquotType(e.target.value as TubeCode)}
              style={{
                height: '32px',
                padding: '0 8px',
                borderRadius: '7px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 700,
              }}
            >
              {TUBE_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.labelAr}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={aliquotNote}
              onChange={(e) => setAliquotNote(e.target.value)}
              placeholder="ملاحظة اختيارية (مثلاً: عينة إرسال لمختبر مرجعي)..."
              style={{
                flex: 1,
                minWidth: '180px',
                height: '32px',
                padding: '0 10px',
                borderRadius: '7px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
              }}
            />
            <button
              type="button"
              onClick={handleCreateAliquot}
              disabled={creatingAliquot}
              style={{
                height: '32px',
                padding: '0 12px',
                borderRadius: '7px',
                border: 'none',
                backgroundColor: '#0f766e',
                color: '#fff',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {creatingAliquot ? 'جاري الإضافة...' : 'إضافة وتوليد باركود'}
            </button>
          </div>
        )}

        {/* Tubes List */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '14px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          {loading && tubes.length === 0 ? (
            <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              <Loader2 size={22} className="animate-spin" style={{ margin: '0 auto 8px auto' }} />
              جاري تجهيز أنابيب العينة...
            </div>
          ) : tubes.length === 0 ? (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              لا توجد أنابيب مسجلة لهذه العينة بعد.
            </div>
          ) : (
            tubes.map((tube) => {
              const badge = STATUS_BADGES[tube.status] || STATUS_BADGES.PENDING_DRAW;
              const isBusy = busyTubeId === tube.id;
              const isRejected = tube.status === 'REJECTED';

              return (
                <div
                  key={tube.id}
                  style={{
                    borderRadius: '11px',
                    border: `1px solid ${isRejected ? 'rgba(220, 38, 38, 0.35)' : 'var(--border-color)'}`,
                    borderRight: `5px solid ${tube.colorHex}`,
                    backgroundColor: isRejected ? 'rgba(220, 38, 38, 0.04)' : 'var(--bg-card-subtle)',
                    padding: '11px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    opacity: isRejected ? 0.8 : 1,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 280px', minWidth: 0 }}>
                      <span
                        style={{
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          backgroundColor: tube.colorHex,
                          color: '#ffffff',
                          fontSize: '11.5px',
                          fontWeight: 900,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {tube.tubeSequence}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                            {tube.tubeLabel}
                          </span>
                          <span
                            dir="ltr"
                            style={{
                              fontSize: '11.5px',
                              fontWeight: 800,
                              fontFamily: 'monospace',
                              padding: '1px 7px',
                              borderRadius: '6px',
                              backgroundColor: 'var(--bg-input)',
                              border: '1px solid var(--border-color)',
                              color: 'var(--text-main)',
                            }}
                          >
                            {tube.printBarcode || tube.barcode}
                          </span>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 800,
                              padding: '2px 8px',
                              borderRadius: '999px',
                              color: badge.color,
                              backgroundColor: badge.bg,
                            }}
                          >
                            {badge.label}
                          </span>
                          {tube.isRecollection && (
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: '999px',
                                backgroundColor: 'rgba(245, 158, 11, 0.16)',
                                color: '#b45309',
                              }}
                            >
                              إعادة سحب RECOLLECT
                            </span>
                          )}
                          {tube.printCount > 0 && (
                            <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                              طُبع {tube.printCount}×
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                          القسم: <strong dir="ltr">{tube.departmentName}</strong>
                          {tube.handlingNoteAr ? ` · ${tube.handlingNoteAr}` : ''}
                        </div>
                        {tube.notes && (
                          <div
                            style={{
                              fontSize: '11.5px',
                              color: '#0f766e',
                              fontWeight: 700,
                              marginTop: '3px',
                              padding: '2px 8px',
                              borderRadius: '6px',
                              backgroundColor: 'rgba(15, 118, 110, 0.08)',
                              display: 'inline-block',
                            }}
                          >
                            ملاحظة: {tube.notes}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Per-Tube Action Buttons */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', flexShrink: 0 }}>
                      {!isRejected && (
                        <button
                          type="button"
                          onClick={() => handlePrintSingle(tube)}
                          disabled={isBusy}
                          style={{
                            height: '30px',
                            padding: '0 10px',
                            borderRadius: '7px',
                            border: '1px solid rgba(15, 118, 110, 0.45)',
                            backgroundColor: 'rgba(15, 118, 110, 0.1)',
                            color: '#0f766e',
                            fontSize: '11.5px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          {isBusy ? <Loader2 size={12} className="animate-spin" /> : <Printer size={12} />}
                          <span>طباعة</span>
                        </button>
                      )}

                      {tube.status === 'PENDING_DRAW' && (
                        <button
                          type="button"
                          onClick={() => handleTubeAction(tube, 'COLLECT')}
                          disabled={isBusy}
                          style={{
                            height: '30px',
                            padding: '0 10px',
                            borderRadius: '7px',
                            border: '1px solid rgba(2, 132, 199, 0.4)',
                            backgroundColor: 'rgba(2, 132, 199, 0.1)',
                            color: '#0284c7',
                            fontSize: '11.5px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <CheckCircle2 size={12} />
                          <span>تم السحب</span>
                        </button>
                      )}

                      {tube.status === 'COLLECTED' && (
                        <button
                          type="button"
                          onClick={() => handleTubeAction(tube, 'RECEIVE')}
                          disabled={isBusy}
                          style={{
                            height: '30px',
                            padding: '0 10px',
                            borderRadius: '7px',
                            border: '1px solid rgba(5, 150, 105, 0.4)',
                            backgroundColor: 'rgba(5, 150, 105, 0.1)',
                            color: '#059669',
                            fontSize: '11.5px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <PackageCheck size={12} />
                          <span>استلام بالقسم</span>
                        </button>
                      )}

                      {!isRejected && (
                        <button
                          type="button"
                          onClick={() =>
                            setRejectingTubeId((prev) => (prev === tube.id ? null : tube.id))
                          }
                          disabled={isBusy}
                          style={{
                            height: '30px',
                            padding: '0 9px',
                            borderRadius: '7px',
                            border: '1px solid rgba(220, 38, 38, 0.35)',
                            backgroundColor: 'rgba(220, 38, 38, 0.08)',
                            color: '#dc2626',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <AlertTriangle size={12} />
                          <span>رفض وإعادة سحب</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Test chips inside this tube */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                    {tube.tests.map((t, idx) => (
                      <span
                        key={`${t.sampleTestId || t.testId || t.code}-${idx}`}
                        dir="ltr"
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: '5px',
                          backgroundColor: 'var(--bg-card)',
                          border: '1px solid var(--border-color)',
                          color: 'var(--text-main)',
                        }}
                      >
                        {t.code}
                      </span>
                    ))}
                  </div>

                  {/* Rejection Reason Picker */}
                  {rejectingTubeId === tube.id && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                        paddingTop: '6px',
                        borderTop: '1px dashed var(--border-color)',
                      }}
                    >
                      <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#dc2626' }}>
                        سبب رفض العينة:
                      </span>
                      <select
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value as TubeRejectionReasonCode)}
                        style={{
                          height: '30px',
                          padding: '0 8px',
                          borderRadius: '6px',
                          border: '1px solid rgba(220, 38, 38, 0.4)',
                          backgroundColor: 'var(--bg-input)',
                          color: 'var(--text-main)',
                          fontSize: '12px',
                          fontWeight: 700,
                        }}
                      >
                        {TUBE_REJECTION_REASONS.map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.labelAr}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleConfirmReject(tube)}
                        disabled={isBusy}
                        style={{
                          height: '30px',
                          padding: '0 12px',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: '#dc2626',
                          color: '#fff',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        تأكيد الرفض + توليد أنبوب بديل
                      </button>
                    </div>
                  )}

                  {isRejected && tube.rejectionReason && (
                    <div style={{ fontSize: '11.5px', color: '#dc2626', fontWeight: 700 }}>
                      سبب الرفض: {tube.rejectionReason} {tube.rejectedBy ? `(${tube.rejectedBy})` : ''}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '10px 18px',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '11.5px',
            color: 'var(--text-muted)',
          }}
        >
          <span>اختصار سريع من الشاشة الرئيسية: F6 للطباعة الفورية · Shift+F6 لفتح هذه النافذة</span>
          <button
            type="button"
            onClick={() => void loadTubes()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              background: 'none',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: 700,
            }}
          >
            <RefreshCw size={12} />
            <span>تحديث</span>
          </button>
        </div>
      </div>
    </div>
  );
}
