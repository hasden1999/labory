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
} from 'lucide-react';
import {
  DEFAULT_POS_RECEIPT_CONFIG,
  getDefaultPrintableWidthMm,
  readPosReceiptConfig,
  type PosReceiptCashDrawerPin,
  type PosReceiptPaperWidth,
  type PosReceiptPriceMode,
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

  const [isElectronDesktop, setIsElectronDesktop] = useState<boolean>(false);
  const [printers, setPrinters] = useState<ElectronPrinterInfo[]>([]);
  const [loadingPrinters, setLoadingPrinters] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [testingPrint, setTestingPrint] = useState<boolean>(false);
  const [testingDrawer, setTestingDrawer] = useState<boolean>(false);
  const [previewLoading, setPreviewLoading] = useState<boolean>(true);

  const [selectedPrinter, setSelectedPrinter] = useState<string>(() =>
    resolveConfiguredPosReceiptPrinter(labProfile)
  );
  const [paperWidth, setPaperWidth] = useState<PosReceiptPaperWidth>(
    initialCfg.posReceiptPaperWidth
  );
  const [printableWidthMm, setPrintableWidthMm] = useState<number>(
    initialCfg.posReceiptPrintableWidthMm
  );
  const [printableWidthDraft, setPrintableWidthDraft] = useState<string>(
    String(initialCfg.posReceiptPrintableWidthMm)
  );
  const [fontScale, setFontScale] = useState<number>(initialCfg.posReceiptFontScale);
  const [copies, setCopies] = useState<number>(initialCfg.posReceiptCopies);
  const [feedExtraMm, setFeedExtraMm] = useState<number>(initialCfg.posReceiptFeedExtraMm);
  const [feedExtraDraft, setFeedExtraDraft] = useState<string>(
    String(initialCfg.posReceiptFeedExtraMm)
  );
  const [priceMode, setPriceMode] = useState<PosReceiptPriceMode>(initialCfg.posReceiptPriceMode);
  const [autoPrintOnSave, setAutoPrintOnSave] = useState<boolean>(
    initialCfg.posReceiptAutoPrintOnSave
  );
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
    setPaperWidth(nextCfg.posReceiptPaperWidth);
    setPrintableWidthMm(nextCfg.posReceiptPrintableWidthMm);
    setPrintableWidthDraft(String(nextCfg.posReceiptPrintableWidthMm));
    setFontScale(nextCfg.posReceiptFontScale);
    setCopies(nextCfg.posReceiptCopies);
    setFeedExtraMm(nextCfg.posReceiptFeedExtraMm);
    setFeedExtraDraft(String(nextCfg.posReceiptFeedExtraMm));
    setPriceMode(nextCfg.posReceiptPriceMode);
    setAutoPrintOnSave(nextCfg.posReceiptAutoPrintOnSave);
    setShowBarcode(nextCfg.posReceiptShowBarcode);
    setShowQr(nextCfg.posReceiptShowQr);
    setShowDoctor(nextCfg.posReceiptShowDoctor);
    setShowAgeGender(nextCfg.posReceiptShowAgeGender);
    setShowCashier(nextCfg.posReceiptShowCashier);
    setShowPaymentDetails(nextCfg.posReceiptShowPaymentDetails);
    setHeaderNote(nextCfg.posReceiptHeaderNote);
    setFooterText(nextCfg.posReceiptFooterText);
    setCashDrawerEnabled(nextCfg.posReceiptCashDrawerEnabled);
    setCashDrawerAutoOnPrint(nextCfg.posReceiptCashDrawerAutoOnPrint);
    setCashDrawerPin(nextCfg.posReceiptCashDrawerPin);
  }, [labProfile]);

  const handleTogglePaperWidth = (nextWidth: PosReceiptPaperWidth) => {
    setPaperWidth(nextWidth);
    const defaultPrintable = getDefaultPrintableWidthMm(nextWidth);
    setPrintableWidthMm(defaultPrintable);
    setPrintableWidthDraft(String(defaultPrintable));
  };

  const resolveCommittedValues = useCallback(() => {
    const minPrintable = paperWidth === '58mm' ? 40 : 58;
    const maxPrintable = paperWidth === '58mm' ? 56 : 80;
    const resolvedPrintable =
      Math.round(
        parseAsciiNum(
          printableWidthDraft,
          getDefaultPrintableWidthMm(paperWidth),
          minPrintable,
          maxPrintable
        ) * 10
      ) / 10;
    const resolvedFontScale = Math.max(85, Math.min(115, Math.round(Number(fontScale) || 100)));
    const resolvedCopies = Math.max(1, Math.min(3, Math.trunc(Number(copies) || 1)));
    const resolvedFeedExtra = Math.round(
      parseAsciiNum(feedExtraDraft, feedExtraMm, 0, 30)
    );

    setPrintableWidthMm(resolvedPrintable);
    setPrintableWidthDraft(String(resolvedPrintable));
    setFontScale(resolvedFontScale);
    setCopies(resolvedCopies);
    setFeedExtraMm(resolvedFeedExtra);
    setFeedExtraDraft(String(resolvedFeedExtra));

    return {
      printableWidthMm: resolvedPrintable,
      fontScale: resolvedFontScale,
      copies: resolvedCopies,
      feedExtraMm: resolvedFeedExtra,
    };
  }, [paperWidth, printableWidthDraft, fontScale, copies, feedExtraDraft, feedExtraMm]);

  const currentOverrides: PosReceiptQueryOverrides = useMemo(
    () => ({
      width: paperWidth,
      printableWidthMm,
      fontScale,
      priceMode,
      feedExtraMm,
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
      fontScale,
      priceMode,
      feedExtraMm,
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
        embed: true,
        overrides: currentOverrides,
      }),
    [labProfile, currentOverrides]
  );

  const [debouncedPreviewUrl, setDebouncedPreviewUrl] = useState<string>(rawLivePreviewUrl);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedPreviewUrl(rawLivePreviewUrl);
      setPreviewLoading(true);
    }, 220);
    return () => clearTimeout(timer);
  }, [rawLivePreviewUrl]);

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      const committed = resolveCommittedValues();
      const wsId = getWorkstationId();
      const existingPrefs =
        labProfile?.printerPrefs && typeof labProfile.printerPrefs === 'object'
          ? { ...labProfile.printerPrefs }
          : {};
      existingPrefs[wsId] = {
        ...(existingPrefs[wsId] || {}),
        posReceiptPrinterName: selectedPrinter,
      };

      await updateLabProfile({
        posReceiptPrinterName: selectedPrinter,
        printerPrefs: existingPrefs,
        posReceiptPaperWidth: paperWidth,
        posReceiptPrintableWidthMm: committed.printableWidthMm,
        posReceiptFontScale: committed.fontScale,
        posReceiptCopies: committed.copies,
        posReceiptFeedExtraMm: committed.feedExtraMm,
        posReceiptPriceMode: priceMode,
        posReceiptAutoPrintOnSave: autoPrintOnSave,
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

  const handleTestPrint = async (silentMode = true) => {
    setTestingPrint(true);
    try {
      const committed = resolveCommittedValues();
      const overrides: PosReceiptQueryOverrides = {
        ...currentOverrides,
        printableWidthMm: committed.printableWidthMm,
        fontScale: committed.fontScale,
        feedExtraMm: committed.feedExtraMm,
      };
      const res = await printPosReceiptTestPage({
        labProfile,
        deviceName: selectedPrinter,
        overrides,
        silent: silentMode,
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
    const committed = resolveCommittedValues();
    const url = buildPosReceiptTestUrl({
      labProfile,
      overrides: {
        ...currentOverrides,
        printableWidthMm: committed.printableWidthMm,
        fontScale: committed.fontScale,
        feedExtraMm: committed.feedExtraMm,
      },
    });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const cardStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-card)',
    border: '1px solid var(--border-color)',
    borderRadius: '12px',
    padding: '16px',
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

  return (
    <div
      dir="rtl"
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.35fr) minmax(320px, 0.95fr)',
        gap: '14px',
        paddingBottom: '20px',
        alignItems: 'start',
      }}
    >
      {/* Right Column: Settings Controls */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0 }}>
        {/* 1. Workstation Thermal POS Printer Selection */}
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
                <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                  طابعة الفواتير الحرارية لهذا الجهاز (POS Thermal Printer)
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  تُفصل تماماً عن طابعة التقارير (A4/A5) وطابعة الباركود وتُحفظ بشكل مستقل لكل حاسبة
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '4px 10px',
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
                    ? 'سطح المكتب — طباعة صامتة مباشرة'
                    : 'متصفح LAN — طباعة عبر نافذة المتصفح'}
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
            <label style={labelStyle}>اختر طابعة الكاشير / الفواتير المثبتة على هذا الجهاز</label>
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

        {/* 2. Paper Width & Calibration */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sliders size={18} color="#0284c7" />
            <div>
              <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                مقاس رول الورق الحراري والمعايرة
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                يدعم رول الكاشير القياسي <code dir="ltr">80mm</code> والرول المصغّر{' '}
                <code dir="ltr">58mm</code> مع ضبط دقيق للعرض والخط والقص
              </div>
            </div>
          </div>

          {/* Paper Width Toggle Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <button
              type="button"
              onClick={() => handleTogglePaperWidth('80mm')}
              style={{
                textAlign: 'right',
                padding: '11px 13px',
                borderRadius: '10px',
                border: `1.5px solid ${
                  paperWidth === '80mm' ? '#0f766e' : 'var(--border-color)'
                }`,
                backgroundColor:
                  paperWidth === '80mm' ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                }}
              >
                <span style={{ fontSize: '13px', fontWeight: 900, color: 'var(--text-main)' }}>
                  <span dir="ltr" style={{ fontFamily: 'monospace' }}>
                    80mm
                  </span>{' '}
                  (كاشير قياسي)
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
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                عرض الطباعة الافتراضي <strong dir="ltr">72mm</strong> — مناسب لطابعات Xprinter
                وEpson وRongta وBixolon.
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleTogglePaperWidth('58mm')}
              style={{
                textAlign: 'right',
                padding: '11px 13px',
                borderRadius: '10px',
                border: `1.5px solid ${
                  paperWidth === '58mm' ? '#0f766e' : 'var(--border-color)'
                }`,
                backgroundColor:
                  paperWidth === '58mm' ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                }}
              >
                <span style={{ fontSize: '13px', fontWeight: 900, color: 'var(--text-main)' }}>
                  <span dir="ltr" style={{ fontFamily: 'monospace' }}>
                    58mm
                  </span>{' '}
                  (ميني / صغير)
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
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                عرض الطباعة الافتراضي <strong dir="ltr">48mm</strong> — مثالي لطابعات الكاشير
                المصغّرة والمحمولة.
              </div>
            </button>
          </div>

          {/* Numeric Calibration Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: '10px',
            }}
          >
            <div>
              <label style={labelStyle}>عرض الطباعة (mm)</label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                lang="en-US"
                value={printableWidthDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setPrintableWidthDraft(raw);
                  const minW = paperWidth === '58mm' ? 40 : 58;
                  const maxW = paperWidth === '58mm' ? 56 : 80;
                  const parsed = parseAsciiNum(raw, NaN, minW, maxW);
                  if (Number.isFinite(parsed)) {
                    setPrintableWidthMm(Math.round(parsed * 10) / 10);
                  }
                }}
                onBlur={() => {
                  const minW = paperWidth === '58mm' ? 40 : 58;
                  const maxW = paperWidth === '58mm' ? 56 : 80;
                  const clamped =
                    Math.round(
                      parseAsciiNum(
                        printableWidthDraft,
                        getDefaultPrintableWidthMm(paperWidth),
                        minW,
                        maxW
                      ) * 10
                    ) / 10;
                  setPrintableWidthMm(clamped);
                  setPrintableWidthDraft(String(clamped));
                }}
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace' }}
              />
            </div>

            <div>
              <label style={labelStyle}>حجم الخط (%)</label>
              <select
                value={fontScale}
                onChange={(e) => setFontScale(Number(e.target.value) || 100)}
                dir="ltr"
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace' }}
              >
                {[85, 90, 95, 100, 105, 110, 115].map((pct) => (
                  <option key={pct} value={pct}>
                    {pct}%{pct === 100 ? ' (افتراضي)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={labelStyle}>عدد النسخ (1–3)</label>
              <select
                value={copies}
                onChange={(e) =>
                  setCopies(Math.max(1, Math.min(3, Math.trunc(Number(e.target.value) || 1))))
                }
                dir="ltr"
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace' }}
              >
                {[1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={labelStyle}>هامش القص السفلي (mm)</label>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                lang="en-US"
                value={feedExtraDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setFeedExtraDraft(raw);
                  const parsed = parseAsciiNum(raw, NaN, 0, 30);
                  if (Number.isFinite(parsed)) {
                    setFeedExtraMm(Math.round(parsed));
                  }
                }}
                onBlur={() => {
                  const clamped = Math.round(
                    parseAsciiNum(
                      feedExtraDraft,
                      DEFAULT_POS_RECEIPT_CONFIG.posReceiptFeedExtraMm,
                      0,
                      30
                    )
                  );
                  setFeedExtraMm(clamped);
                  setFeedExtraDraft(String(clamped));
                }}
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace' }}
              />
            </div>
          </div>
        </div>

        {/* 3. Automation & Optional Cash Drawer */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <DoorOpen size={18} color="#d97706" />
            <div>
              <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                الطباعة التلقائية ودرج النقود (اختياري)
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                تحكم في أتمتة طباعة الفاتورة وفتح درج النقود المربوط بطابعة الكاشير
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

        {/* 4. Receipt Content (NO Lab Logo) */}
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
                <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                  محتوى الفاتورة الحرارية
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  تصميم نصي عالي التباين بدون شعار المختبر لطباعة سريعة وواضحة على الورق الحراري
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

          {/* Price Mode Toggle */}
          <div>
            <label style={labelStyle}>أسلوب عرض الأسعار في الفاتورة</label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setPriceMode('DETAILED')}
                style={{
                  height: '38px',
                  borderRadius: '8px',
                  border: `1.5px solid ${
                    priceMode === 'DETAILED' ? '#0f766e' : 'var(--border-color)'
                  }`,
                  backgroundColor:
                    priceMode === 'DETAILED' ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                  color: priceMode === 'DETAILED' ? '#0f766e' : 'var(--text-main)',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                تفصيلي (كل فحص وسعره)
              </button>
              <button
                type="button"
                onClick={() => setPriceMode('TOTAL_ONLY')}
                style={{
                  height: '38px',
                  borderRadius: '8px',
                  border: `1.5px solid ${
                    priceMode === 'TOTAL_ONLY' ? '#0f766e' : 'var(--border-color)'
                  }`,
                  backgroundColor:
                    priceMode === 'TOTAL_ONLY' ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                  color: priceMode === 'TOTAL_ONLY' ? '#0f766e' : 'var(--text-main)',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                إجمالي فقط
              </button>
            </div>
          </div>

          {/* Content Checkboxes */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {[
              { label: 'باركود رقم العينة (Code-128)', value: showBarcode, set: setShowBarcode },
              { label: 'رمز QR للنتيجة', value: showQr, set: setShowQr },
              { label: 'الطبيب المحيل', value: showDoctor, set: setShowDoctor },
              { label: 'العمر والجنس', value: showAgeGender, set: setShowAgeGender },
              { label: 'اسم موظف الاستقبال', value: showCashier, set: setShowCashier },
              {
                label: 'تفاصيل الدفع والمتبقي (الدين)',
                value: showPaymentDetails,
                set: setShowPaymentDetails,
              },
            ].map((opt) => (
              <label
                key={opt.label}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 11px',
                  borderRadius: '8px',
                  border: `1px solid ${
                    opt.value ? 'rgba(15, 118, 110, 0.4)' : 'var(--border-color)'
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
      </div>

      {/* Left Column: Live Thermal Preview & Action Footer */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', position: 'sticky', top: '8px' }}>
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
                <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                  معاينة حية للفاتورة الحرارية ({paperWidth})
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  تتحدّث مباشرةً عند تغيير المقاس أو العناصر (بدون شعار المختبر)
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
              padding: '16px 12px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <div
              style={{
                width: paperWidth === '58mm' ? '236px' : '316px',
                maxWidth: '100%',
                height: '420px',
                backgroundColor: '#ffffff',
                borderRadius: '5px',
                overflow: 'hidden',
                boxShadow: '0 10px 28px rgba(0, 0, 0, 0.48)',
                border: '1px dashed rgba(148, 163, 184, 0.5)',
                transition: 'width 180ms ease',
              }}
            >
              <iframe
                title="معاينة الفاتورة الحرارية الحية"
                src={debouncedPreviewUrl}
                onLoad={() => setPreviewLoading(false)}
                style={{
                  width: '100%',
                  height: '100%',
                  border: 'none',
                  backgroundColor: '#ffffff',
                }}
              />
            </div>

            <div
              dir="ltr"
              style={{
                fontSize: '10.5px',
                color: '#cbd5e1',
                fontFamily: 'monospace',
                textAlign: 'center',
              }}
            >
              Roll: {paperWidth} · Printable: {printableWidthMm}mm · Font: {fontScale}% · Copies:{' '}
              {copies}× · Feed: +{feedExtraMm}mm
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
          </div>
        </div>

        {/* Compatibility Tip Box */}
        <div
          style={{
            ...cardStyle,
            backgroundColor: 'rgba(15, 118, 110, 0.06)',
            borderColor: 'rgba(15, 118, 110, 0.25)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              fontSize: '13px',
              fontWeight: 800,
              color: '#0f766e',
            }}
          >
            <CheckCircle2 size={16} />
            <span>متوافق مع كافة طابعات الكاشير الحرارية</span>
          </div>
          <ul
            style={{
              margin: 0,
              paddingRight: '18px',
              fontSize: '11.5px',
              color: 'var(--text-muted)',
              lineHeight: 1.7,
            }}
          >
            <li>
              يعمل مباشرةً عبر <code dir="ltr">F4</code> من الشاشة الرئيسية ومن سجل المرضى والمالية
              دون التأثير على «وصل الضمان» (<code dir="ltr">F7</code>).
            </li>
            <li>
              يمكن ضبط طابعة مختلفة لكل حاسبة استقبال على الشبكة المحلية، بينما يتزامن تصميم
              الفاتورة تلقائياً عبر المختبر.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
