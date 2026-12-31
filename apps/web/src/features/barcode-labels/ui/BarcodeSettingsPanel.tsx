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
  RotateCw,
  RotateCcw,
  Cpu,
  Monitor,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Search,
  Settings2,
  Wrench,
  AlertTriangle,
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
  inspectDesktopPrinter,
  isDesktopPrinterToolsAvailable,
  openDesktopPrinterSettings,
  type DesktopPrinterInspectionResult,
  type ElectronPrinterInfo,
} from '../../../lib/printHelper';
import {
  BARCODE_PRINTER_QUICK_PRESETS,
  DEFAULT_BARCODE_ADVANCED_CONFIG,
  formatBarcodeTubeTag,
  formatBarcodeTimestamp,
  resolveBarcodePhysicalGeometry,
  resolveEffectiveBarcodeProfile,
  type BarcodeBarHeightMode,
  type BarcodeDriverMode,
  type BarcodeLayoutStyle,
  type BarcodePrinterQuickPreset,
  type BarcodePrintMode,
  type BarcodeQuietZoneMode,
  type BarcodeRotationDeg,
  type BarcodeTimeFormat,
  type BarcodeTubeTagLang,
} from '../../../lib/barcodeConfig';
import { buildBarcodeTestLabelUrl, printBarcodeTestLabel } from '../api/barcodeApi';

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
  const [hasDesktopPrinterTools, setHasDesktopPrinterTools] = useState(false);
  const [inspectingPrinter, setInspectingPrinter] = useState(false);
  const [openingPrinterSettings, setOpeningPrinterSettings] = useState<'preferences' | 'properties' | null>(null);
  const [printerDiag, setPrinterDiag] = useState<DesktopPrinterInspectionResult | null>(null);

  const initialEffective = useMemo(
    () => resolveEffectiveBarcodeProfile(labProfile, getWorkstationId()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [selectedPrinter, setSelectedPrinter] = useState<string>(
    () => initialEffective.barcodePrinterName
  );
  const [localOverrideEnabled, setLocalOverrideEnabled] = useState<boolean>(
    () => initialEffective.barcodeLocalOverrideEnabled
  );
  const [labelSize, setLabelSize] = useState<BarcodeLabelSizePreset>(
    () => initialEffective.barcodeLabelSize
  );
  const [customWidthMm, setCustomWidthMm] = useState<number>(
    () => initialEffective.barcodeLabelWidthMm
  );
  const [widthDraft, setWidthDraft] = useState<string>(
    () => String(initialEffective.barcodeLabelWidthMm)
  );
  const [customHeightMm, setCustomHeightMm] = useState<number>(
    () => initialEffective.barcodeLabelHeightMm
  );
  const [heightDraft, setHeightDraft] = useState<string>(
    () => String(initialEffective.barcodeLabelHeightMm)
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
    () => initialEffective.barcodeOffsetXMm
  );
  const [offsetXDraft, setOffsetXDraft] = useState<string>(
    () => String(initialEffective.barcodeOffsetXMm)
  );
  const [offsetYMm, setOffsetYMm] = useState<number>(
    () => initialEffective.barcodeOffsetYMm
  );
  const [offsetYDraft, setOffsetYDraft] = useState<string>(
    () => String(initialEffective.barcodeOffsetYMm)
  );
  const [printScale, setPrintScale] = useState<number>(
    () => initialEffective.barcodePrintScale
  );
  const [rotationDeg, setRotationDeg] = useState<BarcodeRotationDeg>(
    () => initialEffective.barcodeRotationDeg
  );
  const [driverMode, setDriverMode] = useState<BarcodeDriverMode>(
    () => initialEffective.barcodeDriverMode
  );
  const [printMode, setPrintMode] = useState<BarcodePrintMode>(
    () => initialEffective.barcodePrintMode
  );
  const [layoutStyle, setLayoutStyle] = useState<BarcodeLayoutStyle>(
    () => initialEffective.barcodeLayoutStyle
  );
  const [barHeightMode, setBarHeightMode] = useState<BarcodeBarHeightMode>(
    () => initialEffective.barcodeBarHeightMode
  );
  const [quietZoneMode, setQuietZoneMode] = useState<BarcodeQuietZoneMode>(
    () => initialEffective.barcodeQuietZoneMode
  );
  const [highContrast, setHighContrast] = useState<boolean>(
    () => initialEffective.barcodeHighContrast
  );
  const [fontScale, setFontScale] = useState<number>(
    () => initialEffective.barcodeFontScale
  );
  const [showHumanText, setShowHumanText] = useState<boolean>(
    () => initialEffective.barcodeShowHumanText
  );
  const [tubeTagLang, setTubeTagLang] = useState<BarcodeTubeTagLang>(
    () => initialEffective.barcodeTubeTagLang
  );
  const [timeFormat, setTimeFormat] = useState<BarcodeTimeFormat>(
    () => initialEffective.barcodeTimeFormat
  );
  const [showAdvancedAnalyzerOptions, setShowAdvancedAnalyzerOptions] = useState<boolean>(false);
  const [showLabName, setShowLabName] = useState<boolean>(labProfile?.barcodeShowLabName !== false);
  const [showAgeSex, setShowAgeSex] = useState<boolean>(labProfile?.barcodeShowAgeSex !== false);
  const [showTime, setShowTime] = useState<boolean>(() => initialEffective.barcodeTimeFormat !== 'NONE');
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

    const nextEff = resolveEffectiveBarcodeProfile(labProfile, getWorkstationId());

    setSelectedPrinter(nextEff.barcodePrinterName);
    setLocalOverrideEnabled(nextEff.barcodeLocalOverrideEnabled);
    setLabelSize(nextEff.barcodeLabelSize);
    setCustomWidthMm(nextEff.barcodeLabelWidthMm);
    setWidthDraft(String(nextEff.barcodeLabelWidthMm));
    setCustomHeightMm(nextEff.barcodeLabelHeightMm);
    setHeightDraft(String(nextEff.barcodeLabelHeightMm));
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
    setOffsetXMm(nextEff.barcodeOffsetXMm);
    setOffsetXDraft(String(nextEff.barcodeOffsetXMm));
    setOffsetYMm(nextEff.barcodeOffsetYMm);
    setOffsetYDraft(String(nextEff.barcodeOffsetYMm));
    setPrintScale(nextEff.barcodePrintScale);
    setRotationDeg(nextEff.barcodeRotationDeg);
    setDriverMode(nextEff.barcodeDriverMode);
    setPrintMode(nextEff.barcodePrintMode);
    setLayoutStyle(nextEff.barcodeLayoutStyle);
    setBarHeightMode(nextEff.barcodeBarHeightMode);
    setQuietZoneMode(nextEff.barcodeQuietZoneMode);
    setHighContrast(nextEff.barcodeHighContrast);
    setFontScale(nextEff.barcodeFontScale);
    setShowHumanText(nextEff.barcodeShowHumanText);
    setTubeTagLang(nextEff.barcodeTubeTagLang);
    setTimeFormat(nextEff.barcodeTimeFormat);
    setShowLabName(labProfile?.barcodeShowLabName !== false);
    setShowAgeSex(labProfile?.barcodeShowAgeSex !== false);
    setShowTime(nextEff.barcodeTimeFormat !== 'NONE');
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
    setHasDesktopPrinterTools(isDesktopPrinterToolsAvailable());
    void loadPrinters();
  }, [loadPrinters]);

  const inspectSeqRef = useRef(0);

  const handleInspectPrinter = async () => {
    const seq = ++inspectSeqRef.current;
    const targetPrinter = selectedPrinter;
    setInspectingPrinter(true);
    try {
      const res = await inspectDesktopPrinter(targetPrinter);
      if (inspectSeqRef.current !== seq) return;
      setPrinterDiag(res);
      if (!res.success) {
        onNotify?.('error', res.error || 'تعذر قراءة إعدادات الطابعة من ويندوز');
      }
    } finally {
      if (inspectSeqRef.current === seq) {
        setInspectingPrinter(false);
      }
    }
  };

  const handleOpenPrinterSettings = async (mode: 'preferences' | 'properties') => {
    setOpeningPrinterSettings(mode);
    try {
      const res = await openDesktopPrinterSettings({
        deviceName: selectedPrinter,
        mode,
      });
      if (res.success) {
        onNotify?.(
          'info',
          mode === 'properties'
            ? `تم فتح خصائص الطابعة (${res.printerName || selectedPrinter || 'الافتراضية'}) — افتح Advanced ← Printing Defaults لتثبيت المقاس`
            : `تم فتح تفضيلات الطابعة (${res.printerName || selectedPrinter || 'الافتراضية'}) في ويندوز`
        );
      } else {
        onNotify?.('error', res.error || 'تعذر فتح إعدادات الطابعة في ويندوز');
      }
    } finally {
      setOpeningPrinterSettings(null);
    }
  };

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
        ? Math.round(parseAsciiNum(widthDraft, customWidthMm, 20, 110) * 10) / 10
        : effectiveDims.widthMm;
    const resolvedHeight =
      labelSize === 'custom'
        ? Math.round(parseAsciiNum(heightDraft, customHeightMm, 15, 110) * 10) / 10
        : effectiveDims.heightMm;
    const resolvedOffsetX = Math.round(parseAsciiNum(offsetXDraft, offsetXMm, -10, 10) * 10) / 10;
    const resolvedOffsetY = Math.round(parseAsciiNum(offsetYDraft, offsetYMm, -10, 10) * 10) / 10;
    const resolvedScale = Math.max(65, Math.min(115, Math.round(Number(printScale || 100))));
    const resolvedFontScale = Math.max(85, Math.min(120, Math.round(Number(fontScale || 100))));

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
      fontScale: resolvedFontScale,
    };
  };

  const applyQuickPrinterPreset = (preset: BarcodePrinterQuickPreset) => {
    const p = preset.patch;
    if (p.barcodeLabelSize) {
      setLabelSize(p.barcodeLabelSize);
      const dims = resolveBarcodeLabelDimensions({
        barcodeLabelSize: p.barcodeLabelSize,
        barcodeLabelWidthMm: p.barcodeLabelWidthMm,
        barcodeLabelHeightMm: p.barcodeLabelHeightMm,
      });
      setCustomWidthMm(dims.widthMm);
      setWidthDraft(String(dims.widthMm));
      setCustomHeightMm(dims.heightMm);
      setHeightDraft(String(dims.heightMm));
    }
    if (p.barcodeOffsetXMm !== undefined) {
      setOffsetXMm(p.barcodeOffsetXMm);
      setOffsetXDraft(String(p.barcodeOffsetXMm));
    }
    if (p.barcodeOffsetYMm !== undefined) {
      setOffsetYMm(p.barcodeOffsetYMm);
      setOffsetYDraft(String(p.barcodeOffsetYMm));
    }
    if (p.barcodePrintScale !== undefined) setPrintScale(p.barcodePrintScale);
    if (p.barcodeRotationDeg !== undefined) setRotationDeg(p.barcodeRotationDeg);
    if (p.barcodeDriverMode !== undefined) setDriverMode(p.barcodeDriverMode);
    if (p.barcodePrintMode !== undefined) setPrintMode(p.barcodePrintMode);
    if (p.barcodeLayoutStyle !== undefined) setLayoutStyle(p.barcodeLayoutStyle);
    if (p.barcodeBarHeightMode !== undefined) setBarHeightMode(p.barcodeBarHeightMode);
    if (p.barcodeQuietZoneMode !== undefined) setQuietZoneMode(p.barcodeQuietZoneMode);
    if (p.barcodeHighContrast !== undefined) setHighContrast(p.barcodeHighContrast);
    if (p.barcodeFontScale !== undefined) setFontScale(p.barcodeFontScale);
    if (p.barcodeShowHumanText !== undefined) setShowHumanText(p.barcodeShowHumanText);
    if (p.barcodeTubeTagLang !== undefined) setTubeTagLang(p.barcodeTubeTagLang);
    if (p.barcodeTimeFormat !== undefined) {
      setTimeFormat(p.barcodeTimeFormat);
      setShowTime(p.barcodeTimeFormat !== 'NONE');
    }
    onNotify?.('info', `تم تطبيق قالب «${preset.labelAr}» — اضغط «طباعة ملصق معايرة» للتجربة أو «حفظ» للاعتماد`);
  };

  const resetCalibrationDefaults = () => {
    setOffsetXMm(0);
    setOffsetXDraft('0');
    setOffsetYMm(0);
    setOffsetYDraft('0');
    setPrintScale(100);
    setRotationDeg(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeRotationDeg);
    setDriverMode(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeDriverMode);
    setPrintMode(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodePrintMode);
    setLayoutStyle(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeLayoutStyle);
    setBarHeightMode(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeBarHeightMode);
    setQuietZoneMode(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeQuietZoneMode);
    setHighContrast(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeHighContrast);
    setFontScale(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeFontScale);
    setShowHumanText(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeShowHumanText);
    setTubeTagLang(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeTubeTagLang);
    setTimeFormat(DEFAULT_BARCODE_ADVANCED_CONFIG.barcodeTimeFormat);
    setShowTime(true);
    onNotify?.('info', 'تمت استعادة افتراضيات المعايرة والاتجاه — اضغط «حفظ» لتأكيد التغييرات');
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
      const nextWsEntry: Record<string, any> = {
        ...(existingPrefs[wsId] || {}),
        barcodePrinterName: selectedPrinter,
        barcodeLocalOverrideEnabled: localOverrideEnabled,
      };
      if (localOverrideEnabled) {
        nextWsEntry.barcodeLabelSize = labelSize;
        nextWsEntry.barcodeLabelWidthMm = committed.widthMm;
        nextWsEntry.barcodeLabelHeightMm = committed.heightMm;
        nextWsEntry.barcodeOffsetXMm = committed.offsetXMm;
        nextWsEntry.barcodeOffsetYMm = committed.offsetYMm;
        nextWsEntry.barcodePrintScale = committed.scale;
        nextWsEntry.barcodeRotationDeg = rotationDeg;
        nextWsEntry.barcodeDriverMode = driverMode;
        nextWsEntry.barcodePrintMode = printMode;
      }
      existingPrefs[wsId] = nextWsEntry;

      const resolvedTimeFmt: BarcodeTimeFormat = showTime
        ? timeFormat === 'NONE'
          ? 'DATE_TIME'
          : timeFormat
        : 'NONE';

      const settingsPatch: Record<string, any> = {
        printerPrefs: existingPrefs,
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
        barcodeLayoutStyle: layoutStyle,
        barcodeBarHeightMode: barHeightMode,
        barcodeQuietZoneMode: quietZoneMode,
        barcodeHighContrast: highContrast,
        barcodeFontScale: committed.fontScale,
        barcodeShowHumanText: showHumanText,
        barcodeTubeTagLang: tubeTagLang,
        barcodeTimeFormat: resolvedTimeFmt,
        barcodeShowLabName: showLabName,
        barcodeShowAgeSex: showAgeSex,
        barcodeShowTime: resolvedTimeFmt !== 'NONE',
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
      };

      // When local workstation override is OFF, persist printer/size/offset/rotation/driver/mode globally too.
      if (!localOverrideEnabled) {
        settingsPatch.barcodePrinterName = selectedPrinter;
        settingsPatch.barcodeLabelSize = labelSize;
        settingsPatch.barcodeLabelWidthMm = committed.widthMm;
        settingsPatch.barcodeLabelHeightMm = committed.heightMm;
        settingsPatch.barcodeOffsetXMm = committed.offsetXMm;
        settingsPatch.barcodeOffsetYMm = committed.offsetYMm;
        settingsPatch.barcodePrintScale = committed.scale;
        settingsPatch.barcodeRotationDeg = rotationDeg;
        settingsPatch.barcodeDriverMode = driverMode;
        settingsPatch.barcodePrintMode = printMode;
      }

      await updateLabProfile(settingsPatch);

      onNotify?.(
        'success',
        localOverrideEnabled
          ? 'تم حفظ معايرة الطابعة محلياً لهذا الجهاز وبقية الإعدادات للمختبر بنجاح'
          : 'تم حفظ إعدادات نظام الباركود والطابعة الحرارية بنجاح'
      );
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
      const resolvedTimeFmt: BarcodeTimeFormat = showTime
        ? timeFormat === 'NONE'
          ? 'DATE_TIME'
          : timeFormat
        : 'NONE';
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
        rotationDeg,
        driverMode,
        printMode: silentMode ? printMode : 'SYSTEM_DIALOG',
        layoutStyle,
        barHeightMode,
        quietZoneMode,
        highContrast,
        fontScale: committed.fontScale,
        showHumanText,
        tubeTagLang,
        timeFormat: resolvedTimeFmt,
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
    const resolvedTimeFmt: BarcodeTimeFormat = showTime
      ? timeFormat === 'NONE'
        ? 'DATE_TIME'
        : timeFormat
      : 'NONE';
    const previewUrl = buildBarcodeTestLabelUrl({
      labProfile,
      widthMm: committed.widthMm,
      heightMm: committed.heightMm,
      offsetXMm: committed.offsetXMm,
      offsetYMm: committed.offsetYMm,
      scale: committed.scale,
      format: barcodeFormat,
      rotationDeg,
      driverMode,
      printMode,
      layoutStyle,
      barHeightMode,
      quietZoneMode,
      highContrast,
      fontScale: committed.fontScale,
      showHumanText,
      tubeTagLang,
      timeFormat: resolvedTimeFmt,
    });
    window.open(previewUrl, '_blank', 'noopener,noreferrer');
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
                { label: 'التاريخ والوقت', value: showTime, set: (v: boolean) => { setShowTime(v); setTimeFormat(v ? (timeFormat === 'NONE' ? 'DATE_TIME' : timeFormat) : 'NONE'); } },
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

        {/* 2. Dedicated Thermal Printer Routing & Universal Compatibility */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Printer size={18} color="#0f766e" />
              <div>
                <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                  طابعة الباركود الحرارية المخصصة (Thermal Label Printer)
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  تُفصل تلقائياً عن طابعة التقارير A4/A5 مع تحكم كامل بالاتجاه والتعريف وقراءة أجهزة التحليل
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={resetCalibrationDefaults}
                title="استعادة افتراضيات الاتجاه والمعايرة والتصميم"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-muted)',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <RotateCcw size={13} />
                <span>استعادة الافتراضي</span>
              </button>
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
          </div>

          {/* One-Click Universal Printer & Analyzer Quick Presets */}
          <div
            style={{
              padding: '9px 11px',
              borderRadius: '10px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              display: 'flex',
              flexDirection: 'column',
              gap: '7px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)' }}>
              <Sparkles size={13} color="#0f766e" />
              <span>قوالب تهيئة سريعة حسب نوع الطابعة أو جهاز التحليل (نقرة واحدة):</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {BARCODE_PRINTER_QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyQuickPrinterPreset(preset)}
                  title={preset.subtitleAr}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: '1px',
                  }}
                >
                  <span>{preset.labelAr}</span>
                  <span style={{ fontSize: '9.8px', fontWeight: 600, color: 'var(--text-muted)' }}>
                    {preset.subtitleAr}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>اختر طابعة الباركود المثبتة على هذا الجهاز</label>
              <select
                value={selectedPrinter}
                onChange={(e) => {
                  inspectSeqRef.current += 1;
                  setSelectedPrinter(e.target.value);
                  setPrinterDiag(null);
                  setInspectingPrinter(false);
                }}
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

          {/* Windows Printer Direct Diagnostics & Quick Settings Launcher (Desktop Only) */}
          {hasDesktopPrinterTools && (
            <div
              style={{
                padding: '9px 11px',
                borderRadius: '10px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                  <Wrench size={14} color="#0284c7" />
                  <span>أدوات فحص وضبط طابعة ويندوز السريعة</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={handleInspectPrinter}
                    disabled={inspectingPrinter}
                    style={{
                      height: '30px',
                      padding: '0 10px',
                      borderRadius: '7px',
                      border: '1px solid rgba(2, 132, 199, 0.45)',
                      backgroundColor: 'rgba(2, 132, 199, 0.1)',
                      color: '#0284c7',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: inspectingPrinter ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    {inspectingPrinter ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
                    <span>فحص إعدادات الطابعة</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenPrinterSettings('preferences')}
                    disabled={openingPrinterSettings !== null}
                    title="فتح نافذة Printing Preferences مباشرة لضبط المقاس والوحدة MM وGap Height"
                    style={{
                      height: '30px',
                      padding: '0 10px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-card)',
                      color: 'var(--text-main)',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: openingPrinterSettings !== null ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <Settings2 size={12} />
                    <span>تفضيلات الطابعة (Preferences)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenPrinterSettings('properties')}
                    disabled={openingPrinterSettings !== null}
                    title="فتح Printer Properties مباشرة للوصول إلى Advanced → Printing Defaults حتى لو كانت رمادية في إعدادات ويندوز"
                    style={{
                      height: '30px',
                      padding: '0 10px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-card)',
                      color: 'var(--text-main)',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: openingPrinterSettings !== null ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <Sliders size={12} />
                    <span>خصائص / الافتراضيات (Defaults)</span>
                  </button>
                </div>
              </div>

              {printerDiag && printerDiag.success && (() => {
                const rawWinW = Number(printerDiag.paperWidthMm || 0);
                const rawWinH = Number(printerDiag.paperHeightMm || 0);
                // In .NET PageSettings, PaperSize stays Portrait even when Landscape=true;
                // Bounds (or Landscape-swapped PaperSize) represents the actual printable dimensions.
                const effWinW =
                  Number(printerDiag.boundsWidthMm || 0) > 0
                    ? Number(printerDiag.boundsWidthMm)
                    : printerDiag.landscape
                      ? rawWinH
                      : rawWinW;
                const effWinH =
                  Number(printerDiag.boundsHeightMm || 0) > 0
                    ? Number(printerDiag.boundsHeightMm)
                    : printerDiag.landscape
                      ? rawWinW
                      : rawWinH;
                const pGeom = resolveBarcodePhysicalGeometry(
                  effectiveDims.widthMm,
                  effectiveDims.heightMm,
                  rotationDeg
                );
                const isSizeMatched =
                  Math.abs(effWinW - pGeom.pageWidthMm) <= 2.5 &&
                  Math.abs(effWinH - pGeom.pageHeightMm) <= 2.5;
                const swappedMatch =
                  !isSizeMatched &&
                  Math.abs(effWinW - pGeom.pageHeightMm) <= 2.5 &&
                  Math.abs(effWinH - pGeom.pageWidthMm) <= 2.5;

                return (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border: `1px solid ${isSizeMatched ? 'rgba(5, 150, 105, 0.45)' : 'rgba(217, 119, 6, 0.5)'}`,
                      backgroundColor: isSizeMatched
                        ? 'rgba(5, 150, 105, 0.09)'
                        : 'rgba(217, 119, 6, 0.1)',
                      fontSize: '11.5px',
                      lineHeight: 1.6,
                      color: 'var(--text-main)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 900, color: isSizeMatched ? '#047857' : '#b45309' }}>
                      {isSizeMatched ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                      <span>
                        {isSizeMatched
                          ? `مقاس الطابعة الفعلي في ويندوز متطابق مع لابريو (${effWinW} × ${effWinH} mm)`
                          : swappedMatch
                            ? `تنبيه: الأبعاد الفعلية للطابعة في ويندوز (${effWinW} × ${effWinH} mm — ${printerDiag.landscape ? 'Landscape' : 'Portrait'}) معكوسة مقارنة بصفحة لابريو (${pGeom.pageWidthMm} × ${pGeom.pageHeightMm} mm)`
                            : `تنبيه: الطابعة مضبوطة فعلياً في ويندوز على (${effWinW} × ${effWinH} mm) بينما صفحة لابريو (${pGeom.pageWidthMm} × ${pGeom.pageHeightMm} mm)!`}
                      </span>
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                      الطابعة: <strong dir="ltr">{printerDiag.printerName}</strong>
                      {printerDiag.paperName ? (
                        <>
                          {' '}· الورق: <strong dir="ltr">{printerDiag.paperName}</strong>
                        </>
                      ) : null}
                      {' '}· الاتجاه: <strong dir="ltr">{printerDiag.landscape ? 'Landscape' : 'Portrait'}</strong>
                      {printerDiag.dpiX && printerDiag.dpiX > 0 ? (
                        <>
                          {' '}· الدقة: <strong dir="ltr">{printerDiag.dpiX}×{printerDiag.dpiY || printerDiag.dpiX} DPI</strong>
                        </>
                      ) : null}
                    </div>
                    {!isSizeMatched && (
                      <div style={{ fontSize: '11px', color: '#b45309', fontWeight: 700, marginTop: '3px' }}>
                        اضغط «تفضيلات الطابعة» و«خصائص / الافتراضيات» لضبط المقاس على <code>{effectiveDims.widthMm}×{effectiveDims.heightMm}mm</code> مع <code>Unit: MM</code> و<code>Gap Height: 2mm</code>.
                      </div>
                    )}
                  </div>
                );
              })()}

              {printerDiag && !printerDiag.success && (
                <div
                  style={{
                    padding: '7px 10px',
                    borderRadius: '8px',
                    border: '1px solid rgba(220, 38, 38, 0.35)',
                    backgroundColor: 'rgba(220, 38, 38, 0.08)',
                    fontSize: '11.5px',
                    color: '#dc2626',
                    fontWeight: 700,
                  }}
                >
                  {printerDiag.error || 'تعذر فحص إعدادات الطابعة.'}
                </div>
              )}

              <div style={{ fontSize: '10.6px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                قاعدة ذهبية لطابعات <code>LABEL 8 / Xprinter / 4Barcode</code>: اجعل <code>Unit = MM</code>، و<code>Gap/Mark Height = 2mm</code> (وليس <code>0</code>)، وأطفئ <code>Halfton Print</code>، وكرّر المقاس داخل <code>Printing Defaults</code>.
              </div>
            </div>
          )}

          {/* Per-Workstation Local Calibration Override */}
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 11px',
              borderRadius: '9px',
              border: `1px solid ${localOverrideEnabled ? '#0284c7' : 'var(--border-color)'}`,
              backgroundColor: localOverrideEnabled ? 'rgba(2, 132, 199, 0.09)' : 'var(--bg-input)',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <input
              type="checkbox"
              checked={localOverrideEnabled}
              onChange={(e) => setLocalOverrideEnabled(e.target.checked)}
            />
            <Monitor size={15} color={localOverrideEnabled ? '#0284c7' : 'var(--text-muted)'} />
            <div>
              <div>حفظ معايرة هذا الجهاز محلياً فقط (مفيد للمختبرات ذات أكثر من حاسبة وطابعة مختلفة)</div>
              <div style={{ fontSize: '10.8px', color: 'var(--text-muted)', fontWeight: 500 }}>
                عند التفعيل تُحفظ الطابعة والمقاس والتدوير والإزاحة ووضع التعريف لهذه الحاسبة وحدها دون التأثير على باقي حاسبات الشبكة
              </div>
            </div>
          </label>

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
                    if (Number.isFinite(parsed) && parsed >= 20 && parsed <= 110) {
                      setCustomWidthMm(Math.round(parsed * 10) / 10);
                    }
                  }
                }}
                onBlur={() => {
                  const clamped = Math.round(parseAsciiNum(widthDraft, customWidthMm, 20, 110) * 10) / 10;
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
                    if (Number.isFinite(parsed) && parsed >= 15 && parsed <= 110) {
                      setCustomHeightMm(Math.round(parsed * 10) / 10);
                    }
                  }
                }}
                onBlur={() => {
                  const clamped = Math.round(parseAsciiNum(heightDraft, customHeightMm, 15, 110) * 10) / 10;
                  setCustomHeightMm(clamped);
                  setHeightDraft(String(clamped));
                }}
                style={{ ...inputStyle, textAlign: 'center', fontFamily: 'monospace', opacity: labelSize === 'custom' ? 1 : 0.7 }}
              />
            </div>
          </div>

          {/* Orientation / Rotation, Driver Compatibility Mode & Print Mode */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1.1fr 0.9fr', gap: '10px', alignItems: 'end' }}>
            <div>
              <label style={labelStyle}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <RotateCw size={12} />
                  <span>اتجاه وتدوير الملصق</span>
                </span>
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '4px' }}>
                {([
                  { deg: 0 as BarcodeRotationDeg, label: '0° عادي' },
                  { deg: 90 as BarcodeRotationDeg, label: '90° عمودي' },
                  { deg: 180 as BarcodeRotationDeg, label: '180° مقلوب' },
                  { deg: 270 as BarcodeRotationDeg, label: '270° عكسي' },
                ]).map((opt) => {
                  const active = rotationDeg === opt.deg;
                  return (
                    <button
                      key={opt.deg}
                      type="button"
                      onClick={() => setRotationDeg(opt.deg)}
                      style={{
                        height: '40px',
                        padding: '0 4px',
                        borderRadius: '8px',
                        border: `1.5px solid ${active ? '#0f766e' : 'var(--border-color)'}`,
                        backgroundColor: active ? 'rgba(15, 118, 110, 0.14)' : 'var(--bg-input)',
                        color: active ? '#0f766e' : 'var(--text-main)',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label style={labelStyle}>وضع التوافق مع التعريف</label>
              <select
                value={driverMode}
                onChange={(e) => setDriverMode(e.target.value as BarcodeDriverMode)}
                style={selectStyle}
              >
                <option value="AUTO_EXACT">تلقائي قياسي (إرسال المقاس مباشرة)</option>
                <option value="FORCE_LANDSCAPE">فرض أفقي (Landscape GDI)</option>
                <option value="USE_DRIVER_DEFAULTS">اعتماد مقاس تعريف ويندوز (LABEL 8)</option>
              </select>
            </div>

            <div>
              <label style={labelStyle}>أسلوب تنفيذ الطباعة</label>
              <select
                value={printMode}
                onChange={(e) => setPrintMode(e.target.value as BarcodePrintMode)}
                style={selectStyle}
              >
                <option value="SILENT">صامتة فورية</option>
                <option value="SYSTEM_DIALOG">حوار طباعة ويندوز</option>
                <option value="PREVIEW_TAB">فتح صفحة المعاينة</option>
              </select>
            </div>
          </div>

          {/* Calibration & Copies */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '8px', alignItems: 'end' }}>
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
                    {pct}%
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
                <option value="CODE128">Code-128</option>
                <option value="CODE128_WITH_QR">Code-128 + QR</option>
              </select>
            </div>
          </div>

          {/* Collapsible Advanced Analyzer Readability & Layout Controls */}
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
              onClick={() => setShowAdvancedAnalyzerOptions((prev) => !prev)}
              style={{
                width: '100%',
                padding: '9px 12px',
                border: 'none',
                borderBottom: showAdvancedAnalyzerOptions ? '1px solid var(--border-color)' : 'none',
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
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                <Cpu size={14} color="#0284c7" />
                <span>جودة قراءة أجهزة التحليل والتصميم المتقدم (التخطيط، ارتفاع الباركود، الخط، اللغة)</span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--text-muted)' }}>
                {showAdvancedAnalyzerOptions ? (
                  <>
                    <span>إخفاء</span>
                    <ChevronUp size={14} />
                  </>
                ) : (
                  <>
                    <span>عرض الخيارات</span>
                    <ChevronDown size={14} />
                  </>
                )}
              </span>
            </button>

            {showAdvancedAnalyzerOptions && (
              <div style={{ padding: '11px 12px', display: 'flex', flexDirection: 'column', gap: '10px', backgroundColor: 'var(--bg-card)' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '9px' }}>
                  <div>
                    <label style={labelStyle}>نمط تخطيط الملصق</label>
                    <select
                      value={layoutStyle}
                      onChange={(e) => setLayoutStyle(e.target.value as BarcodeLayoutStyle)}
                      style={selectStyle}
                    >
                      <option value="CLASSIC">كلاسيكي متوازن (افتراضي)</option>
                      <option value="ANALYZER_FIRST">أولوية أجهزة التحليل (باركود بارز بالأعلى)</option>
                      <option value="LARGE_PATIENT">اسم المريض كبير (للفرز اليدوي السريع)</option>
                    </select>
                  </div>

                  <div>
                    <label style={labelStyle}>ارتفاع شفرة الباركود</label>
                    <select
                      value={barHeightMode}
                      onChange={(e) => setBarHeightMode(e.target.value as BarcodeBarHeightMode)}
                      style={selectStyle}
                    >
                      <option value="COMPACT">مضغوط (مساحة أكبر للنص)</option>
                      <option value="STANDARD">قياسي متوازن (افتراضي)</option>
                      <option value="TALL">مرتفع (موصى به لأجهزة التحليل)</option>
                    </select>
                  </div>

                  <div>
                    <label style={labelStyle}>الهامش الأبيض الجانبي (Quiet Zone)</label>
                    <select
                      value={quietZoneMode}
                      onChange={(e) => setQuietZoneMode(e.target.value as BarcodeQuietZoneMode)}
                      style={selectStyle}
                    >
                      <option value="STANDARD">قياسي (10× — افتراضي)</option>
                      <option value="WIDE">واسع (16× — لقارئ الليزر الحساس)</option>
                    </select>
                  </div>

                  <div>
                    <label style={labelStyle}>حجم خط النصوص مستقلاً (%)</label>
                    <select
                      value={fontScale}
                      onChange={(e) => setFontScale(Number(e.target.value) || 100)}
                      dir="ltr"
                      style={{ ...selectStyle, textAlign: 'center', fontFamily: 'monospace' }}
                    >
                      {[85, 90, 95, 100, 105, 110, 115, 120].map((pct) => (
                        <option key={pct} value={pct}>
                          {pct}%
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={labelStyle}>لغة شارة الأنبوب على الملصق</label>
                    <select
                      value={tubeTagLang}
                      onChange={(e) => setTubeTagLang(e.target.value as BarcodeTubeTagLang)}
                      style={selectStyle}
                    >
                      <option value="AR">عربي فقط (أنبوب بنفسجي)</option>
                      <option value="EN">إنكليزي فقط (EDTA / SST Gel)</option>
                      <option value="BOTH">عربي + إنكليزي (بنفسجي · EDTA)</option>
                    </select>
                  </div>

                  <div>
                    <label style={labelStyle}>صيغة التاريخ والوقت</label>
                    <select
                      value={timeFormat}
                      onChange={(e) => {
                        const next = e.target.value as BarcodeTimeFormat;
                        setTimeFormat(next);
                        setShowTime(next !== 'NONE');
                      }}
                      style={selectStyle}
                    >
                      <option value="DATE_TIME">التاريخ والوقت معاً (افتراضي)</option>
                      <option value="DATE_ONLY">التاريخ فقط (توفير مساحة)</option>
                      <option value="TIME_ONLY">الوقت فقط</option>
                      <option value="NONE">إخفاء التاريخ والوقت</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '7px',
                      padding: '6px 11px',
                      borderRadius: '8px',
                      border: `1px solid ${highContrast ? '#0f766e' : 'var(--border-color)'}`,
                      backgroundColor: highContrast ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={highContrast}
                      onChange={(e) => setHighContrast(e.target.checked)}
                    />
                    <span>تباين حراري عالٍ (High Contrast — أوضح على طابعات 203 DPI)</span>
                  </label>

                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '7px',
                      padding: '6px 11px',
                      borderRadius: '8px',
                      border: `1px solid ${showHumanText ? '#0f766e' : 'var(--border-color)'}`,
                      backgroundColor: showHumanText ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={showHumanText}
                      onChange={(e) => setShowHumanText(e.target.checked)}
                    />
                    <span>إظهار الرقم المقروء أسفل الباركود ({previewBarcodeText})</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          <div
            style={{
              fontSize: '11px',
              color: 'var(--text-muted)',
              backgroundColor: 'var(--bg-input)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '7px 10px',
              lineHeight: 1.55,
            }}
          >
            تلميح المعايرة السريع: إذا طبعت الطابعة <strong>بالطول بدل العرض</strong> جرّب قالب <strong>تصحيح الدوران الأفقي</strong> أو <strong>اعتماد مقاس تعريف ويندوز</strong> أو <strong>تدوير 90°</strong>. وإذا انقطع أسفل الملصق خفّض <strong>حجم المحتوى</strong> (مثلاً <code>90%</code>) أو ضع إزاحة عمودية <code>Y</code> سالبة (مثلاً <code>-1.5</code>).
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
          {(() => {
            const pGeom = resolveBarcodePhysicalGeometry(
              effectiveDims.widthMm,
              effectiveDims.heightMm,
              rotationDeg
            );
            const pxFactor = pGeom.isQuarterTurn ? 3.8 : 5.2;
            const stageW = Math.max(96, Math.min(280, Math.round(pGeom.pageWidthMm * pxFactor)));
            const stageH = Math.max(104, Math.min(240, Math.round(pGeom.pageHeightMm * pxFactor)));
            const innerW = pGeom.isQuarterTurn ? stageH : stageW;
            const innerH = pGeom.isQuarterTurn ? stageW : stageH;
            const fMult = fontScale / 100;
            const barHMult =
              (barHeightMode === 'TALL' ? 1.25 : barHeightMode === 'COMPACT' ? 0.78 : 1) *
              (layoutStyle === 'ANALYZER_FIRST' ? 1.1 : 1);
            const baseTubeBarPx =
              pGeom.contentHeightMm <= 21 ? 20 : pGeom.contentHeightMm >= 34 ? 38 : 26;
            const tubeBarPx = Math.max(14, Math.min(48, Math.round(baseTubeBarPx * barHMult)));
            const previewTagLabel = formatBarcodeTubeTag(
              'أنبوب بنفسجي',
              'EDTA',
              'أنبوب بنفسجي',
              tubeTagLang
            );
            const previewTimeText = showTime
              ? formatBarcodeTimestamp('28/11/26', '16:50', timeFormat === 'NONE' ? 'DATE_TIME' : timeFormat)
              : '';
            const previewBarWidth = quietZoneMode === 'WIDE' ? '76%' : '88%';
            const previewBorder = highContrast ? '1.5px solid #000' : '1px solid #000';

            const previewPatientRow = (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: `${Math.round(
                    11 * fMult * (layoutStyle === 'LARGE_PATIENT' ? 1.22 : layoutStyle === 'ANALYZER_FIRST' ? 0.92 : 1) * 10
                  ) / 10}px`,
                  fontWeight: 900,
                }}
              >
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  علي محمد حسن
                </span>
                {showAgeSex && (
                  <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: `${Math.round(10 * fMult * 10) / 10}px` }}>
                    34y/M
                  </span>
                )}
              </div>
            );

            const previewTubeRow = showTubeColor ? (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: `${Math.round(9 * fMult * 10) / 10}px`,
                  fontWeight: 900,
                }}
              >
                <span
                  dir={tubeTagLang === 'EN' ? 'ltr' : 'rtl'}
                  style={{ background: '#000', color: '#fff', padding: '1px 5px', borderRadius: '3px' }}
                >
                  {previewTagLabel}
                </span>
                <span dir="ltr">Hematology</span>
              </div>
            ) : null;

            const previewBarcodeBlock = (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '1px 0' }}>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <div
                    style={{
                      width: previewBarWidth,
                      height: `${tubeBarPx}px`,
                      backgroundImage:
                        'repeating-linear-gradient(90deg, #000 0 2px, #fff 2px 3.5px, #000 3.5px 4.5px, #fff 4.5px 7px, #000 7px 10px, #fff 10px 11.5px)',
                    }}
                  />
                  {showHumanText && (
                    <div
                      dir="ltr"
                      style={{
                        fontFamily: 'monospace',
                        fontSize: `${Math.round(9.5 * fMult * 10) / 10}px`,
                        fontWeight: 900,
                        letterSpacing: '1.2px',
                        marginTop: '1px',
                      }}
                    >
                      {previewBarcodeText}
                    </div>
                  )}
                </div>
                {barcodeSymbology === 'CODE128_WITH_QR' && (
                  <div
                    style={{
                      width: '30px',
                      height: '30px',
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
            );

            return (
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
                width: `${stageW}px`,
                height: `${stageH}px`,
                backgroundColor: '#ffffff',
                color: '#000000',
                borderRadius: '4px',
                overflow: 'hidden',
                boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                border: highContrast ? '1.5px dashed #000' : '1px dashed rgba(0,0,0,0.3)',
                position: 'relative',
                transition: 'width 150ms ease, height 150ms ease',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: '50%',
                  left: '50%',
                  width: `${innerW}px`,
                  height: `${innerH}px`,
                  transform: `translate(-50%, -50%) rotate(${rotationDeg}deg)`,
                  transformOrigin: 'center center',
                  transition: 'transform 160ms ease',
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
                        borderBottom: previewBorder,
                        paddingBottom: '2px',
                        fontSize: `${Math.round(10 * fMult * 10) / 10}px`,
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

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: `${Math.round((extraShowBarcode ? 11 : 13) * fMult * 10) / 10}px`, fontWeight: 900 }}>
                      <span>علي محمد حسن</span>
                      {extraShowAgeSex && <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: `${Math.round(10 * fMult * 10) / 10}px` }}>34y/M</span>}
                    </div>

                    {(extraShowPhone || extraShowDoctor || extraShowPayment) && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: `${Math.round(8.8 * fMult * 10) / 10}px`, fontWeight: 800, overflow: 'hidden', whiteSpace: 'nowrap' }}>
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
                      <div style={{ fontSize: `${Math.round(8.5 * fMult * 10) / 10}px`, fontWeight: 800, borderRight: '2px solid #000', paddingRight: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {extraLabelCustomNote.trim()}
                      </div>
                    )}

                    {extraShowBarcode && (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '1px 0' }}>
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                          <div
                            style={{
                              width: quietZoneMode === 'WIDE' ? '74%' : '82%',
                              height: `${pGeom.contentHeightMm <= 21 ? 16 : pGeom.contentHeightMm >= 34 ? 28 : 20}px`,
                              backgroundImage:
                                'repeating-linear-gradient(90deg, #000 0 2px, #fff 2px 3.5px, #000 3.5px 4.5px, #fff 4.5px 7px, #000 7px 10px, #fff 10px 11.5px)',
                            }}
                          />
                          {showHumanText && (
                            <div dir="ltr" style={{ fontFamily: 'monospace', fontSize: `${Math.round(8.5 * fMult * 10) / 10}px`, fontWeight: 900, letterSpacing: '1px' }}>
                              S1042
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderTop: previewBorder,
                        paddingTop: '2px',
                        fontSize: `${Math.round(8.2 * fMult * 10) / 10}px`,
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
                        borderBottom: previewBorder,
                        paddingBottom: '2px',
                        fontSize: `${Math.round(10 * fMult * 10) / 10}px`,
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

                    {layoutStyle === 'ANALYZER_FIRST' ? (
                      <>
                        {previewBarcodeBlock}
                        {previewPatientRow}
                        {previewTubeRow}
                      </>
                    ) : (
                      <>
                        {previewPatientRow}
                        {previewTubeRow}
                        {previewBarcodeBlock}
                      </>
                    )}

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderTop: previewBorder,
                        paddingTop: '2px',
                        fontSize: `${Math.round(8.5 * fMult * 10) / 10}px`,
                        fontWeight: highContrast ? 900 : 800,
                      }}
                    >
                      <span dir="ltr">{showTestCodes ? 'CBC, HbA1c' : ''}</span>
                      <span dir="ltr">{previewTimeText}</span>
                    </div>
                  </>
                )}
              </div>
              </div>
            </div>

            <div dir="ltr" style={{ fontSize: '10.5px', color: '#cbd5e1', fontFamily: 'monospace', textAlign: 'center' }}>
              {effectiveDims.widthMm}×{effectiveDims.heightMm}mm · {rotationDeg}° · X:{offsetXMm} · Y:{offsetYMm} · Scale:{printScale}% · Font:{fontScale}%
            </div>

            <div style={{ fontSize: '11px', color: '#94a3b8', textAlign: 'center' }}>
              يدعم كافة الطابعات الحرارية: Zebra · Xprinter · LABEL 8 · TSC · Rongta · Gprinter · Brother
            </div>
          </div>
            );
          })()}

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
