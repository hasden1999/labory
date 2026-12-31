'use client';

import {
  HEADER_STYLE_TO_TEMPLATE_MAP,
  TEMPLATE_TO_HEADER_STYLE_MAP,
} from '@lab/domain';
import {
  DEFAULT_TABLE_COLUMNS,
  type FormTableColumn,
  type LabProfile,
} from '../../LabContext';
import {
  type LabSupervisor,
  normalizeSupervisorsList,
  resolveLabSupervisors,
} from '../../../lib/supervisors';
import {
  readPrintColorMode,
  readReceiptDisplayMode,
  readRefRangeFontWeight,
  readSpecialFormLineSpacingPct,
  readUnitFontWeight,
} from '../../../lib/printDesignExtensions';
import {
  DEFAULT_SUPERVISORS_LAYOUT,
  importLegacyAppearanceJsonSafely,
  buildAppearanceApplyPatch,
  normalizeA5Overrides,
  normalizeSupervisorsLayout,
  readSideOrnamentColor,
  readSideOrnamentStyle,
  readSideOrnamentWidthPx,
  sanitizeAppearanceBaselineRecord,
  type AppearanceA5Overrides,
  type AppearancePackBaselineRecord,
  type SideOrnamentStyle,
  type SupervisorsLayoutConfig,
} from '../../../lib/appearanceThemePack';

export const CBC_LAYOUT_TEMPLATES_LIST = [
  {
    id: 'CLINICAL_UNIFIED',
    nameAr: '1. التصميم السريري الموحّد المتناغم (Unified Clinical + History)',
    nameEn: 'Unified Clinical CBC Report (Form-Harmonized)',
    badge: 'موصى به • متناغم مع الفورمة',
    descriptionAr:
      'تصميم سريري أنيق يرث لون وخط الفورمة تلقائياً مع المنحنيات الجانبية ومؤشر Mentzer وHb% وجدول الزيارات السابقة في صفحة واحدة.',
    accentColor: '#005691',
  },
  {
    id: 'SWELAB_3PART',
    nameAr: '2. تصميم جهاز سوي لاب (Swelab / Boule 3-Part)',
    nameEn: 'Swelab Alfa / Lumi Analyzer Report',
    badge: 'مطابق لجهاز سوي لاب 100%',
    descriptionAr:
      'مطابق تماماً لورقة جهاز سوي لاب مع ترويسة التشغيل (Seq/Asp/Prof) والتفريق الثلاثي ومنحنيات 450/250/30 fL وسجل الزيارات السابقة.',
    accentColor: '#0284c7',
  },
  {
    id: 'MINDRAY_3PART',
    nameAr: '3. تصميم جهاز ميندراي ثلاثي الفئات (Mindray BC 3-Part)',
    nameEn: 'Mindray BC-Series 3-Part Analyzer Report',
    badge: 'مطابق لميندراي 3-Part',
    descriptionAr:
      'تصميم أجهزة ميندراي BC-3000 Plus / BC-20s متناغم مع لون الفورمة وعمود التنبيه Flag (H/L) والمنحنيات وسجل الزيارات السابقة.',
    accentColor: '#0f766e',
  },
  {
    id: 'MINDRAY_5PART',
    nameAr: '4. تصميم جهاز ميندراي خماسي الفئات (Mindray BC 5-Part & Scattergram)',
    nameEn: 'Mindray 5-Part Laser Scattergram Report',
    badge: 'خماسي الفئات + ليزر',
    descriptionAr:
      'تفريق خماسي كامل متناغم مع لون الفورمة ومنحنيات التوزيع وجدول السجل السابق للمريض.',
    accentColor: '#7c3aed',
  },
  {
    id: 'SYSMEX_3PART',
    nameAr: '5. تصميم جهاز سيسمكس (Sysmex XP-300 / 3-Part)',
    nameEn: 'Sysmex Automated Hematology Report',
    badge: 'مطابق لسيسمكس',
    descriptionAr:
      'مطابق لتسلسل معاملات ورسوم أجهزة Sysmex XP-300 / KX-21N مع تناغم الألوان وجدول السجل السابق.',
    accentColor: '#1e3a8a',
  },
  {
    id: 'CLASSIC_5PART',
    nameAr: '6. التصميم الكلاسيكي المعتمد (Classic 5-Part)',
    nameEn: 'Classic 5-Part Clinical Grid',
    badge: 'الكلاسيكي المعتمد',
    descriptionAr:
      'تخطيط ثنائي الأعمدة متناغم مع لون الفورمة والتفريق الخماسي والمنحنيات وشريط السجل السابق أسفل التقرير.',
    accentColor: '#be123c',
  },
];

export const CURATED_PALETTES = [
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

export const DEFAULT_REPORT_FOOTER =
  'هذا التقرير تم إخراجه وتدقيقه إلكترونياً، ويعتبر معتمداً رسمياً ومطابقاً لمواصفات الجودة المخبرية.';

/**
 * Ensures enabling the official report footer switch automatically populates
 * `DEFAULT_REPORT_FOOTER` in the draft whenever the saved `reportFooter` is empty,
 * so the designer preview and real print output stay 100% identical after Save.
 */
export function buildShowFooterTogglePatch(
  checked: boolean,
  currentReportFooter: string | null | undefined
): Partial<DesignerSnapshot> {
  if (checked && !String(currentReportFooter || '').trim()) {
    return { showFooter: true, reportFooter: DEFAULT_REPORT_FOOTER };
  }
  return { showFooter: checked };
}

export function stripPlaceholderLicense(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s || s.toUpperCase() === 'MOH-IQ-2026-8842' || s.toUpperCase() === 'MOH-2026') {
    return '';
  }
  return s;
}

export interface DesignerSnapshot {
  // Identity & Contacts
  labName: string;
  labNameEn: string;
  labSubtitle: string;
  labTagline: string;
  supervisors: LabSupervisor[];
  labLicense: string;
  accreditationBadge: string;
  phone: string;
  whatsappNumber: string;
  address: string;
  workingHours: string;
  currency: string;
  reportFooter: string;

  // Template & Header Mode
  headerStyle: string;
  reportTemplate: string;
  headerMode: 'DIGITAL' | 'PREPRINTED';
  customLetterheadUrl: string;
  useLetterheadBackground: boolean;
  letterheadMode: 'PREPRINTED' | 'DIGITAL_BACKGROUND';
  headerPaddingY: number;

  // Colors
  primaryColor: string;
  secondaryColor: string;
  formBgColor: string;
  headerBgColor: string;
  headerTextColor: string;
  textColor: string;
  borderColor: string;

  // Logo, Emblem & Motif
  logoUrl: string;
  logoSource: 'library' | 'upload' | 'none';
  emblemId: string;
  emblemColorMode: 'auto' | 'brand' | 'gold' | 'white' | 'mono';
  monogramText: string;
  logoFrame: 'auto' | 'none' | 'white_badge' | 'frosted' | 'circle' | 'shield';
  logoWidthMm: number | null;
  logoAlign: 'left' | 'center' | 'right' | null;
  logoOffsetXMm: number | null;
  logoOffsetYMm: number | null;
  headerMotif: 'dna' | 'hex' | 'ecg' | 'rings' | 'dots' | 'none';
  motifOpacity: number;
  showEdgeArt: boolean;
  labEmblem: 'microscope' | 'tubes' | 'dna' | 'badge' | 'blood' | 'none';
  emblemPlacement: 'header_corner' | 'with_logo' | 'watermark' | 'both';
  sideOrnamentStyle: SideOrnamentStyle;
  sideOrnamentColor: string;
  sideOrnamentWidthPx: number;
  supervisorsLayout: SupervisorsLayoutConfig;
  a5Overrides?: AppearanceA5Overrides;
  appearancePackBaseline?: AppearancePackBaselineRecord;

  // Paper & Margins
  paperSize: 'A4' | 'A5';
  topMarginMm: number;
  bottomMarginMm: number;
  leftMarginMm: number;
  rightMarginMm: number;

  // Visibility Switches
  showLabName: boolean;
  showLabNameEn: boolean;
  showLabSubtitle: boolean;
  showTagline: boolean;
  showLabLicense: boolean;
  showContactInfo: boolean;
  showDoctorInfo: boolean;
  showPatientBox: boolean;
  showReportBorder: boolean;
  showFooter: boolean;
  showFooterSignature: boolean;

  // Footer Contact & Owner/Signature/Stamp
  contactPlacement?: 'header' | 'footer' | 'both' | 'none';
  footerContactStyle: 'editorial_sweep' | 'ribbon' | 'framed' | 'minimal';
  contactFontSize: number;
  showAddress: boolean;
  showPhone: boolean;
  showWhatsapp: boolean;
  showWorkingHours: boolean;
  ownerPlacement?: 'header' | 'footer' | 'both' | 'none';
  ownerAlign: 'right' | 'center' | 'left';
  ownerCardStyle: 'editorial_clean' | 'signature_card' | 'double_frame' | 'classic_clean';
  showSignLine: boolean;
  showStamp: boolean;
  customStampUrl: string;

  // Header Lab Name Typography
  labNameFontSize: number;
  labNameColor: string;
  labNameAlignment: 'RIGHT' | 'CENTER' | 'LEFT';
  labNameStyle: 'DEFAULT' | 'BOLD' | 'MODERN_BADGE' | 'ELEGANT_BORDER';

  // Body & Per-Element Typography
  fontFamily: string;
  headerFontFamily: string;
  fontSize: 'SMALL' | 'MEDIUM' | 'LARGE';
  reportTitleFontSize: number;
  testNameFontSize: number;
  resultValueFontSize: number;
  unitFontSize: number;
  refRangeFontSize: number;
  specialFormFontSize: number;
  specialFormLineSpacingPct: number;
  patientNameFontSize: number;
  patientInfoFontSize: number;
  testNameFontWeight: 'normal' | 'bold';
  resultValueFontWeight: 'normal' | 'bold';
  unitFontWeight: 'normal' | 'bold';
  refRangeFontWeight: 'normal' | 'bold';
  printColorMode: 'COLOR' | 'BW_ARROWS';
  receiptDisplayMode: 'DETAILED' | 'TOTAL_ONLY';

  // Patient Box & Results Table
  patientLayout: 'grid' | 'cards' | 'compact' | 'classic_box' | 'editorial_ribbon';
  tableStyle: 'zebra' | 'grid' | 'clean_lines' | 'compact';
  tableHeadStyle: 'editorial_tint' | 'gradient' | 'journal_rules' | 'solid_dark';
  tableColumns: FormTableColumn[];
  groupByCategory: boolean;
  groupingStyle: 'category' | 'specialty';
  tableRowBorders: boolean;
  tableZebraStriping: boolean;
  tableFullGrid: boolean;
  tableRowSpacing: 'COMPACT' | 'COMFORTABLE' | 'RELAXED';
  showRangeBar: boolean;
  printRangeScope: 'ALL' | 'APPLICABLE_ONLY';

  // Security: Watermark, QR Code & Barcode
  enableWatermark: boolean;
  watermarkType: 'TEXT' | 'IMAGE' | 'EMBLEM';
  watermarkImage: string;
  watermarkText: string;
  watermarkOpacity: number;
  watermarkAngle: number;
  watermarkSize: number;
  watermarkColor: string;
  enableQrCode: boolean;
  qrCodePosition: 'HEADER' | 'FOOTER';
  qrCodeMode: 'OFFLINE_CARD' | 'WHATSAPP_LINK' | 'VERIFY_URL';
  showBarcode: boolean;
  barcodePosition: 'HEADER' | 'PATIENT_BOX' | 'FOOTER';

  // Clinical & Analyzer Reports
  cbcLayoutTemplate: string;
  showManualCbcHistograms: boolean;
  showPreviousResults: boolean;
  enableCbcDiagnosticReport: boolean;
  enableSfaDiagnosticReport: boolean;
  sfaReportTemplate: 'CLASSIC_2PAGE' | 'ADVANCED_3PAGE';
}

export function createInitialSnapshot(labProfile: LabProfile): DesignerSnapshot {
  const initialHeaderStyle =
    labProfile.headerStyle ||
    (labProfile.reportTemplate ? TEMPLATE_TO_HEADER_STYLE_MAP[labProfile.reportTemplate] : undefined) ||
    'sana_editorial_sweep';
  const initialReportTemplate =
    labProfile.reportTemplate || HEADER_STYLE_TO_TEMPLATE_MAP[initialHeaderStyle] || 'SANA_EDITORIAL_SWEEP';

  return {
    labName: labProfile.labName || '',
    labNameEn: labProfile.labNameEn || '',
    labSubtitle: labProfile.labSubtitle || '',
    labTagline: labProfile.labTagline || '',
    supervisors: resolveLabSupervisors(labProfile),
    labLicense: stripPlaceholderLicense(labProfile.labLicense),
    accreditationBadge: typeof labProfile.accreditationBadge === 'string' ? labProfile.accreditationBadge : '',
    phone: labProfile.phone || '',
    whatsappNumber: labProfile.whatsappNumber || '',
    address: labProfile.address || '',
    workingHours: labProfile.workingHours || '',
    currency: labProfile.currency || 'د.ع',
    reportFooter: typeof labProfile.reportFooter === 'string' ? labProfile.reportFooter : '',

    headerStyle: initialHeaderStyle,
    reportTemplate: initialReportTemplate,
    headerMode: (labProfile.headerMode as 'DIGITAL' | 'PREPRINTED') || 'DIGITAL',
    customLetterheadUrl: labProfile.customLetterheadUrl || '',
    useLetterheadBackground: Boolean(labProfile.useLetterheadBackground),
    letterheadMode:
      (labProfile.letterheadMode as 'PREPRINTED' | 'DIGITAL_BACKGROUND') ||
      (labProfile.headerMode === 'PREPRINTED' ? 'PREPRINTED' : 'DIGITAL_BACKGROUND'),
    headerPaddingY: labProfile.headerPaddingY ?? 6,

    primaryColor: labProfile.primaryColor || '#1e3a8a',
    secondaryColor: labProfile.secondaryColor || '#3b82f6',
    formBgColor: labProfile.formBgColor || '#ffffff',
    headerBgColor: labProfile.headerBgColor || labProfile.primaryColor || '#1e3a8a',
    headerTextColor: labProfile.headerTextColor || '#ffffff',
    textColor: labProfile.textColor || '#0f172a',
    borderColor: labProfile.borderColor || '#e2e8f0',

    logoUrl: labProfile.logoUrl || '',
    logoSource: labProfile.logoSource || (labProfile.logoUrl ? 'upload' : 'library'),
    emblemId: labProfile.emblemId || 'dna_orb_crest',
    emblemColorMode: labProfile.emblemColorMode || 'auto',
    monogramText: labProfile.monogramText || 'LB',
    logoFrame: labProfile.logoFrame || 'auto',
    logoWidthMm: labProfile.logoWidthMm ?? null,
    logoAlign: labProfile.logoAlign ?? null,
    logoOffsetXMm: labProfile.logoOffsetXMm ?? null,
    logoOffsetYMm: labProfile.logoOffsetYMm ?? null,
    headerMotif: labProfile.headerMotif || 'ecg',
    motifOpacity: labProfile.motifOpacity ?? 22,
    showEdgeArt: labProfile.showEdgeArt ?? true,
    labEmblem: labProfile.labEmblem || 'microscope',
    emblemPlacement: labProfile.emblemPlacement || 'header_corner',
    sideOrnamentStyle: readSideOrnamentStyle(labProfile),
    sideOrnamentColor: readSideOrnamentColor(labProfile),
    sideOrnamentWidthPx: readSideOrnamentWidthPx(labProfile),
    supervisorsLayout: normalizeSupervisorsLayout((labProfile as any).supervisorsLayout),
    a5Overrides: normalizeA5Overrides((labProfile as any).a5Overrides),
    appearancePackBaseline: sanitizeAppearanceBaselineRecord((labProfile as any).appearancePackBaseline),

    paperSize: labProfile.paperSize === 'A5' ? 'A5' : 'A4',
    topMarginMm: labProfile.topMarginMm ?? 6,
    bottomMarginMm: labProfile.bottomMarginMm ?? 5,
    leftMarginMm: labProfile.leftMarginMm ?? 3,
    rightMarginMm: labProfile.rightMarginMm ?? 3,

    showLabName: labProfile.showLabName ?? true,
    showLabNameEn: labProfile.showLabNameEn ?? true,
    showLabSubtitle: labProfile.showLabSubtitle ?? true,
    showTagline: labProfile.showTagline ?? true,
    showLabLicense: labProfile.showLabLicense ?? true,
    showContactInfo: labProfile.showContactInfo ?? true,
    showDoctorInfo: labProfile.showDoctorInfo ?? true,
    showPatientBox: labProfile.showPatientBox ?? true,
    showReportBorder: labProfile.showReportBorder ?? false,
    showFooter: labProfile.showFooter ?? false,
    showFooterSignature: labProfile.showFooterSignature ?? false,

    contactPlacement: labProfile.contactPlacement,
    footerContactStyle: labProfile.footerContactStyle || 'ribbon',
    contactFontSize: labProfile.contactFontSize ?? 12.5,
    showAddress: labProfile.showAddress ?? true,
    showPhone: labProfile.showPhone ?? true,
    showWhatsapp: labProfile.showWhatsapp ?? true,
    showWorkingHours: labProfile.showWorkingHours ?? true,
    ownerPlacement: labProfile.ownerPlacement,
    ownerAlign: labProfile.ownerAlign || 'right',
    ownerCardStyle: labProfile.ownerCardStyle || 'signature_card',
    showSignLine: labProfile.showSignLine ?? true,
    showStamp: labProfile.showStamp ?? true,
    customStampUrl: labProfile.customStampUrl || '',

    labNameFontSize: labProfile.labNameFontSize ?? 30,
    labNameColor: labProfile.labNameColor || labProfile.primaryColor || '#1e3a8a',
    labNameAlignment: labProfile.labNameAlignment || 'RIGHT',
    labNameStyle: labProfile.labNameStyle || 'BOLD',

    fontFamily: labProfile.fontFamily || 'Alexandria',
    headerFontFamily: labProfile.headerFontFamily || 'Alexandria',
    fontSize: (labProfile.fontSize as 'SMALL' | 'MEDIUM' | 'LARGE') || 'LARGE',
    reportTitleFontSize: labProfile.reportTitleFontSize ?? 20,
    testNameFontSize: labProfile.testNameFontSize ?? 14,
    resultValueFontSize: labProfile.resultValueFontSize ?? 14.5,
    unitFontSize: labProfile.unitFontSize ?? 13,
    refRangeFontSize: labProfile.refRangeFontSize ?? 13,
    specialFormFontSize: labProfile.specialFormFontSize ?? labProfile.print_special_form_font_size ?? 14,
    specialFormLineSpacingPct: readSpecialFormLineSpacingPct(labProfile),
    patientNameFontSize: labProfile.patientNameFontSize ?? 16,
    patientInfoFontSize: labProfile.patientInfoFontSize ?? 12,
    testNameFontWeight: labProfile.testNameFontWeight || 'bold',
    resultValueFontWeight: labProfile.resultValueFontWeight || 'bold',
    unitFontWeight: readUnitFontWeight(labProfile),
    refRangeFontWeight: readRefRangeFontWeight(labProfile),
    printColorMode: readPrintColorMode(labProfile),
    receiptDisplayMode: readReceiptDisplayMode(labProfile),

    patientLayout: (labProfile.patientLayout as DesignerSnapshot['patientLayout']) || 'cards',
    tableStyle: ((labProfile as any).tableStyle as DesignerSnapshot['tableStyle']) || 'zebra',
    tableHeadStyle: labProfile.tableHeadStyle || 'gradient',
    tableColumns:
      labProfile.tableColumns && Array.isArray(labProfile.tableColumns) && labProfile.tableColumns.length > 0
        ? labProfile.tableColumns
        : DEFAULT_TABLE_COLUMNS,
    groupByCategory: labProfile.groupByCategory ?? false,
    groupingStyle: labProfile.groupingStyle || 'category',
    tableRowBorders: labProfile.tableRowBorders ?? false,
    tableZebraStriping: labProfile.tableZebraStriping ?? true,
    tableFullGrid: labProfile.tableFullGrid ?? false,
    tableRowSpacing: labProfile.tableRowSpacing || 'RELAXED',
    showRangeBar: labProfile.showRangeBar ?? false,
    printRangeScope: labProfile.printRangeScope || 'APPLICABLE_ONLY',

    enableWatermark: labProfile.enableWatermark ?? true,
    watermarkType:
      (labProfile.watermarkType as 'TEXT' | 'IMAGE' | 'EMBLEM') || (labProfile.watermarkImage ? 'IMAGE' : 'TEXT'),
    watermarkImage: labProfile.watermarkImage || '',
    watermarkText: labProfile.watermarkText || '',
    watermarkOpacity: labProfile.watermarkOpacity ?? 0.23,
    watermarkAngle: labProfile.watermarkAngle ?? -30,
    watermarkSize: labProfile.watermarkSize ?? 75,
    watermarkColor: labProfile.watermarkColor || '#0f172a',
    enableQrCode: labProfile.enableQrCode ?? false,
    qrCodePosition: labProfile.qrCodePosition || 'HEADER',
    qrCodeMode: ((labProfile as any).qrCodeMode as DesignerSnapshot['qrCodeMode']) || 'OFFLINE_CARD',
    showBarcode: Boolean((labProfile as any).showBarcode ?? false),
    barcodePosition: ((labProfile as any).barcodePosition as DesignerSnapshot['barcodePosition']) || 'HEADER',

    cbcLayoutTemplate: (labProfile as any).cbcLayoutTemplate || 'CLASSIC_5PART',
    showManualCbcHistograms: labProfile.showManualCbcHistograms === true,
    showPreviousResults: labProfile.showPreviousResults !== false,
    enableCbcDiagnosticReport: labProfile.enableCbcDiagnosticReport === true,
    enableSfaDiagnosticReport: labProfile.enableSfaDiagnosticReport === true,
    sfaReportTemplate: labProfile.sfaReportTemplate === 'CLASSIC_2PAGE' ? 'CLASSIC_2PAGE' : 'ADVANCED_3PAGE',
  };
}

/**
 * Exact authoritative server hydration snapshot (preserves all fallback behavior
 * from the original PaperDesignerV2 server sync).
 */
export function hydrateSnapshotFromServerProfile(
  labProfile: LabProfile,
  prev: DesignerSnapshot
): DesignerSnapshot {
  const rawHeaderStyle =
    labProfile.headerStyle ||
    (labProfile.reportTemplate ? TEMPLATE_TO_HEADER_STYLE_MAP[labProfile.reportTemplate] : undefined) ||
    'default';
  const mappedTemplateFromRaw = HEADER_STYLE_TO_TEMPLATE_MAP[rawHeaderStyle] || labProfile.reportTemplate || 'CLASSIC';
  const resolvedHeaderStyle = TEMPLATE_TO_HEADER_STYLE_MAP[mappedTemplateFromRaw] || rawHeaderStyle;
  const syncedTemplate = HEADER_STYLE_TO_TEMPLATE_MAP[resolvedHeaderStyle] || mappedTemplateFromRaw || 'CLASSIC';

  const hydratedWatermarkEnabled =
    labProfile.enableWatermark !== undefined
      ? Boolean(labProfile.enableWatermark)
      : Boolean((labProfile as any).watermarkEnabled);

  const isZebraSaved = Boolean(labProfile.tableZebraStriping || (labProfile as any).tableStyle === 'zebra');
  const validCbcIds = new Set(CBC_LAYOUT_TEMPLATES_LIST.map((x) => x.id));
  const savedCbcTpl = (labProfile as any).cbcLayoutTemplate;
  const resolvedCbcTpl = savedCbcTpl
    ? validCbcIds.has(savedCbcTpl)
      ? savedCbcTpl
      : 'SWELAB_3PART'
    : prev.cbcLayoutTemplate;

  return {
    labName: labProfile.labName || '',
    labNameEn: labProfile.labNameEn || '',
    labSubtitle: labProfile.labSubtitle || '',
    labTagline: labProfile.labTagline || '',
    supervisors: resolveLabSupervisors(labProfile),
    labLicense: stripPlaceholderLicense(labProfile.labLicense),
    accreditationBadge: typeof labProfile.accreditationBadge === 'string' ? labProfile.accreditationBadge : '',
    phone: labProfile.phone || '',
    whatsappNumber: labProfile.whatsappNumber || '',
    address: labProfile.address || '',
    workingHours: labProfile.workingHours || '',
    currency: labProfile.currency || 'د.ع',
    reportFooter: typeof labProfile.reportFooter === 'string' ? labProfile.reportFooter : '',

    headerStyle: resolvedHeaderStyle,
    reportTemplate: syncedTemplate,
    headerMode: (labProfile.headerMode as 'DIGITAL' | 'PREPRINTED') || prev.headerMode,
    customLetterheadUrl:
      labProfile.customLetterheadUrl !== undefined ? labProfile.customLetterheadUrl || '' : prev.customLetterheadUrl,
    useLetterheadBackground:
      labProfile.useLetterheadBackground !== undefined
        ? Boolean(labProfile.useLetterheadBackground)
        : prev.useLetterheadBackground,
    letterheadMode: (labProfile.letterheadMode as 'PREPRINTED' | 'DIGITAL_BACKGROUND') || prev.letterheadMode,
    headerPaddingY: labProfile.headerPaddingY !== undefined ? labProfile.headerPaddingY : prev.headerPaddingY,

    primaryColor: labProfile.primaryColor || prev.primaryColor,
    secondaryColor: labProfile.secondaryColor || prev.secondaryColor,
    formBgColor: labProfile.formBgColor || '#ffffff',
    headerBgColor: labProfile.headerBgColor || labProfile.primaryColor || '#0284c7',
    headerTextColor: labProfile.headerTextColor || '#ffffff',
    textColor: labProfile.textColor || '#0f172a',
    borderColor: labProfile.borderColor || '#e2e8f0',

    logoUrl: labProfile.logoUrl || '',
    logoSource: labProfile.logoSource || (labProfile.logoUrl ? 'upload' : 'library'),
    emblemId: labProfile.emblemId || 'dna_orb_crest',
    emblemColorMode: labProfile.emblemColorMode || 'auto',
    monogramText: labProfile.monogramText || 'LB',
    logoFrame: labProfile.logoFrame || 'auto',
    logoWidthMm: labProfile.logoWidthMm ?? null,
    logoAlign: labProfile.logoAlign ?? null,
    logoOffsetXMm: labProfile.logoOffsetXMm ?? null,
    logoOffsetYMm: labProfile.logoOffsetYMm ?? null,
    headerMotif: labProfile.headerMotif || 'ecg',
    motifOpacity: labProfile.motifOpacity ?? 22,
    showEdgeArt: labProfile.showEdgeArt ?? true,
    labEmblem: labProfile.labEmblem || prev.labEmblem,
    emblemPlacement: labProfile.emblemPlacement || prev.emblemPlacement,
    sideOrnamentStyle:
      (labProfile as any).sideOrnamentStyle !== undefined
        ? readSideOrnamentStyle(labProfile)
        : prev.sideOrnamentStyle,
    sideOrnamentColor:
      (labProfile as any).sideOrnamentColor !== undefined
        ? readSideOrnamentColor(labProfile)
        : prev.sideOrnamentColor,
    sideOrnamentWidthPx:
      (labProfile as any).sideOrnamentWidthPx !== undefined
        ? readSideOrnamentWidthPx(labProfile)
        : prev.sideOrnamentWidthPx,
    supervisorsLayout:
      (labProfile as any).supervisorsLayout !== undefined
        ? normalizeSupervisorsLayout((labProfile as any).supervisorsLayout)
        : prev.supervisorsLayout,
    a5Overrides:
      (labProfile as any).a5Overrides !== undefined
        ? normalizeA5Overrides((labProfile as any).a5Overrides)
        : prev.a5Overrides,
    appearancePackBaseline:
      (labProfile as any).appearancePackBaseline !== undefined
        ? sanitizeAppearanceBaselineRecord((labProfile as any).appearancePackBaseline)
        : prev.appearancePackBaseline,

    paperSize: labProfile.paperSize === 'A5' || labProfile.paperSize === 'A4' ? labProfile.paperSize : prev.paperSize,
    topMarginMm: labProfile.topMarginMm ?? 6,
    bottomMarginMm: labProfile.bottomMarginMm ?? 5,
    leftMarginMm: labProfile.leftMarginMm ?? 3,
    rightMarginMm: labProfile.rightMarginMm ?? 3,

    showLabName: labProfile.showLabName ?? true,
    showLabNameEn: labProfile.showLabNameEn ?? true,
    showLabSubtitle: labProfile.showLabSubtitle ?? true,
    showTagline: labProfile.showTagline ?? true,
    showLabLicense: labProfile.showLabLicense ?? true,
    showContactInfo: labProfile.showContactInfo ?? true,
    showDoctorInfo: labProfile.showDoctorInfo ?? true,
    showPatientBox: labProfile.showPatientBox ?? true,
    showReportBorder: labProfile.showReportBorder ?? false,
    showFooter: labProfile.showFooter ?? false,
    showFooterSignature: labProfile.showFooterSignature ?? false,

    contactPlacement: labProfile.contactPlacement,
    footerContactStyle: labProfile.footerContactStyle || 'ribbon',
    contactFontSize: labProfile.contactFontSize ?? 12.5,
    showAddress: labProfile.showAddress ?? true,
    showPhone: labProfile.showPhone ?? true,
    showWhatsapp: labProfile.showWhatsapp ?? true,
    showWorkingHours: labProfile.showWorkingHours ?? true,
    ownerPlacement: labProfile.ownerPlacement,
    ownerAlign: labProfile.ownerAlign || 'right',
    ownerCardStyle: labProfile.ownerCardStyle || 'signature_card',
    showSignLine: labProfile.showSignLine ?? true,
    showStamp: labProfile.showStamp ?? true,
    customStampUrl: labProfile.customStampUrl || '',

    labNameFontSize: labProfile.labNameFontSize ?? 30,
    labNameColor: labProfile.labNameColor || labProfile.primaryColor || '#1e3a8a',
    labNameAlignment: labProfile.labNameAlignment || 'RIGHT',
    labNameStyle: labProfile.labNameStyle || 'BOLD',

    fontFamily: labProfile.fontFamily || prev.fontFamily,
    headerFontFamily: labProfile.headerFontFamily || 'SAME',
    fontSize: (labProfile.fontSize as 'SMALL' | 'MEDIUM' | 'LARGE') || prev.fontSize,
    reportTitleFontSize: labProfile.reportTitleFontSize ?? 20,
    testNameFontSize: labProfile.testNameFontSize ?? 14,
    resultValueFontSize: labProfile.resultValueFontSize ?? 14.5,
    unitFontSize: labProfile.unitFontSize ?? 13,
    refRangeFontSize: labProfile.refRangeFontSize ?? 13,
    specialFormFontSize: labProfile.specialFormFontSize ?? labProfile.print_special_form_font_size ?? 14,
    specialFormLineSpacingPct:
      (labProfile as Record<string, any>).specialFormLineSpacingPct !== undefined
        ? readSpecialFormLineSpacingPct(labProfile)
        : prev.specialFormLineSpacingPct,
    patientNameFontSize: labProfile.patientNameFontSize ?? 16,
    patientInfoFontSize: labProfile.patientInfoFontSize ?? 12,
    testNameFontWeight: labProfile.testNameFontWeight || prev.testNameFontWeight,
    resultValueFontWeight: labProfile.resultValueFontWeight || prev.resultValueFontWeight,
    unitFontWeight:
      (labProfile as Record<string, any>).unitFontWeight !== undefined
        ? readUnitFontWeight(labProfile)
        : prev.unitFontWeight,
    refRangeFontWeight:
      (labProfile as Record<string, any>).refRangeFontWeight !== undefined
        ? readRefRangeFontWeight(labProfile)
        : prev.refRangeFontWeight,
    printColorMode:
      (labProfile as Record<string, any>).printColorMode !== undefined
        ? readPrintColorMode(labProfile)
        : prev.printColorMode,
    receiptDisplayMode:
      (labProfile as Record<string, any>).receiptDisplayMode !== undefined
        ? readReceiptDisplayMode(labProfile)
        : prev.receiptDisplayMode,

    patientLayout: (labProfile.patientLayout as DesignerSnapshot['patientLayout']) || prev.patientLayout,
    tableStyle: (labProfile as any).tableStyle
      ? ((labProfile as any).tableStyle as DesignerSnapshot['tableStyle'])
      : isZebraSaved
        ? 'zebra'
        : prev.tableStyle,
    tableHeadStyle: labProfile.tableHeadStyle || 'gradient',
    tableColumns:
      labProfile.tableColumns && Array.isArray(labProfile.tableColumns) && labProfile.tableColumns.length > 0
        ? labProfile.tableColumns
        : prev.tableColumns,
    groupByCategory: labProfile.groupByCategory ?? false,
    groupingStyle: labProfile.groupingStyle || 'category',
    tableRowBorders: labProfile.tableRowBorders ?? false,
    tableZebraStriping: isZebraSaved,
    tableFullGrid: labProfile.tableFullGrid ?? false,
    tableRowSpacing: labProfile.tableRowSpacing || prev.tableRowSpacing,
    showRangeBar: labProfile.showRangeBar !== undefined ? labProfile.showRangeBar : prev.showRangeBar,
    printRangeScope: labProfile.printRangeScope || prev.printRangeScope,

    enableWatermark: hydratedWatermarkEnabled,
    watermarkType:
      (labProfile.watermarkType as 'TEXT' | 'IMAGE' | 'EMBLEM') || (labProfile.watermarkImage ? 'IMAGE' : 'TEXT'),
    watermarkImage: labProfile.watermarkImage || '',
    watermarkText: labProfile.watermarkText || '',
    watermarkOpacity: labProfile.watermarkOpacity ?? 0.08,
    watermarkAngle: labProfile.watermarkAngle ?? -30,
    watermarkSize: labProfile.watermarkSize ?? 46,
    watermarkColor: labProfile.watermarkColor || '#0f172a',
    enableQrCode: labProfile.enableQrCode ?? true,
    qrCodePosition: labProfile.qrCodePosition || prev.qrCodePosition,
    qrCodeMode: ((labProfile as any).qrCodeMode as DesignerSnapshot['qrCodeMode']) || prev.qrCodeMode,
    showBarcode: (labProfile as any).showBarcode !== undefined ? Boolean((labProfile as any).showBarcode) : prev.showBarcode,
    barcodePosition: ((labProfile as any).barcodePosition as DesignerSnapshot['barcodePosition']) || prev.barcodePosition,

    cbcLayoutTemplate: resolvedCbcTpl,
    showManualCbcHistograms: labProfile.showManualCbcHistograms === true,
    showPreviousResults: labProfile.showPreviousResults !== false,
    enableCbcDiagnosticReport: labProfile.enableCbcDiagnosticReport === true,
    enableSfaDiagnosticReport: labProfile.enableSfaDiagnosticReport === true,
    sfaReportTemplate: labProfile.sfaReportTemplate === 'CLASSIC_2PAGE' ? 'CLASSIC_2PAGE' : 'ADVANCED_3PAGE',
  };
}

export function snapshotToSettingsPayload(s: DesignerSnapshot): Record<string, any> {
  const cleanedSupervisors = normalizeSupervisorsList(s.supervisors);
  return {
    labName: s.labName,
    labSubtitle: s.labSubtitle,
    doctorName: cleanedSupervisors.length > 0 ? cleanedSupervisors[0].name : '',
    doctorTitle: cleanedSupervisors.length > 0 ? cleanedSupervisors[0].title : '',
    supervisors: cleanedSupervisors,
    labLicense: stripPlaceholderLicense(s.labLicense),
    whatsappNumber: s.whatsappNumber,
    currency: s.currency,
    address: s.address,
    phone: s.phone,
    reportFooter: s.reportFooter,
    accreditationBadge: s.accreditationBadge,
    reportTemplate: HEADER_STYLE_TO_TEMPLATE_MAP[s.headerStyle] || s.reportTemplate,
    headerMode: s.headerMode,
    paperSize: s.paperSize,
    topMarginMm: Number(s.topMarginMm),
    bottomMarginMm: Number(s.bottomMarginMm),
    leftMarginMm: Number(s.leftMarginMm),
    rightMarginMm: Number(s.rightMarginMm),
    primaryColor: s.primaryColor,
    logoUrl: s.logoUrl || '',
    logoWidthMm: s.logoWidthMm,
    logoAlign: s.logoAlign,
    logoOffsetXMm: s.logoOffsetXMm,
    logoOffsetYMm: s.logoOffsetYMm,

    // 8 Element Switches
    showLabName: s.showLabName,
    showLabSubtitle: s.showLabSubtitle,
    showContactInfo: s.showContactInfo,
    showDoctorInfo: s.showDoctorInfo,
    showPatientBox: s.showPatientBox,
    showReportBorder: s.showReportBorder,
    showFooter: s.showFooter,
    showFooterSignature: s.showFooterSignature,

    // QR Code & 1D Barcode
    enableQrCode: s.enableQrCode,
    qrCodePosition: s.qrCodePosition,
    qrCodeMode: s.qrCodeMode,
    showBarcode: s.showBarcode,
    barcodePosition: s.barcodePosition,

    // Watermark
    enableWatermark: s.enableWatermark,
    watermarkType: s.watermarkType,
    watermarkImage: s.watermarkImage || '',
    watermarkText: s.watermarkText.trim(),
    watermarkOpacity: Number(s.watermarkOpacity),
    watermarkAngle: Number(s.watermarkAngle),
    watermarkSize: Number(s.watermarkSize),
    watermarkColor: s.watermarkColor,

    // Header Typography
    labNameFontSize: Number(s.labNameFontSize),
    labNameColor: s.labNameColor,
    labNameAlignment: s.labNameAlignment,
    labNameStyle: s.labNameStyle,

    // Visual Design
    formBgColor: s.formBgColor,
    headerBgColor: s.headerBgColor,
    headerTextColor: s.headerTextColor,
    textColor: s.textColor,
    borderColor: s.borderColor,
    fontFamily: s.fontFamily,
    headerFontFamily: s.headerFontFamily && s.headerFontFamily !== 'SAME' ? s.headerFontFamily : '',
    fontSize: s.fontSize,
    reportTitleFontSize: Number(s.reportTitleFontSize),
    testNameFontSize: Number(s.testNameFontSize),
    resultValueFontSize: Number(s.resultValueFontSize),
    unitFontSize: Number(s.unitFontSize),
    refRangeFontSize: Number(s.refRangeFontSize),
    specialFormFontSize: Number(s.specialFormFontSize),
    print_special_form_font_size: Number(s.specialFormFontSize),
    specialFormLineSpacingPct: Math.min(150, Math.max(80, Math.round(Number(s.specialFormLineSpacingPct) || 100))),
    patientNameFontSize: Number(s.patientNameFontSize),
    patientInfoFontSize: Number(s.patientInfoFontSize),
    testNameFontWeight: s.testNameFontWeight,
    resultValueFontWeight: s.resultValueFontWeight,
    unitFontWeight: s.unitFontWeight,
    refRangeFontWeight: s.refRangeFontWeight,
    printColorMode: s.printColorMode,
    receiptDisplayMode: s.receiptDisplayMode,

    // Results & Columns Layout
    tableColumns: s.tableColumns,
    groupByCategory: s.groupByCategory,
    groupingStyle: s.groupingStyle,
    tableRowBorders: s.tableRowBorders,
    tableZebraStriping: s.tableZebraStriping,
    tableRowSpacing: s.tableRowSpacing,
    printRangeScope: s.printRangeScope,

    // Flexible Clinical Architecture & Lego Block Extensions
    labEmblem: s.labEmblem,
    emblemPlacement: s.emblemPlacement,
    secondaryColor: s.secondaryColor,
    showRangeBar: s.showRangeBar,
    patientLayout: s.patientLayout,
    headerStyle: s.headerStyle,
    tableStyle: s.tableStyle,
    cbcLayoutTemplate: s.cbcLayoutTemplate,
    showManualCbcHistograms: s.showManualCbcHistograms,
    customLetterheadUrl: s.customLetterheadUrl,
    useLetterheadBackground: s.useLetterheadBackground,
    letterheadMode: s.letterheadMode,
    headerPaddingY: Number(s.headerPaddingY),

    // Atelier Pro Optional Extensions
    labNameEn: s.labNameEn,
    labTagline: s.labTagline,
    workingHours: s.workingHours,
    showLabNameEn: s.showLabNameEn,
    showTagline: s.showTagline,
    showLabLicense: s.showLabLicense,
    showEdgeArt: s.showEdgeArt,
    sideOrnamentStyle: s.sideOrnamentStyle,
    sideOrnamentColor: s.sideOrnamentColor,
    sideOrnamentWidthPx: Math.round(Number(s.sideOrnamentWidthPx) || 18),
    supervisorsLayout: normalizeSupervisorsLayout(s.supervisorsLayout),
    a5Overrides: s.a5Overrides ?? null,
    appearancePackBaseline: s.appearancePackBaseline ?? null,
    logoSource: s.logoSource,
    emblemId: s.emblemId,
    emblemColorMode: s.emblemColorMode,
    monogramText: s.monogramText,
    logoFrame: s.logoFrame,
    headerMotif: s.headerMotif,
    motifOpacity: Number(s.motifOpacity),
    ...(s.contactPlacement !== undefined ? { contactPlacement: s.contactPlacement } : {}),
    footerContactStyle: s.footerContactStyle,
    contactFontSize: Number(s.contactFontSize),
    showAddress: s.showAddress,
    showPhone: s.showPhone,
    showWhatsapp: s.showWhatsapp,
    showWorkingHours: s.showWorkingHours,
    ...(s.ownerPlacement !== undefined ? { ownerPlacement: s.ownerPlacement } : {}),
    ownerAlign: s.ownerAlign,
    ownerCardStyle: s.ownerCardStyle,
    showSignLine: s.showSignLine,
    showStamp: s.showStamp,
    customStampUrl: s.customStampUrl,
    tableHeadStyle: s.tableHeadStyle,
    tableFullGrid: s.tableFullGrid,

    // Clinical Report Options (unified from /settings header)
    showPreviousResults: s.showPreviousResults,
    enableCbcDiagnosticReport: s.enableCbcDiagnosticReport,
    enableSfaDiagnosticReport: s.enableSfaDiagnosticReport,
    sfaReportTemplate: s.sfaReportTemplate,
  };
}

export function buildResetDesignSnapshot(current: DesignerSnapshot): DesignerSnapshot {
  return {
    ...current,
    headerStyle: 'sana_editorial_sweep',
    reportTemplate: HEADER_STYLE_TO_TEMPLATE_MAP['sana_editorial_sweep'] || 'SANA_EDITORIAL_SWEEP',
    headerMode: 'DIGITAL',
    useLetterheadBackground: false,
    letterheadMode: 'DIGITAL_BACKGROUND',
    headerPaddingY: 6,
    primaryColor: '#1e3a8a',
    secondaryColor: '#3b82f6',
    formBgColor: '#ffffff',
    headerBgColor: '#1e3a8a',
    headerTextColor: '#ffffff',
    textColor: '#0f172a',
    borderColor: '#e2e8f0',
    labNameColor: '#1e3a8a',
    labNameFontSize: 30,
    labNameAlignment: 'RIGHT',
    labNameStyle: 'BOLD',
    logoSource: current.logoUrl ? 'upload' : 'library',
    emblemId: 'dna_orb_crest',
    emblemColorMode: 'auto',
    logoFrame: 'auto',
    headerMotif: 'ecg',
    motifOpacity: 22,
    paperSize: 'A4',
    topMarginMm: 6,
    bottomMarginMm: 5,
    rightMarginMm: 3,
    leftMarginMm: 3,
    showLabName: true,
    showLabNameEn: true,
    showLabSubtitle: true,
    showTagline: true,
    showLabLicense: true,
    showContactInfo: true,
    showDoctorInfo: true,
    showPatientBox: true,
    showReportBorder: false,
    showFooter: false,
    showFooterSignature: false,
    showEdgeArt: true,
    sideOrnamentStyle: 'none',
    sideOrnamentColor: '#1e3a8a',
    sideOrnamentWidthPx: 18,
    supervisorsLayout: { ...DEFAULT_SUPERVISORS_LAYOUT },
    a5Overrides: undefined,
    appearancePackBaseline: undefined,
    contactPlacement: 'footer',
    footerContactStyle: 'ribbon',
    contactFontSize: 12.5,
    ownerPlacement: 'header',
    ownerAlign: 'right',
    ownerCardStyle: 'signature_card',
    patientLayout: 'cards',
    tableStyle: 'zebra',
    tableHeadStyle: 'gradient',
    tableColumns: DEFAULT_TABLE_COLUMNS,
    groupByCategory: false,
    groupingStyle: 'category',
    tableRowBorders: false,
    tableZebraStriping: true,
    tableFullGrid: false,
    tableRowSpacing: 'RELAXED',
    showRangeBar: false,
    printRangeScope: 'APPLICABLE_ONLY',
    fontFamily: 'Alexandria',
    headerFontFamily: 'Alexandria',
    fontSize: 'LARGE',
    testNameFontSize: 14,
    resultValueFontSize: 14.5,
    unitFontSize: 13,
    refRangeFontSize: 13,
    specialFormFontSize: 14,
    specialFormLineSpacingPct: 100,
    patientNameFontSize: 16,
    patientInfoFontSize: 12,
    reportTitleFontSize: 20,
    testNameFontWeight: 'bold',
    resultValueFontWeight: 'bold',
    unitFontWeight: 'bold',
    refRangeFontWeight: 'bold',
    printColorMode: 'COLOR',
    receiptDisplayMode: 'DETAILED',
  };
}

export const SECURITY_CLINICAL_SETTING_KEYS = new Set<string>([
  'enableWatermark',
  'watermarkType',
  'watermarkImage',
  'watermarkText',
  'watermarkOpacity',
  'watermarkAngle',
  'watermarkSize',
  'watermarkColor',
  'enableQrCode',
  'qrCodePosition',
  'qrCodeMode',
  'showBarcode',
  'barcodePosition',
  'cbcLayoutTemplate',
  'showManualCbcHistograms',
  'showPreviousResults',
  'enableCbcDiagnosticReport',
  'enableSfaDiagnosticReport',
  'sfaReportTemplate',
  'currency',
]);

const SETTING_FIELD_LABELS_AR: Record<string, string> = {
  labName: 'اسم المختبر',
  labNameEn: 'اسم المختبر (إنكليزي)',
  labSubtitle: 'الوصف الفرعي',
  labTagline: 'الشعار اللفظي',
  supervisors: 'المشرفون والأطباء',
  doctorName: 'اسم المشرف الرئيسي',
  doctorTitle: 'اللقب العلمي',
  labLicense: 'رقم الإجازة',
  accreditationBadge: 'شارة الاعتماد',
  phone: 'رقم الهاتف',
  whatsappNumber: 'رقم الواتساب',
  address: 'العنوان',
  workingHours: 'ساعات العمل',
  currency: 'العملة',
  reportFooter: 'تذييل التقرير',
  headerStyle: 'نمط القالب',
  reportTemplate: 'القالب المعتمد',
  headerMode: 'نوع الترويسة',
  customLetterheadUrl: 'صورة الورق المروّس',
  useLetterheadBackground: 'خلفية الورق المروّس',
  letterheadMode: 'وضع الورق المروّس',
  headerPaddingY: 'حشوة الترويسة',
  primaryColor: 'اللون الأساسي',
  secondaryColor: 'اللون الثانوي',
  formBgColor: 'خلفية الورقة',
  headerBgColor: 'خلفية الترويسة',
  headerTextColor: 'لون نص الترويسة',
  labNameColor: 'لون اسم المختبر',
  labNameFontSize: 'حجم خط اسم المختبر',
  labNameAlignment: 'محاذاة اسم المختبر',
  labNameStyle: 'نمط وتأطير اسم المختبر',
  textColor: 'لون النص',
  borderColor: 'لون الحدود',
  logoUrl: 'الشعار',
  logoSource: 'مصدر الشعار',
  emblemId: 'الشعار المتجهي',
  emblemColorMode: 'لون الشعار المتجهي',
  monogramText: 'أحرف الشعار المختصر',
  logoFrame: 'إطار الشعار',
  logoWidthMm: 'عرض الشعار',
  logoAlign: 'موضع الشعار',
  logoOffsetXMm: 'إزاحة الشعار الأفقية',
  logoOffsetYMm: 'إزاحة الشعار العمودية',
  headerMotif: 'الزخرفة العلمية للترويسة',
  motifOpacity: 'شفافية الزخرفة',
  showEdgeArt: 'رسوم حواف الورقة',
  sideOrnamentStyle: 'نمط الزخرفة الجانبية',
  sideOrnamentColor: 'لون الزخرفة الجانبية',
  sideOrnamentWidthPx: 'عرض الزخرفة الجانبية',
  supervisorsLayout: 'توزيع المشرفين المتجاورين وأحجام الأسماء',
  a5Overrides: 'تعديلات مقاس A5',
  appearancePackBaseline: 'أصل حزمة المظهر المستوردة',
  labEmblem: 'رمز الزاوية الكلاسيكي',
  emblemPlacement: 'موضع رمز الزاوية',
  showLabName: 'إظهار اسم المختبر',
  showLabNameEn: 'إظهار الاسم الإنكليزي',
  showLabSubtitle: 'إظهار الوصف الفرعي',
  showTagline: 'إظهار الشعار اللفظي',
  showLabLicense: 'إظهار رقم الإجازة',
  showContactInfo: 'إظهار معلومات التواصل',
  showDoctorInfo: 'إظهار المشرفين والأطباء',
  showPatientBox: 'إظهار بطاقة المريض',
  showReportBorder: 'إطار الورقة',
  showFooter: 'إظهار تذييل التقرير',
  showFooterSignature: 'توقيع واعتماد التذييل',
  contactPlacement: 'موضع بيانات التواصل',
  footerContactStyle: 'نمط شريط التواصل السفلي',
  contactFontSize: 'حجم خط التواصل',
  showAddress: 'إظهار العنوان',
  showPhone: 'إظهار الهاتف',
  showWhatsapp: 'إظهار الواتساب',
  showWorkingHours: 'إظهار ساعات العمل',
  ownerPlacement: 'موضع بطاقة المشرف',
  ownerAlign: 'محاذاة بطاقة المشرف',
  ownerCardStyle: 'نمط بطاقة المشرف',
  showSignLine: 'خط التوقيع',
  showStamp: 'إظهار الختم',
  customStampUrl: 'صورة الختم المخصص',
  paperSize: 'حجم الورقة',
  topMarginMm: 'الهامش العلوي',
  bottomMarginMm: 'الهامش السفلي',
  leftMarginMm: 'الهامش الأيسر',
  rightMarginMm: 'الهامش الأيمن',
  fontFamily: 'الخط العربي',
  headerFontFamily: 'خط الترويسة',
  fontSize: 'مقياس الخط',
  reportTitleFontSize: 'حجم خط عنوان التقرير',
  testNameFontSize: 'حجم خط اسم الفحص',
  resultValueFontSize: 'حجم خط النتيجة',
  unitFontSize: 'حجم خط الوحدة',
  refRangeFontSize: 'حجم خط المدى الطبيعي',
  patientNameFontSize: 'حجم خط اسم المريض',
  patientInfoFontSize: 'حجم خط بيانات المريض',
  specialFormFontSize: 'حجم خط الفورمات الجاهزة',
  specialFormLineSpacingPct: 'تباعد أسطر الفورمات الجاهزة',
  testNameFontWeight: 'سُمك اسم الفحص',
  resultValueFontWeight: 'سُمك النتيجة',
  unitFontWeight: 'سُمك عمود الوحدة',
  refRangeFontWeight: 'سُمك عمود المدى الطبيعي',
  printColorMode: 'نمط لون الطباعة',
  receiptDisplayMode: 'تفاصيل وصل الضمان',
  groupByCategory: 'تجميع الفحوصات',
  groupingStyle: 'نمط التجميع',
  tableRowBorders: 'خطوط فواصل الصفوف',
  tableZebraStriping: 'تقليم صفوف الجدول',
  tableFullGrid: 'شبكة خلايا كاملة',
  showRangeBar: 'شريط مؤشر المعدل البصري',
  tableRowSpacing: 'كثافة الصفوف',
  tableStyle: 'نمط الجدول',
  tableHeadStyle: 'ترويسة الجدول',
  tableColumns: 'أعمدة الجدول',
  patientLayout: 'شكل بطاقة المريض',
  printRangeScope: 'نطاق المديات المرجعية',
  enableWatermark: 'العلامة المائية',
  watermarkType: 'نوع العلامة المائية',
  watermarkImage: 'صورة العلامة المائية',
  watermarkText: 'نص العلامة المائية',
  watermarkOpacity: 'شفافية العلامة المائية',
  watermarkAngle: 'زاوية العلامة المائية',
  watermarkSize: 'حجم العلامة المائية',
  watermarkColor: 'لون العلامة المائية',
  enableQrCode: 'رمز QR',
  qrCodePosition: 'موضع رمز QR',
  qrCodeMode: 'محتوى رمز QR',
  showBarcode: 'الباركود',
  barcodePosition: 'موضع الباركود',
  cbcLayoutTemplate: 'تصميم CBC',
  showManualCbcHistograms: 'مخططات CBC اليدوية',
  showPreviousResults: 'النتائج السابقة',
  enableCbcDiagnosticReport: 'التقرير التشخيصي لـ CBC',
  enableSfaDiagnosticReport: 'التقرير التشخيصي لـ S.F.A',
  sfaReportTemplate: 'قالب S.F.A',
};

function formatDiffValueAr(key: string, val: unknown): string {
  if (val === undefined || val === null || val === '') return 'فارغ';
  if (typeof val === 'boolean') return val ? 'مفعّل' : 'معطّل';
  if (key === 'printColorMode') return val === 'BW_ARROWS' ? 'أسود مع أسهم' : 'ملوّن';
  if (key === 'receiptDisplayMode') return val === 'TOTAL_ONLY' ? 'المجموع فقط' : 'تفصيلي';
  if (key === 'unitFontWeight' || key === 'refRangeFontWeight' || key === 'testNameFontWeight' || key === 'resultValueFontWeight') {
    return val === 'bold' ? 'عريض' : 'عادي';
  }
  if (key === 'specialFormLineSpacingPct') return `${val}%`;
  if (
    key === 'specialFormFontSize' ||
    key === 'testNameFontSize' ||
    key === 'resultValueFontSize' ||
    key === 'unitFontSize' ||
    key === 'refRangeFontSize' ||
    key === 'reportTitleFontSize' ||
    key === 'labNameFontSize' ||
    key === 'patientNameFontSize' ||
    key === 'patientInfoFontSize' ||
    key === 'contactFontSize'
  ) {
    return `${val}px`;
  }
  if (Array.isArray(val)) return `${val.length} عنصر`;
  if (typeof val === 'string' && val.startsWith('data:image/')) return 'صورة مرفوعة';
  if (typeof val === 'object' && val !== null) {
    const obj = val as Record<string, any>;
    if (key === 'supervisorsLayout') {
      const modeMap: Record<string, string> = {
        default: 'افتراضي',
        side_by_side: 'متجاوران',
        split_edges: 'متقابلان على الطرفين',
        two_columns: 'عمودان متساويان',
        stacked: 'عمودي متراص',
      };
      const modeLbl = modeMap[String(obj.mode || 'default')] || String(obj.mode || 'افتراضي');
      return `${modeLbl} (${obj.primaryNameFontSizePx ?? 14}/${obj.secondaryNameFontSizePx ?? 14}px)`;
    }
    if (key === 'a5Overrides') {
      const definedKeys = Object.keys(obj).filter((k) => obj[k] !== undefined && obj[k] !== null);
      return definedKeys.length > 0 ? `تخصيص A5 (${definedKeys.length} خاصية)` : 'فارغ';
    }
    if (key === 'appearancePackBaseline') {
      return String(obj.packNameAr || obj.packId || 'حزمة مظهر مستوردة').slice(0, 40);
    }
    const keysCount = Object.keys(obj).length;
    return keysCount > 0 ? `إعداد مركّب (${keysCount})` : 'فارغ';
  }
  return String(val).slice(0, 40);
}

export interface SettingsDiffResult {
  changedKeys: string[];
  patch: Record<string, any>;
  summaryItems: Array<{ key: string; labelAr: string; from: string; to: string }>;
}

export type DesignerCommitScope = 'appearance' | 'security' | 'all';
export type DesignerStepKey =
  | 'STEP1_TEMPLATE'
  | 'STEP2_IDENTITY'
  | 'STEP3_RESULTS'
  | 'STEP4_PAPER'
  | 'SECURITY_PANEL';

/**
 * Resolves the effective commit scope for the designer's primary Save button.
 *
 * When global Search (`isSearching`) is active, controls from BOTH the appearance tabs
 * and the security/clinical panel are rendered simultaneously without changing `activeStep`.
 * Similarly, quick presets or cards inside Security Panel can touch both scopes.
 * Always routing to `'all'` when both scopes have edits — and to whichever scope actually
 * has unsaved edits when only one is dirty — guarantees clicking Save commits every visible
 * change and clears `isAnyDirty` cleanly before leaving the designer.
 */
export function resolveDesignerPrimaryCommitScope(params: {
  activeStep: DesignerStepKey;
  isSearching: boolean;
  isAppearanceDirty: boolean;
  isSecurityDirty: boolean;
}): DesignerCommitScope {
  const { activeStep, isSearching, isAppearanceDirty, isSecurityDirty } = params;
  if (isAppearanceDirty && isSecurityDirty) {
    return 'all';
  }
  if (isSearching) {
    if (isSecurityDirty) return 'security';
    if (isAppearanceDirty) return 'appearance';
  }
  if (isSecurityDirty && !isAppearanceDirty) return 'security';
  if (isAppearanceDirty && !isSecurityDirty) return 'appearance';
  return activeStep === 'SECURITY_PANEL' ? 'security' : 'appearance';
}

/**
 * Computes a minimal patch containing ONLY fields modified between baseline and draft.
 * Scope 'appearance' excludes security/clinical settings; scope 'security' includes only security/clinical settings.
 */
export function computeDesignerSettingsDiff(
  baseline: DesignerSnapshot,
  draft: DesignerSnapshot,
  scope: DesignerCommitScope = 'all'
): SettingsDiffResult {
  const basePayload = snapshotToSettingsPayload(baseline);
  const draftPayload = snapshotToSettingsPayload(draft);
  const allKeys = new Set([...Object.keys(basePayload), ...Object.keys(draftPayload)]);
  const changedKeys: string[] = [];
  const patch: Record<string, any> = {};
  const summaryItems: Array<{ key: string; labelAr: string; from: string; to: string }> = [];

  for (const key of Array.from(allKeys)) {
    const isSecurityKey = SECURITY_CLINICAL_SETTING_KEYS.has(key);
    if (scope === 'appearance' && isSecurityKey) continue;
    if (scope === 'security' && !isSecurityKey) continue;

    const a = basePayload[key];
    const b = draftPayload[key];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;

    changedKeys.push(key);
    patch[key] = b;

    if (key === 'print_special_form_font_size') continue; // alias of specialFormFontSize
    summaryItems.push({
      key,
      labelAr: SETTING_FIELD_LABELS_AR[key] || key,
      from: formatDiffValueAr(key, a),
      to: formatDiffValueAr(key, b),
    });
  }

  return { changedKeys, patch, summaryItems };
}

export interface SpecialFormOverflowRisk {
  level: 'ok' | 'warn' | 'block';
  message: string | null;
}

/**
 * Evaluates whether the current specialized form font size + line spacing
 * risks overflowing or splitting single-page forms on the selected paper size.
 */
export function assessSpecialFormOverflowRisk(params: {
  paperSize: 'A4' | 'A5';
  specialFormFontSize: number;
  specialFormLineSpacingPct: number;
  previewPageCount?: number;
  simulationMode?: string;
}): SpecialFormOverflowRisk {
  const { paperSize, specialFormFontSize, specialFormLineSpacingPct, previewPageCount = 1, simulationMode } = params;
  const fs = Number(specialFormFontSize) || 14;
  const ls = Number(specialFormLineSpacingPct) || 100;
  const isSpecialSim = simulationMode === 'urinalysis' || simulationMode === 'cbc';

  if (paperSize === 'A5' && ((fs >= 16 && ls >= 125) || fs >= 17.5 || ls >= 145)) {
    return {
      level: 'block',
      message: `تنبيه امتداد الورقة (A5): الحجم ${fs}px مع التباعد ${ls}% يتجاوز سعة الصفحة الواحدة للفورمات الجاهزة (مثل CBC وS.F.A وG.U.E) وسيقسمها إلى ${Math.max(2, previewPageCount)} صفحات أو أكثر.`,
    };
  }
  if (paperSize === 'A4' && fs >= 17 && ls >= 135) {
    return {
      level: 'block',
      message: `تنبيه امتداد الورقة (A4): الحجم ${fs}px مع التباعد ${ls}% يؤدي إلى زيادة عدد صفحات الفورمات الجاهزة إلى ${Math.max(2, previewPageCount)} صفحات.`,
    };
  }
  if (isSpecialSim && previewPageCount > 1) {
    return {
      level: 'warn',
      message: `تنبيه: الإعداد الحالي (${fs}px / ${ls}%) قسّم الفورمة الجاهزة إلى ${previewPageCount} صفحات على ورق ${paperSize}.`,
    };
  }
  return { level: 'ok', message: null };
}

export function mergeImportedSnapshot(raw: unknown, current: DesignerSnapshot): DesignerSnapshot | null {
  const safeLegacy = importLegacyAppearanceJsonSafely(raw);
  if (!safeLegacy.ok || !safeLegacy.pack) return null;
  const { patch } = buildAppearanceApplyPatch(safeLegacy.pack, HEADER_STYLE_TO_TEMPLATE_MAP);
  return {
    ...current,
    ...patch,
  };
}

export function compressImageFileToDataUrl(file: File, maxDim: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('فشل قراءة ملف الصورة'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('ملف صورة غير صالح'));
        return;
      }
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
}
