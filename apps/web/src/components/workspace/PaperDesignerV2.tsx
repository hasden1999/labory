'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useLab, FormTableColumn, DEFAULT_TABLE_COLUMNS } from '../LabContext';
import { useToast } from '../Toast';
import { apiRequest } from '../../lib/api';
import PrintPreviewModal from '../common/PrintPreviewModal';
import {
  FileText,
  FileDown,
  Printer,
  Sparkles,
  CheckCircle2,
  Check,
  Eye,
  Layout,
  Layers,
  Award,
  Smartphone,
  QrCode,
  ShieldCheck,
  Sliders,
  DollarSign,
  Maximize2,
  Camera,
  Upload,
  Trash2,
  Image as ImageIcon,
  RefreshCw,
  X,
  Palette,
  Type,
  AlignRight,
  AlignCenter,
  AlignLeft,
  MoveUp,
  MoveDown,
  Square,
  CheckSquare,
  RotateCcw,
  Zap,
  Building2,
  Phone,
  HelpCircle,
  Microscope,
  Plus,
  UserCheck,
} from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  findCurrency,
  calculateConversionMultiplier,
  getSamplePriceConversions,
} from '../../lib/currencies';
import { catalogCache } from '../../lib/catalogCache';
import { toEnglishDigits, formatEnglishDate } from '../../lib/formatters';
import { type LabSupervisor, normalizeSupervisorsList, resolveLabSupervisors } from '../../lib/supervisors';
import LogoSettingsControl from '../logo/LogoSettingsControl';
import FontFamilyPicker from './designer/FontFamilyPicker';
import AdaptiveEmblemPicker from './designer/AdaptiveEmblemPicker';
import FooterContactOwnerPanel from './designer/FooterContactOwnerPanel';
import ArchitecturalPresetsGallery from './designer/ArchitecturalPresetsGallery';
import {
  HEADER_STYLE_TO_TEMPLATE_MAP,
  REPORT_HEADER_OPTIONS,
  TEMPLATE_TO_HEADER_STYLE_MAP,
  resolveReportFontCss,
  type ReportHeaderOption,
} from '@lab/domain';
export { HEADER_STYLE_TO_TEMPLATE_MAP, TEMPLATE_TO_HEADER_STYLE_MAP };

export const CBC_LAYOUT_TEMPLATES_LIST = [
  {
    id: 'SWELAB_3PART',
    nameAr: '1. تصميم جهاز سوي لاب (Swelab / Boule 3-Part)',
    nameEn: 'Swelab Alfa / Lumi Analyzer Report',
    badge: 'مطابق لجهاز سوي لاب 100%',
    descriptionAr: 'مطابق تماماً لورقة جهاز سوي لاب مع ترويسة التشغيل (Seq/Asp/Prof) والتفريق الثلاثي ومنحنيات 450/250/30 fL والأسهم ▼/▲.',
    accentColor: '#0284c7',
  },
  {
    id: 'MINDRAY_3PART',
    nameAr: '2. تصميم جهاز ميندراي ثلاثي الفئات (Mindray BC 3-Part)',
    nameEn: 'Mindray BC-Series 3-Part Analyzer Report',
    badge: 'مطابق لميندراي 3-Part',
    descriptionAr: 'تصميم أجهزة ميندراي BC-3000 Plus / BC-20s مع عمود التنبيه Flag (H/L) والمنحنيات البيانية.',
    accentColor: '#0f766e',
  },
  {
    id: 'MINDRAY_5PART',
    nameAr: '3. تصميم جهاز ميندراي خماسي الفئات (Mindray BC 5-Part & Scattergram)',
    nameEn: 'Mindray 5-Part Laser Scattergram Report',
    badge: 'خماسي الفئات + ليزر',
    descriptionAr: 'تفريق خماسي كامل مع مخطط التشتت الليزري DIFF Scattergram ومنحنيات التوزيع.',
    accentColor: '#7c3aed',
  },
  {
    id: 'SYSMEX_3PART',
    nameAr: '4. تصميم جهاز سيسمكس (Sysmex XP-300 / 3-Part)',
    nameEn: 'Sysmex Automated Hematology Report',
    badge: 'مطابق لسيسمكس',
    descriptionAr: 'مطابق لتسلسل معاملات ورسوم أجهزة Sysmex XP-300 / KX-21N.',
    accentColor: '#1e3a8a',
  },
  {
    id: 'CLASSIC_5PART',
    nameAr: '5. التصميم الكلاسيكي المعتمد (Classic 5-Part)',
    nameEn: 'Classic 5-Part Clinical Grid',
    badge: 'الافتراضي المعتمد',
    descriptionAr: 'تخطيط ثنائي الأعمدة مع التفريق الخماسي ومنحنيات التوزيع ومؤشرات الدم المعتمدة.',
    accentColor: '#be123c',
  },
];

const _previewHtmlCache = new Map<string, { html: string; pageCount: number }>();
const MAX_PREVIEW_HTML_CACHE = 12;

export default function PaperDesignerV2() {
  const toast = useToast();
  const { labProfile, isServerSynced, updateLabProfile, applyServerSettingsSnapshot } = useLab();

  const stripPlaceholderLicense = (val: unknown): string => {
    const s = String(val ?? '').trim();
    if (!s || s.toUpperCase() === 'MOH-IQ-2026-8842' || s.toUpperCase() === 'MOH-2026') {
      return '';
    }
    return s;
  };

  // Active Sub-Tab in Designer:
  // 1. 'IDENTITY_MARGINS' -> إعدادات الهوية والترويسة والورقة والهوامش (REG-01)
  // 2. 'VISUAL_DESIGN' -> التصميم المرئي (الشكل والألوان والخطوط) (DESIGN-01)
  // 3. 'RESULTS_COLUMNS' -> تنسيق طريقة كتابة النتائج والأعمدة (DESIGN-02)
  const [designerTab, setDesignerTab] = useState<'IDENTITY_MARGINS' | 'VISUAL_DESIGN' | 'RESULTS_COLUMNS'>('IDENTITY_MARGINS');

  // 1. Identity & Base Profile States (strictly preserve empty DB fields — never hydrate hardcoded demo strings into mutable state)
  const [labName, setLabName] = useState(labProfile.labName || '');
  const [labSubtitle, setLabSubtitle] = useState(labProfile.labSubtitle || '');
  const [supervisors, setSupervisors] = useState<LabSupervisor[]>(() => resolveLabSupervisors(labProfile));
  const doctorName = supervisors[0]?.name || '';
  const doctorTitle = supervisors[0]?.title || '';
  const [labLicense, setLabLicense] = useState(stripPlaceholderLicense(labProfile.labLicense));
  const [phone, setPhone] = useState(labProfile.phone || '');
  const [whatsappNumber, setWhatsappNumber] = useState(labProfile.whatsappNumber || '');
  const [address, setAddress] = useState(labProfile.address || '');
  const [currency, setCurrency] = useState(labProfile.currency || 'د.ع');
  const [reportFooter, setReportFooter] = useState(
    labProfile.reportFooter || 'هذا التقرير تم إخراجه وتدقيقه إلكترونياً، ويعتبر معتمداً رسمياً ومطابقاً لمواصفات الجودة المخبرية الدولية (ISO 15189).'
  );
  const [accreditationBadge, setAccreditationBadge] = useState(labProfile.accreditationBadge || 'ISO 15189 Certified Lab');

  // Master Template & Header Style (Unified Bi-Directional Mapping)
  const initialHeaderStyle = labProfile.headerStyle || (labProfile.reportTemplate ? TEMPLATE_TO_HEADER_STYLE_MAP[labProfile.reportTemplate] : undefined) || 'suspended_wave_orb';
  const initialReportTemplate = labProfile.reportTemplate || HEADER_STYLE_TO_TEMPLATE_MAP[initialHeaderStyle] || 'SUSPENDED_WAVE_ORB';

  const [headerStyle, setHeaderStyle] = useState<string>(initialHeaderStyle);
  const [reportTemplate, setReportTemplate] = useState<string>(initialReportTemplate);
  const [headerMode, setHeaderMode] = useState<'DIGITAL' | 'PREPRINTED'>((labProfile.headerMode as any) || 'DIGITAL');
  const [primaryColor, setPrimaryColor] = useState<string>(labProfile.primaryColor || '#1e3a8a');
  const [logoUrl, setLogoUrl] = useState<string>(labProfile.logoUrl || '');
  const [logoWidthMm, setLogoWidthMm] = useState<number | null>(labProfile.logoWidthMm ?? null);
  const [logoAlign, setLogoAlign] = useState<'left' | 'center' | 'right' | null>(labProfile.logoAlign ?? null);
  const [logoOffsetXMm, setLogoOffsetXMm] = useState<number | null>(labProfile.logoOffsetXMm ?? null);
  const [logoOffsetYMm, setLogoOffsetYMm] = useState<number | null>(labProfile.logoOffsetYMm ?? null);

  // Paper Size (A4 / A5) & Millimeter Margins Calibration
  const [paperSize, setPaperSize] = useState<'A4' | 'A5'>(labProfile.paperSize === 'A5' ? 'A5' : 'A4');
  const [topMarginMm, setTopMarginMm] = useState<number>(labProfile.topMarginMm ?? 6);
  const [bottomMarginMm, setBottomMarginMm] = useState<number>(labProfile.bottomMarginMm ?? 5);
  const [leftMarginMm, setLeftMarginMm] = useState<number>(labProfile.leftMarginMm ?? 3);
  const [rightMarginMm, setRightMarginMm] = useState<number>(labProfile.rightMarginMm ?? 3);

  // 8 Elements Visibility Switches
  const [showLabName, setShowLabName] = useState<boolean>(labProfile.showLabName ?? true);
  const [showLabSubtitle, setShowLabSubtitle] = useState<boolean>(labProfile.showLabSubtitle ?? true);
  const [showContactInfo, setShowContactInfo] = useState<boolean>(labProfile.showContactInfo ?? true);
  const [showDoctorInfo, setShowDoctorInfo] = useState<boolean>(labProfile.showDoctorInfo ?? true);
  const [showPatientBox, setShowPatientBox] = useState<boolean>(labProfile.showPatientBox ?? true);
  const [showReportBorder, setShowReportBorder] = useState<boolean>(labProfile.showReportBorder ?? true);
  const [showFooter, setShowFooter] = useState<boolean>(labProfile.showFooter ?? false);
  const [showFooterSignature, setShowFooterSignature] = useState<boolean>(labProfile.showFooterSignature ?? false);

  // QR Code & 1D Barcode Settings
  const [enableQrCode, setEnableQrCode] = useState<boolean>(labProfile.enableQrCode ?? false);
  const [qrCodePosition, setQrCodePosition] = useState<'HEADER' | 'FOOTER'>(labProfile.qrCodePosition || 'HEADER');
  const [qrCodeMode, setQrCodeMode] = useState<'OFFLINE_CARD' | 'WHATSAPP_LINK' | 'VERIFY_URL'>(
    (labProfile as any).qrCodeMode || 'OFFLINE_CARD'
  );
  const [showBarcode, setShowBarcode] = useState<boolean>((labProfile as any).showBarcode ?? false);
  const [barcodePosition, setBarcodePosition] = useState<'HEADER' | 'PATIENT_BOX' | 'FOOTER'>(
    ((labProfile as any).barcodePosition as any) || 'HEADER'
  );

  // Security Watermark Customization
  const [enableWatermark, setEnableWatermark] = useState<boolean>(labProfile.enableWatermark ?? true);
  const [watermarkType, setWatermarkType] = useState<'TEXT' | 'IMAGE' | 'EMBLEM'>(
    (labProfile.watermarkType as any) || (labProfile.watermarkImage ? 'IMAGE' : 'TEXT')
  );
  const [watermarkImage, setWatermarkImage] = useState<string>(labProfile.watermarkImage || '');
  const [watermarkText, setWatermarkText] = useState<string>(labProfile.watermarkText || '');
  const [watermarkOpacity, setWatermarkOpacity] = useState<number>(labProfile.watermarkOpacity ?? 0.23);
  const [watermarkAngle, setWatermarkAngle] = useState<number>(labProfile.watermarkAngle ?? -30);
  const [watermarkSize, setWatermarkSize] = useState<number>(labProfile.watermarkSize ?? 75);
  const [watermarkColor, setWatermarkColor] = useState<string>(labProfile.watermarkColor || '#0f172a');
  const watermarkFileInputRef = useRef<HTMLInputElement>(null);

  // Header Lab Name Typography
  const [labNameFontSize, setLabNameFontSize] = useState<number>(labProfile.labNameFontSize ?? 25);
  const [labNameColor, setLabNameColor] = useState<string>(labProfile.labNameColor || labProfile.primaryColor || '#1e3a8a');
  const [labNameAlignment, setLabNameAlignment] = useState<'RIGHT' | 'CENTER' | 'LEFT'>(labProfile.labNameAlignment || 'CENTER');
  const [labNameStyle, setLabNameStyle] = useState<'DEFAULT' | 'BOLD' | 'MODERN_BADGE' | 'ELEGANT_BORDER'>(labProfile.labNameStyle || 'BOLD');

  // Flexible Clinical Design Architecture
  const [labEmblem, setLabEmblem] = useState<'microscope' | 'tubes' | 'dna' | 'badge' | 'blood' | 'none'>(
    labProfile.labEmblem || 'microscope'
  );
  const [emblemPlacement, setEmblemPlacement] = useState<'header_corner' | 'with_logo' | 'watermark' | 'both'>(
    labProfile.emblemPlacement || 'header_corner'
  );
  const [secondaryColor, setSecondaryColor] = useState<string>(labProfile.secondaryColor || '#b45309');
  const [showRangeBar, setShowRangeBar] = useState<boolean>(labProfile.showRangeBar ?? false);
  const [patientLayout, setPatientLayout] = useState<'grid' | 'cards' | 'compact' | 'classic_box' | 'editorial_ribbon'>(
    (labProfile.patientLayout as any) || 'cards'
  );

  // Atelier Pro Optional Extensions (stored cleanly in extendedJson — undefined preserves legacy behavior!)
  const [labNameEn, setLabNameEn] = useState<string>(labProfile.labNameEn || '');
  const [labTagline, setLabTagline] = useState<string>(labProfile.labTagline || '');
  const [workingHours, setWorkingHours] = useState<string>(labProfile.workingHours || '');
  const [showLabNameEn, setShowLabNameEn] = useState<boolean>(labProfile.showLabNameEn ?? true);
  const [showTagline, setShowTagline] = useState<boolean>(labProfile.showTagline ?? true);
  const [showLabLicense, setShowLabLicense] = useState<boolean>(labProfile.showLabLicense ?? true);
  const [showEdgeArt, setShowEdgeArt] = useState<boolean>(labProfile.showEdgeArt ?? true);
  const [logoSource, setLogoSource] = useState<'library' | 'upload' | 'none'>(
    labProfile.logoSource || (labProfile.logoUrl ? 'upload' : 'library')
  );
  const [emblemId, setEmblemId] = useState<string>(labProfile.emblemId || 'atomic_flask');
  const [emblemColorMode, setEmblemColorMode] = useState<'auto' | 'brand' | 'gold' | 'white' | 'mono'>(
    labProfile.emblemColorMode || 'auto'
  );
  const [monogramText, setMonogramText] = useState<string>(labProfile.monogramText || 'LB');
  const [logoFrame, setLogoFrame] = useState<'auto' | 'none' | 'white_badge' | 'frosted' | 'circle' | 'shield'>(
    labProfile.logoFrame || 'auto'
  );
  const [headerMotif, setHeaderMotif] = useState<'dna' | 'hex' | 'ecg' | 'rings' | 'dots' | 'none'>(
    labProfile.headerMotif || 'dna'
  );
  const [motifOpacity, setMotifOpacity] = useState<number>(labProfile.motifOpacity ?? 22);
  const [contactPlacement, setContactPlacement] = useState<'header' | 'footer' | 'both' | 'none' | undefined>(
    labProfile.contactPlacement
  );
  const [footerContactStyle, setFooterContactStyle] = useState<'editorial_sweep' | 'ribbon' | 'framed' | 'minimal'>(
    labProfile.footerContactStyle || 'editorial_sweep'
  );
  const [contactFontSize, setContactFontSize] = useState<number>(labProfile.contactFontSize ?? 9.6);
  const [showAddress, setShowAddress] = useState<boolean>(labProfile.showAddress ?? true);
  const [showPhone, setShowPhone] = useState<boolean>(labProfile.showPhone ?? true);
  const [showWhatsapp, setShowWhatsapp] = useState<boolean>(labProfile.showWhatsapp ?? true);
  const [showWorkingHours, setShowWorkingHours] = useState<boolean>(labProfile.showWorkingHours ?? true);
  const [ownerPlacement, setOwnerPlacement] = useState<'header' | 'footer' | 'both' | 'none' | undefined>(
    labProfile.ownerPlacement
  );
  const [ownerAlign, setOwnerAlign] = useState<'right' | 'center' | 'left'>(labProfile.ownerAlign || 'right');
  const [ownerCardStyle, setOwnerCardStyle] = useState<'editorial_clean' | 'signature_card' | 'double_frame' | 'classic_clean'>(
    labProfile.ownerCardStyle || 'editorial_clean'
  );
  const [showSignLine, setShowSignLine] = useState<boolean>(labProfile.showSignLine ?? true);
  const [showStamp, setShowStamp] = useState<boolean>(labProfile.showStamp ?? true);
  const [customStampUrl, setCustomStampUrl] = useState<string>(labProfile.customStampUrl || '');
  const [tableHeadStyle, setTableHeadStyle] = useState<'editorial_tint' | 'gradient' | 'journal_rules' | 'solid_dark'>(
    labProfile.tableHeadStyle || 'editorial_tint'
  );
  const [tableFullGrid, setTableFullGrid] = useState<boolean>(labProfile.tableFullGrid ?? false);
  const [headerFontFamily, setHeaderFontFamily] = useState<string>(labProfile.headerFontFamily || 'SAME');
  const [showMarginGuides, setShowMarginGuides] = useState<boolean>(false);
  const [laserBwPreview, setLaserBwPreview] = useState<boolean>(false);
  const [linkSideMargins, setLinkSideMargins] = useState<boolean>(false);
  const [tableStyle, setTableStyle] = useState<'zebra' | 'grid' | 'clean_lines' | 'compact'>(
    (labProfile as any).tableStyle || 'clean_lines'
  );
  const [cbcLayoutTemplate, setCbcLayoutTemplate] = useState<string>(
    (labProfile as any).cbcLayoutTemplate || 'CLASSIC_5PART'
  );
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<'ALL' | 'ROYAL' | 'INTERNATIONAL' | 'MODERN' | 'COMPACT' | 'SPECIALIZED' | 'STATIONERY'>('ALL');
  const [extractedColors, setExtractedColors] = useState<string[]>([]);
  const [previewSimulationMode, setPreviewSimulationMode] = useState<'normal' | 'dense' | 'blank' | 'unlined' | 'letterhead'>('normal');
  const [isExportingBlankPdf, setIsExportingBlankPdf] = useState<boolean>(false);
  const [livePreviewHtml, setLivePreviewHtml] = useState<string>('');
  const [livePreviewPageCount, setLivePreviewPageCount] = useState<number>(1);
  const [livePreviewLoading, setLivePreviewLoading] = useState<boolean>(false);
  const [livePreviewError, setLivePreviewError] = useState<string | null>(null);
  const [previewRetryTick, setPreviewRetryTick] = useState<number>(0);
  const [previewZoom, setPreviewZoom] = useState<'fit' | number>('fit');
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const [previewContainerWidth, setPreviewContainerWidth] = useState<number>(500);
  const [customLetterheadUrl, setCustomLetterheadUrl] = useState<string>(labProfile.customLetterheadUrl || '');
  const [useLetterheadBackground, setUseLetterheadBackground] = useState<boolean>(Boolean(labProfile.useLetterheadBackground));
  const [letterheadMode, setLetterheadMode] = useState<'PREPRINTED' | 'DIGITAL_BACKGROUND'>(
    (labProfile.letterheadMode as any) || (labProfile.headerMode === 'PREPRINTED' ? 'PREPRINTED' : 'DIGITAL_BACKGROUND')
  );
  const [headerPaddingY, setHeaderPaddingY] = useState<number>(labProfile.headerPaddingY ?? 6);
  const letterheadFileInputRef = useRef<HTMLInputElement>(null);

  // -------------------------------------------------------------
  // TAB 1: VISUAL DESIGN (الشكل والألوان والخطوط لكل عنصر)
  // -------------------------------------------------------------
  const [formBgColor, setFormBgColor] = useState<string>(labProfile.formBgColor || '#ffffff');
  const [headerBgColor, setHeaderBgColor] = useState<string>(labProfile.headerBgColor || labProfile.primaryColor || '#1e3a8a');
  const [headerTextColor, setHeaderTextColor] = useState<string>(labProfile.headerTextColor || '#ffffff');
  const [textColor, setTextColor] = useState<string>(labProfile.textColor || '#0f172a');
  const [borderColor, setBorderColor] = useState<string>(labProfile.borderColor || '#e2e8f0');

  const [fontFamily, setFontFamily] = useState<string>(labProfile.fontFamily || 'Almarai');
  const [fontSize, setFontSize] = useState<'SMALL' | 'MEDIUM' | 'LARGE'>((labProfile.fontSize as any) || 'LARGE');

  // Per-element Font Sizes
  const [reportTitleFontSize, setReportTitleFontSize] = useState<number>(labProfile.reportTitleFontSize ?? 20);
  const [testNameFontSize, setTestNameFontSize] = useState<number>(labProfile.testNameFontSize ?? 13.5);
  const [resultValueFontSize, setResultValueFontSize] = useState<number>(labProfile.resultValueFontSize ?? 13.5);
  const [unitFontSize, setUnitFontSize] = useState<number>(labProfile.unitFontSize ?? 12);
  const [refRangeFontSize, setRefRangeFontSize] = useState<number>(labProfile.refRangeFontSize ?? 12);
  const [specialFormFontSize, setSpecialFormFontSize] = useState<number>(labProfile.specialFormFontSize ?? labProfile.print_special_form_font_size ?? 14);
  const [patientNameFontSize, setPatientNameFontSize] = useState<number>(labProfile.patientNameFontSize ?? 14.5);
  const [patientInfoFontSize, setPatientInfoFontSize] = useState<number>(labProfile.patientInfoFontSize ?? 12);

  // Per-element Font Weights
  const [testNameFontWeight, setTestNameFontWeight] = useState<'normal' | 'bold'>(labProfile.testNameFontWeight || 'bold');
  const [resultValueFontWeight, setResultValueFontWeight] = useState<'normal' | 'bold'>(labProfile.resultValueFontWeight || 'bold');

  // -------------------------------------------------------------
  // TAB 2: RESULTS & COLUMNS LAYOUT (تنسيق كتابة النتائج والأعمدة)
  // -------------------------------------------------------------
  const [tableColumns, setTableColumns] = useState<FormTableColumn[]>(() => {
    if (labProfile.tableColumns && Array.isArray(labProfile.tableColumns) && labProfile.tableColumns.length > 0) {
      return labProfile.tableColumns;
    }
    return DEFAULT_TABLE_COLUMNS;
  });

  const [groupByCategory, setGroupByCategory] = useState<boolean>(labProfile.groupByCategory ?? false);
  const [groupingStyle, setGroupingStyle] = useState<'category' | 'specialty'>(labProfile.groupingStyle || 'category');
  const [tableRowBorders, setTableRowBorders] = useState<boolean>(labProfile.tableRowBorders ?? true);
  const [tableZebraStriping, setTableZebraStriping] = useState<boolean>(labProfile.tableZebraStriping ?? false);
  const [tableRowSpacing, setTableRowSpacing] = useState<'COMPACT' | 'COMFORTABLE' | 'RELAXED'>(
    labProfile.tableRowSpacing || 'RELAXED'
  );
  const [printRangeScope, setPrintRangeScope] = useState<'ALL' | 'APPLICABLE_ONLY'>(
    labProfile.printRangeScope || 'APPLICABLE_ONLY'
  );

  // Camera & File Logo States
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Active Font Family CSS Stack (14 offline local fonts)
  const activeFontFamilyCss = resolveReportFontCss(fontFamily);

  // Quick Font Size Preset
  const applyFontSizePreset = (size: 'SMALL' | 'MEDIUM' | 'LARGE') => {
    setFontSize(size);
    if (size === 'SMALL') {
      setTestNameFontSize(10.5);
      setResultValueFontSize(10.5);
      setUnitFontSize(9.5);
      setRefRangeFontSize(9.5);
      setPatientNameFontSize(11.5);
      setPatientInfoFontSize(9.5);
    } else if (size === 'LARGE') {
      setTestNameFontSize(13.5);
      setResultValueFontSize(13.5);
      setUnitFontSize(12);
      setRefRangeFontSize(12);
      setPatientNameFontSize(14.5);
      setPatientInfoFontSize(12);
    } else {
      setTestNameFontSize(12);
      setResultValueFontSize(12);
      setUnitFontSize(11);
      setRefRangeFontSize(11);
      setPatientNameFontSize(13);
      setPatientInfoFontSize(11);
    }
  };

  // Debounced Auto-Save State
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [hydratedVersion, setHydratedVersion] = useState(0);
  const hasHydratedRef = useRef(false);
  const suppressAutoSaveRef = useRef(false);

  // Currency Converter states
  const [selectedCurrencyCode, setSelectedCurrencyCode] = useState<string>(() => {
    const found = findCurrency(labProfile.currency || 'د.ع');
    return found ? found.code : 'IQD';
  });
  const [isCustomCurrency, setIsCustomCurrency] = useState<boolean>(false);
  const [customMultiplier, setCustomMultiplier] = useState<string>('');
  const [convertingPrices, setConvertingPrices] = useState<boolean>(false);
  const [resettingPrices, setResettingPrices] = useState<boolean>(false);
  const [conversionSuccessMsg, setConversionSuccessMsg] = useState<string | null>(null);
  const [showPreviewSamples, setShowPreviewSamples] = useState<boolean>(false);
  const [previewModalUrl, setPreviewModalUrl] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);

  // Synchronize state once authoritative server settings finish loading (prevents stale localStorage from masking DB images or wiping DB via auto-save)
  useEffect(() => {
    if (hasHydratedRef.current) return;
    if (!isServerSynced || !labProfile) return;

    hasHydratedRef.current = true;
    suppressAutoSaveRef.current = true;
    setLabName(labProfile.labName || '');
    setLabSubtitle(labProfile.labSubtitle || '');
    setSupervisors(resolveLabSupervisors(labProfile));
    setLabLicense(stripPlaceholderLicense(labProfile.labLicense));
    setPhone(labProfile.phone || '');
    setWhatsappNumber(labProfile.whatsappNumber || '');
    setAddress(labProfile.address || '');
    setCurrency(labProfile.currency || 'د.ع');
    setReportFooter(labProfile.reportFooter || 'هذا التقرير تم إخراجه وتدقيقه إلكترونياً، ويعتبر معتمداً رسمياً ومطابقاً لمواصفات الجودة المخبرية الدولية (ISO 15189).');
    setAccreditationBadge(labProfile.accreditationBadge || 'ISO 15189 Certified Lab');
    const rawHeaderStyle = labProfile.headerStyle || (labProfile.reportTemplate ? TEMPLATE_TO_HEADER_STYLE_MAP[labProfile.reportTemplate] : undefined) || 'default';
    const mappedTemplateFromRaw = HEADER_STYLE_TO_TEMPLATE_MAP[rawHeaderStyle] || labProfile.reportTemplate || 'CLASSIC';
    const resolvedHeaderStyle = TEMPLATE_TO_HEADER_STYLE_MAP[mappedTemplateFromRaw] || rawHeaderStyle;
    setHeaderStyle(resolvedHeaderStyle);
    const syncedTemplate = HEADER_STYLE_TO_TEMPLATE_MAP[resolvedHeaderStyle] || mappedTemplateFromRaw || 'CLASSIC';
    setReportTemplate(syncedTemplate as any);
    if (labProfile.headerMode) setHeaderMode(labProfile.headerMode as any);
    if (labProfile.primaryColor) setPrimaryColor(labProfile.primaryColor);
    setLogoUrl(labProfile.logoUrl || '');
    setLogoWidthMm(labProfile.logoWidthMm ?? null);
    setLogoAlign(labProfile.logoAlign ?? null);
    setLogoOffsetXMm(labProfile.logoOffsetXMm ?? null);
    setLogoOffsetYMm(labProfile.logoOffsetYMm ?? null);

    if (labProfile.paperSize === 'A5' || labProfile.paperSize === 'A4') {
      setPaperSize(labProfile.paperSize);
    }
    setTopMarginMm(labProfile.topMarginMm ?? 15);
    setBottomMarginMm(labProfile.bottomMarginMm ?? 15);
    setLeftMarginMm(labProfile.leftMarginMm ?? 12);
    setRightMarginMm(labProfile.rightMarginMm ?? 12);

    setShowLabName(labProfile.showLabName ?? true);
    setShowLabSubtitle(labProfile.showLabSubtitle ?? true);
    setShowContactInfo(labProfile.showContactInfo ?? true);
    setShowDoctorInfo(labProfile.showDoctorInfo ?? true);
    setShowPatientBox(labProfile.showPatientBox ?? true);
    setShowReportBorder(labProfile.showReportBorder ?? true);
    setShowFooter(labProfile.showFooter ?? true);
    setShowFooterSignature(labProfile.showFooterSignature ?? true);

    setEnableQrCode(labProfile.enableQrCode ?? true);
    if (labProfile.qrCodePosition) setQrCodePosition(labProfile.qrCodePosition);
    if ((labProfile as any).qrCodeMode) setQrCodeMode((labProfile as any).qrCodeMode);
    if ((labProfile as any).showBarcode !== undefined) setShowBarcode(Boolean((labProfile as any).showBarcode));
    if ((labProfile as any).barcodePosition) setBarcodePosition((labProfile as any).barcodePosition as any);

    const hydratedWatermarkEnabled =
      labProfile.enableWatermark !== undefined
        ? Boolean(labProfile.enableWatermark)
        : Boolean((labProfile as any).watermarkEnabled);
    setEnableWatermark(hydratedWatermarkEnabled);
    setWatermarkType((labProfile.watermarkType as any) || (labProfile.watermarkImage ? 'IMAGE' : 'TEXT'));
    setWatermarkImage(labProfile.watermarkImage || '');
    setWatermarkText(labProfile.watermarkText || '');
    setWatermarkOpacity(labProfile.watermarkOpacity ?? 0.08);
    setWatermarkAngle(labProfile.watermarkAngle ?? -30);
    setWatermarkSize(labProfile.watermarkSize ?? 46);
    setWatermarkColor(labProfile.watermarkColor || '#0f172a');

    setLabNameFontSize(labProfile.labNameFontSize ?? 22);
    setLabNameColor(labProfile.labNameColor || labProfile.primaryColor || '#0284c7');
    setLabNameAlignment(labProfile.labNameAlignment || 'RIGHT');
    setLabNameStyle(labProfile.labNameStyle || 'DEFAULT');

    setFormBgColor(labProfile.formBgColor || '#ffffff');
    setHeaderBgColor(labProfile.headerBgColor || labProfile.primaryColor || '#0284c7');
    setHeaderTextColor(labProfile.headerTextColor || '#ffffff');
    setTextColor(labProfile.textColor || '#0f172a');
    setBorderColor(labProfile.borderColor || '#e2e8f0');

    if (labProfile.fontFamily) setFontFamily(labProfile.fontFamily);
    setHeaderFontFamily(labProfile.headerFontFamily || 'SAME');
    setLabNameEn(labProfile.labNameEn || '');
    setLabTagline(labProfile.labTagline || '');
    setWorkingHours(labProfile.workingHours || '');
    setShowLabNameEn(labProfile.showLabNameEn ?? true);
    setShowTagline(labProfile.showTagline ?? true);
    setShowLabLicense(labProfile.showLabLicense ?? true);
    setShowEdgeArt(labProfile.showEdgeArt ?? true);
    setLogoSource(labProfile.logoSource || (labProfile.logoUrl ? 'upload' : 'library'));
    setEmblemId(labProfile.emblemId || 'atomic_flask');
    setEmblemColorMode(labProfile.emblemColorMode || 'auto');
    setMonogramText(labProfile.monogramText || 'LB');
    setLogoFrame(labProfile.logoFrame || 'auto');
    setHeaderMotif(labProfile.headerMotif || 'dna');
    setMotifOpacity(labProfile.motifOpacity ?? 22);
    setContactPlacement(labProfile.contactPlacement);
    setFooterContactStyle(labProfile.footerContactStyle || 'editorial_sweep');
    setContactFontSize(labProfile.contactFontSize ?? 9.6);
    setShowAddress(labProfile.showAddress ?? true);
    setShowPhone(labProfile.showPhone ?? true);
    setShowWhatsapp(labProfile.showWhatsapp ?? true);
    setShowWorkingHours(labProfile.showWorkingHours ?? true);
    setOwnerPlacement(labProfile.ownerPlacement);
    setOwnerAlign(labProfile.ownerAlign || 'right');
    setOwnerCardStyle(labProfile.ownerCardStyle || 'editorial_clean');
    setShowSignLine(labProfile.showSignLine ?? true);
    setShowStamp(labProfile.showStamp ?? true);
    setCustomStampUrl(labProfile.customStampUrl || '');
    setTableHeadStyle(labProfile.tableHeadStyle || 'editorial_tint');
    setTableFullGrid(labProfile.tableFullGrid ?? false);
    if (labProfile.fontSize) setFontSize(labProfile.fontSize as any);

    setReportTitleFontSize(labProfile.reportTitleFontSize ?? 20);
    setTestNameFontSize(labProfile.testNameFontSize ?? 12);
    setResultValueFontSize(labProfile.resultValueFontSize ?? 12);
    setUnitFontSize(labProfile.unitFontSize ?? 11);
    setRefRangeFontSize(labProfile.refRangeFontSize ?? 11);
    setSpecialFormFontSize(labProfile.specialFormFontSize ?? labProfile.print_special_form_font_size ?? 13);
    setPatientNameFontSize(labProfile.patientNameFontSize ?? 13);
    setPatientInfoFontSize(labProfile.patientInfoFontSize ?? 11);

    if (labProfile.testNameFontWeight) setTestNameFontWeight(labProfile.testNameFontWeight);
    if (labProfile.resultValueFontWeight) setResultValueFontWeight(labProfile.resultValueFontWeight);

    if (labProfile.tableColumns && Array.isArray(labProfile.tableColumns) && labProfile.tableColumns.length > 0) {
      setTableColumns(labProfile.tableColumns);
    }
    setGroupByCategory(labProfile.groupByCategory ?? false);
    setGroupingStyle(labProfile.groupingStyle || 'category');
    setTableRowBorders(labProfile.tableRowBorders ?? true);
    const isZebraSaved = Boolean(labProfile.tableZebraStriping || (labProfile as any).tableStyle === 'zebra');
    setTableZebraStriping(isZebraSaved);
    if (labProfile.tableRowSpacing) setTableRowSpacing(labProfile.tableRowSpacing);
    if (labProfile.printRangeScope) setPrintRangeScope(labProfile.printRangeScope);

    if (labProfile.labEmblem) setLabEmblem(labProfile.labEmblem);
    if (labProfile.emblemPlacement) setEmblemPlacement(labProfile.emblemPlacement);
    if (labProfile.secondaryColor) setSecondaryColor(labProfile.secondaryColor);
    if (labProfile.showRangeBar !== undefined) setShowRangeBar(labProfile.showRangeBar);
    if (labProfile.patientLayout) setPatientLayout(labProfile.patientLayout as any);
    if ((labProfile as any).tableStyle) {
      setTableStyle((labProfile as any).tableStyle);
    } else if (isZebraSaved) {
      setTableStyle('zebra');
    }
    if ((labProfile as any).cbcLayoutTemplate) {
      const validIds = new Set(CBC_LAYOUT_TEMPLATES_LIST.map((x) => x.id));
      const savedCbcTpl = (labProfile as any).cbcLayoutTemplate;
      setCbcLayoutTemplate(validIds.has(savedCbcTpl) ? savedCbcTpl : 'SWELAB_3PART');
    }
    if (labProfile.customLetterheadUrl !== undefined) setCustomLetterheadUrl(labProfile.customLetterheadUrl || '');
    if (labProfile.useLetterheadBackground !== undefined) setUseLetterheadBackground(Boolean(labProfile.useLetterheadBackground));
    if (labProfile.letterheadMode) setLetterheadMode(labProfile.letterheadMode as any);
    if (labProfile.headerPaddingY !== undefined) setHeaderPaddingY(labProfile.headerPaddingY);
    setHydratedVersion((v) => v + 1);
  }, [labProfile, isServerSynced]);

  // Curated Medical Color Palettes (Harmonious Dual-Tone Branding)
  const CURATED_PALETTES = [
    { name: 'كحلي ملوكي (Royal Navy)', primary: '#1e3a8a', secondary: '#3b82f6', bg: '#f8fafc' },
    { name: 'فيروزي متروبوليس (Metropolis Teal)', primary: '#0d9488', secondary: '#14b8a6', bg: '#f0fdfa' },
    { name: 'سماوي أزور سريري (Azure Cyan)', primary: '#0284c7', secondary: '#38bdf8', bg: '#f0f9ff' },
    { name: 'زمردي استشاري (Consultant Emerald)', primary: '#059669', secondary: '#10b981', bg: '#f0fdf4' },
    { name: 'عنابي دياجنوستيك (Hematology Crimson)', primary: '#be123c', secondary: '#f43f5e', bg: '#fff1f2' },
    { name: 'ذهبي بغدادي رسمي (Baghdad Gold)', primary: '#1e3a8a', secondary: '#b45309', bg: '#fffbeb' },
    { name: 'بنفسجي تخصصي (Imperial Purple)', primary: '#7c3aed', secondary: '#a855f7', bg: '#faf5ff' },
    { name: 'برتقالي أسرة وأطفال (Family Orange)', primary: '#ea580c', secondary: '#fb923c', bg: '#fff7ed' },
    { name: 'كربوني داكن أنيق (Clinical Charcoal)', primary: '#0f172a', secondary: '#475569', bg: '#f8fafc' },
    { name: 'ياقوتي عميق (Deep Sapphire)', primary: '#4338ca', secondary: '#818cf8', bg: '#eef2ff' },
    { name: 'رصاصي طبي معتدل (Slate Steel)', primary: '#334155', secondary: '#64748b', bg: '#f1f5f9' },
    { name: '🖨️ وضع طابعة الليزر أبيض وأسود 100%', primary: '#000000', secondary: '#475569', bg: '#ffffff' },
  ];

  // Smart Canvas Logo Color Extractor
  const extractColorsFromImage = (imageSrc: string) => {
    try {
      const img = new Image();
      img.crossOrigin = 'Anonymous';
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = 64;
        canvas.height = 64;
        ctx.drawImage(img, 0, 0, 64, 64);
        const imgData = ctx.getImageData(0, 0, 64, 64).data;
        const colorCounts: Record<string, number> = {};
        for (let i = 0; i < imgData.length; i += 16) {
          const r = imgData[i];
          const g = imgData[i + 1];
          const b = imgData[i + 2];
          const a = imgData[i + 3];
          if (a < 128) continue;
          if (r > 240 && g > 240 && b > 240) continue;
          if (r < 25 && g < 25 && b < 25) continue;
          const qr = Math.round(r / 20) * 20;
          const qg = Math.round(g / 20) * 20;
          const qb = Math.round(b / 20) * 20;
          const hex = '#' + ((1 << 24) + (qr << 16) + (qg << 8) + qb).toString(16).slice(1);
          colorCounts[hex] = (colorCounts[hex] || 0) + 1;
        }
        const sorted = Object.keys(colorCounts).sort((a, b) => colorCounts[b] - colorCounts[a]);
        if (sorted.length > 0) {
          setExtractedColors(sorted.slice(0, 3));
        }
      };
      img.src = imageSrc;
    } catch (e) {
      console.warn('Could not extract colors from logo:', e);
    }
  };

  const fontOptions = [
    { id: 'Tajawal', name: 'تجوال (Tajawal)', desc: 'خط هندسي عصري ناعم وفائق الوضوح في التقارير الطبية' },
    { id: 'Cairo', name: 'كايرو (Cairo)', desc: 'خط كلاسيكي عريض وممتاز للقراءة السريعة' },
    { id: 'IBM Plex Sans Arabic', name: 'آي بي إم بلكس (IBM Plex)', desc: 'خط علمي احترافي ذو معايير تقنية عالية' },
    { id: 'Almarai', name: 'المراعي (Almarai)', desc: 'خط عربي ناعم ومريح للعين ومتوازن جداً' },
    { id: 'System', name: 'خط النظام (System / Arial)', desc: 'الخط الافتراضي السريع بدون تحميل خطوط خارجية' },
  ];

  // Column Reordering & Toggles
  const moveColumn = (index: number, direction: 'UP' | 'DOWN') => {
    const newCols = [...tableColumns];
    const targetIndex = direction === 'UP' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= newCols.length) return;
    const temp = newCols[index];
    newCols[index] = newCols[targetIndex];
    newCols[targetIndex] = temp;
    setTableColumns(newCols);
  };

  const toggleColumnVisibility = (index: number) => {
    const newCols = [...tableColumns];
    newCols[index] = { ...newCols[index], visible: !newCols[index].visible };
    setTableColumns(newCols);
  };

  const updateColumnAlign = (index: number, align: 'left' | 'center' | 'right') => {
    const newCols = [...tableColumns];
    newCols[index] = { ...newCols[index], align };
    setTableColumns(newCols);
  };

  const updateColumnLabel = (index: number, label: string) => {
    const newCols = [...tableColumns];
    newCols[index] = { ...newCols[index], label };
    setTableColumns(newCols);
  };

  // Canvas Image Downscaler (keeps PNG transparency, shrinks multi-MB uploads so SQLite/IPC/PDF stay fast & lossless)
  const compressImageFileToDataUrl = (file: File, maxDim: number): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('فشل قراءة ملف الصورة'));
      reader.onload = () => {
        const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!rawDataUrl) {
          reject(new Error('ملف صورة غير صالح'));
          return;
        }
        // Keep SVGs lossless without rasterization
        if (file.type === 'image/svg+xml' || rawDataUrl.startsWith('data:image/svg+xml')) {
          resolve(rawDataUrl);
          return;
        }
        const img = new Image();
        img.onload = () => {
          try {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            if (!w || !h) {
              resolve(rawDataUrl);
              return;
            }
            const needsScale = w > maxDim || h > maxDim;
            if (!needsScale && rawDataUrl.length < 350_000) {
              resolve(rawDataUrl);
              return;
            }
            const ratio = Math.min(1, maxDim / Math.max(w, h));
            const targetW = Math.max(1, Math.round(w * ratio));
            const targetH = Math.max(1, Math.round(h * ratio));
            const canvas = document.createElement('canvas');
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(rawDataUrl);
              return;
            }
            ctx.clearRect(0, 0, targetW, targetH);
            ctx.drawImage(img, 0, 0, targetW, targetH);
            const isJpeg = file.type === 'image/jpeg' || file.type === 'image/jpg';
            const outUrl = isJpeg ? canvas.toDataURL('image/jpeg', 0.88) : canvas.toDataURL('image/png');
            resolve(outUrl.length < rawDataUrl.length || needsScale ? outUrl : rawDataUrl);
          } catch {
            resolve(rawDataUrl);
          }
        };
        img.onerror = () => resolve(rawDataUrl);
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    });

  // Camera & File Handlers
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      toast.error('حجم الشعار يجب ألا يتجاوز 6 ميجابايت', 'تنبيه');
      return;
    }
    try {
      const optimized = await compressImageFileToDataUrl(file, 800);
      setLogoUrl(optimized);
      extractColorsFromImage(optimized);
      toast.success('تم تحميل الشعار واستخراج ألوان الهوية بنجاح!', 'تم الشعار');
    } catch {
      toast.error('تعذر معالجة ملف الشعار المختار', 'خطأ');
    }
  };

  const handleWatermarkLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      toast.error('حجم شعار العلامة المائية يجب ألا يتجاوز 6 ميجابايت', 'تنبيه');
      return;
    }
    try {
      const optimized = await compressImageFileToDataUrl(file, 1200);
      setWatermarkImage(optimized);
      setWatermarkType('IMAGE');
      setEnableWatermark(true);
      if (watermarkAngle === -30) {
        setWatermarkAngle(0);
      }
      if (watermarkOpacity <= 0.08) {
        setWatermarkOpacity(0.14);
      }
      toast.success('تم رفع صورة العلامة المائية وتفعيلها وسط الورقة بنجاح!', 'العلامة المائية');
    } catch {
      toast.error('تعذر معالجة صورة العلامة المائية المختارة', 'خطأ');
    }
  };

  const handleLetterheadUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      toast.error('حجم ملف الفورمة يجب ألا يتجاوز 8 ميجابايت', 'تنبيه الحجم');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomLetterheadUrl(reader.result);
        setUseLetterheadBackground(true);
        setLetterheadMode('DIGITAL_BACKGROUND');
        toast.success('تم رفع الفورمة المخصصة بنجاح وتفعيلها كخلفية رقمية!', 'تم الاعتماد');
      }
    };
    reader.readAsDataURL(file);
  };

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      setCameraStream(stream);
      setIsCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play();
        }
      }, 200);
    } catch (err: any) {
      toast.error('تعذر فتح الكاميرا. يرجى التأكد من توصيل الكاميرا ومنح الصلاحيات.', 'خطأ الكاميرا');
    }
  };

  const stopCamera = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      setCameraStream(null);
    }
    setIsCameraOpen(false);
  };

  const capturePhoto = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      setLogoUrl(dataUrl);
      extractColorsFromImage(dataUrl);
      toast.success('تم التقاط صورة الشعار واستخراج ألوان الهوية بنجاح!', 'تم الشعار');
    }
    stopCamera();
  };

  // Currency Handlers
  const handleSelectCurrency = (code: string) => {
    setSelectedCurrencyCode(code);
    setConversionSuccessMsg(null);
    if (code === 'CUSTOM') {
      setIsCustomCurrency(true);
    } else {
      setIsCustomCurrency(false);
      const currDef = SUPPORTED_CURRENCIES.find((c) => c.code === code);
      if (currDef) {
        setCurrency(currDef.symbol);
        const fromCurr = labProfile.currency || 'د.ع';
        const mult = calculateConversionMultiplier(fromCurr, currDef.code);
        setCustomMultiplier(String(mult < 0.001 ? mult.toFixed(7) : mult < 0.01 ? mult.toFixed(5) : mult < 1 ? mult.toFixed(4) : mult.toFixed(2)));
      }
    }
  };

  const handleConvertPrices = async () => {
    if (!currency.trim()) {
      toast.warning('يرجى تحديد رمز العملة أولاً', 'تنبيه');
      return;
    }
    setConvertingPrices(true);
    try {
      const multVal = customMultiplier ? Number(customMultiplier) : undefined;
      const res = await apiRequest('/tests/convert-currency', 'POST', {
        targetCurrency: currency.trim(),
        rate: multVal && multVal > 0 ? multVal : undefined,
      });

      if (res && res.success) {
        toast.success(`تم بنجاح تحويل وتعديل أسعار ${res.updatedTestsCount} فحصاً و ${res.updatedPanelsCount} باقة بالعملة الجديدة (${res.toCurrency})!`, 'اكتمل التحويل');
        setConversionSuccessMsg(`تم تحويل وتحديث أسعار كافة الفحوصات بالكتالوج لتناسب (${res.toCurrency})`);
        if (res.tests && res.panels) catalogCache.update(res.tests, res.panels);
        await updateLabProfile({ currency: res.toCurrency } as any);
      } else {
        throw new Error(res?.message || 'فشل التحويل');
      }
    } catch (err: any) {
      toast.error(err.message || 'فشل تحويل أسعار الفحوصات', 'خطأ');
    } finally {
      setConvertingPrices(false);
    }
  };

  const handleResetPricesToDefault = async () => {
    setResettingPrices(true);
    try {
      const res = await apiRequest('/tests/reset-prices', 'POST');
      if (res && res.success) {
        setCurrency('د.ع');
        setSelectedCurrencyCode('IQD');
        setIsCustomCurrency(false);
        setCustomMultiplier('1');
        if (res.tests && res.panels) catalogCache.update(res.tests, res.panels);
        await updateLabProfile({ currency: 'د.ع' } as any);
        toast.success('تمت استعادة كافة أسعار الفحوصات بالدينار العراقي (د.ع) بنجاح!', 'تمت الاستعادة');
        setConversionSuccessMsg('تمت استعادة الكتالوج بالكامل إلى التسعير العراقي الأصلي المعتمد (د.ع)');
      }
    } catch (err: any) {
      toast.error(err.message || 'فشل استعادة الأسعار الأصلية', 'خطأ');
    } finally {
      setResettingPrices(false);
    }
  };

  const buildSettingsPayload = () => {
    const cleanedSupervisors = normalizeSupervisorsList(supervisors);
    return {
      labName,
      labSubtitle,
      doctorName: cleanedSupervisors.length > 0 ? cleanedSupervisors[0].name : '',
      doctorTitle: cleanedSupervisors.length > 0 ? cleanedSupervisors[0].title : '',
      supervisors: cleanedSupervisors,
      labLicense: stripPlaceholderLicense(labLicense),
      whatsappNumber,
      currency,
      address,
      phone,
      reportFooter,
      accreditationBadge,
      reportTemplate: HEADER_STYLE_TO_TEMPLATE_MAP[headerStyle] || reportTemplate,
      headerMode,
      paperSize,
      topMarginMm: Number(topMarginMm),
      bottomMarginMm: Number(bottomMarginMm),
      leftMarginMm: Number(leftMarginMm),
      rightMarginMm: Number(rightMarginMm),
      primaryColor,
      logoUrl: logoUrl || '',
      logoWidthMm,
      logoAlign,
      logoOffsetXMm,
      logoOffsetYMm,

      // 8 Element Switches
      showLabName,
      showLabSubtitle,
      showContactInfo,
      showDoctorInfo,
      showPatientBox,
      showReportBorder,
      showFooter,
      showFooterSignature,

      // QR Code & 1D Barcode
      enableQrCode,
      qrCodePosition,
      qrCodeMode,
      showBarcode,
      barcodePosition,

      // Watermark
      enableWatermark,
      watermarkType,
      watermarkImage: watermarkImage || '',
      watermarkText: watermarkText.trim(),
      watermarkOpacity: Number(watermarkOpacity),
      watermarkAngle: Number(watermarkAngle),
      watermarkSize: Number(watermarkSize),
      watermarkColor,

      // Header Typography
      labNameFontSize: Number(labNameFontSize),
      labNameColor,
      labNameAlignment,
      labNameStyle,

      // Tab 1: Visual Design
      formBgColor,
      headerBgColor,
      headerTextColor,
      textColor,
      borderColor,
      fontFamily,
      headerFontFamily: headerFontFamily && headerFontFamily !== 'SAME' ? headerFontFamily : '',
      fontSize,
      reportTitleFontSize: Number(reportTitleFontSize),
      testNameFontSize: Number(testNameFontSize),
      resultValueFontSize: Number(resultValueFontSize),
      unitFontSize: Number(unitFontSize),
      refRangeFontSize: Number(refRangeFontSize),
      specialFormFontSize: Number(specialFormFontSize),
      print_special_form_font_size: Number(specialFormFontSize),
      patientNameFontSize: Number(patientNameFontSize),
      patientInfoFontSize: Number(patientInfoFontSize),
      testNameFontWeight,
      resultValueFontWeight,

      // Tab 2: Results & Columns Layout
      tableColumns,
      groupByCategory,
      groupingStyle,
      tableRowBorders,
      tableZebraStriping,
      tableRowSpacing,
      printRangeScope,

      // Flexible Clinical Architecture & Lego Block Extensions
      labEmblem,
      emblemPlacement,
      secondaryColor,
      showRangeBar,
      patientLayout,
      headerStyle,
      tableStyle,
      cbcLayoutTemplate,
      customLetterheadUrl,
      useLetterheadBackground,
      letterheadMode,
      headerPaddingY: Number(headerPaddingY),

      // Atelier Pro Optional Extensions (stored in extendedJson)
      labNameEn,
      labTagline,
      workingHours,
      showLabNameEn,
      showTagline,
      showLabLicense,
      showEdgeArt,
      logoSource,
      emblemId,
      emblemColorMode,
      monogramText,
      logoFrame,
      headerMotif,
      motifOpacity: Number(motifOpacity),
      ...(contactPlacement !== undefined ? { contactPlacement } : {}),
      footerContactStyle,
      contactFontSize: Number(contactFontSize),
      showAddress,
      showPhone,
      showWhatsapp,
      showWorkingHours,
      ...(ownerPlacement !== undefined ? { ownerPlacement } : {}),
      ownerAlign,
      ownerCardStyle,
      showSignLine,
      showStamp,
      customStampUrl,
      tableHeadStyle,
      tableFullGrid,
    };
  };

  const applyAtelierPatch = (patch: Record<string, any>) => {
    if ('labNameEn' in patch) setLabNameEn(String(patch.labNameEn ?? ''));
    if ('labTagline' in patch) setLabTagline(String(patch.labTagline ?? ''));
    if ('workingHours' in patch) setWorkingHours(String(patch.workingHours ?? ''));
    if ('showLabNameEn' in patch) setShowLabNameEn(Boolean(patch.showLabNameEn));
    if ('showTagline' in patch) setShowTagline(Boolean(patch.showTagline));
    if ('showLabLicense' in patch) setShowLabLicense(Boolean(patch.showLabLicense));
    if ('showEdgeArt' in patch) setShowEdgeArt(Boolean(patch.showEdgeArt));
    if ('logoSource' in patch) setLogoSource(patch.logoSource);
    if ('emblemId' in patch) setEmblemId(String(patch.emblemId));
    if ('emblemColorMode' in patch) setEmblemColorMode(patch.emblemColorMode);
    if ('monogramText' in patch) setMonogramText(String(patch.monogramText));
    if ('logoFrame' in patch) setLogoFrame(patch.logoFrame);
    if ('logoWidthMm' in patch) setLogoWidthMm(patch.logoWidthMm);
    if ('logoAlign' in patch) setLogoAlign(patch.logoAlign);
    if ('logoOffsetXMm' in patch) setLogoOffsetXMm(patch.logoOffsetXMm);
    if ('logoOffsetYMm' in patch) setLogoOffsetYMm(patch.logoOffsetYMm);
    if ('headerMotif' in patch) setHeaderMotif(patch.headerMotif);
    if ('motifOpacity' in patch) setMotifOpacity(Number(patch.motifOpacity));
    if ('contactPlacement' in patch) setContactPlacement(patch.contactPlacement);
    if ('showContactInfo' in patch) setShowContactInfo(Boolean(patch.showContactInfo));
    if ('footerContactStyle' in patch) setFooterContactStyle(patch.footerContactStyle);
    if ('contactFontSize' in patch) setContactFontSize(Number(patch.contactFontSize));
    if ('showAddress' in patch) setShowAddress(Boolean(patch.showAddress));
    if ('showPhone' in patch) setShowPhone(Boolean(patch.showPhone));
    if ('showWhatsapp' in patch) setShowWhatsapp(Boolean(patch.showWhatsapp));
    if ('showWorkingHours' in patch) setShowWorkingHours(Boolean(patch.showWorkingHours));
    if ('ownerPlacement' in patch) setOwnerPlacement(patch.ownerPlacement);
    if ('showDoctorInfo' in patch) setShowDoctorInfo(Boolean(patch.showDoctorInfo));
    if ('ownerAlign' in patch) setOwnerAlign(patch.ownerAlign);
    if ('ownerCardStyle' in patch) setOwnerCardStyle(patch.ownerCardStyle);
    if ('showSignLine' in patch) setShowSignLine(Boolean(patch.showSignLine));
    if ('showStamp' in patch) setShowStamp(Boolean(patch.showStamp));
    if ('customStampUrl' in patch) setCustomStampUrl(String(patch.customStampUrl ?? ''));
    if ('tableHeadStyle' in patch) setTableHeadStyle(patch.tableHeadStyle);
    if ('tableFullGrid' in patch) setTableFullGrid(Boolean(patch.tableFullGrid));
  };

  const handleSelectArchitecturalPreset = (opt: ReportHeaderOption) => {
    setHeaderStyle(opt.id);
    if (HEADER_STYLE_TO_TEMPLATE_MAP[opt.id]) {
      setReportTemplate(HEADER_STYLE_TO_TEMPLATE_MAP[opt.id]);
    }
    if (headerMode === 'PREPRINTED') setHeaderMode('DIGITAL');
    if (letterheadMode === 'PREPRINTED') setLetterheadMode('DIGITAL_BACKGROUND');
    if (opt.recommendedPrimary) {
      setPrimaryColor(opt.recommendedPrimary);
      setHeaderBgColor(opt.recommendedPrimary);
      setLabNameColor(opt.id === 'architect_diagonal_fold' ? '#ffffff' : opt.recommendedPrimary);
    }
    if (opt.recommendedSecondary) setSecondaryColor(opt.recommendedSecondary);
    if (opt.recommendedEmblem) setEmblemId(opt.recommendedEmblem);
    if (opt.recommendedMotif) setHeaderMotif(opt.recommendedMotif);
    if (opt.recommendedPatientLayout) setPatientLayout(opt.recommendedPatientLayout);
    if (opt.recommendedTableHead) setTableHeadStyle(opt.recommendedTableHead);
    if (opt.recommendedFooterContactStyle) setFooterContactStyle(opt.recommendedFooterContactStyle);
    if (opt.recommendedOwnerCardStyle) setOwnerCardStyle(opt.recommendedOwnerCardStyle);
    setShowEdgeArt(true);
    setContactPlacement('footer');
    setOwnerPlacement('footer');
    setShowContactInfo(true);
    setShowDoctorInfo(true);
    setLogoSource(logoUrl ? 'upload' : 'library');
    setTopMarginMm(10);
    setBottomMarginMm(12);
    setRightMarginMm(10);
    setLeftMarginMm(opt.id === 'swiss_vertical_spine' ? 14 : 10);
    toast.success(`تم تطبيق التصميم المعماري: ${opt.titleAr}`, 'تصميم متكامل');
  };

  const handleRemoveLogoWhiteBg = () => {
    if (!logoUrl) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) {
            d[i + 3] = 0;
          }
        }
        ctx.putImageData(imgData, 0, 0);
        setLogoUrl(canvas.toDataURL('image/png'));
        toast.success('تمت إزالة الخلفية البيضاء من الشعار محلياً بنجاح!', 'شعار شفاف');
      } catch {
        toast.warning('تعذر معالجة الشعار — يرجى رفع ملف PNG مباشر', 'تنبيه');
      }
    };
    img.src = logoUrl;
  };

  // Master Save Handler — SQLite is the sole source of truth; commit authoritative server snapshot on success.
  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = buildSettingsPayload();
      const saved = await apiRequest('/settings', 'POST', payload);
      if (saved && typeof saved === 'object') {
        applyServerSettingsSnapshot(saved);
      }
      setAutoSaveStatus('saved');
      setTimeout(() => setAutoSaveStatus('idle'), 2500);
      toast.success('تم حفظ كافة إعدادات الفورمة وتنسيق النتائج والمظهر بنجاح!', 'حفظ التكوين');
    } catch (err: any) {
      toast.error(err?.message || 'فشل حفظ الإعدادات', 'خطأ');
    } finally {
      setSaving(false);
    }
  };

  const openLivePrintPreview = async (url: string) => {
    try {
      const payload = buildSettingsPayload();
      const saved = await apiRequest('/settings', 'POST', payload);
      if (saved && typeof saved === 'object') {
        applyServerSettingsSnapshot(saved);
      }
    } catch {
      // Proceed to preview even if background sync fails
    }
    setPreviewModalUrl(url);
  };

  const exportBlankFormPdf = async (mode: 'blank' | 'unlined' | 'letterhead') => {
    if (isExportingBlankPdf) return;
    setIsExportingBlankPdf(true);
    try {
      try {
        const payload = buildSettingsPayload();
        const saved = await apiRequest('/settings', 'POST', payload);
        if (saved && typeof saved === 'object') {
          applyServerSettingsSnapshot(saved);
        }
      } catch {
        // Proceed with current server settings if background sync fails
      }
      const tpl = HEADER_STYLE_TO_TEMPLATE_MAP[headerStyle] || reportTemplate;
      const modeQuery =
        mode === 'letterhead'
          ? 'mode=letterhead'
          : mode === 'unlined'
            ? 'mode=blank&unlined=1'
            : 'mode=blank&lines=1';
      const url = `/api/templates/blank/print?${modeQuery}&template=${encodeURIComponent(tpl)}&headerStyle=${encodeURIComponent(headerStyle)}&paperSize=${paperSize}&format=pdf&download=1&_t=${Date.now()}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(errText || `فشل تصدير ملف PDF (${res.status})`);
      }
      const blob = await res.blob();
      const safeLab = String(labName || 'Labryo')
        .replace(/[\\/:*?"<>|\s]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48) || 'Labryo';
      const prefix =
        mode === 'letterhead'
          ? 'فورمة_جاهزة_CBC'
          : mode === 'unlined'
            ? 'فورمة_بدون_خطوط'
            : 'فورمة_مسطرة';
      const fileName = `${prefix}_${safeLab}_${paperSize}.pdf`;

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
      toast.success(`تم تصدير الفورمة بنجاح (${fileName}) ✓`, 'تصدير PDF');
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تصدير الفورمة كملف PDF', 'خطأ التصدير');
    } finally {
      setIsExportingBlankPdf(false);
    }
  };

  // Debounced auto-save to ensure Live Preview and Server settings never drift apart
  useEffect(() => {
    if (!isServerSynced || hydratedVersion === 0) {
      return;
    }
    if (suppressAutoSaveRef.current) {
      suppressAutoSaveRef.current = false;
      return;
    }

    const timer = setTimeout(async () => {
      setAutoSaveStatus('saving');
      try {
        const payload = buildSettingsPayload();
        const saved = await apiRequest('/settings', 'POST', payload);
        if (saved && typeof saved === 'object') {
          applyServerSettingsSnapshot(saved);
        }
        setAutoSaveStatus('saved');
        setTimeout(() => {
          setAutoSaveStatus('idle');
        }, 2500);
      } catch (e) {
        console.warn('Auto-save error:', e);
        setAutoSaveStatus('idle');
      }
    }, 800);

    return () => clearTimeout(timer);
  }, [
    labName, labSubtitle, supervisors, labLicense, whatsappNumber,
    currency, address, phone, reportFooter, accreditationBadge,
    headerStyle, reportTemplate, headerMode, paperSize,
    topMarginMm, bottomMarginMm, leftMarginMm, rightMarginMm,
    primaryColor, logoUrl, logoWidthMm, logoAlign, logoOffsetXMm, logoOffsetYMm,
    showLabName, showLabSubtitle, showContactInfo, showDoctorInfo,
    showPatientBox, showReportBorder, showFooter, showFooterSignature,
    enableQrCode, qrCodePosition, qrCodeMode, showBarcode, barcodePosition,
    enableWatermark, watermarkType, watermarkImage, watermarkText, watermarkOpacity, watermarkAngle, watermarkSize, watermarkColor,
    labNameFontSize, labNameColor, labNameAlignment, labNameStyle,
    formBgColor, headerBgColor, headerTextColor, textColor, borderColor,
    fontFamily, headerFontFamily, fontSize, reportTitleFontSize, testNameFontSize, resultValueFontSize,
    unitFontSize, refRangeFontSize, specialFormFontSize, patientNameFontSize, patientInfoFontSize,
    testNameFontWeight, resultValueFontWeight,
    tableColumns, groupByCategory, groupingStyle, tableRowBorders, tableZebraStriping,
    tableRowSpacing, printRangeScope,
    labEmblem, emblemPlacement, secondaryColor, showRangeBar, patientLayout,
    tableStyle, cbcLayoutTemplate, customLetterheadUrl, useLetterheadBackground, letterheadMode, headerPaddingY,
    labNameEn, labTagline, workingHours, showLabNameEn, showTagline, showLabLicense, showEdgeArt,
    logoSource, emblemId, emblemColorMode, monogramText, logoFrame, headerMotif, motifOpacity,
    contactPlacement, footerContactStyle, contactFontSize, showAddress, showPhone, showWhatsapp, showWorkingHours,
    ownerPlacement, ownerAlign, ownerCardStyle, showSignLine, showStamp, customStampUrl,
    tableHeadStyle, tableFullGrid,
    isServerSynced, hydratedVersion
  ]);

  // Measure live preview container width for exact 1:1 paper scaling (A4 = 210mm, A5 = 148mm)
  useEffect(() => {
    const el = previewContainerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 100) setPreviewContainerWidth(w);
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Fetch exact 1:1 print HTML from server preview renderer whenever design changes (with instant in-memory cache)
  useEffect(() => {
    const payloadSettings = buildSettingsPayload();
    const cacheKey = JSON.stringify({
      simulationMode: previewSimulationMode,
      settings: payloadSettings,
    });
    const cached = _previewHtmlCache.get(cacheKey);
    if (cached && previewRetryTick === 0) {
      setLivePreviewHtml(cached.html);
      setLivePreviewPageCount(cached.pageCount);
      setLivePreviewError(null);
      setLivePreviewLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLivePreviewLoading(true);
      setLivePreviewError(null);
      try {
        const res = await fetch('/api/templates/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            settings: payloadSettings,
            simulationMode: previewSimulationMode,
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          let errMsg = `فشل توليد المعاينة (${res.status})`;
          try {
            const errJson = await res.json();
            if (errJson?.message) errMsg = String(errJson.message);
          } catch {}
          throw new Error(errMsg);
        }
        const data = await res.json();
        if (!cancelled && data?.html) {
          const nextHtml = String(data.html);
          const nextPageCount = Number(data.pageCount) || 1;
          if (_previewHtmlCache.size >= MAX_PREVIEW_HTML_CACHE) {
            const oldestKey = _previewHtmlCache.keys().next().value;
            if (oldestKey !== undefined) _previewHtmlCache.delete(oldestKey);
          }
          _previewHtmlCache.set(cacheKey, { html: nextHtml, pageCount: nextPageCount });
          setLivePreviewHtml(nextHtml);
          setLivePreviewPageCount(nextPageCount);
          setLivePreviewError(null);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.warn('WYSIWYG preview error:', err);
          if (!cancelled) {
            setLivePreviewError(err?.message || 'تعذر توليد المعاينة المطابقة للطباعة');
          }
        }
      } finally {
        if (!cancelled) setLivePreviewLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    previewSimulationMode,
    labName, labSubtitle, supervisors, labLicense, whatsappNumber,
    currency, address, phone, reportFooter, accreditationBadge,
    headerStyle, reportTemplate, headerMode, paperSize,
    topMarginMm, bottomMarginMm, leftMarginMm, rightMarginMm,
    primaryColor, logoUrl, logoWidthMm, logoAlign, logoOffsetXMm, logoOffsetYMm,
    showLabName, showLabSubtitle, showContactInfo, showDoctorInfo,
    showPatientBox, showReportBorder, showFooter, showFooterSignature,
    enableQrCode, qrCodePosition, qrCodeMode, showBarcode, barcodePosition,
    enableWatermark, watermarkType, watermarkImage, watermarkText, watermarkOpacity, watermarkAngle, watermarkSize, watermarkColor,
    labNameFontSize, labNameColor, labNameAlignment, labNameStyle,
    formBgColor, headerBgColor, headerTextColor, textColor, borderColor,
    fontFamily, headerFontFamily, fontSize, reportTitleFontSize, testNameFontSize, resultValueFontSize,
    unitFontSize, refRangeFontSize, specialFormFontSize, patientNameFontSize, patientInfoFontSize,
    testNameFontWeight, resultValueFontWeight,
    tableColumns, groupByCategory, groupingStyle, tableRowBorders, tableZebraStriping,
    tableRowSpacing, printRangeScope,
    labEmblem, emblemPlacement, secondaryColor, showRangeBar, patientLayout,
    tableStyle, cbcLayoutTemplate, customLetterheadUrl, useLetterheadBackground, letterheadMode, headerPaddingY,
    labNameEn, labTagline, workingHours, showLabNameEn, showTagline, showLabLicense, showEdgeArt,
    logoSource, emblemId, emblemColorMode, monogramText, logoFrame, headerMotif, motifOpacity,
    contactPlacement, footerContactStyle, contactFontSize, showAddress, showPhone, showWhatsapp, showWorkingHours,
    ownerPlacement, ownerAlign, ownerCardStyle, showSignLine, showStamp, customStampUrl,
    tableHeadStyle, tableFullGrid,
    previewRetryTick
  ]);

  const openSampleTestPrint = async (extraParams = '') => {
    const resolvedTpl = HEADER_STYLE_TO_TEMPLATE_MAP[headerStyle] || reportTemplate;
    const baseQuery = `force=true&template=${encodeURIComponent(resolvedTpl)}&headerStyle=${encodeURIComponent(headerStyle)}&paperSize=${paperSize}${extraParams}&_t=${Date.now()}`;
    try {
      const payload = buildSettingsPayload();
      const saved = await apiRequest('/settings', 'POST', payload);
      if (saved && typeof saved === 'object') {
        applyServerSettingsSnapshot(saved);
      }
    } catch {}
    try {
      const res = await fetch('/api/samples?limit=1');
      if (res.ok) {
        const data = await res.json();
        const firstSample = Array.isArray(data) ? data[0] : (Array.isArray(data?.samples) ? data.samples[0] : null);
        if (firstSample?.id) {
          setPreviewModalUrl(`/api/samples/${encodeURIComponent(String(firstSample.id))}/print?${baseQuery}`);
          return;
        }
      }
    } catch {}
    setPreviewModalUrl(
      `/api/templates/blank/print?mode=sample&template=${encodeURIComponent(resolvedTpl)}&headerStyle=${encodeURIComponent(headerStyle)}&paperSize=${paperSize}&_t=${Date.now()}`
    );
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.25fr) minmax(400px, 1fr)', gap: '20px', alignItems: 'start' }} dir="rtl">
      {/* -------------------------------------------------------------
          LEFT PANE: CONTROLS & SUB-TABS
          ------------------------------------------------------------- */}
      <div
        className="glass-card custom-scrollbar"
        style={{
          padding: '20px',
          maxHeight: 'calc(100vh - 140px)',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        {/* Header & Sub-Tabs Navigation */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
          <div>
            <h2 style={{ fontSize: '16px', fontWeight: 900, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Layout size={20} color="var(--accent-cyan)" />
              <span>مصمم فورمة النتائج والتقارير الطبية (Form & Report Designer)</span>
            </h2>
            <p style={{ fontSize: '11.5px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
              التحكم الشامل بهوية المختبر، الهوامش بالمليمتر، الألوان والخطوط، وتنسيق أعمدة النتائج بدقة
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            {/* Fixed-width Status Badge with Zero Cumulative Layout Shift (CLS) */}
            <div
              style={{
                minWidth: '165px',
                height: '34px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '0 10px',
                borderRadius: '8px',
                fontSize: '11px',
                fontWeight: 700,
                background: autoSaveStatus === 'saving'
                  ? 'rgba(6, 182, 212, 0.1)'
                  : autoSaveStatus === 'saved'
                  ? 'rgba(16, 185, 129, 0.1)'
                  : 'transparent',
                border: autoSaveStatus === 'saving'
                  ? '1px solid rgba(6, 182, 212, 0.25)'
                  : autoSaveStatus === 'saved'
                  ? '1px solid rgba(16, 185, 129, 0.25)'
                  : '1px solid transparent',
                opacity: autoSaveStatus === 'idle' ? 0 : 1,
                transition: 'opacity 0.25s ease, background 0.25s ease, border-color 0.25s ease',
                pointerEvents: 'none',
                userSelect: 'none',
              }}
            >
              {autoSaveStatus === 'saving' && (
                <>
                  <RefreshCw size={13} className="animate-spin" color="var(--accent-cyan)" />
                  <span style={{ color: 'var(--accent-cyan)' }}>جاري الحفظ التلقائي...</span>
                </>
              )}
              {autoSaveStatus === 'saved' && (
                <>
                  <CheckCircle2 size={13} color="#10b981" />
                  <span style={{ color: '#10b981' }}>تم الحفظ والمزامنة تلقائياً</span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="btn-cyan-primary"
              style={{
                padding: '0 18px',
                height: '36px',
                fontSize: '12px',
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                flexShrink: 0,
              }}
            >
              <Check size={16} />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ وتطبيق التصميم'}</span>
            </button>
          </div>
        </div>

        {/* The 3 Main Sections Tabs: Identity & Header Styles, Visual Design, and Results Columns */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', background: 'var(--bg-input-deep)', padding: '4px', borderRadius: '10px', border: '1px solid var(--border-color)' }}>
          <button
            type="button"
            onClick={() => setDesignerTab('IDENTITY_MARGINS')}
            style={{
              padding: '8px 6px',
              borderRadius: '7px',
              border: 'none',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: 800,
              background: designerTab === 'IDENTITY_MARGINS' ? 'rgba(6, 182, 212, 0.2)' : 'transparent',
              color: designerTab === 'IDENTITY_MARGINS' ? 'var(--accent-cyan)' : 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
              boxShadow: designerTab === 'IDENTITY_MARGINS' ? '0 2px 6px rgba(0,0,0,0.1)' : 'none',
            }}
          >
            <Building2 size={15} />
            <span>1. الهوية والترويسة والهوامش</span>
          </button>

          <button
            type="button"
            onClick={() => setDesignerTab('VISUAL_DESIGN')}
            style={{
              padding: '8px 6px',
              borderRadius: '7px',
              border: 'none',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: 800,
              background: designerTab === 'VISUAL_DESIGN' ? 'rgba(6, 182, 212, 0.2)' : 'transparent',
              color: designerTab === 'VISUAL_DESIGN' ? 'var(--accent-cyan)' : 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
              boxShadow: designerTab === 'VISUAL_DESIGN' ? '0 2px 6px rgba(0,0,0,0.1)' : 'none',
            }}
          >
            <Palette size={15} />
            <span>2. الألوان والخطوط والشعار</span>
          </button>

          <button
            type="button"
            onClick={() => setDesignerTab('RESULTS_COLUMNS')}
            style={{
              padding: '8px 6px',
              borderRadius: '7px',
              border: 'none',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: 800,
              background: designerTab === 'RESULTS_COLUMNS' ? 'rgba(6, 182, 212, 0.2)' : 'transparent',
              color: designerTab === 'RESULTS_COLUMNS' ? 'var(--accent-cyan)' : 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
              boxShadow: designerTab === 'RESULTS_COLUMNS' ? '0 2px 6px rgba(0,0,0,0.1)' : 'none',
            }}
          >
            <FileText size={15} />
            <span>3. أعمدة النتائج والجدول</span>
          </button>
        </div>

        {/* -------------------------------------------------------------
            HEADER STYLE & LEGO SECTION SWAPPER (Inside IDENTITY_MARGINS)
            ------------------------------------------------------------- */}
        {designerTab === 'IDENTITY_MARGINS' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* 1.1. Auto-Extracted Logo Palette Notification Banner */}
            {extractedColors.length > 0 && (
              <div
                style={{
                  background: 'linear-gradient(135deg, rgba(6, 182, 212, 0.12) 0%, rgba(99, 102, 241, 0.08) 100%)',
                  border: '1.5px solid var(--accent-cyan)',
                  borderRadius: '12px',
                  padding: '14px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '12px',
                  boxShadow: '0 4px 12px rgba(6, 182, 212, 0.15)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: 'var(--accent-cyan)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#000' }}>
                    <Palette size={20} />
                  </div>
                  <div>
                    <strong style={{ fontSize: '13px', color: 'var(--text-main)', display: 'block' }}>
                      🎨 تم استخراج لوحة ألوان هويتك البصرية من الشعار تلقائياً!
                    </strong>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      الألوان المتناسقة المكتشفة في شعار مختبرك:
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginRight: '8px' }}>
                    {extractedColors.map((clr, idx) => (
                      <div
                        key={idx}
                        title={`لون الشعار المستخرج: ${clr}`}
                        style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '6px',
                          background: clr,
                          border: '2px solid #fff',
                          boxShadow: '0 2px 5px rgba(0,0,0,0.25)',
                        }}
                      />
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (extractedColors[0]) {
                      setHeaderBgColor(extractedColors[0]);
                      setPrimaryColor(extractedColors[0]);
                    }
                    if (extractedColors[1]) {
                      setSecondaryColor(extractedColors[1]);
                    }
                    toast.success('تم تطبيق ألوان الشعار على التقرير بالكامل بنجاح!', 'تناسق الهوية البصرية');
                  }}
                  className="btn-cyan-primary"
                  style={{ padding: '6px 14px', fontSize: '11.5px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  <Sparkles size={14} />
                  <span>تطبيق ألوان الشعار على الفورمة بالكامل</span>
                </button>
              </div>
            )}

            {/* 1.2. Modular Section Swapper (Lego-Style Report Builder) */}
            <div
              style={{
                background: 'var(--bg-card)',
                border: '1.5px solid var(--border-color)',
                borderRadius: '14px',
                padding: '16px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{ width: '30px', height: '30px', borderRadius: '8px', background: 'rgba(6, 182, 212, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-cyan)' }}>
                    <Layers size={17} />
                  </div>
                  <div>
                    <strong style={{ fontSize: '13.5px', color: 'var(--text-main)', display: 'block' }}>
                      🧩 أنماط الترويسة ومُبدّل أجزاء الفورمة المستقل (Header &amp; Section Swapper)
                    </strong>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      اختر من بين {REPORT_HEADER_OPTIONS.length} تصميماً معتمداً ومميزاً (25 تصميماً حديثاً ومبتكراً + الكلاسيكي + البسيط النقي) مع معاينة ومطابقة 100% للطباعة
                    </span>
                  </div>
                </div>
                <span style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--accent-cyan)', background: 'rgba(6, 182, 212, 0.1)', padding: '3px 8px', borderRadius: '6px' }}>
                  {REPORT_HEADER_OPTIONS.length} تصاميم معتمدة
                </span>
              </div>

              {/* Block A: Full-Width Curated Distinct Header Styles */}
              <div style={{ background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '12px', marginBottom: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                    1. نمط الترويسة (التصاميم المعتمدة):
                  </span>
                  <select
                    value={headerStyle}
                    onChange={(e) => {
                      const val = e.target.value;
                      setHeaderStyle(val);
                      if (HEADER_STYLE_TO_TEMPLATE_MAP[val]) {
                        setReportTemplate(HEADER_STYLE_TO_TEMPLATE_MAP[val]);
                      }
                      if (headerMode === 'PREPRINTED') {
                        setHeaderMode('DIGITAL');
                      }
                      if (letterheadMode === 'PREPRINTED') {
                        setLetterheadMode('DIGITAL_BACKGROUND');
                      }
                      toast.success('تم تحديث نمط الترويسة في المعاينة والطباعة', 'نمط الترويسة');
                    }}
                    className="input-control"
                    style={{ maxWidth: '340px', height: '34px', fontSize: '11.5px', fontWeight: 800 }}
                  >
                    {REPORT_HEADER_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.titleAr} ({opt.titleEn})
                      </option>
                    ))}
                  </select>
                </div>

                <ArchitecturalPresetsGallery
                  activeHeaderStyle={headerStyle}
                  onSelectArchitectural={handleSelectArchitecturalPreset}
                  onSelectLegacy={(hs) => {
                    setHeaderStyle(hs.id);
                    if (HEADER_STYLE_TO_TEMPLATE_MAP[hs.id]) {
                      setReportTemplate(HEADER_STYLE_TO_TEMPLATE_MAP[hs.id]);
                    }
                    if (headerMode === 'PREPRINTED') {
                      setHeaderMode('DIGITAL');
                    }
                    if (letterheadMode === 'PREPRINTED') {
                      setLetterheadMode('DIGITAL_BACKGROUND');
                    }
                    toast.success(`تم اختيار نمط الترويسة: ${hs.titleAr}`, 'تحديث الترويسة');
                  }}
                />

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '10px', borderTop: '1px dashed var(--border-color)', paddingTop: '8px' }}>
                  <span style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--text-secondary)' }}>
                    نمط وتأطير اسم المختبر:
                  </span>
                  {[
                    { id: 'DEFAULT', title: 'كلاسيكي' },
                    { id: 'BOLD', title: 'عريض بارز' },
                    { id: 'MODERN_BADGE', title: 'شارة حديثة' },
                    { id: 'ELEGANT_BORDER', title: 'إطار رسمي' },
                  ].map((ns) => (
                    <button
                      key={ns.id}
                      type="button"
                      onClick={() => {
                        setLabNameStyle(ns.id as any);
                        setShowLabName(true);
                        if (headerMode === 'PREPRINTED') {
                          setHeaderMode('DIGITAL');
                        }
                        if (letterheadMode === 'PREPRINTED') {
                          setLetterheadMode('DIGITAL_BACKGROUND');
                        }
                        toast.success(`تم تطبيق نمط وتأطير الاسم: ${ns.title}`, 'معاينة فورية');
                      }}
                      style={{
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: labNameStyle === ns.id ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: labNameStyle === ns.id ? 'rgba(6, 182, 212, 0.18)' : 'var(--bg-card)',
                        color: labNameStyle === ns.id ? 'var(--accent-cyan)' : 'var(--text-main)',
                        fontSize: '10px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {ns.title}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
                {/* Block B: Patient Box Layout */}
                <div style={{ background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '12px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-main)', display: 'block', marginBottom: '8px' }}>
                    2. بطاقة بيانات المريض (Patient Box):
                  </span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px' }}>
                    {[
                      { id: 'editorial_ribbon', title: 'شريط مطبعي سطر واحد' },
                      { id: 'grid', title: 'شبكي ثلاثي' },
                      { id: 'cards', title: 'بطاقات عصرية' },
                      { id: 'compact', title: 'مضغوط سطرين' },
                      { id: 'classic_box', title: 'صندوق رسمي' },
                    ].map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => {
                          setPatientLayout(pl.id as any);
                          setShowPatientBox(true);
                          if (previewSimulationMode === 'letterhead') setPreviewSimulationMode('normal');
                          toast.success(`تم اختيار تخطيط المريض: ${pl.title}`, 'تحديث الجزء');
                        }}
                        style={{
                          padding: '6px 4px',
                          borderRadius: '6px',
                          border: patientLayout === pl.id ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: patientLayout === pl.id ? 'rgba(6, 182, 212, 0.18)' : 'var(--bg-card)',
                          color: patientLayout === pl.id ? 'var(--accent-cyan)' : 'var(--text-main)',
                          fontSize: '10.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {pl.title}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Block C: Table Style */}
                <div style={{ background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '12px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-main)', display: 'block', marginBottom: '8px' }}>
                    3. نمط جدول النتائج (Results Table):
                  </span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px' }}>
                    {[
                      { id: 'clean_lines', title: 'خطوط هادئة' },
                      { id: 'zebra', title: 'تقليم لوني' },
                      { id: 'grid', title: 'شبكة خلايا' },
                      { id: 'compact', title: 'كثيف مدمج' },
                    ].map((ts) => (
                      <button
                        key={ts.id}
                        type="button"
                        onClick={() => {
                          setTableStyle(ts.id as any);
                          setTableZebraStriping(ts.id === 'zebra');
                          setTableFullGrid(ts.id === 'grid');
                          if (previewSimulationMode === 'letterhead') setPreviewSimulationMode('normal');
                          toast.success(`تم اختيار نمط الجدول: ${ts.title}`, 'تحديث الجزء');
                        }}
                        style={{
                          padding: '6px 4px',
                          borderRadius: '6px',
                          border: tableStyle === ts.id ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: tableStyle === ts.id ? 'rgba(6, 182, 212, 0.18)' : 'var(--bg-card)',
                          color: tableStyle === ts.id ? 'var(--accent-cyan)' : 'var(--text-main)',
                          fontSize: '10.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {ts.title}
                      </button>
                    ))}
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 800, color: 'var(--text-muted)', display: 'block', marginTop: '8px', marginBottom: '5px' }}>
                    ترويسة الجدول (للتصاميم المعمارية):
                  </span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' }}>
                    {(
                      [
                        ['editorial_tint', 'خطوط وخلفية ناعمة'],
                        ['gradient', 'شريط متدرج ملون'],
                        ['journal_rules', 'تحريري (خط فقط)'],
                        ['solid_dark', 'شريط داكن فخم'],
                      ] as const
                    ).map(([id, title]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setTableHeadStyle(id);
                          if (previewSimulationMode === 'letterhead') setPreviewSimulationMode('normal');
                        }}
                        style={{
                          padding: '5px 4px',
                          borderRadius: '6px',
                          border: tableHeadStyle === id ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: tableHeadStyle === id ? 'rgba(6, 182, 212, 0.16)' : 'var(--bg-card)',
                          color: tableHeadStyle === id ? 'var(--accent-cyan)' : 'var(--text-main)',
                          fontSize: '9.8px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {title}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Block D: Quick Security & Badges */}
                <div style={{ background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '12px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-main)', display: 'block', marginBottom: '8px' }}>
                    4. الأمان والاعتماد (Security &amp; Badges):
                  </span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px' }}>
                    <button
                      type="button"
                      onClick={() => setShowFooterSignature(!showFooterSignature)}
                      style={{
                        padding: '6px 4px',
                        borderRadius: '6px',
                        border: showFooterSignature ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: showFooterSignature ? 'rgba(6, 182, 212, 0.18)' : 'var(--bg-card)',
                        color: showFooterSignature ? 'var(--accent-cyan)' : 'var(--text-muted)',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {showFooterSignature ? '✓ ختم وتوقيع' : 'ختم وتوقيع'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEnableQrCode(!enableQrCode)}
                      style={{
                        padding: '6px 4px',
                        borderRadius: '6px',
                        border: enableQrCode ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: enableQrCode ? 'rgba(6, 182, 212, 0.18)' : 'var(--bg-card)',
                        color: enableQrCode ? 'var(--accent-cyan)' : 'var(--text-muted)',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {enableQrCode ? '✓ كود QR الذكي' : 'كود QR الذكي'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nextEnabled = !enableWatermark;
                        setEnableWatermark(nextEnabled);
                        if (nextEnabled && watermarkType === 'IMAGE') {
                          if (!watermarkImage && logoUrl) {
                            setWatermarkImage(logoUrl);
                            if (watermarkAngle === -30) setWatermarkAngle(0);
                          }
                          if (watermarkOpacity <= 0.08) setWatermarkOpacity(0.14);
                        }
                      }}
                      style={{
                        padding: '6px 4px',
                        borderRadius: '6px',
                        border: enableWatermark ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: enableWatermark ? 'rgba(6, 182, 212, 0.18)' : 'var(--bg-card)',
                        color: enableWatermark ? 'var(--accent-cyan)' : 'var(--text-muted)',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {enableWatermark ? '✓ علامة مائية' : 'علامة مائية'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRangeBar(!showRangeBar)}
                      style={{
                        padding: '6px 4px',
                        borderRadius: '6px',
                        border: showRangeBar ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: showRangeBar ? 'rgba(6, 182, 212, 0.18)' : 'var(--bg-card)',
                        color: showRangeBar ? 'var(--accent-cyan)' : 'var(--text-muted)',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {showRangeBar ? '✓ مؤشر المعدل' : 'مؤشر المعدل'}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* 1.3. 12 Curated Medical Color Palettes */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Palette size={15} color="var(--accent-cyan)" />
                  <span>لوحات ألوان الهوية الطبية المتناسقة (12 لوحة طبية احترافية):</span>
                </span>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>نقرة واحدة لتوحيد ألوان الورقة بالكامل</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px' }}>
                {CURATED_PALETTES.map((pal, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setHeaderBgColor(pal.primary);
                      setPrimaryColor(pal.primary);
                      setSecondaryColor(pal.secondary);
                      setLabNameColor(pal.primary);
                      toast.success(`تم تطبيق لوحة: ${pal.name}`, 'تناغم الألوان');
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 10px',
                      borderRadius: '8px',
                      background: 'var(--bg-input-deep)',
                      border: headerBgColor === pal.primary ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                      cursor: 'pointer',
                      textAlign: 'right',
                    }}
                  >
                    <div style={{ display: 'flex', gap: '2px', flexShrink: 0 }}>
                      <div style={{ width: '12px', height: '22px', borderRadius: '4px 0 0 4px', background: pal.primary }} />
                      <div style={{ width: '12px', height: '22px', borderRadius: '0 4px 4px 0', background: pal.secondary }} />
                    </div>
                    <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {pal.name}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* -------------------------------------------------------------
            TAB 2: VISUAL DESIGN (الشكل والألوان والخطوط)
            ------------------------------------------------------------- */}
        {designerTab === 'VISUAL_DESIGN' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Color Palette Controls */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <Palette size={16} color="var(--accent-cyan)" />
                <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>ألوان عناصر الفورمة والورقة (Form Color Palette):</strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                {/* Form Background Color */}
                <div style={{ background: 'var(--bg-input-deep)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
                    لون خلفية الورقة (Form Background):
                  </span>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                      type="color"
                      value={formBgColor}
                      onChange={(e) => setFormBgColor(e.target.value)}
                      style={{ width: '38px', height: '32px', borderRadius: '4px', border: '1px solid var(--border-color)', cursor: 'pointer', background: 'transparent' }}
                    />
                    <input
                      type="text"
                      value={formBgColor}
                      onChange={(e) => setFormBgColor(e.target.value)}
                      className="input-control"
                      style={{ height: '32px', fontSize: '11px', textAlign: 'center', fontWeight: 800 }}
                    />
                    <button
                      type="button"
                      onClick={() => setFormBgColor('#ffffff')}
                      className="btn-secondary"
                      style={{ height: '32px', padding: '0 8px', fontSize: '10px' }}
                      title="استعادة أبيض ناصع"
                    >
                      أبيض
                    </button>
                  </div>
                </div>

                {/* Header Background Color */}
                <div style={{ background: 'var(--bg-input-deep)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
                    لون ترويسة الجدول/التقرير (Header Color):
                  </span>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                      type="color"
                      value={headerBgColor}
                      onChange={(e) => {
                        setHeaderBgColor(e.target.value);
                        setPrimaryColor(e.target.value);
                      }}
                      style={{ width: '38px', height: '32px', borderRadius: '4px', border: '1px solid var(--border-color)', cursor: 'pointer', background: 'transparent' }}
                    />
                    <input
                      type="text"
                      value={headerBgColor}
                      onChange={(e) => {
                        setHeaderBgColor(e.target.value);
                        setPrimaryColor(e.target.value);
                      }}
                      className="input-control"
                      style={{ height: '32px', fontSize: '11px', textAlign: 'center', fontWeight: 800 }}
                    />
                    <button
                      type="button"
                      onClick={() => setHeaderBgColor('#0284c7')}
                      className="btn-secondary"
                      style={{ height: '32px', padding: '0 8px', fontSize: '10px' }}
                      title="اللون الملكي"
                    >
                      أزرق
                    </button>
                  </div>
                </div>

                {/* Primary Text Color */}
                <div style={{ background: 'var(--bg-input-deep)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
                    لون النصوص الأساسية (Body Text Color):
                  </span>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                      type="color"
                      value={textColor}
                      onChange={(e) => setTextColor(e.target.value)}
                      style={{ width: '38px', height: '32px', borderRadius: '4px', border: '1px solid var(--border-color)', cursor: 'pointer', background: 'transparent' }}
                    />
                    <input
                      type="text"
                      value={textColor}
                      onChange={(e) => setTextColor(e.target.value)}
                      className="input-control"
                      style={{ height: '32px', fontSize: '11px', textAlign: 'center', fontWeight: 800 }}
                    />
                    <button
                      type="button"
                      onClick={() => setTextColor('#0f172a')}
                      className="btn-secondary"
                      style={{ height: '32px', padding: '0 8px', fontSize: '10px' }}
                      title="رمادي غامق احترافي"
                    >
                      داكن
                    </button>
                  </div>
                </div>

                {/* Borders / Dividers Color */}
                <div style={{ background: 'var(--bg-input-deep)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
                    لون الفواصل والحدود (Dividers & Borders):
                  </span>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                      type="color"
                      value={borderColor}
                      onChange={(e) => setBorderColor(e.target.value)}
                      style={{ width: '38px', height: '32px', borderRadius: '4px', border: '1px solid var(--border-color)', cursor: 'pointer', background: 'transparent' }}
                    />
                    <input
                      type="text"
                      value={borderColor}
                      onChange={(e) => setBorderColor(e.target.value)}
                      className="input-control"
                      style={{ height: '32px', fontSize: '11px', textAlign: 'center', fontWeight: 800 }}
                    />
                    <button
                      type="button"
                      onClick={() => setBorderColor('#cbd5e1')}
                      className="btn-secondary"
                      style={{ height: '32px', padding: '0 8px', fontSize: '10px' }}
                    >
                      فضي
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Typography Engine & Font Family */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <Type size={16} color="var(--accent-teal)" />
                <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>نوع خط التقرير الطبي (Arabic RTL Font Family):</strong>
              </div>

              <div style={{ marginBottom: '16px' }}>
                <FontFamilyPicker
                  fontFamily={fontFamily}
                  headerFontFamily={headerFontFamily}
                  onChangeFontFamily={(id) => setFontFamily(id)}
                  onChangeHeaderFontFamily={(id) => setHeaderFontFamily(id)}
                />
              </div>

              {/* Per-Element Font Sizes & Weights */}
              <div style={{ background: 'var(--bg-input-deep)', padding: '14px', borderRadius: '10px', border: '1px solid var(--border-color)' }}>
                {/* Quick Overall Font Scale Presets */}
                <div style={{ marginBottom: '14px', paddingBottom: '12px', borderBottom: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                      ⚡ المقياس العام الموحد لخطوط التقرير (Quick Overall Scale):
                    </span>
                    <span style={{ fontSize: '11px', color: 'var(--accent-cyan)', fontWeight: 800 }}>
                      {fontSize === 'SMALL' ? 'صغير واقتصادي' : fontSize === 'LARGE' ? 'كبير وواضح' : 'متوسط متوازن'}
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                    {[
                      { id: 'SMALL', label: '🔤 صغير (Small - 10.5px)', desc: 'لتوفير المساحة في الفحوصات الطويلة' },
                      { id: 'MEDIUM', label: '🔤 متوسط (Medium - 12px)', desc: 'القياس القياسي المتوازن' },
                      { id: 'LARGE', label: '🔤 كبير (Large - 13.5px)', desc: 'كبير وواضح جداً لسهولة القراءة' },
                    ].map((sz) => (
                      <button
                        key={sz.id}
                        type="button"
                        onClick={() => applyFontSizePreset(sz.id as any)}
                        style={{
                          padding: '8px 10px',
                          borderRadius: '6px',
                          border: fontSize === sz.id ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: fontSize === sz.id ? 'rgba(6, 182, 212, 0.15)' : 'var(--bg-card)',
                          color: fontSize === sz.id ? 'var(--accent-cyan)' : 'var(--text-main)',
                          cursor: 'pointer',
                          textAlign: 'right',
                          fontSize: '11px',
                          fontWeight: fontSize === sz.id ? 800 : 600,
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <div>{sz.label}</div>
                        <div style={{ fontSize: '9.5px', color: 'var(--text-muted)', marginTop: '2px' }}>{sz.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--accent-cyan)', display: 'block', marginBottom: '12px' }}>
                  📏 تحديد حجم الخط لكل عنصر في الجدول على حدة (Per-Element Font Sizes):
                </span>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
                  {/* Test Name Size & Weight */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>اسم الفحص (Investigation):</span>
                      <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{testNameFontSize}px</strong>
                    </div>
                    <input
                      type="range"
                      min={9}
                      max={18}
                      value={testNameFontSize}
                      onChange={(e) => setTestNameFontSize(Number(e.target.value))}
                      style={{ width: '100%', marginBottom: '6px' }}
                    />
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => setTestNameFontWeight('normal')}
                        style={{
                          flex: 1,
                          padding: '4px',
                          fontSize: '10.5px',
                          borderRadius: '4px',
                          border: testNameFontWeight === 'normal' ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: testNameFontWeight === 'normal' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
                          color: testNameFontWeight === 'normal' ? 'var(--accent-cyan)' : 'var(--text-muted)',
                          cursor: 'pointer',
                        }}
                      >
                        عادي (Regular)
                      </button>
                      <button
                        type="button"
                        onClick={() => setTestNameFontWeight('bold')}
                        style={{
                          flex: 1,
                          padding: '4px',
                          fontSize: '10.5px',
                          fontWeight: 800,
                          borderRadius: '4px',
                          border: testNameFontWeight === 'bold' ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: testNameFontWeight === 'bold' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
                          color: testNameFontWeight === 'bold' ? 'var(--accent-cyan)' : 'var(--text-muted)',
                          cursor: 'pointer',
                        }}
                      >
                        عريض (Bold)
                      </button>
                    </div>
                  </div>

                  {/* Result Value Size & Weight */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>قيمة النتيجة (Result Value):</span>
                      <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{resultValueFontSize}px</strong>
                    </div>
                    <input
                      type="range"
                      min={9}
                      max={18}
                      value={resultValueFontSize}
                      onChange={(e) => setResultValueFontSize(Number(e.target.value))}
                      style={{ width: '100%', marginBottom: '6px' }}
                    />
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => setResultValueFontWeight('normal')}
                        style={{
                          flex: 1,
                          padding: '4px',
                          fontSize: '10.5px',
                          borderRadius: '4px',
                          border: resultValueFontWeight === 'normal' ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: resultValueFontWeight === 'normal' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
                          color: resultValueFontWeight === 'normal' ? 'var(--accent-cyan)' : 'var(--text-muted)',
                          cursor: 'pointer',
                        }}
                      >
                        عادي (Regular)
                      </button>
                      <button
                        type="button"
                        onClick={() => setResultValueFontWeight('bold')}
                        style={{
                          flex: 1,
                          padding: '4px',
                          fontSize: '10.5px',
                          fontWeight: 800,
                          borderRadius: '4px',
                          border: resultValueFontWeight === 'bold' ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: resultValueFontWeight === 'bold' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
                          color: resultValueFontWeight === 'bold' ? 'var(--accent-cyan)' : 'var(--text-muted)',
                          cursor: 'pointer',
                        }}
                      >
                        عريض (Bold)
                      </button>
                    </div>
                  </div>

                  {/* Unit Size */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>الوحدة (Unit):</span>
                      <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{unitFontSize}px</strong>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={16}
                      value={unitFontSize}
                      onChange={(e) => setUnitFontSize(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>

                  {/* Reference Range Size */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>المعدل الطبيعي (Ref. Range):</span>
                      <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{refRangeFontSize}px</strong>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={16}
                      value={refRangeFontSize}
                      onChange={(e) => setRefRangeFontSize(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>

                  {/* Specialized Ready-Made Forms Font Size */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>حجم خط الفورمات الجاهزة (إدرار / خروج / منوي / CBC):</span>
                      <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{specialFormFontSize}px</strong>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={18}
                      value={specialFormFontSize}
                      onChange={(e) => setSpecialFormFontSize(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>

                  {/* Patient Name Font Size */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>حجم خط اسم المريض (Patient Name):</span>
                      <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{patientNameFontSize}px</strong>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={22}
                      value={patientNameFontSize}
                      onChange={(e) => setPatientNameFontSize(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>

                  {/* Patient Info Font Size */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>حجم خط بيانات وتفاصيل المريض (Patient Info):</span>
                      <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{patientInfoFontSize}px</strong>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={18}
                      value={patientInfoFontSize}
                      onChange={(e) => setPatientInfoFontSize(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Header Lab Name Typography */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <Sliders size={16} color="var(--accent-cyan)" />
                <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>تنسيق اسم المختبر في الترويسة (Header Lab Name):</strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>حجم خط اسم المختبر:</span>
                    <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{labNameFontSize}px</strong>
                  </div>
                  <input
                    type="range"
                    min={16}
                    max={32}
                    value={labNameFontSize}
                    onChange={(e) => setLabNameFontSize(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>

                <div>
                  <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700, display: 'block', marginBottom: '6px' }}>
                    محاذاة الاسم في الترويسة:
                  </span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    {(['RIGHT', 'CENTER', 'LEFT'] as const).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => setLabNameAlignment(pos)}
                        style={{
                          flex: 1,
                          padding: '6px',
                          borderRadius: '6px',
                          border: labNameAlignment === pos ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: labNameAlignment === pos ? 'rgba(6, 182, 212, 0.15)' : 'var(--bg-input-deep)',
                          color: labNameAlignment === pos ? 'var(--accent-cyan)' : 'var(--text-muted)',
                          cursor: 'pointer',
                          fontSize: '11px',
                          fontWeight: 700,
                        }}
                      >
                        {pos === 'RIGHT' ? 'يمين' : pos === 'CENTER' ? 'وسط' : 'يسار'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700, display: 'block', marginBottom: '6px' }}>
                    نمط وتأطير الاسم:
                  </span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' }}>
                    {[
                      { id: 'DEFAULT', title: 'كلاسيكي' },
                      { id: 'BOLD', title: 'عريض بارز' },
                      { id: 'MODERN_BADGE', title: 'شارة حديثة' },
                      { id: 'ELEGANT_BORDER', title: 'إطار رسمي' },
                    ].map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setLabNameStyle(st.id as any);
                          if (!showLabName) setShowLabName(true);
                          if (headerMode === 'PREPRINTED') setHeaderMode('DIGITAL');
                          if (letterheadMode === 'PREPRINTED') setLetterheadMode('DIGITAL_BACKGROUND');
                          toast.success(`تم تطبيق نمط وتأطير الاسم: ${st.title}`, 'تحديث اسم المختبر');
                        }}
                        style={{
                          padding: '5px',
                          borderRadius: '6px',
                          border: labNameStyle === st.id ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: labNameStyle === st.id ? 'rgba(6, 182, 212, 0.15)' : 'var(--bg-input-deep)',
                          color: labNameStyle === st.id ? 'var(--accent-cyan)' : 'var(--text-main)',
                          cursor: 'pointer',
                          fontSize: '10.5px',
                          fontWeight: 700,
                        }}
                      >
                        {st.title}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* -------------------------------------------------------------
            TAB 2: RESULTS & COLUMNS LAYOUT (تنسيق كتابة النتائج والأعمدة)
            ------------------------------------------------------------- */}
        {designerTab === 'RESULTS_COLUMNS' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Strict Positive Guarantee Banner */}
            <div style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.35)', borderRadius: '10px', padding: '12px 14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
              <ShieldCheck size={22} color="#10b981" />
              <div>
                <strong style={{ fontSize: '12.5px', color: '#10b981', display: 'block' }}>
                  معيار سريري معتمد: نتائج صافية 100% دون أي مؤشرات أو وسوم تقييم
                </strong>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  تبقى خانة النتيجة صافية وخالية تماماً من أي أسهم أو علامات High/Low أو ألوان تحذيرية لحفظ دقة وموثوقية التقرير السريري.
                </span>
              </div>
            </div>

            {/* Table Columns Management */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sliders size={16} color="var(--accent-cyan)" />
                  <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>أعمدة جدول الفحوصات والترتيب والمحاذاة:</strong>
                </div>
                <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>استخدم الأسهم لتغيير الترتيب</span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {tableColumns.map((col, idx) => (
                  <div
                    key={col.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: col.visible ? 'var(--bg-input-deep)' : 'rgba(0,0,0,0.15)',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: `1px solid ${col.visible ? 'var(--border-color)' : 'rgba(255,255,255,0.05)'}`,
                      opacity: col.visible ? 1 : 0.6,
                      gap: '10px',
                      flexWrap: 'wrap',
                    }}
                  >
                    {/* Reorder Buttons & Checkbox */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <button
                          type="button"
                          onClick={() => moveColumn(idx, 'UP')}
                          disabled={idx === 0}
                          style={{ background: 'none', border: 'none', color: idx === 0 ? 'var(--text-dim)' : 'var(--accent-cyan)', cursor: idx === 0 ? 'default' : 'pointer', padding: 0 }}
                          title="تحريك لأعلى"
                        >
                          <MoveUp size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveColumn(idx, 'DOWN')}
                          disabled={idx === tableColumns.length - 1}
                          style={{ background: 'none', border: 'none', color: idx === tableColumns.length - 1 ? 'var(--text-dim)' : 'var(--accent-cyan)', cursor: idx === tableColumns.length - 1 ? 'default' : 'pointer', padding: 0 }}
                          title="تحريك لأسفل"
                        >
                          <MoveDown size={13} />
                        </button>
                      </div>

                      <input
                        type="checkbox"
                        checked={col.visible}
                        onChange={() => toggleColumnVisibility(idx)}
                        style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                        id={`col-vis-${col.id}`}
                      />
                      <label htmlFor={`col-vis-${col.id}`} style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)', cursor: 'pointer' }}>
                        {col.id === 'testName' && '📌 اسم الفحص'}
                        {col.id === 'result' && '🎯 النتيجة'}
                        {col.id === 'unit' && '📐 الوحدة'}
                        {col.id === 'refRange' && '📊 المعدل الطبيعي'}
                        {col.id === 'notes' && '📝 الملاحظات'}
                      </label>
                    </div>

                    {/* Column Label Input */}
                    <div style={{ flex: 1, minWidth: '150px' }}>
                      <input
                        type="text"
                        value={col.label}
                        onChange={(e) => updateColumnLabel(idx, e.target.value)}
                        className="input-control"
                        style={{ height: '30px', fontSize: '11px', padding: '0 8px' }}
                        placeholder="تسمية العمود بالتقرير"
                      />
                    </div>

                    {/* Alignment Buttons */}
                    <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                      <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>المحاذاة:</span>
                      {(['right', 'center', 'left'] as const).map((al) => (
                        <button
                          key={al}
                          type="button"
                          onClick={() => updateColumnAlign(idx, al)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: '4px',
                            border: col.align === al ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                            background: col.align === al ? 'rgba(6, 182, 212, 0.2)' : 'transparent',
                            color: col.align === al ? 'var(--accent-cyan)' : 'var(--text-muted)',
                            cursor: 'pointer',
                            fontSize: '10px',
                            fontWeight: 700,
                          }}
                        >
                          {al === 'right' ? 'يمين' : al === 'center' ? 'وسط' : 'يسار'}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Category Grouping & Table Display Options */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <Layers size={16} color="var(--accent-teal)" />
                <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>طريقة عرض الفئات وتنسيق الجدول (Table Display Options):</strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', marginBottom: '14px' }}>
                {/* Group By Category */}
                <label style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', background: 'var(--bg-input-deep)', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={groupByCategory}
                    onChange={(e) => setGroupByCategory(e.target.checked)}
                    style={{ width: '16px', height: '16px' }}
                  />
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-main)' }}>تجميع الفحوصات حسب الفئة (Grouping by Category)</div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>فصل الفحوصات بترويسة أنيقة لكل قسم مخبري</div>
                  </div>
                </label>

                {/* Table Row Borders */}
                <label style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', background: 'var(--bg-input-deep)', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={tableRowBorders}
                    onChange={(e) => setTableRowBorders(e.target.checked)}
                    style={{ width: '16px', height: '16px' }}
                  />
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-main)' }}>خطوط الفواصل بين الصفوف (Row Borders)</div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>إظهار خط فاصل أنيق أسفل كل فحص</div>
                  </div>
                </label>

                {/* Zebra Striping */}
                <label style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', background: 'var(--bg-input-deep)', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={tableZebraStriping || tableStyle === 'zebra'}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setTableZebraStriping(checked);
                      if (checked && tableStyle === 'clean_lines') {
                        setTableStyle('zebra');
                      } else if (!checked && tableStyle === 'zebra') {
                        setTableStyle('clean_lines');
                      }
                    }}
                    style={{ width: '16px', height: '16px' }}
                  />
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-main)' }}>تظليل الصفوف المتناوبة (Zebra Striping)</div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>تظليل خفيف للصفوف لسهولة تتبع الأرقام بالعين</div>
                  </div>
                </label>
              </div>

              {/* Sub-option: Grouping Style when groupByCategory is checked */}
              {groupByCategory && (
                <div style={{ marginBottom: '14px', padding: '12px 14px', background: 'var(--bg-input-deep)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Layers size={14} color="var(--accent-cyan)" />
                    <span>نمط التجميع المعتمد في التقارير وشاشات العمل (Grouping Style):</span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', borderRadius: '6px', border: `1.5px solid ${groupingStyle === 'category' ? 'var(--accent-teal)' : 'var(--border-color)'}`, background: groupingStyle === 'category' ? 'rgba(20, 184, 166, 0.1)' : 'var(--bg-card)', cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name="groupingStyle"
                        value="category"
                        checked={groupingStyle === 'category'}
                        onChange={() => setGroupingStyle('category')}
                        style={{ marginTop: '2px' }}
                      />
                      <div>
                        <div style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-main)' }}>حسب التصنيف المخبري التقليدي (Category)</div>
                        <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>التجميع الافتراضي الحالي حسب الأقسام المخبرية القياسية</div>
                      </div>
                    </label>

                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', borderRadius: '6px', border: `1.5px solid ${groupingStyle === 'specialty' ? 'var(--accent-cyan)' : 'var(--border-color)'}`, background: groupingStyle === 'specialty' ? 'rgba(6, 182, 212, 0.1)' : 'var(--bg-card)', cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name="groupingStyle"
                        value="specialty"
                        checked={groupingStyle === 'specialty'}
                        onChange={() => setGroupingStyle('specialty')}
                        style={{ marginTop: '2px' }}
                      />
                      <div>
                        <div style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--accent-cyan)' }}>هرمي حسب الاختصاص والمجموعات (Specialty)</div>
                        <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>تجميع سريري احترافي (الاختصاص ➔ المجموعة ➔ الفحوصات)</div>
                      </div>
                    </label>
                  </div>
                </div>
              )}

              {/* Row Spacing Density */}
              <div>
                <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
                  كثافة وارتفاع الصفوف وتباعد الأسطر (Row Spacing / Density):
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                  {[
                    { id: 'COMPACT', title: 'مضغوط (Compact)', desc: 'تباعد ضيق لاستيعاب أكبر عدد من الفحوصات' },
                    { id: 'COMFORTABLE', title: 'مريح متوازن (Comfortable)', desc: 'القياس المعياري الموصى به طبياً' },
                    { id: 'RELAXED', title: 'واسع ومريح (Relaxed)', desc: 'تباعد أسطر رحب للقراءة السهلة والواضحة' },
                  ].map((sp) => (
                    <div
                      key={sp.id}
                      onClick={() => setTableRowSpacing(sp.id as any)}
                      style={{
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: tableRowSpacing === sp.id ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: tableRowSpacing === sp.id ? 'rgba(6, 182, 212, 0.12)' : 'var(--bg-input-deep)',
                        cursor: 'pointer',
                        textAlign: 'center',
                      }}
                    >
                      <strong style={{ fontSize: '11.5px', color: tableRowSpacing === sp.id ? 'var(--accent-cyan)' : 'var(--text-main)', display: 'block', marginBottom: '2px' }}>
                        {sp.title}
                      </strong>
                      <span style={{ fontSize: '9.5px', color: 'var(--text-muted)' }}>{sp.desc}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Reference Range Scope Selection (Item 5) */}
              <div style={{ marginTop: '16px', background: 'var(--bg-input-deep)', padding: '12px 14px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
                  نطاق طباعة المديات المرجعية في التقرير الطبي (Reference Range Scope):
                </span>
                <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', display: 'block', marginBottom: '10px' }}>
                  تحديد ما إذا كان التقرير المطبوع يعرض جميع المديات للفحص أو المدى المطابق للمريض فقط
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                  {[
                    { id: 'ALL', title: 'كافة المديات المرجعية (All Ranges)', desc: 'عرض جميع المديات المسجلة (الوضع الافتراضي)' },
                    { id: 'APPLICABLE_ONLY', title: 'المدى المطابق للمريض فقط (Applicable Range Only)', desc: 'عرض المدى المطابق لجنس وعمر المريض وقت الفحص' },
                  ].map((sc) => (
                    <div
                      key={sc.id}
                      onClick={() => setPrintRangeScope(sc.id as any)}
                      style={{
                        padding: '10px 14px',
                        borderRadius: '8px',
                        border: printRangeScope === sc.id ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: printRangeScope === sc.id ? 'rgba(6, 182, 212, 0.12)' : 'var(--bg-card)',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <strong style={{ fontSize: '12px', color: printRangeScope === sc.id ? 'var(--accent-cyan)' : 'var(--text-main)', display: 'block', marginBottom: '3px' }}>
                        {sc.title}
                      </strong>
                      <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{sc.desc}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* CBC Layout Template Selection (10 Templates) */}
            <div style={{ background: 'var(--bg-card)', border: '1.5px solid var(--border-color)', borderRadius: '14px', padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'rgba(225, 29, 72, 0.14)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#e11d48' }}>
                    <Microscope size={18} />
                  </div>
                  <div>
                    <strong style={{ fontSize: '13.5px', color: 'var(--text-main)', display: 'block' }}>
                      🩸 فورمات أجهزة صورة الدم الشامل (CBC Analyzer Formats — 5 أجهزة معتمدة)
                    </strong>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      اختر الفورمة الخاصة بجهاز فحص الدم المعتمد في مختبرك (تُطبع في صفحة A4 واحدة)
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    void openSampleTestPrint(`&section=cbc&cbcLayout=${encodeURIComponent(cbcLayoutTemplate)}`)
                  }
                  className="btn-cyan-primary"
                  style={{
                    padding: '6px 14px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    borderRadius: '8px',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <Printer size={14} />
                  <span>طباعة تجريبية لتصميم CBC المختار</span>
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
                {CBC_LAYOUT_TEMPLATES_LIST.map((tpl) => {
                  const isSelected = cbcLayoutTemplate === tpl.id;
                  return (
                    <div
                      key={tpl.id}
                      onClick={() => {
                        setCbcLayoutTemplate(tpl.id);
                        toast.success(`تم اختيار تصميم CBC: ${tpl.nameAr}`, 'قالب فحص الدم');
                      }}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '10px',
                        border: isSelected ? `2px solid ${tpl.accentColor}` : '1px solid var(--border-color)',
                        background: isSelected ? 'rgba(6, 182, 212, 0.1)' : 'var(--bg-input-deep)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                        <span
                          style={{
                            fontSize: '9.5px',
                            fontWeight: 800,
                            padding: '2px 7px',
                            borderRadius: '999px',
                            background: tpl.accentColor,
                            color: '#ffffff',
                          }}
                        >
                          {tpl.badge}
                        </span>
                        {isSelected && <CheckCircle2 size={15} color="var(--accent-cyan)" />}
                      </div>
                      <strong style={{ fontSize: '11.5px', color: isSelected ? 'var(--accent-cyan)' : 'var(--text-main)' }}>
                        {tpl.nameAr}
                      </strong>
                      <span style={{ fontSize: '10px', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                        {tpl.descriptionAr}
                      </span>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: '4px', borderTop: '1px dashed var(--border-color)' }}>
                        <span style={{ fontSize: '9.5px', fontFamily: 'monospace', color: 'var(--text-muted)' }} dir="ltr">
                          {tpl.id}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void openSampleTestPrint(`&section=cbc&cbcLayout=${encodeURIComponent(tpl.id)}`);
                          }}
                          style={{ fontSize: '10px', fontWeight: 800, color: 'var(--accent-cyan)', background: 'transparent', border: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', padding: 0 }}
                        >
                          <Printer size={12} />
                          <span>طباعة تجريبية</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* -------------------------------------------------------------
            TAB 3: IDENTITY & MARGINS (الإعدادات المسترجعة وهوامش الورقة)
            ------------------------------------------------------------- */}
        {designerTab === 'IDENTITY_MARGINS' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Quick Presets Bar */}
            <div style={{ background: 'rgba(6, 182, 212, 0.08)', border: '1px solid rgba(6, 182, 212, 0.25)', borderRadius: '12px', padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--accent-cyan)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Zap size={16} />
                  <span>أوضاع الطباعة السريعة المسبقة (Quick Presets):</span>
                </span>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  ضبط فوري لكافة الهوامش والعناصر بنقرة واحدة
                </span>
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => {
                    setHeaderMode('PREPRINTED');
                    setLetterheadMode('PREPRINTED');
                    setTopMarginMm(35);
                    setBottomMarginMm(25);
                    setShowLabName(false);
                    setShowLabSubtitle(false);
                    setShowContactInfo(false);
                    setShowDoctorInfo(false);
                    setShowPatientBox(false);
                    setShowReportBorder(false);
                    setShowFooter(false);
                    setShowFooterSignature(false);
                    setEnableQrCode(false);
                    toast.success('تم تفعيل وضع النتائج فقط للورق المروّس بالمطبعة!', 'النتائج فقط');
                  }}
                  className="btn-secondary"
                  style={{ padding: '6px 10px', fontSize: '11px', color: '#f59e0b', borderColor: '#f59e0b', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  <Square size={13} />
                  <span>📄 تفريغ للنتائج فقط (Results Only)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setHeaderMode('DIGITAL');
                    setLetterheadMode('DIGITAL_BACKGROUND');
                    setTopMarginMm(15);
                    setBottomMarginMm(15);
                    setShowLabName(true);
                    setShowLabSubtitle(true);
                    setShowContactInfo(true);
                    setShowDoctorInfo(true);
                    setShowPatientBox(true);
                    setShowReportBorder(true);
                    setShowFooter(true);
                    setShowFooterSignature(true);
                    setEnableQrCode(true);
                    setReportTemplate('CLASSIC');
                    setHeaderStyle('default');
                    setPrimaryColor('#0284c7');
                    toast.success('تم استعادة التصميم الكامل والافتراضي لورقة التقرير!', 'التصميم الكامل');
                  }}
                  className="btn-secondary"
                  style={{ padding: '6px 10px', fontSize: '11px', color: 'var(--accent-cyan)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  <CheckSquare size={13} />
                  <span>🖥️ التصميم الكامل الملون (Full Digital)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setReportTemplate('BLACK_WHITE');
                    setHeaderStyle('minimal_pure');
                    setPrimaryColor('#000000');
                    setHeaderBgColor('#000000');
                    setShowReportBorder(true);
                    toast.success('تم تفعيل نمط أبيض وأسود ليزري!', 'أبيض وأسود');
                  }}
                  className="btn-secondary"
                  style={{ padding: '6px 10px', fontSize: '11px', color: '#94a3b8', borderColor: '#64748b', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  <span>🖨️ نمط أبيض وأسود ليزري</span>
                </button>
              </div>
            </div>

            {/* Paper Size Selector (A4 / A5) */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FileText size={16} color="var(--accent-cyan)" />
                  <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>حجم ورق الطباعة المعتمد (Paper Size - A4 / A5):</strong>
                </div>
                <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-cyan)', background: 'rgba(6, 182, 212, 0.12)', padding: '2px 8px', borderRadius: '6px' }}>
                  الحجم الحالي: {paperSize === 'A5' ? 'ورق A5 نصفي (148×210 mm)' : 'ورق A4 قياسي (210×297 mm)'}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                {[
                  {
                    id: 'A4' as const,
                    title: '📄 ورق A4 قياسي كامل (210 × 297 ملم)',
                    desc: 'الحجم الرسمي القياسي للتقارير الشاملة وباقات الفحوصات وصور الدم (CBC)',
                  },
                  {
                    id: 'A5' as const,
                    title: '📃 ورق A5 نصفي مدمج (148 × 210 ملم)',
                    desc: 'مناسب للفحوصات المنفردة والقصيرة وتوفير الورق والوصولات مع تقسيم صفحات تلقائي',
                  },
                ].map((opt) => {
                  const isSelected = paperSize === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setPaperSize(opt.id);
                        updateLabProfile({ paperSize: opt.id }, true);
                        toast.success(`تم اعتماد حجم الورق الافتراضي: ${opt.id}`, 'حجم الورق');
                      }}
                      style={{
                        textAlign: 'right',
                        padding: '12px 14px',
                        borderRadius: '10px',
                        border: isSelected ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: isSelected ? 'rgba(6, 182, 212, 0.12)' : 'var(--bg-input-deep)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: '12.5px', color: isSelected ? 'var(--accent-cyan)' : 'var(--text-main)' }}>
                          {opt.title}
                        </strong>
                        {isSelected && <CheckCircle2 size={16} color="var(--accent-cyan)" />}
                      </div>
                      <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                        {opt.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Millimeter Margins Calibration */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <Sliders size={16} color="var(--accent-emerald)" />
                <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>معايرة هوامش الصفحة بدقة المليمتر (Millimeter Margins Calibration):</strong>
              </div>

              {/* Preset buttons */}
              <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => {
                    setTopMarginMm(35);
                    setBottomMarginMm(25);
                    setLeftMarginMm(12);
                    setRightMarginMm(12);
                    toast.info('تم تطبيق هوامش الورق المروّس (35/25 mm)');
                  }}
                  className="btn-secondary"
                  style={{ fontSize: '10.5px', padding: '4px 8px' }}
                >
                  📄 ورق مروّس قياسي (35/25 mm)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTopMarginMm(15);
                    setBottomMarginMm(15);
                    setLeftMarginMm(12);
                    setRightMarginMm(12);
                    toast.info('تم تطبيق هوامش الورق العادي (15/15 mm)');
                  }}
                  className="btn-secondary"
                  style={{ fontSize: '10.5px', padding: '4px 8px' }}
                >
                  🖥️ ورق عادي متوازن (15/15 mm)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTopMarginMm(8);
                    setBottomMarginMm(8);
                    setLeftMarginMm(8);
                    setRightMarginMm(8);
                    toast.info('تم تطبيق هوامش ضيقة (8/8 mm)');
                  }}
                  className="btn-secondary"
                  style={{ fontSize: '10.5px', padding: '4px 8px' }}
                >
                  📐 هوامش ضيقة جداً (8/8 mm)
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
                <div style={{ background: 'var(--bg-input-deep)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>الهامش العلوي (Top Margin):</span>
                    <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{topMarginMm} mm</strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={topMarginMm}
                    onChange={(e) => setTopMarginMm(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>

                <div style={{ background: 'var(--bg-input-deep)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>الهامش السفلي (Bottom Margin):</span>
                    <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{bottomMarginMm} mm</strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={bottomMarginMm}
                    onChange={(e) => setBottomMarginMm(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>

                <div style={{ background: 'var(--bg-input-deep)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>الهامش الأيمن (Right Margin):</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !linkSideMargins;
                          setLinkSideMargins(next);
                          if (next) setLeftMarginMm(rightMarginMm);
                        }}
                        style={{
                          padding: '1.5px 6px',
                          borderRadius: '5px',
                          border: linkSideMargins ? '1px solid #10b981' : '1px solid var(--border-color)',
                          background: linkSideMargins ? 'rgba(16,185,129,0.16)' : 'var(--bg-card)',
                          color: linkSideMargins ? '#10b981' : 'var(--text-muted)',
                          fontSize: '9.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {linkSideMargins ? '🔗 مربوطان' : '🔓 منفصلان'}
                      </button>
                      <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{rightMarginMm} mm</strong>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={50}
                    value={rightMarginMm}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setRightMarginMm(v);
                      if (linkSideMargins) setLeftMarginMm(v);
                    }}
                    style={{ width: '100%' }}
                  />
                </div>

                <div style={{ background: 'var(--bg-input-deep)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>الهامش الأيسر (Left Margin):</span>
                    <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{leftMarginMm} mm</strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={50}
                    value={leftMarginMm}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setLeftMarginMm(v);
                      if (linkSideMargins) setRightMarginMm(v);
                    }}
                    style={{ width: '100%' }}
                  />
                </div>

                <div style={{ gridColumn: '1 / -1', background: 'var(--bg-input-deep)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>حشوة الترويسة العمودية (Header Padding Y):</span>
                    <strong style={{ fontSize: '11.5px', color: 'var(--accent-cyan)' }}>{headerPaddingY} px</strong>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={36}
                    value={headerPaddingY}
                    onChange={(e) => setHeaderPaddingY(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>
              </div>

              {/* Letterhead Background Upload & Preprinted Mode Control */}
              <div style={{ marginTop: '12px', padding: '12px', background: 'var(--bg-input-deep)', borderRadius: '10px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <div>
                    <strong style={{ fontSize: '12px', color: 'var(--text-main)', display: 'block' }}>
                      ورقة المختبر المروّسة (Letterhead / Pre-printed Paper):
                    </strong>
                    <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                      اختر الطباعة الرقمية، الورق المروّس الجاهز بالمطبعة، أو ارفع صورة فورمة المختبر كخلفية
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMode('DIGITAL');
                        setUseLetterheadBackground(false);
                        setLetterheadMode('DIGITAL_BACKGROUND');
                      }}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: headerMode === 'DIGITAL' && !useLetterheadBackground ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: headerMode === 'DIGITAL' && !useLetterheadBackground ? 'rgba(6, 182, 212, 0.14)' : 'transparent',
                        color: headerMode === 'DIGITAL' && !useLetterheadBackground ? 'var(--accent-cyan)' : 'var(--text-muted)',
                      }}
                    >
                      ترويسة رقمية
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMode('PREPRINTED');
                        setUseLetterheadBackground(false);
                        setLetterheadMode('PREPRINTED');
                      }}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: headerMode === 'PREPRINTED' && !useLetterheadBackground ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: headerMode === 'PREPRINTED' && !useLetterheadBackground ? 'rgba(6, 182, 212, 0.14)' : 'transparent',
                        color: headerMode === 'PREPRINTED' && !useLetterheadBackground ? 'var(--accent-cyan)' : 'var(--text-muted)',
                      }}
                    >
                      ورق مروّس جاهز (فراغ علوي)
                    </button>
                    <button
                      type="button"
                      onClick={() => letterheadFileInputRef.current?.click()}
                      className="btn-secondary"
                      style={{ padding: '4px 10px', fontSize: '10.5px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                    >
                      <Upload size={12} />
                      <span>{customLetterheadUrl ? 'تغيير صورة الفورمة' : 'رفع صورة فورمة كاملة'}</span>
                    </button>
                    <input
                      ref={letterheadFileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleLetterheadUpload}
                      style={{ display: 'none' }}
                    />
                  </div>
                </div>

                {customLetterheadUrl && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '8px', background: 'var(--bg-card)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <img src={customLetterheadUrl} alt="Letterhead Preview" style={{ width: '44px', height: '58px', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-color)' }} />
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '11px', fontWeight: 700, color: 'var(--text-main)' }}>
                        <input
                          type="checkbox"
                          checked={useLetterheadBackground}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setUseLetterheadBackground(checked);
                            setLetterheadMode(checked ? 'DIGITAL_BACKGROUND' : 'PREPRINTED');
                            if (checked) setHeaderMode('DIGITAL');
                          }}
                          style={{ width: '15px', height: '15px' }}
                        />
                        <span>استخدام صورة الفورمة كخلفية عند الطباعة</span>
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomLetterheadUrl('');
                        setUseLetterheadBackground(false);
                        setLetterheadMode(headerMode === 'PREPRINTED' ? 'PREPRINTED' : 'DIGITAL_BACKGROUND');
                        toast.info('تم إزالة خلفية الفورمة المخصصة');
                      }}
                      style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid rgba(239,68,68,0.35)', background: 'rgba(239,68,68,0.1)', color: '#ef4444', fontSize: '10.5px', fontWeight: 700, cursor: 'pointer' }}
                    >
                      حذف الصورة
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* 8 Elements Visibility Switches */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <Layers size={16} color="var(--accent-cyan)" />
                <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>مفاتيح إظهار وإخفاء عناصر التقرير (8 Switches):</strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' }}>
                {[
                  { id: 'showLabName', label: 'اسم المختبر الرسمي', checked: showLabName, set: setShowLabName, desc: 'الاسم الرئيسي في الترويسة' },
                  { id: 'showLabSubtitle', label: 'الوصف الفرعي للمختبر', checked: showLabSubtitle, set: setShowLabSubtitle, desc: 'العبارة التعريفية أسفل الاسم' },
                  { id: 'showContactInfo', label: 'بيانات التواصل والعنوان', checked: showContactInfo, set: setShowContactInfo, desc: 'العنوان الجغرافي والهاتف' },
                  { id: 'showDoctorInfo', label: 'بيانات الطبيب / المشرف', checked: showDoctorInfo, set: setShowDoctorInfo, desc: 'اسم الطبيب واختصاصه وترخيصه' },
                  { id: 'showPatientBox', label: 'صندوق معلومات المريض', checked: showPatientBox, set: setShowPatientBox, desc: 'الاسم، العمر، الجنس، رقم العينة' },
                  { id: 'showReportBorder', label: 'إطار ورقة التقرير الخارجية', checked: showReportBorder, set: setShowReportBorder, desc: 'برواز أنيق يحيط بالورقة' },
                  { id: 'showFooter', label: 'تذييل التقرير الرسمي (Footer)', checked: showFooter, set: setShowFooter, desc: 'عبارة الاعتماد القانوني' },
                  { id: 'showFooterSignature', label: 'توقيع وتفويض المختبر بالفوتر', checked: showFooterSignature, set: setShowFooterSignature, desc: 'ختم وتفويض الطبيب السريري' },
                ].map((item) => (
                  <label
                    key={item.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '8px 10px',
                      background: 'var(--bg-input-deep)',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={item.checked}
                      onChange={(e) => item.set(e.target.checked)}
                      style={{ width: '15px', height: '15px' }}
                    />
                    <div>
                      <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)' }}>{item.label}</div>
                      <div style={{ fontSize: '9.5px', color: 'var(--text-muted)' }}>{item.desc}</div>
                    </div>
                  </label>
                ))}
              </div>

              {/* QR Code */}
              <div style={{ marginTop: '12px', padding: '10px', background: 'var(--bg-input-deep)', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={enableQrCode}
                    onChange={(e) => setEnableQrCode(e.target.checked)}
                    style={{ width: '15px', height: '15px' }}
                  />
                  <div>
                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <QrCode size={13} color="var(--accent-cyan)" />
                      <span>باركود التحقق الإلكتروني (QR Code)</span>
                    </span>
                    <span style={{ fontSize: '9.5px', color: 'var(--text-muted)' }}>يتيح للمريض مسح الكود لعرض التقرير PDF</span>
                  </div>
                </label>

                {enableQrCode && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                      {(['HEADER', 'FOOTER'] as const).map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          onClick={() => setQrCodePosition(pos)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: '4px',
                            fontSize: '10.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: qrCodePosition === pos ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                            background: qrCodePosition === pos ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
                            color: qrCodePosition === pos ? 'var(--accent-cyan)' : 'var(--text-muted)',
                          }}
                        >
                          {pos === 'HEADER' ? 'في الترويسة' : 'في التذييل'}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', marginLeft: '4px' }}>محتوى الكود عند المسح:</span>
                      {[
                        { id: 'OFFLINE_CARD', label: 'بطاقة النتائج أوفلاين (يعمل خارج الشبكة)' },
                        { id: 'WHATSAPP_LINK', label: 'رسالة تحقق واتساب المختبر' },
                        { id: 'VERIFY_URL', label: 'رابط الشبكة المحلي (URL)' },
                      ].map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setQrCodeMode(m.id as any)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: '4px',
                            fontSize: '10px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: qrCodeMode === m.id ? '1.5px solid #0d9488' : '1px solid var(--border-color)',
                            background: qrCodeMode === m.id ? 'rgba(13, 148, 136, 0.14)' : 'transparent',
                            color: qrCodeMode === m.id ? '#0d9488' : 'var(--text-muted)',
                          }}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Linear Sample Barcode (Code-128) Settings */}
            <div style={{ marginTop: '14px', padding: '14px', borderRadius: '10px', background: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: showBarcode ? '10px' : 0 }}>
                <label style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span>باركود رقم العينة الخطي (Code-128)</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 700, cursor: 'pointer', color: showBarcode ? '#0284c7' : 'var(--text-muted)' }}>
                  <input
                    type="checkbox"
                    checked={showBarcode}
                    onChange={(e) => setShowBarcode(e.target.checked)}
                    style={{ width: '15px', height: '15px', accentColor: '#0284c7' }}
                  />
                  <span>{showBarcode ? 'مفعّل' : 'مخفي'}</span>
                </label>
              </div>
              {showBarcode && (
                <div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '6px', fontWeight: 700 }}>
                    موضع الباركود في التقرير المطبوع والمعاينة:
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                    {([
                      { id: 'HEADER', label: 'في الهيدر العلوي' },
                      { id: 'PATIENT_BOX', label: 'مع بيانات المريض' },
                      { id: 'FOOTER', label: 'في التذييل السفلي' },
                    ] as const).map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => setBarcodePosition(pos.id)}
                        style={{
                          padding: '7px 6px',
                          borderRadius: '7px',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: barcodePosition === pos.id ? '1.5px solid #0284c7' : '1px solid var(--border-color)',
                          background: barcodePosition === pos.id ? 'rgba(2,132,199,0.12)' : 'var(--bg-input)',
                          color: barcodePosition === pos.id ? '#0284c7' : 'var(--text-primary)',
                        }}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Security Watermark */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ShieldCheck size={16} color="var(--accent-cyan)" />
                  <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>العلامة المائية للأمان والتوثيق (Security Watermark):</strong>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{ display: 'flex', gap: '4px', background: 'var(--bg-input-deep)', padding: '2px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setWatermarkType('EMBLEM');
                        setEnableWatermark(true);
                        if (watermarkOpacity <= 0.05) setWatermarkOpacity(0.1);
                      }}
                      style={{
                        padding: '3px 8px',
                        fontSize: '10.5px',
                        fontWeight: 800,
                        borderRadius: '4px',
                        border: 'none',
                        cursor: 'pointer',
                        background: watermarkType === 'EMBLEM' ? 'var(--accent-cyan)' : 'transparent',
                        color: watermarkType === 'EMBLEM' ? '#000' : 'var(--text-muted)',
                      }}
                    >
                      شعار متجهي
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWatermarkType('IMAGE');
                        setEnableWatermark(true);
                        if (!watermarkImage && logoUrl) {
                          setWatermarkImage(logoUrl);
                          if (watermarkAngle === -30) setWatermarkAngle(0);
                        }
                        if (watermarkOpacity <= 0.08) setWatermarkOpacity(0.14);
                      }}
                      style={{
                        padding: '3px 8px',
                        fontSize: '10.5px',
                        fontWeight: 800,
                        borderRadius: '4px',
                        border: 'none',
                        cursor: 'pointer',
                        background: watermarkType === 'IMAGE' ? 'var(--accent-cyan)' : 'transparent',
                        color: watermarkType === 'IMAGE' ? '#000' : 'var(--text-muted)',
                      }}
                    >
                      شعار (صورة)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWatermarkType('TEXT');
                        setEnableWatermark(true);
                      }}
                      style={{
                        padding: '3px 8px',
                        fontSize: '10.5px',
                        fontWeight: 800,
                        borderRadius: '4px',
                        border: 'none',
                        cursor: 'pointer',
                        background: watermarkType === 'TEXT' ? 'var(--accent-cyan)' : 'transparent',
                        color: watermarkType === 'TEXT' ? '#000' : 'var(--text-muted)',
                      }}
                    >
                      نص (كلام)
                    </button>
                  </div>

                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={enableWatermark}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setEnableWatermark(checked);
                        if (checked && watermarkType === 'IMAGE') {
                          if (!watermarkImage && logoUrl) {
                            setWatermarkImage(logoUrl);
                            if (watermarkAngle === -30) setWatermarkAngle(0);
                          }
                          if (watermarkOpacity <= 0.08) setWatermarkOpacity(0.14);
                        }
                      }}
                      style={{ width: '15px', height: '15px' }}
                    />
                    <span style={{ fontSize: '11px', fontWeight: 800, color: enableWatermark ? '#10b981' : '#ef4444' }}>
                      {enableWatermark ? 'مفعلة' : 'معطلة'}
                    </span>
                  </label>
                </div>
              </div>

              {enableWatermark && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                  {watermarkType === 'TEXT' ? (
                    <div>
                      <label className="input-label" style={{ fontSize: '11px' }}>نص العلامة المائية:</label>
                      <input
                        type="text"
                        className="input-control"
                        value={watermarkText}
                        onChange={(e) => setWatermarkText(e.target.value)}
                        placeholder={labName || 'ORIGINAL REPORT'}
                        style={{ height: '30px', fontSize: '11px' }}
                      />
                    </div>
                  ) : (
                    <div style={{ gridColumn: '1 / -1', background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                      {(watermarkImage || logoUrl) ? (
                        <div style={{ position: 'relative', width: '58px', height: '58px', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '4px', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <img
                            src={watermarkImage || logoUrl}
                            alt="صورة العلامة المائية"
                            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', opacity: Math.min(1, Math.max(0.35, watermarkOpacity * 2.5)) }}
                          />
                          {watermarkImage && (
                            <button
                              type="button"
                              onClick={() => {
                                setWatermarkImage('');
                                toast.info('تم حذف صورة العلامة المائية');
                              }}
                              style={{ position: 'absolute', top: '-6px', right: '-6px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: '50%', width: '18px', height: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                              title="حذف صورة العلامة المائية"
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>
                      ) : (
                        <div style={{ width: '58px', height: '58px', border: '1px dashed #f59e0b', borderRadius: '8px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#f59e0b', gap: '2px', flexShrink: 0 }}>
                          <ImageIcon size={20} />
                          <span style={{ fontSize: '8.5px', fontWeight: 800 }}>بلا صورة</span>
                        </div>
                      )}

                      <div style={{ flex: 1, minWidth: '180px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <label className="btn-cyan-primary" style={{ padding: '5px 12px', fontSize: '11px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 800 }}>
                            <Upload size={13} />
                            <span>{watermarkImage ? 'تغيير صورة العلامة المائية' : 'رفع صورة العلامة المائية'}</span>
                            <input type="file" accept="image/*" onChange={handleWatermarkLogoUpload} style={{ display: 'none' }} />
                          </label>
                          {logoUrl && watermarkImage !== logoUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                setWatermarkImage(logoUrl);
                                setWatermarkType('IMAGE');
                                setEnableWatermark(true);
                                if (watermarkAngle === -30) setWatermarkAngle(0);
                                if (watermarkOpacity <= 0.08) setWatermarkOpacity(0.14);
                                toast.success('تم استخدام شعار الترويسة كعلامة مائية في وسط الورقة!', 'تم التطبيق');
                              }}
                              className="btn-secondary"
                              style={{ padding: '5px 10px', fontSize: '10.5px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                            >
                              <Sparkles size={12} />
                              <span>استخدام شعار الترويسة</span>
                            </button>
                          )}
                        </div>
                        {!(watermarkImage || logoUrl) ? (
                          <div style={{ fontSize: '10.5px', color: '#f59e0b', fontWeight: 700 }}>
                            لم يتم اختيار صورة بعد — اضغط «رفع صورة العلامة المائية» لتظهر وسط الورقة عند المعاينة والطباعة.
                          </div>
                        ) : (
                          <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                            {watermarkImage ? 'يتم عرض الصورة المختارة كعلامة مائية وسط التقرير.' : 'سيتم استخدام شعار الترويسة تلقائياً كعلامة مائية وسط التقرير.'}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>درجة الشفافية:</span>
                      <strong style={{ fontSize: '11px', color: 'var(--accent-cyan)' }}>{Math.round(watermarkOpacity * 100)}%</strong>
                    </div>
                    <input
                      type="range"
                      min={0.03}
                      max={0.45}
                      step={0.01}
                      value={watermarkOpacity}
                      onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>زاوية الميلان:</span>
                      <strong style={{ fontSize: '11px', color: 'var(--accent-cyan)' }}>{watermarkAngle}°</strong>
                    </div>
                    <input
                      type="range"
                      min={-90}
                      max={90}
                      step={5}
                      value={watermarkAngle}
                      onChange={(e) => setWatermarkAngle(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-main)', fontWeight: 700 }}>{watermarkType === 'IMAGE' ? 'حجم الشعار:' : 'حجم الخط:'}</span>
                      <strong style={{ fontSize: '11px', color: 'var(--accent-cyan)' }}>
                        {watermarkType === 'IMAGE' ? `${Math.round(watermarkSize * 4.8)}px` : `${watermarkSize}px`}
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={24}
                      max={110}
                      value={watermarkSize}
                      onChange={(e) => setWatermarkSize(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Core Lab Identity & MOH License */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <Building2 size={16} color="var(--accent-cyan)" />
                <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>بيانات وهوية المختبر والترخيص الرسمي:</strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>اسم المختبر الرسمي *</label>
                  <input
                    type="text"
                    required
                    className="input-control"
                    value={labName}
                    onChange={(e) => setLabName(e.target.value)}
                    style={{ height: '32px', fontSize: '11px' }}
                  />
                </div>

                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>الوصف الفرعي (Subtitle)</label>
                  <input
                    type="text"
                    className="input-control"
                    value={labSubtitle}
                    onChange={(e) => setLabSubtitle(e.target.value)}
                    style={{ height: '32px', fontSize: '11px' }}
                  />
                </div>

                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>الاسم الإنجليزي للمختبر (English Name)</label>
                  <input
                    type="text"
                    dir="ltr"
                    className="input-control"
                    placeholder="e.g. SANA ALBARQ LAB"
                    value={labNameEn}
                    onChange={(e) => setLabNameEn(e.target.value)}
                    style={{ height: '32px', fontSize: '11px', textAlign: 'left' }}
                  />
                </div>

                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>عبارة القيم في الترويسة (Tagline)</label>
                  <input
                    type="text"
                    className="input-control"
                    placeholder="مثال: دقة .. ثقة .. سرعة"
                    value={labTagline}
                    onChange={(e) => setLabTagline(e.target.value)}
                    style={{ height: '32px', fontSize: '11px' }}
                  />
                </div>

                <div style={{ gridColumn: '1 / -1', background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <UserCheck size={14} color="var(--accent-cyan)" />
                      <strong style={{ fontSize: '11.5px', color: 'var(--text-main)' }}>
                        الأطباء والمشرفون الفنيون واختصاصاتهم
                      </strong>
                      {supervisors.length > 1 && (
                        <span style={{ fontSize: '10px', background: 'rgba(6, 182, 212, 0.15)', color: 'var(--accent-cyan)', padding: '1px 7px', borderRadius: '999px', fontWeight: 800 }}>
                          {supervisors.length} مشرفين
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSupervisors((prev) => [...prev, { name: '', title: '' }])}
                      style={{
                        height: '28px',
                        padding: '0 10px',
                        borderRadius: '6px',
                        border: '1px solid rgba(6, 182, 212, 0.4)',
                        background: 'rgba(6, 182, 212, 0.12)',
                        color: 'var(--accent-cyan)',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Plus size={13} />
                      <span>إضافة مشرف آخر</span>
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {supervisors.map((sup, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: supervisors.length > 1 ? '1fr 1fr auto' : '1fr 1fr',
                          gap: '8px',
                          alignItems: 'end',
                        }}
                      >
                        <div>
                          <label className="input-label" style={{ fontSize: '11px' }}>
                            {supervisors.length === 1 ? 'الطبيب أو المشرف الفني *' : `الطبيب أو المشرف الفني (${idx + 1})${idx === 0 ? ' *' : ''}`}
                          </label>
                          <input
                            type="text"
                            required={idx === 0}
                            className="input-control"
                            value={sup.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSupervisors((prev) => prev.map((item, i) => (i === idx ? { ...item, name: val } : item)));
                            }}
                            placeholder="مثال: د. أحمد الرضا"
                            style={{ height: '32px', fontSize: '11px' }}
                          />
                        </div>

                        <div>
                          <label className="input-label" style={{ fontSize: '11px' }}>
                            {supervisors.length === 1 ? 'اللقب والاختصاص العلمي' : `اللقب والاختصاص العلمي (${idx + 1})`}
                          </label>
                          <input
                            type="text"
                            className="input-control"
                            value={sup.title}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSupervisors((prev) => prev.map((item, i) => (i === idx ? { ...item, title: val } : item)));
                            }}
                            placeholder="مثال: استشاري التحليلات المرضية والمناعة السريرية"
                            style={{ height: '32px', fontSize: '11px' }}
                          />
                        </div>

                        {supervisors.length > 1 && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <button
                              type="button"
                              disabled={idx === 0}
                              title="تقديم للأعلى"
                              onClick={() => {
                                if (idx === 0) return;
                                setSupervisors((prev) => {
                                  const next = [...prev];
                                  [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                  return next;
                                });
                              }}
                              style={{
                                height: '32px',
                                width: '28px',
                                borderRadius: '6px',
                                border: '1px solid var(--border-color)',
                                background: 'var(--bg-card)',
                                color: idx === 0 ? 'var(--text-muted)' : 'var(--text-main)',
                                opacity: idx === 0 ? 0.4 : 1,
                                cursor: idx === 0 ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <MoveUp size={12} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === supervisors.length - 1}
                              title="تأخير للأسفل"
                              onClick={() => {
                                if (idx === supervisors.length - 1) return;
                                setSupervisors((prev) => {
                                  const next = [...prev];
                                  [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                  return next;
                                });
                              }}
                              style={{
                                height: '32px',
                                width: '28px',
                                borderRadius: '6px',
                                border: '1px solid var(--border-color)',
                                background: 'var(--bg-card)',
                                color: idx === supervisors.length - 1 ? 'var(--text-muted)' : 'var(--text-main)',
                                opacity: idx === supervisors.length - 1 ? 0.4 : 1,
                                cursor: idx === supervisors.length - 1 ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <MoveDown size={12} />
                            </button>
                            <button
                              type="button"
                              title="حذف المشرف"
                              onClick={() => setSupervisors((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))}
                              style={{
                                height: '32px',
                                width: '28px',
                                borderRadius: '6px',
                                border: '1px solid rgba(239, 68, 68, 0.35)',
                                background: 'rgba(239, 68, 68, 0.1)',
                                color: '#ef4444',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>رقم الترخيص الوزاري (MOH License)</label>
                  <input
                    type="text"
                    className="input-control"
                    value={labLicense}
                    onChange={(e) => setLabLicense(e.target.value)}
                    style={{ height: '32px', fontSize: '11px' }}
                  />
                </div>

                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>رقم الهاتف الرسمي</label>
                  <input
                    type="text"
                    className="input-control"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    style={{ height: '32px', fontSize: '11px' }}
                  />
                </div>

                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>رقم الواتساب للنتائج</label>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <input
                      type="text"
                      className="input-control"
                      value={whatsappNumber}
                      onChange={(e) => setWhatsappNumber(e.target.value)}
                      style={{ height: '32px', fontSize: '11px', flex: 1 }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof window !== 'undefined') {
                          window.dispatchEvent(new CustomEvent('labryo:open-whatsapp-qr'));
                        }
                      }}
                      title="فتح شاشة باركود ربط واتساب ويب وتفعيل الإرسال التلقائي"
                      style={{
                        height: '32px',
                        padding: '0 10px',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: '#16a34a',
                        color: '#ffffff',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                      }}
                    >
                      <QrCode size={13} />
                      <span>ربط الباركود (QR)</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>العنوان الجغرافي</label>
                  <input
                    type="text"
                    className="input-control"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    style={{ height: '32px', fontSize: '11px' }}
                  />
                </div>

                <div style={{ gridColumn: '1 / -1' }}>
                  <label className="input-label" style={{ fontSize: '11px' }}>تذييل التقرير الرسمي (Report Footer)</label>
                  <textarea
                    rows={2}
                    className="input-control"
                    value={reportFooter}
                    onChange={(e) => setReportFooter(e.target.value)}
                    style={{ fontSize: '11px' }}
                  />
                </div>
              </div>
            </div>

            {/* Bottom Contact Bar & Lab Owner/Director Specialty Block */}
            <FooterContactOwnerPanel
              contactPlacement={contactPlacement || 'header'}
              footerContactStyle={footerContactStyle}
              contactFontSize={contactFontSize}
              workingHours={workingHours}
              showAddress={showAddress}
              showPhone={showPhone}
              showWhatsapp={showWhatsapp}
              showWorkingHours={showWorkingHours}
              ownerPlacement={ownerPlacement || 'header'}
              ownerAlign={ownerAlign}
              ownerCardStyle={ownerCardStyle}
              showSignLine={showSignLine}
              showStamp={showStamp}
              customStampUrl={customStampUrl}
              onChange={applyAtelierPatch}
            />

            {/* Adaptive Vector Emblems & Header Motif Studio */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sparkles size={16} color="var(--accent-cyan)" />
                  <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>استوديو الشعار المتكيف (20 شعاراً متجهياً + موضع بالمليمتر + زخرفة الهيدر):</strong>
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '10.5px', fontWeight: 700, cursor: 'pointer' }}>
                  <input type="checkbox" checked={showEdgeArt} onChange={(e) => setShowEdgeArt(e.target.checked)} />
                  <span>إظهار رسوم حواف الورقة</span>
                </label>
              </div>
              <AdaptiveEmblemPicker
                primaryColor={primaryColor}
                secondaryColor={secondaryColor}
                logoSource={logoSource}
                emblemId={emblemId}
                emblemColorMode={emblemColorMode}
                monogramText={monogramText}
                logoFrame={logoFrame}
                logoUrl={logoUrl}
                logoWidthMm={logoWidthMm}
                logoAlign={logoAlign}
                logoOffsetXMm={logoOffsetXMm}
                logoOffsetYMm={logoOffsetYMm}
                headerMotif={headerMotif}
                motifOpacity={motifOpacity}
                onChange={applyAtelierPatch}
                onRemoveWhiteBg={handleRemoveLogoWhiteBg}
              />
            </div>

            {/* Logo Manager (Header Logo beside Lab Name + Watermark Logo beside it) */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <ImageIcon size={16} color="var(--accent-cyan)" />
                <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>إعدادات شعار المختبر (شعار الترويسة بجانب الاسم + شعار العلامة المائية):</strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '16px', alignItems: 'start' }}>
                {/* 1. Original Header Logo (Beside Lab Name - 100% Untouched Behavior) */}
                <div style={{ background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                    <strong style={{ fontSize: '12px', color: 'var(--text-main)' }}>1. شعار المختبر الرسمي (بجانب الاسم في الترويسة):</strong>
                    <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--accent-cyan)', background: 'rgba(6, 182, 212, 0.12)', padding: '2px 7px', borderRadius: '6px' }}>
                      الترويسة العلوية
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                    {logoUrl ? (
                      <div style={{ position: 'relative', width: '80px', height: '80px', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '4px', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <img src={logoUrl} alt="Logo" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                        <button
                          type="button"
                          onClick={() => setLogoUrl('')}
                          style={{ position: 'absolute', top: '-6px', right: '-6px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: '50%', width: '20px', height: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                          title="حذف الشعار"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ) : (
                      <div style={{ width: '80px', height: '80px', border: '1px dashed var(--border-color)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                        <ImageIcon size={28} />
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <label className="btn-secondary" style={{ padding: '6px 12px', fontSize: '11.5px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <Upload size={14} />
                        <span>رفع ملف الشعار</span>
                        <input type="file" accept="image/*" ref={fileInputRef} onChange={handleFileUpload} style={{ display: 'none' }} />
                      </label>

                      <button
                        type="button"
                        onClick={startCamera}
                        className="btn-secondary"
                        style={{ padding: '6px 12px', fontSize: '11.5px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <Camera size={14} />
                        <span>التقاط بالكاميرا</span>
                      </button>
                    </div>
                  </div>

                  {/* Webcam Modal */}
                  {isCameraOpen && (
                    <div style={{ marginTop: '12px', background: '#000', borderRadius: '8px', padding: '10px', textAlign: 'center' }}>
                      <video ref={videoRef} style={{ width: '100%', maxHeight: '240px', objectFit: 'cover', borderRadius: '6px' }} />
                      <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginTop: '8px' }}>
                        <button type="button" onClick={capturePhoto} className="btn-cyan-primary" style={{ padding: '6px 16px', fontSize: '12px' }}>
                          التقاط الصورة
                        </button>
                        <button type="button" onClick={stopCamera} className="btn-secondary" style={{ padding: '6px 16px', fontSize: '12px' }}>
                          إلغاء
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Advanced Logo Size & Position Controls */}
                  <LogoSettingsControl
                    logoUrl={logoUrl}
                    logoWidthMm={logoWidthMm}
                    logoAlign={logoAlign}
                    logoOffsetXMm={logoOffsetXMm}
                    logoOffsetYMm={logoOffsetYMm}
                    onChange={(updates) => {
                      if (updates.logoWidthMm !== undefined) setLogoWidthMm(updates.logoWidthMm);
                      if (updates.logoAlign !== undefined) setLogoAlign(updates.logoAlign);
                      if (updates.logoOffsetXMm !== undefined) setLogoOffsetXMm(updates.logoOffsetXMm);
                      if (updates.logoOffsetYMm !== undefined) setLogoOffsetYMm(updates.logoOffsetYMm);
                    }}
                    onReset={() => {
                      setLogoWidthMm(null);
                      setLogoAlign(null);
                      setLogoOffsetXMm(null);
                      setLogoOffsetYMm(null);
                    }}
                  />
                </div>

                {/* 2. Dedicated Watermark Logo Box (Beside Header Logo - Replaces Watermark Text) */}
                <div style={{ background: 'var(--bg-input-deep)', border: '1.5px solid rgba(6, 182, 212, 0.35)', borderRadius: '10px', padding: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '6px' }}>
                    <strong style={{ fontSize: '12px', color: 'var(--text-main)' }}>2. شعار العلامة المائية (وسط التقرير بدل الكلام):</strong>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={enableWatermark && watermarkType === 'IMAGE'}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setEnableWatermark(true);
                            setWatermarkType('IMAGE');
                            if (!watermarkImage && logoUrl) {
                              setWatermarkImage(logoUrl);
                              if (watermarkAngle === -30) setWatermarkAngle(0);
                            }
                            if (watermarkOpacity <= 0.08) setWatermarkOpacity(0.14);
                          } else {
                            setEnableWatermark(false);
                          }
                        }}
                        style={{ width: '15px', height: '15px' }}
                      />
                      <span style={{ fontSize: '10.5px', fontWeight: 800, color: enableWatermark && watermarkType === 'IMAGE' ? '#10b981' : 'var(--text-muted)' }}>
                        {enableWatermark && watermarkType === 'IMAGE' ? 'مفعل كعلامة مائية' : 'تفعيل الشعار كعلامة مائية'}
                      </span>
                    </label>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                    {watermarkImage ? (
                      <div style={{ position: 'relative', width: '80px', height: '80px', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '4px', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <img src={watermarkImage} alt="Watermark Logo" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', opacity: Math.min(1, Math.max(0.35, watermarkOpacity * 2.5)) }} />
                        <button
                          type="button"
                          onClick={() => {
                            setWatermarkImage('');
                            setWatermarkType('TEXT');
                            toast.info('تم حذف شعار العلامة المائية');
                          }}
                          style={{ position: 'absolute', top: '-6px', right: '-6px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: '50%', width: '20px', height: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                          title="حذف شعار العلامة المائية"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ) : (
                      <div style={{ width: '80px', height: '80px', border: '1px dashed var(--accent-cyan)', borderRadius: '8px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', gap: '4px' }}>
                        <ShieldCheck size={24} color="var(--accent-cyan)" />
                        <span style={{ fontSize: '9px', fontWeight: 700 }}>شعار مائي</span>
                      </div>
                    )}

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, minWidth: '150px' }}>
                      <label className="btn-cyan-primary" style={{ padding: '6px 12px', fontSize: '11.5px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontWeight: 800 }}>
                        <Upload size={14} />
                        <span>رفع شعار العلامة المائية</span>
                        <input type="file" accept="image/*" ref={watermarkFileInputRef} onChange={handleWatermarkLogoUpload} style={{ display: 'none' }} />
                      </label>

                      {logoUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setWatermarkImage(logoUrl);
                            setWatermarkType('IMAGE');
                            setEnableWatermark(true);
                            if (watermarkAngle === -30) {
                              setWatermarkAngle(0);
                            }
                            if (watermarkOpacity <= 0.08) {
                              setWatermarkOpacity(0.14);
                            }
                            toast.success('تم اعتماد شعار الترويسة ليكون أيضاً شعار العلامة المائية!', 'تم التطبيق');
                          }}
                          className="btn-secondary"
                          style={{ padding: '5px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                        >
                          <Sparkles size={13} />
                          <span>استخدام نفس شعار الترويسة</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Watermark Logo Size, Opacity & Angle Sliders */}
                  <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px dashed var(--border-color)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                        <span style={{ fontSize: '10.5px', color: 'var(--text-main)', fontWeight: 700 }}>شفافية الشعار:</span>
                        <strong style={{ fontSize: '10.5px', color: 'var(--accent-cyan)' }}>{Math.round(watermarkOpacity * 100)}%</strong>
                      </div>
                      <input
                        type="range"
                        min={0.03}
                        max={0.45}
                        step={0.01}
                        value={watermarkOpacity}
                        onChange={(e) => {
                          setWatermarkOpacity(Number(e.target.value));
                          if (watermarkImage || logoUrl) {
                            setWatermarkType('IMAGE');
                            setEnableWatermark(true);
                          }
                        }}
                        style={{ width: '100%' }}
                      />
                    </div>

                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                        <span style={{ fontSize: '10.5px', color: 'var(--text-main)', fontWeight: 700 }}>حجم الشعار:</span>
                        <strong style={{ fontSize: '10.5px', color: 'var(--accent-cyan)' }}>{Math.round(watermarkSize * 4.8)}px</strong>
                      </div>
                      <input
                        type="range"
                        min={24}
                        max={110}
                        value={watermarkSize}
                        onChange={(e) => {
                          setWatermarkSize(Number(e.target.value));
                          if (watermarkImage || logoUrl) {
                            setWatermarkType('IMAGE');
                            setEnableWatermark(true);
                          }
                        }}
                        style={{ width: '100%' }}
                      />
                    </div>

                    <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '10.5px', color: 'var(--text-main)', fontWeight: 700, whiteSpace: 'nowrap' }}>زاوية الشعار ({watermarkAngle}°):</span>
                      <input
                        type="range"
                        min={-90}
                        max={90}
                        step={5}
                        value={watermarkAngle}
                        onChange={(e) => setWatermarkAngle(Number(e.target.value))}
                        style={{ flex: 1 }}
                      />
                      <button
                        type="button"
                        onClick={() => setWatermarkAngle(0)}
                        className="btn-secondary"
                        style={{ padding: '2px 8px', fontSize: '10px', whiteSpace: 'nowrap' }}
                      >
                        0° مستقيم
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Currency and Pricing Engine */}
            <div style={{ background: 'rgba(2, 132, 199, 0.05)', border: '1px solid rgba(2, 132, 199, 0.25)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <DollarSign size={16} color="var(--accent-cyan)" />
                  <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>التحكم بالعملة والتسعير المخبري:</strong>
                </div>
                <span style={{ fontSize: '12px', fontWeight: 900, color: '#10b981', background: 'rgba(16, 185, 129, 0.15)', padding: '2px 8px', borderRadius: '6px' }}>
                  العملة الحالية: {currency || 'د.ع'}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '6px', marginBottom: '10px' }}>
                {SUPPORTED_CURRENCIES.map((curr) => {
                  const isSelected = selectedCurrencyCode === curr.code;
                  return (
                    <button
                      key={curr.code}
                      type="button"
                      onClick={() => handleSelectCurrency(curr.code)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 8px',
                        borderRadius: '6px',
                        border: `1.5px solid ${isSelected ? 'var(--accent-cyan)' : 'var(--border-color)'}`,
                        background: isSelected ? 'rgba(2, 132, 199, 0.18)' : 'var(--bg-main)',
                        color: isSelected ? 'var(--accent-cyan)' : 'var(--text-main)',
                        cursor: 'pointer',
                        fontSize: '11px',
                        textAlign: 'right',
                      }}
                    >
                      <span style={{ fontSize: '14px' }}>{curr.flag}</span>
                      <span style={{ fontWeight: isSelected ? 800 : 500 }}>{curr.nameAr}</span>
                    </button>
                  );
                })}
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={handleConvertPrices}
                  disabled={convertingPrices || !currency.trim()}
                  className="btn-primary"
                  style={{ padding: '6px 14px', fontSize: '11.5px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  <Zap size={14} />
                  <span>تطبيق وتحويل أسعار الكتالوج لعملة ({currency})</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetPricesToDefault}
                  disabled={resettingPrices}
                  className="btn-secondary"
                  style={{ padding: '6px 12px', fontSize: '11px', color: 'var(--accent-amber)', borderColor: 'rgba(245, 158, 11, 0.4)' }}
                >
                  <RotateCcw size={13} />
                  <span>استعادة الدينار العراقي (د.ع)</span>
                </button>
              </div>

              {conversionSuccessMsg && (
                <div style={{ marginTop: '8px', padding: '6px 10px', background: 'rgba(16, 185, 129, 0.15)', border: '1px solid #10b981', borderRadius: '6px', fontSize: '11px', color: '#10b981' }}>
                  ✓ {conversionSuccessMsg}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* -------------------------------------------------------------
          RIGHT PANE: REAL-TIME LIVE A4 PREVIEW (STATIONARY / STICKY)
          ------------------------------------------------------------- */}
      <div
        className="custom-scrollbar"
        style={{
          position: 'sticky',
          top: '76px',
          alignSelf: 'start',
          zIndex: 30,
          maxHeight: 'calc(100vh - 140px)',
          overflowY: 'auto',
        }}
      >
        {/* Preview Control Strip */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
          <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Eye size={14} color="var(--accent-cyan)" />
            <span>معاينة حية مطابقة للطباعة 1:1 ({paperSize} — {livePreviewPageCount} صفحة)</span>
            {livePreviewLoading && (
              <RefreshCw size={12} color="var(--accent-cyan)" style={{ animation: 'spin 1s linear infinite' }} />
            )}
          </span>

          {/* Simulation Switcher Pills */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '3px', background: 'var(--bg-input-deep)', padding: '2px 4px', borderRadius: '6px', border: '1px solid var(--border-color)', flexWrap: 'wrap' }}>
            {[
              { id: 'normal', label: 'عادي (5)', title: 'معاينة تقرير اعتيادي (5 فحوصات)' },
              { id: 'dense', label: 'كثيف (25+)', title: 'معاينة تقرير كثيف متعدد الصفحات' },
              { id: 'blank', label: 'مسطرة', title: 'فورمة فارغة مسطرة للكتابة اليدوية' },
              { id: 'unlined', label: 'بدون خطوط', title: 'فورمة فارغة بدون سطور مع شريط عناوين الجدول' },
              { id: 'letterhead', label: 'فورمة جاهزة (CBC)', title: 'ورقة مروّسة جاهزة بدون شريط الجدول وبيانات المريض — مثالية للطباعة المسبقة وطباعة نتائج CBC مباشرة عليها' },
            ].map((sim) => (
              <button
                key={sim.id}
                type="button"
                title={sim.title}
                onClick={() => setPreviewSimulationMode(sim.id as any)}
                style={{
                  padding: '3px 7px',
                  borderRadius: '4px',
                  border: 'none',
                  fontSize: '10px',
                  fontWeight: previewSimulationMode === sim.id ? 800 : 500,
                  background: previewSimulationMode === sim.id ? 'var(--accent-cyan)' : 'transparent',
                  color: previewSimulationMode === sim.id ? '#ffffff' : 'var(--text-muted)',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                {sim.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
            {/* Zoom Controls */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '2px', background: 'var(--bg-input-deep)', padding: '2px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
              {([
                { id: 'fit', label: 'ملاءمة' },
                { id: 0.75, label: '75%' },
                { id: 1, label: '100%' },
              ] as const).map((z) => (
                <button
                  key={String(z.id)}
                  type="button"
                  onClick={() => setPreviewZoom(z.id)}
                  style={{
                    padding: '2px 6px',
                    borderRadius: '4px',
                    border: 'none',
                    fontSize: '10px',
                    fontWeight: previewZoom === z.id ? 800 : 500,
                    background: previewZoom === z.id ? 'rgba(14,165,233,0.2)' : 'transparent',
                    color: previewZoom === z.id ? 'var(--accent-cyan)' : 'var(--text-muted)',
                    cursor: 'pointer',
                  }}
                >
                  {z.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                const tpl = HEADER_STYLE_TO_TEMPLATE_MAP[headerStyle] || reportTemplate;
                if (previewSimulationMode === 'letterhead') {
                  void openLivePrintPreview(
                    `/api/templates/blank/print?mode=letterhead&template=${tpl}&headerStyle=${headerStyle}&paperSize=${paperSize}&_t=${Date.now()}`
                  );
                } else if (previewSimulationMode === 'blank') {
                  void openLivePrintPreview(
                    `/api/templates/blank/print?mode=blank&template=${tpl}&headerStyle=${headerStyle}&paperSize=${paperSize}&_t=${Date.now()}`
                  );
                } else if (previewSimulationMode === 'unlined') {
                  void openLivePrintPreview(
                    `/api/templates/blank/print?mode=blank&unlined=1&template=${tpl}&headerStyle=${headerStyle}&paperSize=${paperSize}&_t=${Date.now()}`
                  );
                } else {
                  void openSampleTestPrint();
                }
              }}
              className="btn-secondary"
              style={{ padding: '4px 8px', fontSize: '10.5px', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}
              title={
                previewSimulationMode === 'letterhead'
                  ? 'معاينة وطباعة الفورمة الجاهزة (بدون شريط الجدول — جاهزة لنتائج CBC)'
                  : previewSimulationMode === 'unlined'
                    ? 'طباعة الفورمة الفارغة بدون خطوط'
                    : previewSimulationMode === 'blank'
                      ? 'طباعة الفورمة الفارغة المسطرة'
                      : 'فتح واجهة الطباعة الفعلية للمعاينة والطباعة'
              }
            >
              <Printer size={12} />
              <span>
                {previewSimulationMode === 'letterhead'
                  ? 'طباعة فورمة جاهزة'
                  : previewSimulationMode === 'unlined'
                    ? 'طباعة بدون خطوط'
                    : previewSimulationMode === 'blank'
                      ? 'طباعة فورمة مسطرة'
                      : 'تجربة الطباعة'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowMarginGuides((v) => !v)}
              style={{
                padding: '4px 8px',
                fontSize: '10.5px',
                fontWeight: 700,
                borderRadius: '6px',
                border: showMarginGuides ? '1.5px solid #f59e0b' : '1px solid var(--border-color)',
                background: showMarginGuides ? 'rgba(245, 158, 11, 0.18)' : 'var(--bg-card)',
                color: showMarginGuides ? '#f59e0b' : 'var(--text-main)',
                cursor: 'pointer',
              }}
              title="عرض خطوط معايرة الهوامش الأربعة بالمليمتر على الورقة"
            >
              📐 الهوامش
            </button>
            <button
              type="button"
              onClick={() => setLaserBwPreview((v) => !v)}
              style={{
                padding: '4px 8px',
                fontSize: '10.5px',
                fontWeight: 700,
                borderRadius: '6px',
                border: laserBwPreview ? '1.5px solid #f59e0b' : '1px solid var(--border-color)',
                background: laserBwPreview ? 'rgba(245, 158, 11, 0.18)' : 'var(--bg-card)',
                color: laserBwPreview ? '#f59e0b' : 'var(--text-main)',
                cursor: 'pointer',
              }}
              title="محاكاة طباعة الليزر أبيض وأسود"
            >
              🖨️ ليزر B&amp;W
            </button>

            {(previewSimulationMode === 'letterhead' || previewSimulationMode === 'unlined' || previewSimulationMode === 'blank') && (
              <button
                type="button"
                disabled={isExportingBlankPdf}
                onClick={() => void exportBlankFormPdf(previewSimulationMode)}
                style={{
                  padding: '4px 8px',
                  fontSize: '10.5px',
                  fontWeight: 700,
                  borderRadius: '6px',
                  border: 'none',
                  background: '#0f766e',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  cursor: isExportingBlankPdf ? 'wait' : 'pointer',
                  opacity: isExportingBlankPdf ? 0.75 : 1,
                }}
                title="تصدير وحفظ الفورمة الحالية كملف PDF جاهز للطباعة أو المطبعة"
              >
                {isExportingBlankPdf ? (
                  <RefreshCw size={12} style={{ animation: 'spin 1s linear infinite' }} />
                ) : (
                  <FileDown size={12} />
                )}
                <span>{isExportingBlankPdf ? 'جاري التصدير...' : 'تصدير PDF'}</span>
              </button>
            )}
          </div>
        </div>

        {/* 1:1 WYSIWYG Scaled Server-Rendered HTML Preview Container */}
        {(() => {
          const isA5 = paperSize === 'A5';
          const pageWidthPx = isA5 ? 560 : 794;
          const pageHeightPx = isA5 ? 794 : 1123;
          const totalUnscaledHeight = Math.max(1, livePreviewPageCount) * pageHeightPx + Math.max(0, livePreviewPageCount - 1) * 16 + 24;
          const availableWidth = Math.max(300, (previewContainerWidth || 520) - 16);
          const scale = previewZoom === 'fit' ? Math.min(1, availableWidth / pageWidthPx) : Number(previewZoom);
          const scaledWidth = Math.round(pageWidthPx * scale);
          const scaledHeight = Math.round(totalUnscaledHeight * scale);

          return (
            <div
              ref={previewContainerRef}
              style={{
                width: '100%',
                borderRadius: '10px',
                background: 'rgba(15, 23, 42, 0.35)',
                border: '1px solid var(--border-color)',
                padding: '10px 8px',
                overflowX: previewZoom === 1 ? 'auto' : 'hidden',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                minHeight: '460px',
                position: 'relative',
              }}
            >
              {livePreviewHtml ? (
                <div
                  style={{
                    width: `${scaledWidth}px`,
                    height: `${scaledHeight}px`,
                    position: 'relative',
                    direction: 'ltr',
                    flexShrink: 0,
                  }}
                >
                  <iframe
                    title="معاينة التقرير الحقيقية المطابقة للطباعة"
                    srcDoc={livePreviewHtml}
                    sandbox="allow-same-origin"
                    scrolling="no"
                    style={{
                      width: `${pageWidthPx}px`,
                      height: `${totalUnscaledHeight}px`,
                      border: 'none',
                      background: 'transparent',
                      transform: `scale(${scale})`,
                      transformOrigin: 'top left',
                      display: 'block',
                      pointerEvents: 'none',
                      filter: laserBwPreview ? 'grayscale(100%) contrast(1.12)' : 'none',
                    }}
                  />
                  {showMarginGuides && (
                    <div
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: `${Math.round(((topMarginMm * 3.7795) + 6) * scale)}px`,
                        right: `${Math.round((rightMarginMm * 3.7795) * scale)}px`,
                        left: `${Math.round((leftMarginMm * 3.7795) * scale)}px`,
                        height: `${Math.round((pageHeightPx - (topMarginMm + bottomMarginMm) * 3.7795) * scale)}px`,
                        border: '1.5px dashed rgba(245, 158, 11, 0.92)',
                        pointerEvents: 'none',
                        zIndex: 15,
                      }}
                    >
                      <span style={{ position: 'absolute', top: '-14px', left: '50%', transform: 'translateX(-50%)', background: '#f59e0b', color: '#000', fontSize: '9px', fontWeight: 900, padding: '0 5px', borderRadius: '3px', whiteSpace: 'nowrap' }}>
                        T:{topMarginMm}mm • R:{rightMarginMm}mm • B:{bottomMarginMm}mm • L:{leftMarginMm}mm
                      </span>
                    </div>
                  )}
                </div>
              ) : livePreviewError && !livePreviewLoading ? (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minHeight: '420px',
                    gap: '12px',
                    padding: '24px',
                    textAlign: 'center',
                    color: '#dc2626',
                    fontSize: '12.5px',
                    fontWeight: 700,
                  }}
                >
                  <span>{livePreviewError}</span>
                  <button
                    type="button"
                    onClick={() => setPreviewRetryTick((t) => t + 1)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '8px 16px',
                      borderRadius: '8px',
                      border: '1px solid rgba(220, 38, 38, 0.35)',
                      background: 'rgba(220, 38, 38, 0.08)',
                      color: '#dc2626',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    <RefreshCw size={14} />
                    <span>إعادة توليد المعاينة</span>
                  </button>
                </div>
              ) : (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minHeight: '420px',
                    gap: '10px',
                    color: 'var(--text-muted)',
                    fontSize: '12px',
                    fontWeight: 700,
                  }}
                >
                  <RefreshCw size={22} color="var(--accent-cyan)" style={{ animation: 'spin 1s linear infinite' }} />
                  <span>جاري توليد المعاينة المطابقة للطباعة...</span>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      <PrintPreviewModal
        previewUrl={previewModalUrl}
        onClose={() => setPreviewModalUrl(null)}
        onChangeUrl={setPreviewModalUrl}
        defaultPaperSize={paperSize}
      />
    </div>
  );
}
