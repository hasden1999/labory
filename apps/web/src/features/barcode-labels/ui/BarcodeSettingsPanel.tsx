'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Barcode,
  Printer,
  RefreshCw,
  CheckCircle2,
  Save,
  Sliders,
  TestTube2,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import {
  BARCODE_LABEL_PRESETS,
  STANDARD_TUBE_SECTIONS,
  TUBE_DEFINITIONS,
  TUBE_TYPE_OPTIONS,
  formatTubeBarcode,
  normalizeBarcodeMaxTestsPerTube,
  partitionSampleTestsToTubes,
  resolveBarcodeLabelDimensions,
  resolveTubeClassificationOptionsFromSettings,
  sanitizeTubeSectionRules,
  type BarcodeFormatMode,
  type BarcodeLabelSizePreset,
  type ClassifiableTestInput,
  type TubeCode,
  type TubeGroupingMode,
} from '@lab-manager/domain';
import {
  getDesktopPrinters,
  getWorkstationId,
  resolveConfiguredBarcodePrinter,
  type ElectronPrinterInfo,
} from '../../../lib/printHelper';
import { printBarcodeTestLabel } from '../api/barcodeApi';

const LIVE_TUBE_SIMULATOR_TESTS: ClassifiableTestInput[] = [
  { testId: 'sim-glu', code: 'GLU-F', name: 'Fasting Blood Glucose', category: 'Clinical Chemistry & Diabetes', sampleType: 'Serum / Fluoride Plasma' },
  { testId: 'sim-urea', code: 'UREA', name: 'Blood Urea', category: 'Clinical Chemistry & Diabetes', sampleType: 'Serum', categoryUserEdited: true },
  { testId: 'sim-creat', code: 'CREAT', name: 'Serum Creatinine', category: 'Renal Function & Electrolytes', sampleType: 'Serum', categoryUserEdited: true },
  { testId: 'sim-tsh', code: 'TSH', name: 'TSH', category: 'Thyroid & Hormones', sampleType: 'Serum' },
  { testId: 'sim-vitd', code: 'VITD', name: 'Vitamin D', category: 'Vitamins & Minerals', sampleType: 'Serum' },
  { testId: 'sim-crp', code: 'CRP', name: 'CRP', category: 'Immunology & Serology', sampleType: 'Serum' },
  { testId: 'sim-cbc', code: 'CBC', name: 'CBC', category: 'Hematology & Coagulation', sampleType: 'EDTA Whole Blood' },
  { testId: 'sim-a1c', code: 'HBA1C', name: 'HbA1c', category: 'Clinical Chemistry & Diabetes', sampleType: 'EDTA Whole Blood' },
  { testId: 'sim-pt', code: 'PT-INR', name: 'PT / INR', category: 'Hematology & Coagulation', sampleType: 'Citrate Plasma' },
  { testId: 'sim-gue', code: 'GUE', name: 'G.U.E', category: 'General Microscopy', sampleType: 'Urine' },
];

const MAX_TESTS_PER_TUBE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'بدون تقسيم — أنبوب واحد لكل نوع (موصى به)' },
  { value: 8, label: 'تقسيم بعد 8 فحوصات' },
  { value: 10, label: 'تقسيم بعد 10 فحوصات' },
  { value: 12, label: 'تقسيم بعد 12 فحصاً' },
  { value: 15, label: 'تقسيم بعد 15 فحصاً' },
  { value: 20, label: 'تقسيم بعد 20 فحصاً' },
  { value: 25, label: 'تقسيم بعد 25 فحصاً' },
];

export interface BarcodeSettingsPanelProps {
  labProfile: any;
  updateLabProfile: (patch: Record<string, any>) => Promise<any> | void;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export default function BarcodeSettingsPanel({
  labProfile,
  updateLabProfile,
  onNotify,
}: BarcodeSettingsPanelProps) {
  const [printers, setPrinters] = useState<ElectronPrinterInfo[]>([]);
  const [loadingPrinters, setLoadingPrinters] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingPrint, setTestingPrint] = useState(false);

  const [selectedPrinter, setSelectedPrinter] = useState<string>(() =>
    resolveConfiguredBarcodePrinter(labProfile)
  );
  const [labelSize, setLabelSize] = useState<BarcodeLabelSizePreset>(
    (labProfile?.barcodeLabelSize || '50x25') as BarcodeLabelSizePreset
  );
  const [customWidthMm, setCustomWidthMm] = useState<number>(
    Number(labProfile?.barcodeLabelWidthMm || 50)
  );
  const [widthDraft, setWidthDraft] = useState<string>(
    String(Number(labProfile?.barcodeLabelWidthMm || 50))
  );
  const [customHeightMm, setCustomHeightMm] = useState<number>(
    Number(labProfile?.barcodeLabelHeightMm || 25)
  );
  const [heightDraft, setHeightDraft] = useState<string>(
    String(Number(labProfile?.barcodeLabelHeightMm || 25))
  );
  const [barcodeFormat, setBarcodeFormat] = useState<BarcodeFormatMode>(
    (labProfile?.barcodeFormat || 'SHORT_DASH') as BarcodeFormatMode
  );
  const [barcodeSymbology, setBarcodeSymbology] = useState<'CODE128' | 'CODE128_WITH_QR'>(
    labProfile?.barcodeSymbology === 'CODE128_WITH_QR' ? 'CODE128_WITH_QR' : 'CODE128'
  );
  const initialTubeOpts = useMemo(
    () => resolveTubeClassificationOptionsFromSettings(labProfile),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [autoPrintOnSave, setAutoPrintOnSave] = useState<boolean>(
    Boolean(labProfile?.autoPrintBarcodeOnSave)
  );
  const [tubeGroupingMode, setTubeGroupingMode] = useState<TubeGroupingMode>(
    initialTubeOpts.tubeGroupingMode || 'UNIFIED_BY_TUBE'
  );
  const [splitHormonesTube, setSplitHormonesTube] = useState<boolean>(
    Boolean(initialTubeOpts.splitHormonesTube)
  );
  const [separateEsrTube, setSeparateEsrTube] = useState<boolean>(
    Boolean(initialTubeOpts.separateEsrTube)
  );
  const [mergeSerumCompatibleIntoGel, setMergeSerumCompatibleIntoGel] = useState<boolean>(
    initialTubeOpts.mergeSerumCompatibleIntoGel !== false
  );
  const [splitByCustomDepartment, setSplitByCustomDepartment] = useState<boolean>(
    Boolean(initialTubeOpts.splitByCustomDepartment)
  );
  const [maxTestsPerTube, setMaxTestsPerTube] = useState<number>(
    normalizeBarcodeMaxTestsPerTube(initialTubeOpts.maxTestsPerTube, 0)
  );
  const [tubeSectionRules, setTubeSectionRules] = useState<Record<string, TubeCode>>(
    () => sanitizeTubeSectionRules(labProfile?.tubeSectionRules)
  );
  const [showSectionMap, setShowSectionMap] = useState<boolean>(true);
  const [copiesPerTube, setCopiesPerTube] = useState<number>(
    Number(labProfile?.barcodeCopiesPerTube || 1)
  );
  const [offsetXMm, setOffsetXMm] = useState<number>(
    Number(labProfile?.barcodeOffsetXMm || 0)
  );
  const [offsetXDraft, setOffsetXDraft] = useState<string>(
    String(Number(labProfile?.barcodeOffsetXMm || 0))
  );
  const [offsetYMm, setOffsetYMm] = useState<number>(
    Number(labProfile?.barcodeOffsetYMm || 0)
  );
  const [offsetYDraft, setOffsetYDraft] = useState<string>(
    String(Number(labProfile?.barcodeOffsetYMm || 0))
  );
  const [printScale, setPrintScale] = useState<number>(() => {
    const v = Number(labProfile?.barcodePrintScale ?? 100);
    return Number.isFinite(v) ? Math.max(65, Math.min(115, Math.round(v))) : 100;
  });
  const [showLabName, setShowLabName] = useState<boolean>(labProfile?.barcodeShowLabName !== false);
  const [showAgeSex, setShowAgeSex] = useState<boolean>(labProfile?.barcodeShowAgeSex !== false);
  const [showTime, setShowTime] = useState<boolean>(labProfile?.barcodeShowTime !== false);
  const [showTestCodes, setShowTestCodes] = useState<boolean>(labProfile?.barcodeShowTestCodes !== false);
  const [showTubeColor, setShowTubeColor] = useState<boolean>(labProfile?.barcodeShowTubeColor !== false);

  // Extra Custom Patient / Info Label State
  const [extraLabelEnabled, setExtraLabelEnabled] = useState<boolean>(
    Boolean(labProfile?.barcodeExtraLabelEnabled)
  );
  const [extraLabelAutoWithTubes, setExtraLabelAutoWithTubes] = useState<boolean>(
    labProfile?.barcodeExtraLabelAutoWithTubes !== false
  );
  const [extraLabelCopies, setExtraLabelCopies] = useState<number>(
    Math.max(1, Math.min(3, Math.trunc(Number(labProfile?.barcodeExtraLabelCopies || 1))))
  );
  const [extraLabelPreset, setExtraLabelPreset] = useState<'PATIENT_INFO' | 'WORKSHEET_SLIP' | 'CUSTOM'>(
    (labProfile?.barcodeExtraLabelPreset as any) || 'PATIENT_INFO'
  );
  const [extraLabelTitle, setExtraLabelTitle] = useState<string>(
    String(labProfile?.barcodeExtraLabelTitle ?? 'بطاقة تعريف المريض')
  );
  const [extraLabelCustomNote, setExtraLabelCustomNote] = useState<string>(
    String(labProfile?.barcodeExtraLabelCustomNote ?? '')
  );
  const [extraShowAgeSex, setExtraShowAgeSex] = useState<boolean>(
    labProfile?.barcodeExtraLabelShowAgeSex !== false
  );
  const [extraShowPhone, setExtraShowPhone] = useState<boolean>(
    labProfile?.barcodeExtraLabelShowPhone !== false
  );
  const [extraShowDoctor, setExtraShowDoctor] = useState<boolean>(
    labProfile?.barcodeExtraLabelShowDoctor !== false
  );
  const [extraShowAllTests, setExtraShowAllTests] = useState<boolean>(
    labProfile?.barcodeExtraLabelShowAllTests !== false
  );
  const [extraShowPayment, setExtraShowPayment] = useState<boolean>(
    Boolean(labProfile?.barcodeExtraLabelShowPayment)
  );
  const [extraShowBarcode, setExtraShowBarcode] = useState<boolean>(
    labProfile?.barcodeExtraLabelShowBarcode !== false
  );
  const [extraShowTime, setExtraShowTime] = useState<boolean>(
    labProfile?.barcodeExtraLabelShowTime !== false
  );
  const [previewTab, setPreviewTab] = useState<'TUBE' | 'EXTRA'>('TUBE');

  const loadPrinters = useCallback(async () => {
    setLoadingPrinters(true);
    try {
      const list = await getDesktopPrinters();
      setPrinters(list);
    } finally {
      setLoadingPrinters(false);
    }
  }, []);

  const lastSyncedRevRef = useRef<number | null>(
    typeof labProfile?.settingsRevision === 'number' ? labProfile.settingsRevision : null
  );

  useEffect(() => {
    const incomingRev = typeof labProfile?.settingsRevision === 'number' ? labProfile.settingsRevision : null;
    if (incomingRev === null || incomingRev === lastSyncedRevRef.current) return;
    lastSyncedRevRef.current = incomingRev;

    const nextSize = (labProfile?.barcodeLabelSize || '50x25') as BarcodeLabelSizePreset;
    const nextDims = resolveBarcodeLabelDimensions({
      barcodeLabelSize: nextSize,
      barcodeLabelWidthMm: labProfile?.barcodeLabelWidthMm,
      barcodeLabelHeightMm: labProfile?.barcodeLabelHeightMm,
    });
    const nextOffsetX = Number(labProfile?.barcodeOffsetXMm || 0);
    const nextOffsetY = Number(labProfile?.barcodeOffsetYMm || 0);
    const nextScaleRaw = Number(labProfile?.barcodePrintScale ?? 100);
    const nextScale = Number.isFinite(nextScaleRaw) ? Math.max(65, Math.min(115, Math.round(nextScaleRaw))) : 100;

    setSelectedPrinter(resolveConfiguredBarcodePrinter(labProfile));
    setLabelSize(nextSize);
    setCustomWidthMm(nextDims.widthMm);
    setWidthDraft(String(nextDims.widthMm));
    setCustomHeightMm(nextDims.heightMm);
    setHeightDraft(String(nextDims.heightMm));
    setBarcodeFormat((labProfile?.barcodeFormat || 'SHORT_DASH') as BarcodeFormatMode);
    setBarcodeSymbology(labProfile?.barcodeSymbology === 'CODE128_WITH_QR' ? 'CODE128_WITH_QR' : 'CODE128');
    const nextTubeOpts = resolveTubeClassificationOptionsFromSettings(labProfile);
    setAutoPrintOnSave(Boolean(labProfile?.autoPrintBarcodeOnSave));
    setTubeGroupingMode(nextTubeOpts.tubeGroupingMode || 'UNIFIED_BY_TUBE');
    setSplitHormonesTube(Boolean(nextTubeOpts.splitHormonesTube));
    setSeparateEsrTube(Boolean(nextTubeOpts.separateEsrTube));
    setMergeSerumCompatibleIntoGel(nextTubeOpts.mergeSerumCompatibleIntoGel !== false);
    setSplitByCustomDepartment(Boolean(nextTubeOpts.splitByCustomDepartment));
    setMaxTestsPerTube(normalizeBarcodeMaxTestsPerTube(nextTubeOpts.maxTestsPerTube, 0));
    setTubeSectionRules(sanitizeTubeSectionRules(labProfile?.tubeSectionRules));
    setCopiesPerTube(Number(labProfile?.barcodeCopiesPerTube || 1));
    setOffsetXMm(nextOffsetX);
    setOffsetXDraft(String(nextOffsetX));
    setOffsetYMm(nextOffsetY);
    setOffsetYDraft(String(nextOffsetY));
    setPrintScale(nextScale);
    setShowLabName(labProfile?.barcodeShowLabName !== false);
    setShowAgeSex(labProfile?.barcodeShowAgeSex !== false);
    setShowTime(labProfile?.barcodeShowTime !== false);
    setShowTestCodes(labProfile?.barcodeShowTestCodes !== false);
    setShowTubeColor(labProfile?.barcodeShowTubeColor !== false);
    setExtraLabelEnabled(Boolean(labProfile?.barcodeExtraLabelEnabled));
    setExtraLabelAutoWithTubes(labProfile?.barcodeExtraLabelAutoWithTubes !== false);
    setExtraLabelCopies(Math.max(1, Math.min(3, Math.trunc(Number(labProfile?.barcodeExtraLabelCopies || 1)))));
    setExtraLabelPreset((labProfile?.barcodeExtraLabelPreset as any) || 'PATIENT_INFO');
    setExtraLabelTitle(String(labProfile?.barcodeExtraLabelTitle ?? 'بطاقة تعريف المريض'));
    setExtraLabelCustomNote(String(labProfile?.barcodeExtraLabelCustomNote ?? ''));
    setExtraShowAgeSex(labProfile?.barcodeExtraLabelShowAgeSex !== false);
    setExtraShowPhone(labProfile?.barcodeExtraLabelShowPhone !== false);
    setExtraShowDoctor(labProfile?.barcodeExtraLabelShowDoctor !== false);
    setExtraShowAllTests(labProfile?.barcodeExtraLabelShowAllTests !== false);
    setExtraShowPayment(Boolean(labProfile?.barcodeExtraLabelShowPayment));
    setExtraShowBarcode(labProfile?.barcodeExtraLabelShowBarcode !== false);
    setExtraShowTime(labProfile?.barcodeExtraLabelShowTime !== false);
  }, [labProfile]);

  useEffect(() => {
    void loadPrinters();
  }, [loadPrinters]);

  const effectiveDims = useMemo(
    () =>
      resolveBarcodeLabelDimensions({
        barcodeLabelSize: labelSize,
        barcodeLabelWidthMm: customWidthMm,
        barcodeLabelHeightMm: customHeightMm,
      }),
    [labelSize, customWidthMm, customHeightMm]
  );

  const previewBarcodeText = useMemo(
    () => formatTubeBarcode(1042, 1, barcodeFormat),
    [barcodeFormat]
  );

  const simulatedTubes = useMemo(
    () =>
      partitionSampleTestsToTubes(LIVE_TUBE_SIMULATOR_TESTS, {
        tubeGroupingMode,
        splitHormonesTube,
        separateEsrTube,
        mergeSerumCompatibleIntoGel,
        splitByCustomDepartment,
        maxTestsPerTube,
        tubeSectionRules,
      }),
    [
      tubeGroupingMode,
      splitHormonesTube,
      separateEsrTube,
      mergeSerumCompatibleIntoGel,
      splitByCustomDepartment,
      maxTestsPerTube,
      tubeSectionRules,
    ]
  );

  const applyUnifiedModePreset = () => {
    setTubeGroupingMode('UNIFIED_BY_TUBE');
    setSplitHormonesTube(false);
    setMergeSerumCompatibleIntoGel(true);
    setSplitByCustomDepartment(false);
    setMaxTestsPerTube(0);
    setTubeSectionRules({});
  };

  const applySplitModePreset = () => {
    setTubeGroupingMode('SPLIT_BY_SECTION');
    setSplitHormonesTube(true);
    setMaxTestsPerTube((prev) => (prev > 0 ? prev : 10));
  };

  const handleSectionTubeChange = (sectionKey: string, nextTube: TubeCode, defaultTube: TubeCode) => {
    setTubeSectionRules((prev) => {
      const next = { ...prev };
      if (nextTube === defaultTube) {
        delete next[sectionKey];
      } else {
        next[sectionKey] = nextTube;
      }
      return next;
    });
  };

  const resolveCommittedCalibration = () => {
    const resolvedWidth =
      labelSize === 'custom'
        ? Math.round(parseAsciiNum(widthDraft, customWidthMm, 25, 110) * 10) / 10
        : effectiveDims.widthMm;
    const resolvedHeight =
      labelSize === 'custom'
        ? Math.round(parseAsciiNum(heightDraft, customHeightMm, 15, 80) * 10) / 10
        : effectiveDims.heightMm;
    const resolvedOffsetX = Math.round(parseAsciiNum(offsetXDraft, offsetXMm, -10, 10) * 10) / 10;
    const resolvedOffsetY = Math.round(parseAsciiNum(offsetYDraft, offsetYMm, -10, 10) * 10) / 10;
    const resolvedScale = Math.max(65, Math.min(115, Math.round(Number(printScale || 100))));

    if (labelSize === 'custom') {
      setCustomWidthMm(resolvedWidth);
      setWidthDraft(String(resolvedWidth));
      setCustomHeightMm(resolvedHeight);
      setHeightDraft(String(resolvedHeight));
    }
    setOffsetXMm(resolvedOffsetX);
    setOffsetXDraft(String(resolvedOffsetX));
    setOffsetYMm(resolvedOffsetY);
    setOffsetYDraft(String(resolvedOffsetY));

    return {
      widthMm: resolvedWidth,
      heightMm: resolvedHeight,
      offsetXMm: resolvedOffsetX,
      offsetYMm: resolvedOffsetY,
      scale: resolvedScale,
    };
  };

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      const committed = resolveCommittedCalibration();
      const wsId = getWorkstationId();
      const existingPrefs =
        labProfile?.printerPrefs && typeof labProfile.printerPrefs === 'object'
          ? { ...labProfile.printerPrefs }
          : {};
      existingPrefs[wsId] = {
        ...(existingPrefs[wsId] || {}),
        barcodePrinterName: selectedPrinter,
      };

      await updateLabProfile({
        barcodePrinterName: selectedPrinter,
        printerPrefs: existingPrefs,
        barcodeLabelSize: labelSize,
        barcodeLabelWidthMm: committed.widthMm,
        barcodeLabelHeightMm: committed.heightMm,
        barcodeFormat,
        barcodeSymbology,
        autoPrintBarcodeOnSave: autoPrintOnSave,
        tubeGroupingMode,
        splitHormonesTube,
        separateEsrTube,
        mergeSerumCompatibleIntoGel,
        splitByCustomDepartment,
        barcodeMaxTestsPerTube: normalizeBarcodeMaxTestsPerTube(maxTestsPerTube, 0),
        tubeSectionRules: sanitizeTubeSectionRules(tubeSectionRules),
        barcodeCopiesPerTube: Math.max(1, Math.min(5, Math.trunc(copiesPerTube || 1))),
        barcodeOffsetXMm: committed.offsetXMm,
        barcodeOffsetYMm: committed.offsetYMm,
        barcodePrintScale: committed.scale,
        barcodeShowLabName: showLabName,
        barcodeShowAgeSex: showAgeSex,
        barcodeShowTime: showTime,
        barcodeShowTestCodes: showTestCodes,
        barcodeShowTubeColor: showTubeColor,
        barcodeExtraLabelEnabled: extraLabelEnabled,
        barcodeExtraLabelAutoWithTubes: extraLabelAutoWithTubes,
        barcodeExtraLabelCopies: Math.max(1, Math.min(3, Math.trunc(extraLabelCopies || 1))),
        barcodeExtraLabelPreset: extraLabelPreset,
        barcodeExtraLabelTitle: extraLabelTitle.trim() || 'بطاقة تعريف المريض',
        barcodeExtraLabelCustomNote: extraLabelCustomNote.trim().slice(0, 120),
        barcodeExtraLabelShowAgeSex: extraShowAgeSex,
        barcodeExtraLabelShowPhone: extraShowPhone,
        barcodeExtraLabelShowDoctor: extraShowDoctor,
        barcodeExtraLabelShowAllTests: extraShowAllTests,
        barcodeExtraLabelShowPayment: extraShowPayment,
        barcodeExtraLabelShowBarcode: extraShowBarcode,
        barcodeExtraLabelShowTime: extraShowTime,
      });

      onNotify?.('success', 'تم حفظ إعدادات نظام الباركود والطابعة الحرارية بنجاح');
    } catch (err: any) {
      onNotify?.('error', err?.message || 'فشل حفظ إعدادات الباركود');
    } finally {
      setSaving(false);
    }
  };

  const handleTestPrint = async (silentMode = true) => {
    setTestingPrint(true);
    try {
      const committed = resolveCommittedCalibration();
      const res = await printBarcodeTestLabel({
        labProfile,
        widthMm: committed.widthMm,
        heightMm: committed.heightMm,
        offsetXMm: committed.offsetXMm,
        offsetYMm: committed.offsetYMm,
        scale: committed.scale,
        format: barcodeFormat,
        deviceName: selectedPrinter,
        silent: silentMode,
      });
      if (res.success) {
        onNotify?.(
          'success',
          selectedPrinter
            ? `تم إرسال ملصق المعايرة إلى الطابعة (${selectedPrinter})`
            : 'تم إرسال ملصق المعايرة للطباعة بنجاح'
        );
      } else {
        onNotify?.('error', res.error || 'تعذر طباعة ملصق المعايرة');
      }
    } finally {
      setTestingPrint(false);
    }
  };

  const handleOpenTestLabelPreview = () => {
    const committed = resolveCommittedCalibration();
    const qs = new URLSearchParams({
      widthMm: String(committed.widthMm),
      heightMm: String(committed.heightMm),
      offsetXMm: String(committed.offsetXMm),
      offsetYMm: String(committed.offsetYMm),
      scale: String(committed.scale),
      format: barcodeFormat,
    });
    window.open(`/api/barcode/test-label?${qs.toString()}`, '_blank', 'noopener,noreferrer');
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
    height: '40px',
    padding: '0 10px',
    borderRadius: '8px',
    border: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-input)',
    color: 'var(--text-main)',
    fontSize: '13px',
    fontWeight: 700,
    lineHeight: '1.35',
  };

  const selectStyle: React.CSSProperties = {
    ...inputStyle,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  };

  const parseAsciiNum = (raw: string, fallback: number, min: number, max: number): number => {
    const ascii = raw
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/٫/g, '.')
      .trim();
    const n = Number(ascii);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };

  return (
    <div
      dir="rtl"
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.35fr) minmax(300px, 0.95fr)',
        gap: '14px',
        paddingBottom: '20px',
      }}
    >
      {/* Right Column: Core Configuration */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {/* 1. Tube Barcode Generation & Unified Section Rules */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <TestTube2 size={18} color="#7c3aed" />
              <div>
                <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                  توليد باركود الأنابيب (التيوبات) وتوحيد الأقسام
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  حدّد كيف يدمج النظام التحاليل في كل أنبوب (مثلاً: كل فحوصات السيروم في Gel Tube واحد وCBC في EDTA واحد)
                </div>
              </div>
            </div>
            {Object.keys(tubeSectionRules).length > 0 && (
              <button
                type="button"
                onClick={() => setTubeSectionRules({})}
                style={{
                  padding: '5px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                استعادة التوزيع الافتراضي
              </button>
            )}
          </div>

          {/* Preset Mode Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <button
              type="button"
              onClick={applyUnifiedModePreset}
              style={{
                textAlign: 'right',
                padding: '11px 13px',
                borderRadius: '10px',
                border: `1.5px solid ${tubeGroupingMode === 'UNIFIED_BY_TUBE' && !splitHormonesTube ? '#0f766e' : 'var(--border-color)'}`,
                backgroundColor:
                  tubeGroupingMode === 'UNIFIED_BY_TUBE' && !splitHormonesTube
                    ? 'rgba(15, 118, 110, 0.1)'
                    : 'var(--bg-input)',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                <span style={{ fontSize: '12.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  الوضع الموحّد — Gel Tube واحد للكل
                </span>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 800,
                    padding: '2px 7px',
                    borderRadius: '999px',
                    backgroundColor: '#0f766e',
                    color: '#fff',
                  }}
                >
                  موصى به
                </span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                الكيمياء + السكر + الهرمونات + المناعة والأمصال + الفيتامينات في <strong>جل تيوب أصفر واحد</strong>، وCBC/HbA1c في <strong>EDTA واحد</strong>، بدون تكرار للأنابيب.
              </div>
            </button>

            <button
              type="button"
              onClick={applySplitModePreset}
              style={{
                textAlign: 'right',
                padding: '11px 13px',
                borderRadius: '10px',
                border: `1.5px solid ${tubeGroupingMode === 'SPLIT_BY_SECTION' || splitHormonesTube ? '#0891b2' : 'var(--border-color)'}`,
                backgroundColor:
                  tubeGroupingMode === 'SPLIT_BY_SECTION' || splitHormonesTube
                    ? 'rgba(8, 145, 178, 0.1)'
                    : 'var(--bg-input)',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                <span style={{ fontSize: '12.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  الوضع المفصّل — فصل الهرمونات والأقسام
                </span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                يولّد أنبوب سيروم مستقل للهرمونات والمناعة عن الكيمياء (مناسب للمختبرات الكبيرة ذات الأجهزة المنفصلة).
              </div>
            </button>
          </div>

          {/* Fine-grained Tube Rules */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: '9px',
                border: '1px solid var(--border-color)',
                backgroundColor: mergeSerumCompatibleIntoGel ? 'rgba(217, 119, 6, 0.09)' : 'var(--bg-input)',
                cursor: 'pointer',
                fontSize: '12.5px',
                fontWeight: 700,
              }}
            >
              <input
                type="checkbox"
                checked={mergeSerumCompatibleIntoGel}
                onChange={(e) => setMergeSerumCompatibleIntoGel(e.target.checked)}
              />
              <div>
                <div>دمج السكر (FBS/RBS/OGTT) في الـ Gel Tube الأصفر</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>
                  يُسحب السكر مع الكيمياء على نفس الجل تيوب بدل أنبوب الفلورايد الرمادي
                </div>
              </div>
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: '9px',
                border: '1px solid var(--border-color)',
                backgroundColor: splitHormonesTube ? 'rgba(8, 145, 178, 0.08)' : 'var(--bg-input)',
                cursor: 'pointer',
                fontSize: '12.5px',
                fontWeight: 700,
              }}
            >
              <input
                type="checkbox"
                checked={splitHormonesTube}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setSplitHormonesTube(checked);
                  setTubeGroupingMode(checked ? 'SPLIT_BY_SECTION' : 'UNIFIED_BY_TUBE');
                }}
              />
              <div>
                <div>فصل أنبوب سيروم الهرمونات والمناعة</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>
                  عند الإلغاء تندمج الكيمياء والهرمونات والأمصال في جل تيوب واحد
                </div>
              </div>
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: '9px',
                border: '1px solid var(--border-color)',
                backgroundColor: separateEsrTube ? 'rgba(51, 65, 85, 0.08)' : 'var(--bg-input)',
                cursor: 'pointer',
                fontSize: '12.5px',
                fontWeight: 700,
              }}
            >
              <input
                type="checkbox"
                checked={separateEsrTube}
                onChange={(e) => setSeparateEsrTube(e.target.checked)}
              />
              <div>
                <div>فصل ESR في أنبوب أسود مستقل</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>
                  عند الإلغاء يُدمج ESR مع أنبوب EDTA البنفسجي
                </div>
              </div>
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: '9px',
                border: '1px solid var(--border-color)',
                backgroundColor: autoPrintOnSave ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                cursor: 'pointer',
                fontSize: '12.5px',
                fontWeight: 700,
              }}
            >
              <input
                type="checkbox"
                checked={autoPrintOnSave}
                onChange={(e) => setAutoPrintOnSave(e.target.checked)}
              />
              <div>
                <div>طباعة الباركود تلقائياً عند حفظ مريض جديد</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>
                  يرسل الملصقات صامتاً فور الحفظ (F9) إلى طابعة الباركود
                </div>
              </div>
            </label>

            <div
              style={{
                padding: '8px 12px',
                borderRadius: '9px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                display: 'flex',
                flexDirection: 'column',
                gap: '5px',
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                الحد الأقصى للفحوصات في الأنبوب الواحد
              </div>
              <select
                value={maxTestsPerTube}
                onChange={(e) => setMaxTestsPerTube(normalizeBarcodeMaxTestsPerTube(e.target.value, 0))}
                style={{ ...selectStyle, height: '34px', fontSize: '12px' }}
              >
                {MAX_TESTS_PER_TUBE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                {!MAX_TESTS_PER_TUBE_OPTIONS.some((o) => o.value === maxTestsPerTube) && (
                  <option value={maxTestsPerTube}>تقسيم بعد {maxTestsPerTube} فحصاً</option>
                )}
              </select>
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: '9px',
                border: '1px solid var(--border-color)',
                backgroundColor: splitByCustomDepartment ? 'rgba(124, 58, 237, 0.08)' : 'var(--bg-input)',
                cursor: 'pointer',
                fontSize: '12.5px',
                fontWeight: 700,
              }}
            >
              <input
                type="checkbox"
                checked={splitByCustomDepartment}
                onChange={(e) => setSplitByCustomDepartment(e.target.checked)}
              />
              <div>
                <div>فصل الأنبوب حسب الأقسام المعدّلة يدوياً</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>
                  أبقِه مُغلقاً لمنع تكرار الـ Gel Tube عند اختلاف أسماء الأقسام في الدليل
                </div>
              </div>
            </label>
          </div>

          {/* Section-to-Tube Mapping Table */}
          <div
            style={{
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              overflow: 'hidden',
              backgroundColor: 'var(--bg-input)',
            }}
          >
            <button
              type="button"
              onClick={() => setShowSectionMap((prev) => !prev)}
              style={{
                width: '100%',
                padding: '9px 12px',
                border: 'none',
                borderBottom: showSectionMap ? '1px solid var(--border-color)' : 'none',
                backgroundColor: 'transparent',
                color: 'var(--text-main)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              <span>خريطة توزيع الأقسام على الأنابيب (تخصيص أنبوب كل قسم)</span>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {showSectionMap ? 'إخفاء ▲' : 'عرض وتخصيص ▼'}
              </span>
            </button>

            {showSectionMap && (
              <div style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {STANDARD_TUBE_SECTIONS.map((sec) => {
                  const defaultForMode: TubeCode = splitHormonesTube
                    ? sec.defaultSplitTube
                    : sec.defaultUnifiedTube;
                  const effectiveTube: TubeCode = tubeSectionRules[sec.key] || defaultForMode;
                  const tubeDef = TUBE_DEFINITIONS[effectiveTube] || TUBE_DEFINITIONS.SST;
                  const isCustomRule = Boolean(tubeSectionRules[sec.key]);

                  return (
                    <div
                      key={sec.key}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(0, 1.35fr) minmax(170px, 0.85fr)',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '6px 9px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--bg-card)',
                        border: `1px solid ${isCustomRule ? tubeDef.colorHex : 'var(--border-color)'}`,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span
                            style={{
                              width: '9px',
                              height: '9px',
                              borderRadius: '50%',
                              backgroundColor: tubeDef.colorHex,
                              flexShrink: 0,
                            }}
                          />
                          <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                            {sec.labelAr}
                          </span>
                          {isCustomRule && (
                            <span
                              style={{
                                fontSize: '9.5px',
                                fontWeight: 800,
                                padding: '1px 6px',
                                borderRadius: '999px',
                                backgroundColor: tubeDef.bgTint,
                                color: tubeDef.colorHex,
                              }}
                            >
                              مخصّص
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: '10.5px',
                            color: 'var(--text-muted)',
                            marginTop: '2px',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                          title={sec.examplesAr}
                        >
                          {sec.examplesAr}
                        </div>
                      </div>

                      <select
                        value={effectiveTube}
                        onChange={(e) =>
                          handleSectionTubeChange(sec.key, e.target.value as TubeCode, defaultForMode)
                        }
                        style={{ ...selectStyle, height: '32px', fontSize: '11.5px' }}
                      >
                        {TUBE_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.labelAr}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
                <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', padding: '3px 4px', lineHeight: 1.5 }}>
                  حماية سريرية تلقائية: الفحوصات ذات العينة الثابتة مثل <code>HbA1c</code> و<code>CBC</code> تبقى دائماً على <code>EDTA</code>، و<code>PT/INR</code> على <code>Citrate</code>، و<code>Ferritin/Iron</code> على <code>Gel Tube</code>، إلا إذا خصّصت الفحص نفسه من دليل التحاليل.
                </div>
              </div>
            )}
          </div>

          {/* Live Tube Generation Simulator */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '10px',
              border: '1px solid rgba(15, 118, 110, 0.3)',
              backgroundColor: 'rgba(15, 118, 110, 0.05)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ fontSize: '12px', fontWeight: 900, color: '#0f766e' }}>
                محاكاة فورية لتوليد الباركود (مريض طلب: سكر + يوريا + كرياتينين + TSH + Vit D + CRP + CBC + HbA1c + PT + إدرار)
              </div>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 900,
                  padding: '2px 9px',
                  borderRadius: '999px',
                  backgroundColor: '#0f766e',
                  color: '#fff',
                }}
              >
                {simulatedTubes.length} {simulatedTubes.length === 1 ? 'أنبوب' : 'أنابيب'} / باركود
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {simulatedTubes.map((tb) => (
                <div
                  key={`${tb.tubeSequence}-${tb.tubeCode}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '5px 9px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-card)',
                    border: `1px solid ${tb.colorHex}`,
                    fontSize: '11px',
                    fontWeight: 800,
                  }}
                >
                  <span
                    style={{
                      width: '18px',
                      height: '18px',
                      borderRadius: '50%',
                      backgroundColor: tb.colorHex,
                      color: '#fff',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '10px',
                      fontWeight: 900,
                    }}
                  >
                    {tb.tubeSequence}
                  </span>
                  <span style={{ color: 'var(--text-main)' }}>{tb.shortTagAr}</span>
                  <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: '10.5px', color: 'var(--text-muted)' }}>
                    ({tb.tests.map((t) => t.code).join(', ')})
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Label Visible Elements */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', fontSize: '12px', fontWeight: 800, color: 'var(--text-muted)' }}>
              <Sliders size={14} />
              <span>العناصر الظاهرة على الملصق</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              {[
                { label: 'اسم المختبر', value: showLabName, set: setShowLabName },
                { label: 'العمر والجنس', value: showAgeSex, set: setShowAgeSex },
                { label: 'شارة لون الأنبوب والقسم', value: showTubeColor, set: setShowTubeColor },
                { label: 'رموز الفحوصات', value: showTestCodes, set: setShowTestCodes },
                { label: 'التاريخ والوقت', value: showTime, set: setShowTime },
              ].map((opt) => (
                <label
                  key={opt.label}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 11px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: opt.value ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <input type="checkbox" checked={opt.value} onChange={(e) => opt.set(e.target.checked)} />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* 2. Dedicated Thermal Printer Routing */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Printer size={18} color="#0f766e" />
              <div>
                <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                  طابعة الباركود الحرارية المخصصة (Thermal Label Printer)
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  تُفصل تلقائياً عن طابعة التقارير A4/A5 للطباعة الصامتة الفورية بدون نوافذ حوار
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={loadPrinters}
              disabled={loadingPrinters}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={13} className={loadingPrinters ? 'animate-spin' : ''} />
              <span>تحديث الطابعات</span>
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>اختر طابعة الباركود المثبتة على هذا الجهاز</label>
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

            <div>
              <label style={labelStyle}>صيغة رمز الباركود (توافق أجهزة التحليل)</label>
              <select
                value={barcodeFormat}
                onChange={(e) => setBarcodeFormat(e.target.value as BarcodeFormatMode)}
                style={inputStyle}
              >
                <option value="SHORT_DASH">1042-1 — قصير برقم الأنبوب (موصى به عالمياً)</option>
                <option value="NUMERIC_COMPACT">104201 — رقمي مضغوط Code-128C (للأجهزة الرقمية فقط)</option>
                <option value="PREFIXED">S1042-1 — مسبوق بحرف S + رقم الأنبوب</option>
                <option value="SAMPLE_ONLY">S1042 — رقم العينة فقط (للأجهزة القديمة)</option>
              </select>
            </div>
          </div>

          {/* Label Dimensions */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 0.8fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>مقاس رول الملصقات الحراري</label>
              <select
                value={labelSize}
                onChange={(e) => {
                  const val = e.target.value as BarcodeLabelSizePreset;
                  setLabelSize(val);
                  if (val !== 'custom' && BARCODE_LABEL_PRESETS[val]) {
                    const preset = BARCODE_LABEL_PRESETS[val];
                    setCustomWidthMm(preset.widthMm);
                    setWidthDraft(String(preset.widthMm));
                    setCustomHeightMm(preset.heightMm);
                    setHeightDraft(String(preset.heightMm));
                  }
                }}
                style={selectStyle}
              >
                {(Object.keys(BARCODE_LABEL_PRESETS) as Array<Exclude<BarcodeLabelSizePreset, 'custom'>>).map(
                  (key) => (
                    <option key={key} value={key}>
                      {BARCODE_LABEL_PRESETS[key].label} — {BARCODE_LABEL_PRESETS[key].descriptionAr}
                    </option>
                  )
                )}
                <option value="custom">مقاس مخصص (Custom mm)</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>العرض (mm)</label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                lang="en-US"
                disabled={labelSize !== 'custom'}
                value={labelSize === 'custom' ? widthDraft : String(effectiveDims.widthMm)}
                onChange={(e) => {
                  const raw = e.target.value;
                  setWidthDraft(raw);
                  const trimmed = raw.trim();
                  if (trimmed !== '' && trimmed !== '.') {
                    const parsed = Number(
                      trimmed
                        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
                        .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
                        .replace(/٫/g, '.')
                    );
                    if (Number.isFinite(parsed) && parsed >= 25 && parsed <= 110) {
                      setCustomWidthMm(Math.round(parsed * 10) / 10);
                    }
                  }
                }}
                onBlur={() => {
                  const clamped = Math.round(parseAsciiNum(widthDraft, customWidthMm, 25, 110) * 10) / 10;
                  setCustomWidthMm(clamped);
                  setWidthDraft(String(clamped));
                }}
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace', opacity: labelSize === 'custom' ? 1 : 0.7 }}
              />
            </div>
            <div>
              <label style={labelStyle}>الارتفاع (mm)</label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                lang="en-US"
                disabled={labelSize !== 'custom'}
                value={labelSize === 'custom' ? heightDraft : String(effectiveDims.heightMm)}
                onChange={(e) => {
                  const raw = e.target.value;
                  setHeightDraft(raw);
                  const trimmed = raw.trim();
                  if (trimmed !== '' && trimmed !== '.') {
                    const parsed = Number(
                      trimmed
                        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
                        .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
                        .replace(/٫/g, '.')
                    );
                    if (Number.isFinite(parsed) && parsed >= 15 && parsed <= 80) {
                      setCustomHeightMm(Math.round(parsed * 10) / 10);
                    }
                  }
                }}
                onBlur={() => {
                  const clamped = Math.round(parseAsciiNum(heightDraft, customHeightMm, 15, 80) * 10) / 10;
                  setCustomHeightMm(clamped);
                  setHeightDraft(String(clamped));
                }}
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace', opacity: labelSize === 'custom' ? 1 : 0.7 }}
              />
            </div>
          </div>

          {/* Calibration & Copies */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '8px' }}>
            <div>
              <label style={labelStyle}>إزاحة أفقية X (mm)</label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                lang="en-US"
                value={offsetXDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setOffsetXDraft(raw);
                  const trimmed = raw.trim();
                  if (trimmed !== '' && trimmed !== '-' && trimmed !== '.' && trimmed !== '-.') {
                    setOffsetXMm(parseAsciiNum(raw, offsetXMm, -10, 10));
                  }
                }}
                onBlur={() => {
                  const clamped = parseAsciiNum(offsetXDraft, 0, -10, 10);
                  setOffsetXMm(clamped);
                  setOffsetXDraft(String(clamped));
                }}
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace' }}
              />
            </div>
            <div>
              <label style={labelStyle}>إزاحة عمودية Y (mm)</label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                lang="en-US"
                value={offsetYDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setOffsetYDraft(raw);
                  const trimmed = raw.trim();
                  if (trimmed !== '' && trimmed !== '-' && trimmed !== '.' && trimmed !== '-.') {
                    setOffsetYMm(parseAsciiNum(raw, offsetYMm, -10, 10));
                  }
                }}
                onBlur={() => {
                  const clamped = parseAsciiNum(offsetYDraft, 0, -10, 10);
                  setOffsetYMm(clamped);
                  setOffsetYDraft(String(clamped));
                }}
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace' }}
              />
            </div>
            <div>
              <label style={labelStyle}>حجم المحتوى (%)</label>
              <select
                value={printScale}
                onChange={(e) => setPrintScale(Number(e.target.value) || 100)}
                dir="ltr"
                style={{ ...selectStyle, textAlign: 'center', fontFamily: 'monospace' }}
              >
                {[70, 75, 80, 85, 90, 95, 100, 105, 110].map((pct) => (
                  <option key={pct} value={pct}>
                    {pct}%{pct === 100 ? ' (افتراضي)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>نسخ لكل أنبوب</label>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                lang="en-US"
                value={String(copiesPerTube)}
                onChange={(e) => setCopiesPerTube(Math.trunc(parseAsciiNum(e.target.value, copiesPerTube, 1, 5)))}
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace' }}
              />
            </div>
            <div>
              <label style={labelStyle}>نوع الرمز</label>
              <select
                value={barcodeSymbology}
                onChange={(e) => setBarcodeSymbology(e.target.value as any)}
                style={selectStyle}
              >
                <option value="CODE128">Code-128 فقط</option>
                <option value="CODE128_WITH_QR">Code-128 + QR</option>
              </select>
            </div>
          </div>

          <div
            style={{
              fontSize: '11px',
              color: 'var(--text-muted)',
              backgroundColor: 'var(--bg-input)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '7px 10px',
              lineHeight: 1.5,
            }}
          >
            تلميح المعايرة: إذا ظهر أسفل الملصق مقطوعاً على طابعتك، خفّض <strong>حجم المحتوى</strong> (مثلاً <code>90%</code> أو <code>85%</code>) أو ضع إزاحة عمودية <code>Y</code> سالبة (مثلاً <code>-1.5</code>)، وتأكد من تطابق مقاس الورق في تفضيلات الطابعة بويندوز.
          </div>
        </div>

        {/* 3. Extra Custom Patient / Info Thermal Label */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Barcode size={18} color="#0f766e" />
              <div>
                <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                  ملصق باركود تعريفي إضافي مخصص (Extra Patient / File Label)
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  ملصق إضافي يحمل اسم المريض وتفاصيله أو أي نص يحدده صاحب المختبر لورقة العمل أو الظرف أو كارت المراجعة
                </div>
              </div>
            </div>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                padding: '6px 12px',
                borderRadius: '999px',
                border: `1px solid ${extraLabelEnabled ? '#0f766e' : 'var(--border-color)'}`,
                backgroundColor: extraLabelEnabled ? 'rgba(15, 118, 110, 0.14)' : 'var(--bg-input)',
                color: extraLabelEnabled ? '#0f766e' : 'var(--text-muted)',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={extraLabelEnabled}
                onChange={(e) => {
                  setExtraLabelEnabled(e.target.checked);
                  if (e.target.checked) setPreviewTab('EXTRA');
                }}
              />
              <span>{extraLabelEnabled ? 'مفعّل ✓' : 'تفعيل الملصق الإضافي'}</span>
            </label>
          </div>

          {extraLabelEnabled && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '11px', marginTop: '2px' }}>
              {/* Presets */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)' }}>قالب جاهز:</span>
                {[
                  {
                    id: 'PATIENT_INFO' as const,
                    label: 'بطاقة تعريف المريض',
                    apply: () => {
                      setExtraLabelPreset('PATIENT_INFO');
                      setExtraLabelTitle('بطاقة تعريف المريض');
                      setExtraShowAgeSex(true);
                      setExtraShowPhone(true);
                      setExtraShowDoctor(true);
                      setExtraShowAllTests(true);
                      setExtraShowPayment(false);
                      setExtraShowBarcode(true);
                      setExtraShowTime(true);
                      setPreviewTab('EXTRA');
                    },
                  },
                  {
                    id: 'WORKSHEET_SLIP' as const,
                    label: 'ملصق الظرف / سجل العمل',
                    apply: () => {
                      setExtraLabelPreset('WORKSHEET_SLIP');
                      setExtraLabelTitle('ملف ونتائج المريض');
                      setExtraShowAgeSex(true);
                      setExtraShowPhone(true);
                      setExtraShowDoctor(true);
                      setExtraShowAllTests(true);
                      setExtraShowPayment(true);
                      setExtraShowBarcode(false);
                      setExtraShowTime(true);
                      setPreviewTab('EXTRA');
                    },
                  },
                  {
                    id: 'CUSTOM' as const,
                    label: 'مخصص (حسب اختيارك)',
                    apply: () => {
                      setExtraLabelPreset('CUSTOM');
                      setPreviewTab('EXTRA');
                    },
                  },
                ].map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={preset.apply}
                    style={{
                      padding: '5px 11px',
                      borderRadius: '8px',
                      border: `1px solid ${extraLabelPreset === preset.id ? '#0f766e' : 'var(--border-color)'}`,
                      backgroundColor: extraLabelPreset === preset.id ? 'rgba(15, 118, 110, 0.14)' : 'var(--bg-input)',
                      color: extraLabelPreset === preset.id ? '#0f766e' : 'var(--text-main)',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1.6fr 0.6fr', gap: '8px' }}>
                <div>
                  <label style={labelStyle}>عنوان الملصق الإضافي</label>
                  <input
                    type="text"
                    value={extraLabelTitle}
                    onChange={(e) => {
                      setExtraLabelTitle(e.target.value);
                      setExtraLabelPreset('CUSTOM');
                    }}
                    placeholder="مثال: بطاقة المريض / ملف المختبر"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>نص أو تفاصيل إضافية يحددها صاحب المختبر</label>
                  <input
                    type="text"
                    value={extraLabelCustomNote}
                    onChange={(e) => {
                      setExtraLabelCustomNote(e.target.value);
                      setExtraLabelPreset('CUSTOM');
                    }}
                    placeholder="مثال: يرجى إحضار هذا الكارت عند استلام النتيجة"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>عدد النسخ</label>
                  <select
                    value={extraLabelCopies}
                    onChange={(e) => setExtraLabelCopies(Math.max(1, Math.min(3, Number(e.target.value) || 1)))}
                    dir="ltr"
                    style={{ ...selectStyle, textAlign: 'center', fontFamily: 'monospace' }}
                  >
                    {[1, 2, 3].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {[
                  { label: 'طباعة تلقائية مع ملصقات الأنابيب', value: extraLabelAutoWithTubes, set: setExtraLabelAutoWithTubes },
                  { label: 'العمر والجنس', value: extraShowAgeSex, set: setExtraShowAgeSex },
                  { label: 'رقم هاتف المريض', value: extraShowPhone, set: setExtraShowPhone },
                  { label: 'الطبيب المحيل', value: extraShowDoctor, set: setExtraShowDoctor },
                  { label: 'جميع التحاليل المطلوبة', value: extraShowAllTests, set: setExtraShowAllTests },
                  { label: 'حالة الدفع / المتبقي', value: extraShowPayment, set: setExtraShowPayment },
                  { label: 'رمز باركود العينة', value: extraShowBarcode, set: setExtraShowBarcode },
                  { label: 'التاريخ والوقت', value: extraShowTime, set: setExtraShowTime },
                ].map((opt) => (
                  <label
                    key={opt.label}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '5px 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: opt.value ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={opt.value}
                      onChange={(e) => {
                        opt.set(e.target.checked);
                        setPreviewTab('EXTRA');
                      }}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Left Column: Live Preview & Calibration Actions */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Barcode size={18} color="#0284c7" />
              <div>
                <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                  معاينة حية للملصق الحراري ({effectiveDims.widthMm}×{effectiveDims.heightMm} mm)
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  {previewTab === 'EXTRA'
                    ? 'تمثيل فوري للملصق التعريفي الإضافي المخصص'
                    : 'تمثيل فوري لتصميم ملصق الأنبوب قبل الطباعة الفعلية'}
                </div>
              </div>
            </div>
            <div style={{ display: 'inline-flex', borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--border-color)' }}>
              <button
                type="button"
                onClick={() => setPreviewTab('TUBE')}
                style={{
                  padding: '4px 10px',
                  fontSize: '11px',
                  fontWeight: 800,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: previewTab === 'TUBE' ? '#0284c7' : 'var(--bg-input)',
                  color: previewTab === 'TUBE' ? '#fff' : 'var(--text-muted)',
                }}
              >
                ملصق الأنبوب
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab('EXTRA')}
                style={{
                  padding: '4px 10px',
                  fontSize: '11px',
                  fontWeight: 800,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: previewTab === 'EXTRA' ? '#0f766e' : 'var(--bg-input)',
                  color: previewTab === 'EXTRA' ? '#fff' : 'var(--text-muted)',
                }}
              >
                الملصق الإضافي
              </button>
            </div>
          </div>

          {/* Scaled White Thermal Label Preview */}
          <div
            style={{
              backgroundColor: '#0f172a',
              borderRadius: '10px',
              padding: '22px 14px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px',
            }}
          >
            <div
              style={{
                width: `${Math.min(280, Math.round(effectiveDims.widthMm * 5.2))}px`,
                height: `${Math.max(104, Math.min(210, Math.round(effectiveDims.heightMm * 5.2)))}px`,
                backgroundColor: '#ffffff',
                color: '#000000',
                borderRadius: '4px',
                overflow: 'hidden',
                boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                border: '1px dashed rgba(0,0,0,0.3)',
                position: 'relative',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  padding: `${Math.max(2, Math.round((0.85 + Math.max(0, offsetYMm)) * 4.2))}px ${Math.max(4, Math.round((1.4 - Math.min(0, offsetXMm)) * 4.2))}px ${Math.max(4, Math.round((2.3 + Math.max(0, -offsetYMm)) * 4.2))}px ${Math.max(4, Math.round((1.4 + Math.max(0, offsetXMm)) * 4.2))}px`,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '2px',
                  transform: `scale(${Math.round(printScale) / 100})`,
                  transformOrigin: 'top center',
                  transition: 'padding 120ms ease, transform 120ms ease',
                }}
              >
                {previewTab === 'EXTRA' ? (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderBottom: '1px solid #000',
                        paddingBottom: '2px',
                        fontSize: '10px',
                        fontWeight: 900,
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '62%' }}>
                        {extraLabelTitle.trim() || 'بطاقة تعريف المريض'}
                      </span>
                      <span dir="ltr" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontFamily: 'monospace' }}>
                        <span>#1042</span>
                        <span style={{ background: '#000', color: '#fff', padding: '0 4px', borderRadius: '2px', fontSize: '8.5px' }}>
                          INFO
                        </span>
                      </span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: extraShowBarcode ? '11px' : '13px', fontWeight: 900 }}>
                      <span>علي محمد حسن</span>
                      {extraShowAgeSex && <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: '10px' }}>34y/M</span>}
                    </div>

                    {(extraShowPhone || extraShowDoctor || extraShowPayment) && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '8.8px', fontWeight: 800, overflow: 'hidden', whiteSpace: 'nowrap' }}>
                        {extraShowPhone && <span dir="ltr">07701234567</span>}
                        {extraShowDoctor && <span>· د. حيدر كريم</span>}
                        {extraShowPayment && (
                          <span style={{ background: '#000', color: '#fff', padding: '0 4px', borderRadius: '2px', fontSize: '8px' }}>
                            متبقي: 15,000 د.ع
                          </span>
                        )}
                      </div>
                    )}

                    {extraLabelCustomNote.trim() && (
                      <div style={{ fontSize: '8.5px', fontWeight: 800, borderRight: '2px solid #000', paddingRight: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {extraLabelCustomNote.trim()}
                      </div>
                    )}

                    {extraShowBarcode && (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '1px 0' }}>
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                          <div
                            style={{
                              width: '82%',
                              height: `${effectiveDims.heightMm <= 21 ? 16 : effectiveDims.heightMm >= 34 ? 28 : 20}px`,
                              backgroundImage:
                                'repeating-linear-gradient(90deg, #000 0 2px, #fff 2px 3.5px, #000 3.5px 4.5px, #fff 4.5px 7px, #000 7px 10px, #fff 10px 11.5px)',
                            }}
                          />
                          <div dir="ltr" style={{ fontFamily: 'monospace', fontSize: '8.5px', fontWeight: 900, letterSpacing: '1px' }}>
                            S1042
                          </div>
                        </div>
                      </div>
                    )}

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderTop: '1px solid #000',
                        paddingTop: '2px',
                        fontSize: '8.2px',
                        fontWeight: 800,
                      }}
                    >
                      <span dir="ltr">{extraShowAllTests ? 'CBC, FBS, TSH, HbA1c' : ''}</span>
                      <span dir="ltr">{extraShowTime ? '10/12/26 16:50' : ''}</span>
                    </div>
                  </>
                ) : (
                  <>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    borderBottom: '1px solid #000',
                    paddingBottom: '2px',
                    fontSize: '10px',
                    fontWeight: 900,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '58%' }}>
                    {showLabName ? labProfile?.labName || 'مختبر لابريو الطبي' : ''}
                  </span>
                  <span dir="ltr" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontFamily: 'monospace' }}>
                    <span>#1042</span>
                    <span style={{ background: '#000', color: '#fff', padding: '0 4px', borderRadius: '2px', fontSize: '9px' }}>
                      [1/3]
                    </span>
                  </span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', fontWeight: 900 }}>
                  <span>علي محمد حسن</span>
                  {showAgeSex && <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: '10px' }}>34y/M</span>}
                </div>

                {showTubeColor && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9px', fontWeight: 900 }}>
                    <span style={{ background: '#000', color: '#fff', padding: '1px 5px', borderRadius: '3px' }}>
                      أنبوب بنفسجي
                    </span>
                    <span dir="ltr">Hematology</span>
                  </div>
                )}

                {/* Visual Barcode Bars */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '1px 0' }}>
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div
                      style={{
                        width: '88%',
                        height: `${effectiveDims.heightMm <= 21 ? 22 : effectiveDims.heightMm >= 34 ? 40 : 28}px`,
                        backgroundImage:
                          'repeating-linear-gradient(90deg, #000 0 2px, #fff 2px 3.5px, #000 3.5px 4.5px, #fff 4.5px 7px, #000 7px 10px, #fff 10px 11.5px)',
                      }}
                    />
                    <div dir="ltr" style={{ fontFamily: 'monospace', fontSize: '9.5px', fontWeight: 900, letterSpacing: '1.2px', marginTop: '1px' }}>
                      {previewBarcodeText}
                    </div>
                  </div>
                  {barcodeSymbology === 'CODE128_WITH_QR' && (
                    <div
                      style={{
                        width: '32px',
                        height: '32px',
                        border: '2px solid #000',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '8px',
                        fontWeight: 900,
                      }}
                    >
                      QR
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    borderTop: '1px solid #000',
                    paddingTop: '2px',
                    fontSize: '8.5px',
                    fontWeight: 800,
                  }}
                >
                  <span dir="ltr">{showTestCodes ? 'CBC, HbA1c' : ''}</span>
                  <span dir="ltr">{showTime ? '28/11/26 16:50' : ''}</span>
                </div>
                  </>
                )}
              </div>
            </div>

            <div dir="ltr" style={{ fontSize: '10.5px', color: '#cbd5e1', fontFamily: 'monospace', textAlign: 'center' }}>
              {effectiveDims.widthMm}×{effectiveDims.heightMm}mm · X:{offsetXMm}mm · Y:{offsetYMm}mm · Scale:{printScale}%
            </div>

            <div style={{ fontSize: '11px', color: '#94a3b8', textAlign: 'center' }}>
              يدعم كافة الطابعات الحرارية: Zebra · Xprinter · TSC · Rongta · Gprinter · Brother
            </div>
          </div>

          {/* Action Buttons */}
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
              <span>حفظ إعدادات الباركود والطابعة</span>
            </button>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                onClick={() => handleTestPrint(true)}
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
                {testingPrint ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                <span>طباعة ملصق معايرة</span>
              </button>

              <button
                type="button"
                onClick={handleOpenTestLabelPreview}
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
                <span>معاينة المعايرة</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleTestPrint(false)}
              disabled={testingPrint}
              style={{
                height: '32px',
                borderRadius: '8px',
                border: '1px dashed var(--border-color)',
                backgroundColor: 'transparent',
                color: 'var(--text-muted)',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: testingPrint ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              <Printer size={13} />
              <span>طباعة المعايرة عبر حوار النظام (عند الحاجة)</span>
            </button>
          </div>
        </div>

        {/* Scanner Tip Box */}
        <div
          style={{
            ...cardStyle,
            backgroundColor: 'rgba(15, 118, 110, 0.06)',
            borderColor: 'rgba(15, 118, 110, 0.25)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '13px', fontWeight: 800, color: '#0f766e' }}>
            <CheckCircle2 size={16} />
            <span>دعم قارئ الباركود USB وأجهزة التحليل (ASTM/HL7)</span>
          </div>
          <ul style={{ margin: 0, paddingRight: '18px', fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.7 }}>
            <li>أي قارئ باركود USB يعمل فوراً (Plug &amp; Play) — امسح أي أنبوب لفتح العينة أو تأكيد استلامها.</li>
            <li>أجهزة التحليل المربوطة تطابق باركود الأنبوب (<code>1042-1</code>) تلقائياً وتحدّث حالة الأنبوب إلى قيد التحليل.</li>
            <li>يمكنك تخصيص نوع الأنبوب لكل فحص منفرد من تبويب <strong>دليل التحاليل والأسعار</strong>.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
