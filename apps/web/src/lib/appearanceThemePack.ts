/**
 * Path 1: Appearance-Only Flexible Theme JSON Pack Engine (`labryo.appearance.v1`)
 *
 * Pure, zero-Node-dependency module shared across browser UI, SQLite settings sanitization,
 * and server-side HTML/PDF print hooks.
 *
 * Security & Scope Guarantees:
 * - Strictly appearance-only: NEVER accepts or exports lab identity, logos/images, URLs, or PHI.
 * - Rejects HTML/SVG/JS/CSS code injection, external URLs, `data:` URIs, and prototype pollution.
 * - Preserves an immutable imported baseline (`appearancePackBaseline`) so the lab can freely edit
 *   colors/fonts/supervisor sizes locally and restore back to the imported theme without touching identity.
 * - Returns empty/null from print helpers when unset so legacy/existing templates remain byte-identical.
 */

export const APPEARANCE_PACK_TYPE = 'labryo.appearance.v1' as const;
export const APPEARANCE_PACK_SCHEMA_VERSION = 1 as const;
export const MAX_APPEARANCE_PACK_BYTES = 48 * 1024;

export type SideOrnamentStyle =
  | 'none'
  | 'classic_vine'
  | 'geometric_strip'
  | 'double_rule'
  | 'clinical_dots';

export type SupervisorsLayoutMode =
  | 'default'
  | 'side_by_side'
  | 'split_edges'
  | 'two_columns'
  | 'stacked';

export type SupervisorsLayoutPlacement = 'inherit' | 'header' | 'footer' | 'both' | 'none';

export type SupervisorsLayoutDistribution =
  | 'space_between'
  | 'even_columns'
  | 'center_pair'
  | 'compact';

export interface SupervisorsLayoutConfig {
  mode: SupervisorsLayoutMode;
  placement: SupervisorsLayoutPlacement;
  primaryNameFontSizePx: number;
  secondaryNameFontSizePx: number;
  titleFontSizePx: number;
  distribution: SupervisorsLayoutDistribution;
  gapPx: number;
  showDivider: boolean;
  alignment: 'center' | 'right' | 'left';
}

export interface AppearanceA5Overrides {
  topMarginMm?: number;
  bottomMarginMm?: number;
  leftMarginMm?: number;
  rightMarginMm?: number;
  headerPaddingY?: number;
  labNameFontSize?: number;
  primaryNameFontSizePx?: number;
  secondaryNameFontSizePx?: number;
  sideOrnamentWidthPx?: number;
}

export interface AppearancePackMeta {
  packId: string;
  nameAr: string;
  nameEn?: string;
  description?: string;
  version: number;
}

export interface AppearancePackPayload {
  headerStyle?: string;
  headerPaddingY?: number;
  paperSize?: 'A4' | 'A5';
  topMarginMm?: number;
  bottomMarginMm?: number;
  leftMarginMm?: number;
  rightMarginMm?: number;

  primaryColor?: string;
  secondaryColor?: string;
  formBgColor?: string;
  headerBgColor?: string;
  headerTextColor?: string;
  textColor?: string;
  borderColor?: string;
  labNameColor?: string;
  labNameFontSize?: number;
  labNameAlignment?: 'RIGHT' | 'CENTER' | 'LEFT';
  labNameStyle?: 'DEFAULT' | 'BOLD' | 'MODERN_BADGE' | 'ELEGANT_BORDER';

  fontFamily?: string;
  headerFontFamily?: string;
  fontSize?: 'SMALL' | 'MEDIUM' | 'LARGE';
  reportTitleFontSize?: number;
  testNameFontSize?: number;
  resultValueFontSize?: number;
  unitFontSize?: number;
  refRangeFontSize?: number;
  specialFormFontSize?: number;
  specialFormLineSpacingPct?: number;
  patientNameFontSize?: number;
  patientInfoFontSize?: number;
  testNameFontWeight?: 'normal' | 'bold';
  resultValueFontWeight?: 'normal' | 'bold';
  unitFontWeight?: 'normal' | 'bold';
  refRangeFontWeight?: 'normal' | 'bold';
  printColorMode?: 'COLOR' | 'BW_ARROWS';

  headerMotif?: 'dna' | 'hex' | 'ecg' | 'rings' | 'dots' | 'none';
  motifOpacity?: number;
  showEdgeArt?: boolean;
  labEmblem?: 'microscope' | 'tubes' | 'dna' | 'badge' | 'blood' | 'none';
  emblemPlacement?: 'header_corner' | 'with_logo' | 'watermark' | 'both';
  emblemColorMode?: 'auto' | 'brand' | 'gold' | 'white' | 'mono';
  logoFrame?: 'auto' | 'none' | 'white_badge' | 'frosted' | 'circle' | 'shield';
  logoAlign?: 'left' | 'center' | 'right' | null;
  logoWidthMm?: number | null;

  sideOrnamentStyle?: SideOrnamentStyle;
  sideOrnamentColor?: string;
  sideOrnamentWidthPx?: number;

  showLabName?: boolean;
  showLabNameEn?: boolean;
  showLabSubtitle?: boolean;
  showTagline?: boolean;
  showLabLicense?: boolean;
  showContactInfo?: boolean;
  showDoctorInfo?: boolean;
  showPatientBox?: boolean;
  showReportBorder?: boolean;
  showFooter?: boolean;
  showFooterSignature?: boolean;

  contactPlacement?: 'header' | 'footer' | 'both' | 'none';
  footerContactStyle?: 'editorial_sweep' | 'ribbon' | 'framed' | 'minimal';
  contactFontSize?: number;
  showAddress?: boolean;
  showPhone?: boolean;
  showWhatsapp?: boolean;
  showWorkingHours?: boolean;

  ownerPlacement?: 'header' | 'footer' | 'both' | 'none';
  ownerAlign?: 'right' | 'center' | 'left';
  ownerCardStyle?: 'editorial_clean' | 'signature_card' | 'double_frame' | 'classic_clean';
  showSignLine?: boolean;
  showStamp?: boolean;

  patientLayout?: 'grid' | 'cards' | 'compact' | 'classic_box' | 'editorial_ribbon';
  tableStyle?: 'zebra' | 'grid' | 'clean_lines' | 'compact';
  tableHeadStyle?: 'editorial_tint' | 'gradient' | 'journal_rules' | 'solid_dark';
  groupByCategory?: boolean;
  groupingStyle?: 'category' | 'specialty';
  tableRowBorders?: boolean;
  tableZebraStriping?: boolean;
  tableFullGrid?: boolean;
  tableRowSpacing?: 'COMPACT' | 'COMFORTABLE' | 'RELAXED';
  showRangeBar?: boolean;
  printRangeScope?: 'ALL' | 'APPLICABLE_ONLY';

  supervisorsLayout?: Partial<SupervisorsLayoutConfig>;
  a5Overrides?: AppearanceA5Overrides;
}

export interface AppearanceThemePack {
  packType: typeof APPEARANCE_PACK_TYPE;
  schemaVersion: typeof APPEARANCE_PACK_SCHEMA_VERSION;
  meta: AppearancePackMeta;
  appearance: AppearancePackPayload;
}

export interface AppearancePackBaselineRecord {
  packId: string;
  nameAr: string;
  nameEn?: string;
  version: number;
  importedAt: string;
  fingerprint: string;
  appearance: AppearancePackPayload;
}

export interface AppearancePackValidationResult {
  ok: boolean;
  pack?: AppearanceThemePack;
  errors: string[];
  warnings: string[];
}

export interface LegacyAppearanceImportResult {
  ok: boolean;
  pack?: AppearanceThemePack;
  strippedIdentityKeys: string[];
  ignoredUnknownKeys: string[];
  errors: string[];
  warnings: string[];
}

export interface AppearancePackConflictItem {
  key: string;
  labelAr: string;
  from: string;
  to: string;
}

export interface AppearancePackConflictReport {
  changes: AppearancePackConflictItem[];
  warnings: string[];
  preservedIdentityLabelsAr: string[];
  replacesExistingBaseline: boolean;
  existingBaselineNameAr?: string;
}

export const DEFAULT_SUPERVISORS_LAYOUT: SupervisorsLayoutConfig = {
  mode: 'default',
  placement: 'inherit',
  primaryNameFontSizePx: 14,
  secondaryNameFontSizePx: 14,
  titleFontSizePx: 11,
  distribution: 'space_between',
  gapPx: 20,
  showDivider: false,
  alignment: 'center',
};

export const ALLOWED_BUILT_IN_FONTS = new Set<string>([
  'Alexandria',
  'Cairo',
  'Tajawal',
  'Almarai',
  'IBM Plex Sans Arabic',
  'Noto Kufi Arabic',
  'Readex Pro',
  'Changa',
  'Rubik',
  'Amiri',
  'Inter',
  'Segoe UI',
  'Arial',
]);

export const ALLOWED_HEADER_STYLES = new Set<string>([
  'sana_editorial_sweep',
  'swiss_vertical_spine',
  'royal_guilloche_crest',
  'bio_hex_molecular',
  'organic_liquid_wave',
  'diplomatic_bilingual',
  'cardio_ecg_horizon',
  'architect_diagonal_fold',
  'mayo_hospital_journal',
  'floating_glass_canopy',
  'corner_arc_minimal',
  'monochrome_print_master',
  'default',
  'dual_wing',
  'gradient_banner',
  'minimal_pure',
  'regal_box',
  'compact_strip',
  'gold_frame',
  'smart_digital',
  'accredited_badge',
  'bauhaus_grid',
  'aurora_wave',
  'executive_dark',
  'vertical_accent',
  'glass_capsule',
]);

export const ALLOWED_SIDE_ORNAMENT_STYLES = new Set<SideOrnamentStyle>([
  'none',
  'classic_vine',
  'geometric_strip',
  'double_rule',
  'clinical_dots',
]);

export const FORBIDDEN_IDENTITY_AND_PHI_KEYS = new Set<string>([
  'labname',
  'labnameen',
  'labsubtitle',
  'labtagline',
  'supervisors',
  'doctorname',
  'doctortitle',
  'doctorlicense',
  'phone',
  'whatsappnumber',
  'address',
  'workinghours',
  'lablicense',
  'accreditationbadge',
  'reportheader',
  'reportfooter',
  'logourl',
  'logopath',
  'customletterheadurl',
  'customstampurl',
  'watermarkimage',
  'watermarktext',
  'monogramtext',
  'currency',
  'authmode',
  'patientname',
  'patientphone',
  'patientage',
  'patientgender',
  'patientid',
  'samplenumber',
  'sampleid',
  'referringdoctor',
  'referringdoctorname',
  'license',
  'signature',
  'password',
  'passwordhash',
  'token',
  'secret',
]);

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const PACK_ID_RE = /^custom-theme-[a-z0-9][a-z0-9-]{1,46}$/;
const UNSAFE_CODE_OR_LINK_RE =
  /[<>]|javascript:|vbscript:|data:|file:|ftp:|https?:\/\/|\/\/[^\s]|url\s*\(|expression\s*\(|@import|\bon[a-z]+\s*=/i;
const UNSAFE_CLINICAL_TEXT_OR_LINK_RE =
  /<\s*\/?\s*[a-z!?]|<!--|-->|javascript:|vbscript:|data:|file:|ftp:|https?:\/\/|\/\/[^\s]|url\s*\(|expression\s*\(|@import|\bon[a-z]+\s*=/i;

/**
 * Safety check tailored for clinical form text (e.g. `< 5 /HPF`, `> 20`, `<= 10`).
 * Allows clinical inequality symbols while strictly blocking HTML/SVG tags, JS handlers,
 * CSS expressions, and external URLs/data-URIs.
 */
export function hasUnsafeClinicalTextOrLink(val: string): boolean {
  return UNSAFE_CLINICAL_TEXT_OR_LINK_RE.test(val);
}

/**
 * Expands 3-digit `#RGB` hex strings into canonical 6-digit `#RRGGBB` so appending
 * 2-digit alpha suffixes (e.g. `${hex}40`) always produces valid 8-digit CSS hex colors.
 */
export function expandHexColor6(color: unknown, fallback = '#1e3a8a'): string {
  if (typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  const shortMatch = trimmed.match(/^#([0-9a-fA-F]{3})$/);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  return trimmed || fallback;
}

/**
 * Resolves effective A5 margin, header padding, and lab-name font overrides from `settings.a5Overrides`.
 * Returns `undefined` fields when `paperSize !== 'A5'` or `a5Overrides` is absent (zero effect on A4/legacy).
 */
export function resolveEffectiveA5AppearanceSettings(
  settings: any,
  paperSize: 'A4' | 'A5'
): {
  topMarginMm?: number;
  bottomMarginMm?: number;
  leftMarginMm?: number;
  rightMarginMm?: number;
  headerPaddingY?: number;
  labNameFontSize?: number;
} {
  if (paperSize !== 'A5') return {};
  const ov = normalizeA5Overrides(settings?.a5Overrides);
  if (!ov) return {};
  return {
    topMarginMm: ov.topMarginMm,
    bottomMarginMm: ov.bottomMarginMm,
    leftMarginMm: ov.leftMarginMm,
    rightMarginMm: ov.rightMarginMm,
    headerPaddingY: ov.headerPaddingY,
    labNameFontSize: ov.labNameFontSize,
  };
}

const APPEARANCE_KEYS_ALLOWED = new Set<string>([
  'headerStyle',
  'headerPaddingY',
  'paperSize',
  'topMarginMm',
  'bottomMarginMm',
  'leftMarginMm',
  'rightMarginMm',
  'primaryColor',
  'secondaryColor',
  'formBgColor',
  'headerBgColor',
  'headerTextColor',
  'textColor',
  'borderColor',
  'labNameColor',
  'labNameFontSize',
  'labNameAlignment',
  'labNameStyle',
  'fontFamily',
  'headerFontFamily',
  'fontSize',
  'reportTitleFontSize',
  'testNameFontSize',
  'resultValueFontSize',
  'unitFontSize',
  'refRangeFontSize',
  'specialFormFontSize',
  'specialFormLineSpacingPct',
  'patientNameFontSize',
  'patientInfoFontSize',
  'testNameFontWeight',
  'resultValueFontWeight',
  'unitFontWeight',
  'refRangeFontWeight',
  'printColorMode',
  'headerMotif',
  'motifOpacity',
  'showEdgeArt',
  'labEmblem',
  'emblemPlacement',
  'emblemColorMode',
  'logoFrame',
  'logoAlign',
  'logoWidthMm',
  'sideOrnamentStyle',
  'sideOrnamentColor',
  'sideOrnamentWidthPx',
  'showLabName',
  'showLabNameEn',
  'showLabSubtitle',
  'showTagline',
  'showLabLicense',
  'showContactInfo',
  'showDoctorInfo',
  'showPatientBox',
  'showReportBorder',
  'showFooter',
  'showFooterSignature',
  'contactPlacement',
  'footerContactStyle',
  'contactFontSize',
  'showAddress',
  'showPhone',
  'showWhatsapp',
  'showWorkingHours',
  'ownerPlacement',
  'ownerAlign',
  'ownerCardStyle',
  'showSignLine',
  'showStamp',
  'patientLayout',
  'tableStyle',
  'tableHeadStyle',
  'groupByCategory',
  'groupingStyle',
  'tableRowBorders',
  'tableZebraStriping',
  'tableFullGrid',
  'tableRowSpacing',
  'showRangeBar',
  'printRangeScope',
  'supervisorsLayout',
  'a5Overrides',
]);

const APPEARANCE_FIELD_LABELS_AR: Record<string, string> = {
  headerStyle: 'نمط القالب والترويسة',
  headerPaddingY: 'الحشوة الرأسية للترويسة',
  paperSize: 'حجم الورقة (A4/A5)',
  topMarginMm: 'الهامش العلوي (مم)',
  bottomMarginMm: 'الهامش السفلي (مم)',
  leftMarginMm: 'الهامش الأيسر (مم)',
  rightMarginMm: 'الهامش الأيمن (مم)',
  primaryColor: 'اللون الأساسي',
  secondaryColor: 'اللون الثانوي',
  formBgColor: 'لون خلفية الورقة',
  headerBgColor: 'لون خلفية الترويسة',
  headerTextColor: 'لون نص الترويسة',
  textColor: 'لون النص الأساسي',
  borderColor: 'لون الحدود',
  labNameColor: 'لون اسم المختبر',
  labNameFontSize: 'حجم خط اسم المختبر',
  labNameAlignment: 'محاذاة اسم المختبر',
  labNameStyle: 'نمط تأطير اسم المختبر',
  fontFamily: 'الخط الأساسي',
  headerFontFamily: 'خط الترويسة',
  fontSize: 'مقياس الخط العام',
  reportTitleFontSize: 'حجم عنوان التقرير',
  testNameFontSize: 'حجم خط اسم الفحص',
  resultValueFontSize: 'حجم خط النتيجة',
  unitFontSize: 'حجم خط الوحدة',
  refRangeFontSize: 'حجم خط المدى الطبيعي',
  specialFormFontSize: 'حجم خط الفورمات الجاهزة',
  specialFormLineSpacingPct: 'تباعد أسطر الفورمات (%)',
  patientNameFontSize: 'حجم خط اسم المريض',
  patientInfoFontSize: 'حجم خط بيانات المريض',
  testNameFontWeight: 'سُمك اسم الفحص',
  resultValueFontWeight: 'سُمك النتيجة',
  unitFontWeight: 'سُمك الوحدة',
  refRangeFontWeight: 'سُمك المدى الطبيعي',
  printColorMode: 'وضع لون الطباعة',
  headerMotif: 'زخرفة الترويسة العلمية',
  motifOpacity: 'شفافية الزخرفة',
  showEdgeArt: 'رسوم حواف الورقة',
  labEmblem: 'الرمز الجانبي الكلاسيكي',
  emblemPlacement: 'موضع الرمز',
  emblemColorMode: 'لون الشعار المتجهي',
  logoFrame: 'إطار الشعار',
  logoAlign: 'موضع الشعار',
  logoWidthMm: 'عرض الشعار (مم)',
  sideOrnamentStyle: 'نمط الزخرفة الجانبية',
  sideOrnamentColor: 'لون الزخرفة الجانبية',
  sideOrnamentWidthPx: 'عرض الزخرفة الجانبية (px)',
  showLabName: 'إظهار اسم المختبر',
  showLabNameEn: 'إظهار الاسم الإنجليزي',
  showLabSubtitle: 'إظهار الوصف الفرعي',
  showTagline: 'إظهار الشعار اللفظي',
  showLabLicense: 'إظهار رقم الإجازة',
  showContactInfo: 'إظهار شريط التواصل',
  showDoctorInfo: 'إظهار المشرفين',
  showPatientBox: 'إظهار بطاقة المريض',
  showReportBorder: 'إظهار برواز الورقة',
  showFooter: 'إظهار التذييل',
  showFooterSignature: 'إظهار توقيع التذييل',
  contactPlacement: 'موضع معلومات التواصل',
  footerContactStyle: 'نمط شريط التواصل السفلي',
  contactFontSize: 'حجم خط التواصل',
  showAddress: 'إظهار العنوان',
  showPhone: 'إظهار الهاتف',
  showWhatsapp: 'إظهار الواتساب',
  showWorkingHours: 'إظهار أوقات الدوام',
  ownerPlacement: 'موضع بطاقة المشرفين',
  ownerAlign: 'محاذاة بطاقة المشرفين',
  ownerCardStyle: 'نمط بطاقة المشرفين',
  showSignLine: 'خط التوقيع',
  showStamp: 'إظهار الختم',
  patientLayout: 'تخطيط بطاقة المريض',
  tableStyle: 'نمط جدول النتائج',
  tableHeadStyle: 'ترويسة الجدول',
  groupByCategory: 'تجميع حسب القسم',
  groupingStyle: 'أسلوب التجميع',
  tableRowBorders: 'حدود صفوف الجدول',
  tableZebraStriping: 'تظليل متناوب للصفوف',
  tableFullGrid: 'شبكة خلايا كاملة',
  tableRowSpacing: 'كثافة صفوف الجدول',
  showRangeBar: 'شريط مؤشر المدى',
  printRangeScope: 'نطاق المديات المرجعية',
  supervisorsLayout: 'توزيع المشرفين المتجاورين وأحجام الأسماء',
  a5Overrides: 'تعديلات قياس A5 الخاصة',
};

function isPlainRecord(val: unknown): val is Record<string, any> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function escapeHtmlSafe(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function computeDeterministicFingerprint(input: unknown): string {
  const serialized = typeof input === 'string' ? input : JSON.stringify(input ?? null);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < serialized.length; i++) {
    const c = serialized.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fp_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function hasUnsafeCodeOrLink(val: string): boolean {
  return UNSAFE_CODE_OR_LINK_RE.test(val);
}

function scanObjectSafety(
  node: unknown,
  pathPrefix: string,
  errors: string[],
  depth = 0
): void {
  if (depth > 6) {
    errors.push(`تجاوز عمق البنية المسموح عند المسار "${pathPrefix}".`);
    return;
  }
  if (typeof node === 'string') {
    if (hasUnsafeCodeOrLink(node)) {
      errors.push(`تم رفض نص غير آمن (كود HTML/CSS/JS أو رابط خارجي) في "${pathPrefix}".`);
    }
    return;
  }
  if (Array.isArray(node)) {
    if (node.length > 40) {
      errors.push(`تجاوز طول القائمة الحد المسموح في "${pathPrefix}".`);
      return;
    }
    node.forEach((item, idx) => scanObjectSafety(item, `${pathPrefix}[${idx}]`, errors, depth + 1));
    return;
  }
  if (isPlainRecord(node)) {
    for (const key of Object.keys(node)) {
      if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
        errors.push(`مفتاح محظور أمنياً "${key}" في "${pathPrefix}".`);
        continue;
      }
      const lowerKey = key.toLowerCase();
      if (FORBIDDEN_IDENTITY_AND_PHI_KEYS.has(lowerKey)) {
        errors.push(
          `الحقل "${key}" يخص هوية المختبر أو بيانات المرضى وهو محظور تماماً في ملفات المظهر فقط.`
        );
        continue;
      }
      scanObjectSafety(node[key], pathPrefix ? `${pathPrefix}.${key}` : key, errors, depth + 1);
    }
  }
}

function clampNum(val: unknown, min: number, max: number): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  if (val < min || val > max) return null;
  return Number(val);
}

function readNumClamped(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function isValidHexColor(val: unknown): val is string {
  return typeof val === 'string' && HEX_COLOR_RE.test(val.trim());
}

export function normalizeSupervisorsLayout(
  raw: unknown
): SupervisorsLayoutConfig {
  if (!isPlainRecord(raw)) {
    return { ...DEFAULT_SUPERVISORS_LAYOUT };
  }
  const modeRaw = String(raw.mode || 'default');
  const mode: SupervisorsLayoutMode =
    modeRaw === 'side_by_side' ||
    modeRaw === 'split_edges' ||
    modeRaw === 'two_columns' ||
    modeRaw === 'stacked'
      ? modeRaw
      : 'default';

  const placementRaw = String(raw.placement || 'inherit');
  const placement: SupervisorsLayoutPlacement =
    placementRaw === 'header' ||
    placementRaw === 'footer' ||
    placementRaw === 'both' ||
    placementRaw === 'none'
      ? placementRaw
      : 'inherit';

  const distRaw = String(raw.distribution || 'space_between');
  const distribution: SupervisorsLayoutDistribution =
    distRaw === 'even_columns' || distRaw === 'center_pair' || distRaw === 'compact'
      ? distRaw
      : 'space_between';

  const alignRaw = String(raw.alignment || 'center');
  const alignment: 'center' | 'right' | 'left' =
    alignRaw === 'right' || alignRaw === 'left' ? alignRaw : 'center';

  return {
    mode,
    placement,
    primaryNameFontSizePx: readNumClamped(raw.primaryNameFontSizePx, 9, 22, 14),
    secondaryNameFontSizePx: readNumClamped(raw.secondaryNameFontSizePx, 9, 22, 14),
    titleFontSizePx: readNumClamped(raw.titleFontSizePx, 8, 16, 11),
    distribution,
    gapPx: Math.round(readNumClamped(raw.gapPx, 6, 48, 20)),
    showDivider: Boolean(raw.showDivider),
    alignment,
  };
}

export function readSideOrnamentStyle(settings: unknown): SideOrnamentStyle {
  if (!isPlainRecord(settings)) return 'none';
  const raw = String(settings.sideOrnamentStyle || 'none') as SideOrnamentStyle;
  return ALLOWED_SIDE_ORNAMENT_STYLES.has(raw) ? raw : 'none';
}

export function readSideOrnamentColor(settings: unknown): string {
  if (!isPlainRecord(settings)) return '#1e3a8a';
  if (isValidHexColor(settings.sideOrnamentColor)) return settings.sideOrnamentColor.trim();
  if (isValidHexColor(settings.primaryColor)) return settings.primaryColor.trim();
  return '#1e3a8a';
}

export function readSideOrnamentWidthPx(settings: unknown): number {
  if (!isPlainRecord(settings)) return 18;
  return Math.round(readNumClamped(settings.sideOrnamentWidthPx, 10, 28, 18));
}

export function normalizeA5Overrides(raw: unknown): AppearanceA5Overrides | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const out: AppearanceA5Overrides = {};
  if (raw.topMarginMm !== undefined && Number.isFinite(Number(raw.topMarginMm))) {
    out.topMarginMm = readNumClamped(raw.topMarginMm, 4, 25, 7);
  }
  if (raw.bottomMarginMm !== undefined && Number.isFinite(Number(raw.bottomMarginMm))) {
    out.bottomMarginMm = readNumClamped(raw.bottomMarginMm, 4, 25, 7);
  }
  if (raw.leftMarginMm !== undefined && Number.isFinite(Number(raw.leftMarginMm))) {
    out.leftMarginMm = readNumClamped(raw.leftMarginMm, 3, 20, 7);
  }
  if (raw.rightMarginMm !== undefined && Number.isFinite(Number(raw.rightMarginMm))) {
    out.rightMarginMm = readNumClamped(raw.rightMarginMm, 3, 20, 7);
  }
  if (raw.headerPaddingY !== undefined && Number.isFinite(Number(raw.headerPaddingY))) {
    out.headerPaddingY = readNumClamped(raw.headerPaddingY, 0, 24, 6);
  }
  if (raw.labNameFontSize !== undefined && Number.isFinite(Number(raw.labNameFontSize))) {
    out.labNameFontSize = readNumClamped(raw.labNameFontSize, 14, 26, 19);
  }
  if (raw.primaryNameFontSizePx !== undefined && Number.isFinite(Number(raw.primaryNameFontSizePx))) {
    out.primaryNameFontSizePx = readNumClamped(raw.primaryNameFontSizePx, 8.5, 18, 12);
  }
  if (raw.secondaryNameFontSizePx !== undefined && Number.isFinite(Number(raw.secondaryNameFontSizePx))) {
    out.secondaryNameFontSizePx = readNumClamped(raw.secondaryNameFontSizePx, 8.5, 18, 12);
  }
  if (raw.sideOrnamentWidthPx !== undefined && Number.isFinite(Number(raw.sideOrnamentWidthPx))) {
    out.sideOrnamentWidthPx = Math.round(readNumClamped(raw.sideOrnamentWidthPx, 8, 20, 12));
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeAppearanceBaselineRecord(
  raw: unknown
): AppearancePackBaselineRecord | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const packId = typeof raw.packId === 'string' ? raw.packId.trim() : '';
  const nameAr = typeof raw.nameAr === 'string' ? raw.nameAr.trim() : '';
  const version = Number(raw.version);
  if (!PACK_ID_RE.test(packId) || !nameAr || !Number.isInteger(version) || version < 1) {
    return undefined;
  }
  const revalidated = parseAndValidateAppearancePack({
    packType: APPEARANCE_PACK_TYPE,
    schemaVersion: APPEARANCE_PACK_SCHEMA_VERSION,
    meta: {
      packId,
      nameAr,
      ...(typeof raw.nameEn === 'string' && raw.nameEn.trim() ? { nameEn: raw.nameEn.trim() } : {}),
      version,
    },
    appearance: raw.appearance,
  });
  if (!revalidated.ok || !revalidated.pack) return undefined;
  return {
    packId: revalidated.pack.meta.packId,
    nameAr: revalidated.pack.meta.nameAr,
    ...(revalidated.pack.meta.nameEn ? { nameEn: revalidated.pack.meta.nameEn } : {}),
    version: revalidated.pack.meta.version,
    importedAt: typeof raw.importedAt === 'string' && raw.importedAt.trim() ? raw.importedAt : new Date().toISOString(),
    fingerprint:
      typeof raw.fingerprint === 'string' && raw.fingerprint.trim()
        ? raw.fingerprint.trim()
        : computeDeterministicFingerprint(revalidated.pack.appearance),
    appearance: revalidated.pack.appearance,
  };
}

/**
 * Normalizes appearance-pack extension fields in-place inside `Settings.extendedJson`
 * without altering exported DB schema or API contracts.
 */
export function sanitizeAppearancePackExtensionsInPlace(target: Record<string, any>): void {
  if (!isPlainRecord(target)) return;
  if (target.sideOrnamentStyle !== undefined) {
    target.sideOrnamentStyle = readSideOrnamentStyle(target);
  }
  if (target.sideOrnamentColor !== undefined) {
    target.sideOrnamentColor = readSideOrnamentColor(target);
  }
  if (target.sideOrnamentWidthPx !== undefined) {
    target.sideOrnamentWidthPx = readSideOrnamentWidthPx(target);
  }
  if (target.supervisorsLayout !== undefined) {
    target.supervisorsLayout = normalizeSupervisorsLayout(target.supervisorsLayout);
  }
  if (target.a5Overrides !== undefined) {
    target.a5Overrides = normalizeA5Overrides(target.a5Overrides);
  }
  if (target.appearancePackBaseline !== undefined) {
    target.appearancePackBaseline = sanitizeAppearanceBaselineRecord(target.appearancePackBaseline);
  }
}

/**
 * Strict parser and validator for `labryo.appearance.v1` JSON packs (string or parsed object).
 */
export function parseAndValidateAppearancePack(
  input: unknown
): AppearancePackValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let rawObj: unknown = input;
  if (typeof input === 'string') {
    if (input.length > MAX_APPEARANCE_PACK_BYTES) {
      return {
        ok: false,
        errors: [`حجم ملف المظهر يتجاوز الحد الأقصى المسموح (${Math.round(MAX_APPEARANCE_PACK_BYTES / 1024)} KB).`],
        warnings: [],
      };
    }
    try {
      rawObj = JSON.parse(input);
    } catch {
      return {
        ok: false,
        errors: ['صيغة JSON غير صالحة — يرجى التحقق من الأقواس والفواصل.'],
        warnings: [],
      };
    }
  } else {
    try {
      const size = JSON.stringify(input ?? '').length;
      if (size > MAX_APPEARANCE_PACK_BYTES) {
        return {
          ok: false,
          errors: [`حجم بيانات المظهر يتجاوز الحد الأقصى المسموح (${Math.round(MAX_APPEARANCE_PACK_BYTES / 1024)} KB).`],
          warnings: [],
        };
      }
    } catch {
      return { ok: false, errors: ['تعذر قراءة بنية JSON.'], warnings: [] };
    }
  }

  if (!isPlainRecord(rawObj)) {
    return { ok: false, errors: ['يجب أن يكون جذر ملف المظهر كائناً (JSON Object).'], warnings: [] };
  }

  // Recursive safety & forbidden identity/PHI scan first
  scanObjectSafety(rawObj, '', errors, 0);

  const allowedRootKeys = new Set(['packType', 'schemaVersion', 'meta', 'appearance']);
  for (const k of Object.keys(rawObj)) {
    if (!allowedRootKeys.has(k) && !FORBIDDEN_IDENTITY_AND_PHI_KEYS.has(k.toLowerCase()) && !PROTOTYPE_POLLUTION_KEYS.has(k)) {
      errors.push(`حقل غير معرّف في الجذر: "${k}".`);
    }
  }

  if (rawObj.packType !== APPEARANCE_PACK_TYPE) {
    errors.push(`نوع الحزمة غير صحيح؛ المتوقع "${APPEARANCE_PACK_TYPE}".`);
  }
  if (rawObj.schemaVersion !== APPEARANCE_PACK_SCHEMA_VERSION) {
    errors.push(`إصدار المخطط (schemaVersion) غير مدعوم؛ المتوقع ${APPEARANCE_PACK_SCHEMA_VERSION}.`);
  }

  // Validate meta
  const rawMeta = rawObj.meta;
  const meta: AppearancePackMeta = {
    packId: '',
    nameAr: '',
    version: 1,
  };
  if (!isPlainRecord(rawMeta)) {
    errors.push('القسم "meta" مطلوب ويجب أن يكون كائناً.');
  } else {
    const allowedMetaKeys = new Set(['packId', 'nameAr', 'nameEn', 'description', 'version']);
    for (const mk of Object.keys(rawMeta)) {
      if (!allowedMetaKeys.has(mk) && !FORBIDDEN_IDENTITY_AND_PHI_KEYS.has(mk.toLowerCase()) && !PROTOTYPE_POLLUTION_KEYS.has(mk)) {
        errors.push(`حقل غير مسموح في meta: "${mk}".`);
      }
    }
    const packId = typeof rawMeta.packId === 'string' ? rawMeta.packId.trim() : '';
    if (!PACK_ID_RE.test(packId)) {
      errors.push('معرّف الحزمة meta.packId يجب أن يبدأ بـ "custom-theme-" ويحوي أحرفاً إنجليزية صغيرة وأرقاماً وشرطات فقط.');
    }
    const nameAr = typeof rawMeta.nameAr === 'string' ? rawMeta.nameAr.trim() : '';
    if (nameAr.length < 2 || nameAr.length > 80) {
      errors.push('اسم التصميم العربي meta.nameAr مطلوب (2 إلى 80 حرفاً).');
    }
    const ver = rawMeta.version;
    if (typeof ver !== 'number' || !Number.isInteger(ver) || ver < 1 || ver > 999) {
      errors.push('إصدار الحزمة meta.version يجب أن يكون عدداً صحيحاً بين 1 و 999.');
    }
    meta.packId = packId;
    meta.nameAr = nameAr;
    meta.version = Number.isInteger(ver) ? ver : 1;
    if (typeof rawMeta.nameEn === 'string' && rawMeta.nameEn.trim()) {
      if (rawMeta.nameEn.trim().length > 80) errors.push('meta.nameEn يتجاوز 80 حرفاً.');
      meta.nameEn = rawMeta.nameEn.trim();
    }
    if (typeof rawMeta.description === 'string' && rawMeta.description.trim()) {
      if (rawMeta.description.trim().length > 240) errors.push('meta.description يتجاوز 240 حرفاً.');
      meta.description = rawMeta.description.trim();
    }
  }

  // Validate appearance
  const rawApp = rawObj.appearance;
  const appearance: AppearancePackPayload = {};
  if (!isPlainRecord(rawApp)) {
    errors.push('القسم "appearance" مطلوب ويجب أن يكون كائناً.');
  } else if (Object.keys(rawApp).length === 0) {
    errors.push('القسم "appearance" فارغ ولا يحتوي على أي خاصية مظهر.');
  } else {
    for (const [key, val] of Object.entries(rawApp)) {
      if (FORBIDDEN_IDENTITY_AND_PHI_KEYS.has(key.toLowerCase()) || PROTOTYPE_POLLUTION_KEYS.has(key)) {
        continue;
      }
      if (!APPEARANCE_KEYS_ALLOWED.has(key)) {
        errors.push(`خاصية غير مدعومة في appearance: "${key}".`);
        continue;
      }
      if (val === undefined) continue;

      switch (key) {
        case 'headerStyle': {
          if (typeof val !== 'string' || !ALLOWED_HEADER_STYLES.has(val)) {
            errors.push(`نمط الترويسة headerStyle غير مدعوم: "${String(val)}".`);
          } else {
            appearance.headerStyle = val;
          }
          break;
        }
        case 'paperSize': {
          if (val !== 'A4' && val !== 'A5') errors.push('paperSize يجب أن يكون "A4" أو "A5".');
          else appearance.paperSize = val;
          break;
        }
        case 'headerPaddingY': {
          const n = clampNum(val, 0, 36);
          if (n === null) errors.push('headerPaddingY يجب أن يكون بين 0 و 36.');
          else appearance.headerPaddingY = n;
          break;
        }
        case 'topMarginMm':
        case 'bottomMarginMm': {
          const n = clampNum(val, 4, 35);
          if (n === null) errors.push(`${key} يجب أن يكون بين 4 و 35 ملم.`);
          else {
            (appearance as any)[key] = n;
            if (n < 8) warnings.push(`الهامش ${key} (${n}mm) أقل من 8mm وقد يُقصّ في بعض الطابعات الورقية.`);
          }
          break;
        }
        case 'leftMarginMm':
        case 'rightMarginMm': {
          const n = clampNum(val, 3, 25);
          if (n === null) errors.push(`${key} يجب أن يكون بين 3 و 25 ملم.`);
          else {
            (appearance as any)[key] = n;
            if (n < 6) warnings.push(`الهامش الجانبي ${key} (${n}mm) ضيق وقد يؤثر على الزخرفة أو الحدود.`);
          }
          break;
        }
        case 'primaryColor':
        case 'secondaryColor':
        case 'formBgColor':
        case 'headerBgColor':
        case 'headerTextColor':
        case 'textColor':
        case 'borderColor':
        case 'labNameColor':
        case 'sideOrnamentColor': {
          if (!isValidHexColor(val)) {
            errors.push(`اللون ${key} يجب أن يكون بصيغة Hex صالحة (مثل #1e3a8a).`);
          } else {
            (appearance as any)[key] = val.trim();
          }
          break;
        }
        case 'fontFamily': {
          if (typeof val !== 'string' || !ALLOWED_BUILT_IN_FONTS.has(val)) {
            errors.push(`الخط fontFamily "${String(val)}" غير موجود ضمن الخطوط المدمجة المعتمدة.`);
          } else {
            appearance.fontFamily = val;
          }
          break;
        }
        case 'headerFontFamily': {
          if (typeof val !== 'string' || (val !== 'SAME' && !ALLOWED_BUILT_IN_FONTS.has(val))) {
            errors.push(`خط الترويسة headerFontFamily "${String(val)}" غير موجود ضمن الخطوط المدمجة المعتمدة.`);
          } else {
            appearance.headerFontFamily = val;
          }
          break;
        }
        case 'fontSize': {
          if (val !== 'SMALL' && val !== 'MEDIUM' && val !== 'LARGE') {
            errors.push('fontSize يجب أن يكون SMALL أو MEDIUM أو LARGE.');
          } else appearance.fontSize = val;
          break;
        }
        case 'labNameAlignment': {
          if (val !== 'RIGHT' && val !== 'CENTER' && val !== 'LEFT') errors.push('labNameAlignment غير صالح.');
          else appearance.labNameAlignment = val;
          break;
        }
        case 'labNameStyle': {
          if (!['DEFAULT', 'BOLD', 'MODERN_BADGE', 'ELEGANT_BORDER'].includes(String(val))) {
            errors.push('labNameStyle غير صالح.');
          } else appearance.labNameStyle = val as any;
          break;
        }
        case 'labNameFontSize': {
          const n = clampNum(val, 16, 32);
          if (n === null) errors.push('labNameFontSize يجب أن يكون بين 16 و 32.');
          else appearance.labNameFontSize = n;
          break;
        }
        case 'reportTitleFontSize': {
          const n = clampNum(val, 12, 28);
          if (n === null) errors.push('reportTitleFontSize يجب أن يكون بين 12 و 28.');
          else appearance.reportTitleFontSize = n;
          break;
        }
        case 'testNameFontSize':
        case 'resultValueFontSize': {
          const n = clampNum(val, 9, 20);
          if (n === null) errors.push(`${key} يجب أن يكون بين 9 و 20.`);
          else (appearance as any)[key] = n;
          break;
        }
        case 'unitFontSize':
        case 'refRangeFontSize':
        case 'patientInfoFontSize': {
          const n = clampNum(val, 8.5, 18);
          if (n === null) errors.push(`${key} يجب أن يكون بين 8.5 و 18.`);
          else (appearance as any)[key] = n;
          break;
        }
        case 'patientNameFontSize': {
          const n = clampNum(val, 10, 22);
          if (n === null) errors.push('patientNameFontSize يجب أن يكون بين 10 و 22.');
          else appearance.patientNameFontSize = n;
          break;
        }
        case 'specialFormFontSize': {
          const n = clampNum(val, 10, 20);
          if (n === null) errors.push('specialFormFontSize يجب أن يكون بين 10 و 20.');
          else appearance.specialFormFontSize = n;
          break;
        }
        case 'specialFormLineSpacingPct': {
          const n = clampNum(val, 80, 150);
          if (n === null) errors.push('specialFormLineSpacingPct يجب أن يكون بين 80 و 150.');
          else appearance.specialFormLineSpacingPct = Math.round(n);
          break;
        }
        case 'contactFontSize': {
          const n = clampNum(val, 9, 16);
          if (n === null) errors.push('contactFontSize يجب أن يكون بين 9 و 16.');
          else appearance.contactFontSize = n;
          break;
        }
        case 'motifOpacity': {
          const n = clampNum(val, 0, 60);
          if (n === null) errors.push('motifOpacity يجب أن يكون بين 0 و 60.');
          else appearance.motifOpacity = n;
          break;
        }
        case 'logoWidthMm': {
          if (val === null) appearance.logoWidthMm = null;
          else {
            const n = clampNum(val, 8, 45);
            if (n === null) errors.push('logoWidthMm يجب أن يكون null أو بين 8 و 45.');
            else appearance.logoWidthMm = n;
          }
          break;
        }
        case 'logoAlign': {
          if (val === null || val === 'left' || val === 'center' || val === 'right') {
            appearance.logoAlign = val;
          } else errors.push('logoAlign غير صالح.');
          break;
        }
        case 'sideOrnamentStyle': {
          if (typeof val !== 'string' || !ALLOWED_SIDE_ORNAMENT_STYLES.has(val as SideOrnamentStyle)) {
            errors.push(`sideOrnamentStyle غير مدعوم: "${String(val)}".`);
          } else appearance.sideOrnamentStyle = val as SideOrnamentStyle;
          break;
        }
        case 'sideOrnamentWidthPx': {
          const n = clampNum(val, 10, 28);
          if (n === null) errors.push('sideOrnamentWidthPx يجب أن يكون بين 10 و 28.');
          else appearance.sideOrnamentWidthPx = Math.round(n);
          break;
        }
        case 'testNameFontWeight':
        case 'resultValueFontWeight':
        case 'unitFontWeight':
        case 'refRangeFontWeight': {
          if (val !== 'normal' && val !== 'bold') errors.push(`${key} يجب أن يكون normal أو bold.`);
          else (appearance as any)[key] = val;
          break;
        }
        case 'printColorMode': {
          if (val !== 'COLOR' && val !== 'BW_ARROWS') errors.push('printColorMode غير صالح.');
          else appearance.printColorMode = val;
          break;
        }
        case 'headerMotif': {
          if (!['dna', 'hex', 'ecg', 'rings', 'dots', 'none'].includes(String(val))) errors.push('headerMotif غير صالح.');
          else appearance.headerMotif = val as any;
          break;
        }
        case 'labEmblem': {
          if (!['microscope', 'tubes', 'dna', 'badge', 'blood', 'none'].includes(String(val))) errors.push('labEmblem غير صالح.');
          else appearance.labEmblem = val as any;
          break;
        }
        case 'emblemPlacement': {
          if (!['header_corner', 'with_logo', 'watermark', 'both'].includes(String(val))) errors.push('emblemPlacement غير صالح.');
          else appearance.emblemPlacement = val as any;
          break;
        }
        case 'emblemColorMode': {
          if (!['auto', 'brand', 'gold', 'white', 'mono'].includes(String(val))) errors.push('emblemColorMode غير صالح.');
          else appearance.emblemColorMode = val as any;
          break;
        }
        case 'logoFrame': {
          if (!['auto', 'none', 'white_badge', 'frosted', 'circle', 'shield'].includes(String(val))) errors.push('logoFrame غير صالح.');
          else appearance.logoFrame = val as any;
          break;
        }
        case 'contactPlacement':
        case 'ownerPlacement': {
          if (!['header', 'footer', 'both', 'none'].includes(String(val))) errors.push(`${key} غير صالح.`);
          else (appearance as any)[key] = val;
          break;
        }
        case 'footerContactStyle': {
          if (!['editorial_sweep', 'ribbon', 'framed', 'minimal'].includes(String(val))) errors.push('footerContactStyle غير صالح.');
          else appearance.footerContactStyle = val as any;
          break;
        }
        case 'ownerAlign': {
          if (!['right', 'center', 'left'].includes(String(val))) errors.push('ownerAlign غير صالح.');
          else appearance.ownerAlign = val as any;
          break;
        }
        case 'ownerCardStyle': {
          if (!['editorial_clean', 'signature_card', 'double_frame', 'classic_clean'].includes(String(val))) errors.push('ownerCardStyle غير صالح.');
          else appearance.ownerCardStyle = val as any;
          break;
        }
        case 'patientLayout': {
          if (!['grid', 'cards', 'compact', 'classic_box', 'editorial_ribbon'].includes(String(val))) errors.push('patientLayout غير صالح.');
          else appearance.patientLayout = val as any;
          break;
        }
        case 'tableStyle': {
          if (!['zebra', 'grid', 'clean_lines', 'compact'].includes(String(val))) errors.push('tableStyle غير صالح.');
          else appearance.tableStyle = val as any;
          break;
        }
        case 'tableHeadStyle': {
          if (!['editorial_tint', 'gradient', 'journal_rules', 'solid_dark'].includes(String(val))) errors.push('tableHeadStyle غير صالح.');
          else appearance.tableHeadStyle = val as any;
          break;
        }
        case 'groupingStyle': {
          if (val !== 'category' && val !== 'specialty') errors.push('groupingStyle غير صالح.');
          else appearance.groupingStyle = val;
          break;
        }
        case 'tableRowSpacing': {
          if (!['COMPACT', 'COMFORTABLE', 'RELAXED'].includes(String(val))) errors.push('tableRowSpacing غير صالح.');
          else appearance.tableRowSpacing = val as any;
          break;
        }
        case 'printRangeScope': {
          if (val !== 'ALL' && val !== 'APPLICABLE_ONLY') errors.push('printRangeScope غير صالح.');
          else appearance.printRangeScope = val;
          break;
        }
        case 'supervisorsLayout': {
          if (!isPlainRecord(val)) {
            errors.push('supervisorsLayout يجب أن يكون كائناً.');
          } else {
            const allowedSupKeys = new Set([
              'mode',
              'placement',
              'primaryNameFontSizePx',
              'secondaryNameFontSizePx',
              'titleFontSizePx',
              'distribution',
              'gapPx',
              'showDivider',
              'alignment',
            ]);
            for (const sk of Object.keys(val)) {
              if (!allowedSupKeys.has(sk)) {
                errors.push(`حقل غير مدعوم في supervisorsLayout: "${sk}".`);
              }
            }
            if (val.mode !== undefined && !['default', 'side_by_side', 'split_edges', 'two_columns', 'stacked'].includes(String(val.mode))) {
              errors.push('supervisorsLayout.mode غير صالح.');
            }
            if (val.placement !== undefined && !['inherit', 'header', 'footer', 'both', 'none'].includes(String(val.placement))) {
              errors.push('supervisorsLayout.placement غير صالح.');
            }
            if (val.primaryNameFontSizePx !== undefined && clampNum(val.primaryNameFontSizePx, 9, 22) === null) {
              errors.push('supervisorsLayout.primaryNameFontSizePx يجب أن يكون بين 9 و 22.');
            }
            if (val.secondaryNameFontSizePx !== undefined && clampNum(val.secondaryNameFontSizePx, 9, 22) === null) {
              errors.push('supervisorsLayout.secondaryNameFontSizePx يجب أن يكون بين 9 و 22.');
            }
            if (val.titleFontSizePx !== undefined && clampNum(val.titleFontSizePx, 8, 16) === null) {
              errors.push('supervisorsLayout.titleFontSizePx يجب أن يكون بين 8 و 16.');
            }
            if (val.distribution !== undefined && !['space_between', 'even_columns', 'center_pair', 'compact'].includes(String(val.distribution))) {
              errors.push('supervisorsLayout.distribution غير صالح.');
            }
            if (val.gapPx !== undefined && clampNum(val.gapPx, 6, 48) === null) {
              errors.push('supervisorsLayout.gapPx يجب أن يكون بين 6 و 48.');
            }
            if (val.showDivider !== undefined && typeof val.showDivider !== 'boolean') {
              errors.push('supervisorsLayout.showDivider يجب أن يكون true أو false.');
            }
            if (val.alignment !== undefined && !['center', 'right', 'left'].includes(String(val.alignment))) {
              errors.push('supervisorsLayout.alignment غير صالح.');
            }
            appearance.supervisorsLayout = normalizeSupervisorsLayout(val);
          }
          break;
        }
        case 'a5Overrides': {
          if (!isPlainRecord(val)) {
            errors.push('a5Overrides يجب أن يكون كائناً.');
          } else {
            const allowedA5 = new Set([
              'topMarginMm',
              'bottomMarginMm',
              'leftMarginMm',
              'rightMarginMm',
              'headerPaddingY',
              'labNameFontSize',
              'primaryNameFontSizePx',
              'secondaryNameFontSizePx',
              'sideOrnamentWidthPx',
            ]);
            for (const ak of Object.keys(val)) {
              if (!allowedA5.has(ak)) errors.push(`حقل غير مدعوم في a5Overrides: "${ak}".`);
            }
            if (val.topMarginMm !== undefined && clampNum(val.topMarginMm, 4, 25) === null) errors.push('a5Overrides.topMarginMm خارج النطاق (4–25).');
            if (val.bottomMarginMm !== undefined && clampNum(val.bottomMarginMm, 4, 25) === null) errors.push('a5Overrides.bottomMarginMm خارج النطاق (4–25).');
            if (val.leftMarginMm !== undefined && clampNum(val.leftMarginMm, 3, 20) === null) errors.push('a5Overrides.leftMarginMm خارج النطاق (3–20).');
            if (val.rightMarginMm !== undefined && clampNum(val.rightMarginMm, 3, 20) === null) errors.push('a5Overrides.rightMarginMm خارج النطاق (3–20).');
            if (val.headerPaddingY !== undefined && clampNum(val.headerPaddingY, 0, 24) === null) errors.push('a5Overrides.headerPaddingY خارج النطاق (0–24).');
            if (val.labNameFontSize !== undefined && clampNum(val.labNameFontSize, 14, 26) === null) errors.push('a5Overrides.labNameFontSize خارج النطاق (14–26).');
            if (val.primaryNameFontSizePx !== undefined && clampNum(val.primaryNameFontSizePx, 8.5, 18) === null) errors.push('a5Overrides.primaryNameFontSizePx خارج النطاق (8.5–18).');
            if (val.secondaryNameFontSizePx !== undefined && clampNum(val.secondaryNameFontSizePx, 8.5, 18) === null) errors.push('a5Overrides.secondaryNameFontSizePx خارج النطاق (8.5–18).');
            if (val.sideOrnamentWidthPx !== undefined && clampNum(val.sideOrnamentWidthPx, 8, 20) === null) errors.push('a5Overrides.sideOrnamentWidthPx خارج النطاق (8–20).');
            appearance.a5Overrides = normalizeA5Overrides(val);
          }
          break;
        }
        default: {
          if (typeof val !== 'boolean') {
            errors.push(`${key} يجب أن يكون قيمة منطقية (true/false).`);
          } else {
            (appearance as any)[key] = val;
          }
          break;
        }
      }
    }
  }

  if (appearance.paperSize === 'A5' && (appearance.specialFormFontSize ?? 14) >= 16) {
    warnings.push('حجم خط الفورمات الجاهزة كبير على ورق A5 وقد يزيد عدد الصفحات.');
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings };
  }

  return {
    ok: true,
    pack: {
      packType: APPEARANCE_PACK_TYPE,
      schemaVersion: APPEARANCE_PACK_SCHEMA_VERSION,
      meta,
      appearance,
    },
    errors: [],
    warnings,
  };
}

/**
 * Safe, separate importer for legacy flat `PaperDesignerV2` JSON snapshots
 * (files exported before `labryo.appearance.v1`).
 *
 * Security & Identity Guarantees:
 * - Strips ALL identity, supervisor, contact, logo/image/data-URI, footer, and PHI keys
 *   so legacy files can NEVER overwrite lab identity or leak images/links.
 * - Rejects prototype pollution, HTML/SVG/JS/CSS injection, external URLs, unknown fonts,
 *   and out-of-range measurements by running extracted appearance through the exact v1 validator.
 * - Never accepts `labryo.simple_test_form.v1` packs (strict separation of the two paths).
 */
export function importLegacyAppearanceJsonSafely(
  input: unknown
): LegacyAppearanceImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const strippedIdentityKeys: string[] = [];
  const ignoredUnknownKeys: string[] = [];

  let rawObj: unknown = input;
  if (typeof input === 'string') {
    if (input.length > MAX_APPEARANCE_PACK_BYTES) {
      return {
        ok: false,
        strippedIdentityKeys,
        ignoredUnknownKeys,
        errors: [`حجم ملف التصميم القديم يتجاوز الحد المسموح (${Math.round(MAX_APPEARANCE_PACK_BYTES / 1024)} KB).`],
        warnings,
      };
    }
    try {
      rawObj = JSON.parse(input);
    } catch {
      return {
        ok: false,
        strippedIdentityKeys,
        ignoredUnknownKeys,
        errors: ['صيغة JSON غير صالحة — يرجى التحقق من الملف.'],
        warnings,
      };
    }
  } else {
    try {
      if (JSON.stringify(input ?? '').length > MAX_APPEARANCE_PACK_BYTES) {
        return {
          ok: false,
          strippedIdentityKeys,
          ignoredUnknownKeys,
          errors: [`حجم بيانات التصميم القديم يتجاوز الحد المسموح (${Math.round(MAX_APPEARANCE_PACK_BYTES / 1024)} KB).`],
          warnings,
        };
      }
    } catch {
      return {
        ok: false,
        strippedIdentityKeys,
        ignoredUnknownKeys,
        errors: ['تعذر قراءة كائن JSON.'],
        warnings,
      };
    }
  }

  if (!isPlainRecord(rawObj)) {
    return {
      ok: false,
      strippedIdentityKeys,
      ignoredUnknownKeys,
      errors: ['يجب أن يكون ملف التصميم القديم كائناً (JSON Object).'],
      warnings,
    };
  }

  if (rawObj.packType === 'labryo.simple_test_form.v1') {
    return {
      ok: false,
      strippedIdentityKeys,
      ignoredUnknownKeys,
      errors: ['هذا الملف يخص مسار «الفحوصات البسيطة المخصصة» — يرجى استيراده من صفحة دليل التحاليل (/catalog).'],
      warnings,
    };
  }

  if (rawObj.packType === APPEARANCE_PACK_TYPE) {
    const strictRes = parseAndValidateAppearancePack(rawObj);
    return {
      ok: strictRes.ok,
      pack: strictRes.pack,
      strippedIdentityKeys,
      ignoredUnknownKeys,
      errors: strictRes.errors,
      warnings: strictRes.warnings,
    };
  }

  // Reject prototype pollution keys anywhere in legacy JSON
  const checkProtoKeys = (node: unknown, depth = 0): boolean => {
    if (depth > 6 || !node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some((x) => checkProtoKeys(x, depth + 1));
    for (const k of Object.keys(node as Record<string, unknown>)) {
      if (PROTOTYPE_POLLUTION_KEYS.has(k)) return true;
      if (checkProtoKeys((node as Record<string, unknown>)[k], depth + 1)) return true;
    }
    return false;
  };
  if (checkProtoKeys(rawObj)) {
    return {
      ok: false,
      strippedIdentityKeys,
      ignoredUnknownKeys,
      errors: ['تم رفض الملف لاحتوائه على مفتاح محظور أمنياً (Prototype Pollution).'],
      warnings,
    };
  }

  const extractedAppearance: Record<string, any> = {};
  for (const [key, val] of Object.entries(rawObj)) {
    if (val === undefined) continue;
    if (FORBIDDEN_IDENTITY_AND_PHI_KEYS.has(key.toLowerCase())) {
      strippedIdentityKeys.push(key);
      continue;
    }
    if (!APPEARANCE_KEYS_ALLOWED.has(key)) {
      ignoredUnknownKeys.push(key);
      continue;
    }
    if (key === 'headerFontFamily' && (val === '' || val === null)) {
      extractedAppearance.headerFontFamily = 'SAME';
      continue;
    }
    extractedAppearance[key] = val;
  }

  if (Object.keys(extractedAppearance).length === 0) {
    return {
      ok: false,
      strippedIdentityKeys,
      ignoredUnknownKeys,
      errors: ['الملف لا يحتوي على أي خصائص مظهر صالحة للاستيراد بعد استبعاد حقول الهوية.'],
      warnings,
    };
  }

  const validated = parseAndValidateAppearancePack({
    packType: APPEARANCE_PACK_TYPE,
    schemaVersion: APPEARANCE_PACK_SCHEMA_VERSION,
    meta: {
      packId: 'custom-theme-legacy-imported',
      nameAr: 'مظهر مستورد من تصميم قديم (بدون هوية)',
      nameEn: 'Legacy Imported Appearance',
      description: 'تم استيراد المظهر فقط من ملف تصميم قديم مع استبعاد كامل للهوية والصور.',
      version: 1,
    },
    appearance: extractedAppearance,
  });

  if (strippedIdentityKeys.length > 0) {
    warnings.push(
      `تم استبعاد ${strippedIdentityKeys.length} حقل هوية/صورة تلقائياً (${strippedIdentityKeys.slice(0, 6).join('، ')}${strippedIdentityKeys.length > 6 ? '…' : ''}) لضمان عدم استبدال هوية مختبرك.`
    );
  }

  return {
    ok: validated.ok,
    pack: validated.pack,
    strippedIdentityKeys,
    ignoredUnknownKeys,
    errors: [...errors, ...validated.errors],
    warnings: [...warnings, ...validated.warnings],
  };
}

/**
 * Exports a strict appearance-only JSON pack from the current DesignerSnapshot / Settings.
 * Guaranteed NEVER to include lab identity, logos/images, URLs, or patient data.
 */
export function buildAppearancePackFromState(
  state: Record<string, any>,
  metaOverride?: Partial<AppearancePackMeta>
): AppearanceThemePack {
  const appearance: AppearancePackPayload = {};
  for (const key of Array.from(APPEARANCE_KEYS_ALLOWED)) {
    const val = state?.[key];
    if (val === undefined) continue;
    if (key === 'headerFontFamily') {
      const sVal = String(val || '').trim();
      appearance.headerFontFamily = !sVal || sVal === 'SAME' || !ALLOWED_BUILT_IN_FONTS.has(sVal) ? 'SAME' : sVal;
      continue;
    }
    if (key === 'fontFamily') {
      const sVal = String(val || '').trim();
      appearance.fontFamily = ALLOWED_BUILT_IN_FONTS.has(sVal) ? sVal : 'Alexandria';
      continue;
    }
    if (key === 'headerStyle') {
      const sVal = String(val || '').trim();
      appearance.headerStyle = ALLOWED_HEADER_STYLES.has(sVal) ? sVal : 'sana_editorial_sweep';
      continue;
    }
    if (key === 'supervisorsLayout') {
      appearance.supervisorsLayout = normalizeSupervisorsLayout(val);
      continue;
    }
    if (key === 'a5Overrides') {
      const normalized = normalizeA5Overrides(val);
      if (normalized) appearance.a5Overrides = normalized;
      continue;
    }
    if (key === 'sideOrnamentStyle') {
      appearance.sideOrnamentStyle = readSideOrnamentStyle(state);
      continue;
    }
    if (key === 'sideOrnamentColor') {
      appearance.sideOrnamentColor = readSideOrnamentColor(state);
      continue;
    }
    if (key === 'sideOrnamentWidthPx') {
      appearance.sideOrnamentWidthPx = readSideOrnamentWidthPx(state);
      continue;
    }
    if (key.endsWith('Color') && !isValidHexColor(val)) {
      continue;
    }
    if (key === 'topMarginMm' || key === 'bottomMarginMm') {
      appearance[key] = readNumClamped(val, 4, 35, 8);
      continue;
    }
    if (key === 'leftMarginMm' || key === 'rightMarginMm') {
      appearance[key] = readNumClamped(val, 3, 25, 8);
      continue;
    }
    if (key === 'labNameFontSize') {
      appearance.labNameFontSize = readNumClamped(val, 16, 32, 26);
      continue;
    }
    (appearance as any)[key] = val;
  }

  const rawId = metaOverride?.packId && PACK_ID_RE.test(metaOverride.packId)
    ? metaOverride.packId
    : `custom-theme-exported-${String(appearance.headerStyle || 'lab').replace(/[^a-z0-9]/gi, '-').toLowerCase().slice(0, 22)}`;

  return {
    packType: APPEARANCE_PACK_TYPE,
    schemaVersion: APPEARANCE_PACK_SCHEMA_VERSION,
    meta: {
      packId: rawId,
      nameAr: metaOverride?.nameAr?.trim() || 'مظهر فورمة مُصدّر (بدون هوية)',
      ...(metaOverride?.nameEn?.trim() ? { nameEn: metaOverride.nameEn.trim() } : { nameEn: 'Exported Appearance Theme' }),
      description: metaOverride?.description?.trim() || 'حزمة مظهر فقط مُصدّرة من مصمم لابريو بدون بيانات هوية أو مرضى.',
      version: Math.max(1, Math.trunc(Number(metaOverride?.version || 1))),
    },
    appearance,
  };
}

function formatPreviewVal(v: unknown): string {
  if (v === undefined || v === null || v === '') return 'افتراضي';
  if (typeof v === 'boolean') return v ? 'مفعّل' : 'معطّل';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/**
 * Computes exact change & conflict report before applying an imported appearance pack.
 */
export function computeAppearancePackConflicts(
  pack: AppearanceThemePack,
  currentState: Record<string, any>
): AppearancePackConflictReport {
  const changes: AppearancePackConflictItem[] = [];
  const warnings: string[] = [];

  for (const [key, nextVal] of Object.entries(pack.appearance)) {
    if (nextVal === undefined) continue;
    const prevVal = currentState?.[key];
    if (JSON.stringify(prevVal ?? null) === JSON.stringify(nextVal ?? null)) continue;
    changes.push({
      key,
      labelAr: APPEARANCE_FIELD_LABELS_AR[key] || key,
      from: formatPreviewVal(prevVal),
      to: formatPreviewVal(nextVal),
    });
  }

  if (
    pack.appearance.paperSize &&
    currentState?.paperSize &&
    pack.appearance.paperSize !== currentState.paperSize
  ) {
    warnings.push(
      `الحزمة ستغيّر حجم الورقة من ${currentState.paperSize} إلى ${pack.appearance.paperSize}.`
    );
  }
  if (
    pack.appearance.sideOrnamentStyle &&
    pack.appearance.sideOrnamentStyle !== 'none' &&
    Math.min(
      Number(pack.appearance.leftMarginMm ?? currentState?.leftMarginMm ?? 8),
      Number(pack.appearance.rightMarginMm ?? currentState?.rightMarginMm ?? 8)
    ) < 7
  ) {
    warnings.push('يفضّل أن يكون الهامش الأيمن والأيسر 7mm على الأقل عند تفعيل الزخرفة الجانبية.');
  }

  const existingBaseline = sanitizeAppearanceBaselineRecord(currentState?.appearancePackBaseline);
  if (existingBaseline) {
    warnings.push(
      `سيُستبدل أصل حزمة المظهر السابقة («${existingBaseline.nameAr}») بأصل الحزمة الجديدة («${pack.meta.nameAr}»).`
    );
  }

  return {
    changes,
    warnings,
    preservedIdentityLabelsAr: [
      'اسم المختبر والعنوان وأرقام التواصل والواتساب',
      'أسماء وألقاب المشرفين والأطباء',
      'الشعار والختم والورق المروّس والعلامة المائية',
      'تذييل التقرير والعملة وإعدادات الأمان',
    ],
    replacesExistingBaseline: Boolean(existingBaseline),
    existingBaselineNameAr: existingBaseline?.nameAr,
  };
}

/**
 * Produces a safe appearance-only patch + immutable baseline record.
 * NEVER touches identity fields.
 */
export function buildAppearanceApplyPatch(
  pack: AppearanceThemePack,
  headerStyleToTemplateMap?: Record<string, string>
): { patch: Record<string, any>; baseline: AppearancePackBaselineRecord } {
  const patch: Record<string, any> = {};
  for (const [key, val] of Object.entries(pack.appearance)) {
    if (val === undefined || !APPEARANCE_KEYS_ALLOWED.has(key)) continue;
    patch[key] = val;
  }
  if (patch.headerStyle && headerStyleToTemplateMap?.[patch.headerStyle]) {
    patch.reportTemplate = headerStyleToTemplateMap[patch.headerStyle];
  }
  // Ensure appearance-only theme renders digitally without wiping uploaded logo/letterhead
  patch.headerMode = 'DIGITAL';
  const supLayout = pack.appearance.supervisorsLayout;
  if (supLayout && supLayout.placement && supLayout.placement !== 'inherit') {
    patch.ownerPlacement = supLayout.placement;
    if (supLayout.placement !== 'none') {
      patch.showDoctorInfo = true;
    }
  }

  const baseline: AppearancePackBaselineRecord = {
    packId: pack.meta.packId,
    nameAr: pack.meta.nameAr,
    ...(pack.meta.nameEn ? { nameEn: pack.meta.nameEn } : {}),
    version: pack.meta.version,
    importedAt: new Date().toISOString(),
    fingerprint: computeDeterministicFingerprint(pack.appearance),
    appearance: JSON.parse(JSON.stringify(pack.appearance)),
  };
  patch.appearancePackBaseline = baseline;

  return { patch, baseline };
}

/**
 * Restores ONLY appearance settings from the immutable imported baseline without touching identity.
 */
export function buildRestoreAppearanceFromBaselinePatch(
  baseline: AppearancePackBaselineRecord,
  headerStyleToTemplateMap?: Record<string, string>
): Record<string, any> | null {
  const valid = sanitizeAppearanceBaselineRecord(baseline);
  if (!valid) return null;
  const patch: Record<string, any> = {};
  for (const [key, val] of Object.entries(valid.appearance)) {
    if (val === undefined || !APPEARANCE_KEYS_ALLOWED.has(key)) continue;
    patch[key] = val;
  }
  if (patch.headerStyle && headerStyleToTemplateMap?.[patch.headerStyle]) {
    patch.reportTemplate = headerStyleToTemplateMap[patch.headerStyle];
  }
  const supLayout = valid.appearance.supervisorsLayout;
  if (supLayout && supLayout.placement && supLayout.placement !== 'inherit') {
    patch.ownerPlacement = supLayout.placement;
  }
  patch.appearancePackBaseline = valid;
  return patch;
}

/**
 * Detects whether the current state has been locally modified relative to its imported baseline.
 */
export function isAppearanceModifiedFromBaseline(
  currentState: Record<string, any>,
  baseline?: AppearancePackBaselineRecord | null
): boolean {
  const valid = sanitizeAppearanceBaselineRecord(baseline);
  if (!valid) return false;
  for (const [key, baseVal] of Object.entries(valid.appearance)) {
    if (baseVal === undefined) continue;
    if (JSON.stringify(currentState?.[key] ?? null) !== JSON.stringify(baseVal ?? null)) {
      return true;
    }
  }
  return false;
}

/**
 * Pure, XSS-safe procedural vector side ornament renderer for PDF/HTML reports.
 * Returns empty string when `sideOrnamentStyle` is unset or `'none'` (ZERO change for legacy labs).
 */
export function renderSideOrnamentHtml(
  settings: any,
  paperSize: 'A4' | 'A5' = 'A4'
): string {
  const style = readSideOrnamentStyle(settings);
  if (style === 'none') return '';

  const isBw = settings?.printColorMode === 'BW_ARROWS';
  const color = isBw ? '#0f172a' : readSideOrnamentColor(settings);
  const a5Ov = paperSize === 'A5' ? normalizeA5Overrides(settings?.a5Overrides) : undefined;
  const baseWidth =
    paperSize === 'A5' && a5Ov?.sideOrnamentWidthPx
      ? a5Ov.sideOrnamentWidthPx
      : paperSize === 'A5'
        ? Math.max(8, Math.round(readSideOrnamentWidthPx(settings) * 0.72))
        : readSideOrnamentWidthPx(settings);

  const w = Math.max(8, Math.min(28, baseWidth));

  const buildStripSvg = (side: 'left' | 'right') => {
    const patternId = `labryoSideOrn_${style}_${w}_${side}`;
    let defsHtml = '';
    let shapesHtml = '';

    if (style === 'classic_vine') {
      defsHtml = `
        <pattern id="${patternId}" width="20" height="40" patternUnits="userSpaceOnUse">
          <path d="M10 2 C3 8, 3 15, 10 20 C17 25, 17 32, 10 38 M10 2 C17 8, 17 15, 10 20 C3 25, 3 32, 10 38" fill="none" stroke="${color}" stroke-width="1.5"/>
          <circle cx="10" cy="11" r="1.9" fill="${color}"/>
          <circle cx="10" cy="29" r="1.9" fill="${color}"/>
        </pattern>`;
      shapesHtml = `
        <rect x="1" y="0" width="1.6" height="100%" fill="${color}"/>
        <rect x="17.4" y="0" width="1.6" height="100%" fill="${color}"/>
        <rect x="3" y="0" width="14" height="100%" fill="url(#${patternId})"/>`;
    } else if (style === 'geometric_strip') {
      defsHtml = `
        <pattern id="${patternId}" width="20" height="24" patternUnits="userSpaceOnUse">
          <polygon points="10,2 16,12 10,22 4,12" fill="none" stroke="${color}" stroke-width="1.3"/>
          <circle cx="10" cy="12" r="2" fill="${color}"/>
        </pattern>`;
      shapesHtml = `
        <rect x="1" y="0" width="1.5" height="100%" fill="${color}"/>
        <rect x="17.5" y="0" width="1.5" height="100%" fill="${color}"/>
        <rect x="3" y="0" width="14" height="100%" fill="url(#${patternId})"/>`;
    } else if (style === 'double_rule') {
      shapesHtml = `
        <rect x="4" y="0" width="3" height="100%" fill="${color}"/>
        <rect x="10" y="0" width="1.3" height="100%" fill="${color}" fill-opacity="0.7"/>
        <rect x="14" y="0" width="1.3" height="100%" fill="${color}" fill-opacity="0.35"/>`;
    } else {
      defsHtml = `
        <pattern id="${patternId}" width="20" height="18" patternUnits="userSpaceOnUse">
          <circle cx="10" cy="9" r="2.2" fill="${color}" fill-opacity="0.75"/>
        </pattern>`;
      shapesHtml = `
        <rect x="2" y="0" width="1.2" height="100%" fill="${color}" fill-opacity="0.5"/>
        <rect x="16.8" y="0" width="1.2" height="100%" fill="${color}" fill-opacity="0.5"/>
        <rect x="4" y="0" width="12" height="100%" fill="url(#${patternId})"/>`;
    }

    return `
      <div data-side-ornament="${style}" data-side="${side}" style="position:absolute; top:0; bottom:0; ${side}:2px; width:${w}px; pointer-events:none; opacity:0.92;">
        <svg width="${w}" height="100%" viewBox="0 0 20 800" preserveAspectRatio="none" style="display:block; width:100%; height:100%;">
          ${defsHtml ? `<defs>${defsHtml}</defs>` : ''}
          ${shapesHtml}
        </svg>
      </div>`;
  };

  return `${buildStripSvg('right')}${buildStripSvg('left')}`;
}

export interface FlexibleSupervisorsRenderOptions {
  paperSize: 'A4' | 'A5';
  nameColor: string;
  titleColor: string;
  dividerColor?: string;
  cardBorderColor?: string;
  cardBg?: string;
  showSignLine?: boolean;
  isFooter?: boolean;
  fullWidthRow?: boolean;
}

/**
 * Returns `true` when `settings` reflects an imported appearance pack or active
 * appearance-pack-only visual extensions (keeps legacy reports untouched when `false`).
 */
export function hasImportedAppearancePackActive(settings: any): boolean {
  if (!isPlainRecord(settings)) return false;
  if (sanitizeAppearanceBaselineRecord(settings.appearancePackBaseline)) return true;
  if (readSideOrnamentStyle(settings) !== 'none') return true;
  if (isPlainRecord(settings.supervisorsLayout)) {
    const layout = normalizeSupervisorsLayout(settings.supervisorsLayout);
    if (layout.mode !== 'default') return true;
  }
  if (normalizeA5Overrides(settings.a5Overrides)) return true;
  return false;
}

interface ParsedRgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseSafeColorToRgba(val: unknown): { css: string; rgba: ParsedRgbaColor } | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 64 || /[<>;{}"'\\`]/.test(trimmed)) return null;

  const hexMatch = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { css: trimmed, rgba: { r, g, b, a } };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { css: trimmed, rgba: { r, g, b, a } };
  }

  const rgbMatch = trimmed.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/i
  );
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const a = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    if (r <= 255 && g <= 255 && b <= 255 && a >= 0 && a <= 1) {
      return { css: trimmed, rgba: { r, g, b, a } };
    }
  }

  return null;
}

function relativeLuminanceRgb(r: number, g: number, b: number): number {
  const toLinear = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatioAgainstLightBg(
  fg: ParsedRgbaColor,
  bg: { r: number; g: number; b: number }
): number {
  const effR = fg.r * fg.a + bg.r * (1 - fg.a);
  const effG = fg.g * fg.a + bg.g * (1 - fg.a);
  const effB = fg.b * fg.a + bg.b * (1 - fg.a);
  const lFg = relativeLuminanceRgb(effR, effG, effB);
  const lBg = relativeLuminanceRgb(bg.r, bg.g, bg.b);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function hasSufficientPatientBoxContrast(fg: ParsedRgbaColor): boolean {
  // Patient meta boxes render on `#ffffff` (classic_box) or `#f8fafc` (grid/cards/compact/ribbon).
  // Require WCAG AA (>= 4.5:1) against both surfaces so Sample ID never disappears on screen or PDF.
  const onWhite = contrastRatioAgainstLightBg(fg, { r: 255, g: 255, b: 255 });
  const onSlate50 = contrastRatioAgainstLightBg(fg, { r: 248, g: 250, b: 252 });
  return Math.min(onWhite, onSlate50) >= 4.5;
}

/**
 * Ensures the Sample ID text inside `renderPatientMetaBox` always has sufficient WCAG AA
 * contrast (>= 4.5:1) on light patient-box surfaces whenever an imported appearance pack
 * is active — even when the pack specifies light `headerBgColor` or light primary colors.
 *
 * Returns `null` when no imported appearance pack is active, leaving legacy reports untouched.
 */
export function resolveImportedAppearanceSampleIdColor(
  settings: any,
  primaryColFallback?: string
): string | null {
  if (!hasImportedAppearancePackActive(settings)) return null;
  if (settings?.printColorMode === 'BW_ARROWS') return '#000000';

  const candidates = [
    settings?.headerBgColor,
    primaryColFallback,
    settings?.primaryColor,
    settings?.labNameColor,
    settings?.textColor,
  ];

  for (const raw of candidates) {
    const parsed = parseSafeColorToRgba(raw);
    if (parsed && hasSufficientPatientBoxContrast(parsed.rgba)) {
      return parsed.css;
    }
  }

  return '#0f172a';
}

/**
 * Returns `true` when `supervisorsLayout` requests an explicit horizontal multi-column
 * layout (`split_edges`, `side_by_side`, or `two_columns`) that must render in an
 * independent full-width row rather than inside a narrow identity column.
 */
export function isFullRowFlexibleSupervisorsMode(settings: any): boolean {
  const rawLayout = settings?.supervisorsLayout;
  if (!isPlainRecord(rawLayout)) return false;
  const layout = normalizeSupervisorsLayout(rawLayout);
  return (
    layout.mode === 'split_edges' ||
    layout.mode === 'side_by_side' ||
    layout.mode === 'two_columns'
  );
}

/**
 * Renders flexible side-by-side / split-edges / two-columns / stacked dual supervisors
 * with independent primary & secondary name font sizes and A4/A5 overrides.
 *
 * Horizontal modes always use a strict CSS Grid (`minmax(0, 1fr)` tracks without `flex-wrap`
 * or fixed pixel `min-width`) so supervisors remain strictly horizontal on both A4 and A5
 * while allowing long names/titles to wrap cleanly inside each column with zero overlap.
 *
 * Returns `null` whenever `supervisorsLayout.mode` is unset or `'default'`,
 * preserving 100% legacy rendering byte-for-byte.
 */
export function renderFlexibleSupervisorsHtml(
  supervisors: Array<{ name: string; title: string }>,
  settings: any,
  opts: FlexibleSupervisorsRenderOptions
): string | null {
  const rawLayout = settings?.supervisorsLayout;
  if (!isPlainRecord(rawLayout)) return null;
  const layout = normalizeSupervisorsLayout(rawLayout);
  if (layout.mode === 'default') return null;

  const list = (supervisors || []).filter((s) => s && (s.name || s.title));
  if (list.length === 0) return null;

  const isA5 = opts.paperSize === 'A5';
  const a5Ov = isA5 ? normalizeA5Overrides(settings?.a5Overrides) : undefined;
  const pSize =
    isA5 && a5Ov?.primaryNameFontSizePx
      ? a5Ov.primaryNameFontSizePx
      : isA5
        ? Math.max(8.5, Number((layout.primaryNameFontSizePx * 0.82).toFixed(1)))
        : layout.primaryNameFontSizePx;
  const sSize =
    isA5 && a5Ov?.secondaryNameFontSizePx
      ? a5Ov.secondaryNameFontSizePx
      : isA5
        ? Math.max(8.5, Number((layout.secondaryNameFontSizePx * 0.82).toFixed(1)))
        : layout.secondaryNameFontSizePx;
  const tSize = isA5
    ? Math.max(7.8, Number((layout.titleFontSizePx * 0.84).toFixed(1)))
    : layout.titleFontSizePx;
  const rawGapPx = isA5 ? Math.max(8, Math.round(layout.gapPx * 0.72)) : Math.max(8, layout.gapPx);
  const colGapPx =
    layout.distribution === 'compact'
      ? Math.max(8, Math.round(rawGapPx * 0.65))
      : rawGapPx;
  const rowGapPx = Math.max(4, Math.round(rawGapPx * 0.45));

  const isStacked = layout.mode === 'stacked';
  const colCount = isStacked
    ? 1
    : list.length === 1
      ? 1
      : list.length === 2
        ? 2
        : layout.mode === 'two_columns'
          ? 2
          : Math.min(3, list.length);

  // For two-supervisor split_edges / space_between without divider or bordered cards, pin
  // slot 1 to the start (right in RTL) and slot 2 to the end (left in RTL) inside equal
  // `minmax(0, 1fr)` tracks so short labels hug opposite edges and long labels wrap inside
  // their own column with guaranteed separation and zero overlap.
  const useEdgePinnedPair =
    !isStacked &&
    list.length === 2 &&
    !layout.showDivider &&
    !opts.cardBorderColor &&
    (layout.mode === 'split_edges' || layout.distribution === 'space_between');

  const pairWidthLimitCss =
    !isStacked && list.length >= 2 && !useEdgePinnedPair
      ? layout.distribution === 'center_pair'
        ? `max-width:${isA5 ? '94%' : '84%'}; margin-left:auto; margin-right:auto;`
        : layout.distribution === 'compact'
          ? `max-width:${isA5 ? '92%' : '76%'};`
          : ''
      : '';

  const containerCss = isStacked
    ? `display:flex; flex-direction:column; gap:${rowGapPx}px; width:100%; box-sizing:border-box;`
    : `display:grid; grid-template-columns:repeat(${colCount}, minmax(0, 1fr)); column-gap:${colGapPx}px; row-gap:${rowGapPx}px; width:100%; box-sizing:border-box; align-items:start; ${pairWidthLimitCss}`;

  const dividerColor = opts.dividerColor || 'rgba(100,116,139,0.4)';

  const itemsHtml = list
    .map((sup, idx) => {
      const nameSize = idx === 0 ? pSize : idx === 1 ? sSize : Math.min(pSize, sSize);
      const itemAlign =
        layout.mode === 'split_edges' && list.length === 2
          ? layout.alignment === 'center'
            ? 'center'
            : idx === 0
              ? 'right'
              : 'left'
          : layout.alignment;

      const justifySelfCss = useEdgePinnedPair
        ? idx === 0
          ? 'justify-self:start;'
          : 'justify-self:end;'
        : 'width:100%;';

      const divCss =
        layout.showDivider && !isStacked && colCount > 1 && idx % colCount > 0
          ? `border-right:1.5px solid ${dividerColor}; padding-right:${Math.max(8, Math.round(colGapPx * 0.55))}px;`
          : '';
      const cardCss = opts.cardBorderColor
        ? `background:${opts.cardBg || 'transparent'}; border:1px solid ${opts.cardBorderColor}; border-radius:6px; padding:${isA5 ? '4px 8px' : '6px 11px'};`
        : '';

      const signLineAlignCss =
        itemAlign === 'center'
          ? 'margin-left:auto; margin-right:auto;'
          : itemAlign === 'left'
            ? 'margin-right:auto;'
            : 'margin-left:auto;';

      const safeSupName = sup.name ? String(sup.name).replace(/</g, '&lt;').replace(/>/g, '&gt;') : '';
      const safeSupTitle = sup.title ? String(sup.title).replace(/</g, '&lt;').replace(/>/g, '&gt;') : '';
      return `
        <div data-supervisor-slot="${idx + 1}" style="${justifySelfCss} min-width:0; max-width:100%; box-sizing:border-box; text-align:${itemAlign}; overflow-wrap:anywhere; word-break:break-word; ${divCss} ${cardCss}">
          ${safeSupName ? `<div style="font-size:${nameSize}px; font-weight:900; color:${opts.nameColor}; line-height:1.25; white-space:normal; overflow-wrap:anywhere; word-break:break-word;">${safeSupName}</div>` : ''}
          ${safeSupTitle ? `<div style="font-size:${tSize}px; font-weight:700; color:${opts.titleColor}; margin-top:2px; line-height:1.3; white-space:normal; overflow-wrap:anywhere; word-break:break-word;">${safeSupTitle}</div>` : ''}
          ${
            opts.showSignLine
              ? `<div style="margin-top:${isA5 ? 6 : 9}px; border-bottom:1.2px dashed #475569; width:${isA5 ? 78 : 108}px; max-width:100%; ${signLineAlignCss}"></div>`
              : ''
          }
        </div>`;
    })
    .join('');

  const topMarginPx = opts.isFooter || opts.fullWidthRow ? 0 : 4;
  return `<div data-supervisors-layout="${escapeHtmlSafe(layout.mode)}" data-supervisors-row="${isStacked ? 'stacked' : 'horizontal'}" dir="rtl" style="margin-top:${topMarginPx}px; ${containerCss}">${itemsHtml}</div>`;
}
