'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  TestTube2,
  Barcode,
  Printer,
  CheckCheck,
  Search,
  RefreshCw,
  AlertTriangle,
  ScanLine,
  PackageCheck,
  Clock,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import { useLab } from '../../components/LabContext';
import { useToast } from '../../components/Toast';
import {
  collectAllSampleTubes,
  fetchPhlebotomyQueue,
  lookupTubeByBarcode,
  printSampleBarcodeLabels,
  scanTubeAction,
  useBarcodeScanner,
  type PhlebotomyQueueItem,
  type PhlebotomyQueueResponse,
} from '../../features/barcode-labels';

const BarcodePrintModal = dynamic(
  () => import('../../features/barcode-labels').then((m) => m.BarcodePrintModal),
  { ssr: false }
);

const BarcodeSettingsPanel = dynamic(
  () => import('../../features/barcode-labels').then((m) => m.BarcodeSettingsPanel),
  {
    ssr: false,
    loading: () => (
      <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-muted)' }}>
        جاري تحميل إعدادات نظام الباركود والملصقات الحرارية...
      </div>
    ),
  }
);

export default function PhlebotomyStationPage() {
  const toast = useToast();
  const { labProfile, updateLabProfile } = useLab();

  const [viewMode, setViewMode] = useState<'QUEUE' | 'SETTINGS'>('QUEUE');

  const [queueData, setQueueData] = useState<PhlebotomyQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [dateFilter, setDateFilter] = useState<'today' | 'week' | 'all'>('today');
  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'COLLECTED' | 'ALL'>('PENDING');
  const [searchQuery, setSearchQuery] = useState('');
  const [scannerMode, setScannerMode] = useState<'OPEN_MODAL' | 'RECEIVE_CHECKIN' | 'COLLECT_CHECKIN'>('RECEIVE_CHECKIN');
  const [scanInput, setScanInput] = useState('');
  const [processingSampleId, setProcessingSampleId] = useState<string | null>(null);
  const [modalSampleId, setModalSampleId] = useState<string | null>(null);
  const [lastScannedBanner, setLastScannedBanner] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);

  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const lastScanRef = useRef<{ code: string; ts: number }>({ code: '', ts: 0 });
  const scanInFlightRef = useRef<boolean>(false);

  const loadQueue = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetchPhlebotomyQueue({
          dateFilter,
          status: statusFilter,
          query: searchQuery.trim() || undefined,
          limit: 100,
        });
        setQueueData(res);
      } catch (err: any) {
        if (!silent) toast.error(err?.message || 'تعذر تحميل قائمة سحب العينات');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [dateFilter, statusFilter, searchQuery, toast]
  );

  useEffect(() => {
    void loadQueue(false);
  }, [loadQueue]);

  useEffect(() => {
    const onRefresh = () => void loadQueue(true);
    window.addEventListener('labryo-sample-saved', onRefresh);
    window.addEventListener('labryo:sync-reconnect', onRefresh);
    return () => {
      window.removeEventListener('labryo-sample-saved', onRefresh);
      window.removeEventListener('labryo:sync-reconnect', onRefresh);
    };
  }, [loadQueue]);

  const handleBarcodeScanned = useCallback(
    async (rawBarcode: string) => {
      const code = rawBarcode.trim();
      if (!code) return;
      const now = Date.now();
      if (scanInFlightRef.current) return;
      if (lastScanRef.current.code === code && now - lastScanRef.current.ts < 600) {
        return;
      }
      lastScanRef.current = { code, ts: now };
      scanInFlightRef.current = true;
      try {
        if (scannerMode === 'RECEIVE_CHECKIN' || scannerMode === 'COLLECT_CHECKIN') {
          const action = scannerMode === 'RECEIVE_CHECKIN' ? 'RECEIVE' : 'COLLECT';
          const res = await scanTubeAction(code, action);
          const msg =
            action === 'RECEIVE'
              ? `تم استلام الأنبوب ${res.tube.barcode} (${res.tube.tubeLabel}) — المريض: ${res.sample.patientName} (#${res.sample.sampleNumber})`
              : `تم تأكيد سحب الأنبوب ${res.tube.barcode} (${res.tube.tubeLabel}) — المريض: ${res.sample.patientName} (#${res.sample.sampleNumber})`;
          setLastScannedBanner({ type: 'success', text: msg });
          toast.success(msg);
          void loadQueue(true);
        } else {
          const found = await lookupTubeByBarcode(code);
          setLastScannedBanner({
            type: 'info',
            text: `تم العثور على العينة #${found.sample.sampleNumber} — ${found.sample.patient?.name || ''}`,
          });
          setModalSampleId(found.sample.id);
        }
      } catch (err: any) {
        const msg = err?.message || `باركود غير معروف: ${code}`;
        setLastScannedBanner({ type: 'error', text: msg });
        toast.error(msg);
      } finally {
        scanInFlightRef.current = false;
      }
    },
    [scannerMode, toast, loadQueue]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rawTab = new URLSearchParams(window.location.search).get('tab')?.trim().toLowerCase();
    if (rawTab === 'settings' || rawTab === 'barcode' || rawTab === 'printer') {
      setViewMode('SETTINGS');
    }
  }, []);

  useBarcodeScanner({
    enabled: !modalSampleId && viewMode === 'QUEUE',
    onScan: handleBarcodeScanned,
  });

  const handleCollectAndPrint = async (item: PhlebotomyQueueItem) => {
    setProcessingSampleId(item.sampleId);
    try {
      await collectAllSampleTubes(item.sampleId);
      const printRes = await printSampleBarcodeLabels({
        sampleId: item.sampleId,
        labProfile,
        silent: true,
      });
      if (printRes.success) {
        toast.success(`تم سحب وطباعة ${item.tubes.length} ملصق للمريض ${item.patient.name} (#${item.sampleNumber})`);
      } else {
        toast.warning(`تم تأكيد سحب العينة #${item.sampleNumber} — تعذرت الطباعة الصامتة`);
      }
      await loadQueue(true);
    } catch (err: any) {
      toast.error(err?.message || 'فشل تأكيد السحب والطباعة');
    } finally {
      setProcessingSampleId(null);
    }
  };

  const handleQuickPrintOnly = async (item: PhlebotomyQueueItem) => {
    setProcessingSampleId(item.sampleId);
    try {
      const printRes = await printSampleBarcodeLabels({
        sampleId: item.sampleId,
        labProfile,
        silent: true,
      });
      if (printRes.success) {
        toast.success(`تم إرسال ملصقات العينة #${item.sampleNumber} للطباعة`);
        void loadQueue(true);
      } else {
        toast.error(printRes.error || 'تعذر طباعة ملصقات العينة');
      }
    } finally {
      setProcessingSampleId(null);
    }
  };

  const stats = queueData?.stats || {
    totalSamples: 0,
    pendingSamples: 0,
    collectedSamples: 0,
    totalPendingTubes: 0,
    urgentPendingSamples: 0,
  };
  const items = queueData?.items || [];

  return (
    <div
      dir="rtl"
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-primary)',
        padding: '12px 18px',
        gap: '12px',
        overflow: 'hidden',
      }}
    >
      {/* Top Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '11px',
              backgroundColor: 'rgba(15, 118, 110, 0.14)',
              color: '#0f766e',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <TestTube2 size={22} />
          </div>
          <div>
            <h1 style={{ fontSize: '18px', fontWeight: 900, margin: 0, color: 'var(--text-main)' }}>
              محطة سحب العينات والباركود (Phlebotomy &amp; Tube Check-In)
            </h1>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              ترتيب سحب عالمي (CLSI Order of Draw) · طباعة حرارية فورية · مسح استلام الأنابيب بقارئ الباركود USB
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setViewMode('QUEUE')}
            style={{
              height: '36px',
              padding: '0 13px',
              borderRadius: '8px',
              border: viewMode === 'QUEUE' ? 'none' : '1px solid var(--border-color)',
              backgroundColor: viewMode === 'QUEUE' ? '#0f766e' : 'var(--bg-card)',
              color: viewMode === 'QUEUE' ? '#ffffff' : 'var(--text-main)',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <TestTube2 size={15} />
            <span>طابور سحب العينات</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('SETTINGS')}
            style={{
              height: '36px',
              padding: '0 13px',
              borderRadius: '8px',
              border: viewMode === 'SETTINGS' ? 'none' : '1px solid var(--border-color)',
              backgroundColor: viewMode === 'SETTINGS' ? '#0f766e' : 'var(--bg-card)',
              color: viewMode === 'SETTINGS' ? '#ffffff' : 'var(--text-main)',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <Barcode size={15} color={viewMode === 'SETTINGS' ? '#ffffff' : '#0f766e'} />
            <span>إعدادات الطابعة والباركود</span>
          </button>
          {viewMode === 'QUEUE' && (
            <button
              type="button"
              onClick={() => void loadQueue(false)}
              style={{
                height: '36px',
                padding: '0 12px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-main)',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              <span>تحديث</span>
            </button>
          )}
        </div>
      </div>

      {viewMode === 'SETTINGS' ? (
        <div style={{ flex: 1, overflowY: 'auto', minHeight: 0, paddingBottom: '16px' }}>
          <div style={{ maxWidth: '1120px', width: '100%', margin: '4px auto' }}>
            <BarcodeSettingsPanel
              labProfile={labProfile}
              updateLabProfile={updateLabProfile}
              onNotify={(type, msg) => {
                if (type === 'success') toast.success(msg);
                else if (type === 'error') toast.error(msg);
                else if (type === 'warning') toast.warning(msg);
                else toast.info(msg);
              }}
            />
          </div>
        </div>
      ) : (
        <>

      {/* KPI Strip + USB Barcode Scanner Bar */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(120px, 0.7fr)) minmax(320px, 1.8fr)', gap: '10px' }}>
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '10px 12px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>بانتظار السحب</div>
          <div style={{ fontSize: '20px', fontWeight: 900, color: '#d97706' }}>{stats.pendingSamples}</div>
        </div>
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '10px 12px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>أنابيب غير مسحوبة</div>
          <div style={{ fontSize: '20px', fontWeight: 900, color: '#7c3aed' }}>{stats.totalPendingTubes}</div>
        </div>
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '10px 12px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>تم سحبها</div>
          <div style={{ fontSize: '20px', fontWeight: 900, color: '#059669' }}>{stats.collectedSamples}</div>
        </div>
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '10px 12px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>طارئ STAT معلق</div>
          <div style={{ fontSize: '20px', fontWeight: 900, color: stats.urgentPendingSamples > 0 ? '#dc2626' : 'var(--text-dim)' }}>
            {stats.urgentPendingSamples}
          </div>
        </div>

        {/* Dedicated Barcode Scanner Box */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (scanInput.trim()) {
              void handleBarcodeScanned(scanInput);
              setScanInput('');
            }
          }}
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1.5px solid rgba(15, 118, 110, 0.45)',
            borderRadius: '10px',
            padding: '8px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <ScanLine size={18} color="#0f766e" style={{ flexShrink: 0 }} />
          <input
            ref={scanInputRef}
            type="text"
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            placeholder="امسح باركود الأنبوب بالقارئ (مثل 1042-1) ثم Enter..."
            style={{
              flex: 1,
              minWidth: 0,
              height: '32px',
              border: 'none',
              outline: 'none',
              backgroundColor: 'transparent',
              color: 'var(--text-main)',
              fontSize: '13px',
              fontWeight: 700,
            }}
          />
          <select
            value={scannerMode}
            onChange={(e) => setScannerMode(e.target.value as any)}
            style={{
              height: '30px',
              padding: '0 8px',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '11.5px',
              fontWeight: 800,
            }}
          >
            <option value="RECEIVE_CHECKIN">مسح = استلام بالقسم</option>
            <option value="COLLECT_CHECKIN">مسح = تأكيد السحب</option>
            <option value="OPEN_MODAL">مسح = فتح الأنابيب</option>
          </select>
        </form>
      </div>

      {lastScannedBanner && (
        <div
          style={{
            padding: '8px 14px',
            borderRadius: '8px',
            fontSize: '12.5px',
            fontWeight: 800,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            backgroundColor:
              lastScannedBanner.type === 'success'
                ? 'rgba(5, 150, 105, 0.12)'
                : lastScannedBanner.type === 'error'
                  ? 'rgba(220, 38, 38, 0.12)'
                  : 'rgba(2, 132, 199, 0.12)',
            color:
              lastScannedBanner.type === 'success'
                ? '#059669'
                : lastScannedBanner.type === 'error'
                  ? '#dc2626'
                  : '#0284c7',
          }}
        >
          <PackageCheck size={16} />
          <span>{lastScannedBanner.text}</span>
        </div>
      )}

      {/* Filter Toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {[
            { id: 'PENDING', label: `بانتظار السحب (${stats.pendingSamples})` },
            { id: 'COLLECTED', label: `تم سحبها (${stats.collectedSamples})` },
            { id: 'ALL', label: `الكل (${stats.totalSamples})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id as any)}
              style={{
                height: '32px',
                padding: '0 12px',
                borderRadius: '8px',
                border: statusFilter === tab.id ? 'none' : '1px solid var(--border-color)',
                backgroundColor: statusFilter === tab.id ? '#0f766e' : 'var(--bg-card)',
                color: statusFilter === tab.id ? '#ffffff' : 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {tab.label}
            </button>
          ))}

          <select
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as any)}
            style={{
              height: '32px',
              padding: '0 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <option value="today">اليوم فقط</option>
            <option value="week">آخر 7 أيام</option>
            <option value="all">الكل</option>
          </select>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0 10px',
            height: '34px',
            width: '280px',
          }}
        >
          <Search size={14} color="var(--text-muted)" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالاسم، رقم العينة، أو الباركود..."
            style={{
              flex: 1,
              border: 'none',
              outline: 'none',
              backgroundColor: 'transparent',
              color: 'var(--text-main)',
              fontSize: '12.5px',
            }}
          />
        </div>
      </div>

      {/* Phlebotomy Cards List */}
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', paddingBottom: '12px' }}>
        {loading && items.length === 0 ? (
          <div style={{ padding: '48px', textAlign: 'center', color: 'var(--text-muted)' }}>
            <Loader2 size={24} className="animate-spin" style={{ margin: '0 auto 8px auto' }} />
            جاري تحميل طابور سحب العينات...
          </div>
        ) : items.length === 0 ? (
          <div
            style={{
              padding: '48px',
              textAlign: 'center',
              color: 'var(--text-muted)',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '12px',
              border: '1px solid var(--border-color)',
              fontSize: '14px',
              fontWeight: 700,
            }}
          >
            لا توجد عينات في هذه القائمة حالياً.
          </div>
        ) : (
          items.map((item) => {
            const isBusy = processingSampleId === item.sampleId;
            const timeLabel = new Date(item.createdAt).toLocaleTimeString('en-US', {
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <div
                key={item.sampleId}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: item.isUrgent
                    ? '1.5px solid rgba(220, 38, 38, 0.5)'
                    : '1px solid var(--border-color)',
                  borderRadius: '12px',
                  padding: '12px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span
                      dir="ltr"
                      style={{
                        fontFamily: 'monospace',
                        fontSize: '14px',
                        fontWeight: 900,
                        color: '#0f766e',
                        backgroundColor: 'rgba(15, 118, 110, 0.12)',
                        padding: '3px 9px',
                        borderRadius: '7px',
                      }}
                    >
                      #{item.sampleNumber}
                    </span>
                    <span style={{ fontSize: '15px', fontWeight: 900, color: 'var(--text-main)' }}>
                      {item.patient.name}
                    </span>
                    {item.isUrgent && (
                      <span
                        style={{
                          backgroundColor: '#dc2626',
                          color: '#fff',
                          fontSize: '10.5px',
                          fontWeight: 900,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                        }}
                      >
                        <AlertTriangle size={11} />
                        STAT طارئ
                      </span>
                    )}
                    <span style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Clock size={12} />
                      <span dir="ltr">{timeLabel}</span>
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                    {item.pendingCount > 0 && (
                      <button
                        type="button"
                        onClick={() => handleCollectAndPrint(item)}
                        disabled={isBusy}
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
                        {isBusy ? <Loader2 size={14} className="animate-spin" /> : <CheckCheck size={15} />}
                        <span>تم السحب + طباعة ({item.pendingCount})</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleQuickPrintOnly(item)}
                      disabled={isBusy}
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
                      <Printer size={14} color="#0284c7" />
                      <span>طباعة فقط</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setModalSampleId(item.sampleId)}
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
                      <ExternalLink size={13} />
                      <span>تفاصيل الأنابيب</span>
                    </button>
                  </div>
                </div>

                {/* Tube Order-of-Draw Pills */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {item.tubes.map((t) => (
                    <div
                      key={t.id}
                      onClick={() => setModalSampleId(item.sampleId)}
                      style={{
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '7px',
                        padding: '5px 10px',
                        borderRadius: '8px',
                        border: `1px solid ${t.status === 'REJECTED' ? 'rgba(220,38,38,0.4)' : 'var(--border-color)'}`,
                        borderRight: `4px solid ${t.colorHex}`,
                        backgroundColor: t.bgTint,
                        opacity: t.status === 'REJECTED' ? 0.65 : 1,
                      }}
                    >
                      <span
                        style={{
                          width: '18px',
                          height: '18px',
                          borderRadius: '50%',
                          backgroundColor: t.colorHex,
                          color: '#fff',
                          fontSize: '10px',
                          fontWeight: 900,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {t.tubeSequence}
                      </span>
                      <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                        {t.shortTagAr}
                      </span>
                      <span dir="ltr" style={{ fontSize: '11px', fontFamily: 'monospace', fontWeight: 800, color: 'var(--text-muted)' }}>
                        {t.printBarcode || t.barcode}
                      </span>
                      <span dir="ltr" style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                        ({t.tests.map((x) => x.code).slice(0, 3).join(', ')}{t.tests.length > 3 ? ` +${t.tests.length - 3}` : ''})
                      </span>
                      {t.status !== 'PENDING_DRAW' && (
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 900,
                            padding: '1px 5px',
                            borderRadius: '4px',
                            backgroundColor:
                              t.status === 'REJECTED'
                                ? '#dc2626'
                                : t.status === 'RECEIVED' || t.status === 'IN_ANALYSIS'
                                  ? '#059669'
                                  : '#0284c7',
                            color: '#fff',
                          }}
                        >
                          {t.status === 'REJECTED'
                            ? 'مرفوض'
                            : t.status === 'RECEIVED'
                              ? 'مستلم'
                              : t.status === 'IN_ANALYSIS'
                                ? 'بالتحليل'
                                : 'مسحوب ✓'}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
        </>
      )}

      <BarcodePrintModal
        isOpen={Boolean(modalSampleId)}
        sampleId={modalSampleId}
        labProfile={labProfile}
        onClose={() => setModalSampleId(null)}
        onUpdated={() => void loadQueue(true)}
        onNotify={(type, msg) => {
          if (type === 'success') toast.success(msg);
          else if (type === 'error') toast.error(msg);
          else if (type === 'warning') toast.warning(msg);
          else toast.info(msg);
        }}
      />
    </div>
  );
}
