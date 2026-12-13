'use client';

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Printer, Receipt, Barcode, Loader2, FileDown, Share2, Calendar, RotateCcw } from 'lucide-react';
import {
  printUrlDirectly,
  getDesktopPrinters,
  type ElectronPrinterInfo,
} from '../../lib/printHelper';
import { apiRequest } from '../../lib/api';
import { downloadReportPdf, shareReportPdfNative } from '../../lib/shareReportToWhatsApp';
import { parseReportDateOverride, toDateTimeLocalInputValue } from '../../lib/formatters';
import { useLab } from '../LabContext';
import { useToast } from '../Toast';

export interface PrintPreviewAfterPrintInfo {
  mode: 'electron-silent' | 'browser-fallback';
  isReceipt: boolean;
  isBarcode: boolean;
  isBlank: boolean;
}

export interface PrintPreviewModalProps {
  previewUrl: string | null;
  onClose: () => void;
  onChangeUrl: (nextUrl: string) => void;
  onAfterPrint?: (info: PrintPreviewAfterPrintInfo) => void;
  defaultPaperSize?: 'A4' | 'A5';
  zIndex?: number;
}

function setUrlQueryParam(rawUrl: string, updates: Record<string, string | null>): string {
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1';
    const url = new URL(rawUrl, base);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null) {
        url.searchParams.delete(k);
      } else {
        url.searchParams.set(k, v);
      }
    }
    return url.pathname + url.search;
  } catch {
    return rawUrl;
  }
}

let _cachedDesktopPrinters: ElectronPrinterInfo[] | null = null;
let _cachedDesktopPrintersAt = 0;
const DESKTOP_PRINTERS_CACHE_TTL_MS = 60_000;
const LOCAL_PRINTER_PREF_PREFIX = 'labryo_selected_printer_v1:';

function getWorkstationPrinterKey(): string {
  if (typeof window === 'undefined') return 'local-desktop';
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
    return 'local-desktop';
  }
  try {
    const existingId = localStorage.getItem('labryo_workstation_id');
    if (existingId && existingId.trim()) return existingId.trim();
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const generatedId = `ws_${randomPart}`;
    localStorage.setItem('labryo_workstation_id', generatedId);
    return generatedId;
  } catch {
    return 'ws_ephemeral';
  }
}

function getLegacyDevicePrinterKey(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const deviceToken = localStorage.getItem('labryo_device_token');
    if (deviceToken && deviceToken.length >= 12) {
      return `device_${deviceToken.slice(0, 16)}`;
    }
  } catch {}
  return null;
}

function readLocalPrinterPref(wsKey: string, slot: 'report' | 'barcode'): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(`${LOCAL_PRINTER_PREF_PREFIX}${wsKey}:${slot}`);
    return raw === null ? undefined : raw;
  } catch {
    return undefined;
  }
}

function writeLocalPrinterPref(wsKey: string, slot: 'report' | 'barcode', printerName: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${LOCAL_PRINTER_PREF_PREFIX}${wsKey}:${slot}`, printerName);
  } catch {}
}

function extractPrinterSlotValue(
  printerPrefs: Record<string, any> | undefined,
  key: string,
  slot: 'report' | 'barcode'
): string | undefined {
  if (!printerPrefs || typeof printerPrefs !== 'object' || Array.isArray(printerPrefs)) {
    return undefined;
  }
  const entry = printerPrefs[key];
  if (typeof entry === 'string') {
    return slot === 'report' ? entry : undefined;
  }
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    if (typeof entry[slot] === 'string') return entry[slot];
    if (slot === 'report' && typeof entry.default === 'string') return entry.default;
  }
  return undefined;
}

function resolveSavedPrinterPref(
  printerPrefs: Record<string, any> | undefined,
  wsKey: string,
  slot: 'report' | 'barcode'
): string | undefined {
  const fromServer = extractPrinterSlotValue(printerPrefs, wsKey, slot);
  if (fromServer !== undefined) return fromServer;
  const legacyKey = getLegacyDevicePrinterKey();
  if (legacyKey && legacyKey !== wsKey) {
    const fromLegacyServer = extractPrinterSlotValue(printerPrefs, legacyKey, slot);
    if (fromLegacyServer !== undefined) return fromLegacyServer;
    const fromLegacyLocal = readLocalPrinterPref(legacyKey, slot);
    if (fromLegacyLocal !== undefined) return fromLegacyLocal;
  }
  return readLocalPrinterPref(wsKey, slot);
}

export default function PrintPreviewModal({
  previewUrl,
  onClose,
  onChangeUrl,
  onAfterPrint,
  defaultPaperSize = 'A4',
  zIndex = 9999,
}: PrintPreviewModalProps) {
  const toast = useToast();
  const { labProfile, applyServerSettingsSnapshot } = useLab();
  const [printers, setPrinters] = useState<ElectronPrinterInfo[]>(() => _cachedDesktopPrinters || []);
  const [selectedPrinter, setSelectedPrinter] = useState<string>('');
  const [isPrinting, setIsPrinting] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [originalSampleDate, setOriginalSampleDate] = useState<string>('');
  const [draftReportDate, setDraftReportDate] = useState<string>('');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const dateDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isModalOpen = Boolean(previewUrl);
  const isReceiptPreview = Boolean(previewUrl?.includes('/receipt'));
  const isBarcodePreview = Boolean(previewUrl?.includes('/barcode'));
  const isBlankPreview = Boolean(previewUrl?.includes('/templates/blank/print'));
  const isDoctorReportPreview = Boolean(
    previewUrl?.includes('/api/doctors/') && previewUrl?.includes('/report')
  );
  const isLetterheadPreview = Boolean(
    isBlankPreview && (previewUrl?.includes('mode=letterhead') || previewUrl?.includes('letterhead=1'))
  );
  const printerSlot: 'barcode' | 'report' = isBarcodePreview ? 'barcode' : 'report';

  const activeReportDateOverride = useMemo(() => {
    if (!previewUrl || isBarcodePreview || isBlankPreview) return '';
    try {
      const base = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1';
      const url = new URL(previewUrl, base);
      const raw = url.searchParams.get('reportDate');
      const parsed = parseReportDateOverride(raw);
      return parsed ? parsed.localDateTime : '';
    } catch {
      return '';
    }
  }, [previewUrl, isBarcodePreview, isBlankPreview]);

  const currentSampleDocumentKey = useMemo(() => {
    if (!previewUrl) return '';
    try {
      const base = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1';
      const url = new URL(previewUrl, base);
      return url.pathname;
    } catch {
      return '';
    }
  }, [previewUrl]);

  const parsedReportPdfMeta = useMemo(() => {
    if (!previewUrl || isReceiptPreview || isBarcodePreview || isBlankPreview) return null;
    try {
      const base = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1';
      const url = new URL(previewUrl, base);
      const m = url.pathname.match(/\/api\/samples\/([^/]+)\/print$/);
      if (!m || !m[1]) return null;
      const sampleId = decodeURIComponent(m[1]);
      const testIds = (url.searchParams.get('testIds') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const section = url.searchParams.get('section') || undefined;
      const hidePrevious = url.searchParams.get('hidePrevious') === 'true' || url.searchParams.get('hidePrevious') === '1';
      const reportDate = activeReportDateOverride || undefined;
      return { sampleId, testIds: testIds.length > 0 ? testIds : undefined, section, hidePrevious, reportDate };
    } catch {
      return null;
    }
  }, [previewUrl, isReceiptPreview, isBarcodePreview, isBlankPreview, activeReportDateOverride]);

  const canEditPrintDate = Boolean(parsedReportPdfMeta || isReceiptPreview);

  // Ephemeral print-date reset whenever modal closes or switches to a different sample/document
  useEffect(() => {
    if (dateDebounceRef.current) {
      clearTimeout(dateDebounceRef.current);
      dateDebounceRef.current = null;
    }
    setOriginalSampleDate('');
    setDraftReportDate('');
  }, [isModalOpen, currentSampleDocumentKey]);

  useEffect(() => {
    return () => {
      if (dateDebounceRef.current) {
        clearTimeout(dateDebounceRef.current);
        dateDebounceRef.current = null;
      }
    };
  }, []);

  const currentPaperSize: 'A4' | 'A5' = useMemo(() => {
    if (!previewUrl) return defaultPaperSize;
    if (previewUrl.includes('paperSize=A5')) return 'A5';
    if (previewUrl.includes('paperSize=A4')) return 'A4';
    return isReceiptPreview ? 'A5' : defaultPaperSize;
  }, [previewUrl, defaultPaperSize, isReceiptPreview]);

  const iframeSrc = useMemo(() => {
    if (!previewUrl) return '';
    return setUrlQueryParam(previewUrl, {
      embed: '1',
      autoprint: null,
    });
  }, [previewUrl]);

  // Query Windows Print Spooler ONLY when modal opens (cached across A4/A5 paper-size toggles)
  // so toggling A4/A5 neither blocks on spooler IPC nor resets the user's selectedPrinter!
  useEffect(() => {
    if (!isModalOpen) return;
    if (_cachedDesktopPrinters && Date.now() - _cachedDesktopPrintersAt < DESKTOP_PRINTERS_CACHE_TTL_MS) {
      setPrinters(_cachedDesktopPrinters);
      return;
    }
    let active = true;
    getDesktopPrinters().then((list) => {
      if (!active) return;
      _cachedDesktopPrinters = list;
      _cachedDesktopPrintersAt = Date.now();
      setPrinters(list);
    });
    return () => {
      active = false;
    };
  }, [isModalOpen]);

  // Pre-select the persisted printer (from SQLite Settings.extendedJson.printerPrefs + localStorage fallback)
  // whenever the modal opens and available printers are loaded.
  useEffect(() => {
    if (!isModalOpen || printers.length === 0) return;
    const wsKey = getWorkstationPrinterKey();
    const saved = resolveSavedPrinterPref(labProfile?.printerPrefs, wsKey, printerSlot);
    if (saved === undefined) return;
    if (saved === '') {
      setSelectedPrinter('');
      writeLocalPrinterPref(wsKey, printerSlot, '');
      return;
    }
    const exists = printers.some((p) => p.name === saved);
    if (exists) {
      setSelectedPrinter(saved);
      writeLocalPrinterPref(wsKey, printerSlot, saved);
    } else {
      setSelectedPrinter('');
    }
  }, [isModalOpen, printers, labProfile?.printerPrefs, printerSlot]);

  const handleSelectPrinter = useCallback(
    async (nextPrinter: string) => {
      const prevPrinter = selectedPrinter;
      setSelectedPrinter(nextPrinter);
      const wsKey = getWorkstationPrinterKey();
      writeLocalPrinterPref(wsKey, printerSlot, nextPrinter);
      try {
        const saved = await apiRequest<Record<string, any>>('/settings', 'PATCH', {
          printerPrefs: {
            [wsKey]: {
              [printerSlot]: nextPrinter,
            },
          },
        });
        if (saved && typeof saved === 'object') {
          applyServerSettingsSnapshot(saved);
        }
      } catch {
        setSelectedPrinter(prevPrinter);
        writeLocalPrinterPref(wsKey, printerSlot, prevPrinter);
        toast.warning('تعذر حفظ اختيار الطابعة على الخادم — تمت استعادة الطابعة السابقة.', 'الطابعة');
      }
    },
    [selectedPrinter, printerSlot, applyServerSettingsSnapshot, toast]
  );

  const handleTogglePaperSize = useCallback(
    (newSize: 'A4' | 'A5') => {
      if (!previewUrl) return;
      const next = setUrlQueryParam(previewUrl, {
        paperSize: newSize,
        _t: String(Date.now()),
      });
      onChangeUrl(next);
    },
    [previewUrl, onChangeUrl]
  );

  const applyReportDateToUrl = useCallback(
    (nextRaw: string) => {
      if (!previewUrl || !canEditPrintDate) return;
      const parsed = parseReportDateOverride(nextRaw);
      if (!parsed || (originalSampleDate && parsed.localDateTime === originalSampleDate)) {
        if (!activeReportDateOverride) return;
        const cleared = setUrlQueryParam(previewUrl, {
          reportDate: null,
          _t: String(Date.now()),
        });
        onChangeUrl(cleared);
        return;
      }
      if (parsed.localDateTime === activeReportDateOverride) return;
      const next = setUrlQueryParam(previewUrl, {
        reportDate: parsed.localDateTime,
        _t: String(Date.now()),
      });
      onChangeUrl(next);
    },
    [previewUrl, canEditPrintDate, originalSampleDate, activeReportDateOverride, onChangeUrl]
  );

  const handleReportDateInputChange = useCallback(
    (nextVal: string) => {
      setDraftReportDate(nextVal);
      if (dateDebounceRef.current) {
        clearTimeout(dateDebounceRef.current);
        dateDebounceRef.current = null;
      }
      if (!nextVal) {
        applyReportDateToUrl('');
        return;
      }
      dateDebounceRef.current = setTimeout(() => {
        dateDebounceRef.current = null;
        applyReportDateToUrl(nextVal);
      }, 350);
    },
    [applyReportDateToUrl]
  );

  const handleSetTodayPrintDate = useCallback(() => {
    if (dateDebounceRef.current) {
      clearTimeout(dateDebounceRef.current);
      dateDebounceRef.current = null;
    }
    const todayLocal = toDateTimeLocalInputValue(new Date());
    setDraftReportDate(todayLocal);
    applyReportDateToUrl(todayLocal);
  }, [applyReportDateToUrl]);

  const handleResetOriginalPrintDate = useCallback(() => {
    if (dateDebounceRef.current) {
      clearTimeout(dateDebounceRef.current);
      dateDebounceRef.current = null;
    }
    setDraftReportDate('');
    if (!previewUrl) return;
    if (activeReportDateOverride) {
      const cleared = setUrlQueryParam(previewUrl, {
        reportDate: null,
        _t: String(Date.now()),
      });
      onChangeUrl(cleared);
    }
  }, [previewUrl, activeReportDateOverride, onChangeUrl]);

  const handleIframeLoad = useCallback(() => {
    try {
      const doc = iframeRef.current?.contentDocument;
      const metaVal = doc
        ?.querySelector('meta[name="labryo-original-sample-date"]')
        ?.getAttribute('content')
        ?.trim();
      if (metaVal) {
        const parsed = parseReportDateOverride(metaVal);
        if (parsed) {
          setOriginalSampleDate(parsed.localDateTime);
        }
      }
    } catch {
      // Ignore cross-origin or transient iframe access errors
    }
  }, []);

  const resolvePendingReportDate = useCallback((): string | undefined => {
    if (!canEditPrintDate) return undefined;
    if (draftReportDate) {
      const parsedDraft = parseReportDateOverride(draftReportDate);
      if (parsedDraft) {
        if (originalSampleDate && parsedDraft.localDateTime === originalSampleDate) {
          return undefined;
        }
        return parsedDraft.localDateTime;
      }
    }
    return activeReportDateOverride || undefined;
  }, [canEditPrintDate, draftReportDate, originalSampleDate, activeReportDateOverride]);

  const dispatchPrint = useCallback(
    async (silentMode: boolean) => {
      if (!previewUrl || isPrinting) return;
      if (dateDebounceRef.current) {
        clearTimeout(dateDebounceRef.current);
        dateDebounceRef.current = null;
      }
      const pendingDate = resolvePendingReportDate();
      const effectivePrintUrl = canEditPrintDate
        ? setUrlQueryParam(previewUrl, { reportDate: pendingDate ?? null })
        : previewUrl;

      setIsPrinting(true);
      try {
        const res = await printUrlDirectly(effectivePrintUrl, {
          silent: silentMode,
          paperSize: isBarcodePreview ? undefined : currentPaperSize,
          deviceName: selectedPrinter,
          isBarcode: isBarcodePreview,
        });

        if (res.mode === 'electron-silent') {
          if (res.success) {
            const sizeLabel = isBarcodePreview ? '50×25mm' : currentPaperSize;
            toast.success(`تم إرسال أمر الطباعة بنجاح (${sizeLabel})`, 'جاري الطباعة');
            onAfterPrint?.({
              mode: res.mode,
              isReceipt: isReceiptPreview,
              isBarcode: isBarcodePreview,
              isBlank: isBlankPreview,
            });
          } else if (silentMode || (res.error && !res.error.toLowerCase().includes('cancel'))) {
            toast.error(
              res.error || 'تعذر إرسال المستند إلى الطابعة. تأكد من توصيل الطابعة وتشغيلها.',
              'فشلت الطباعة'
            );
          }
        } else if (res.success) {
          onAfterPrint?.({
            mode: res.mode,
            isReceipt: isReceiptPreview,
            isBarcode: isBarcodePreview,
            isBlank: isBlankPreview,
          });
        }
      } finally {
        setIsPrinting(false);
      }
    },
    [
      previewUrl,
      isPrinting,
      resolvePendingReportDate,
      canEditPrintDate,
      isBarcodePreview,
      isReceiptPreview,
      isBlankPreview,
      currentPaperSize,
      selectedPrinter,
      toast,
      onAfterPrint,
    ]
  );

  const handleConfirmPrint = useCallback(() => {
    void dispatchPrint(true);
  }, [dispatchPrint]);

  const handleInteractivePrint = useCallback(() => {
    void dispatchPrint(false);
  }, [dispatchPrint]);

  const buildBlankPdfFileName = useCallback(() => {
    const safeLab = String(labProfile?.labName || 'Labryo')
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'Labryo';
    const prefix = isLetterheadPreview
      ? 'فورمة_جاهزة_CBC'
      : previewUrl?.includes('unlined=1')
        ? 'فورمة_بدون_خطوط'
        : previewUrl?.includes('mode=sample')
          ? 'نموذج_تقرير'
          : 'فورمة_مسطرة';
    return `${prefix}_${safeLab}_${currentPaperSize}.pdf`;
  }, [labProfile?.labName, isLetterheadPreview, previewUrl, currentPaperSize]);

  const handleDownloadPdf = useCallback(async () => {
    if ((!parsedReportPdfMeta && !isBlankPreview && !isDoctorReportPreview) || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      if ((isBlankPreview || isDoctorReportPreview) && previewUrl) {
        const pdfUrl = setUrlQueryParam(previewUrl, {
          format: 'pdf',
          download: '1',
          embed: '1',
          autoprint: null,
          paperSize: currentPaperSize,
          _t: String(Date.now()),
        });
        const res = await fetch(pdfUrl, { cache: 'no-store' });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          toast.error(errText || 'تعذر توليد ملف PDF للتقرير.', 'تعذر حفظ PDF');
          return;
        }
        const blob = await res.blob();
        const fileName = isDoctorReportPreview
          ? `تقرير_نسبة_الطبيب_${currentPaperSize}.pdf`
          : buildBlankPdfFileName();
        const objectUrl = URL.createObjectURL(blob);
        try {
          const a = document.createElement('a');
          a.href = objectUrl;
          a.download = fileName;
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        } finally {
          setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
        }
        toast.success(`تم حفظ ملف PDF (${fileName}) بنجاح ✓`, 'حفظ PDF');
        return;
      }

      if (!parsedReportPdfMeta) return;
      const effectiveReportDate = resolvePendingReportDate() ?? parsedReportPdfMeta.reportDate;
      const res = await downloadReportPdf({
        sampleId: parsedReportPdfMeta.sampleId,
        section: parsedReportPdfMeta.section,
        testIds: parsedReportPdfMeta.testIds,
        paperSize: currentPaperSize,
        hidePrevious: parsedReportPdfMeta.hidePrevious,
        reportDate: effectiveReportDate,
      });
      if (res.ok) {
        toast.success(res.message, 'حفظ PDF');
      } else {
        toast.error(res.message, 'تعذر حفظ PDF');
      }
    } finally {
      setIsExportingPdf(false);
    }
  }, [parsedReportPdfMeta, isBlankPreview, isDoctorReportPreview, previewUrl, isExportingPdf, currentPaperSize, buildBlankPdfFileName, resolvePendingReportDate, toast]);

  const handleSharePdf = useCallback(async () => {
    if ((!parsedReportPdfMeta && !isBlankPreview && !isDoctorReportPreview) || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      if ((isBlankPreview || isDoctorReportPreview) && previewUrl) {
        const pdfUrl = setUrlQueryParam(previewUrl, {
          format: 'pdf',
          download: null,
          embed: '1',
          autoprint: null,
          paperSize: currentPaperSize,
          _t: String(Date.now()),
        });
        const res = await fetch(pdfUrl, { cache: 'no-store' });
        if (!res.ok) {
          toast.error('تعذر تجهيز ملف PDF للتقرير للمشاركة.', 'مشاركة PDF');
          return;
        }
        const blob = await res.blob();
        const fileName = isDoctorReportPreview
          ? `تقرير_نسبة_الطبيب_${currentPaperSize}.pdf`
          : buildBlankPdfFileName();
        if (typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function') {
          try {
            const pdfFile = new File([blob], fileName, { type: 'application/pdf' });
            const canShare =
              typeof (navigator as any).canShare === 'function'
                ? (navigator as any).canShare({ files: [pdfFile] })
                : true;
            if (canShare) {
              await (navigator as any).share({
                title: fileName,
                files: [pdfFile],
              });
              toast.success('تمت مشاركة ملف PDF بنجاح ✓', 'مشاركة PDF');
              return;
            }
          } catch (shareErr: any) {
            if (shareErr?.name === 'AbortError') return;
          }
        }
        const objectUrl = URL.createObjectURL(blob);
        try {
          const a = document.createElement('a');
          a.href = objectUrl;
          a.download = fileName;
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        } finally {
          setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
        }
        toast.success(`تم تنزيل ملف PDF (${fileName}) بنجاح ويمكنك مشاركته مباشرة ✓`, 'مشاركة PDF');
        return;
      }

      if (!parsedReportPdfMeta) return;
      const effectiveReportDate = resolvePendingReportDate() ?? parsedReportPdfMeta.reportDate;
      const res = await shareReportPdfNative({
        sampleId: parsedReportPdfMeta.sampleId,
        section: parsedReportPdfMeta.section,
        testIds: parsedReportPdfMeta.testIds,
        paperSize: currentPaperSize,
        hidePrevious: parsedReportPdfMeta.hidePrevious,
        reportDate: effectiveReportDate,
      });
      if (res.ok) {
        toast.success(res.message, 'مشاركة PDF');
      } else if (res.message && !res.message.includes('إلغاء')) {
        toast.warning(res.message, 'مشاركة PDF');
      }
    } finally {
      setIsExportingPdf(false);
    }
  }, [parsedReportPdfMeta, isBlankPreview, isDoctorReportPreview, previewUrl, isExportingPdf, currentPaperSize, buildBlankPdfFileName, resolvePendingReportDate, toast]);

  useEffect(() => {
    if (!previewUrl) return;
    const onExternalPrint = () => {
      handleConfirmPrint();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('labryo-preview-print', onExternalPrint);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('labryo-preview-print', onExternalPrint);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [previewUrl, handleConfirmPrint, onClose]);

  if (!previewUrl) return null;

  const defaultPrinterObj = printers.find((p) => p.isDefault);
  const titleText = isBarcodePreview
    ? 'معاينة وطباعة ملصقات باركود الأنابيب (50×25mm)'
    : isReceiptPreview
    ? 'معاينة وصل الضمان الاجتماعي'
    : isDoctorReportPreview
    ? 'معاينة وطباعة تقرير نسبة الطبيب'
    : isLetterheadPreview
    ? 'معاينة وطباعة الفورمة الجاهزة (ترويسة فقط / CBC)'
    : isBlankPreview
    ? 'معاينة وطباعة الفورمة الفارغة'
    : 'معاينة وطباعة التقرير الطبي';

  const printBtnText = isPrinting
    ? 'جاري الطباعة...'
    : isBarcodePreview
    ? 'طباعة الباركود'
    : isReceiptPreview
    ? 'طباعة الوصل'
    : isDoctorReportPreview
    ? 'طباعة تقرير الطبيب'
    : isBlankPreview
    ? 'طباعة الفورمة'
    : 'طباعة التقرير';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex,
        padding: '24px',
      }}
    >
      <div
        style={{
          width: isBarcodePreview ? '580px' : currentPaperSize === 'A5' ? '720px' : '940px',
          maxWidth: '96vw',
          height: '92vh',
          backgroundColor: '#ffffff',
          borderRadius: '14px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
          transition: 'width 0.2s ease',
        }}
      >
        <div
          dir="rtl"
          style={{
            padding: '10px 16px',
            backgroundColor: '#1e293b',
            color: '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 800, fontSize: '14px' }}>{titleText}</span>

            {!isBarcodePreview && (
              <div
                title="تبديل مؤقت لقياس الطباعة الحالية (القياس الافتراضي يُحدد من الإعدادات)"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  backgroundColor: 'rgba(255, 255, 255, 0.1)',
                  borderRadius: '6px',
                  padding: '2px',
                  gap: '2px',
                }}
              >
                <span style={{ fontSize: '11px', color: '#94a3b8', padding: '0 6px' }}>القياس:</span>
                {(['A4', 'A5'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => handleTogglePaperSize(sz)}
                    style={{
                      padding: '3px 8px',
                      fontSize: '11px',
                      fontWeight: currentPaperSize === sz ? 800 : 500,
                      backgroundColor: currentPaperSize === sz ? '#0284c7' : 'transparent',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '4px',
                      cursor: 'pointer',
                    }}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            )}

            {canEditPrintDate && (
              <div
                title="تعديل مؤقت لتاريخ الطباعة الحالية فقط — التاريخ الرسمي للزيارة يبقى ثابتاً في النظام"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  backgroundColor: activeReportDateOverride
                    ? 'rgba(245, 158, 11, 0.16)'
                    : 'rgba(255, 255, 255, 0.08)',
                  border: activeReportDateOverride
                    ? '1px solid rgba(245, 158, 11, 0.55)'
                    : '1px solid rgba(255, 255, 255, 0.16)',
                  borderRadius: '6px',
                  padding: '2px 6px',
                }}
              >
                <Calendar size={12} color={activeReportDateOverride ? '#fbbf24' : '#94a3b8'} />
                <span
                  style={{
                    fontSize: '11px',
                    color: activeReportDateOverride ? '#fde68a' : '#cbd5e1',
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                  }}
                >
                  تاريخ الطباعة:
                </span>
                <input
                  type="datetime-local"
                  lang="en"
                  dir="ltr"
                  aria-label="تاريخ الطباعة المؤقت"
                  value={draftReportDate || activeReportDateOverride || originalSampleDate}
                  onChange={(e) => handleReportDateInputChange(e.target.value)}
                  onBlur={(e) => {
                    if (dateDebounceRef.current) {
                      clearTimeout(dateDebounceRef.current);
                      dateDebounceRef.current = null;
                    }
                    if (e.target.value) {
                      applyReportDateToUrl(e.target.value);
                    }
                  }}
                  style={{
                    backgroundColor: '#0f172a',
                    color: activeReportDateOverride ? '#fef3c7' : '#f8fafc',
                    border: activeReportDateOverride
                      ? '1px solid rgba(245, 158, 11, 0.65)'
                      : '1px solid rgba(255, 255, 255, 0.2)',
                    borderRadius: '5px',
                    padding: '2px 6px',
                    fontSize: '11px',
                    fontWeight: 600,
                    colorScheme: 'dark',
                    cursor: 'pointer',
                  }}
                />
                <button
                  type="button"
                  onClick={handleSetTodayPrintDate}
                  title="ضبط تاريخ الطباعة الحالية على تاريخ ووقت اليوم (دون تغيير تاريخ الزيارة الرسمي)"
                  style={{
                    padding: '2px 7px',
                    fontSize: '10.5px',
                    fontWeight: 700,
                    backgroundColor: 'rgba(14, 165, 233, 0.22)',
                    color: '#e0f2fe',
                    border: '1px solid rgba(56, 189, 248, 0.4)',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  اليوم
                </button>
                {activeReportDateOverride && (
                  <>
                    <button
                      type="button"
                      onClick={handleResetOriginalPrintDate}
                      title="استعادة التاريخ الرسمي للزيارة"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        padding: '2px 6px',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        backgroundColor: 'rgba(255, 255, 255, 0.14)',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '4px',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <RotateCcw size={10} />
                      <span>الأصلي</span>
                    </button>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        color: '#fde68a',
                        backgroundColor: 'rgba(245, 158, 11, 0.22)',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      مؤقت للطباعة فقط
                    </span>
                  </>
                )}
              </div>
            )}

            {printers.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '11px', color: '#94a3b8' }}>الطابعة:</span>
                <select
                  value={selectedPrinter}
                  onChange={(e) => handleSelectPrinter(e.target.value)}
                  aria-label="اختيار الطابعة"
                  style={{
                    backgroundColor: '#0f172a',
                    color: '#f8fafc',
                    border: '1px solid rgba(255,255,255,0.2)',
                    borderRadius: '6px',
                    padding: '4px 8px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    maxWidth: '220px',
                    cursor: 'pointer',
                  }}
                >
                  <option value="">
                    {defaultPrinterObj
                      ? `الافتراضية (${defaultPrinterObj.displayName})`
                      : 'الطابعة الافتراضية للجهاز'}
                  </option>
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.displayName}
                      {p.isDefault ? ' ★' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {(parsedReportPdfMeta || isBlankPreview || isDoctorReportPreview) && (
              <>
                <button
                  type="button"
                  disabled={isExportingPdf}
                  onClick={handleDownloadPdf}
                  title={isBlankPreview ? 'حفظ وتصدير الفورمة كملف PDF جاهز للطباعة أو المطبعة' : 'حفظ التقرير الطبي كملف PDF'}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    backgroundColor: '#0f766e',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '6px 12px',
                    cursor: isExportingPdf ? 'wait' : 'pointer',
                    fontWeight: 700,
                    fontSize: '12px',
                    opacity: isExportingPdf ? 0.75 : 1,
                  }}
                >
                  {isExportingPdf ? (
                    <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} />
                  ) : (
                    <FileDown size={14} />
                  )}
                  <span>حفظ PDF</span>
                </button>
                <button
                  type="button"
                  disabled={isExportingPdf}
                  onClick={handleSharePdf}
                  title="مشاركة ملف PDF للنتيجة"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    backgroundColor: '#16a34a',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '6px 12px',
                    cursor: isExportingPdf ? 'wait' : 'pointer',
                    fontWeight: 700,
                    fontSize: '12px',
                    opacity: isExportingPdf ? 0.75 : 1,
                  }}
                >
                  <Share2 size={14} />
                  <span>مشاركة PDF</span>
                </button>
              </>
            )}
            {printers.length > 0 && !isBarcodePreview && (
              <button
                type="button"
                disabled={isPrinting}
                onClick={handleInteractivePrint}
                title="فتح نافذة إعدادات طابعة ويندوز لاختيار درج الورق أو قياس الورقة يدوياً (مفيد عند طباعة A5 أو طابعات تتطلب تأكيد القياس)"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  backgroundColor: 'rgba(255,255,255,0.1)',
                  color: '#e2e8f0',
                  border: '1px solid rgba(255,255,255,0.2)',
                  borderRadius: '6px',
                  padding: '6px 10px',
                  cursor: isPrinting ? 'wait' : 'pointer',
                  fontWeight: 700,
                  fontSize: '11.5px',
                  opacity: isPrinting ? 0.75 : 1,
                }}
              >
                <Printer size={13} />
                <span>بحوار الطابعة</span>
              </button>
            )}
            <button
              type="button"
              disabled={isPrinting}
              onClick={handleConfirmPrint}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: isPrinting ? '#0369a1' : '#0284c7',
                color: '#ffffff',
                border: 'none',
                borderRadius: '6px',
                padding: '6px 14px',
                cursor: isPrinting ? 'wait' : 'pointer',
                fontWeight: 700,
                fontSize: '12.5px',
                opacity: isPrinting ? 0.85 : 1,
              }}
            >
              {isPrinting ? (
                <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} />
              ) : isBarcodePreview ? (
                <Barcode size={14} />
              ) : isReceiptPreview ? (
                <Receipt size={14} />
              ) : (
                <Printer size={14} />
              )}
              <span>{printBtnText}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{
                background: 'rgba(255,255,255,0.15)',
                color: '#ffffff',
                border: 'none',
                borderRadius: '6px',
                padding: '6px 12px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '12.5px',
              }}
            >
              إغلاق ✕
            </button>
          </div>
        </div>

        <iframe
          ref={iframeRef}
          src={iframeSrc}
          onLoad={handleIframeLoad}
          style={{ flex: 1, width: '100%', border: 'none', backgroundColor: '#f1f5f9' }}
          title="Report Preview"
        />
      </div>
    </div>
  );
}
