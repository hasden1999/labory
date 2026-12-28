'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Printer,
  RefreshCw,
  Save,
  ReceiptText,
  Sliders,
  DoorOpen,
  ExternalLink,
  Loader2,
  Monitor,
  Globe,
  Info,
  CheckCircle2,
  AlertTriangle,
  Type,
  FileText,
  Sparkles,
  RotateCcw,
  Minus,
  Plus,
  AlignLeft,
  AlignCenter,
} from 'lucide-react';
import {
  DEFAULT_POS_RECEIPT_CONFIG,
  POS_RECEIPT_QUICK_PRESETS,
  getDefaultPrintableWidthMm,
  getDefaultSidePaddingMm,
  readPosReceiptConfig,
  type PosReceiptAlignment,
  type PosReceiptBarcodeSize,
  type PosReceiptCashDrawerPin,
  type PosReceiptDensity,
  type PosReceiptPaperWidth,
  type PosReceiptPriceMode,
  type PosReceiptQrSize,
  type PosReceiptQuickPreset,
} from '../../../lib/posReceiptConfig';
import {
  getDesktopPrinters,
  getWorkstationId,
  resolveConfiguredPosReceiptPrinter,
  type ElectronPrinterInfo,
} from '../../../lib/printHelper';
import { useLab } from '../../../components/LabContext';
import { useToast } from '../../../components/Toast';
import {
  buildPosReceiptTestUrl,
  isElectronPosPrinterAvailable,
  openConfiguredCashDrawer,
  printPosReceiptTestPage,
  type PosReceiptQueryOverrides,
} from '../api/posReceiptApi';

export interface PosReceiptSettingsPanelProps {
  labProfile?: any;
  updateLabProfile?: (patch: Record<string, any>) => Promise<any> | void;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

type SettingsTabId = 'printer_size' | 'typography_codes' | 'content_text' | 'print_drawer';

function parseAsciiNum(raw: string, fallback: number, min: number, max: number): number {
  const ascii = String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .trim();
  if (!ascii) return fallback;
  const n = Number(ascii);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

interface StepperNumberControlProps {
  label: string;
  hint?: string;
  unit?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (nextVal: number) => void;
}

function StepperNumberControl({
  label,
  hint,
  unit = 'mm',
  value,
  min,
  max,
  step,
  onChange,
}: StepperNumberControlProps) {
  const [draft, setDraft] = useState<string>(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = (raw: string) => {
    const parsed = round1(parseAsciiNum(raw, value, min, max));
    onChange(parsed);
    setDraft(String(parsed));
  };

  const bump = (delta: number) => {
    const next = round1(Math.min(max, Math.max(min, value + delta)));
    onChange(next);
    setDraft(String(next));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '4px' }}>
        <label style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)' }}>
          {label}
        </label>
        {unit && (
          <span dir="ltr" style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-dim)', fontFamily: 'monospace' }}>
            {unit}
          </span>
        )}
      </div>
      <div
        dir="ltr"
        style={{
          display: 'grid',
          gridTemplateColumns: '30px minmax(0, 1fr) 30px',
          height: '36px',
          borderRadius: '8px',
          border: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-input)',
          overflow: 'hidden',
        }}
      >
        <button
          type="button"
          onClick={() => bump(-step)}
          disabled={value <= min}
          aria-label={`إنقاص ${label}`}
          style={{
            border: 'none',
            borderRight: '1px solid var(--border-color)',
            background: 'transparent',
            color: value <= min ? 'var(--text-dim)' : 'var(--text-main)',
            cursor: value <= min ? 'not-allowed' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Minus size={13} />
        </button>
        <input
          type="text"
          inputMode="decimal"
          dir="ltr"
          lang="en-US"
          value={draft}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            const parsed = parseAsciiNum(raw, NaN, min, max);
            if (Number.isFinite(parsed)) {
              onChange(round1(parsed));
            }
          }}
          onBlur={() => commit(draft)}
          style={{
            width: '100%',
            border: 'none',
            background: 'transparent',
            color: 'var(--text-main)',
            textAlign: 'center',
            fontSize: '13px',
            fontWeight: 800,
            fontFamily: 'monospace',
            outline: 'none',
          }}
        />
        <button
          type="button"
          onClick={() => bump(step)}
          disabled={value >= max}
          aria-label={`زيادة ${label}`}
          style={{
            border: 'none',
            borderLeft: '1px solid var(--border-color)',
            background: 'transparent',
            color: value >= max ? 'var(--text-dim)' : 'var(--text-main)',
            cursor: value >= max ? 'not-allowed' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Plus size={13} />
        </button>
      </div>
      {hint && (
        <div style={{ fontSize: '10px', color: 'var(--text-dim)', lineHeight: 1.35 }}>{hint}</div>
      )}
    </div>
  );
}

export default function PosReceiptSettingsPanel({
  labProfile: propLabProfile,
  updateLabProfile: propUpdateLabProfile,
  onNotify,
}: PosReceiptSettingsPanelProps) {
  const labCtx = useLab();
  const toast = useToast();

  const labProfile = propLabProfile ?? labCtx.labProfile;
  const updateLabProfile = propUpdateLabProfile ?? labCtx.updateLabProfile;

  const notify = useCallback(
    (type: 'success' | 'error' | 'info' | 'warning', message: string) => {
      if (onNotify) {
        onNotify(type, message);
        return;
      }
      if (type === 'success') toast.success(message);
      else if (type === 'error') toast.error(message);
      else if (type === 'warning') toast.warning(message);
      else toast.info(message);
    },
    [onNotify, toast]
  );

  const initialCfg = useMemo(
    () => readPosReceiptConfig(labProfile),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [activeTab, setActiveTab] = useState<SettingsTabId>('printer_size');
  const [isElectronDesktop, setIsElectronDesktop] = useState<boolean>(false);
  const [printers, setPrinters] = useState<ElectronPrinterInfo[]>([]);
  const [loadingPrinters, setLoadingPrinters] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [testingPrint, setTestingPrint] = useState<boolean>(false);
  const [testingDrawer, setTestingDrawer] = useState<boolean>(false);
  const [previewLoading, setPreviewLoading] = useState<boolean>(true);
  const [previewHtml, setPreviewHtml] = useState<string>('');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewReloadNonce, setPreviewReloadNonce] = useState<number>(0);

  const [selectedPrinter, setSelectedPrinter] = useState<string>(() =>
    resolveConfiguredPosReceiptPrinter(labProfile)
  );
  const [paperWidth, setPaperWidth] = useState<PosReceiptPaperWidth>(initialCfg.posReceiptPaperWidth);
  const [printableWidthMm, setPrintableWidthMm] = useState<number>(initialCfg.posReceiptPrintableWidthMm);
  const [offsetXMm, setOffsetXMm] = useState<number>(initialCfg.posReceiptOffsetXMm);
  const [topMarginMm, setTopMarginMm] = useState<number>(initialCfg.posReceiptTopMarginMm);
  const [sidePaddingMm, setSidePaddingMm] = useState<number>(initialCfg.posReceiptSidePaddingMm);
  const [alignment, setAlignment] = useState<PosReceiptAlignment>(initialCfg.posReceiptAlignment);
  const [fontScale, setFontScale] = useState<number>(initialCfg.posReceiptFontScale);
  const [density, setDensity] = useState<PosReceiptDensity>(initialCfg.posReceiptDensity);
  const [boldMode, setBoldMode] = useState<boolean>(initialCfg.posReceiptBoldMode);
  const [barcodeSize, setBarcodeSize] = useState<PosReceiptBarcodeSize>(initialCfg.posReceiptBarcodeSize);
  const [qrSize, setQrSize] = useState<PosReceiptQrSize>(initialCfg.posReceiptQrSize);
  const [copies, setCopies] = useState<number>(initialCfg.posReceiptCopies);
  const [feedExtraMm, setFeedExtraMm] = useState<number>(initialCfg.posReceiptFeedExtraMm);
  const [silentPrint, setSilentPrint] = useState<boolean>(initialCfg.posReceiptSilentPrint);
  const [priceMode, setPriceMode] = useState<PosReceiptPriceMode>(initialCfg.posReceiptPriceMode);
  const [autoPrintOnSave, setAutoPrintOnSave] = useState<boolean>(initialCfg.posReceiptAutoPrintOnSave);
  const [receiptTitle, setReceiptTitle] = useState<string>(initialCfg.posReceiptTitle);
  const [showLabContact, setShowLabContact] = useState<boolean>(initialCfg.posReceiptShowLabContact);
  const [showPatientPhone, setShowPatientPhone] = useState<boolean>(initialCfg.posReceiptShowPatientPhone);
  const [showTestIndex, setShowTestIndex] = useState<boolean>(initialCfg.posReceiptShowTestIndex);
  const [showSignatureLine, setShowSignatureLine] = useState<boolean>(initialCfg.posReceiptShowSignatureLine);
  const [showBarcode, setShowBarcode] = useState<boolean>(initialCfg.posReceiptShowBarcode);
  const [showQr, setShowQr] = useState<boolean>(initialCfg.posReceiptShowQr);
  const [showDoctor, setShowDoctor] = useState<boolean>(initialCfg.posReceiptShowDoctor);
  const [showAgeGender, setShowAgeGender] = useState<boolean>(initialCfg.posReceiptShowAgeGender);
  const [showCashier, setShowCashier] = useState<boolean>(initialCfg.posReceiptShowCashier);
  const [showPaymentDetails, setShowPaymentDetails] = useState<boolean>(
    initialCfg.posReceiptShowPaymentDetails
  );
  const [headerNote, setHeaderNote] = useState<string>(initialCfg.posReceiptHeaderNote);
  const [footerText, setFooterText] = useState<string>(initialCfg.posReceiptFooterText);
  const [cashDrawerEnabled, setCashDrawerEnabled] = useState<boolean>(
    initialCfg.posReceiptCashDrawerEnabled
  );
  const [cashDrawerAutoOnPrint, setCashDrawerAutoOnPrint] = useState<boolean>(
    initialCfg.posReceiptCashDrawerAutoOnPrint
  );
  const [cashDrawerPin, setCashDrawerPin] = useState<PosReceiptCashDrawerPin>(
    initialCfg.posReceiptCashDrawerPin
  );

  const loadPrinters = useCallback(async () => {
    setLoadingPrinters(true);
    try {
      const list = await getDesktopPrinters();
      setPrinters(list);
    } finally {
      setLoadingPrinters(false);
    }
  }, []);

  useEffect(() => {
    setIsElectronDesktop(isElectronPosPrinterAvailable());
    void loadPrinters();
  }, [loadPrinters]);

  const applyConfigToState = useCallback((cfg: ReturnType<typeof readPosReceiptConfig>, keepPrinter = true) => {
    if (!keepPrinter) {
      setSelectedPrinter(cfg.posReceiptPrinterName);
    }
    setPaperWidth(cfg.posReceiptPaperWidth);
    setPrintableWidthMm(cfg.posReceiptPrintableWidthMm);
    setOffsetXMm(cfg.posReceiptOffsetXMm);
    setTopMarginMm(cfg.posReceiptTopMarginMm);
    setSidePaddingMm(cfg.posReceiptSidePaddingMm);
    setAlignment(cfg.posReceiptAlignment);
    setFontScale(cfg.posReceiptFontScale);
    setDensity(cfg.posReceiptDensity);
    setBoldMode(cfg.posReceiptBoldMode);
    setBarcodeSize(cfg.posReceiptBarcodeSize);
    setQrSize(cfg.posReceiptQrSize);
    setCopies(cfg.posReceiptCopies);
    setFeedExtraMm(cfg.posReceiptFeedExtraMm);
    setSilentPrint(cfg.posReceiptSilentPrint);
    setPriceMode(cfg.posReceiptPriceMode);
    setAutoPrintOnSave(cfg.posReceiptAutoPrintOnSave);
    setReceiptTitle(cfg.posReceiptTitle);
    setShowLabContact(cfg.posReceiptShowLabContact);
    setShowPatientPhone(cfg.posReceiptShowPatientPhone);
    setShowTestIndex(cfg.posReceiptShowTestIndex);
    setShowSignatureLine(cfg.posReceiptShowSignatureLine);
    setShowBarcode(cfg.posReceiptShowBarcode);
    setShowQr(cfg.posReceiptShowQr);
    setShowDoctor(cfg.posReceiptShowDoctor);
    setShowAgeGender(cfg.posReceiptShowAgeGender);
    setShowCashier(cfg.posReceiptShowCashier);
    setShowPaymentDetails(cfg.posReceiptShowPaymentDetails);
    setHeaderNote(cfg.posReceiptHeaderNote);
    setFooterText(cfg.posReceiptFooterText);
    setCashDrawerEnabled(cfg.posReceiptCashDrawerEnabled);
    setCashDrawerAutoOnPrint(cfg.posReceiptCashDrawerAutoOnPrint);
    setCashDrawerPin(cfg.posReceiptCashDrawerPin);
  }, []);

  const lastSyncedRevRef = useRef<number | null>(
    typeof labProfile?.settingsRevision === 'number' ? labProfile.settingsRevision : null
  );

  useEffect(() => {
    const incomingRev =
      typeof labProfile?.settingsRevision === 'number' ? labProfile.settingsRevision : null;
    if (incomingRev === null || incomingRev === lastSyncedRevRef.current) return;
    lastSyncedRevRef.current = incomingRev;

    const nextCfg = readPosReceiptConfig(labProfile);
    setSelectedPrinter(resolveConfiguredPosReceiptPrinter(labProfile));
    applyConfigToState(nextCfg, true);
  }, [labProfile, applyConfigToState]);

  const handleTogglePaperWidth = (nextWidth: PosReceiptPaperWidth) => {
    setPaperWidth(nextWidth);
    setPrintableWidthMm(getDefaultPrintableWidthMm(nextWidth));
    setSidePaddingMm(getDefaultSidePaddingMm(nextWidth));
  };

  const handleApplyQuickPreset = (preset: PosReceiptQuickPreset) => {
    const p = preset.patch;
    if (p.posReceiptPaperWidth) setPaperWidth(p.posReceiptPaperWidth);
    if (typeof p.posReceiptPrintableWidthMm === 'number') setPrintableWidthMm(p.posReceiptPrintableWidthMm);
    if (typeof p.posReceiptOffsetXMm === 'number') setOffsetXMm(p.posReceiptOffsetXMm);
    if (typeof p.posReceiptTopMarginMm === 'number') setTopMarginMm(p.posReceiptTopMarginMm);
    if (typeof p.posReceiptSidePaddingMm === 'number') setSidePaddingMm(p.posReceiptSidePaddingMm);
    if (p.posReceiptAlignment) setAlignment(p.posReceiptAlignment);
    if (typeof p.posReceiptFontScale === 'number') setFontScale(p.posReceiptFontScale);
    if (p.posReceiptDensity) setDensity(p.posReceiptDensity);
    if (typeof p.posReceiptBoldMode === 'boolean') setBoldMode(p.posReceiptBoldMode);
    if (p.posReceiptBarcodeSize) setBarcodeSize(p.posReceiptBarcodeSize);
    if (p.posReceiptQrSize) setQrSize(p.posReceiptQrSize);
    if (typeof p.posReceiptFeedExtraMm === 'number') setFeedExtraMm(p.posReceiptFeedExtraMm);
    notify('info', `تم تطبيق قالب «${preset.labelAr}» على المعاينة — اضغط «حفظ الإعدادات» لاعتماده.`);
  };

  const handleResetDefaults = () => {
    applyConfigToState(DEFAULT_POS_RECEIPT_CONFIG, true);
    notify('info', 'تمت استعادة الإعدادات الافتراضية على المعاينة — اضغط «حفظ الإعدادات» لاعتمادها.');
  };

  const minPrintableWidth = paperWidth === '58mm' ? 40 : 58;
  const maxPrintableWidth = paperWidth === '58mm' ? 56 : 80;
  const quickWidthChips = paperWidth === '58mm' ? [44, 48, 52, 56] : [68, 70, 72, 76, 80];

  const currentOverrides: PosReceiptQueryOverrides = useMemo(
    () => ({
      width: paperWidth,
      printableWidthMm,
      offsetXMm,
      topMarginMm,
      sidePaddingMm,
      alignment,
      fontScale,
      density,
      boldMode,
      barcodeSize,
      qrSize,
      priceMode,
      feedExtraMm,
      receiptTitle,
      showLabContact,
      showPatientPhone,
      showTestIndex,
      showSignatureLine,
      showBarcode,
      showQr,
      showDoctor,
      showAgeGender,
      showCashier,
      showPaymentDetails,
      headerNote,
      footerText,
    }),
    [
      paperWidth,
      printableWidthMm,
      offsetXMm,
      topMarginMm,
      sidePaddingMm,
      alignment,
      fontScale,
      density,
      boldMode,
      barcodeSize,
      qrSize,
      priceMode,
      feedExtraMm,
      receiptTitle,
      showLabContact,
      showPatientPhone,
      showTestIndex,
      showSignatureLine,
      showBarcode,
      showQr,
      showDoctor,
      showAgeGender,
      showCashier,
      showPaymentDetails,
      headerNote,
      footerText,
    ]
  );

  const rawLivePreviewUrl = useMemo(
    () =>
      buildPosReceiptTestUrl({
        labProfile,
        preview: true,
        embed: false,
        overrides: currentOverrides,
      }),
    [labProfile, currentOverrides]
  );

  const [debouncedPreviewUrl, setDebouncedPreviewUrl] = useState<string>(rawLivePreviewUrl);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedPreviewUrl(rawLivePreviewUrl);
      setPreviewLoading(true);
    }, 200);
    return () => clearTimeout(timer);
  }, [rawLivePreviewUrl]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const loadPreviewHtml = async () => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const headers: Record<string, string> = {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        };
        if (typeof window !== 'undefined') {
          try {
            const deviceToken = window.localStorage.getItem('labryo_device_token');
            if (deviceToken && deviceToken.trim()) {
              headers['x-device-token'] = deviceToken.trim();
            }
          } catch {}
        }

        const res = await fetch(debouncedPreviewUrl, {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers,
          signal: controller.signal,
        });

        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const bodyText = await res.text();
        if (cancelled) return;

        if (!res.ok) {
          let serverMsg = '';
          if (contentType.includes('application/json')) {
            try {
              const parsed = JSON.parse(bodyText);
              serverMsg = String(parsed?.message || parsed?.error || '').trim();
            } catch {}
          }
          setPreviewHtml('');
          setPreviewError(
            serverMsg ||
              (res.status === 401 || res.status === 403
                ? 'ليس لهذا الجهاز صلاحية عرض معاينة الفاتورة التجريبية — تحقق من اقتران الجهاز وصلاحيته في إعدادات الشبكة.'
                : `تعذر تحميل معاينة الفاتورة الحرارية (رمز الخطأ HTTP ${res.status}).`)
          );
          setPreviewLoading(false);
          return;
        }

        if (!bodyText.includes('labryo-thermal-receipt-root')) {
          setPreviewHtml('');
          setPreviewError('تعذر عرض المعاينة: استجابة غير متوقعة من الخادم.');
          setPreviewLoading(false);
          return;
        }

        setPreviewHtml(bodyText);
        setPreviewError(null);
        setPreviewLoading(false);
      } catch (err: any) {
        if (cancelled || err?.name === 'AbortError') return;
        setPreviewHtml('');
        setPreviewError(err?.message || 'تعذر الاتصال بالخادم لتحميل معاينة الفاتورة.');
        setPreviewLoading(false);
      }
    };

    void loadPreviewHtml();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [debouncedPreviewUrl, previewReloadNonce]);

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      const wsId = getWorkstationId();
      const existingPrefs =
        labProfile?.printerPrefs && typeof labProfile.printerPrefs === 'object'
          ? { ...labProfile.printerPrefs }
          : {};
      existingPrefs[wsId] = {
        ...(existingPrefs[wsId] || {}),
        posReceiptPrinterName: selectedPrinter,
      };

      const clampedPrintable = round1(Math.min(maxPrintableWidth, Math.max(minPrintableWidth, printableWidthMm)));
      const clampedOffsetX = round1(Math.min(15, Math.max(-10, offsetXMm)));
      const clampedTopMargin = round1(Math.min(20, Math.max(0, topMarginMm)));
      const clampedSidePad = round1(Math.min(8, Math.max(0, sidePaddingMm)));
      const clampedFontScale = Math.max(70, Math.min(140, Math.round(fontScale)));
      const clampedCopies = Math.max(1, Math.min(3, Math.trunc(copies)));
      const clampedFeedExtra = Math.max(0, Math.min(30, Math.round(feedExtraMm)));

      await updateLabProfile({
        posReceiptPrinterName: selectedPrinter,
        printerPrefs: existingPrefs,
        posReceiptPaperWidth: paperWidth,
        posReceiptPrintableWidthMm: clampedPrintable,
        posReceiptOffsetXMm: clampedOffsetX,
        posReceiptTopMarginMm: clampedTopMargin,
        posReceiptSidePaddingMm: clampedSidePad,
        posReceiptAlignment: alignment,
        posReceiptFontScale: clampedFontScale,
        posReceiptDensity: density,
        posReceiptBoldMode: boldMode,
        posReceiptBarcodeSize: barcodeSize,
        posReceiptQrSize: qrSize,
        posReceiptCopies: clampedCopies,
        posReceiptFeedExtraMm: clampedFeedExtra,
        posReceiptSilentPrint: silentPrint,
        posReceiptPriceMode: priceMode,
        posReceiptAutoPrintOnSave: autoPrintOnSave,
        posReceiptTitle: receiptTitle.trim().slice(0, 80),
        posReceiptShowLabContact: showLabContact,
        posReceiptShowPatientPhone: showPatientPhone,
        posReceiptShowTestIndex: showTestIndex,
        posReceiptShowSignatureLine: showSignatureLine,
        posReceiptShowBarcode: showBarcode,
        posReceiptShowQr: showQr,
        posReceiptShowDoctor: showDoctor,
        posReceiptShowAgeGender: showAgeGender,
        posReceiptShowCashier: showCashier,
        posReceiptShowPaymentDetails: showPaymentDetails,
        posReceiptHeaderNote: headerNote.trim().slice(0, 160),
        posReceiptFooterText: footerText.trim().slice(0, 260),
        posReceiptCashDrawerEnabled: cashDrawerEnabled,
        posReceiptCashDrawerAutoOnPrint: cashDrawerAutoOnPrint,
        posReceiptCashDrawerPin: cashDrawerPin,
      });

      notify('success', 'تم حفظ إعدادات طابعة الفواتير الحرارية بنجاح');
    } catch (err: any) {
      notify('error', err?.message || 'فشل حفظ إعدادات طابعة الفواتير الحرارية');
    } finally {
      setSaving(false);
    }
  };

  const handleTestPrint = async (silentMode?: boolean) => {
    setTestingPrint(true);
    try {
      const effectiveSilent = silentMode !== undefined ? silentMode : silentPrint;
      const res = await printPosReceiptTestPage({
        labProfile,
        deviceName: selectedPrinter,
        overrides: currentOverrides,
        silent: effectiveSilent,
      });
      if (res.success) {
        notify(
          'success',
          selectedPrinter
            ? `تم إرسال الفاتورة التجريبية إلى الطابعة (${selectedPrinter})`
            : 'تم إرسال الفاتورة التجريبية للطباعة بنجاح'
        );
      } else {
        notify('error', res.error || 'تعذر طباعة الفاتورة التجريبية');
      }
    } finally {
      setTestingPrint(false);
    }
  };

  const handleTestCashDrawer = async () => {
    setTestingDrawer(true);
    try {
      const res = await openConfiguredCashDrawer({
        labProfile,
        deviceName: selectedPrinter,
        pin: cashDrawerPin,
      });
      if (res.success) {
        notify(
          'success',
          selectedPrinter
            ? `تم إرسال نبضة فتح درج النقود عبر (${selectedPrinter})`
            : 'تم إرسال نبضة فتح درج النقود بنجاح'
        );
      } else if (res.mode === 'unsupported') {
        notify(
          'warning',
          'فتح درج النقود يتطلب تشغيل البرنامج عبر تطبيق سطح المكتب (Electron Desktop) المرتبط بطابعة الكاشير'
        );
      } else {
        notify('error', res.error || 'تعذر فتح درج النقود — تحقق من ربط الطابعة وكابل RJ11');
      }
    } catch (err: any) {
      notify('error', err?.message || 'حدث خطأ أثناء محاولة فتح درج النقود');
    } finally {
      setTestingDrawer(false);
    }
  };

  const handleOpenPreviewTab = () => {
    const url = buildPosReceiptTestUrl({
      labProfile,
      overrides: currentOverrides,
    });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const cardStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-card)',
    border: '1px solid var(--border-color)',
    borderRadius: '12px',
    padding: '15px',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  };

  const labelStyle: React.CSSProperties = {
    fontSize: '12px',
    fontWeight: 800,
    color: 'var(--text-muted)',
    display: 'block',
    marginBottom: '5px',
  };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    height: '38px',
    padding: '0 10px',
    borderRadius: '8px',
    border: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-input)',
    color: 'var(--text-main)',
    fontSize: '13px',
    fontWeight: 700,
    boxSizing: 'border-box',
  };

  const densityLabelAr =
    density === 'COMPACT' ? 'مضغوط' : density === 'RELAXED' ? 'مريح' : 'قياسي';

  const tabs: Array<{ id: SettingsTabId; label: string; icon: React.ReactNode }> = [
    { id: 'printer_size', label: 'الطابعة والمقاس', icon: <Sliders size={14} /> },
    { id: 'typography_codes', label: 'الخط والباركود', icon: <Type size={14} /> },
    { id: 'content_text', label: 'المحتوى والنصوص', icon: <FileText size={14} /> },
    { id: 'print_drawer', label: 'الطباعة والدرج', icon: <DoorOpen size={14} /> },
  ];

  return (
    <div
      dir="rtl"
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.38fr) minmax(320px, 0.92fr)',
        gap: '14px',
        paddingBottom: '20px',
        alignItems: 'start',
      }}
    >
      {/* Right Column: Presets + Sub-tabs + Active Settings */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
        {/* Quick Presets Strip */}
        <div
          style={{
            ...cardStyle,
            padding: '12px 14px',
            gap: '9px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              <Sparkles size={15} color="#0f766e" />
              <span>قوالب ضبط سريعة للقياس والخط</span>
            </div>
            <button
              type="button"
              onClick={handleResetDefaults}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '4px 10px',
                borderRadius: '7px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-muted)',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <RotateCcw size={12} />
              <span>استعادة الافتراضي</span>
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: '7px',
            }}
          >
            {POS_RECEIPT_QUICK_PRESETS.map((preset) => {
              const isMatch =
                paperWidth === preset.patch.posReceiptPaperWidth &&
                printableWidthMm === preset.patch.posReceiptPrintableWidthMm &&
                fontScale === preset.patch.posReceiptFontScale &&
                density === preset.patch.posReceiptDensity &&
                boldMode === preset.patch.posReceiptBoldMode;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyQuickPreset(preset)}
                  style={{
                    textAlign: 'right',
                    padding: '8px 9px',
                    borderRadius: '9px',
                    border: `1.5px solid ${isMatch ? '#0f766e' : 'var(--border-color)'}`,
                    backgroundColor: isMatch ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px',
                  }}
                >
                  <span style={{ fontSize: '11.5px', fontWeight: 900, color: isMatch ? '#0f766e' : 'var(--text-main)' }}>
                    {preset.labelAr}
                  </span>
                  <span style={{ fontSize: '10px', color: 'var(--text-muted)', lineHeight: 1.35 }}>
                    {preset.subtitleAr}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            gap: '6px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '11px',
            padding: '5px',
          }}
        >
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                style={{
                  height: '36px',
                  borderRadius: '8px',
                  border: active ? '1px solid rgba(15, 118, 110, 0.4)' : '1px solid transparent',
                  backgroundColor: active ? 'rgba(15, 118, 110, 0.13)' : 'transparent',
                  color: active ? '#0f766e' : 'var(--text-muted)',
                  fontSize: '12px',
                  fontWeight: active ? 900 : 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  whiteSpace: 'nowrap',
                }}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: Printer, Roll Size, Width, Offsets & Margins */}
        {activeTab === 'printer_size' && (
          <>
            <div style={cardStyle}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Printer size={18} color="#0f766e" />
                  <div>
                    <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                      طابعة الفواتير الحرارية لهذا الجهاز (POS)
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      مستقلة تماماً عن طابعة التقارير (A4/A5) وطابعة الباركود وتُحفظ لكل حاسبة على حدة
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '4px 9px',
                      borderRadius: '999px',
                      fontSize: '11px',
                      fontWeight: 800,
                      backgroundColor: isElectronDesktop
                        ? 'rgba(15, 118, 110, 0.12)'
                        : 'rgba(217, 119, 6, 0.14)',
                      color: isElectronDesktop ? '#0f766e' : '#b45309',
                      border: `1px solid ${
                        isElectronDesktop ? 'rgba(15, 118, 110, 0.3)' : 'rgba(217, 119, 6, 0.35)'
                      }`,
                    }}
                  >
                    {isElectronDesktop ? <Monitor size={12} /> : <Globe size={12} />}
                    <span>
                      {isElectronDesktop
                        ? 'تطبيق سطح المكتب — طباعة مباشرة'
                        : 'متصفح LAN — عبر نافذة المتصفح'}
                    </span>
                  </span>

                  <button
                    type="button"
                    onClick={loadPrinters}
                    disabled={loadingPrinters}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '5px 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: loadingPrinters ? 'wait' : 'pointer',
                    }}
                  >
                    <RefreshCw size={13} className={loadingPrinters ? 'animate-spin' : ''} />
                    <span>تحديث</span>
                  </button>
                </div>
              </div>

              <div>
                <label style={labelStyle}>اختر طابعة الكاشير / الفواتير المثبّتة على هذا الجهاز</label>
                <select
                  value={selectedPrinter}
                  onChange={(e) => setSelectedPrinter(e.target.value)}
                  style={inputStyle}
                >
                  <option value="">الطابعة الافتراضية لنظام ويندوز</option>
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.displayName || p.name} {p.isDefault ? '(الافتراضية)' : ''}
                    </option>
                  ))}
                  {selectedPrinter && !printers.some((p) => p.name === selectedPrinter) && (
                    <option value={selectedPrinter}>{selectedPrinter} (محفوظة)</option>
                  )}
                </select>
              </div>
            </div>

            <div style={cardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Sliders size={18} color="#0284c7" />
                <div>
                  <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                    مقاس الرول والقياسات الدقيقة بالملليمتر
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    تحكم مرن في عرض الطباعة، الإزاحة الأفقية، والهوامش لتفادي أي قص على مختلف موديلات الطابعات
                  </div>
                </div>
              </div>

              {/* Roll Width Toggle */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => handleTogglePaperWidth('80mm')}
                  style={{
                    textAlign: 'right',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: `1.5px solid ${paperWidth === '80mm' ? '#0f766e' : 'var(--border-color)'}`,
                    backgroundColor:
                      paperWidth === '80mm' ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: 900, color: 'var(--text-main)' }}>
                      <span dir="ltr" style={{ fontFamily: 'monospace' }}>80mm</span> (كاشير قياسي)
                    </span>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 800,
                        padding: '2px 7px',
                        borderRadius: '999px',
                        backgroundColor: paperWidth === '80mm' ? '#0f766e' : 'var(--border-color)',
                        color: paperWidth === '80mm' ? '#ffffff' : 'var(--text-muted)',
                      }}
                    >
                      الأكثر شيوعاً
                    </span>
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    Xprinter · Epson · Rongta · Bixolon (عرض طباعة 58–80mm)
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleTogglePaperWidth('58mm')}
                  style={{
                    textAlign: 'right',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: `1.5px solid ${paperWidth === '58mm' ? '#0f766e' : 'var(--border-color)'}`,
                    backgroundColor:
                      paperWidth === '58mm' ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: 900, color: 'var(--text-main)' }}>
                      <span dir="ltr" style={{ fontFamily: 'monospace' }}>58mm</span> (ميني / صغير)
                    </span>
                    {paperWidth === '58mm' && (
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: '999px',
                          backgroundColor: '#0f766e',
                          color: '#ffffff',
                        }}
                      >
                        محدد
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    طابعات الكاشير المصغّرة والمحمولة (عرض طباعة 40–56mm)
                  </div>
                </button>
              </div>

              {/* Quick Printable Width Chips */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)' }}>
                  عرض طباعة سريع:
                </span>
                {quickWidthChips.map((w) => {
                  const active = Math.abs(printableWidthMm - w) < 0.05;
                  return (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setPrintableWidthMm(w)}
                      dir="ltr"
                      style={{
                        padding: '3px 10px',
                        borderRadius: '999px',
                        border: `1px solid ${active ? '#0284c7' : 'var(--border-color)'}`,
                        backgroundColor: active ? 'rgba(2, 132, 199, 0.14)' : 'var(--bg-input)',
                        color: active ? '#0284c7' : 'var(--text-main)',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        fontFamily: 'monospace',
                        cursor: 'pointer',
                      }}
                    >
                      {w}mm
                    </button>
                  );
                })}
              </div>

              {/* Precision Stepper Controls */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: '10px',
                }}
              >
                <StepperNumberControl
                  label="عرض الطباعة"
                  value={printableWidthMm}
                  min={minPrintableWidth}
                  max={maxPrintableWidth}
                  step={1}
                  hint={`النطاق الآمن: ${minPrintableWidth} إلى ${maxPrintableWidth}mm`}
                  onChange={setPrintableWidthMm}
                />
                <StepperNumberControl
                  label="الإزاحة الأفقية (X)"
                  value={offsetXMm}
                  min={-10}
                  max={15}
                  step={0.5}
                  hint="موجب (+) لليمين · سالب (−) لليسار"
                  onChange={setOffsetXMm}
                />
                <StepperNumberControl
                  label="الهامش العلوي"
                  value={topMarginMm}
                  min={0}
                  max={20}
                  step={0.5}
                  hint="المسافة الفارغة أعلى الفاتورة"
                  onChange={setTopMarginMm}
                />
                <StepperNumberControl
                  label="الهامش الجانبي"
                  value={sidePaddingMm}
                  min={0}
                  max={8}
                  step={0.5}
                  hint="حشوة داخلية يمين ويسار النص"
                  onChange={setSidePaddingMm}
                />
                <StepperNumberControl
                  label="هامش القص السفلي"
                  value={feedExtraMm}
                  min={0}
                  max={30}
                  step={1}
                  hint="تغذية إضافية قبل شفرة القص"
                  onChange={setFeedExtraMm}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)' }}>
                    محاذاة الكتلة على الورقة
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px', height: '36px' }}>
                    <button
                      type="button"
                      onClick={() => setAlignment('LEFT')}
                      title="بدء الفاتورة من الحافة اليسرى (x=0) — يمنع الورقة البيضاء على كافة التعريفات"
                      style={{
                        borderRadius: '8px',
                        border: `1.5px solid ${alignment === 'LEFT' ? '#0f766e' : 'var(--border-color)'}`,
                        backgroundColor: alignment === 'LEFT' ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-input)',
                        color: alignment === 'LEFT' ? '#0f766e' : 'var(--text-main)',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '4px',
                      }}
                    >
                      <AlignLeft size={13} />
                      <span>بداية (آمن)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAlignment('CENTER')}
                      title="توسيط الفاتورة داخل عرض الرول"
                      style={{
                        borderRadius: '8px',
                        border: `1.5px solid ${alignment === 'CENTER' ? '#0f766e' : 'var(--border-color)'}`,
                        backgroundColor: alignment === 'CENTER' ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-input)',
                        color: alignment === 'CENTER' ? '#0f766e' : 'var(--text-main)',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '4px',
                      }}
                    >
                      <AlignCenter size={13} />
                      <span>توسيط</span>
                    </button>
                  </div>
                  <div style={{ fontSize: '10px', color: 'var(--text-dim)', lineHeight: 1.35 }}>
                    «بداية» هو الخيار الأضمن ضد قص الحواف
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* TAB 2: Typography, Density, Ink Darkness, Barcode & QR Sizes */}
        {activeTab === 'typography_codes' && (
          <div style={cardStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Type size={18} color="#0f766e" />
              <div>
                <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  حجم الخط، التباعد، التغميق، وأحجام الرموز
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  اضبط وضوح الكتابة وطول الفاتورة بمرونة كاملة لتوفير الورق أو تكبير الخط
                </div>
              </div>
            </div>

            {/* Smooth Font Scale Slider */}
            <div
              style={{
                padding: '12px',
                borderRadius: '10px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                  حجم خط الفاتورة (70% – 140%)
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <button
                    type="button"
                    onClick={() => setFontScale((v) => Math.max(70, v - 5))}
                    style={{
                      padding: '2px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-card)',
                      color: 'var(--text-main)',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    −5%
                  </button>
                  <button
                    type="button"
                    onClick={() => setFontScale(100)}
                    dir="ltr"
                    style={{
                      minWidth: '58px',
                      padding: '3px 9px',
                      borderRadius: '6px',
                      border: '1px solid rgba(15, 118, 110, 0.4)',
                      backgroundColor: 'rgba(15, 118, 110, 0.12)',
                      color: '#0f766e',
                      fontSize: '12.5px',
                      fontWeight: 900,
                      fontFamily: 'monospace',
                      cursor: 'pointer',
                    }}
                    title="اضغط للعودة إلى 100%"
                  >
                    {fontScale}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setFontScale((v) => Math.min(140, v + 5))}
                    style={{
                      padding: '2px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-card)',
                      color: 'var(--text-main)',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    +5%
                  </button>
                </div>
              </div>
              <input
                type="range"
                min={70}
                max={140}
                step={5}
                value={fontScale}
                onChange={(e) => setFontScale(Number(e.target.value) || 100)}
                style={{ width: '100%', accentColor: '#0f766e', cursor: 'pointer' }}
              />
              <div
                dir="ltr"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '10px',
                  color: 'var(--text-dim)',
                  fontFamily: 'monospace',
                }}
              >
                <span>70% (صغير)</span>
                <span>100% (افتراضي)</span>
                <span>140% (كبير جداً)</span>
              </div>
            </div>

            {/* Density Selector */}
            <div>
              <label style={labelStyle}>كثافة وتباعد الأسطر (توفير الورق مقابل الراحة البصرية)</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                {[
                  { id: 'COMPACT' as PosReceiptDensity, title: 'مضغوط (توفير ورق)', sub: 'مثالي للفواتير ذات الفحوصات الكثيرة' },
                  { id: 'NORMAL' as PosReceiptDensity, title: 'قياسي متوازن', sub: 'التنسيق الافتراضي الموصى به' },
                  { id: 'RELAXED' as PosReceiptDensity, title: 'مريح وواسع', sub: 'مسافات أكبر لسهولة القراءة' },
                ].map((opt) => {
                  const active = density === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDensity(opt.id)}
                      style={{
                        textAlign: 'right',
                        padding: '9px 10px',
                        borderRadius: '9px',
                        border: `1.5px solid ${active ? '#0f766e' : 'var(--border-color)'}`,
                        backgroundColor: active ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontSize: '12px', fontWeight: 900, color: active ? '#0f766e' : 'var(--text-main)' }}>
                        {opt.title}
                      </div>
                      <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                        {opt.sub}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bold Thermal Ink Mode */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '10px 12px',
                borderRadius: '9px',
                border: `1.5px solid ${boldMode ? 'rgba(15, 118, 110, 0.5)' : 'var(--border-color)'}`,
                backgroundColor: boldMode ? 'rgba(15, 118, 110, 0.09)' : 'var(--bg-input)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={boldMode}
                onChange={(e) => setBoldMode(e.target.checked)}
              />
              <div>
                <div style={{ fontSize: '12.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  وضع الحبر الغامق والخط السميك (Bold Thermal Mode)
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  يزيد سماكة النصوص والفواصل — ممتاز للطابعات الحرارية التي تطبع بخط باهت أو ورق حراري اقتصادي
                </div>
              </div>
            </label>

            {/* Barcode & QR Sizing */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={labelStyle}>ارتفاع باركود رقم العينة (Code-128)</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                  {[
                    { id: 'COMPACT' as PosReceiptBarcodeSize, label: 'مضغوط' },
                    { id: 'NORMAL' as PosReceiptBarcodeSize, label: 'قياسي' },
                    { id: 'TALL' as PosReceiptBarcodeSize, label: 'مرتفع' },
                  ].map((b) => {
                    const active = barcodeSize === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        disabled={!showBarcode}
                        onClick={() => setBarcodeSize(b.id)}
                        style={{
                          height: '35px',
                          borderRadius: '8px',
                          border: `1.5px solid ${active ? '#0284c7' : 'var(--border-color)'}`,
                          backgroundColor: active ? 'rgba(2, 132, 199, 0.12)' : 'var(--bg-input)',
                          color: active ? '#0284c7' : 'var(--text-main)',
                          fontSize: '12px',
                          fontWeight: 800,
                          opacity: showBarcode ? 1 : 0.45,
                          cursor: showBarcode ? 'pointer' : 'not-allowed',
                        }}
                      >
                        {b.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label style={labelStyle}>حجم رمز الـ QR للنتيجة</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                  {[
                    { id: 'SMALL' as PosReceiptQrSize, label: 'صغير' },
                    { id: 'MEDIUM' as PosReceiptQrSize, label: 'متوسط' },
                    { id: 'LARGE' as PosReceiptQrSize, label: 'كبير' },
                  ].map((q) => {
                    const active = qrSize === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        disabled={!showQr}
                        onClick={() => setQrSize(q.id)}
                        style={{
                          height: '35px',
                          borderRadius: '8px',
                          border: `1.5px solid ${active ? '#0284c7' : 'var(--border-color)'}`,
                          backgroundColor: active ? 'rgba(2, 132, 199, 0.12)' : 'var(--bg-input)',
                          color: active ? '#0284c7' : 'var(--text-main)',
                          fontSize: '12px',
                          fontWeight: 800,
                          opacity: showQr ? 1 : 0.45,
                          cursor: showQr ? 'pointer' : 'not-allowed',
                        }}
                      >
                        {q.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Receipt Content, Custom Title & Notes */}
        {activeTab === 'content_text' && (
          <div style={cardStyle}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ReceiptText size={18} color="#0f766e" />
                <div>
                  <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                    محتوى ونصوص الفاتورة الحرارية
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    تحكم كامل بكل عنصر يظهر في الفاتورة (تصميم نصي عالي التباين بدون شعار المختبر)
                  </div>
                </div>
              </div>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 9px',
                  borderRadius: '999px',
                  backgroundColor: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-muted)',
                }}
              >
                <Info size={12} />
                <span>بدون شعار المختبر</span>
              </span>
            </div>

            {/* Price Mode + Custom Title */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={labelStyle}>أسلوب عرض الأسعار</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => setPriceMode('DETAILED')}
                    style={{
                      height: '38px',
                      borderRadius: '8px',
                      border: `1.5px solid ${priceMode === 'DETAILED' ? '#0f766e' : 'var(--border-color)'}`,
                      backgroundColor:
                        priceMode === 'DETAILED' ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                      color: priceMode === 'DETAILED' ? '#0f766e' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    تفصيلي (كل فحص)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriceMode('TOTAL_ONLY')}
                    style={{
                      height: '38px',
                      borderRadius: '8px',
                      border: `1.5px solid ${priceMode === 'TOTAL_ONLY' ? '#0f766e' : 'var(--border-color)'}`,
                      backgroundColor:
                        priceMode === 'TOTAL_ONLY' ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                      color: priceMode === 'TOTAL_ONLY' ? '#0f766e' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    إجمالي فقط
                  </button>
                </div>
              </div>

              <div>
                <label style={labelStyle}>عنوان الفاتورة المخصّص (اتركه فارغاً للافتراضي)</label>
                <input
                  type="text"
                  value={receiptTitle}
                  onChange={(e) => setReceiptTitle(e.target.value)}
                  maxLength={80}
                  placeholder="وصل استلام وفاتورة فحوصات"
                  style={inputStyle}
                />
              </div>
            </div>

            {/* Content Visibility Toggles */}
            <div>
              <label style={labelStyle}>العناصر الظاهرة على الفاتورة</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '7px' }}>
                {[
                  { label: 'عنوان وهاتف المختبر', value: showLabContact, set: setShowLabContact },
                  { label: 'رقم هاتف المريض', value: showPatientPhone, set: setShowPatientPhone },
                  { label: 'العمر والجنس', value: showAgeGender, set: setShowAgeGender },
                  { label: 'الطبيب المحيل', value: showDoctor, set: setShowDoctor },
                  { label: 'اسم موظف الاستقبال', value: showCashier, set: setShowCashier },
                  { label: 'ترقيم الفحوصات (1، 2...)', value: showTestIndex, set: setShowTestIndex },
                  { label: 'تفاصيل الدفع والمتبقي (الدين)', value: showPaymentDetails, set: setShowPaymentDetails },
                  { label: 'باركود رقم العينة (Code-128)', value: showBarcode, set: setShowBarcode },
                  { label: 'رمز QR للنتيجة', value: showQr, set: setShowQr },
                  { label: 'سطر توقيع المستلم والختم', value: showSignatureLine, set: setShowSignatureLine },
                ].map((opt) => (
                  <label
                    key={opt.label}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: `1px solid ${
                        opt.value ? 'rgba(15, 118, 110, 0.45)' : 'var(--border-color)'
                      }`,
                      backgroundColor: opt.value ? 'rgba(15, 118, 110, 0.09)' : 'var(--bg-input)',
                      fontSize: '12px',
                      fontWeight: 700,
                      color: 'var(--text-main)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={opt.value}
                      onChange={(e) => opt.set(e.target.checked)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Header Note & Footer Text */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={labelStyle}>ملاحظة علوية اختيارية (أسفل عنوان المختبر)</label>
                <input
                  type="text"
                  value={headerNote}
                  onChange={(e) => setHeaderNote(e.target.value)}
                  maxLength={160}
                  placeholder="مثال: أوقات الدوام 8 صباحاً - 10 مساءً"
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>عبارة التذييل السفلية</label>
                <input
                  type="text"
                  value={footerText}
                  onChange={(e) => setFooterText(e.target.value)}
                  maxLength={260}
                  placeholder="مثال: شكراً لزيارتكم — نتمنى لكم دوام الصحة"
                  style={inputStyle}
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Copies, Dispatch Mode, Automation & Optional Cash Drawer */}
        {activeTab === 'print_drawer' && (
          <div style={cardStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <DoorOpen size={18} color="#d97706" />
              <div>
                <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  عدد النسخ، أسلوب الإرسال، الأتمتة، ودرج النقود
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  تحكم في سرعة الطباعة وعدد النسخ ودرج النقود المربوط بطابعة الكاشير
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '10px' }}>
              <div>
                <label style={labelStyle}>عدد النسخ عند كل طباعة (1–3)</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                  {[1, 2, 3].map((n) => {
                    const active = copies === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setCopies(n)}
                        dir="ltr"
                        style={{
                          height: '38px',
                          borderRadius: '8px',
                          border: `1.5px solid ${active ? '#0f766e' : 'var(--border-color)'}`,
                          backgroundColor: active ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-input)',
                          color: active ? '#0f766e' : 'var(--text-main)',
                          fontSize: '13px',
                          fontWeight: 900,
                          fontFamily: 'monospace',
                          cursor: 'pointer',
                        }}
                      >
                        {n}×
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label style={labelStyle}>أسلوب إرسال الطباعة (عند الضغط على فاتورة F4)</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => setSilentPrint(true)}
                    style={{
                      height: '38px',
                      borderRadius: '8px',
                      border: `1.5px solid ${silentPrint ? '#0f766e' : 'var(--border-color)'}`,
                      backgroundColor: silentPrint ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-input)',
                      color: silentPrint ? '#0f766e' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    طباعة صامتة فورية
                  </button>
                  <button
                    type="button"
                    onClick={() => setSilentPrint(false)}
                    style={{
                      height: '38px',
                      borderRadius: '8px',
                      border: `1.5px solid ${!silentPrint ? '#0284c7' : 'var(--border-color)'}`,
                      backgroundColor: !silentPrint ? 'rgba(2, 132, 199, 0.12)' : 'var(--bg-input)',
                      color: !silentPrint ? '#0284c7' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    إظهار حوار ويندوز
                  </button>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '9px',
                  padding: '10px 12px',
                  borderRadius: '9px',
                  border: `1px solid ${
                    autoPrintOnSave ? 'rgba(15, 118, 110, 0.45)' : 'var(--border-color)'
                  }`,
                  backgroundColor: autoPrintOnSave
                    ? 'rgba(15, 118, 110, 0.09)'
                    : 'var(--bg-input)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={autoPrintOnSave}
                  onChange={(e) => setAutoPrintOnSave(e.target.checked)}
                />
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                    طباعة الفاتورة تلقائياً عند حفظ المريض / قبض المبلغ
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    يطبع فاتورة حرارية تلقائياً عند الضغط على حفظ (<code dir="ltr">F9</code>) أو
                    دمج زيارة اليوم، ويُفعّل خيار الطباعة تلقائياً في نافذة التسديد (لا يعمل مع الحفظ
                    التلقائي بالخلفية).
                  </div>
                </div>
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '9px',
                  padding: '10px 12px',
                  borderRadius: '9px',
                  border: `1px solid ${
                    cashDrawerEnabled ? 'rgba(217, 119, 6, 0.45)' : 'var(--border-color)'
                  }`,
                  backgroundColor: cashDrawerEnabled
                    ? 'rgba(217, 119, 6, 0.09)'
                    : 'var(--bg-input)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={cashDrawerEnabled}
                  onChange={(e) => setCashDrawerEnabled(e.target.checked)}
                />
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                    تفعيل ميزة فتح درج النقود (<code dir="ltr">Cash Drawer</code>)
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    للمختبرات التي تملك درج نقود مربوطاً بمنفذ <code dir="ltr">RJ11</code> خلف طابعة
                    الكاشير.
                  </div>
                </div>
              </label>

              {cashDrawerEnabled && (
                <div
                  style={{
                    padding: '12px',
                    borderRadius: '10px',
                    border: '1px solid rgba(217, 119, 6, 0.35)',
                    backgroundColor: 'rgba(217, 119, 6, 0.05)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      color: 'var(--text-main)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={cashDrawerAutoOnPrint}
                      onChange={(e) => setCashDrawerAutoOnPrint(e.target.checked)}
                    />
                    <span>فتح الدرج تلقائياً بعد طباعة الفاتورة</span>
                  </label>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(0, 1fr) auto',
                      gap: '10px',
                      alignItems: 'end',
                    }}
                  >
                    <div>
                      <label style={labelStyle}>منفذ نبضة الدرج (Kick Pin)</label>
                      <select
                        value={cashDrawerPin}
                        onChange={(e) =>
                          setCashDrawerPin(e.target.value as PosReceiptCashDrawerPin)
                        }
                        style={inputStyle}
                      >
                        <option value="pin2">Pin 2 (القياسي — أغلب الطابعات)</option>
                        <option value="pin5">Pin 5</option>
                        <option value="both">Pin 2 + Pin 5 (شامل)</option>
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={handleTestCashDrawer}
                      disabled={testingDrawer}
                      style={{
                        height: '38px',
                        padding: '0 14px',
                        borderRadius: '8px',
                        border: '1px solid rgba(217, 119, 6, 0.5)',
                        backgroundColor: 'rgba(217, 119, 6, 0.14)',
                        color: '#b45309',
                        fontSize: '12.5px',
                        fontWeight: 800,
                        cursor: testingDrawer ? 'wait' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {testingDrawer ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <DoorOpen size={14} />
                      )}
                      <span>تجربة فتح الدرج الآن</span>
                    </button>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '7px',
                      fontSize: '11.5px',
                      color: 'var(--text-muted)',
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      padding: '8px 10px',
                      lineHeight: 1.55,
                    }}
                  >
                    <AlertTriangle
                      size={14}
                      color="#d97706"
                      style={{ flexShrink: 0, marginTop: '2px' }}
                    />
                    <span>
                      إذا كان تعريف الطابعة في ويندوز يفتح الدرج تلقائياً عند كل طباعة، أطفئ خيار
                      «فتح الدرج تلقائياً بعد طباعة الفاتورة» من البرنامج لمنع الفتح المزدوج.
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Left Column: Live Thermal Preview & Always-Available Save/Test Actions */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', position: 'sticky', top: '8px' }}>
        <div style={cardStyle}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ReceiptText size={18} color="#0f766e" />
              <div>
                <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  معاينة حية للفاتورة ({paperWidth})
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  تتحدّث فوراً مع كل تعديل في المقاس أو الخط أو الإزاحة
                </div>
              </div>
            </div>

            {previewLoading && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11px',
                  fontWeight: 700,
                  color: 'var(--text-muted)',
                }}
              >
                <Loader2 size={12} className="animate-spin" />
                <span>تحديث...</span>
              </span>
            )}
          </div>

          {/* Thermal Paper Roll Live Viewport */}
          <div
            style={{
              backgroundColor: '#0f172a',
              borderRadius: '10px',
              padding: '14px 10px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '9px',
            }}
          >
            <div
              style={{
                width: paperWidth === '58mm' ? '236px' : '316px',
                maxWidth: '100%',
                height: '430px',
                backgroundColor: '#ffffff',
                borderRadius: '5px',
                overflow: 'hidden',
                boxShadow: '0 10px 28px rgba(0, 0, 0, 0.48)',
                border: '1px dashed rgba(148, 163, 184, 0.5)',
                transition: 'width 180ms ease',
              }}
            >
              {previewError ? (
                <div
                  dir="rtl"
                  style={{
                    width: '100%',
                    height: '100%',
                    padding: '18px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    gap: '10px',
                    color: '#991b1b',
                    backgroundColor: '#fef2f2',
                  }}
                >
                  <AlertTriangle size={24} color="#dc2626" />
                  <div style={{ fontSize: '12px', fontWeight: 800, lineHeight: 1.6 }}>
                    {previewError}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewReloadNonce((n) => n + 1)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '7px',
                      border: '1px solid #dc2626',
                      backgroundColor: '#ffffff',
                      color: '#b91c1c',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    إعادة المحاولة
                  </button>
                </div>
              ) : previewHtml ? (
                <iframe
                  title="معاينة الفاتورة الحرارية الحية"
                  srcDoc={previewHtml}
                  style={{
                    width: '100%',
                    height: '100%',
                    border: 'none',
                    backgroundColor: '#ffffff',
                  }}
                />
              ) : (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    color: '#475569',
                    fontSize: '12px',
                    fontWeight: 700,
                  }}
                >
                  <Loader2 size={18} className="animate-spin" />
                  <span>جاري تحميل المعاينة...</span>
                </div>
              )}
            </div>

            <div
              dir="ltr"
              style={{
                fontSize: '10.5px',
                color: '#cbd5e1',
                fontFamily: 'monospace',
                textAlign: 'center',
                lineHeight: 1.5,
              }}
            >
              {paperWidth} · W:{printableWidthMm}mm · X:{offsetXMm >= 0 ? `+${offsetXMm}` : offsetXMm}mm · Top:{topMarginMm}mm · Feed:+{feedExtraMm}mm
              <br />
              Font:{fontScale}% · {densityLabelAr}{boldMode ? ' · Bold' : ''} · {copies}× · {silentPrint ? 'Silent' : 'Dialog'}
            </div>
          </div>

          {/* Action Footer */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <button
              type="button"
              onClick={handleSaveSettings}
              disabled={saving}
              style={{
                height: '40px',
                borderRadius: '9px',
                border: 'none',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                fontSize: '13.5px',
                fontWeight: 800,
                cursor: saving ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '7px',
              }}
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              <span>حفظ الإعدادات</span>
            </button>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                onClick={() => void handleTestPrint(true)}
                disabled={testingPrint}
                style={{
                  height: '36px',
                  borderRadius: '8px',
                  border: '1px solid rgba(2, 132, 199, 0.45)',
                  backgroundColor: 'rgba(2, 132, 199, 0.1)',
                  color: '#0284c7',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: testingPrint ? 'wait' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}
              >
                {testingPrint ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Printer size={14} />
                )}
                <span>طباعة فاتورة تجريبية</span>
              </button>

              <button
                type="button"
                onClick={handleOpenPreviewTab}
                style={{
                  height: '36px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}
              >
                <ExternalLink size={14} />
                <span>معاينة بتبويب مستقل</span>
              </button>
            </div>

            {isElectronDesktop && (
              <button
                type="button"
                onClick={() => void handleTestPrint(false)}
                disabled={testingPrint}
                style={{
                  height: '34px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-muted)',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: testingPrint ? 'wait' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}
              >
                <Printer size={13} />
                <span>تجربة الطباعة عبر حوار ويندوز (للتشخيص)</span>
              </button>
            )}
          </div>
        </div>

        {/* Compatibility Tip Box */}
        <div
          style={{
            ...cardStyle,
            padding: '12px 14px',
            gap: '6px',
            backgroundColor: 'rgba(15, 118, 110, 0.06)',
            borderColor: 'rgba(15, 118, 110, 0.25)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              fontSize: '12.5px',
              fontWeight: 800,
              color: '#0f766e',
            }}
          >
            <CheckCircle2 size={15} />
            <span>نصائح سريعة للمعايرة</span>
          </div>
          <ul
            style={{
              margin: 0,
              paddingRight: '18px',
              fontSize: '11px',
              color: 'var(--text-muted)',
              lineHeight: 1.65,
            }}
          >
            <li>
              إن قُصّ طرف الفاتورة الأيمن أو الأيسر، قلّل «عرض الطباعة» بـ <code dir="ltr">2mm</code> أو
              اضبط «الإزاحة الأفقية (X)».
            </li>
            <li>
              إن كانت الطباعة باهتة على الورق الحراري، فعّل «وضع الحبر الغامق» من تبويب «الخط والباركود».
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
