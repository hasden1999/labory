/**
 * PrintBody: Handles the clinical report body generation, test grouping (Category or Specialty),
 * and workstation rendering (General Tests, CBC, GUE, GSE, SFA). Owned by Agent B.
 */

import {
  calculateLipidPanel,
  LIPID_REFERENCE_SOURCES,
  LIPID_CATALOG_IDS,
  normalizeLipidUnit,
  classifyResultRange,
  computeAllDerivedTests,
  computeHomaIrFromTestEntries,
  isHomaIrTest,
  formatClinicalAge,
  groupTests,
  CANONICAL_SPECIALTIES,
  CANONICAL_TEST_GROUPS,
  normalizeSectionToEnglish,
  isGenericReferenceRangeLabel,
  isNormalcyLabel,
  normalizeStandardRangeLabelToEnglish,
  normalizeClinicalGender,
  parseClinicalNumericValue,
  parseManualFlagOverride,
  parseSampleClinicalContext,
  filterRangesForPatientDisplay,
  formatClinicalContextForReport,
  isArchitecturalTemplate,
} from '@lab-manager/domain';
import { resolveReferenceRange } from '../../../../../lib/orderHelpers';
import { evaluateClinicalResult } from '../../../../../lib/formatters';
import {
  readPrintColorMode,
  readRefRangeFontWeight,
  readSpecialFormLineSpacingPct,
  readUnitFontWeight,
} from '../../../../../lib/printDesignExtensions';
import {
  hasEffectiveCustomSimpleFormResult,
  parseCustomSimpleFormResult,
  renderCustomSimpleFormBodyHtml,
  resolveCustomSimpleFormForTest,
} from '../../../../../lib/customSimpleForms';
import { resolveDisplayCategorySection } from '../../../../../lib/sectionDisplay';
import {
  renderCbcTemplate,
  parseCbcData as parseCbcDataFromTemplates,
  ParsedCbc as ParsedCbcFromTemplates,
  type PriorCbcVisit,
} from './cbc/CbcPrintTemplates';
import { renderSfaReportPages, type PriorSfaVisit } from './sfa/SfaPrintTemplate';
import {
  canonicalizeGueFlagKey,
  evaluateGueEntry,
  formatGueMicroscopicHpf,
  parseGueDisplayMeta,
  parseGueFlagOverrides,
  type GueFieldFlagMap,
  type GueSection,
} from '../../../../../lib/gueEvaluation';
import {
  canonicalizeGseFlagKey,
  evaluateGseEntry,
  evaluateGseParameter,
  formatGseMicroscopicHpf,
  isDirectionalGseNumericEntry,
  parseGseDisplayMeta,
  parseGseFlagOverrides,
  type GseFieldFlagMap,
} from '../../../../../lib/gseEvaluation';
import {
  evaluateBloodFilmSection,
  evaluateBodyFluidParameter,
  extractClinicalFieldFlags,
} from '../../../../../lib/bodyFluidEvaluation';
import {
  evaluateHvsSwabParameter,
  HVS_IDEAL_RANGES,
} from '../../../../../lib/hvsEvaluation';
import {
  matchAmhBracketForAge,
  resolveAmhEffectiveRanges,
  resolveBhcgEffectiveRanges,
  resolveCoagEffectiveRanges,
  resolveGueEffectiveRanges,
  resolveHvsEffectiveRanges,
  resolveOgttEffectiveRanges,
  hasSpecializedRangeCustomization,
} from '../../../../../lib/specializedFormRanges';
import {
  evaluateOgttCurve,
  isMeaningfulUrineEntry,
  resolveOgttProtocolDefinition,
  type OgttTimepointKey,
} from '../../../../../lib/ogttProtocol';
import {
  isCbcTest,
  isSfaTest,
  isGueTest,
  isGseTest,
  isAmhTest,
  isBhcgTest,
  isCultureTest,
  isGeneralTest,
  detectSpecializedClinicalForm,
  SpecializedClinicalFormType,
} from '../../../../../lib/testClassifier';
import {
  formatAntibodySubtestName,
  getAntibodySubfields,
  hasStructuredAntibodySubfields,
  parseAntibodySubfieldValues,
} from '../../../../../lib/qualitativeResultOptions';
import {
  renderPrintHeader,
  renderPatientMetaBox,
  escapeHtml,
  toEnglishDigits,
  formatEnglishDate,
  PrintHeaderParams,
  PatientMetaBoxParams,
} from './PrintHeader';
import { hasModernBottomFooterEnabled } from './ReportFooterBuilder';

export {
  isCbcTest,
  isSfaTest,
  isGueTest,
  isGseTest,
  isAmhTest,
  isBhcgTest,
  isCultureTest,
  isGeneralTest,
  LIPID_CATALOG_IDS,
  normalizeLipidUnit,
};

export function getReportEnglishTestName(test: any): string {
  if (!test) return 'Unknown Test';
  const rawName = String(test.name || '').trim();
  const rawCode = String(test.code || test.testCode || '').trim();

  // If no Arabic characters, use name
  if (rawName && !/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(rawName)) {
    return rawName;
  }

  // If name has English in parentheses e.g. "باقة دهون الدم (Lipid Panel)"
  const parenMatch = rawName.match(/\(([A-Za-z0-9\s&,.'\/\-+]+)\)/);
  if (parenMatch && parenMatch[1].trim().length > 1) {
    return parenMatch[1].trim();
  }

  // Fallback to code if name contains Arabic
  if (rawCode) {
    return rawCode;
  }

  return rawName || 'Test';
}

export function getReportEnglishCategory(cat: string): string {
  return normalizeSectionToEnglish(cat);
}

export function getReportEnglishSampleType(sampleType: string): string {
  if (!sampleType) return 'Serum';
  const trimmed = String(sampleType).trim();

  const map: Record<string, string> = {
    'محسوب': 'Calculated',
    'دم كامل (EDTA)': 'Whole Blood (EDTA)',
    'دم كامل (Citrate)': 'Whole Blood (Citrate)',
    'دم كامل': 'Whole Blood',
    'بلازما (Sodium Citrate)': 'Plasma (Sodium Citrate)',
    'بلازما (EDTA مفصولة فوراً)': 'Plasma (EDTA Immediate)',
    'بلازما (EDTA مبردة)': 'Chilled Plasma (EDTA)',
    'بلازما': 'Plasma',
    'مصل الدم (Serum)': 'Serum',
    'مصل': 'Serum',
    'إدرار عشوائي': 'Random Urine',
    'إدرار صباحي': 'Morning Urine',
    'إدرار 24 ساعة': '24-Hour Urine',
    'إدرار طازج': 'Fresh Urine',
    'إدرار': 'Urine',
    'عينة خروج': 'Stool Sample',
    'خروج': 'Stool',
    'سائل منوي (Semen)': 'Seminal Fluid',
    'دم شعيري (Capillary)': 'Capillary Blood',
    'دم كامل (أنابيب زجاجية)': 'Whole Blood (Glass Tubes)',
    'مسحة': 'Swab',
  };

  if (map[trimmed]) return map[trimmed];
  for (const [k, v] of Object.entries(map)) {
    if (trimmed.includes(k)) return v;
  }
  if (!/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(trimmed)) {
    return trimmed;
  }
  return 'Specimen';
}

export function translateQualitativeResult(val: string): string {
  if (!val) return val;
  const str = String(val).trim();

  const map: Record<string, string> = {
    'موجب': 'Positive',
    'إيجابي': 'Positive',
    'سلبي': 'Negative',
    'سالب': 'Negative',
    'طبيعي': 'Normal',
    'غير طبيعي': 'Abnormal',
    'أثر': 'Trace',
    'اثر': 'Trace',
    'نادر': 'Rare',
    'قليل': 'Few',
    'معتدل': 'Moderate',
    'متوسط': 'Moderate',
    'كثير': 'Many',
    'عديد': 'Many',
    'صافي': 'Clear',
    'عكر': 'Turbid',
    'عكر خفيف': 'Slightly Turbid',
    'أصفر': 'Yellow',
    'اصفر': 'Yellow',
    'أصفر شاحب': 'Pale Yellow',
    'أصفر فاتح': 'Light Yellow',
    'أصفر غامق': 'Dark Yellow',
    'كهرماني': 'Amber',
    'أحمر': 'Red / Bloody',
    'احمر': 'Red / Bloody',
    'دموي': 'Bloody',
    'بني': 'Brown',
    'أخضر': 'Green',
    'حامضي': 'Acidic',
    'قاعدي': 'Alkaline',
    'قلوي': 'Alkaline',
    'غير موجود': 'Nil',
    'لا يوجد': 'Nil',
    'معدوم': 'Nil',
    'ممتلئ': 'Full Field',
    'مليء': 'Full Field',
    'شديد العكورة': 'Very Turbid',
    'متماسك': 'Formed',
    'شبه متماسك': 'Semi-Formed',
    'مائي': 'Watery',
    'مخاطي': 'Mucoid',
    'راسب': 'Precipitate',
    'أكثر من': 'More than',
    'أقل من': 'Less than',
    'موجب ضعيف': 'Weakly Positive',
    'موجب قوي': 'Strongly Positive',
    'تفاعل إيجابي': 'Positive Reaction',
    'تفاعل سلبي': 'Negative Reaction',
    'ملاحظة': 'Note',
    'معتمد نهائي': 'Verified (Final)',
    'قيد الانتظار': 'Pending',
  };

  if (map[str]) return map[str];

  let res = str;
  for (const [ar, en] of Object.entries(map)) {
    res = res.replace(new RegExp(`\\b${ar}\\b`, 'g'), en);
  }
  return res;
}

export function translateRefRangeToEnglish(input: string): string {
  if (!input) return '';
  let str = toEnglishDigits(String(input).trim());
  if (!/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(str)) {
    return str;
  }

  // Exact match for generic labels that should become empty
  const genericExact = new Set([
    'للجميع',
    'الجميع',
    'عام',
    'المعدل العام',
    'المعدل الطبيعي',
    'المعدل الطبيعي العام',
    'الطبيعي للجميع',
    'كلا الجنسين',
    'جميع الأعمار',
    'جميع الاعمار',
    'الكل',
  ]);
  if (genericExact.has(str)) {
    return '';
  }

  const replacements: Array<[RegExp, string]> = [
    [/مرحلة ما قبل السكري|ما قبل السكري|ماقبل السكري|معرض للسكري/g, 'Pre-diabetic'],
    [/غير مصاب بالسكري|غير سكري/g, 'Non-diabetic'],
    [/مصاب بالسكري|مرضى السكري|السكري|سكري/g, 'Diabetic'],
    [/لحديثي الولادة|حديثي الولادة|حديثو الولادة|للمواليد|المواليد|مواليد|خدج/g, 'Newborn'],
    [/للأطفال الرضع|الأطفال الرضع|للرضع|الرضع|رضع|للرضيع|رضيع/g, 'Infants'],
    [/للأطفال|للاطفال|الأطفال|الاطفال|اطفال|أطفال|للطفل|طفل/g, 'Children'],
    [/لكبار السن|كبار السن|للمسنين|المسنين/g, 'Elderly'],
    [/للبالغين|البالغين|بالغين|البالغون|للبالغ|بالغ|كبار/g, 'Adults'],
    [/للرجال|للذكور|للذكر|الرجال|رجال|الذكور|ذكور|ذكر/g, 'Male'],
    [/للنساء|للإناث|للاناث|للأنثى|للانثى|النساء|نساء|الإناث|إناث|اناث|أنثى|انثى/g, 'Female'],
    [/لغير الحوامل|غير الحوامل|غير حوامل|غير حامل/g, 'Non-pregnant'],
    [/للحوامل|للحامل|الحوامل|حوامل|حامل/g, 'Pregnant'],
    [/الثلث الأول من الحمل|الثلث الأول|ثلث أول|الثلث الاول/g, '1st Trimester'],
    [/الثلث الثاني من الحمل|الثلث الثاني|ثلث ثاني/g, '2nd Trimester'],
    [/الثلث الثالث من الحمل|الثلث الثالث|ثلث ثالث/g, '3rd Trimester'],
    [/بعد سن اليأس|سن اليأس|انقطاع الطمث|مرحلة سن اليأس/g, 'Menopausal phase'],
    [/الدورة الشهرية|أثناء الدورة الشهرية|مرحلة الدورة الشهرية/g, 'Menstrual cycle'],
    [/منتصف الدورة|منتصف الدورة الشهرية/g, 'Midcycle'],
    [/الطور الجريبي|المرحلة الجريبية/g, 'Follicular Phase'],
    [/طور الإباضة|مرحلة التبويض|التبويض|الإباضة|الاباضة/g, 'Ovulation Phase'],
    [/الطور الأصفري|المرحلة اللوتينية|الطور اللوتيني/g, 'Luteal Phase'],
    [/نقص حاد|نقص شديد/g, 'Severe Deficiency'],
    [/نقص|قصور/g, 'Deficient'],
    [/غير كافٍ|غير كافي|غير كاف/g, 'Insufficient'],
    [/كافٍ|كافي|كاف|مثالي/g, 'Sufficient'],
    [/سمية|تسمم/g, 'Toxicity'],
    [/مرتفع جداً|مرتفع جدا/g, 'Very High'],
    [/منخفض جداً|منخفض جدا/g, 'Very Low'],
    [/مرتفع|عالي/g, 'High'],
    [/منخفض|واطئ/g, 'Low'],
    [/الحد الفاصل|حدي/g, 'Borderline'],
    [/غير طبيعي/g, 'Abnormal'],
    [/المعدل الطبيعي|طبيعي|سليم/g, 'Normal'],
    [/سلبي|سالب/g, 'Negative'],
    [/إيجابي|ايجابي|موجب/g, 'Positive'],
    [/مشكوك فيه|مشبه/g, 'Equivocal'],
    [/للجميع|المعدل العام|عام/g, ''],
    [/أقل أو يساوي|اقل او يساوي/g, '<='],
    [/أكبر أو يساوي|اكبر او يساوي|أكثر أو يساوي/g, '>='],
    [/أقل من|اقل من/g, '<'],
    [/أكثر من|اكثر من|أكبر من|اكبر من/g, '>'],
    [/إلى|الى/g, '-'],
    [/سنوات|سنة|سنين/g, 'Years'],
    [/أشهر|اشهر|شهور|شهر/g, 'Months'],
    [/أسابيع|اسابيع|أسبوع|اسبوع/g, 'Weeks'],
    [/أيام|ايام|يوم/g, 'Days'],
    [/صباحاً|صباحا/g, 'AM'],
    [/مساءً|مساءا|مساء/g, 'PM'],
    [/صائم/g, 'Fasting'],
    [/عشوائي/g, 'Random'],
    [/بعد الأكل|بعد الطعام/g, 'Postprandial'],
  ];

  for (const [regex, replacement] of replacements) {
    str = str.replace(regex, replacement);
  }

  // Strip any residual Arabic letters so patient report remains 100% English
  str = str
    .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\b([A-Za-z][A-Za-z\s-]+?)\s*\(\s*\1\s*\)/gi, '$1')
    .replace(/^[\s:：\-–—]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return str;
}

export function generateHistogramSvg(type: 'WBC' | 'RBC' | 'PLT', points?: number[], width = 200, height = 65): string {
  // AUD-38: Never fabricate synthetic normal curves when no real analyzer histogram points exist
  if (!Array.isArray(points) || points.length < 5) {
    return '';
  }

  let color = '#2563eb';
  let title = 'WBC Histogram';
  let unit = '50 - 450 fL';

  if (type === 'WBC') {
    color = '#16a34a';
    title = 'WBC Histogram';
    unit = '30 - 300 fL';
  } else if (type === 'RBC') {
    color = '#dc2626';
    title = 'RBC Histogram';
    unit = '25 - 250 fL';
  } else {
    color = '#d97706';
    title = 'PLT Histogram';
    unit = '2 - 30 fL';
  }

  const maxVal = Math.max(...points, 1);
  const step = width / (points.length - 1);
  const coords = points.map((p, idx) => {
    const x = (idx * step).toFixed(1);
    const y = (height - 5 - (p / maxVal) * (height - 12)).toFixed(1);
    return `${idx === 0 ? 'M' : 'L'} ${x},${y}`;
  });
  const pathD = coords.join(' ');

  return `
    <div style="border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 8px; background: #ffffff; text-align: center; flex: 1;">
      <div style="font-size: 9.5px; font-weight: 800; color: #0f172a; margin-bottom: 2px; display: flex; justify-content: space-between;" dir="ltr">
        <span>${title}</span>
        <span style="color: #1e293b; font-size: 9px; font-weight: 800;">${unit}</span>
      </div>
      <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="display: block; width: 100%; height: auto; max-height: ${height}px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px;">
        <line x1="0" y1="${height * 0.33}" x2="${width}" y2="${height * 0.33}" stroke="#e2e8f0" stroke-dasharray="2,2" />
        <line x1="0" y1="${height * 0.66}" x2="${width}" y2="${height * 0.66}" stroke="#e2e8f0" stroke-dasharray="2,2" />
        <path d="${pathD} L ${width},${height} L 0,${height} Z" fill="${color}" fill-opacity="0.15" />
        <path d="${pathD}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" />
      </svg>
    </div>
  `;
}

function renderScaledClinicalFindingBadge(
  p: string,
  isPositive?: boolean,
  textColor = '#0f172a',
  badgeFontSize = 11.5,
  lineScale = 1
): string {
  const colonIdx = p.indexOf(':');
  let innerHtml = '';
  if (colonIdx > 0) {
    const key = p.substring(0, colonIdx).trim();
    const val = p.substring(colonIdx + 1).trim();
    innerHtml = `<span style="color: #1e293b; font-weight: 800; white-space: nowrap;">${escapeHtml(key)}:</span> <span${isPositive ? ' class="bw-abnormal-emphasis"' : ''} style="color: ${isPositive ? '#dc2626' : textColor}; font-weight: 800; unicode-bidi: isolate; margin-left: 4px;">${escapeHtml(toEnglishDigits(val))}</span>`;
  } else {
    innerHtml = `<span${isPositive ? ' class="bw-abnormal-emphasis"' : ''} style="color: ${isPositive ? '#dc2626' : textColor}; font-weight: 800; unicode-bidi: isolate;">${escapeHtml(toEnglishDigits(p))}</span>`;
  }

  const borderCol = isPositive ? '#fecaca' : '#e2e8f0';
  const bgCol = isPositive ? '#fef2f2' : '#f8fafc';
  const padV = Number((6 * lineScale).toFixed(1));
  const lhCss = lineScale === 1 ? '' : ` line-height: ${Number((1.4 * lineScale).toFixed(2))};`;
  return `<div style="background: ${bgCol}; border: 1px solid ${borderCol}; padding: ${padV}px 10px; border-radius: 4px; font-size: ${badgeFontSize}px;${lhCss} text-align: left; direction: ltr; unicode-bidi: isolate; display: flex; align-items: center; justify-content: flex-start;">${innerHtml}</div>`;
}

export function renderClinicalFindingBadge(p: string, isPositive?: boolean, textColor = '#0f172a', badgeFontSize = 11.5): string {
  return renderScaledClinicalFindingBadge(p, isPositive, textColor, badgeFontSize, 1);
}

export function parseVerticalPaddingPx(paddingStr?: string): number {
  const m = /^\s*(\d+(?:\.\d+)?)px/i.exec(String(paddingStr || ''));
  return m ? parseFloat(m[1]) : 7;
}

const PRINT_MM_TO_PX = 96 / 25.4;

export interface GeneralRowMetricsPx {
  vPadPx: number;
  tnPx: number;
  effRowFontPx: number;
  effRefFontPx: number;
  singleRowPx: number;
  extraRefLinePx: number;
  extraRowLinePx: number;
  theadPx: number;
}

export function computeGeneralRowMetricsPx(opts: {
  isA5: boolean;
  customCellPadding?: string;
  tableRowSpacing?: string;
  testNameFontSize: number;
  resultValueFontSize: number;
  refRangeFontSize?: number;
  template?: string;
}): GeneralRowMetricsPx {
  const { isA5, customCellPadding, tableRowSpacing, template } = opts;
  const tplUpper = String(template || '').toUpperCase();
  const spacingUpper = String(tableRowSpacing || '').toUpperCase();
  const parsedVPad = customCellPadding
    ? parseVerticalPaddingPx(customCellPadding)
    : spacingUpper === 'COMPACT'
      ? 4
      : spacingUpper === 'RELAXED'
        ? 11
        : 7;
  let vPadPx = isA5 ? Math.min(parsedVPad, 4) : parsedVPad;
  // Honor template-level `!important` cell padding overrides in ReportShellCss / route.ts
  if (tplUpper === 'COMPACT_COLORFUL_A5') {
    vPadPx = 5;
  } else if (tplUpper === 'COMPACT' || tplUpper === 'COMPACT_GRID') {
    vPadPx = 6;
  }

  const tnPx = opts.testNameFontSize || (isA5 ? 10 : 12);
  const rvPx = opts.resultValueFontSize || tnPx;
  const effRowFontPx = Math.max(tnPx, rvPx);
  const effRefFontPx =
    opts.refRangeFontSize ?? (effRowFontPx >= 13.5 ? 12 : effRowFontPx <= 10.5 ? 9.5 : 11);

  const singleRowPx = 2 * vPadPx + effRowFontPx * 1.4 + 1.0;
  // Calibrated to Tajawal (tallest of all 14 bundled offline fonts) at 96 DPI @media print
  const extraRefLinePx = effRefFontPx >= 11.8 && effRefFontPx <= 12.2 ? 17.8 : effRefFontPx * 1.41;
  const extraRowLinePx = effRowFontPx * 1.42;
  const theadFontPx = isA5 ? Math.max(8.5, tnPx - 0.5) : tnPx;
  const theadPx = 2 * vPadPx + theadFontPx * 1.2 + 1.0;

  return {
    vPadPx,
    tnPx,
    effRowFontPx,
    effRefFontPx,
    singleRowPx,
    extraRefLinePx,
    extraRowLinePx,
    theadPx,
  };
}

export function computeGeneralSectionHeaderWeights(opts: {
  isA5: boolean;
  customCellPadding?: string;
  tableRowSpacing?: string;
  testNameFontSize: number;
  resultValueFontSize: number;
  refRangeFontSize?: number;
  template?: string;
}): { specialty: number; group: number; category: number; continued: number } {
  const m = computeGeneralRowMetricsPx(opts);
  const tn = m.tnPx;
  const toWeight = (px: number) => Math.round((px / m.singleRowPx) * 100) / 100;
  return {
    specialty: toWeight(17.0 + 1.4 * tn),
    group: toWeight(11.0 + 1.4 * tn),
    category: toWeight(13.5 + 1.4 * tn),
    continued: toWeight(Math.max(23.5, 9.5 + 1.4 * (tn - 1))),
  };
}

export function computeGeneralPageMaxWeight(opts: {
  isA5: boolean;
  customCellPadding?: string;
  tableRowSpacing?: string;
  testNameFontSize: number;
  resultValueFontSize: number;
  refRangeFontSize?: number;
  topMarginMm?: number;
  bottomMarginMm?: number;
  hasAmendedBanner?: boolean;
  hasModernFooterOwner?: boolean;
  hasModernFooterContact?: boolean;
  headerPaddingY?: number;
  supervisorsInHeaderCount?: number;
  logoWidthMm?: number;
  isPreprinted?: boolean;
  hasLetterheadBg?: boolean;
  hasHeaderQrOrBarcode?: boolean;
  hasFooterQrOrBarcode?: boolean;
  hasPatientBoxBarcode?: boolean;
  showPatientBox?: boolean;
  patientLayout?: string;
  showFooter?: boolean;
  modernFooterOwnerCount?: number;
  includePageBadge?: boolean;
  template?: string;
}): number {
  const {
    isA5,
    hasAmendedBanner = false,
    hasModernFooterOwner = false,
    hasModernFooterContact = false,
    headerPaddingY,
    supervisorsInHeaderCount = 0,
    logoWidthMm,
    isPreprinted = false,
    hasLetterheadBg = false,
    hasHeaderQrOrBarcode,
    hasFooterQrOrBarcode = false,
    hasPatientBoxBarcode = false,
    showPatientBox = true,
    patientLayout = 'grid',
    showFooter = true,
    modernFooterOwnerCount = 1,
    includePageBadge = true,
  } = opts;

  const isPreprintedOrLetterhead = Boolean(isPreprinted || hasLetterheadBg);
  const effTopMarginMm =
    opts.topMarginMm !== undefined && Number.isFinite(Number(opts.topMarginMm))
      ? Number(opts.topMarginMm)
      : isPreprintedOrLetterhead
        ? 35
        : 15;
  const effBottomMarginMm =
    opts.bottomMarginMm !== undefined && Number.isFinite(Number(opts.bottomMarginMm))
      ? Number(opts.bottomMarginMm)
      : isPreprintedOrLetterhead
        ? 25
        : 15;
  const effHasHeaderCodes = hasHeaderQrOrBarcode ?? !isPreprintedOrLetterhead;

  const m = computeGeneralRowMetricsPx(opts);
  const physicalPagePx = isA5 ? 793.7 : 1122.5;
  const cardBorderPx = 3.0;
  const verticalMarginPx = (effTopMarginMm + effBottomMarginMm) * PRINT_MM_TO_PX;
  const usableInnerPx = physicalPagePx - cardBorderPx - verticalMarginPx;

  let headerPx: number;
  if (isPreprintedOrLetterhead) {
    // PrintHeader early-returns on preprinted/letterhead (20px spacer or compact codes strip);
    // digital header penalties (headerPaddingY, supervisors, logoWidthMm) must NOT apply.
    headerPx = effHasHeaderCodes ? (isA5 ? 58 : 72) : 20;
  } else {
    headerPx = isA5 ? (effHasHeaderCodes ? 146 : 106) : (effHasHeaderCodes ? 156 : 130);
    if (typeof headerPaddingY === 'number' && Number.isFinite(headerPaddingY) && headerPaddingY > 14) {
      headerPx += (headerPaddingY - 14) * (isA5 ? 1.5 : 2.0);
    }
    if (supervisorsInHeaderCount >= 2) {
      headerPx += (supervisorsInHeaderCount - 1) * (isA5 ? 20 : 24);
    }
    if (typeof logoWidthMm === 'number' && Number.isFinite(logoWidthMm) && logoWidthMm > 24) {
      headerPx += (logoWidthMm - 24) * (isA5 ? 1.8 : 2.5);
    }
  }

  let patientPx = 0;
  if (showPatientBox) {
    const lay = String(patientLayout || 'grid').toLowerCase();
    if (isA5) {
      patientPx = lay === 'editorial_ribbon' || lay === 'compact' ? 56 : lay === 'cards' ? 66 : 74;
      if (hasPatientBoxBarcode) patientPx += 39;
    } else {
      patientPx =
        lay === 'editorial_ribbon'
          ? 48
          : lay === 'compact'
            ? 65
            : lay === 'classic_box'
              ? 75
              : lay === 'cards'
                ? 78
                : 94;
    }
  }
  if (hasAmendedBanner) {
    patientPx += isA5 ? 46 : 56;
  }

  // Up to 3 owner cards fit horizontally on 1 row on both A4 and A5
  const extraOwnerRows = hasModernFooterOwner
    ? Math.max(0, Math.ceil(Math.max(1, modernFooterOwnerCount) / 3) - 1)
    : 0;
  const extraOwnerRowPx = extraOwnerRows * (isA5 ? 58 : 72);

  let footerPx: number;
  if (hasModernFooterOwner && hasModernFooterContact) {
    footerPx = (isA5 ? (hasFooterQrOrBarcode ? 130 : 121) : 130) + extraOwnerRowPx;
  } else if (hasModernFooterOwner) {
    footerPx = (isA5 ? (hasFooterQrOrBarcode ? 88 : 78) : 98) + extraOwnerRowPx;
  } else if (hasModernFooterContact) {
    footerPx = isA5 ? (hasFooterQrOrBarcode ? 98 : 60) : (hasFooterQrOrBarcode ? 98 : 55);
  } else if (!showFooter) {
    footerPx = hasFooterQrOrBarcode ? 58 : 0;
  } else {
    footerPx = isA5 ? (hasFooterQrOrBarcode ? 82 : 64) : (hasFooterQrOrBarcode ? 82 : 52);
  }

  const tableMarginBottomPx = isA5 ? 10 : 20;
  const pageBadgePx = includePageBadge ? 20 : 0;
  const safetyBufferPx = isA5 ? 14 : 16;

  const tbodyBudgetPx =
    usableInnerPx -
    headerPx -
    patientPx -
    footerPx -
    m.theadPx -
    tableMarginBottomPx -
    pageBadgePx -
    safetyBufferPx;
  const rawWeight = tbodyBudgetPx / m.singleRowPx;
  return Math.max(isA5 ? 4 : 6, Math.round(rawWeight * 100) / 100);
}

export function computeGeneralTestRowWeight(
  subT: any,
  opts: {
    printRangeScope?: string;
    testName?: string;
    resultValue?: string;
    isA5?: boolean;
    customCellPadding?: string;
    tableRowSpacing?: string;
    testNameFontSize?: number;
    resultValueFontSize?: number;
    refRangeFontSize?: number;
    hasPreviousColumn?: boolean;
    hasPriorDate?: boolean;
    template?: string;
    renderedRangeRowsOverride?: any[];
    extraHintLine?: boolean;
  } = {}
): number {
  const isA5 = Boolean(opts.isA5);
  const printScope = String(opts.printRangeScope || 'ALL').toUpperCase();
  const rRanges: any[] = Array.isArray(opts.renderedRangeRowsOverride)
    ? opts.renderedRangeRowsOverride
    : Array.isArray(subT?.test?.referenceRanges)
      ? subT.test.referenceRanges
      : [];

  const m = computeGeneralRowMetricsPx({
    isA5,
    customCellPadding: opts.customCellPadding ?? (isA5 ? '4px 6px' : '7px 10px'),
    tableRowSpacing: opts.tableRowSpacing,
    testNameFontSize: opts.testNameFontSize ?? (isA5 ? 10 : 12),
    resultValueFontSize: opts.resultValueFontSize ?? (isA5 ? 10 : 12),
    refRangeFontSize: opts.refRangeFontSize ?? (isA5 ? 9 : 11),
    template: opts.template,
  });

  const baseRefWrap = isA5
    ? (opts.hasPreviousColumn ? 29 : 43) * (10 / m.effRefFontPx)
    : (opts.hasPreviousColumn ? 38 : 50) * (12 / m.effRefFontPx);
  const refWrapChars = Math.max(18, Math.round(baseRefWrap));

  let rangeLines = 1;
  let hasMultiBracketHighlight = false;
  const forceMultiRowCount = Boolean(Array.isArray(opts.renderedRangeRowsOverride) && opts.renderedRangeRowsOverride.length > 1);
  if (printScope !== 'APPLICABLE_ONLY' || forceMultiRowCount) {
    if (rRanges.length > 1) {
      hasMultiBracketHighlight = true;
      rangeLines = rRanges.reduce((acc, r) => {
        const lbl = String(r?.label || '').trim();
        const txt = String(r?.text || '').trim();
        const valLen = txt ? txt.length : 10;
        const approxLen = lbl ? lbl.length + 2 + valLen : valLen;
        return acc + Math.max(1, Math.ceil(approxLen / refWrapChars));
      }, 0);
    } else if (rRanges.length === 1) {
      const r = rRanges[0];
      const lbl = String(r?.label || '').trim();
      const txt = String(r?.text || '').trim();
      const approxLen = (lbl ? lbl.length + 2 : 0) + (txt ? txt.length : 10);
      rangeLines = Math.max(1, Math.ceil(approxLen / refWrapChars));
    } else {
      const rawRef = String(subT?.test?.refRangeText ?? subT?.refRangeText ?? '').trim();
      if (rawRef) {
        let segs = rawRef.split(/\r?\n|\||;/).map((s) => s.trim()).filter(Boolean);
        if (segs.length < 2 && /\s+\/\s+/.test(rawRef)) {
          segs = rawRef.split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
        }
        hasMultiBracketHighlight = segs.length > 1;
        rangeLines = segs.reduce((acc, s) => acc + Math.max(1, Math.ceil(s.length / refWrapChars)), 0) || 1;
      }
    }
  } else {
    const rawRef = String(subT?.test?.refRangeText ?? subT?.refRangeText ?? '').trim();
    if (rRanges.length === 0 && rawRef && !/\r?\n|\||;/.test(rawRef) && rawRef.length > refWrapChars) {
      rangeLines = Math.ceil(rawRef.length / refWrapChars);
    }
  }
  if (opts.extraHintLine) {
    rangeLines += 1;
  }

  const nameWrapChars = isA5
    ? Math.max(16, Math.round((opts.hasPreviousColumn ? 21 : 25) * (11 / m.effRowFontPx)))
    : Math.max(22, Math.round((opts.hasPreviousColumn ? 28 : 34) * (13.5 / m.effRowFontPx)));
  const nameStr = String(opts.testName ?? subT?.__subtestName ?? subT?.test?.name ?? subT?.name ?? '').trim();
  const nameLines = nameStr.length > nameWrapChars ? Math.ceil(nameStr.length / nameWrapChars) : 1;

  const resStr = String(opts.resultValue ?? subT?.resultValue ?? '').trim();
  const resLines = resStr.includes('\n')
    ? resStr.split('\n').length
    : resStr.length > 12 && resStr.includes(' ')
      ? 2
      : 1;

  const refContentPx =
    m.effRefFontPx * 1.4 +
    Math.max(0, rangeLines - 1) * m.extraRefLinePx +
    (hasMultiBracketHighlight ? 2.0 : 0);
  const nameOrResLines = Math.max(nameLines, resLines);
  const nameResContentPx = m.effRowFontPx * 1.4 + Math.max(0, nameOrResLines - 1) * m.extraRowLinePx;
  const prevContentPx = opts.hasPriorDate ? m.effRowFontPx * 1.4 + 13.0 : m.effRowFontPx * 1.4;

  const tallestContentPx = Math.max(refContentPx, nameResContentPx, prevContentPx);
  const rowTotalPx = 2 * m.vPadPx + tallestContentPx + 1.0;

  if (rowTotalPx <= m.singleRowPx + 0.5) return 1.0;
  return Math.round((rowTotalPx / m.singleRowPx) * 100) / 100;
}

export interface HvsAdaptiveLayout {
  tier: 'XL' | 'L' | 'M' | 'S' | 'XS' | 'MIN';
  availablePx: number;
  estimatedPx: number;
  paramFontSize: number;
  resultFontSize: number;
  idealFontSize: number;
  headFontSize: number;
  secFontSize: number;
  bannerTitleSize: number;
  bannerSubtitleSize: number;
  bannerBadgeSize: number;
  bannerPad: string;
  bannerMarginBottom: string;
  bannerSingleLine: boolean;
  bannerRadius: string;
  tableRadius: string;
  sheetMarginTop: string;
  headPad: string;
  secPad: string;
  rowPad: string;
  lineHeight: string;
  notesMarginTop: string;
  notesPad: string;
  notesFontSize: number;
  colParamPct: number;
  colResultPct: number;
  colIdealPct: number;
}

interface HvsTierSpec {
  tier: HvsAdaptiveLayout['tier'];
  paramFontSize: number;
  resultFontSize: number;
  idealFontSize: number;
  headFontSize: number;
  secFontSize: number;
  bannerTitleSize: number;
  bannerSubtitleSize: number;
  bannerBadgeSize: number;
  bannerVPad: number;
  bannerHPad: number;
  bannerMb: number;
  bannerSingleLine: boolean;
  sheetMt: number;
  headVPad: number;
  headHPad: number;
  secVPad: number;
  secHPad: number;
  rowVPad: number;
  rowHPad: number;
  lineHeightNum: number;
  notesMt: number;
  notesVPad: number;
  notesHPad: number;
  notesFontSize: number;
}

const HVS_A4_TIERS: readonly HvsTierSpec[] = [
  {
    tier: 'XL',
    paramFontSize: 14,
    resultFontSize: 14,
    idealFontSize: 12.8,
    headFontSize: 12.5,
    secFontSize: 12.5,
    bannerTitleSize: 16,
    bannerSubtitleSize: 11.5,
    bannerBadgeSize: 11.5,
    bannerVPad: 9,
    bannerHPad: 16,
    bannerMb: 11,
    bannerSingleLine: false,
    sheetMt: 6,
    headVPad: 6.5,
    headHPad: 10,
    secVPad: 5.5,
    secHPad: 10,
    rowVPad: 6.5,
    rowHPad: 10,
    lineHeightNum: 1.3,
    notesMt: 9,
    notesVPad: 8,
    notesHPad: 12,
    notesFontSize: 13,
  },
  {
    tier: 'L',
    paramFontSize: 13.5,
    resultFontSize: 13.5,
    idealFontSize: 12.4,
    headFontSize: 12,
    secFontSize: 12,
    bannerTitleSize: 15.5,
    bannerSubtitleSize: 11,
    bannerBadgeSize: 11,
    bannerVPad: 8,
    bannerHPad: 15,
    bannerMb: 9,
    bannerSingleLine: false,
    sheetMt: 5,
    headVPad: 5.5,
    headHPad: 10,
    secVPad: 4.5,
    secHPad: 10,
    rowVPad: 5.2,
    rowHPad: 10,
    lineHeightNum: 1.28,
    notesMt: 8,
    notesVPad: 7,
    notesHPad: 11,
    notesFontSize: 12.5,
  },
  {
    tier: 'M',
    paramFontSize: 13,
    resultFontSize: 13,
    idealFontSize: 12,
    headFontSize: 11.5,
    secFontSize: 11.5,
    bannerTitleSize: 14.5,
    bannerSubtitleSize: 10.5,
    bannerBadgeSize: 10.5,
    bannerVPad: 6.5,
    bannerHPad: 13,
    bannerMb: 7,
    bannerSingleLine: false,
    sheetMt: 4,
    headVPad: 4.5,
    headHPad: 9,
    secVPad: 3.8,
    secHPad: 9,
    rowVPad: 4.2,
    rowHPad: 9,
    lineHeightNum: 1.24,
    notesMt: 6.5,
    notesVPad: 5.5,
    notesHPad: 10,
    notesFontSize: 12,
  },
  {
    tier: 'S',
    paramFontSize: 12.2,
    resultFontSize: 12.2,
    idealFontSize: 11.4,
    headFontSize: 11,
    secFontSize: 11,
    bannerTitleSize: 13.5,
    bannerSubtitleSize: 9.8,
    bannerBadgeSize: 9.8,
    bannerVPad: 5,
    bannerHPad: 12,
    bannerMb: 5.5,
    bannerSingleLine: false,
    sheetMt: 3,
    headVPad: 3.5,
    headHPad: 8,
    secVPad: 2.8,
    secHPad: 8,
    rowVPad: 3.0,
    rowHPad: 8,
    lineHeightNum: 1.2,
    notesMt: 5.5,
    notesVPad: 4.5,
    notesHPad: 9,
    notesFontSize: 11.4,
  },
  {
    tier: 'XS',
    paramFontSize: 11.5,
    resultFontSize: 11.5,
    idealFontSize: 10.6,
    headFontSize: 10.2,
    secFontSize: 10.2,
    bannerTitleSize: 12.5,
    bannerSubtitleSize: 9.2,
    bannerBadgeSize: 9.2,
    bannerVPad: 3.8,
    bannerHPad: 10,
    bannerMb: 4.5,
    bannerSingleLine: true,
    sheetMt: 2,
    headVPad: 2.5,
    headHPad: 7,
    secVPad: 2.0,
    secHPad: 7,
    rowVPad: 2.1,
    rowHPad: 7,
    lineHeightNum: 1.15,
    notesMt: 4.5,
    notesVPad: 3.8,
    notesHPad: 8,
    notesFontSize: 10.8,
  },
  {
    tier: 'MIN',
    paramFontSize: 10.4,
    resultFontSize: 10.4,
    idealFontSize: 9.6,
    headFontSize: 9.4,
    secFontSize: 9.4,
    bannerTitleSize: 11.2,
    bannerSubtitleSize: 8.5,
    bannerBadgeSize: 8.5,
    bannerVPad: 2.5,
    bannerHPad: 9,
    bannerMb: 3,
    bannerSingleLine: true,
    sheetMt: 1,
    headVPad: 1.6,
    headHPad: 6,
    secVPad: 1.2,
    secHPad: 6,
    rowVPad: 1.3,
    rowHPad: 6,
    lineHeightNum: 1.09,
    notesMt: 3,
    notesVPad: 3,
    notesHPad: 7,
    notesFontSize: 9.8,
  },
];

const HVS_A5_TIERS: readonly HvsTierSpec[] = [
  {
    tier: 'L',
    paramFontSize: 10.6,
    resultFontSize: 10.6,
    idealFontSize: 9.6,
    headFontSize: 9.8,
    secFontSize: 9.8,
    bannerTitleSize: 12,
    bannerSubtitleSize: 8.8,
    bannerBadgeSize: 8.8,
    bannerVPad: 5.5,
    bannerHPad: 10,
    bannerMb: 6,
    bannerSingleLine: false,
    sheetMt: 3,
    headVPad: 3.5,
    headHPad: 7,
    secVPad: 2.8,
    secHPad: 7,
    rowVPad: 3.4,
    rowHPad: 7,
    lineHeightNum: 1.22,
    notesMt: 5,
    notesVPad: 4.5,
    notesHPad: 8,
    notesFontSize: 10,
  },
  {
    tier: 'M',
    paramFontSize: 10.2,
    resultFontSize: 10.2,
    idealFontSize: 9.2,
    headFontSize: 9.4,
    secFontSize: 9.4,
    bannerTitleSize: 11.2,
    bannerSubtitleSize: 8.2,
    bannerBadgeSize: 8.2,
    bannerVPad: 4.5,
    bannerHPad: 9,
    bannerMb: 4.5,
    bannerSingleLine: false,
    sheetMt: 2.5,
    headVPad: 2.8,
    headHPad: 6,
    secVPad: 2.2,
    secHPad: 6,
    rowVPad: 2.6,
    rowHPad: 6,
    lineHeightNum: 1.18,
    notesMt: 4.5,
    notesVPad: 3.8,
    notesHPad: 7,
    notesFontSize: 9.5,
  },
  {
    tier: 'S',
    paramFontSize: 9.6,
    resultFontSize: 9.6,
    idealFontSize: 8.7,
    headFontSize: 8.8,
    secFontSize: 8.8,
    bannerTitleSize: 10.4,
    bannerSubtitleSize: 7.8,
    bannerBadgeSize: 7.8,
    bannerVPad: 3.2,
    bannerHPad: 8,
    bannerMb: 3.5,
    bannerSingleLine: true,
    sheetMt: 1.5,
    headVPad: 2.2,
    headHPad: 5,
    secVPad: 1.6,
    secHPad: 5,
    rowVPad: 1.8,
    rowHPad: 5,
    lineHeightNum: 1.13,
    notesMt: 3.5,
    notesVPad: 3,
    notesHPad: 7,
    notesFontSize: 9.0,
  },
  {
    tier: 'MIN',
    paramFontSize: 8.8,
    resultFontSize: 8.8,
    idealFontSize: 8.0,
    headFontSize: 8.2,
    secFontSize: 8.2,
    bannerTitleSize: 9.6,
    bannerSubtitleSize: 7.5,
    bannerBadgeSize: 7.5,
    bannerVPad: 2.2,
    bannerHPad: 7,
    bannerMb: 2.5,
    bannerSingleLine: true,
    sheetMt: 1,
    headVPad: 1.4,
    headHPad: 5,
    secVPad: 1.0,
    secHPad: 5,
    rowVPad: 1.1,
    rowHPad: 5,
    lineHeightNum: 1.06,
    notesMt: 3,
    notesVPad: 2.5,
    notesHPad: 6,
    notesFontSize: 8.4,
  },
];

/**
 * Budget-adaptive layout calculator for High Vaginal Swab (H.V.Swab) Direct Examination reports.
 * Maximizes spaciousness, font size, and bold readability (restoring the classic design feel)
 * while mathematically guaranteeing a single page with ZERO overflow across every lab's
 * header, margins, preprinted/letterhead mode, footer, amended banner, remarks, and A4/A5 size.
 */
export function computeHvsAdaptiveLayout(opts: {
  isA5: boolean;
  topMarginMm?: number;
  bottomMarginMm?: number;
  leftMarginMm?: number;
  rightMarginMm?: number;
  hasAmendedBanner?: boolean;
  hasModernFooterOwner?: boolean;
  hasModernFooterContact?: boolean;
  modernFooterOwnerCount?: number;
  headerPaddingY?: number;
  supervisorsInHeaderCount?: number;
  logoWidthMm?: number;
  isPreprinted?: boolean;
  hasLetterheadBg?: boolean;
  hasHeaderQrOrBarcode?: boolean;
  hasFooterQrOrBarcode?: boolean;
  hasPatientBoxBarcode?: boolean;
  showPatientBox?: boolean;
  patientLayout?: string;
  showFooter?: boolean;
  rows: Array<{ label: string; val: string; ideal: string }>;
  notesText?: string;
  fontFamily?: string;
}): HvsAdaptiveLayout {
  const {
    isA5,
    hasAmendedBanner = false,
    hasModernFooterOwner = false,
    hasModernFooterContact = false,
    modernFooterOwnerCount = 1,
    headerPaddingY,
    supervisorsInHeaderCount = 0,
    logoWidthMm,
    isPreprinted = false,
    hasLetterheadBg = false,
    hasHeaderQrOrBarcode,
    hasFooterQrOrBarcode = false,
    hasPatientBoxBarcode = false,
    showPatientBox = true,
    patientLayout = 'grid',
    showFooter = true,
    rows,
    notesText = '',
    fontFamily = '',
  } = opts;

  const isPreprintedOrLetterhead = Boolean(isPreprinted || hasLetterheadBg);
  const effTopMarginMm =
    opts.topMarginMm !== undefined && Number.isFinite(Number(opts.topMarginMm))
      ? Number(opts.topMarginMm)
      : isPreprintedOrLetterhead
        ? 35
        : 15;
  const effBottomMarginMm =
    opts.bottomMarginMm !== undefined && Number.isFinite(Number(opts.bottomMarginMm))
      ? Number(opts.bottomMarginMm)
      : isPreprintedOrLetterhead
        ? 25
        : 15;
  const effLeftMarginMm =
    opts.leftMarginMm !== undefined && Number.isFinite(Number(opts.leftMarginMm))
      ? Number(opts.leftMarginMm)
      : 12;
  const effRightMarginMm =
    opts.rightMarginMm !== undefined && Number.isFinite(Number(opts.rightMarginMm))
      ? Number(opts.rightMarginMm)
      : 12;
  const effHasHeaderCodes = hasHeaderQrOrBarcode ?? !isPreprintedOrLetterhead;

  const physicalPagePx = isA5 ? 793.7 : 1122.5;
  const cardBorderPx = 3.0;
  const verticalMarginPx = (effTopMarginMm + effBottomMarginMm) * PRINT_MM_TO_PX;
  const usableInnerPx = physicalPagePx - cardBorderPx - verticalMarginPx;

  let headerPx: number;
  if (isPreprintedOrLetterhead) {
    headerPx = effHasHeaderCodes ? (isA5 ? 58 : 72) : 20;
  } else {
    headerPx = isA5 ? (effHasHeaderCodes ? 148 : 110) : (effHasHeaderCodes ? 168 : 138);
    if (typeof headerPaddingY === 'number' && Number.isFinite(headerPaddingY) && headerPaddingY > 14) {
      headerPx += (headerPaddingY - 14) * (isA5 ? 1.5 : 2.0);
    }
    if (supervisorsInHeaderCount >= 2) {
      headerPx += (supervisorsInHeaderCount - 1) * (isA5 ? 20 : 24);
    }
    if (typeof logoWidthMm === 'number' && Number.isFinite(logoWidthMm) && logoWidthMm > 24) {
      headerPx += (logoWidthMm - 24) * (isA5 ? 1.8 : 2.5);
    }
  }

  let patientPx = 0;
  if (showPatientBox) {
    const lay = String(patientLayout || 'grid').toLowerCase();
    if (isA5) {
      patientPx = (lay === 'editorial_ribbon' || lay === 'compact' ? 58 : lay === 'cards' ? 68 : 78);
      if (hasPatientBoxBarcode) patientPx += 39;
    } else {
      patientPx =
        lay === 'editorial_ribbon'
          ? 52
          : lay === 'compact'
            ? 68
            : lay === 'classic_box'
              ? 78
              : lay === 'cards'
                ? 82
                : 98;
    }
  }
  if (hasAmendedBanner) {
    patientPx += isA5 ? 48 : 58;
  }

  const extraOwnerRows = hasModernFooterOwner
    ? Math.max(0, Math.ceil(Math.max(1, modernFooterOwnerCount) / 3) - 1)
    : 0;
  const extraOwnerRowPx = extraOwnerRows * (isA5 ? 58 : 72);

  let footerPx: number;
  if (hasModernFooterOwner && hasModernFooterContact) {
    footerPx = (isA5 ? (hasFooterQrOrBarcode ? 132 : 122) : 134) + extraOwnerRowPx;
  } else if (hasModernFooterOwner) {
    footerPx = (isA5 ? (hasFooterQrOrBarcode ? 90 : 80) : 100) + extraOwnerRowPx;
  } else if (hasModernFooterContact) {
    footerPx = isA5 ? (hasFooterQrOrBarcode ? 100 : 62) : (hasFooterQrOrBarcode ? 100 : 58);
  } else if (!showFooter) {
    footerPx = hasFooterQrOrBarcode ? 58 : 0;
  } else {
    footerPx = isA5 ? (hasFooterQrOrBarcode ? 84 : 66) : (hasFooterQrOrBarcode ? 84 : 54);
  }

  const safetyBufferPx = isA5 ? 18 : 26;
  const availablePx = Math.max(
    220,
    Math.round(usableInnerPx - headerPx - patientPx - footerPx - safetyBufferPx)
  );

  const innerWidthPx = Math.max(
    260,
    ((isA5 ? 148 : 210) - effLeftMarginMm - effRightMarginMm) * PRINT_MM_TO_PX - 6
  );
  const colParamPct = isA5 ? 29 : 30;
  const colResultPct = isA5 ? 20 : 22;
  const colIdealPct = isA5 ? 51 : 48;

  // Calibrated against real Chromium offline font rendering (mixed-case bold Latin metrics):
  // Tajawal/Inter/Amiri average ~0.45-0.48em per glyph; wider fonts (Cairo/Noto Kufi/Changa) ~0.48-0.52em.
  const fontLower = String(fontFamily || '').toLowerCase();
  const isWideLatinFont = /cairo|kufi|changa|readex|rubik/.test(fontLower);
  const charWidthFactor = isA5
    ? isWideLatinFont
      ? 0.48
      : 0.44
    : isWideLatinFont
      ? 0.52
      : 0.49;

  const trimmedNotes = String(notesText || '').trim();

  const estimateTierPx = (t: HvsTierSpec): number => {
    const bannerH = t.bannerSingleLine
      ? 2 * t.bannerVPad + Math.ceil(t.bannerTitleSize * 1.24) + t.bannerMb + t.sheetMt
      : 2 * t.bannerVPad +
        Math.ceil(t.bannerTitleSize * 1.28) +
        Math.ceil(t.bannerSubtitleSize * 1.28) +
        3 +
        t.bannerMb +
        t.sheetMt;

    const theadH = 2 * t.headVPad + Math.ceil(t.headFontSize * t.lineHeightNum) + 2;
    const secHeadersH = 3 * (2 * t.secVPad + Math.ceil(t.secFontSize * t.lineHeightNum) + 1.5);

    const colParamInnerW = Math.max(55, (innerWidthPx * colParamPct) / 100 - 2 * t.rowHPad - 2);
    const colResultInnerW = Math.max(40, (innerWidthPx * colResultPct) / 100 - 2 * t.rowHPad - 2);
    const colIdealInnerW = Math.max(85, (innerWidthPx * colIdealPct) / 100 - 2 * t.rowHPad - 2);

    let dataRowsH = 0;
    const effRowFont = Math.max(t.paramFontSize, t.resultFontSize, t.idealFontSize);
    for (const r of rows) {
      const lParam = Math.max(
        1,
        Math.ceil((String(r.label || '').length * t.paramFontSize * charWidthFactor) / colParamInnerW)
      );
      const lRes = Math.max(
        1,
        Math.ceil((String(r.val || '').length * t.resultFontSize * charWidthFactor) / colResultInnerW)
      );
      const lIdeal = Math.max(
        1,
        Math.ceil((String(r.ideal || '').length * t.idealFontSize * charWidthFactor) / colIdealInnerW)
      );
      const lines = Math.max(lParam, lRes, lIdeal);
      dataRowsH += 2 * t.rowVPad + Math.ceil(lines * effRowFont * t.lineHeightNum) + 1.2;
    }

    let notesH = 0;
    if (trimmedNotes) {
      const notesCharCount = 'Clinical Remarks: '.length + trimmedNotes.length;
      const notesInnerW = Math.max(120, innerWidthPx - 2 * t.notesHPad - 8);
      const notesLines = Math.max(
        1,
        Math.ceil((notesCharCount * t.notesFontSize * charWidthFactor) / notesInnerW)
      );
      notesH =
        t.notesMt + 2 * t.notesVPad + Math.ceil(notesLines * t.notesFontSize * t.lineHeightNum) + 4;
    }

    return Math.ceil(bannerH + 2 + theadH + secHeadersH + dataRowsH + notesH);
  };

  const tiers = isA5 ? HVS_A5_TIERS : HVS_A4_TIERS;
  let chosen = tiers[tiers.length - 1];
  let chosenEst = estimateTierPx(chosen);

  for (const candidate of tiers) {
    const est = estimateTierPx(candidate);
    if (est <= availablePx) {
      chosen = candidate;
      chosenEst = est;
      break;
    }
  }

  return {
    tier: chosen.tier,
    availablePx,
    estimatedPx: chosenEst,
    paramFontSize: chosen.paramFontSize,
    resultFontSize: chosen.resultFontSize,
    idealFontSize: chosen.idealFontSize,
    headFontSize: chosen.headFontSize,
    secFontSize: chosen.secFontSize,
    bannerTitleSize: chosen.bannerTitleSize,
    bannerSubtitleSize: chosen.bannerSubtitleSize,
    bannerBadgeSize: chosen.bannerBadgeSize,
    bannerPad: `${chosen.bannerVPad}px ${chosen.bannerHPad}px`,
    bannerMarginBottom: `${chosen.bannerMb}px`,
    bannerSingleLine: chosen.bannerSingleLine,
    bannerRadius: isA5 ? '6px' : '8px',
    tableRadius: isA5 ? '5px' : '6px',
    sheetMarginTop: `${chosen.sheetMt}px`,
    headPad: `${chosen.headVPad}px ${chosen.headHPad}px`,
    secPad: `${chosen.secVPad}px ${chosen.secHPad}px`,
    rowPad: `${chosen.rowVPad}px ${chosen.rowHPad}px`,
    lineHeight: String(chosen.lineHeightNum),
    notesMarginTop: `${chosen.notesMt}px`,
    notesPad: `${chosen.notesVPad}px ${chosen.notesHPad}px`,
    notesFontSize: chosen.notesFontSize,
    colParamPct,
    colResultPct,
    colIdealPct,
  };
}

export interface PrintBodyParams {
  sample: any;
  store: any;
  settings: any;
  sectionParam: string;
  cbcLayout?: string;
  template: string;
  primaryCol: string;
  textColor: string;
  borderColor: string;
  headerBgColor: string;
  headerTextColor: string;
  testNameFontSize: number;
  resultValueFontSize: number;
  unitFontSize: number;
  refRangeFontSize: number;
  reportTitleFontSize?: number;
  specialFormFontSize?: number;
  testNameFontWeight?: string;
  resultValueFontWeight: string;
  customCellPadding: string;
  tableRowBorders: boolean;
  tableZebraStriping: boolean;
  visibleColumns: any[];
  groupByCategory: boolean;
  paperSize?: 'A4' | 'A5';
  isSingleMode?: boolean;
  containerClass: string;
  renderWatermark: () => string;
  renderFooter: (safeFooter: string, safeLabName: string) => string;
  safePatientName: string;
  safeDoctorName: string;
  safeLabName: string;
  safeFooter: string;
  clinicalAge: string;
  patient: any;
  doctor: any;
  headerParams: PrintHeaderParams;
  patientBoxParams: PatientMetaBoxParams;
  displayReportDate?: string;
}

export function renderPrintBodyPages(params: PrintBodyParams): string[] {
  const {
    sample,
    store,
    settings,
    sectionParam,
    cbcLayout: explicitCbcLayout,
    primaryCol,
    textColor,
    borderColor,
    headerBgColor,
    headerTextColor,
    testNameFontSize: rawTestNameFontSize,
    resultValueFontSize: rawResultValueFontSize,
    refRangeFontSize: rawRefRangeFontSize,
    unitFontSize: rawUnitFontSize,
    testNameFontWeight = 'bold',
    resultValueFontWeight,
    customCellPadding: rawCustomCellPadding,
    tableRowBorders,
    tableZebraStriping,
    visibleColumns,
    groupByCategory,
    paperSize = params.paperSize || settings?.paperSize || 'A4',
    isSingleMode = false,
    containerClass,
    renderWatermark,
    renderFooter,
    safePatientName,
    safeDoctorName,
    safeLabName,
    safeFooter,
    clinicalAge,
    patient,
    headerParams,
    patientBoxParams,
    displayReportDate,
    specialFormFontSize: rawSpecialFormFontSize,
  } = params;

  const isA5 = paperSize === 'A5';
  const isBwArrowsMode = readPrintColorMode(settings) === 'BW_ARROWS';
  const unitFontWeight = readUnitFontWeight(settings);
  const refRangeFontWeight = readRefRangeFontWeight(settings);
  const testNameFontSize = isA5 ? Math.max(9.5, Math.round(rawTestNameFontSize * 0.85)) : rawTestNameFontSize;
  const resultValueFontSize = isA5 ? Math.max(9.5, Math.round(rawResultValueFontSize * 0.85)) : rawResultValueFontSize;
  const unitFontSize = isA5 ? Math.max(8.5, Math.round(rawUnitFontSize * 0.85)) : rawUnitFontSize;
  const refRangeFontSize = isA5 ? Math.max(8.5, Math.round(rawRefRangeFontSize * 0.85)) : rawRefRangeFontSize;
  const rawReportTitleFs = Number(params.reportTitleFontSize ?? settings?.reportTitleFontSize);
  const hasExplicitReportTitleFs = Number.isFinite(rawReportTitleFs) && rawReportTitleFs >= 10;
  const sectionTitleFontSize = hasExplicitReportTitleFs
    ? (isA5 ? Math.max(10, Math.round(rawReportTitleFs * 0.82)) : Math.min(24, Math.max(11, rawReportTitleFs)))
    : testNameFontSize + 1;
  const subGroupTitleFontSize = hasExplicitReportTitleFs
    ? Math.max(10, sectionTitleFontSize - 1)
    : testNameFontSize;
  const showRangeBarEnabled = settings?.showRangeBar === true;
  const customCellPadding = isA5 ? '4px 6px' : rawCustomCellPadding;
  const rawBaseSpecialFs =
    Number(rawSpecialFormFontSize) ||
    Number(settings?.specialFormFontSize) ||
    Number(settings?.print_special_form_font_size) ||
    14;
  const baseSpecialFormFontSize = Number.isFinite(rawBaseSpecialFs)
    ? Math.min(18, Math.max(10, rawBaseSpecialFs))
    : 14;
  // Item 6: Respect the user's chosen specialFormFontSize directly on both A4 & A5 without silently shrinking
  const specialFormFontSize = baseSpecialFormFontSize;
  const specialFormLineSpacingPct = readSpecialFormLineSpacingPct(settings);
  const specialFormLineScale = Number((specialFormLineSpacingPct / 100).toFixed(2));
  const scaleSpecialPx = (basePx: number): string =>
    `${Number((basePx * specialFormLineScale).toFixed(1))}px`;
  const scaleSpecialPad = (vPx: number, hPx: number): string =>
    `${scaleSpecialPx(vPx)} ${hPx}px`;
  const scaleSpecialLineHeight = (baseLh: number): number =>
    Number((baseLh * specialFormLineScale).toFixed(2));
  const specialFormLineHeight = scaleSpecialLineHeight(1.32);
  const specialFormBodyLineHeight = scaleSpecialLineHeight(1.4);
  const specialFormLineHeightStyle =
    specialFormLineSpacingPct === 100 ? '' : ` line-height: ${specialFormBodyLineHeight};`;
  const specialFormTopMm = Number.isFinite(Number(settings?.topMarginMm)) ? Number(settings.topMarginMm) : 6;
  const specialFormBottomMm = Number.isFinite(Number(settings?.bottomMarginMm)) ? Number(settings.bottomMarginMm) : 5;
  const computeSpecialAvailableBodyPx = (chromeA4 = 335, chromeA5 = 290): number =>
    Math.max(
      180,
      (isA5 ? 794 : 1123) - (specialFormTopMm + specialFormBottomMm) * PRINT_MM_TO_PX - (isA5 ? chromeA5 : chromeA4)
    );

  const renderedPages: string[] = [];

  // Tests Categorization
  const allTests = sample.tests || [];
  const cbcTests = allTests.filter(isCbcTest);
  const sfaTests = allTests.filter(isSfaTest);
  const gueTests = allTests.filter(isGueTest);
  const gseTests = allTests.filter(isGseTest);
  const amhTests = allTests.filter(isAmhTest);
  const bhcgTests = allTests.filter(isBhcgTest);
  const cultureTests = allTests.filter(isCultureTest);
  const detectFormType = (t: any): SpecializedClinicalFormType | null => {
    const detected = detectSpecializedClinicalForm(t);
    if (detected) return detected;
    if (t?.resultValue && typeof t.resultValue === 'string' && t.resultValue.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(t.resultValue);
        if (
          parsed &&
          ['BLOOD_FILM', 'BODY_FLUID', 'STONE_ANALYSIS', 'COAG_PROFILE', 'OGTT_CURVE', 'HVS_SWAB'].includes(parsed._formType)
        ) {
          return parsed._formType as SpecializedClinicalFormType;
        }
      } catch {}
    }
    return null;
  };
  const isCustomSimpleFormItem = (t: any): boolean =>
    Boolean(parseCustomSimpleFormResult(t?.resultValue) || resolveCustomSimpleFormForTest(t, settings));
  const specializedClinicalTests = allTests.filter((t: any) => detectFormType(t) !== null);
  const customSimpleFormTests = allTests.filter(
    (t: any) =>
      !isCbcTest(t) &&
      !isSfaTest(t) &&
      !isGueTest(t) &&
      !isGseTest(t) &&
      !isAmhTest(t) &&
      !isBhcgTest(t) &&
      !isCultureTest(t) &&
      detectFormType(t) === null &&
      isCustomSimpleFormItem(t)
  );
  const generalTests = allTests.filter(
    (t: any) => isGeneralTest(t) && detectFormType(t) === null && !isCustomSimpleFormItem(t)
  );

  // Section visibility flags based on ?section= query param (defaults to 'all')
  const sec = sectionParam || 'all';
  const shouldRenderGeneral = generalTests.length > 0 && (sec === 'all' || sec === 'general' || sec === 'chemistry');
  const shouldRenderCbc = cbcTests.length > 0 && (sec === 'all' || sec === 'cbc' || sec === 'fbc');
  const shouldRenderGue = gueTests.length > 0 && (sec === 'all' || sec === 'gue' || sec === 'urine');
  const shouldRenderGse = gseTests.length > 0 && (sec === 'all' || sec === 'gse' || sec === 'stool');
  const shouldRenderSfa = sfaTests.length > 0 && (sec === 'all' || sec === 'sfa' || sec === 'semen');
  const shouldRenderAmh = amhTests.length > 0 && (sec === 'all' || sec === 'amh');
  const shouldRenderBhcg = bhcgTests.length > 0 && (sec === 'all' || sec === 'bhcg' || sec === 'hcg');
  const shouldRenderCulture = cultureTests.length > 0 && (sec === 'all' || sec === 'culture' || sec === 'microbiology');
  const shouldRenderSpecializedClinical =
    specializedClinicalTests.length > 0 &&
    (sec === 'all' ||
      sec === 'specialized' ||
      ['blood_film', 'body_fluid', 'stone_analysis', 'coag_profile', 'ogtt_curve', 'hvs_swab', 'hvs'].includes(sec));
  const shouldRenderCustomSimpleForms =
    customSimpleFormTests.length > 0 &&
    (sec === 'all' || sec === 'specialized' || sec === 'custom_simple');

  // Patient prior visits for Historical Delta display on report
  const patId = sample.patientId || sample.patient?.id;
  const patName = sample.patient?.name ? String(sample.patient.name).trim() : '';
  const sampleTime = sample.createdAt ? new Date(sample.createdAt).getTime() : Date.now();
  const priorSamples = (store.samples || [])
    .filter((s: any) => s.id !== sample.id &&
      ((patId && (s.patientId === patId || s.patient?.id === patId)) || (patName && String(s.patient?.name || '').trim().toLowerCase() === patName.toLowerCase())) &&
      (new Date(s.createdAt).getTime() < sampleTime || (!sample.createdAt && s.id !== sample.id))
    )
    .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  // Prior lookup helper
  const findPriorForTest = (st: any): { value: string; date: string; sampleId: string } | null => {
    if (st.includePrevious === false || (settings as any)?.showPreviousResults === false) return null;
    if (st.previousValue && String(st.previousValue).trim() !== '') {
      return { value: String(st.previousValue), date: st.previousDate ? formatEnglishDate(st.previousDate) : '', sampleId: st.previousSampleId || '' };
    }
    const tid = st.testId || st.test?.id;
    const code = (st.test?.code || st.code || '').toUpperCase().trim();
    const name = (st.test?.name || st.name || '').toLowerCase().trim();
    for (const ps of priorSamples) {
      const pt = (ps.tests || []).find((x: any) =>
        (tid && (x.testId === tid || x.test?.id === tid)) ||
        (code && (String(x.test?.code || x.code || '').toUpperCase().trim() === code)) ||
        (name && (String(x.test?.name || x.name || '').toLowerCase().trim() === name))
      );
      if (pt && pt.resultValue && String(pt.resultValue).trim() !== '') {
        return { value: String(pt.resultValue), date: formatEnglishDate(ps.createdAt), sampleId: ps.id };
      }
    }
    return null;
  };

  // Lipid calculations (only used to fill missing values for ordered LDL / VLDL tests)
  const matchCode = (st: any, codes: readonly string[]) => codes.includes(String(st.test?.code || st.code || '').toUpperCase().trim());
  const matchId = (st: any, id: string) => (st.testId === id || st.test?.id === id);
  const findLipid = (ids: string, codes: readonly string[]) => (allTests as any[]).find((st: any) => matchId(st, ids) || matchCode(st, codes));
  const numOf = (st: any) => {
    if (!st || st.resultValue === undefined || st.resultValue === null) return NaN;
    const s = toEnglishDigits(String(st.resultValue)).trim();
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    return parseFloat(s);
  };

  const lipidTcSt = findLipid(LIPID_CATALOG_IDS.TC, ['CHOL', 'TC', 'CHOL-TOTAL'] as unknown as readonly string[]);
  const lipidHdlSt = findLipid(LIPID_CATALOG_IDS.HDL, ['HDL', 'HDL-C', 'HDLC'] as unknown as readonly string[]);
  const lipidTgSt = findLipid(LIPID_CATALOG_IDS.TG, ['TG', 'TRIG'] as unknown as readonly string[]);
  const lipidLdlSt = findLipid(LIPID_CATALOG_IDS.LDL, ['LDL', 'LDL-C', 'LDLC'] as unknown as readonly string[]);
  const lipidVldlSt = findLipid(LIPID_CATALOG_IDS.VLDL, ['VLDL', 'VLDL-C'] as unknown as readonly string[]);
  const lipidUnitList = [lipidTcSt?.test?.unit, lipidHdlSt?.test?.unit, lipidTgSt?.test?.unit]
    .filter((u) => u && String(u).trim() !== '' && String(u).trim() !== '-')
    .map((u) => normalizeLipidUnit(String(u)));
  const hasLipidUnitMismatch = new Set(lipidUnitList).size > 1;
  const lipidUnit = normalizeLipidUnit(lipidTgSt?.test?.unit || lipidTcSt?.test?.unit || lipidHdlSt?.test?.unit || 'mg/dL');
  const lipidDirectLdl = (() => {
    const v = lipidLdlSt ? numOf(lipidLdlSt) : NaN;
    return isNaN(v) ? undefined : v;
  })();
  const lipidPanel = (() => {
    if (hasLipidUnitMismatch) return null;
    const tc = lipidTcSt ? numOf(lipidTcSt) : NaN;
    const hdl = lipidHdlSt ? numOf(lipidHdlSt) : NaN;
    const tg = lipidTgSt ? numOf(lipidTgSt) : NaN;
    try {
      return calculateLipidPanel(
        isNaN(tc) ? undefined : tc,
        isNaN(hdl) ? undefined : hdl,
        isNaN(tg) ? undefined : tg,
        lipidUnit,
        lipidDirectLdl
      );
    } catch { return null; }
  })();
  const lipidEffectiveLdl = (() => {
    if (lipidDirectLdl !== undefined && lipidLdlSt && String(lipidLdlSt.resultValue || '').trim() !== '') {
      return { value: lipidDirectLdl, isCalculated: false as boolean, invalidReason: undefined as string | undefined };
    }
    if (!lipidPanel) return null;
    return lipidPanel.ldl.value !== null || lipidPanel.ldl.invalidReason
      ? { value: lipidPanel.ldl.value, isCalculated: true as boolean, invalidReason: lipidPanel.ldl.invalidReason }
      : null;
  })();

  const sampleClinicalContext = parseSampleClinicalContext(
    (sample as any)?.clinicalContextJson ?? (sample as any)?.clinicalContext
  );
  const sampleClinicalContextSummary = formatClinicalContextForReport(sampleClinicalContext);

  const homaPrintSummary = computeHomaIrFromTestEntries(allTests as any[]);
  const derivedPrintMap = computeAllDerivedTests(
    (allTests as any[]).map((st: any, idx: number) => ({
      ...st,
      key: String(st.id || st.testId || idx),
      value: st.resultValue,
      unit: st.unit || st.test?.unit || '',
    })),
    patient
      ? {
          age: patient.ageYears ?? patient.age,
          ageYears: patient.ageYears ?? patient.age,
          ageMonths: patient.ageMonths,
          ageDays: patient.ageDays,
          birthDate: patient.birthDate,
          gender: patient.gender,
          targetDate: sample?.createdAt,
          clinicalContext: sampleClinicalContext,
        }
      : undefined
  );

  // 1. General Laboratory Tests (Blood, Chemistry, Hormones, etc.)
  if (shouldRenderGeneral) {
    // Only render actually ordered general tests (never inject unrequested virtual calculated rows)
    const generalWithLipid: any[] = [...generalTests];

    const colsArray = Array.isArray(visibleColumns)
      ? visibleColumns
      : [
          { id: 'testName', label: 'INVESTIGATION', visible: true, align: 'left' },
          { id: 'result', label: 'RESULT', visible: true, align: 'left' },
          { id: 'unit', label: 'UNIT', visible: true, align: 'left' },
          { id: 'refRange', label: 'REFERENCE RANGE', visible: true, align: 'left' },
        ];
    const showPrevCol = generalWithLipid.some((st: any) => !!findPriorForTest(st));
    const effectiveColumns: any[] = showPrevCol
      ? (!colsArray.some((c: any) => c.id === 'previous')
          ? [...colsArray.slice(0, 2), { id: 'previous', label: 'PREVIOUS', visible: true, align: 'left' }, ...colsArray.slice(2)]
          : colsArray)
      : colsArray.filter((c: any) => c.id !== 'previous');

    const renderGeneralTestRow = (t: any, rowIdx: number) => {
      let effectiveValue: any = t.resultValue;
      const tid = String(t.testId || t.test?.id || '');
      const tcode = String(t.test?.code || t.code || '').toUpperCase();
      const tname = String(t.test?.name || t.name || '').toLowerCase();
      const isLdlRow = tid === LIPID_CATALOG_IDS.LDL || tcode === 'LDL' || tcode === 'LDL-C' || tcode === 'LDLC';
      const isVldlRow = tid === LIPID_CATALOG_IDS.VLDL || tcode === 'VLDL' || tcode === 'VLDL-C';
      const isNonHdlRow = tid === LIPID_CATALOG_IDS.NON_HDL || tcode === 'NON-HDL' || tcode === 'NON_HDL' || tcode === 'NONHDL' || tname.includes('non-hdl') || tname.includes('non hdl');
      const isLdlHdlRatioRow = tid === LIPID_CATALOG_IDS.LDL_HDL_RATIO || tcode === 'LDL/HDL' || tcode === 'LDL_HDL_RATIO' || tname.includes('ldl/hdl');
      const isTcHdlRatioRow = tid === LIPID_CATALOG_IDS.TC_HDL_RATIO || tcode === 'TC/HDL' || tcode === 'TC_HDL_RATIO' || tname.includes('tc/hdl') || tname.includes('cholesterol/hdl');

      if (!effectiveValue || String(effectiveValue).trim() === '') {
        if (isLdlRow && lipidEffectiveLdl) {
          if (lipidEffectiveLdl.value !== null) {
            effectiveValue = String(lipidEffectiveLdl.value);
          } else if (lipidEffectiveLdl.invalidReason) {
            effectiveValue = lipidEffectiveLdl.invalidReason;
          }
        } else if (isVldlRow && lipidPanel) {
          if (lipidPanel.vldl.value !== null) {
            effectiveValue = String(lipidPanel.vldl.value);
          } else if (lipidPanel.vldl.invalidReason && lipidTgSt) {
            effectiveValue = lipidPanel.vldl.invalidReason;
          }
        } else if (isNonHdlRow && lipidPanel?.nonHdl.value !== null && lipidPanel?.nonHdl.value !== undefined) {
          effectiveValue = String(lipidPanel.nonHdl.value);
        } else if (isLdlHdlRatioRow && lipidPanel?.ldlHdlRatio.value !== null && lipidPanel?.ldlHdlRatio.value !== undefined) {
          effectiveValue = String(lipidPanel.ldlHdlRatio.value);
        } else if (isTcHdlRatioRow && lipidPanel?.tcHdlRatio.value !== null && lipidPanel?.tcHdlRatio.value !== undefined) {
          effectiveValue = String(lipidPanel.tcHdlRatio.value);
        } else if (isHomaIrTest(t) && homaPrintSummary.value !== null) {
          effectiveValue = homaPrintSummary.formattedValue;
        } else {
          const derivedPrint = derivedPrintMap.get(String(t.id || t.testId || ''));
          if (derivedPrint && derivedPrint.formattedValue) {
            effectiveValue = derivedPrint.formattedValue;
          }
        }
      } else if (isLdlHdlRatioRow && parseFloat(toEnglishDigits(String(effectiveValue))) > 10) {
        // Clinical sanity check: LDL/HDL ratio cannot clinically be > 10 (e.g. 164.5 which was contaminated by Friedewald LDL)
        if (lipidPanel?.ldlHdlRatio.value !== null && lipidPanel?.ldlHdlRatio.value !== undefined) {
          effectiveValue = String(lipidPanel.ldlHdlRatio.value);
        } else {
          const ldlVal = lipidLdlSt ? numOf(lipidLdlSt) : NaN;
          const hdlVal = lipidHdlSt ? numOf(lipidHdlSt) : NaN;
          if (!isNaN(ldlVal) && !isNaN(hdlVal) && hdlVal > 0) {
            effectiveValue = (ldlVal / hdlVal).toFixed(1);
          }
        }
      }

      const patientContext = {
        gender: sample.patient?.gender,
        age: sample.patient?.age,
        ageYears: sample.patient?.ageYears,
        ageMonths: sample.patient?.ageMonths,
        ageDays: sample.patient?.ageDays,
        birthDate: sample.patient?.birthDate,
        targetDate: sample.createdAt,
        clinicalContext: sampleClinicalContext,
      };

      const manualFlagOverride = parseManualFlagOverride(t.technicianNotes);
      const numericEval = classifyResultRange(effectiveValue, t.test || t, patientContext);
      const clinicalEval = (() => {
        if (manualFlagOverride === 'NORMAL') {
          return { ...numericEval, isAbnormal: false, isNonDirectional: false, color: '', arrow: '' as const };
        }
        if (manualFlagOverride === 'ABNORMAL') {
          const hasNumericDir = numericEval.arrow === '↑' || numericEval.arrow === '↓';
          return {
            ...numericEval,
            isAbnormal: true,
            isNonDirectional: !hasNumericDir,
            color: isBwArrowsMode ? '#000000' : '#dc2626',
            arrow: (hasNumericDir ? numericEval.arrow : (isBwArrowsMode ? '' : '↑')) as '↑' | '↓' | '',
          };
        }
        if (numericEval.isAbnormal) {
          return {
            ...numericEval,
            isNonDirectional: !(numericEval.arrow === '↑' || numericEval.arrow === '↓'),
            color: isBwArrowsMode ? '#000000' : numericEval.color,
          };
        }
        const qual = evaluateClinicalResult(effectiveValue, t.test || t, patientContext, {
          technicianNotes: t.technicianNotes,
          subfield: t.__priorSubfield,
        });
        if (qual.isAbnormal) {
          const hasNumericQuantity = /\d/.test(String(effectiveValue ?? ''));
          const hasQualDir = (qual.arrow === '▲' || qual.arrow === '▼') && (!isBwArrowsMode || hasNumericQuantity);
          return {
            ...numericEval,
            isAbnormal: true,
            isNonDirectional: !hasQualDir,
            color: isBwArrowsMode ? '#000000' : (qual.color || '#dc2626'),
            arrow: (hasQualDir ? (qual.arrow === '▼' ? '↓' : '↑') : (isBwArrowsMode ? '' : '↑')) as '↑' | '↓' | '',
          };
        }
        if (qual.isBorderline && qual.color) {
          return {
            ...numericEval,
            isAbnormal: false,
            isNonDirectional: false,
            color: isBwArrowsMode ? '#000000' : qual.color,
            arrow: '' as const,
          };
        }
        return { ...numericEval, isNonDirectional: false };
      })();
      const isAbnormal = clinicalEval.isAbnormal;
      const resColor = isBwArrowsMode
        ? '#000000'
        : isAbnormal
          ? clinicalEval.color
          : clinicalEval.color
            ? clinicalEval.color
            : textColor;
      const arrowHtml = isAbnormal && clinicalEval.arrow
        ? ` <strong style="color: ${isBwArrowsMode ? '#000000' : clinicalEval.color}; font-weight: 900; margin-left: 4px; font-family: Arial, sans-serif;">${clinicalEval.arrow}</strong>`
        : '';
      const bwNonDirectionalStyle =
        isBwArrowsMode && isAbnormal && !clinicalEval.arrow
          ? 'text-decoration:underline;text-underline-offset:2px;'
          : '';
      const bwNonDirectionalClass =
        isBwArrowsMode && isAbnormal && !clinicalEval.arrow ? ' class="bw-abnormal-emphasis"' : '';

      const baseName = t.__subtestName || getReportEnglishTestName(t.test || t);
      const testName = escapeHtml(baseName);
      const testUnit = escapeHtml(t.test?.unit || t.unit || '-');
      let testRef: string;
      const printScope = (settings as any).printRangeScope || 'ALL';
      const rRanges = t.test?.referenceRanges || [];
      const isTestUserEdited = Boolean(t.test?.isUserEdited || t.isUserEdited);
      const hasArabicChars = (s: string) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(s);

      const formatSingleRangeRowHtml = (r: any, isMatchedRow = false, totalDisplayedRows = rRanges.length): string => {
        const isVerbatimRow = Boolean(r?.isUserEdited || isTestUserEdited);
        const effLow = r.low ?? r.min;
        const effHigh = r.high ?? r.max;
        const explicitText = r.text !== undefined && r.text !== null ? String(r.text).trim() : '';

        const rowHighlight = isMatchedRow && totalDisplayedRows > 1
          ? (isBwArrowsMode
              ? 'border-left:2px solid #000000;padding:1px 4px;color:#000000;'
              : 'background:rgba(2,132,199,0.08);border-radius:3px;padding:1px 4px;color:#0f172a;')
          : '';
        const matchDot = isMatchedRow && totalDisplayedRows > 1
          ? `<span style="color:${isBwArrowsMode ? '#000000' : '#0284c7'};font-weight:900;margin-right:3px;">&#9656;</span>`
          : '';

        const refBaseWt = refRangeFontWeight === 'bold' ? 800 : 600;
        const refLabelWt = refRangeFontWeight === 'bold' ? 800 : 700;
        const refMatchedWt = 900;

        if (isVerbatimRow) {
          const verbatimVal =
            explicitText !== ''
              ? explicitText
              : effLow != null && effHigh != null
                ? `${effLow} - ${effHigh}`
                : effHigh != null
                  ? `< ${effHigh}`
                  : effLow != null
                    ? `> ${effLow}`
                    : '';
          const rawLbl = r.label !== undefined && r.label !== null ? String(r.label).trim() : '';
          const displayLbl = normalizeStandardRangeLabelToEnglish(rawLbl);
          const isPlaceholderLbl = isGenericReferenceRangeLabel(displayLbl);
          const valDir = hasArabicChars(verbatimVal) ? 'auto' : 'ltr';
          const valDirCss = valDir === 'ltr' ? 'direction:ltr;' : '';

          if (isPlaceholderLbl) {
            return `<div dir="${valDir}" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;${valDirCss}unicode-bidi:isolate;font-variant-numeric:tabular-nums;${rowHighlight}">${matchDot}<span style="font-weight:${isMatchedRow ? refMatchedWt : refBaseWt};">${escapeHtml(verbatimVal || '-')}</span></div>`;
          }
          const rowDir = hasArabicChars(displayLbl) || hasArabicChars(verbatimVal) ? 'auto' : 'ltr';
          const rowDirCss = rowDir === 'ltr' ? 'direction:ltr;' : '';
          return `<div style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;${rowDirCss}unicode-bidi:isolate;font-variant-numeric:tabular-nums;${rowHighlight}" dir="${rowDir}">${matchDot}<span style="font-weight:${isMatchedRow ? refMatchedWt : refLabelWt};">${escapeHtml(displayLbl)}:</span> <span dir="${valDir}" style="${valDirCss}unicode-bidi:isolate;display:inline-block;font-weight:${isMatchedRow ? refMatchedWt : refBaseWt};">${escapeHtml(verbatimVal || '-')}</span></div>`;
        }

        const rawTxt =
          explicitText !== ''
            ? explicitText
            : effLow != null && effHigh != null
              ? `${effLow} - ${effHigh}`
              : effLow != null
                ? `>= ${effLow}`
                : effHigh != null
                  ? `<= ${effHigh}`
                  : '';
        const rawLbl = r.label ? String(r.label).trim() : '';
        const isGeneralRaw =
          isGenericReferenceRangeLabel(rawLbl) ||
          rawLbl.includes('جميع') ||
          rawLbl.includes('عام');

        let engLbl = isGeneralRaw ? '' : translateRefRangeToEnglish(rawLbl);
        if (!engLbl && totalDisplayedRows > 1) {
          const sx = String(r.sex || '').toUpperCase();
          if (sx === 'M' || sx === 'MALE') engLbl = 'Male';
          else if (sx === 'F' || sx === 'FEMALE') engLbl = 'Female';
        }

        let cleanVal = translateRefRangeToEnglish(rawTxt);
        if (engLbl && cleanVal.toLowerCase().startsWith(engLbl.toLowerCase())) {
          const stripped = cleanVal.slice(engLbl.length).replace(/^[\s:：\-–—]+/, '').trim();
          if (stripped) cleanVal = stripped;
        }
        // Also strip if cleanVal still has an inline "Label: Value" structure
        if (!engLbl && cleanVal.includes(':')) {
          const colonIdx = cleanVal.indexOf(':');
          const prefix = cleanVal.slice(0, colonIdx).trim();
          const rest = cleanVal.slice(colonIdx + 1).trim();
          if (prefix && rest) {
            engLbl = prefix;
            cleanVal = rest;
          }
        }

        if (!engLbl) {
          return `<div dir="ltr" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums;${rowHighlight}">${matchDot}<span style="font-weight:${isMatchedRow ? refMatchedWt : refBaseWt};">${escapeHtml(cleanVal || '-')}</span></div>`;
        }
        return `<div style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums;${rowHighlight}" dir="ltr">${matchDot}<span style="font-weight:${isMatchedRow ? refMatchedWt : refLabelWt};">${escapeHtml(engLbl)}:</span> <span dir="ltr" style="unicode-bidi:isolate;display:inline-block;font-weight:${isMatchedRow ? refMatchedWt : refBaseWt};">${escapeHtml(cleanVal || '-')}</span></div>`;
      };

      const resolved = resolveReferenceRange(
        t.test || t,
        sample.patient?.gender,
        sample.patient?.age,
        {
          birthDate: sample.patient?.birthDate,
          targetDate: sample.createdAt,
          resultValue: effectiveValue,
          ageYears: sample.patient?.ageYears,
          ageMonths: sample.patient?.ageMonths,
          ageDays: sample.patient?.ageDays,
          clinicalContext: sampleClinicalContext,
        },
        sample.createdAt,
        effectiveValue
      );

      const patientDisplayRanges = Array.isArray(rRanges) && rRanges.length > 0
        ? filterRangesForPatientDisplay(rRanges, patientContext)
        : [];
      const hasEnteredValForRef = effectiveValue !== undefined && effectiveValue !== null && String(effectiveValue).trim() !== '';
      const missingContextHintText = resolved.requiresClinicalContext
        ? (resolved.missingConditionGroups?.includes('MENSTRUAL_PHASE')
            ? 'Cycle phase not specified — correlate clinically'
            : resolved.missingConditionGroups?.includes('SAMPLING_TIME')
              ? 'Sampling time (AM/PM) not specified — correlate clinically'
              : 'Clinical context not specified — correlate clinically')
        : '';
      const missingContextNoteHtml =
        resolved.requiresClinicalContext && hasEnteredValForRef
          ? `<div dir="ltr" style="margin-top:2px;font-size:${Math.max(8, refRangeFontSize - 1.5)}px;font-style:italic;font-weight:600;color:${isBwArrowsMode ? '#000000' : '#64748b'};">${escapeHtml(missingContextHintText)}</div>`
          : '';
      const appliedContextBadgeHtml =
        resolved.appliedConditionLabel && sampleClinicalContextSummary
          ? `<div dir="ltr" style="margin-top:2px;font-size:${Math.max(8, testNameFontSize - 2.5)}px;font-weight:700;color:${isBwArrowsMode ? '#000000' : '#0f766e'};">${escapeHtml(sampleClinicalContextSummary)}</div>`
          : '';

      const formatFreeRangeLineHtml = (lineStr: string, isMatchedLine = false, verbatim = false): string => {
        const hl = isMatchedLine
          ? 'background:rgba(2,132,199,0.08);border-radius:3px;padding:1px 4px;color:#0f172a;'
          : '';
        const dot = isMatchedLine
          ? '<span style="color:#0284c7;font-weight:900;margin-right:3px;">&#9656;</span>'
          : '';
        if (verbatim) {
          const rawTrimmed = String(lineStr ?? '').trim();
          if (!rawTrimmed) return '';
          const normalizeVerbatimLinePrefix = (seg: string): string => {
            const cIdx = seg.indexOf(':');
            if (cIdx <= 0) return seg;
            const rawPrefix = seg.slice(0, cIdx).trim();
            const rest = seg.slice(cIdx + 1).trim();
            const mapped = normalizeStandardRangeLabelToEnglish(rawPrefix);
            if (mapped !== rawPrefix) {
              if (isGenericReferenceRangeLabel(mapped)) return rest;
              return rest ? `${mapped}: ${rest}` : mapped;
            }
            return seg;
          };
          const normalizedParts = rawTrimmed
            .split(/\r?\n|\||;/)
            .map((part) => normalizeVerbatimLinePrefix(part.trim()))
            .filter(Boolean);
          if (normalizedParts.length > 1) {
            return normalizedParts
              .map((part) => {
                const pDir = hasArabicChars(part) ? 'auto' : 'ltr';
                const pDirCss = pDir === 'ltr' ? 'direction:ltr;' : '';
                return `<div dir="${pDir}" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;${pDirCss}unicode-bidi:isolate;${hl}">${dot}<span style="font-weight:${isMatchedLine ? 800 : 700};">${escapeHtml(part)}</span></div>`;
              })
              .join('');
          }
          const finalVerbatim = normalizedParts[0] || rawTrimmed;
          const lineDir = hasArabicChars(finalVerbatim) ? 'auto' : 'ltr';
          const lineDirCss = lineDir === 'ltr' ? 'direction:ltr;' : '';
          return `<div dir="${lineDir}" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;${lineDirCss}unicode-bidi:isolate;${hl}">${dot}<span style="font-weight:${isMatchedLine ? 800 : 700};">${escapeHtml(finalVerbatim)}</span></div>`;
        }
        const engLine = translateRefRangeToEnglish(lineStr);
        if (!engLine) return '';
        const colonIdx = engLine.indexOf(':');
        if (colonIdx > 0) {
          const lbl = engLine.substring(0, colonIdx).trim();
          const val = engLine.substring(colonIdx + 1).trim();
          return `<div style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate;${hl}" dir="ltr">${dot}<span style="font-weight:${isMatchedLine ? 800 : 700};">${escapeHtml(lbl)}:</span> <span dir="ltr" style="unicode-bidi:isolate;display:inline-block;font-weight:${isMatchedLine ? 800 : 700};">${escapeHtml(val)}</span></div>`;
        }
        return `<div dir="ltr" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate;${hl}">${dot}<span style="font-weight:${isMatchedLine ? 800 : 700};">${escapeHtml(engLine)}</span></div>`;
      };

      if (printScope === 'APPLICABLE_ONLY') {
        if (resolved.matchedRange && !resolved.requiresClinicalContext) {
          testRef = formatSingleRangeRowHtml(resolved.matchedRange, false, 1);
        } else if (resolved.requiresClinicalContext && patientDisplayRanges.length > 0) {
          testRef =
            patientDisplayRanges
              .map((r: any) => formatSingleRangeRowHtml(r, false, patientDisplayRanges.length))
              .join('') + missingContextNoteHtml;
        } else {
          const rawCandidate =
            (isTestUserEdited && t.test?.refRangeText && String(t.test.refRangeText).trim() !== ''
              ? t.test.refRangeText
              : resolved.rangeText) || '-';
          const raw = String(rawCandidate).replace(/^Context required\s*[—–-]\s*/i, '').trim() || '-';
          let segments = String(raw)
            .split(/\r?\n|\||;|•/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (segments.length < 2 && /\s+\/\s+/.test(String(raw))) {
            segments = String(raw).split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
          }
          if (segments.length > 1) {
            if (resolved.requiresClinicalContext) {
              testRef =
                segments.map((seg) => formatFreeRangeLineHtml(seg, false, isTestUserEdited)).join('') +
                missingContextNoteHtml;
            } else {
              const normG = normalizeClinicalGender(sample.patient?.gender);
              const matchedSeg = segments.find((seg) => {
                const segUpper = seg.toUpperCase();
                if (normG === 'MALE') {
                  return segUpper.includes('MALE') || segUpper.startsWith('M:') || segUpper.includes('ذكر') || segUpper.includes('رجال');
                }
                if (normG === 'FEMALE') {
                  return segUpper.includes('FEMALE') || segUpper.startsWith('F:') || segUpper.includes('أنثى') || segUpper.includes('انثى') || segUpper.includes('انثي') || segUpper.includes('نساء');
                }
                return false;
              });
              testRef = formatFreeRangeLineHtml(
                matchedSeg || (isTestUserEdited ? String(raw) : segments[0]),
                false,
                isTestUserEdited
              );
            }
          } else {
            testRef =
              (formatFreeRangeLineHtml(raw, false, isTestUserEdited) || `<span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">-</span>`) +
              missingContextNoteHtml;
          }
        }
      } else {
        // printScope === 'ALL': Show reference range brackets; filter out opposite-sex / incompatible rows on conditional hormone tests
        if (rRanges.length > 0) {
          const isPediatricConditionalOnly = Boolean(
            patientDisplayRanges.length === 1 &&
              patientDisplayRanges[0]?.ageMax != null &&
              Number(patientDisplayRanges[0].ageMax) < 12 &&
              rRanges.some((rr: any) => /follicular|luteal|midcycle|ovul|menopaus/i.test(String(rr?.label || '')))
          );
          const shouldFilterDisplay = Boolean(
            rRanges.length > 1 &&
              patientDisplayRanges.length > 0 &&
              (resolved.requiresClinicalContext || Boolean(resolved.appliedConditionLabel) || isPediatricConditionalOnly)
          );
          const rowsToDisplay = shouldFilterDisplay ? patientDisplayRanges : rRanges;
          if (rowsToDisplay.length === 1) {
            testRef = formatSingleRangeRowHtml(rowsToDisplay[0], false, 1) + missingContextNoteHtml;
          } else {
            testRef =
              rowsToDisplay
                .map((r: any) => {
                  const isNormalRowOnAbnormalResult = isAbnormal && isNormalcyLabel(r?.label);
                  const isMatched =
                    hasEnteredValForRef &&
                    !resolved.requiresClinicalContext &&
                    !isNormalRowOnAbnormalResult &&
                    resolved.matchedRange &&
                    (resolved.matchedRange === r ||
                      (resolved.matchedRange.label === r.label &&
                        resolved.matchedRange.text === r.text &&
                        resolved.matchedRange.low === r.low &&
                        resolved.matchedRange.high === r.high));
                  return formatSingleRangeRowHtml(r, Boolean(isMatched), rowsToDisplay.length);
                })
                .join('') + missingContextNoteHtml;
          }
        } else {
          const raw =
            (t.test?.refRangeText && String(t.test.refRangeText).trim() !== '' ? t.test.refRangeText : null) ??
            (t.test?.refRangeLow != null && t.test?.refRangeHigh != null
              ? `${t.test.refRangeLow} - ${t.test.refRangeHigh}`
              : t.test?.refRangeHigh != null && t.test?.refRangeLow == null
                ? `< ${t.test.refRangeHigh}`
                : t.test?.refRangeLow != null && t.test?.refRangeHigh == null
                  ? `> ${t.test.refRangeLow}`
                  : t.refRangeText ||
                    (t.refRangeLow != null && t.refRangeHigh != null
                      ? `${t.refRangeLow} - ${t.refRangeHigh}`
                      : '-'));
          if (isTestUserEdited) {
            testRef = formatFreeRangeLineHtml(String(raw), false, true) || `<span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">-</span>`;
          } else {
            let segments = String(raw)
              .split(/\r?\n|\||;/)
              .map((s) => s.trim())
              .filter(Boolean);
            if (segments.length < 2 && /\s+\/\s+/.test(String(raw))) {
              segments = String(raw).split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
            }
            if (segments.length > 1) {
              const hasEnteredVal = effectiveValue !== undefined && effectiveValue !== null && String(effectiveValue).trim() !== '';
              const matchedNorm = translateRefRangeToEnglish(resolved.rangeText || '').toLowerCase();
              testRef = segments
                .map((seg) => {
                  const segNorm = translateRefRangeToEnglish(seg).toLowerCase();
                  const segColonIdx = seg.indexOf(':');
                  const segLbl = segColonIdx > 0 ? seg.slice(0, segColonIdx).trim() : '';
                  const isNormalSegOnAbnormalResult = isAbnormal && Boolean(segLbl) && isNormalcyLabel(segLbl);
                  const isMatched =
                    hasEnteredVal &&
                    !isNormalSegOnAbnormalResult &&
                    Boolean(matchedNorm) &&
                    (segNorm === matchedNorm || segNorm.endsWith(matchedNorm));
                  return formatFreeRangeLineHtml(seg, isMatched, false);
                })
                .join('');
            } else {
              testRef = formatFreeRangeLineHtml(raw, false, false) || `<span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">-</span>`;
            }
          }
        }
      }

      let displayValue = effectiveValue
        ? `<span${bwNonDirectionalClass} style="font-weight:${isAbnormal ? 900 : (resultValueFontWeight === 'bold' ? 800 : 500)};color:${resColor};${bwNonDirectionalStyle}">${escapeHtml(toEnglishDigits(effectiveValue))}${arrowHtml}</span>`
        : `<span style="color:${isBwArrowsMode ? '#000000' : '#94a3b8'};">Pending</span>`;

      const isZebraActive = Boolean(tableZebraStriping || settings?.tableZebraStriping || settings?.tableStyle === 'zebra'); const rowBg = isZebraActive && rowIdx % 2 === 1 ? '#edf2f7' : 'transparent'; const zebraCellCss = isZebraActive && rowIdx % 2 === 1 ? 'background-color: #edf2f7; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;' : '';
      const borderStyle = tableRowBorders ? `border-bottom: 1px solid ${borderColor};` : '';

      const prior = findPriorForTest(t);
      let priorHtml = '-';
      if (prior) {
        let effectivePriorValue = String(prior.value ?? '');
        if (t.__priorSubfield && Array.isArray(t.__subfields)) {
          const parsedPrior = parseAntibodySubfieldValues(effectivePriorValue, t.__subfields);
          effectivePriorValue = parsedPrior[t.__priorSubfield] || '';
        }
        if (effectivePriorValue.trim() !== '') {
          const priorNumericEval = classifyResultRange(effectivePriorValue, t.test || t, patientContext);
          const priorEval = priorNumericEval.isAbnormal
            ? { ...priorNumericEval, color: isBwArrowsMode ? '#000000' : priorNumericEval.color }
            : (() => {
                const qual = evaluateClinicalResult(effectivePriorValue, t.test || t, patientContext, {
                  subfield: t.__priorSubfield,
                });
                if (qual.isAbnormal) {
                  const hasNumericQuantity = /\d/.test(String(effectivePriorValue ?? ''));
                  const hasQualDir = (qual.arrow === '▲' || qual.arrow === '▼') && (!isBwArrowsMode || hasNumericQuantity);
                  return {
                    ...priorNumericEval,
                    isAbnormal: true,
                    color: isBwArrowsMode ? '#000000' : (qual.color || '#dc2626'),
                    arrow: (hasQualDir ? (qual.arrow === '▼' ? '↓' : '↑') : (isBwArrowsMode ? '' : '↑')) as '↑' | '↓' | '',
                  };
                }
                return priorNumericEval;
              })();
          const priorArrow = priorEval.isAbnormal && priorEval.arrow
            ? ` <strong style="color: ${isBwArrowsMode ? '#000000' : priorEval.color}; font-weight: 900; margin-left: 2px; font-family: Arial, sans-serif;">${priorEval.arrow}</strong>`
            : '';
          const priorNonDirStyle =
            isBwArrowsMode && priorEval.isAbnormal && !priorEval.arrow
              ? 'text-decoration:underline;text-underline-offset:2px;'
              : '';
          priorHtml = `<span style="color:${isBwArrowsMode ? '#000000' : (priorEval.isAbnormal ? priorEval.color : '#475569')};font-weight:${priorEval.isAbnormal ? 800 : 500};${priorNonDirStyle}">${escapeHtml(toEnglishDigits(effectivePriorValue))}${priorArrow}</span>`;
          if (prior.date) {
            priorHtml += `<br/><span style="font-size: 8.5px; color: ${isBwArrowsMode ? '#000000' : '#94a3b8'}; font-weight: 500; direction: ltr; display: inline-block;">${escapeHtml(prior.date)}</span>`;
          }
        }
      }

      const renderClinicalRangeBarHtml = (): string => {
        if (!showRangeBarEnabled || resolved.requiresClinicalContext) return '';
        const numStr = toEnglishDigits(String(effectiveValue ?? '')).trim();
        const numVal = parseFloat(numStr.replace(/^[<>≤≥]\s*/, ''));
        if (!Number.isFinite(numVal)) return '';
        const lowRaw = resolved.low ?? resolved.matchedRange?.low ?? t.test?.refRangeLow ?? t.refRangeLow;
        const highRaw = resolved.high ?? resolved.matchedRange?.high ?? t.test?.refRangeHigh ?? t.refRangeHigh;
        const low = lowRaw !== null && lowRaw !== undefined && Number.isFinite(Number(lowRaw)) ? Number(lowRaw) : null;
        const high = highRaw !== null && highRaw !== undefined && Number.isFinite(Number(highRaw)) ? Number(highRaw) : null;
        if (low === null && high === null) return '';

        let pct = 50;
        let normalLeftPct = 22;
        let normalWidthPct = 56;
        if (low !== null && high !== null && high > low) {
          const span = high - low;
          if (numVal < low) {
            pct = Math.max(4, Math.min(20, 22 - ((low - numVal) / span) * 28));
          } else if (numVal > high) {
            pct = Math.max(80, Math.min(96, 78 + ((numVal - high) / span) * 28));
          } else {
            pct = 22 + ((numVal - low) / span) * 56;
          }
        } else if (high !== null && low === null && high > 0) {
          normalLeftPct = 0;
          normalWidthPct = 72;
          pct = numVal <= high
            ? Math.max(4, Math.min(70, (numVal / high) * 72))
            : Math.max(76, Math.min(96, 72 + ((numVal - high) / high) * 35));
        } else if (low !== null && high === null && low > 0) {
          normalLeftPct = 28;
          normalWidthPct = 72;
          pct = numVal >= low
            ? Math.max(30, Math.min(96, 28 + Math.min(1, (numVal - low) / low) * 68))
            : Math.max(4, Math.min(24, (numVal / low) * 26));
        } else {
          return '';
        }

        const markerColor = isBwArrowsMode
          ? '#000000'
          : isAbnormal
            ? (clinicalEval.color || '#dc2626')
            : '#10b981';
        const bandBg = isBwArrowsMode ? 'rgba(0,0,0,0.16)' : `${primaryCol}26`;
        const trackBg = isBwArrowsMode ? '#ffffff' : '#e2e8f0';
        const trackBorder = isBwArrowsMode ? '1px solid #000000' : '1px solid #cbd5e1';
        const barW = isA5 ? 68 : 92;

        return `
          <div class="clinical-range-bar" data-range-pct="${pct.toFixed(1)}" style="position:relative; width:${barW}px; height:6px; border-radius:999px; background:${trackBg}; border:${trackBorder}; margin-top:4px; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
            <span style="position:absolute; top:0; bottom:0; left:${normalLeftPct}%; width:${normalWidthPct}%; background:${bandBg}; border-radius:999px;"></span>
            <span class="clinical-range-bar-marker" style="position:absolute; top:50%; left:${pct.toFixed(1)}%; width:8px; height:8px; border-radius:50%; background:${markerColor}; border:1.5px solid #ffffff; transform:translate(-50%,-50%); box-shadow:0 0 0 1px ${markerColor};"></span>
          </div>`;
      };

      const rangeBarHtml = renderClinicalRangeBarHtml();
      const hasRefRangeCol = effectiveColumns.some((c: any) => c.id === 'refRange');

      return `
        <tr style="background-color: ${rowBg}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; ${borderStyle} page-break-inside: avoid;">
          ${effectiveColumns.map((col: any) => {
            const alignStyle = `text-align: ${col.align}; vertical-align: top; ${zebraCellCss}`;
            if (col.id === 'testName') {
              return `<td style="padding: ${customCellPadding}; font-size: ${testNameFontSize}px; font-weight: ${testNameFontWeight === 'bold' ? 800 : 500}; color: ${textColor}; ${alignStyle}">${testName}${appliedContextBadgeHtml}</td>`;
            }
            if (col.id === 'result') {
              const formattedDisplayVal = displayValue.includes("\n") ? displayValue.replace(/\n/g, "<br/>") : displayValue;
              return `<td style="padding: ${customCellPadding}; font-size: ${resultValueFontSize}px; overflow-wrap: break-word; word-break: normal; min-width: ${isA5 ? '58px' : '76px'}; vertical-align: top; ${alignStyle}">${formattedDisplayVal}${!hasRefRangeCol ? rangeBarHtml : ''}</td>`;
            }
            if (col.id === 'previous') {
              return `<td style="padding: ${customCellPadding}; ${alignStyle}">${priorHtml}</td>`;
            }
            if (col.id === 'unit') {
              return `<td style="padding: ${customCellPadding}; font-size: ${unitFontSize}px; font-weight: ${unitFontWeight === 'bold' ? 800 : 600}; color: ${textColor}; ${alignStyle}">${testUnit}</td>`;
            }
            if (col.id === 'refRange') {
              return `<td style="padding: ${customCellPadding}; font-size: ${refRangeFontSize}px; font-weight: ${refRangeFontWeight === 'bold' ? 800 : 600}; color: ${textColor}; word-break: break-word; overflow-wrap: anywhere; vertical-align: top; ${alignStyle}">${testRef}${rangeBarHtml}</td>`;
            }
            if (col.id === 'method') {
              const resolvedMethod =
                String(
                  t.method ||
                  t.test?.method ||
                  t.importedFrom ||
                  (t.isCalculated ? 'Calculated Formula' : '') ||
                  t.test?.sampleType ||
                  '—'
                ).trim() || '—';
              return `<td class="method-col-cell" style="padding: ${customCellPadding}; font-size: ${unitFontSize}px; color: ${textColor}; opacity: 0.85; ${alignStyle}">${escapeHtml(resolvedMethod)}</td>`;
            }
            if (col.id === 'notes') {
              return `<td style="padding: ${customCellPadding}; font-size: ${unitFontSize}px; color: ${textColor}; opacity: 0.85; ${alignStyle}">${escapeHtml(t.notes || '-')}</td>`;
            }
            return `<td style="padding: ${customCellPadding}; font-size: ${unitFontSize}px; color: ${textColor}; opacity: 0.85; ${alignStyle}">-</td>`;
          }).join('')}
        </tr>`;
    };

    const hasAmendedBanner = Number(patientBoxParams?.reportVersion || (sample as any)?.reportVersion || 1) > 1;
    const resolvedTemplateId = String(params.template || headerParams?.template || settings?.reportTemplate || 'CLASSIC');
    const modernFooterActive = hasModernBottomFooterEnabled(settings, resolvedTemplateId);
    const isArchTpl = isArchitecturalTemplate(settings?.headerStyle) || isArchitecturalTemplate(resolvedTemplateId);
    const effContactPlace = String(settings?.contactPlacement || (isArchTpl ? 'footer' : 'header')).toLowerCase();
    const effOwnerPlace = String(settings?.ownerPlacement || 'header').toLowerCase();
    const hasModernFooterOwner =
      modernFooterActive &&
      headerParams.showDoctorInfo !== false &&
      (effOwnerPlace === 'footer' || effOwnerPlace === 'both') &&
      Boolean(
        (Array.isArray(headerParams.supervisors) && headerParams.supervisors.length > 0) ||
          headerParams.safeDocName ||
          headerParams.safeDocTitle
      );
    const hasModernFooterContact =
      modernFooterActive &&
      headerParams.showContactInfo !== false &&
      (effContactPlace === 'footer' || effContactPlace === 'both') &&
      Boolean(
        headerParams.safeAddress ||
          headerParams.safePhone ||
          settings?.whatsappNumber ||
          settings?.workingHours
      );
    const supervisorsList = Array.isArray(headerParams.supervisors)
      ? headerParams.supervisors.filter((o: any) => o?.name || o?.title)
      : [];
    const supervisorsInHeaderCount =
      headerParams.showDoctorInfo !== false && effOwnerPlace !== 'footer' && effOwnerPlace !== 'none'
        ? supervisorsList.length
        : 0;
    const modernFooterOwnerCount = hasModernFooterOwner
      ? supervisorsList.length > 0
        ? supervisorsList.length
        : 1
      : 0;
    const hasLetterheadBg = Boolean(
      settings?.useLetterheadBackground && String(settings?.customLetterheadUrl || '').trim()
    );
    const isPreprintedMode = Boolean(
      !hasLetterheadBg &&
        (headerParams?.isPreprinted ||
          settings?.headerMode === 'PREPRINTED' ||
          (!settings?.headerMode && settings?.letterheadMode === 'PREPRINTED') ||
          resolvedTemplateId === 'PREPRINTED_STATIONERY')
    );
    const qrEnabledForBudget = headerParams.qrEnabled !== false;
    const qrPosForBudget = String(headerParams.qrPosition || settings?.qrCodePosition || 'HEADER').toUpperCase();
    const barcodeEnabledForBudget = headerParams.showBarcode ?? (settings?.showBarcode !== false);
    const barcodePosForBudget = String(
      headerParams.barcodePosition || settings?.barcodePosition || 'HEADER'
    ).toUpperCase();
    const hasHeaderQrOrBarcode =
      (qrEnabledForBudget && qrPosForBudget === 'HEADER') ||
      (barcodeEnabledForBudget && barcodePosForBudget === 'HEADER');
    const hasFooterQrOrBarcode =
      (qrEnabledForBudget && qrPosForBudget === 'FOOTER') ||
      (barcodeEnabledForBudget && barcodePosForBudget === 'FOOTER');
    const hasPatientBoxBarcode = barcodeEnabledForBudget && barcodePosForBudget === 'PATIENT_BOX';
    const budgetBaseOpts = {
      isA5,
      customCellPadding,
      tableRowSpacing: settings?.tableRowSpacing,
      testNameFontSize,
      resultValueFontSize,
      refRangeFontSize,
      topMarginMm: settings?.topMarginMm,
      bottomMarginMm: settings?.bottomMarginMm,
      hasAmendedBanner,
      hasModernFooterOwner,
      hasModernFooterContact,
      modernFooterOwnerCount,
      headerPaddingY: Number.isFinite(Number(settings?.headerPaddingY)) ? Number(settings.headerPaddingY) : undefined,
      supervisorsInHeaderCount,
      logoWidthMm: Number.isFinite(Number(settings?.logoWidthMm)) ? Number(settings.logoWidthMm) : undefined,
      isPreprinted: isPreprintedMode,
      hasLetterheadBg,
      hasHeaderQrOrBarcode,
      hasFooterQrOrBarcode,
      hasPatientBoxBarcode,
      showPatientBox: patientBoxParams?.showPatientBox !== false,
      patientLayout: settings?.patientLayout || patientBoxParams?.settings?.patientLayout || 'grid',
      showFooter: settings?.showFooter !== false,
      template: resolvedTemplateId,
    };
    const maxWeightMultiPage = computeGeneralPageMaxWeight({ ...budgetBaseOpts, includePageBadge: true });
    const maxWeightSinglePage = computeGeneralPageMaxWeight({ ...budgetBaseOpts, includePageBadge: false });
    const sectionHeaderWeights = computeGeneralSectionHeaderWeights({
      isA5,
      customCellPadding,
      tableRowSpacing: settings?.tableRowSpacing,
      testNameFontSize,
      resultValueFontSize,
      refRangeFontSize,
      template: resolvedTemplateId,
    });

    interface RenderItem {
      type: 'header' | 'row';
      html: string;
      weight: number;
      categoryName?: string;
    }
    const renderItems: RenderItem[] = [];
    let globalRowIdx = 0;

    const expandAntibodySubtestItems = (t: any): any[] => {
      const subfields = getAntibodySubfields(t.test || t);
      if (!subfields || subfields.length < 2) return [t];
      const rawVal = String(t.resultValue ?? '').trim();
      const isStructured = hasStructuredAntibodySubfields(rawVal, subfields);
      // Preserve legacy unsplit archival rows that have a plain single string (neither structured nor empty)
      if (rawVal !== '' && !isStructured) return [t];

      const parsed = isStructured ? parseAntibodySubfieldValues(rawVal, subfields) : {};
      const baseTitle = getReportEnglishTestName(t.test || t);
      return subfields.map((sf) => ({
        ...t,
        resultValue: parsed[sf] ?? '',
        __subtestName: formatAntibodySubtestName(baseTitle, sf),
        __priorSubfield: sf,
        __subfields: subfields,
      }));
    };

    const pushTestToRenderItems = (t: any, categoryName?: string) => {
      const expanded = expandAntibodySubtestItems(t);
      const effectivePrintScope = String((settings as any)?.printRangeScope || 'ALL').toUpperCase();
      expanded.forEach((subT) => {
        const priorForWeight = showPrevCol ? findPriorForTest(subT) : null;
        const subRanges = Array.isArray(subT?.test?.referenceRanges) ? subT.test.referenceRanges : [];
        let renderedRangeRowsOverride: any[] | undefined = undefined;
        let extraHintLine = false;
        if (subRanges.length > 1) {
          const weightPatientCtx = {
            gender: sample.patient?.gender,
            age: sample.patient?.age,
            ageYears: sample.patient?.ageYears,
            ageMonths: sample.patient?.ageMonths,
            ageDays: sample.patient?.ageDays,
            birthDate: sample.patient?.birthDate,
            targetDate: sample.createdAt,
            clinicalContext: sampleClinicalContext,
          };
          const weightResolved = resolveReferenceRange(
            subT.test || subT,
            sample.patient?.gender,
            sample.patient?.age,
            {
              ...weightPatientCtx,
              resultValue: subT.resultValue,
            },
            sample.createdAt,
            subT.resultValue
          );
          const filteredForPatient = filterRangesForPatientDisplay(subRanges, weightPatientCtx);
          const isPedCond = Boolean(
            filteredForPatient.length === 1 &&
              filteredForPatient[0]?.ageMax != null &&
              Number(filteredForPatient[0].ageMax) < 12 &&
              subRanges.some((rr: any) => /follicular|luteal|midcycle|ovul|menopaus/i.test(String(rr?.label || '')))
          );
          if (effectivePrintScope === 'APPLICABLE_ONLY') {
            if (weightResolved.requiresClinicalContext && filteredForPatient.length > 0) {
              renderedRangeRowsOverride = filteredForPatient;
              extraHintLine = String(subT.resultValue || '').trim() !== '';
            }
          } else if (
            filteredForPatient.length > 0 &&
            (weightResolved.requiresClinicalContext || Boolean(weightResolved.appliedConditionLabel) || isPedCond)
          ) {
            renderedRangeRowsOverride = filteredForPatient;
            extraHintLine = Boolean(weightResolved.requiresClinicalContext) && String(subT.resultValue || '').trim() !== '';
          }
        }
        const w = computeGeneralTestRowWeight(subT, {
          printRangeScope: (settings as any)?.printRangeScope || 'ALL',
          testName: subT.__subtestName || getReportEnglishTestName(subT.test || subT),
          resultValue: subT.resultValue,
          isA5,
          customCellPadding,
          tableRowSpacing: settings?.tableRowSpacing,
          testNameFontSize,
          resultValueFontSize,
          refRangeFontSize,
          hasPreviousColumn: showPrevCol,
          hasPriorDate: Boolean(priorForWeight?.date),
          template: resolvedTemplateId,
          renderedRangeRowsOverride,
          extraHintLine,
        });
        renderItems.push({
          type: 'row',
          weight: showRangeBarEnabled ? Number((w + 0.32).toFixed(2)) : w,
          ...(categoryName ? { categoryName } : {}),
          html: renderGeneralTestRow(subT, globalRowIdx++),
        });
      });
    };

    if (groupByCategory) {
      const groupingStyle = settings?.groupingStyle || 'specialty';
      if (groupingStyle === 'specialty') {
        const dbSpecialties = Array.isArray(store.specialties) ? store.specialties : [];
        const dbGroups = Array.isArray(store.testGroups) ? store.testGroups : [];

        const CANONICAL_SPEC_ALIAS_MAP: Record<string, string> = {
          'clinical chemistry': 'spec-chemistry',
          'clinical chemistry & diabetes': 'spec-chemistry',
          'biochemistry': 'spec-chemistry',
          'chemistry': 'spec-chemistry',
          'hematology': 'spec-hematology',
          'hematology & coagulation': 'spec-hematology',
          'coagulation': 'spec-hematology',
          'hormones': 'spec-hormones',
          'hormones & endocrinology': 'spec-hormones',
          'thyroid & hormones': 'spec-hormones',
          'virology': 'spec-virology',
          'virology & infectious diseases': 'spec-virology',
          'infectious diseases & virology': 'spec-virology',
          'immunology': 'spec-immunology',
          'immunology & serology': 'spec-immunology',
          'serology': 'spec-immunology',
          'molecular biology & genetics': 'spec-molecular',
          'molecular & genetics': 'spec-molecular',
          'molecular (pcr)': 'spec-molecular',
          'microbiology': 'spec-microbiology',
          'microbiology & clinical microscopy': 'spec-microbiology',
          'microbiology & cultures': 'spec-microbiology',
          'tumor markers': 'spec-tumor',
          'toxicology': 'spec-toxicology',
          'toxicology & tdm': 'spec-toxicology',
          'toxicology & drugs': 'spec-toxicology',
          'blood bank': 'spec-bloodbank',
          'blood bank & transfusion': 'spec-bloodbank',
          'histopathology': 'spec-pathology',
          'histopathology & cytology': 'spec-pathology',
          'health & wellness panels': 'spec-wellness',
          'wellness & health panels': 'spec-wellness',
        };

        const specById = new Map(CANONICAL_SPECIALTIES.map((s) => [s.id, { ...s, nameAr: null }]));
        const legacySpecIdRemap = new Map<string, string>();
        for (const s of dbSpecialties) {
          if (!s || !s.id) continue;
          const engName = normalizeSectionToEnglish(s.nameEn || s.nameAr);
          const aliasTargetId = CANONICAL_SPEC_ALIAS_MAP[engName.toLowerCase()];
          if (specById.has(s.id)) {
            const canonicalSpec = specById.get(s.id)!;
            specById.set(s.id, {
              ...canonicalSpec,
              sortOrder: s.sortOrder ?? canonicalSpec.sortOrder,
              nameEn: aliasTargetId === s.id ? canonicalSpec.nameEn : engName,
              nameAr: null,
            });
          } else if (aliasTargetId && specById.has(aliasTargetId)) {
            // Merge legacy DB specialty (e.g. "Biochemistry") into canonical specialty ("Clinical Chemistry")
            legacySpecIdRemap.set(String(s.id), aliasTargetId);
          } else {
            specById.set(s.id, {
              ...s,
              nameEn: engName,
              nameAr: null,
            });
          }
        }

        const grpById = new Map(CANONICAL_TEST_GROUPS.map((g) => [g.id, { ...g, nameAr: null }]));
        for (const g of dbGroups) {
          if (!g || !g.id) continue;
          const remappedSpecId = legacySpecIdRemap.get(String(g.specialtyId)) || g.specialtyId;
          grpById.set(g.id, {
            ...g,
            specialtyId: remappedSpecId,
            nameEn: normalizeSectionToEnglish(g.nameEn || g.nameAr),
            nameAr: null,
          });
        }

        const testsForGrouping = generalWithLipid.map((t: any) => {
          const isCategoryUserEdited = Boolean(t.categoryUserEdited || t.test?.categoryUserEdited);
          const rawSpecId = t.specialtyId ?? t.test?.specialtyId ?? null;
          const mappedSpecId =
            !isCategoryUserEdited && rawSpecId && legacySpecIdRemap.has(String(rawSpecId))
              ? legacySpecIdRemap.get(String(rawSpecId))
              : rawSpecId;
          return {
            ...t,
            categoryUserEdited: isCategoryUserEdited,
            ...(mappedSpecId !== rawSpecId ? { specialtyId: mappedSpecId } : {}),
            test: t.test
              ? {
                  ...t.test,
                  categoryUserEdited: isCategoryUserEdited,
                  ...(mappedSpecId !== rawSpecId ? { specialtyId: mappedSpecId } : {}),
                }
              : t.test,
          };
        });

        const specialties = Array.from(specById.values());
        const groups = Array.from(grpById.values());
        const grouped = groupTests(testsForGrouping, 'specialty', { specialties, groups });

        grouped.sections.forEach((sec) => {
          const secTitle = normalizeSectionToEnglish(sec.nameEn);
          renderItems.push({
            type: 'header',
            weight: sectionHeaderWeights.specialty,
            categoryName: secTitle,
            html: `
              <tr style="background: ${headerBgColor}15; page-break-inside: avoid; break-inside: avoid; page-break-after: avoid; break-after: avoid;">
                <td data-section-header="true" colspan="${effectiveColumns.length}" style="padding: 7px 12px; font-weight: 900; font-size: ${sectionTitleFontSize}px; color: ${headerBgColor}; border-top: 2px solid ${headerBgColor}; border-bottom: 1.5px solid ${borderColor}; text-transform: uppercase; letter-spacing: 0.5px;">
                  ${escapeHtml(secTitle)}
                </td>
              </tr>
            `,
          });

          sec.groups.forEach((grp) => {
            const grpTitle = normalizeSectionToEnglish(grp.nameEn);
            renderItems.push({
              type: 'header',
              weight: sectionHeaderWeights.group,
              categoryName: grpTitle,
              html: `
                <tr style="background: rgba(0,0,0,0.03); page-break-inside: avoid; break-inside: avoid; page-break-after: avoid; break-after: avoid;">
                  <td data-section-header="true" colspan="${effectiveColumns.length}" style="padding: 5px 16px; font-weight: 800; font-size: ${subGroupTitleFontSize}px; color: #334155; border-bottom: 1px solid ${borderColor};">
                    ${escapeHtml(grpTitle)}
                  </td>
                </tr>
              `,
            });
            grp.tests.forEach((t) => pushTestToRenderItems(t, grpTitle));
          });

          sec.directTests.forEach((t) => pushTestToRenderItems(t, secTitle));
        });
      } else {
        const categories: { [key: string]: any[] } = {};
        generalWithLipid.forEach((t: any) => {
          const cat = resolveDisplayCategorySection(t);
          if (!categories[cat]) categories[cat] = [];
          categories[cat].push(t);
        });

        Object.keys(categories).forEach((catName) => {
          renderItems.push({
            type: 'header',
            weight: sectionHeaderWeights.category,
            categoryName: catName,
            html: `
              <tr style="background: rgba(0,0,0,0.04); page-break-inside: avoid; break-inside: avoid; page-break-after: avoid; break-after: avoid;">
                <td data-section-header="true" colspan="${effectiveColumns.length}" style="padding: 6px 12px; font-weight: 800; font-size: ${sectionTitleFontSize}px; color: ${headerBgColor}; border-bottom: 2px solid ${borderColor};">
                  ${escapeHtml(catName)}
                </td>
              </tr>
            `,
          });
          categories[catName].forEach((t) => pushTestToRenderItems(t, catName));
        });
      }
    } else {
      generalWithLipid.forEach((t: any) => pushTestToRenderItems(t));
    }

    const generalPages: string[] = [];

    if (renderItems.length > 0) {
      const totalRenderWeight = renderItems.reduce((sum, item) => sum + item.weight, 0);
      if (totalRenderWeight <= maxWeightSinglePage) {
        // Single-page reports do not render the multi-page "Page X of Y" badge, recovering 20px directly
        generalPages.push(renderItems.map((item) => item.html).join(''));
      } else {
        let currentPageRows: string[] = [];
        let currentWeight = 0;
        let currentPageHasTestRow = false;
        let activeCategoryName: string | undefined = undefined;

        for (let i = 0; i < renderItems.length; i++) {
          const item = renderItems[i];
          if (item.categoryName) {
            activeCategoryName = item.categoryName;
          }

          // For any section/group header, look ahead across ALL consecutive headers + their first test row
          // so headers can never be stranded at the bottom of a page or split from their first group/test.
          let orphanLookaheadWeight = 0;
          if (item.type === 'header') {
            let j = i + 1;
            while (j < renderItems.length && renderItems[j].type === 'header') {
              orphanLookaheadWeight += renderItems[j].weight;
              j++;
            }
            if (j < renderItems.length) {
              orphanLookaheadWeight += renderItems[j].weight;
            }
          }

          // Never flush a page that has zero test rows yet (prevents empty/header-only pages)
          const wouldOverflow =
            currentPageHasTestRow &&
            (currentWeight + item.weight > maxWeightMultiPage ||
              (orphanLookaheadWeight > 0 && currentWeight + item.weight + orphanLookaheadWeight > maxWeightMultiPage));

          if (wouldOverflow) {
            generalPages.push(currentPageRows.join(''));
            currentPageRows = [];
            currentWeight = 0;
            currentPageHasTestRow = false;

            // If breaking inside a category, prepend continuation banner
            if (item.type === 'row' && activeCategoryName && groupByCategory) {
              const contHeader = `
                <tr style="background: rgba(0,0,0,0.03); page-break-inside: avoid; break-inside: avoid;">
                  <td data-section-header="true" colspan="${effectiveColumns.length}" style="padding: 4px 12px; font-weight: 700; font-size: ${Math.max(10, sectionTitleFontSize - 2)}px; color: ${headerBgColor}; border-bottom: 1px dashed ${borderColor};">
                    ${escapeHtml(activeCategoryName)}
                  </td>
                </tr>
              `;
              currentPageRows.push(contHeader);
              currentWeight += sectionHeaderWeights.continued;
            }
          }

          currentPageRows.push(item.html);
          currentWeight += item.weight;
          if (item.type === 'row') {
            currentPageHasTestRow = true;
          }
        }

        if (currentPageRows.length > 0) {
          generalPages.push(currentPageRows.join(''));
        }
      }
    }

    const totalGeneralPages = generalPages.length;
    generalPages.forEach((pageRowsHtml, pageIdx) => {
      const pageBadge = totalGeneralPages > 1
        ? `<div style="display: flex; justify-content: space-between; align-items: center; font-size: ${Math.max(10.5, Math.round(sectionTitleFontSize * 0.72))}px; font-weight: 700; color: #0f172a; margin-bottom: 6px; padding: 0 4px;" dir="ltr">
             <span>LABORATORY DIAGNOSTIC REPORT</span>
             <span>Page ${pageIdx + 1} of ${totalGeneralPages}</span>
           </div>`
        : '';

      renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}
            ${pageBadge}
            <table dir="ltr" style="width: 100%; border-collapse: collapse; margin-bottom: ${isA5 ? '10px' : '20px'}; font-size: ${isA5 ? '10px' : '12px'}; text-align: left;">
              <thead>
                <tr class="table-header" style="background: ${headerBgColor}; color: ${headerTextColor};">
                  ${effectiveColumns.map((col: any, idx: number) => `
                    <th style="padding: ${customCellPadding}; text-align: ${col.align}; font-size: ${isA5 ? Math.max(8.5, testNameFontSize - 0.5) : testNameFontSize}px; line-height: 1.2; ${idx === 0 ? 'border-radius: 6px 0 0 0;' : ''} ${idx === effectiveColumns.length - 1 ? 'border-radius: 0 6px 0 0;' : ''}">
                      ${escapeHtml(col.label)}
                    </th>
                  `).join('')}
                </tr>
              </thead>
              <tbody>
                ${pageRowsHtml}
              </tbody>
            </table>
          </div>
          <div class="report-footer-pinned">
            ${renderFooter(safeFooter, safeLabName)}
          </div>
        </div>
      `);
    });
  }

  const isFemale = normalizeClinicalGender(patient.gender) === 'FEMALE';
  const rbcRef = isFemale ? '4.00 - 5.20' : '4.50 - 5.90';
  const rbcLow = isFemale ? 4.0 : 4.5;
  const rbcHigh = isFemale ? 5.2 : 5.9;
  const hgbRef = isFemale ? '12.0 - 15.5' : '13.0 - 17.5';
  const hgbLow = isFemale ? 12.0 : 13.0;
  const hgbHigh = isFemale ? 15.5 : 17.5;
  const hctRef = isFemale ? '36.0 - 48.0' : '40.0 - 52.0';
  const hctLow = isFemale ? 36.0 : 40.0;
  const hctHigh = isFemale ? 48.0 : 52.0;

  let priorCbcParsed: ParsedCbcFromTemplates | null = null;
  let priorCbcDate = '';
  const priorCbcHistory: PriorCbcVisit[] = [];
  const formatPriorCbcIsoDate = (rawDate: any): string => {
    if (!rawDate) return '';
    const d = new Date(rawDate);
    if (!isNaN(d.getTime())) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    return formatEnglishDate(rawDate);
  };
  const pushPriorCbcVisit = (rawResultValue: string, rawDate: any, sampleId?: string) => {
    const trimmed = String(rawResultValue || '').trim();
    if (!trimmed) return;
    if (sampleId && priorCbcHistory.some((h) => h.sampleId && h.sampleId === sampleId)) return;
    const parsedPrior = parseCbcDataFromTemplates(trimmed);
    const hasAnyCoreValue = Boolean(
      (parsedPrior.wbc && parsedPrior.wbc !== '-') ||
      (parsedPrior.rbc && parsedPrior.rbc !== '-') ||
      (parsedPrior.hgb && parsedPrior.hgb !== '-') ||
      (parsedPrior.plt && parsedPrior.plt !== '-')
    );
    if (!hasAnyCoreValue) return;
    const dateStr = formatPriorCbcIsoDate(rawDate);
    // Avoid duplicating identical explicit previousValue + matching priorSamples entry
    if (
      priorCbcHistory.some(
        (h) =>
          h.date === dateStr &&
          h.parsed.wbc === parsedPrior.wbc &&
          h.parsed.rbc === parsedPrior.rbc &&
          h.parsed.hgb === parsedPrior.hgb &&
          h.parsed.plt === parsedPrior.plt
      )
    ) {
      return;
    }
    priorCbcHistory.push({ parsed: parsedPrior, date: dateStr, sampleId });
  };

  const cbcExplicitlyDisabled =
    (settings as any)?.showPreviousResults === false ||
    cbcTests.some((t: any) => (t as any).includePrevious === false);
  const cbcToggle = cbcTests.find((t: any) => (t as any).includePrevious);

  if (!cbcExplicitlyDisabled) {
    if (cbcToggle && (cbcToggle as any).previousValue && String((cbcToggle as any).previousValue).trim() !== '') {
      pushPriorCbcVisit(
        String((cbcToggle as any).previousValue),
        (cbcToggle as any).previousDate,
        (cbcToggle as any).previousSampleId ? String((cbcToggle as any).previousSampleId) : undefined
      );
    }

    const orderedPriorSamples = [...priorSamples].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const preferredSampleId = cbcToggle ? (cbcToggle as any).previousSampleId : undefined;
    const preferredTid = cbcToggle ? ((cbcToggle as any).testId || (cbcToggle as any).test?.id) : undefined;

    if (preferredSampleId) {
      const picked = orderedPriorSamples.find((s) => s.id === preferredSampleId);
      if (picked) {
        const pCbc: any =
          (picked.tests || []).find((x: any) => preferredTid && (x.testId === preferredTid || x.test?.id === preferredTid)) ||
          (picked.tests || []).find((x: any) => isCbcTest(x.test || x));
        if (pCbc && pCbc.resultValue && String(pCbc.resultValue).trim() !== '') {
          pushPriorCbcVisit(String(pCbc.resultValue), picked.createdAt, String(picked.id));
        }
      }
    }

    for (const ps of orderedPriorSamples) {
      if (priorCbcHistory.length >= 2) break;
      const pCbc =
        (ps.tests || []).find((x: any) => preferredTid && (x.testId === preferredTid || x.test?.id === preferredTid)) ||
        (ps.tests || []).find((t: any) => isCbcTest(t.test || t));
      if (pCbc && pCbc.resultValue && String(pCbc.resultValue).trim() !== '') {
        pushPriorCbcVisit(String(pCbc.resultValue), ps.createdAt, String(ps.id));
      }
    }
  }

  if (priorCbcHistory.length > 0) {
    priorCbcParsed = priorCbcHistory[0].parsed;
    priorCbcDate = priorCbcHistory[0].date;
  }

  const renderCbcRow = (name: string, val: string, unit: string, ref: string, _low: number, _high: number, priorVal?: string) => {
    const hasVal = val && val !== '-';
    const hasPrior = priorVal && priorVal !== '-';
    const evalResult = hasVal ? classifyResultRange(val, { low: _low, high: _high }) : null;
    const isAbnormal = evalResult?.isAbnormal || false;
    const rowColor = isAbnormal ? evalResult!.color : textColor;
    const arrowHtml = isAbnormal
      ? ` <strong style="color: ${evalResult!.color}; font-weight: 900; margin-left: 4px; font-family: Arial, sans-serif;">${evalResult!.arrow}</strong>`
      : '';

    let priorHtml = '-';
    if (hasPrior) {
      const priorEval = classifyResultRange(priorVal!, { low: _low, high: _high });
      const priorColor = priorEval.isAbnormal ? priorEval.color : '#475569';
      const priorArrow = priorEval.isAbnormal
        ? ` <strong style="color: ${priorEval.color}; font-weight: 900; margin-left: 2px; font-family: Arial, sans-serif;">${priorEval.arrow}</strong>`
        : '';
      priorHtml = `<span style="color: ${priorColor}; font-weight: ${priorEval.isAbnormal ? 800 : 600};">${escapeHtml(priorVal!)}${priorArrow}</span>`;
    }

    return `
      <tr style="border-bottom: 1px solid #f1f5f9; page-break-inside: avoid; font-size: ${specialFormFontSize}px;">
        <td style="padding: ${customCellPadding}; font-weight: 700; color: #1e293b; text-align: left;">${name}</td>
        <td style="padding: ${customCellPadding}; font-weight: ${isAbnormal ? 900 : 800}; color: ${rowColor}; text-align: left;">
          ${hasVal ? `${escapeHtml(val)}${arrowHtml}` : '<span style="color:#94a3b8;">Pending</span>'}
        </td>
        ${priorCbcParsed ? `
          <td style="padding: ${customCellPadding}; font-weight: 700; color: #475569; text-align: left;">
            ${priorHtml}
          </td>
        ` : ''}
        <td style="padding: ${customCellPadding}; color: #0f172a; font-weight: ${unitFontWeight === 'bold' ? 800 : 700}; text-align: left;">${unit}</td>
        <td style="padding: ${customCellPadding}; color: #0f172a; font-weight: ${refRangeFontWeight === 'bold' ? 800 : 700}; text-align: left;"><span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">${ref}</span></td>
      </tr>`;
  };

  const renderDiffRow = (name: string, pctStr: string, refPct: string, _low: number, _high: number, wbcVal: number, priorPct?: string) => {
    const num = parseFloat(pctStr);
    const hasVal = pctStr && pctStr !== '-';
    const evalResult = hasVal ? classifyResultRange(pctStr, { low: _low, high: _high }) : null;
    const isAbnormal = evalResult?.isAbnormal || false;
    const diffColor = isAbnormal ? evalResult!.color : textColor;
    const arrowHtml = isAbnormal
      ? ` <strong style="color: ${evalResult!.color}; font-weight: 900; margin-left: 4px; font-family: Arial, sans-serif;">${evalResult!.arrow}</strong>`
      : '';

    const absVal = hasVal && !isNaN(num) && wbcVal > 0 ? ((wbcVal * num) / 100).toFixed(2) : '-';
    const hasPrior = priorPct && priorPct !== '-';
    let priorHtml = '-';
    if (hasPrior) {
      const priorEval = classifyResultRange(priorPct!, { low: _low, high: _high });
      const priorColor = priorEval.isAbnormal ? priorEval.color : '#475569';
      const priorArrow = priorEval.isAbnormal
        ? ` <strong style="color: ${priorEval.color}; font-weight: 900; margin-left: 2px; font-family: Arial, sans-serif;">${priorEval.arrow}</strong>`
        : '';
      priorHtml = `<span style="color: ${priorColor}; font-weight: ${priorEval.isAbnormal ? 800 : 600};">${escapeHtml(priorPct!)} %${priorArrow}</span>`;
    }

    return `
      <tr style="border-bottom: 1px solid #f1f5f9; page-break-inside: avoid; font-size: ${specialFormFontSize}px;">
        <td style="padding: ${customCellPadding}; font-weight: 700; color: #1e293b; text-align: left;">${name}</td>
        <td style="padding: ${customCellPadding}; font-weight: ${isAbnormal ? 900 : 800}; color: ${diffColor}; text-align: left;">
          ${hasVal ? `${escapeHtml(pctStr)} %${arrowHtml}` : '<span style="color:#94a3b8;">Pending</span>'}
        </td>
        ${priorCbcParsed ? `
          <td style="padding: ${customCellPadding}; font-weight: 700; color: #475569; text-align: left;">
            ${priorHtml}
          </td>
        ` : ''}
        <td style="padding: ${customCellPadding}; font-weight: 800; color: ${headerBgColor}; text-align: left;">
          ${absVal !== '-' ? `${absVal} <span style="font-size: ${Math.max(10, specialFormFontSize - 1.5)}px; color: #0f172a; font-weight: ${unitFontWeight === 'bold' ? 800 : 700};">10^3/uL</span>` : '-'}
        </td>
        <td style="padding: ${customCellPadding}; color: #0f172a; font-weight: ${refRangeFontWeight === 'bold' ? 800 : 700}; text-align: left;"><span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">${refPct}</span></td>
      </tr>`;
  };

  if (shouldRenderCbc) {
    for (const cbc of cbcTests) {
      const rawVal = cbc.resultValue ? String(cbc.resultValue) : '';
      const parsed = parseCbcDataFromTemplates(rawVal);
      let activeCbcLayout = explicitCbcLayout || (settings as any)?.cbcLayoutTemplate || 'CLASSIC_5PART';
      const devName = String((cbc as any).importedFrom || (sample as any).importedFrom || (sample as any).deviceName || '').toLowerCase();
      // Preserve CLINICAL_UNIFIED when explicitly chosen as the lab's unified CBC design in Settings
      if (!explicitCbcLayout && activeCbcLayout !== 'CLINICAL_UNIFIED') {
        if (rawVal.includes('DEVICE: SWELAB_3PART')) {
          activeCbcLayout = 'SWELAB_3PART';
        } else if (rawVal.includes('DEVICE: MINDRAY_3PART')) {
          activeCbcLayout = 'MINDRAY_3PART';
        } else if (rawVal.includes('DEVICE: MINDRAY_5PART')) {
          activeCbcLayout = 'MINDRAY_5PART';
        } else if (rawVal.includes('DEVICE: SYSMEX_3PART')) {
          activeCbcLayout = 'SYSMEX_3PART';
        } else if (devName) {
          if (devName.includes('swelab') || devName.includes('boule')) {
            activeCbcLayout = 'SWELAB_3PART';
          } else if (devName.includes('mindray') || devName.includes('bc-') || devName.includes('bc3000')) {
            activeCbcLayout = (devName.includes('5000') || devName.includes('5150') || devName.includes('5380')) ? 'MINDRAY_5PART' : 'MINDRAY_3PART';
          } else if (devName.includes('sysmex')) {
            activeCbcLayout = 'SYSMEX_3PART';
          }
        }
      }

      const cbcContentHtml = renderCbcTemplate({
        layout: activeCbcLayout,
        cbc,
        parsed,
        priorCbcParsed,
        priorCbcDate,
        priorCbcHistory,
        isFemale,
        specialFormFontSize: rawSpecialFormFontSize || Number(settings?.print_special_form_font_size) || Number(settings?.specialFormFontSize) || 13,
        customCellPadding: rawCustomCellPadding,
        textColor,
        headerBgColor,
        borderColor,
        settings,
        generateHistogramSvg,
        sample,
        patient: sample?.patient,
        paperSize,
        displayReportDate,
      });

      renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}
            <div class="${isA5 ? 'cbc-a5-sheet' : ''}">${cbcContentHtml}</div>
          </div>
          <div class="report-footer-pinned">
            ${renderFooter(safeFooter, safeLabName)}
          </div>
        </div>
      `);
    }
  }

  const gueCustomRanges = resolveGueEffectiveRanges(settings);

  const isDirectionalGueNumericEntry = (rawKey: string, cleanVal: string): boolean => {
    const valStr = String(cleanVal || '').trim();
    if (!/\d/.test(valStr)) return false;
    // Exclude qualitative plus notations like "+1", "2+", "Trace"
    if (/^(?:\++|\d\+|trace|pos|positive|neg|negative|few|many|moderate|occasional|present|turbid|cloudy)/i.test(valStr)) {
      return false;
    }
    const k = rawKey.toLowerCase();
    return (
      k.includes('sp') ||
      k.includes('grav') ||
      k === 'ph' ||
      k.includes('reaction') ||
      k.includes('pus') ||
      k.includes('wbc') ||
      k.includes('rbc') ||
      k.includes('vol')
    );
  };

  const isNilOrAbsentClinicalValue = (rawVal?: string | null): boolean => {
    const v = String(rawVal || '').trim().toLowerCase();
    return (
      !v ||
      v === '-' ||
      v === 'nil' ||
      v === 'none' ||
      v === 'not seen' ||
      v === 'not detected' ||
      v === 'absent' ||
      v === 'negative' ||
      v === 'neg' ||
      v.startsWith('nil (')
    );
  };

  const extractGueRawSections = (rawVal: string) => {
    let physicalParts: string[] = [];
    let chemicalParts: string[] = [];
    let microParts: string[] = [];
    let noteText = '';

    if (rawVal.trim().startsWith('{')) {
      try {
        const obj = JSON.parse(rawVal);
        if (obj.color) physicalParts.push(`Color: ${obj.color}`);
        if (obj.appearance || obj.aspect || obj.clarity) physicalParts.push(`Clarity: ${obj.appearance || obj.aspect || obj.clarity}`);
        if (obj.spGravity) physicalParts.push(`Sp.Gr: ${obj.spGravity}`);
        if (obj.reactionPh || obj.reaction || obj.ph) physicalParts.push(`pH: ${obj.reactionPh || obj.reaction || obj.ph}`);
        if (obj.volume) physicalParts.push(`Volume: ${obj.volume}`);
        if (obj.odor) physicalParts.push(`Odor: ${obj.odor}`);
        if (obj.protein) chemicalParts.push(`Protein: ${obj.protein}`);
        if (obj.glucose || obj.sugar) chemicalParts.push(`Sugar: ${obj.glucose || obj.sugar}`);
        if (obj.ketones) chemicalParts.push(`Ketones: ${obj.ketones}`);
        if (obj.bilirubin) chemicalParts.push(`Bilirubin: ${obj.bilirubin}`);
        if (obj.urobilinogen) chemicalParts.push(`Urob: ${obj.urobilinogen}`);
        if (obj.blood) chemicalParts.push(`Blood: ${obj.blood}`);
        if (obj.nitrite) chemicalParts.push(`Nitrite: ${obj.nitrite}`);
        if (obj.leukocyteEsterase || obj.leukocytes) chemicalParts.push(`Leukocytes: ${obj.leukocyteEsterase || obj.leukocytes}`);
        if (obj.pusCells || obj.pus) microParts.push(`Pus: ${obj.pusCells || obj.pus}`);
        if (obj.rbcs || obj.rbc) microParts.push(`RBCs: ${obj.rbcs || obj.rbc}`);
        if (obj.epithelialCells) microParts.push(`Epith: ${obj.epithelialCells}`);
        if (obj.crystals) microParts.push(`Crystals: ${obj.crystals}`);
        if (obj.casts) microParts.push(`Casts: ${obj.casts}`);
        if (obj.bacteria) microParts.push(`Bacteria: ${obj.bacteria}`);
        if (obj.yeast) microParts.push(`Yeast: ${obj.yeast}`);
        if (obj.mucus) microParts.push(`Mucus: ${obj.mucus}`);
        if (obj.otherNotes || obj.notes) noteText = String(obj.otherNotes || obj.notes).trim();
      } catch {}
    }

    if (physicalParts.length === 0 && chemicalParts.length === 0 && microParts.length === 0) {
      const clean = rawVal.replace(/\[.*?G\.?U\.?E.*?\]/gi, '').trim();
      const lines = clean.split('\n').filter(Boolean);
      lines.forEach((line) => {
        const cleanLine = line.trim();
        if (cleanLine.toUpperCase().startsWith('PHYSICAL:')) {
          physicalParts = cleanLine.replace(/PHYSICAL:/i, '').split('|').map(p => p.trim()).filter(Boolean);
        } else if (cleanLine.toUpperCase().startsWith('CHEMICAL:')) {
          chemicalParts = cleanLine.replace(/CHEMICAL:/i, '').split('|').map(p => p.trim()).filter(Boolean);
        } else if (cleanLine.toUpperCase().startsWith('MICROSCOPIC:')) {
          microParts = cleanLine.replace(/MICROSCOPIC:/i, '').split('|').map(p => p.trim()).filter(Boolean);
        } else if (cleanLine.toUpperCase().startsWith('NOTES:')) {
          noteText = cleanLine.replace(/NOTES?:/i, '').trim();
        }
      });
    }

    return { physicalParts, chemicalParts, microParts, noteText };
  };

  const buildGuePriorValueMap = (rawVal: string): Map<string, string> => {
    const map = new Map<string, string>();
    const parsed = extractGueRawSections(rawVal);
    const registerEntries = (entries: string[], section: GueSection) => {
      for (const rawEntry of entries) {
        let entry = rawEntry.trim();
        if (!entry) continue;
        if (section === 'microscopic' && /^trichomonas:/i.test(entry)) {
          const tVal = entry.replace(/^trichomonas:\s*/i, '').trim();
          if (!isNilOrAbsentClinicalValue(tVal)) {
            entry = `Other: Trichomonas: ${tVal}`;
          } else {
            continue;
          }
        }
        const colonIdx = entry.indexOf(':');
        if (colonIdx <= 0) continue;
        const rawKey = entry.substring(0, colonIdx).trim();
        const rawV = entry.substring(colonIdx + 1).trim();
        if (!rawV) continue;
        const displayV = toEnglishDigits(translateQualitativeResult(rawV));
        const kLower = rawKey.toLowerCase();
        const cleanV =
          section === 'microscopic' && (kLower.includes('pus') || kLower.includes('wbc') || kLower.includes('rbc'))
            ? formatGueMicroscopicHpf(displayV)
            : displayV;
        const canonKey = canonicalizeGueFlagKey(rawKey);
        if (canonKey && cleanV) {
          map.set(canonKey, cleanV);
        }
      }
    };
    registerEntries(parsed.physicalParts, 'physical');
    registerEntries(parsed.chemicalParts, 'chemical');
    registerEntries(parsed.microParts, 'microscopic');
    return map;
  };

  const estimateWrappedLineCount = (
    text: string,
    colWidthPx: number,
    fontSizePx: number
  ): number => {
    const raw = String(text || '').trim();
    if (!raw) return 1;
    const avgCharPx = Math.max(4.5, fontSizePx * 0.56);
    const charsPerLine = Math.max(8, Math.floor(colWidthPx / avgCharPx));
    return raw.split('\n').reduce((sum, seg) => {
      const len = seg.trim().length;
      return sum + Math.max(1, Math.ceil(len / charsPerLine));
    }, 0);
  };

  const renderGueSingleRowHtml = (
    entry: string,
    idx: number,
    section: GueSection,
    cellPad: string,
    fontSizePx: number,
    flagOverrides?: GueFieldFlagMap,
    priorValueMap?: Map<string, string> | null
  ): string => {
    const colonIdx = entry.indexOf(':');
    const rawKey = colonIdx > 0 ? entry.substring(0, colonIdx).trim() : entry.trim();
    const rawVal = colonIdx > 0 ? entry.substring(colonIdx + 1).trim() : '-';
    const rawDisplayVal = toEnglishDigits(translateQualitativeResult(rawVal || '-'));
    const kLower = rawKey.toLowerCase();
    const cleanVal =
      section === 'microscopic' && (kLower.includes('pus') || kLower.includes('wbc') || kLower.includes('rbc'))
        ? formatGueMicroscopicHpf(rawDisplayVal)
        : rawDisplayVal;
    const meta = parseGueDisplayMeta(rawKey, section, gueCustomRanges);
    const evalRes = evaluateGueEntry(`${rawKey}: ${cleanVal}`, section, flagOverrides, gueCustomRanges);
    const rowBg = idx % 2 === 1 ? '#f8fafc' : '#ffffff';

    const allowArrow =
      evalRes.isAbnormal &&
      Boolean(evalRes.arrow) &&
      (!isBwArrowsMode || isDirectionalGueNumericEntry(rawKey, cleanVal));
    const isBwNonDirectional = isBwArrowsMode && evalRes.isAbnormal && !allowArrow;
    const resColor = isBwArrowsMode ? '#000000' : (evalRes.isAbnormal ? evalRes.color : textColor);
    const arrowHtml = allowArrow
      ? ` <strong style="color: ${isBwArrowsMode ? '#000000' : evalRes.color}; font-weight: 900; margin-left: 4px; font-family: Arial, sans-serif;">${evalRes.arrow}</strong>`
      : '';
    const valueHtml = `<span${isBwNonDirectional ? ' class="bw-abnormal-emphasis"' : ''} style="font-weight: ${evalRes.isAbnormal ? 900 : 700}; color: ${resColor};${isBwNonDirectional ? ' text-decoration: underline; text-underline-offset: 2px;' : ''} unicode-bidi: isolate;">${escapeHtml(cleanVal)}${arrowHtml}</span>`;

    const hasPrior = Boolean(priorValueMap && priorValueMap.size > 0);
    let priorCellHtml = '';
    if (hasPrior) {
      const canonKey = canonicalizeGueFlagKey(rawKey);
      const priorVal = priorValueMap?.get(canonKey);
      const priorText = priorVal && priorVal.trim() !== '' ? priorVal : '-';
      const priorColor = priorText === '-' ? '#475569' : (isBwArrowsMode ? '#000000' : '#0f172a');
      priorCellHtml = `<td data-gue-prior-cell="true" style="padding: ${cellPad}; text-align: center; color: ${priorColor}; font-weight: ${priorText === '-' ? 600 : 700}; font-size: ${Math.max(9, fontSizePx - (isA5 ? 0.5 : 0))}px; overflow-wrap: break-word; word-break: normal; border-left: 1px solid #e2e8f0;"><span style="unicode-bidi: isolate;">${escapeHtml(priorText)}</span></td>`;
    }

    return `
      <tr style="background: ${rowBg}; border-bottom: 1px solid #e2e8f0; page-break-inside: avoid; break-inside: avoid;">
        <td style="padding: ${cellPad}; font-weight: 600; color: #0f172a; text-align: left; font-size: ${fontSizePx}px; overflow-wrap: break-word; word-break: normal;">${escapeHtml(meta.label)}</td>
        <td style="padding: ${cellPad}; text-align: center; font-size: ${fontSizePx}px; overflow-wrap: break-word; word-break: normal;">${valueHtml}</td>
        <td style="padding: ${cellPad}; text-align: center; color: ${isBwArrowsMode ? '#000000' : '#0f172a'}; font-weight: ${refRangeFontWeight === 'bold' ? 800 : 700}; font-size: ${fontSizePx}px; overflow-wrap: break-word; word-break: normal;">${escapeHtml(meta.normalRange)}</td>
        ${priorCellHtml}
      </tr>
    `;
  };

  const renderGueTableRows = (
    entries: string[],
    section: GueSection,
    cellPad: string,
    fontSizePx: number,
    flagOverrides?: GueFieldFlagMap,
    priorValueMap?: Map<string, string> | null
  ): string => {
    const colSpan = priorValueMap && priorValueMap.size > 0 ? 4 : 3;
    if (entries.length === 0) {
      return `<tr><td colspan="${colSpan}" style="padding: ${cellPad}; color: #94a3b8; font-size: ${fontSizePx}px; text-align: left;">Pending</td></tr>`;
    }
    return entries
      .map((entry, idx) => renderGueSingleRowHtml(entry, idx, section, cellPad, fontSizePx, flagOverrides, priorValueMap))
      .join('');
  };

  // 3. Dedicated General Urine Examination (G.U.E) Page
  if (shouldRenderGue) {
    const orderedPriorSamplesForSpecials = [...priorSamples].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    for (const gue of gueTests) {
      const rawVal = gue.resultValue ? String(gue.resultValue) : '';
      const gueFlagOverrides = parseGueFlagOverrides(rawVal);
      const { physicalParts, chemicalParts, microParts, noteText } = extractGueRawSections(rawVal);

      // Resolve most recent prior G.U.E visit (honoring global showPreviousResults & per-test includePrevious opt-out)
      let priorGueDate = '';
      let priorGueValues: Map<string, string> | null = null;
      const gueExplicitlyDisabled =
        (settings as any)?.showPreviousResults === false ||
        (gue as any).includePrevious === false;

      if (!gueExplicitlyDisabled) {
        const tryUsePriorGue = (candidateVal: string, candidateDate: any): boolean => {
          const trimmed = String(candidateVal || '').trim();
          if (!trimmed) return false;
          const vMap = buildGuePriorValueMap(trimmed);
          if (vMap.size === 0) return false;
          priorGueValues = vMap;
          priorGueDate = formatPriorCbcIsoDate(candidateDate) || 'Prev';
          return true;
        };

        let resolvedPriorGue = false;
        if ((gue as any).previousValue && String((gue as any).previousValue).trim() !== '') {
          resolvedPriorGue = tryUsePriorGue(String((gue as any).previousValue), (gue as any).previousDate);
        }

        const gueTid = (gue as any).testId || (gue as any).test?.id;
        const preferredSampleId = (gue as any).previousSampleId;
        if (!resolvedPriorGue && preferredSampleId) {
          const picked = orderedPriorSamplesForSpecials.find((s) => s.id === preferredSampleId);
          if (picked) {
            const pGue =
              (picked.tests || []).find((x: any) => gueTid && (x.testId === gueTid || x.test?.id === gueTid)) ||
              (picked.tests || []).find((x: any) => isGueTest(x.test || x));
            if (pGue && pGue.resultValue) {
              resolvedPriorGue = tryUsePriorGue(String(pGue.resultValue), picked.createdAt);
            }
          }
        }
        if (!resolvedPriorGue) {
          for (const ps of orderedPriorSamplesForSpecials) {
            const pGue =
              (ps.tests || []).find((x: any) => gueTid && (x.testId === gueTid || x.test?.id === gueTid)) ||
              (ps.tests || []).find((x: any) => isGueTest(x.test || x));
            if (pGue && pGue.resultValue && tryUsePriorGue(String(pGue.resultValue), ps.createdAt)) {
              break;
            }
          }
        }
      }

      const hasPriorGue = Boolean(priorGueValues && (priorGueValues as Map<string, string>).size > 0);
      const gueColSpan = hasPriorGue ? 4 : 3;

      const printablePhysical = physicalParts.filter((p) => {
        const idx = p.indexOf(':');
        if (idx < 0) return Boolean(p.trim());
        return p.substring(idx + 1).trim() !== '';
      });

      const priorGueHasPositive = (canonKey: string): boolean => {
        if (!priorGueValues) return false;
        const pv = (priorGueValues as Map<string, string>).get(canonKey);
        return Boolean(pv && !isNilOrAbsentClinicalValue(pv));
      };

      const printableMicro = microParts
        .map(p => {
          const trimmed = p.trim();
          if (/^trichomonas:/i.test(trimmed)) {
            const val = trimmed.replace(/^trichomonas:\s*/i, '').trim();
            if (val && !['nil', 'none', 'not seen', '-', 'not detected'].includes(val.toLowerCase())) {
              return `Other: Trichomonas: ${val}`;
            }
            return '';
          }
          return trimmed;
        })
        .filter(p => {
          if (!p) return false;
          const up = p.toUpperCase().trim();
          if ((up === 'CRYSTALS: NIL' || up === 'CRYSTALS: NONE' || up === 'CRYSTALS: NOT SEEN' || up === 'CRYSTALS:') && !priorGueHasPositive('crystals')) return false;
          if ((up === 'CASTS: NIL' || up === 'CASTS: NONE' || up === 'CASTS: NOT SEEN' || up === 'CASTS:') && !priorGueHasPositive('casts')) return false;
          if ((up === 'YEAST: NIL' || up === 'YEAST: NONE' || up === 'YEAST: NOT SEEN' || up === 'YEAST:') && !priorGueHasPositive('yeast')) return false;
          if ((up === 'OTHER: NIL' || up === 'OTHER: NONE' || up === 'OTHER: NOT SEEN' || up === 'OTHER:') && !priorGueHasPositive('microscopicOther')) return false;
          if (up.startsWith('TRICHOMONAS:')) return false;
          return true;
        });

      const hasGueAmendedBanner = Number(patientBoxParams?.reportVersion || (sample as any)?.reportVersion || 1) > 1;
      const totalGueRows = printablePhysical.length + chemicalParts.length + printableMicro.length;
      const isTightGue = !isA5 && (hasGueAmendedBanner || totalGueRows >= 18 || Boolean(noteText));
      const gueRowPadV = isA5 ? 2.5 : isTightGue ? 3 : 4.5;
      const gueRowPadH = hasPriorGue ? (isA5 ? 5 : 8) : (isA5 ? 8 : 10);
      const gueRowPad = `${scaleSpecialPx(gueRowPadV)} ${gueRowPadH}px`;
      // Item 6: Respect user's specialFormFontSize directly without silently capping or shrinking
      const gueFontSize = specialFormFontSize;
      const gueHeadPad = `${scaleSpecialPx(isA5 ? 4 : isTightGue ? 4.5 : 6)} ${gueRowPadH}px`;
      const gueSecPad = `${scaleSpecialPx(isA5 ? 3.5 : isTightGue ? 3.5 : 5)} ${gueRowPadH}px`;
      const accentColor = isBwArrowsMode ? '#000000' : (primaryCol || '#0284c7');

      // Calibrated column widths (table-layout: fixed) for 3-col (no prior) vs 4-col (with LR : YYYY-MM-DD)
      const gueColWidths = hasPriorGue
        ? (isA5 ? ['29%', '27%', '21%', '23%'] : ['28%', '28%', '21%', '23%'])
        : ['38%', '34%', '28%'];
      const gueThFontSize = hasPriorGue && isA5
        ? Math.min(11, Math.max(8.5, gueFontSize - 1.5))
        : Math.max(9, gueFontSize - 1);
      const gueTableInnerWidthPx = (isA5 ? 500 : 710) - gueRowPadH * 2 * gueColSpan;
      const gueParamColPx = (gueTableInnerWidthPx * parseFloat(gueColWidths[0])) / 100;
      const gueResColPx = (gueTableInnerWidthPx * parseFloat(gueColWidths[1])) / 100;
      const gueRefColPx = (gueTableInnerWidthPx * parseFloat(gueColWidths[2])) / 100;
      const guePriorColPx = hasPriorGue ? (gueTableInnerWidthPx * parseFloat(gueColWidths[3])) / 100 : 9999;

      // Calibrated G.U.E pagination budget so large specialFormFontSize (up to 18px) and
      // specialFormLineSpacingPct (up to 150%) split cleanly onto multiple pages on A4/A5
      // with 1:1 parity between preview pageCount and real PDF pages (zero clipping/overflow).
      const gueTopMm = Number.isFinite(Number(settings?.topMarginMm)) ? Number(settings.topMarginMm) : 6;
      const gueBottomMm = Number.isFinite(Number(settings?.bottomMarginMm)) ? Number(settings.bottomMarginMm) : 5;
      const guePageTotalPx = isA5 ? 794 : 1123;
      const gueChromeOverheadPx = isA5 ? 300 : 345;
      const gueAvailableTablePx = Math.max(
        180,
        guePageTotalPx - (gueTopMm + gueBottomMm) * PRINT_MM_TO_PX - gueChromeOverheadPx
      );
      const gueSecPadV = (isA5 ? 3.5 : isTightGue ? 3.5 : 5) * specialFormLineScale;
      const gueScaledRowPadV = gueRowPadV * specialFormLineScale;
      const gueLinePx = gueFontSize * specialFormLineHeight;
      const gueEstRowPx = gueScaledRowPadV * 2 + gueLinePx + 2;
      const gueEstSecPx = gueSecPadV * 2 + gueLinePx + 3;
      const gueEstNotePx = noteText ? (isA5 ? 44 : 54) + gueLinePx * estimateWrappedLineCount(noteText, isA5 ? 470 : 680, gueFontSize) : 0;

      const estimateGueEntryRowHeightPx = (entry: string, secType: GueSection): number => {
        const colonIdx = entry.indexOf(':');
        const rawKey = colonIdx > 0 ? entry.substring(0, colonIdx).trim() : entry.trim();
        const rawV = colonIdx > 0 ? entry.substring(colonIdx + 1).trim() : '-';
        const meta = parseGueDisplayMeta(rawKey, secType, gueCustomRanges);
        const priorV = hasPriorGue && priorGueValues ? ((priorGueValues as Map<string, string>).get(canonicalizeGueFlagKey(rawKey)) || '-') : '';
        const lines = Math.max(
          estimateWrappedLineCount(meta.label, gueParamColPx, gueFontSize),
          estimateWrappedLineCount(`${rawV} ↑`, gueResColPx, gueFontSize),
          estimateWrappedLineCount(meta.normalRange, gueRefColPx, gueFontSize),
          hasPriorGue ? estimateWrappedLineCount(priorV, guePriorColPx, gueFontSize) : 1
        );
        return gueScaledRowPadV * 2 + lines * gueLinePx + 2;
      };

      interface GueRenderUnit {
        type: 'sec' | 'row';
        heightPx: number;
        html: string;
      }
      const gueUnits: GueRenderUnit[] = [];
      const pushGueSection = (title: string, entries: string[], secType: GueSection) => {
        gueUnits.push({
          type: 'sec',
          heightPx: gueEstSecPx,
          html: `
            <tr>
              <td colspan="${gueColSpan}" style="background: #f1f5f9; color: #0f172a; font-weight: 800; padding: ${gueSecPad}; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; font-size: ${gueFontSize}px; text-align: left;">
                ${title}
              </td>
            </tr>
          `,
        });
        if (entries.length === 0) {
          gueUnits.push({
            type: 'row',
            heightPx: gueEstRowPx,
            html: renderGueTableRows([], secType, gueRowPad, gueFontSize, gueFlagOverrides, priorGueValues),
          });
        } else {
          entries.forEach((entry, idx) => {
            gueUnits.push({
              type: 'row',
              heightPx: estimateGueEntryRowHeightPx(entry, secType),
              html: renderGueSingleRowHtml(entry, idx, secType, gueRowPad, gueFontSize, gueFlagOverrides, priorGueValues),
            });
          });
        }
      };

      pushGueSection('1. PHYSICAL EXAMINATION', printablePhysical, 'physical');
      pushGueSection('2. CHEMICAL EXAMINATION', chemicalParts, 'chemical');
      pushGueSection('3. MICROSCOPIC EXAMINATION', printableMicro, 'microscopic');

      const totalGueUnitsHeightPx = gueUnits.reduce((sum, u) => sum + u.heightPx, 0) + gueEstNotePx;
      const guePageChunks: string[][] = [];
      if (
        totalGueUnitsHeightPx <= gueAvailableTablePx ||
        (gueFontSize <= 14 && specialFormLineSpacingPct <= 105 && !isA5 && totalGueUnitsHeightPx <= gueAvailableTablePx + 45)
      ) {
        guePageChunks.push(gueUnits.map((u) => u.html));
      } else {
        let curChunk: string[] = [];
        let curH = 0;
        let hasRowInChunk = false;
        for (let i = 0; i < gueUnits.length; i++) {
          const u = gueUnits[i];
          const lookahead = u.type === 'sec' && i + 1 < gueUnits.length ? gueUnits[i + 1].heightPx : 0;
          if (hasRowInChunk && curH + u.heightPx + lookahead > gueAvailableTablePx) {
            guePageChunks.push(curChunk);
            curChunk = [];
            curH = 0;
            hasRowInChunk = false;
          }
          curChunk.push(u.html);
          curH += u.heightPx;
          if (u.type === 'row') hasRowInChunk = true;
        }
        if (curChunk.length > 0) {
          guePageChunks.push(curChunk);
        }
      }

      guePageChunks.forEach((chunkRows, chunkIdx) => {
        const isLastGuePage = chunkIdx === guePageChunks.length - 1;
        renderedPages.push(`
          <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div style="background: ${accentColor}; color: #ffffff; padding: ${isA5 ? '6px 12px' : '8px 14px'}; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: ${isA5 ? '7px' : '11px'}; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
                <span>GENERAL URINE EXAMINATION (G.U.E)</span>
                <span style="font-size: ${Math.max(9, specialFormFontSize - 2)}px; font-weight: 600; letter-spacing: 0.5px; opacity: 0.92;">${guePageChunks.length > 1 ? `PAGE ${chunkIdx + 1} OF ${guePageChunks.length}` : 'COMPLETE URINALYSIS REPORT'}</span>
              </div>

              <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: ${isA5 ? '7px' : '10px'};" dir="ltr">
                <table data-gue-table="true"${hasPriorGue ? ' data-gue-prior-col="true"' : ''} style="width: 100%; border-collapse: collapse; table-layout: fixed; font-size: ${gueFontSize}px; line-height: ${specialFormLineHeight};" dir="ltr">
                  <thead>
                    <tr style="background: #f8fafc; color: #0f172a; border-bottom: 1.5px solid #94a3b8;">
                      <th style="padding: ${gueHeadPad}; text-align: left; width: ${gueColWidths[0]}; font-weight: 800; font-size: ${gueThFontSize}px; letter-spacing: 0.3px;">PARAMETER</th>
                      <th style="padding: ${gueHeadPad}; text-align: center; width: ${gueColWidths[1]}; font-weight: 800; font-size: ${gueThFontSize}px; letter-spacing: 0.3px;">RESULT</th>
                      <th style="padding: ${gueHeadPad}; text-align: center; width: ${gueColWidths[2]}; font-weight: 800; font-size: ${gueThFontSize}px; letter-spacing: 0.3px;">NORMAL RANGE</th>
                      ${hasPriorGue ? `<th data-gue-prior-header="true" style="padding: ${gueHeadPad}; text-align: center; width: ${gueColWidths[3]}; font-weight: 800; font-size: ${gueThFontSize}px; letter-spacing: 0.2px; white-space: nowrap; border-left: 1px solid #cbd5e1; color: #0f172a;">LR : ${escapeHtml(priorGueDate)}</th>` : ''}
                    </tr>
                  </thead>
                  <tbody>
                    ${chunkRows.join('')}
                  </tbody>
                </table>
              </div>

              ${isLastGuePage && noteText ? `
                <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3px solid #475569; border-radius: 6px; padding: ${isA5 ? '5px 10px' : '7px 12px'}; margin-bottom: ${isA5 ? '6px' : '10px'}; font-size: ${Math.max(9.5, gueFontSize - 0.5)}px; color: #1e293b; text-align: left; direction: ltr;" dir="ltr">
                  <strong style="color: #0f172a; display: block; margin-bottom: 2px;">Laboratory Notes &amp; Remarks:</strong>
                  <span style="unicode-bidi: isolate;">${escapeHtml(toEnglishDigits(noteText))}</span>
                </div>
              ` : ''}
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
      });
    }
  }

  // 4. Dedicated General Stool Examination (G.S.E) Page — Unified Structured Table matching G.U.E (+ optional LR prior column)
  if (shouldRenderGse) {
    const orderedPriorSamplesForGse = [...priorSamples].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    const extractGseRawSections = (rawVal: string) => {
      const clean = rawVal.replace(/\[.*?G\.?S\.?E.*?\]/gi, '').trim();
      const lines = clean.split('\n').filter(Boolean);
      let physicalParts: string[] = [];
      let fobtVal = '';
      let phVal = '';
      let reducingVal = '';
      let phReducingParts: string[] = [];
      let microParts: string[] = [];
      let paraParts: string[] = [];
      let sensitivityParts: string[] = [];
      let noteText = '';

      lines.forEach((line) => {
        const cleanLine = line.trim();
        if (cleanLine.startsWith('PHYSICAL:')) {
          physicalParts = cleanLine.replace('PHYSICAL:', '').split('|').map(p => p.trim()).filter(Boolean);
        } else if (cleanLine.startsWith('FOBT:')) {
          fobtVal = cleanLine.replace('FOBT:', '').trim();
        } else if (cleanLine.startsWith('PH:')) {
          phVal = cleanLine.replace('PH:', '').trim();
        } else if (cleanLine.startsWith('REDUCING:')) {
          reducingVal = cleanLine.replace('REDUCING:', '').trim();
        } else if (cleanLine.startsWith('PH_REDUCING:')) {
          const matchPh = cleanLine.match(/pH:\s*([^|]+)/i);
          if (matchPh) phVal = matchPh[1].trim();
          const matchRed = cleanLine.match(/Reducing Substances:\s*([^|\n]+)/i);
          if (matchRed) reducingVal = matchRed[1].trim();
          phReducingParts = cleanLine.replace('PH_REDUCING:', '').split('|').map(p => p.trim()).filter(Boolean);
        } else if (cleanLine.startsWith('MICROSCOPIC:')) {
          microParts = cleanLine.replace('MICROSCOPIC:', '').split('|').map(p => p.trim()).filter(Boolean);
        } else if (cleanLine.startsWith('PARASITOLOGY:')) {
          const val = cleanLine.replace('PARASITOLOGY:', '').trim();
          if (val) {
            const items = val.split('|').map(p => p.trim()).filter(Boolean);
            items.forEach(item => {
              let cleaned = item
                .replace(/\s*\(\s*\+{1,4}\s*\)/g, '')
                .replace(/\s*:\s*\+{1,4}(?=\s|$)/g, '')
                .replace(/\s+\+{1,4}(?=\s|$)/g, '')
                .replace(/\s+/g, ' ')
                .trim();
              if (cleaned && !cleaned.toLowerCase().startsWith('nil') && !cleaned.includes('–') && !cleaned.includes(' - ')) {
                cleaned = cleaned
                  .replace(/\s*\[([^\]]+)\]/g, ' – $1')
                  .replace(/\s*\(([^)]+)\)/g, ' – $1');
              }
              if (cleaned) paraParts.push(cleaned);
            });
          }
        } else if (cleanLine.startsWith('SENSITIVITY:')) {
          sensitivityParts = cleanLine.replace('SENSITIVITY:', '').split('|').map(p => p.trim()).filter(Boolean);
        } else if (cleanLine.startsWith('NOTES:')) {
          noteText = cleanLine.replace('NOTES:', '').trim();
        }
      });

      const chemicalEntries: Array<{ rawKey: string; value: string }> = [];
      if (phVal) chemicalEntries.push({ rawKey: 'ph', value: phVal });
      if (fobtVal) chemicalEntries.push({ rawKey: 'fobt', value: fobtVal });
      if (reducingVal) chemicalEntries.push({ rawKey: 'reducingSubstances', value: reducingVal });
      if (chemicalEntries.length === 0 && phReducingParts.length > 0) {
        for (const p of phReducingParts) {
          const idx = p.indexOf(':');
          if (idx > 0) {
            chemicalEntries.push({
              rawKey: p.substring(0, idx).trim(),
              value: p.substring(idx + 1).trim(),
            });
          }
        }
      }

      return {
        physicalParts,
        chemicalEntries,
        microParts,
        paraParts,
        sensitivityParts,
        noteText,
      };
    };

    const formatGseValueForDisplay = (rawKey: string, rawVal: string): string => {
      const displayV = toEnglishDigits(translateQualitativeResult(String(rawVal || '').trim() || '-'));
      const canon = canonicalizeGseFlagKey(rawKey);
      if (canon === 'pusCells' || canon === 'rbcs') {
        return formatGseMicroscopicHpf(displayV);
      }
      return displayV;
    };

    const buildGsePriorValueMap = (rawVal: string): Map<string, string> => {
      const map = new Map<string, string>();
      const parsed = extractGseRawSections(rawVal);
      for (const entry of parsed.physicalParts) {
        const idx = entry.indexOf(':');
        if (idx <= 0) continue;
        const rk = entry.substring(0, idx).trim();
        const rv = entry.substring(idx + 1).trim();
        if (rv) map.set(canonicalizeGseFlagKey(rk), formatGseValueForDisplay(rk, rv));
      }
      for (const chem of parsed.chemicalEntries) {
        if (chem.value) map.set(canonicalizeGseFlagKey(chem.rawKey), formatGseValueForDisplay(chem.rawKey, chem.value));
      }
      for (const entry of parsed.microParts) {
        const idx = entry.indexOf(':');
        if (idx <= 0) continue;
        const rk = entry.substring(0, idx).trim();
        const rv = entry.substring(idx + 1).trim();
        if (rv) map.set(canonicalizeGseFlagKey(rk), formatGseValueForDisplay(rk, rv));
      }
      if (parsed.paraParts.length > 0) {
        map.set(
          'parasites',
          parsed.paraParts.map((p) => toEnglishDigits(translateQualitativeResult(p))).join('\n')
        );
      }
      if (parsed.sensitivityParts.length > 0) {
        map.set(
          'sensitivity',
          parsed.sensitivityParts.map((p) => toEnglishDigits(translateQualitativeResult(p))).join('\n')
        );
      }
      return map;
    };

    interface GseTableRowSpec {
      rawKey: string;
      lines: string[];
      evalValue: string;
      isMultiLine?: boolean;
    }

    for (const gse of gseTests) {
      const rawVal = gse.resultValue ? String(gse.resultValue) : '';
      const gseFlagOverrides: GseFieldFlagMap = parseGseFlagOverrides(rawVal);
      const parsedGse = extractGseRawSections(rawVal);

      // Resolve most recent prior G.S.E visit (honoring showPreviousResults & per-test includePrevious)
      let priorGseDate = '';
      let priorGseValues: Map<string, string> | null = null;
      const gseExplicitlyDisabled =
        (settings as any)?.showPreviousResults === false ||
        (gse as any).includePrevious === false;

      if (!gseExplicitlyDisabled) {
        const tryUsePriorGse = (candidateVal: string, candidateDate: any): boolean => {
          const trimmed = String(candidateVal || '').trim();
          if (!trimmed) return false;
          const vMap = buildGsePriorValueMap(trimmed);
          if (vMap.size === 0) return false;
          priorGseValues = vMap;
          priorGseDate = formatPriorCbcIsoDate(candidateDate) || 'Prev';
          return true;
        };

        let resolvedPriorGse = false;
        if ((gse as any).previousValue && String((gse as any).previousValue).trim() !== '') {
          resolvedPriorGse = tryUsePriorGse(String((gse as any).previousValue), (gse as any).previousDate);
        }

        const gseTid = (gse as any).testId || (gse as any).test?.id;
        const preferredSampleId = (gse as any).previousSampleId;
        if (!resolvedPriorGse && preferredSampleId) {
          const picked = orderedPriorSamplesForGse.find((s) => s.id === preferredSampleId);
          if (picked) {
            const pGse =
              (picked.tests || []).find((x: any) => gseTid && (x.testId === gseTid || x.test?.id === gseTid)) ||
              (picked.tests || []).find((x: any) => isGseTest(x.test || x));
            if (pGse && pGse.resultValue) {
              resolvedPriorGse = tryUsePriorGse(String(pGse.resultValue), picked.createdAt);
            }
          }
        }
        if (!resolvedPriorGse) {
          for (const ps of orderedPriorSamplesForGse) {
            const pGse =
              (ps.tests || []).find((x: any) => gseTid && (x.testId === gseTid || x.test?.id === gseTid)) ||
              (ps.tests || []).find((x: any) => isGseTest(x.test || x));
            if (pGse && pGse.resultValue && tryUsePriorGse(String(pGse.resultValue), ps.createdAt)) {
              break;
            }
          }
        }
      }

      const hasPriorGse = Boolean(priorGseValues && (priorGseValues as Map<string, string>).size > 0);
      const gseColSpan = hasPriorGse ? 4 : 3;
      const priorGseHasPositive = (canonKey: string): boolean => {
        if (!priorGseValues) return false;
        const pv = (priorGseValues as Map<string, string>).get(canonKey);
        return Boolean(pv && !isNilOrAbsentClinicalValue(pv));
      };

      const physicalRows: GseTableRowSpec[] = parsedGse.physicalParts
        .map((entry) => {
          const idx = entry.indexOf(':');
          const rk = idx > 0 ? entry.substring(0, idx).trim() : entry.trim();
          const rv = idx > 0 ? entry.substring(idx + 1).trim() : '';
          if (!rv) return null;
          const cleanV = formatGseValueForDisplay(rk, rv);
          return { rawKey: rk, lines: [cleanV], evalValue: cleanV };
        })
        .filter((x): x is GseTableRowSpec => Boolean(x));

      const chemicalRows: GseTableRowSpec[] = [];
      const seenChemKeys = new Set<string>();
      for (const chem of parsedGse.chemicalEntries) {
        const canon = canonicalizeGseFlagKey(chem.rawKey);
        seenChemKeys.add(canon);
        const cleanV = formatGseValueForDisplay(chem.rawKey, chem.value);
        chemicalRows.push({ rawKey: chem.rawKey, lines: [cleanV], evalValue: cleanV });
      }
      // If prior visit had FOBT or Reducing Substances positive, keep row visible for longitudinal comparison
      if (!seenChemKeys.has('fobt') && priorGseHasPositive('fobt')) {
        chemicalRows.push({ rawKey: 'fobt', lines: ['Not Requested'], evalValue: 'Not Requested' });
      }
      if (!seenChemKeys.has('reducingSubstances') && priorGseHasPositive('reducingSubstances')) {
        chemicalRows.push({ rawKey: 'reducingSubstances', lines: ['Not Requested'], evalValue: 'Not Requested' });
      }

      const microRows: GseTableRowSpec[] = [];
      for (const entry of parsedGse.microParts) {
        const idx = entry.indexOf(':');
        const rk = idx > 0 ? entry.substring(0, idx).trim() : entry.trim();
        const rv = idx > 0 ? entry.substring(idx + 1).trim() : '';
        const canon = canonicalizeGseFlagKey(rk);
        if (canon === 'yeastMonilia' && isNilOrAbsentClinicalValue(rv) && !priorGseHasPositive('yeastMonilia')) {
          continue;
        }
        const cleanV = formatGseValueForDisplay(rk, rv || '-');
        microRows.push({ rawKey: rk, lines: [cleanV], evalValue: cleanV });
      }
      if (parsedGse.paraParts.length > 0) {
        const cleanParaLines = parsedGse.paraParts.map((p) => toEnglishDigits(translateQualitativeResult(p)));
        microRows.push({
          rawKey: 'parasites',
          lines: cleanParaLines,
          evalValue: cleanParaLines.join(' | '),
          isMultiLine: cleanParaLines.length > 1,
        });
      } else if (priorGseHasPositive('parasites')) {
        microRows.push({
          rawKey: 'parasites',
          lines: ['Nil'],
          evalValue: 'Nil',
        });
      }
      if (parsedGse.sensitivityParts.length > 0) {
        const cleanSensLines = parsedGse.sensitivityParts.map((p) => toEnglishDigits(translateQualitativeResult(p)));
        microRows.push({
          rawKey: 'sensitivity',
          lines: cleanSensLines,
          evalValue: cleanSensLines.join(' | '),
          isMultiLine: cleanSensLines.length > 1,
        });
      } else if (priorGseHasPositive('sensitivity')) {
        microRows.push({
          rawKey: 'sensitivity',
          lines: ['Not Requested'],
          evalValue: 'Not Requested',
        });
      }

      const hasGseAmendedBanner = Number(patientBoxParams?.reportVersion || (sample as any)?.reportVersion || 1) > 1;
      const totalGseRows = physicalRows.length + chemicalRows.length + microRows.length;
      const isTightGse = !isA5 && (hasGseAmendedBanner || totalGseRows >= 16 || Boolean(parsedGse.noteText));
      const gseRowPadV = isA5 ? 2.5 : isTightGse ? 3.5 : 4.5;
      const gseRowPadH = hasPriorGse ? (isA5 ? 5 : 8) : (isA5 ? 8 : 10);
      const gseRowPad = `${scaleSpecialPx(gseRowPadV)} ${gseRowPadH}px`;
      const gseFontSize = specialFormFontSize;
      const gseHeadPad = `${scaleSpecialPx(isA5 ? 4 : isTightGse ? 4.5 : 6)} ${gseRowPadH}px`;
      const gseSecPad = `${scaleSpecialPx(isA5 ? 3.5 : isTightGse ? 3.5 : 5)} ${gseRowPadH}px`;
      const gseAccentColor = isBwArrowsMode ? '#000000' : (primaryCol || '#0284c7');

      const gseColWidths = hasPriorGse
        ? (isA5 ? ['29%', '27%', '21%', '23%'] : ['28%', '28%', '21%', '23%'])
        : ['38%', '34%', '28%'];
      const gseThFontSize = hasPriorGse && isA5
        ? Math.min(11, Math.max(8.5, gseFontSize - 1.5))
        : Math.max(9, gseFontSize - 1);
      const gseTableInnerWidthPx = (isA5 ? 500 : 710) - gseRowPadH * 2 * gseColSpan;
      const gseParamColPx = (gseTableInnerWidthPx * parseFloat(gseColWidths[0])) / 100;
      const gseResColPx = (gseTableInnerWidthPx * parseFloat(gseColWidths[1])) / 100;
      const gseRefColPx = (gseTableInnerWidthPx * parseFloat(gseColWidths[2])) / 100;
      const gsePriorColPx = hasPriorGse ? (gseTableInnerWidthPx * parseFloat(gseColWidths[3])) / 100 : 9999;

      const renderGseSingleRowHtml = (row: GseTableRowSpec, idx: number): string => {
        const meta = parseGseDisplayMeta(row.rawKey);
        const evalRes = evaluateGseParameter(row.rawKey, row.evalValue, gseFlagOverrides);
        const rowBg = idx % 2 === 1 ? '#f8fafc' : '#ffffff';

        const allowArrow =
          evalRes.isAbnormal &&
          Boolean(evalRes.arrow) &&
          !row.isMultiLine &&
          (!isBwArrowsMode || isDirectionalGseNumericEntry(row.rawKey, row.evalValue));
        const isBwNonDirectional = isBwArrowsMode && evalRes.isAbnormal && !allowArrow;
        const resColor = isBwArrowsMode ? '#000000' : (evalRes.isAbnormal ? evalRes.color : textColor);
        const arrowHtml = allowArrow
          ? ` <strong style="color: ${isBwArrowsMode ? '#000000' : evalRes.color}; font-weight: 900; margin-left: 4px; font-family: Arial, sans-serif;">${evalRes.arrow}</strong>`
          : '';
        const formattedLinesHtml = row.lines.map((ln) => escapeHtml(ln)).join('<br/>');
        const valueHtml = `<span${isBwNonDirectional ? ' class="bw-abnormal-emphasis"' : ''} style="font-weight: ${evalRes.isAbnormal ? 900 : 700}; color: ${resColor};${isBwNonDirectional ? ' text-decoration: underline; text-underline-offset: 2px;' : ''} unicode-bidi: isolate;">${formattedLinesHtml}${arrowHtml}</span>`;

        let priorCellHtml = '';
        if (hasPriorGse) {
          const canonKey = canonicalizeGseFlagKey(row.rawKey);
          const priorVal = priorGseValues ? (priorGseValues as Map<string, string>).get(canonKey) : undefined;
          const priorLines = priorVal && priorVal.trim() !== '' ? priorVal.split('\n').filter(Boolean) : ['-'];
          const isDash = priorLines.length === 1 && priorLines[0] === '-';
          const priorColor = isDash ? '#475569' : (isBwArrowsMode ? '#000000' : '#0f172a');
          const priorInnerHtml = priorLines.map((ln) => escapeHtml(ln)).join('<br/>');
          priorCellHtml = `<td data-gse-prior-cell="true" style="padding: ${gseRowPad}; text-align: center; color: ${priorColor}; font-weight: ${isDash ? 600 : 700}; font-size: ${Math.max(9, gseFontSize - (isA5 ? 0.5 : 0))}px; overflow-wrap: break-word; word-break: normal; border-left: 1px solid #e2e8f0;"><span style="unicode-bidi: isolate;">${priorInnerHtml}</span></td>`;
        }

        return `
          <tr style="background: ${rowBg}; border-bottom: 1px solid #e2e8f0; page-break-inside: avoid; break-inside: avoid;">
            <td style="padding: ${gseRowPad}; font-weight: 600; color: #0f172a; text-align: left; font-size: ${gseFontSize}px; overflow-wrap: break-word; word-break: normal;">${escapeHtml(meta.label)}</td>
            <td style="padding: ${gseRowPad}; text-align: center; font-size: ${gseFontSize}px; overflow-wrap: break-word; word-break: normal;">${valueHtml}</td>
            <td style="padding: ${gseRowPad}; text-align: center; color: ${isBwArrowsMode ? '#000000' : '#0f172a'}; font-weight: ${refRangeFontWeight === 'bold' ? 800 : 700}; font-size: ${gseFontSize}px; overflow-wrap: break-word; word-break: normal;">${escapeHtml(meta.normalRange)}</td>
            ${priorCellHtml}
          </tr>
        `;
      };

      const gseTopMm = Number.isFinite(Number(settings?.topMarginMm)) ? Number(settings.topMarginMm) : 6;
      const gseBottomMm = Number.isFinite(Number(settings?.bottomMarginMm)) ? Number(settings.bottomMarginMm) : 5;
      const gsePageTotalPx = isA5 ? 794 : 1123;
      const gseChromeOverheadPx = isA5 ? 300 : 345;
      const gseAvailableTablePx = Math.max(
        180,
        gsePageTotalPx - (gseTopMm + gseBottomMm) * PRINT_MM_TO_PX - gseChromeOverheadPx
      );
      const gseSecPadV = (isA5 ? 3.5 : isTightGse ? 3.5 : 5) * specialFormLineScale;
      const gseScaledRowPadV = gseRowPadV * specialFormLineScale;
      const gseLinePx = gseFontSize * specialFormLineHeight;
      const gseEstRowPx = gseScaledRowPadV * 2 + gseLinePx + 2;
      const gseEstSecPx = gseSecPadV * 2 + gseLinePx + 3;
      const gseEstNotePx = parsedGse.noteText
        ? (isA5 ? 44 : 54) + gseLinePx * estimateWrappedLineCount(parsedGse.noteText, isA5 ? 470 : 680, gseFontSize)
        : 0;

      const estimateGseRowHeightPx = (row: GseTableRowSpec): number => {
        const meta = parseGseDisplayMeta(row.rawKey);
        const priorV = hasPriorGse && priorGseValues ? ((priorGseValues as Map<string, string>).get(canonicalizeGseFlagKey(row.rawKey)) || '-') : '';
        const lines = Math.max(
          estimateWrappedLineCount(meta.label, gseParamColPx, gseFontSize),
          estimateWrappedLineCount(row.lines.join('\n'), gseResColPx, gseFontSize),
          estimateWrappedLineCount(meta.normalRange, gseRefColPx, gseFontSize),
          hasPriorGse ? estimateWrappedLineCount(priorV, gsePriorColPx, gseFontSize) : 1
        );
        return gseScaledRowPadV * 2 + lines * gseLinePx + 2;
      };

      interface GseRenderUnit {
        type: 'sec' | 'row';
        heightPx: number;
        html: string;
      }
      const gseUnits: GseRenderUnit[] = [];
      let gseSecNum = 1;
      const pushGseSection = (title: string, rows: GseTableRowSpec[], allowEmptyPending = false) => {
        if (rows.length === 0 && !allowEmptyPending) return;
        const numberedTitle = `${gseSecNum++}. ${title}`;
        gseUnits.push({
          type: 'sec',
          heightPx: gseEstSecPx,
          html: `
            <tr>
              <td colspan="${gseColSpan}" style="background: #f1f5f9; color: #0f172a; font-weight: 800; padding: ${gseSecPad}; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; font-size: ${gseFontSize}px; text-align: left;">
                ${numberedTitle}
              </td>
            </tr>
          `,
        });
        if (rows.length === 0) {
          gseUnits.push({
            type: 'row',
            heightPx: gseEstRowPx,
            html: `<tr><td colspan="${gseColSpan}" style="padding: ${gseRowPad}; color: #94a3b8; font-size: ${gseFontSize}px; text-align: left;">Pending</td></tr>`,
          });
        } else {
          rows.forEach((row, idx) => {
            gseUnits.push({
              type: 'row',
              heightPx: estimateGseRowHeightPx(row),
              html: renderGseSingleRowHtml(row, idx),
            });
          });
        }
      };

      pushGseSection('PHYSICAL EXAMINATION', physicalRows, true);
      pushGseSection('CHEMICAL EXAMINATION', chemicalRows, false);
      pushGseSection('MICROSCOPIC &amp; PARASITOLOGY EXAMINATION', microRows, true);

      const totalGseUnitsHeightPx = gseUnits.reduce((sum, u) => sum + u.heightPx, 0) + gseEstNotePx;
      const gsePageChunks: string[][] = [];
      if (
        totalGseUnitsHeightPx <= gseAvailableTablePx ||
        (gseFontSize <= 14 && specialFormLineSpacingPct <= 105 && !isA5 && totalGseUnitsHeightPx <= gseAvailableTablePx + 45)
      ) {
        gsePageChunks.push(gseUnits.map((u) => u.html));
      } else {
        let curChunk: string[] = [];
        let curH = 0;
        let hasRowInChunk = false;
        for (let i = 0; i < gseUnits.length; i++) {
          const u = gseUnits[i];
          const lookahead = u.type === 'sec' && i + 1 < gseUnits.length ? gseUnits[i + 1].heightPx : 0;
          if (hasRowInChunk && curH + u.heightPx + lookahead > gseAvailableTablePx) {
            gsePageChunks.push(curChunk);
            curChunk = [];
            curH = 0;
            hasRowInChunk = false;
          }
          curChunk.push(u.html);
          curH += u.heightPx;
          if (u.type === 'row') hasRowInChunk = true;
        }
        if (curChunk.length > 0) gsePageChunks.push(curChunk);
      }

      gsePageChunks.forEach((chunkRows, chunkIdx) => {
        const isLastGsePage = chunkIdx === gsePageChunks.length - 1;
        renderedPages.push(`
          <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div style="background: ${gseAccentColor}; color: #ffffff; padding: ${isA5 ? '6px 12px' : '8px 14px'}; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: ${isA5 ? '7px' : '11px'}; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
                <span>GENERAL STOOL EXAMINATION (G.S.E)</span>
                <span style="font-size: ${Math.max(9, specialFormFontSize - 2)}px; font-weight: 600; letter-spacing: 0.5px; opacity: 0.92;">${gsePageChunks.length > 1 ? `PAGE ${chunkIdx + 1} OF ${gsePageChunks.length}` : 'COMPLETE STOOL ANALYSIS REPORT'}</span>
              </div>

              <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: ${isA5 ? '7px' : '10px'};" dir="ltr">
                <table data-gse-table="true"${hasPriorGse ? ' data-gse-prior-col="true"' : ''} style="width: 100%; border-collapse: collapse; table-layout: fixed; font-size: ${gseFontSize}px; line-height: ${specialFormLineHeight};" dir="ltr">
                  <thead>
                    <tr style="background: #f8fafc; color: #0f172a; border-bottom: 1.5px solid #94a3b8;">
                      <th style="padding: ${gseHeadPad}; text-align: left; width: ${gseColWidths[0]}; font-weight: 800; font-size: ${gseThFontSize}px; letter-spacing: 0.3px;">PARAMETER</th>
                      <th style="padding: ${gseHeadPad}; text-align: center; width: ${gseColWidths[1]}; font-weight: 800; font-size: ${gseThFontSize}px; letter-spacing: 0.3px;">RESULT</th>
                      <th style="padding: ${gseHeadPad}; text-align: center; width: ${gseColWidths[2]}; font-weight: 800; font-size: ${gseThFontSize}px; letter-spacing: 0.3px;">NORMAL RANGE</th>
                      ${hasPriorGse ? `<th data-gse-prior-header="true" style="padding: ${gseHeadPad}; text-align: center; width: ${gseColWidths[3]}; font-weight: 800; font-size: ${gseThFontSize}px; letter-spacing: 0.2px; white-space: nowrap; border-left: 1px solid #cbd5e1; color: #0f172a;">LR : ${escapeHtml(priorGseDate)}</th>` : ''}
                    </tr>
                  </thead>
                  <tbody>
                    ${chunkRows.join('')}
                  </tbody>
                </table>
              </div>

              ${isLastGsePage && parsedGse.noteText ? `
                <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3px solid #475569; border-radius: 6px; padding: ${isA5 ? '5px 10px' : '7px 12px'}; margin-bottom: ${isA5 ? '6px' : '10px'}; font-size: ${Math.max(9.5, gseFontSize - 0.5)}px; color: #1e293b; text-align: left; direction: ltr;" dir="ltr">
                  <strong style="color: #0f172a; display: block; margin-bottom: 2px;">Laboratory Notes &amp; Remarks:</strong>
                  <span style="unicode-bidi: isolate;">${escapeHtml(toEnglishDigits(parsedGse.noteText))}</span>
                </div>
              ` : ''}
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
      });
    }
  }

  // 5. Dedicated Seminal Fluid Analysis (S.F.A) 2-Page Report (with Reactive Curves & Patient History Strip)
  if (shouldRenderSfa) {
    const orderedPriorSamplesForSfa = [...priorSamples].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    for (const sfa of sfaTests) {
      const rawVal = sfa.resultValue ? String(sfa.resultValue) : '';
      const priorSfaHistory: PriorSfaVisit[] = [];
      const sfaExplicitlyDisabled =
        (settings as any)?.showPreviousResults === false ||
        (sfa as any).includePrevious === false;

      if (!sfaExplicitlyDisabled) {
        const pushPriorSfaVisit = (candidateVal: string, candidateDate: any, sampleId?: string) => {
          const trimmed = String(candidateVal || '').trim();
          if (!trimmed || priorSfaHistory.length >= 2) return;
          if (sampleId && priorSfaHistory.some((h) => h.sampleId && h.sampleId === sampleId)) return;
          const dateStr = formatPriorCbcIsoDate(candidateDate) || 'Prev';
          if (priorSfaHistory.some((h) => h.date === dateStr && h.rawResultValue === trimmed)) return;
          priorSfaHistory.push({ rawResultValue: trimmed, date: dateStr, sampleId });
        };

        if ((sfa as any).previousValue && String((sfa as any).previousValue).trim() !== '') {
          pushPriorSfaVisit(
            String((sfa as any).previousValue),
            (sfa as any).previousDate,
            (sfa as any).previousSampleId ? String((sfa as any).previousSampleId) : undefined
          );
        }

        const sfaTid = (sfa as any).testId || (sfa as any).test?.id;
        const preferredSampleId = (sfa as any).previousSampleId;
        if (preferredSampleId) {
          const picked = orderedPriorSamplesForSfa.find((s) => s.id === preferredSampleId);
          if (picked) {
            const pSfa =
              (picked.tests || []).find((x: any) => sfaTid && (x.testId === sfaTid || x.test?.id === sfaTid)) ||
              (picked.tests || []).find((x: any) => isSfaTest(x.test || x));
            if (pSfa && pSfa.resultValue) {
              pushPriorSfaVisit(String(pSfa.resultValue), picked.createdAt, String(picked.id));
            }
          }
        }

        for (const ps of orderedPriorSamplesForSfa) {
          if (priorSfaHistory.length >= 2) break;
          const pSfa =
            (ps.tests || []).find((x: any) => sfaTid && (x.testId === sfaTid || x.test?.id === sfaTid)) ||
            (ps.tests || []).find((x: any) => isSfaTest(x.test || x));
          if (pSfa && pSfa.resultValue) {
            pushPriorSfaVisit(String(pSfa.resultValue), ps.createdAt, String(ps.id));
          }
        }
      }

      const sfaPages = renderSfaReportPages({
        rawResultValue: rawVal,
        priorSfaHistory,
        isA5,
        isFirstDocumentPage: renderedPages.length === 0,
        containerClass,
        template: params.template,
        primaryCol,
        textColor,
        borderColor,
        specialFormFontSize,
        safeFooter,
        safeLabName,
        settings,
        headerParams,
        patientBoxParams,
        renderWatermark,
        renderFooter,
      });
      renderedPages.push(...sfaPages);
    }
  }

  // 6. Dedicated Anti-Mullerian Hormone (AMH) Page / Section
  if (shouldRenderAmh) {
    for (const amh of amhTests) {
      const rawVal = amh.resultValue ? String(amh.resultValue) : '';
      let method = 'VIDAS Autoanalyzer';
      let hasExplicitMethodLine = false;
      let displayResult = '';
      let flag = '';
      let interpretationText = '';
      let notesText = '';

      if (rawVal.includes('[ANTI-MULLERIAN')) {
        const lines = rawVal.split('\n');
        lines.forEach((l) => {
          const tr = l.trim();
          if (tr.toUpperCase().startsWith('METHOD:')) {
            hasExplicitMethodLine = true;
            method = tr.replace(/^METHOD:/i, '').trim();
          } else if (tr.toUpperCase().startsWith('RESULT:')) {
            displayResult = tr.replace(/^RESULT:/i, '').trim();
          } else if (tr.toUpperCase().startsWith('INTERPRETATION:')) {
            interpretationText = tr.replace(/^INTERPRETATION:/i, '').trim();
          } else if (tr.toUpperCase().startsWith('NOTES:')) {
            notesText = tr.replace(/^NOTES?:/i, '').trim();
          }
        });
        if (!hasExplicitMethodLine) {
          method = '';
        }
      } else {
        displayResult = rawVal.replace(/\[.*?\]/g, '').trim();
      }

      const normalizedAmhMethod = method.trim().toUpperCase();
      const hideAmhMethod =
        normalizedAmhMethod === '' ||
        normalizedAmhMethod === 'MANUAL' ||
        normalizedAmhMethod === 'NONE' ||
        normalizedAmhMethod === 'NO DEVICE' ||
        normalizedAmhMethod === 'WITHOUT DEVICE' ||
        normalizedAmhMethod === 'MANUAL (NO DEVICE)';
      const amhHeadingText = hideAmhMethod
        ? 'Anti-Mullerian Hormone'
        : `Anti-Mullerian Hormone by ${escapeHtml(method)}`;

      if (!displayResult) displayResult = 'Pending';

      // Parse flag and unit (AUD-126: preserve pmol/L if present in result text or catalog unit)
      const detectedPmol = /pmol\/l/i.test(displayResult) || /pmol\/l/i.test(String(amh.test?.unit || ''));
      const unit = /pmol\/l/i.test(displayResult)
        ? 'pmol/L'
        : /ng\/ml/i.test(displayResult)
          ? 'ng/mL'
          : (amh.test?.unit || 'ng/mL');
      const isPmolUnit = /pmol\/l/i.test(unit) || detectedPmol;
      let cleanVal = displayResult;
      const flagMatch = displayResult.match(/^([LH])\s+(.+)$/i);
      if (flagMatch) {
        flag = flagMatch[1].toUpperCase();
        cleanVal = flagMatch[2];
      }
      cleanVal = toEnglishDigits(cleanVal.replace(/(ng\/mL|pmol\/L)/gi, '').trim());

      // Determine patient age matching
      const pAge = patient?.ageYears ?? patient?.age ?? sample.patient?.ageYears ?? sample.patient?.age;
      let numericAge: number | null = null;
      if (pAge !== undefined && pAge !== null && String(pAge).trim() !== '') {
        const m = String(pAge).match(/(\d+)/);
        if (m) numericAge = parseInt(m[1], 10);
      }

      const resolvedAmh = resolveAmhEffectiveRanges(settings, amh.test || amh, isPmolUnit);
      const amhAgeRanges = resolvedAmh.brackets;
      const matchedBracket = matchAmhBracketForAge(amhAgeRanges, numericAge, resolvedAmh.mode);

      // Auto-derive L/H flag if not explicitly stored (supports "< 0.01", pmol/L, and custom lab brackets)
      if (!flag && matchedBracket && cleanVal !== 'Pending') {
        const parsedAmh = parseClinicalNumericValue(cleanVal);
        if (parsedAmh.value !== null) {
          const valInActiveUnit = parsedAmh.value;
          if (matchedBracket.low !== null && matchedBracket.low > 0) {
            if (valInActiveUnit < matchedBracket.low || (parsedAmh.operator === '<' && valInActiveUnit <= matchedBracket.low)) {
              flag = 'L';
            }
          }
          if (!flag && matchedBracket.high !== null) {
            if (valInActiveUnit > matchedBracket.high || (parsedAmh.operator === '>' && valInActiveUnit >= matchedBracket.high)) {
              flag = 'H';
            }
          }
        }
      }
      const amhFlagColor = flag === 'L' ? '#2563eb' : flag === 'H' ? '#dc2626' : '#0f172a';

      const amhRowPad = scaleSpecialPad(9, 18);
      const amhHeadPad = scaleSpecialPad(8, 16);
      const amhTitleMb = isA5 && specialFormLineSpacingPct > 100 ? '8px' : '22px';
      const amhResultMb = isA5 && specialFormLineSpacingPct > 100 ? '10px' : '26px';
      const amhRowItems = amhAgeRanges.map((r, idx) => {
        const isMatched = amhAgeRanges.length > 1 && matchedBracket?.id === r.id && matchedBracket?.label === r.label;
        const bg = isMatched ? '#f0fdf4' : (idx % 2 === 0 ? '#ffffff' : '#f8fafc');
        const fontWt = isMatched || refRangeFontWeight === 'bold' ? '800' : '700';
        const txtCol = isMatched ? '#047857' : '#0f172a';
        return `
          <tr style="background: ${bg}; border-bottom: 1px solid #e2e8f0;">
            <td style="padding: ${amhRowPad}; font-weight: ${fontWt}; color: ${txtCol}; text-align: left; font-size: ${specialFormFontSize}px;">
              ${escapeHtml(r.label)}${isMatched ? ' &nbsp;<span style="font-size: 10px; background: #059669; color: #ffffff; padding: 2px 6px; border-radius: 4px; font-weight: 700;">Patient Age Group</span>' : ''}
            </td>
            <td style="padding: ${amhRowPad}; font-weight: 800; color: #0f172a; text-align: right; font-variant-numeric: tabular-nums; font-size: ${specialFormFontSize + 0.5}px;">
              ${escapeHtml(r.rangeText)}
            </td>
          </tr>
        `;
      });

      const amhAvailablePx = computeSpecialAvailableBodyPx(340, 290);
      const amhEstRowPx = 18 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight + 4;
      const amhTopBlockPx = (isA5 ? 115 : 145) + 16 * specialFormLineScale;
      const amhNoteEstPx = (interpretationText || notesText) ? 58 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight : 0;
      const amhChunks: string[][] = [];
      if (
        amhTopBlockPx + amhRowItems.length * amhEstRowPx + amhNoteEstPx <= amhAvailablePx ||
        (specialFormLineSpacingPct <= 100 && specialFormFontSize <= 14)
      ) {
        amhChunks.push(amhRowItems);
      } else {
        const firstCap = Math.max(1, Math.floor((amhAvailablePx - amhTopBlockPx) / amhEstRowPx));
        const nextCap = Math.max(2, Math.floor((amhAvailablePx - 75) / amhEstRowPx));
        amhChunks.push(amhRowItems.slice(0, firstCap));
        for (let idx = firstCap; idx < amhRowItems.length; idx += nextCap) {
          amhChunks.push(amhRowItems.slice(idx, idx + nextCap));
        }
      }

      amhChunks.forEach((chunkRows, chunkIdx) => {
        const isFirstAmh = chunkIdx === 0;
        const isLastAmh = chunkIdx === amhChunks.length - 1;
        renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}

            <!-- AMH Title & Result Container matching user image -->
            <div style="margin-top: ${isA5 && specialFormLineSpacingPct > 100 ? '6px' : '14px'}; margin-bottom: ${isA5 && specialFormLineSpacingPct > 100 ? '8px' : '24px'}; text-align: center;" dir="ltr">
              <div style="color: #15803d; font-size: ${specialFormFontSize + 5}px; font-weight: 800; margin-bottom: ${amhTitleMb}; font-family: sans-serif; letter-spacing: 0.2px;">
                ${amhHeadingText}${amhChunks.length > 1 ? ` (Page ${chunkIdx + 1} of ${amhChunks.length})` : ''}
              </div>

              ${isFirstAmh ? `
              <div style="margin-bottom: ${amhResultMb}; font-size: ${specialFormFontSize + 3}px; font-weight: 700; color: #0f172a; display: inline-flex; align-items: baseline; gap: 10px;">
                <span>Result:</span>
                ${flag ? `<span style="color: ${amhFlagColor}; font-weight: 900; font-size: ${specialFormFontSize + 4}px;">${flag}</span>` : ''}
                <span style="font-size: ${specialFormFontSize + 7}px; font-weight: 900; color: ${amhFlagColor}; font-variant-numeric: tabular-nums;">${escapeHtml(cleanVal)}</span>
                <span style="font-size: ${specialFormFontSize + 1}px; font-weight: ${unitFontWeight === 'bold' ? 800 : 700}; color: #0f172a;">${escapeHtml(unit)}</span>
              </div>
              ` : ''}

              <!-- Interpretation Table Box matching user image -->
              <div style="max-width: 580px; margin: 0 auto; border: 1px solid #94a3b8; border-radius: 6px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
                <div style="background: #cbd5e1; color: #0f172a; padding: ${amhHeadPad}; font-weight: 800; font-size: ${specialFormFontSize + 1}px;${specialFormLineHeightStyle} text-align: center; border-bottom: 1px solid #94a3b8; letter-spacing: 0.5px;">
                  Interpretation (${escapeHtml(unit)})
                </div>
                <table style="width: 100%; border-collapse: collapse;${specialFormLineHeightStyle}">
                  <tbody>
                    ${chunkRows.join('')}
                  </tbody>
                </table>
              </div>

              ${isLastAmh && (interpretationText || notesText) ? `
                <div style="max-width: 580px; margin: ${scaleSpecialPx(12)} auto 0 auto; background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3px solid #15803d; border-radius: 6px; padding: ${scaleSpecialPad(8, 12)}; font-size: ${Math.max(9.5, specialFormFontSize - 0.5)}px;${specialFormLineHeightStyle} color: #1e293b; text-align: left; direction: ltr;" dir="ltr">
                  ${interpretationText ? `<div style="margin-bottom: ${notesText ? '4px' : '0'};"><strong style="color: #0f172a;">Clinical Interpretation:</strong> <span style="unicode-bidi: isolate;">${escapeHtml(toEnglishDigits(interpretationText))}</span></div>` : ''}
                  ${notesText ? `<div><strong style="color: #0f172a;">Laboratory Notes &amp; Remarks:</strong> <span style="unicode-bidi: isolate;">${escapeHtml(toEnglishDigits(notesText))}</span></div>` : ''}
                </div>
              ` : ''}
            </div>
          </div>

          <div class="report-footer-pinned">
            ${renderFooter(safeFooter, safeLabName)}
          </div>
        </div>
      `);
      });
    }
  }

  // 7. Dedicated Total β-HCG Page / Section (Full-Width Clinical Workstation Layout)
  if (shouldRenderBhcg) {
    for (const bhcg of bhcgTests) {
      const rawVal = bhcg.resultValue ? String(bhcg.resultValue) : '';
      let method = 'CLIA / ECLIA Immunoassay';
      let specimen = 'Serum';
      let displayResult = '';
      let statusText = '';
      let weeksText = '';
      let notesText = '';

      if (rawVal.includes('[TOTAL BETA-HCG') || rawVal.includes('HCG') || rawVal.includes('RESULT:')) {
        const lines = rawVal.split('\n');
        lines.forEach((l) => {
          const tr = l.trim();
          if (tr.toUpperCase().startsWith('METHOD:')) method = tr.replace(/METHOD:/i, '').trim();
          else if (tr.toUpperCase().startsWith('SPECIMEN:')) specimen = tr.replace(/SPECIMEN:/i, '').trim();
          else if (tr.toUpperCase().startsWith('RESULT:')) displayResult = tr.replace(/RESULT:/i, '').trim();
          else if (tr.toUpperCase().startsWith('STATUS:') || tr.toUpperCase().startsWith('INTERPRETATION:')) statusText = tr.replace(/^(STATUS|INTERPRETATION):/i, '').trim();
          else if (tr.toUpperCase().startsWith('GESTATIONAL_WEEKS:')) weeksText = tr.replace(/GESTATIONAL_WEEKS:/i, '').trim();
          else if (tr.toUpperCase().startsWith('NOTES:')) notesText = tr.replace(/NOTES?:/i, '').trim();
        });
      } else {
        displayResult = rawVal.replace(/\[.*?\]/g, '').trim();
      }

      if (!displayResult) displayResult = 'Pending';
      const unit = bhcg.test?.unit || 'mIU/mL';
      const cleanVal = toEnglishDigits(displayResult.replace(/(mIU\/mL|IU\/L)/gi, '').trim());

      const resolvedBhcg = resolveBhcgEffectiveRanges(settings, bhcg.test || bhcg);
      const bhcgRanges = resolvedBhcg.brackets;

      // Detect matching row from explicit weeksText first, then fallback to numeric value (AUD-124)
      const parsedBhcg = parseClinicalNumericValue(cleanVal);
      const numMatch = parsedBhcg.value ?? NaN;
      const isLessThanOp = parsedBhcg.operator === '<' || parsedBhcg.operator === '<=';
      const nonPregIdx = bhcgRanges.findIndex((r, i) => r.isPregnant === false || (i === 0 && r.week.toLowerCase().includes('non-pregnant')));
      const nonPregCutoff = (nonPregIdx >= 0 ? bhcgRanges[nonPregIdx]?.max : null) ?? 5;
      const isBelowNonPregnantLimit = !isNaN(numMatch) && (isLessThanOp ? numMatch <= nonPregCutoff : numMatch < nonPregCutoff);
      const isAmbiguousLessThan = isLessThanOp && !isNaN(numMatch) && numMatch > nonPregCutoff;

      const normalizeWeekLabel = (s: string) =>
        s.toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

      let matchedIdx = -1;
      if (weeksText) {
        const wNorm = normalizeWeekLabel(weeksText);
        if ((wNorm.includes('non-pregnant') || wNorm.includes('non pregnant')) && nonPregIdx >= 0) {
          matchedIdx = nonPregIdx;
        } else {
          // Match exact normalized week range first (avoids "13 - 16 Weeks" matching "3 Weeks")
          matchedIdx = bhcgRanges.findIndex((r, idx) => {
            if (idx === nonPregIdx) return false;
            const rNorm = normalizeWeekLabel(r.week);
            if (wNorm === rNorm || wNorm.startsWith(rNorm)) return true;
            const rNums = rNorm.match(/\d+(?:\s*-\s*\d+)?/)?.[0]?.replace(/\s+/g, '') || '';
            const wNums = wNorm.match(/\d+(?:\s*-\s*\d+)?/)?.[0]?.replace(/\s+/g, '') || '';
            return Boolean(rNums && wNums && rNums === wNums);
          });
        }
      }
      if (matchedIdx === -1) {
        if (isBelowNonPregnantLimit && nonPregIdx >= 0) {
          matchedIdx = nonPregIdx;
        } else if (!isLessThanOp && !isNaN(numMatch)) {
          matchedIdx = bhcgRanges.findIndex((r, idx) => {
            if (idx === nonPregIdx) return false;
            const rMin = r.min ?? 0;
            const rMax = r.max ?? Infinity;
            return numMatch >= rMin && numMatch <= rMax;
          });
        }
      }

      const reactiveCutoff = Math.max(25, nonPregCutoff);
      const isReactive = !isLessThanOp && !isNaN(numMatch) && numMatch >= reactiveCutoff;
      const isBorderline = (!isLessThanOp && !isNaN(numMatch) && numMatch >= nonPregCutoff && numMatch < reactiveCutoff) || isAmbiguousLessThan;
      const accentColor = primaryCol || '#0284c7';
      const valueInkColor = isReactive ? accentColor : '#0f172a';
      const statusInkColor = isReactive ? accentColor : '#0f172a';
      const bhcgRowPadV = isA5 ? 3.5 : 5.5;
      const bhcgRowPad = scaleSpecialPad(bhcgRowPadV, isA5 ? 10 : 12);
      const bhcgSubRowPad = isA5 ? scaleSpecialPad(bhcgRowPadV, 5) : bhcgRowPad;
      const bhcgHeadPad = scaleSpecialPad(isA5 ? 2 : 6, isA5 ? 5 : 12);
      const bhcgSecPad = scaleSpecialPad(isA5 ? 2 : 5, isA5 ? 7 : 12);
      const bhcgCardPad = scaleSpecialPad(isA5 ? 2.5 : 8, isA5 ? 6 : 12);
      const bhcgFontSize = isA5 ? Math.max(9, specialFormFontSize - 1) : specialFormFontSize;
      const bhcgCardLh = isA5 ? Math.max(1.04, Number((1.12 * specialFormLineScale).toFixed(2))) : scaleSpecialLineHeight(1.3);
      const bhcgTableLhStyle = isA5
        ? ` line-height: ${Math.max(1.02, Number((1.1 * specialFormLineScale).toFixed(2)))};`
        : specialFormLineHeightStyle;

      const effectiveStatus = statusText
        ? translateRefRangeToEnglish(statusText) || statusText
        : isReactive
          ? 'Reactive / Positive for Pregnancy'
          : isAmbiguousLessThan
            ? 'Equivocal / Below Assay Upper Limit (Correlate Clinically or Repeat)'
            : isBorderline
              ? 'Borderline / Equivocal (Repeat in 48–72 hrs)'
              : 'Negative (Non-Pregnant Baseline)';

      const effectiveWeeks = weeksText
        ? translateRefRangeToEnglish(weeksText) || weeksText
        : matchedIdx >= 0
          ? bhcgRanges[matchedIdx].week
          : '-';

      const bhcgRowItems = bhcgRanges.map((r, idx) => {
        const isMatched = idx === matchedIdx;
        const bg = isMatched ? '#f1f5f9' : (idx % 2 === 0 ? '#ffffff' : '#f8fafc');
        const fontWt = isMatched || refRangeFontWeight === 'bold' ? '800' : '700';
        const txtCol = '#0f172a';
        const matchedLeftBorder = isMatched ? `border-left: 3px solid ${accentColor};` : '';
        return `
          <tr style="background: ${bg}; border-bottom: 1px solid #e2e8f0;">
            <td style="padding: ${bhcgRowPad}; ${matchedLeftBorder} font-weight: ${fontWt}; color: ${txtCol}; text-align: left; border-right: 1px solid #e2e8f0; font-size: ${bhcgFontSize - 0.5}px;">
              ${escapeHtml(r.week)}
              ${isMatched ? `&nbsp;<span style="font-size: ${isA5 ? '8px' : '9px'}; background: ${accentColor}; color: #ffffff; padding: ${isA5 ? '1px 4px' : '1.5px 6px'}; border-radius: 3px; font-weight: 800; letter-spacing: 0.2px; white-space: nowrap;">&#10003; PATIENT BRACKET</span>` : ''}
            </td>
            <td style="padding: ${bhcgSubRowPad}; font-weight: ${fontWt}; color: ${isMatched ? accentColor : txtCol}; text-align: center; border-right: 1px solid #e2e8f0; font-variant-numeric: tabular-nums; ${isA5 ? 'white-space: nowrap;' : ''} font-size: ${bhcgFontSize}px;">
              ${escapeHtml(r.rangeText)} <span style="font-size: ${Math.max(9.5, bhcgFontSize - 1)}px; color: #0f172a; font-weight: ${unitFontWeight === 'bold' ? 800 : 700};">${escapeHtml(unit)}</span>
            </td>
            <td style="padding: ${bhcgSubRowPad}; font-weight: ${isMatched ? '800' : '700'}; color: #0f172a; text-align: left; font-size: ${Math.max(9.5, bhcgFontSize - 0.5)}px;">
              ${escapeHtml(r.phase)}
            </td>
          </tr>
        `;
      });

      const bhcgAvailablePx = computeSpecialAvailableBodyPx(360, 295);
      const bhcgEstRowPx =
        bhcgRowPadV * 2 * specialFormLineScale +
        bhcgFontSize * specialFormBodyLineHeight * (isA5 ? 1.85 : 1.25) +
        4;
      const bhcgSummaryAndHeadPx = (isA5 ? 215 : 230) + 40 * specialFormLineScale;
      const bhcgEstNotePx = notesText ? 54 * specialFormLineScale + bhcgFontSize * specialFormBodyLineHeight : 0;
      const bhcgTotalEstPx = bhcgSummaryAndHeadPx + bhcgRowItems.length * bhcgEstRowPx + bhcgEstNotePx;
      const bhcgChunks: string[][] = [];
      if (bhcgTotalEstPx <= bhcgAvailablePx || (specialFormLineSpacingPct <= 100 && specialFormFontSize <= 14)) {
        bhcgChunks.push(bhcgRowItems);
      } else {
        const firstPageRowsCap = Math.max(1, Math.floor((bhcgAvailablePx - bhcgSummaryAndHeadPx) / bhcgEstRowPx));
        const nextPageRowsCap = Math.max(2, Math.floor((bhcgAvailablePx - 95) / bhcgEstRowPx));
        bhcgChunks.push(bhcgRowItems.slice(0, firstPageRowsCap));
        for (let idx = firstPageRowsCap; idx < bhcgRowItems.length; idx += nextPageRowsCap) {
          bhcgChunks.push(bhcgRowItems.slice(idx, idx + nextPageRowsCap));
        }
      }

      bhcgChunks.forEach((chunkRows, chunkIdx) => {
        const isFirstBhcg = chunkIdx === 0;
        const isLastBhcg = chunkIdx === bhcgChunks.length - 1;
        renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}

            <!-- Full-Width Clinical Report for Total Beta-HCG (Harmonized with Primary Form Color & G.U.E. Style) -->
            <div style="margin-top: ${isA5 ? '2px' : '6px'}; margin-bottom: ${isA5 ? '4px' : '12px'}; text-align: left;" dir="ltr">
              <!-- Top Clinical Banner -->
              <div style="background: ${accentColor}; color: #ffffff; padding: ${isA5 ? '4px 8px' : '8px 14px'}; border-radius: 6px; margin-bottom: ${scaleSpecialPx(isA5 ? 4 : 11)}; display: flex; justify-content: space-between; align-items: center; gap: ${isA5 ? '6px' : '8px'};">
                <div>
                  <div style="font-size: ${isA5 ? specialFormFontSize : specialFormFontSize + 1}px; font-weight: 800; letter-spacing: 0.2px; text-transform: uppercase;">
                    QUANTITATIVE SERUM BETA-HCG ASSAY (Total &beta;-HCG)
                  </div>
                  <div style="font-size: ${Math.max(9, specialFormFontSize - 2)}px; opacity: 0.92; font-weight: 600;">
                    ${bhcgChunks.length > 1 ? `Page ${chunkIdx + 1} of ${bhcgChunks.length} • ` : ''}Reproductive Endocrinology &amp; Quantitative Pregnancy Report
                  </div>
                </div>
                <div style="display: flex; gap: 4px; align-items: center; flex-wrap: wrap; justify-content: flex-end;">
                  <span style="background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.28); padding: ${isA5 ? '1px 6px' : '2px 8px'}; border-radius: 4px; font-size: ${Math.max(8.5, specialFormFontSize - 2.5)}px; font-weight: 700; white-space: nowrap;">
                    SPECIMEN: ${escapeHtml(specimen.toUpperCase())}
                  </span>
                  <span style="background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.28); padding: ${isA5 ? '1px 6px' : '2px 8px'}; border-radius: 4px; font-size: ${Math.max(8.5, specialFormFontSize - 2.5)}px; font-weight: 700; white-space: nowrap;">
                    METHOD: ${escapeHtml(method)}
                  </span>
                </div>
              </div>

              ${isFirstBhcg ? `
              <!-- Section 1: Quantitative Assay & Diagnostic Summary Cards -->
              <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: ${scaleSpecialPx(isA5 ? 4 : 10)};">
                <div style="background: #f1f5f9; color: #0f172a; padding: ${bhcgSecPad}; font-weight: 800; font-size: ${bhcgFontSize}px;${bhcgTableLhStyle} border-bottom: 1px solid #cbd5e1; text-align: left;">
                  1. QUANTITATIVE ASSAY RESULT &amp; DIAGNOSTIC SUMMARY
                </div>
                <div style="display: grid; grid-template-columns: 1.15fr 1.35fr 1.1fr; gap: ${isA5 ? '4px' : '10px'}; padding: ${scaleSpecialPad(isA5 ? 3 : 10, isA5 ? 5 : 12)}; background: #ffffff;">
                  <!-- Quantitative Value Box -->
                  <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid ${accentColor}; border-radius: 6px; padding: ${bhcgCardPad}; display: flex; flex-direction: column; justify-content: center;">
                    <div style="font-size: ${Math.max(8.5, bhcgFontSize - 2)}px; font-weight: 800; color: #1e293b; text-transform: uppercase; letter-spacing: 0.3px; margin-bottom: 2px;">
                      Quantitative Total &beta;-HCG
                    </div>
                    <div style="display: flex; align-items: baseline; gap: 5px;">
                      <span style="font-size: ${isA5 ? bhcgFontSize + 5 : bhcgFontSize + 7}px; font-weight: 900; color: ${valueInkColor}; font-variant-numeric: tabular-nums; line-height: 1.1;">
                        ${escapeHtml(cleanVal)}
                      </span>
                      <span style="font-size: ${Math.max(9.5, bhcgFontSize - 0.5)}px; font-weight: ${unitFontWeight === 'bold' ? 800 : 700}; color: #0f172a;">
                        ${escapeHtml(unit)}
                      </span>
                    </div>
                  </div>

                  <!-- Diagnostic Impression Box -->
                  <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid ${accentColor}; border-radius: 6px; padding: ${bhcgCardPad}; display: flex; flex-direction: column; justify-content: center;">
                    <div style="font-size: ${Math.max(8.5, bhcgFontSize - 2)}px; font-weight: 800; color: #1e293b; text-transform: uppercase; letter-spacing: 0.3px; margin-bottom: 2px;">
                      Diagnostic Impression / Status
                    </div>
                    <div style="font-size: ${bhcgFontSize}px; font-weight: 800; color: ${statusInkColor}; line-height: ${bhcgCardLh};">
                      ${escapeHtml(effectiveStatus)}
                    </div>
                  </div>

                  <!-- Gestational Age Bracket Box -->
                  <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: ${bhcgCardPad}; display: flex; flex-direction: column; justify-content: center;">
                    <div style="font-size: ${Math.max(8.5, bhcgFontSize - 2)}px; font-weight: 800; color: #1e293b; text-transform: uppercase; letter-spacing: 0.3px; margin-bottom: 2px;">
                      Gestational Age (Since LMP*)
                    </div>
                    <div style="font-size: ${bhcgFontSize + 0.5}px; font-weight: 800; color: #0f172a; line-height: ${bhcgCardLh};">
                      ${escapeHtml(effectiveWeeks)}
                    </div>
                  </div>
                </div>
              </div>
              ` : ''}

              <!-- Section 2: Full-Width Gestational Reference Table -->
              <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                <div style="background: #f1f5f9; color: #0f172a; padding: ${bhcgSecPad}; font-weight: 800; font-size: ${bhcgFontSize}px;${bhcgTableLhStyle} border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                  <span>2. GESTATIONAL AGE &amp; DEMOGRAPHIC REFERENCE INTERVALS (SINCE LMP*)</span>
                  <span style="font-size: ${Math.max(8.5, bhcgFontSize - 2)}px; font-weight: 700; color: #1e293b; white-space: nowrap;">WHO / Standardized International Reference</span>
                </div>
                <table style="width: 100%; border-collapse: collapse;${bhcgTableLhStyle}">
                  <thead>
                    <tr style="background: #f8fafc; color: #0f172a; border-bottom: 1.5px solid #94a3b8;">
                      <th style="padding: ${bhcgHeadPad}; font-weight: 800; font-size: ${Math.max(9, bhcgFontSize - 1)}px; text-align: left; border-right: 1px solid #cbd5e1; width: ${isA5 ? '28%' : '38%'}; letter-spacing: 0.2px;">
                        GESTATIONAL AGE (WEEKS SINCE LMP*)
                      </th>
                      <th style="padding: ${bhcgHeadPad}; font-weight: 800; font-size: ${Math.max(9, bhcgFontSize - 1)}px; text-align: center; border-right: 1px solid #cbd5e1; width: ${isA5 ? '36%' : '34%'}; letter-spacing: 0.2px;">
                        REFERENCE INTERVAL (${escapeHtml(unit)})
                      </th>
                      <th style="padding: ${bhcgHeadPad}; font-weight: 800; font-size: ${Math.max(9, bhcgFontSize - 1)}px; text-align: left; width: ${isA5 ? '36%' : '28%'}; letter-spacing: 0.2px;">
                        PHYSIOLOGICAL STAGE
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    ${chunkRows.join('')}
                  </tbody>
                </table>
              </div>

              ${isLastBhcg && notesText ? `
                <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3px solid #475569; border-radius: 6px; padding: ${scaleSpecialPad(isA5 ? 3.5 : 7, isA5 ? 8 : 12)}; margin-top: ${scaleSpecialPx(isA5 ? 4 : 10)}; font-size: ${Math.max(9.5, bhcgFontSize - 0.5)}px;${bhcgTableLhStyle} color: #1e293b; text-align: left; direction: ltr;" dir="ltr">
                  <strong style="color: #0f172a; ${isA5 ? 'display: inline; margin-right: 4px;' : 'display: block; margin-bottom: 2px;'}">Laboratory Notes &amp; Remarks:</strong>
                  <span style="unicode-bidi: isolate;">${escapeHtml(toEnglishDigits(notesText))}</span>
                </div>
              ` : ''}
            </div>
          </div>

          <div class="report-footer-pinned">
            ${renderFooter(safeFooter, safeLabName)}
          </div>
        </div>
      `);
      });
    }
  }

  // 7.5 Dedicated Microbiology Culture & Antibiogram Full-Width Page (Model 1: Executive Clinical Banner & Dual-Column Antibiogram)
  if (shouldRenderCulture) {
    const inferCultureSpecimen = (t: any): string => {
      const combined = `${t?.test?.code || t?.code || ''} ${t?.test?.name || t?.name || ''} ${t?.test?.sampleType || t?.sampleType || ''}`.toLowerCase();
      if (combined.includes('urine') || combined.includes('ucult') || combined.includes('بول') || combined.includes('ادرار') || combined.includes('إدرار')) return 'Clean Catch Midstream Urine';
      if (combined.includes('blood') || combined.includes('bcult') || combined.includes('دم')) return 'Venous Blood Culture';
      if (combined.includes('wound') || combined.includes('pus') || combined.includes('absc') || combined.includes('جرح') || combined.includes('قيح')) return 'Wound / Pus Swab';
      if (combined.includes('stool') || combined.includes('scult') || combined.includes('خروج') || combined.includes('براز')) return 'Stool Specimen';
      if (combined.includes('sputum') || combined.includes('bal') || combined.includes('قشع') || combined.includes('بلغم')) return 'Sputum';
      if (combined.includes('vaginal') || combined.includes('hvs') || combined.includes('cerv') || combined.includes('مهبل')) return 'High Vaginal Swab (HVS)';
      if (combined.includes('throat') || combined.includes('حلق') || combined.includes('بلعوم')) return 'Throat Swab';
      if (combined.includes('semen') || combined.includes('seminal') || combined.includes('منوي')) return 'Seminal Fluid';
      if (combined.includes('ear') || combined.includes('أذن') || combined.includes('اذن')) return 'Ear Swab';
      if (combined.includes('eye') || combined.includes('conjunctiv') || combined.includes('عين')) return 'Eye / Conjunctival Swab';
      if (combined.includes('csf') || combined.includes('cerebrospinal') || combined.includes('نخاع') || combined.includes('شوكي')) return 'Cerebrospinal Fluid (CSF)';
      if (combined.includes('pleural')) return 'Pleural Fluid';
      if (combined.includes('ascitic') || combined.includes('peritoneal')) return 'Ascitic Fluid';
      if (combined.includes('synovial')) return 'Synovial Fluid';
      if (combined.includes('urethral')) return 'Urethral Swab';
      const rawSampleType = t?.test?.sampleType || t?.sampleType || '';
      return rawSampleType ? getReportEnglishSampleType(rawSampleType) : 'Clinical Specimen';
    };

    const renderCultureSirBadge = (interp: 'S' | 'I' | 'R', compact = false): string => {
      const pad = compact ? '1px 6px' : '1.5px 7px';
      const fs = compact ? '9.5px' : '10.5px';
      if (interp === 'S') {
        return `<span style="display:inline-block; background:#dcfce7; color:#166534; border:1px solid #86efac; font-weight:900; font-size:${fs}; padding:${pad}; border-radius:4px; min-width:24px; text-align:center;">S</span>`;
      }
      if (interp === 'I') {
        return `<span style="display:inline-block; background:#fef3c7; color:#92400e; border:1px solid #fcd34d; font-weight:900; font-size:${fs}; padding:${pad}; border-radius:4px; min-width:24px; text-align:center;">I</span>`;
      }
      return `<span style="display:inline-block; background:#fee2e2; color:#991b1b; border:1px solid #fca5a5; font-weight:900; font-size:${fs}; padding:${pad}; border-radius:4px; min-width:24px; text-align:center;">R</span>`;
    };

    for (const cult of cultureTests) {
      const rawVal = cult.resultValue ? String(cult.resultValue).trim() : '';
      const testTitle = escapeHtml(getReportEnglishTestName(cult.test || cult).toUpperCase());

      let specimen = '';
      let gramStain = '';
      let colonyCount = '';
      let organism = '';
      let notesText = '';
      const antibiogram: Array<{ name: string; disk: string; zoneMm?: string; interp: 'S' | 'I' | 'R' }> = [];

      const parseAntibiogramListString = (antiStr: string) => {
        if (!antiStr || /no\s+active/i.test(antiStr)) return;
        const items = antiStr.split('|').map((s) => toEnglishDigits(s.trim())).filter(Boolean);
        items.forEach((item) => {
          const withDiskMatch = item.match(/^(.*?)\s*\(([^)]+)\)\s*:\s*([SIR])(?:\s*\[(\d+(?:\.\d+)?)\s*mm\])?/i);
          if (withDiskMatch) {
            antibiogram.push({
              name: withDiskMatch[1].trim(),
              disk: withDiskMatch[2].trim().replace(/\bug\b/gi, 'µg'),
              interp: withDiskMatch[3].toUpperCase() as 'S' | 'I' | 'R',
              zoneMm: withDiskMatch[4] ? withDiskMatch[4].trim() : undefined,
            });
            return;
          }
          const plainMatch = item.match(/^([^:]+):\s*([SIR])(?:\s*\[(\d+(?:\.\d+)?)\s*mm\])?/i);
          if (plainMatch) {
            antibiogram.push({
              name: plainMatch[1].trim(),
              disk: '',
              interp: plainMatch[2].toUpperCase() as 'S' | 'I' | 'R',
              zoneMm: plainMatch[3] ? plainMatch[3].trim() : undefined,
            });
          }
        });
      };

      if (rawVal.startsWith('{')) {
        try {
          const obj = JSON.parse(rawVal) || {};
          if (obj.specimen) specimen = String(obj.specimen).trim();
          if (obj.gramStain) gramStain = String(obj.gramStain).trim();
          if (obj.colonyCount) colonyCount = String(obj.colonyCount).trim();
          if (obj.organism) organism = String(obj.organism).trim();
          if (obj.notes) notesText = String(obj.notes).trim();
          if (Array.isArray(obj.antibiogram)) {
            obj.antibiogram.forEach((a: any) => {
              const interp = String(a?.interpretation || a?.interp || '').toUpperCase();
              if (interp === 'S' || interp === 'I' || interp === 'R') {
                antibiogram.push({
                  name: String(a.antibiotic || a.name || '').trim(),
                  disk: String(a.diskContent || a.disk || '').trim().replace(/\bug\b/gi, 'µg'),
                  zoneMm: a.zoneMm != null && String(a.zoneMm).trim() !== '' ? toEnglishDigits(String(a.zoneMm).trim()) : undefined,
                  interp,
                });
              }
            });
          } else if (typeof obj.antibiogram === 'string') {
            parseAntibiogramListString(obj.antibiogram);
          }
        } catch {
          organism = rawVal;
        }
      } else if (
        /\[.*?MICROBIOLOGY.*?\]/i.test(rawVal) ||
        /^(SPECIMEN|GRAM_STAIN|COLONY_COUNT|ORGANISM|ANTIBIOGRAM):/im.test(rawVal)
      ) {
        const clean = rawVal.replace(/\[.*?MICROBIOLOGY.*?\]/gi, '').trim();
        const lines = clean.split(/\r?\n/);
        let inNotes = false;
        const noteLines: string[] = [];
        for (const line of lines) {
          const tr = line.trim();
          if (!tr) continue;
          if (/^SPECIMEN\s*:/i.test(tr)) {
            inNotes = false;
            specimen = tr.replace(/^SPECIMEN\s*:/i, '').trim();
          } else if (/^GRAM_STAIN\s*:/i.test(tr)) {
            inNotes = false;
            gramStain = tr.replace(/^GRAM_STAIN\s*:/i, '').trim();
          } else if (/^COLONY_COUNT\s*:/i.test(tr)) {
            inNotes = false;
            colonyCount = tr.replace(/^COLONY_COUNT\s*:/i, '').trim();
          } else if (/^ORGANISM\s*:/i.test(tr)) {
            inNotes = false;
            organism = tr.replace(/^ORGANISM\s*:/i, '').trim();
          } else if (/^ANTIBIOGRAM\s*:/i.test(tr)) {
            inNotes = false;
            parseAntibiogramListString(tr.replace(/^ANTIBIOGRAM\s*:/i, '').trim());
          } else if (/^NOTES?\s*:/i.test(tr)) {
            inNotes = true;
            const firstNote = tr.replace(/^NOTES?\s*:/i, '').trim();
            if (firstNote) noteLines.push(firstNote);
          } else if (inNotes) {
            noteLines.push(tr);
          }
        }
        notesText = noteLines.join(' ').trim();
      } else if (rawVal) {
        organism = rawVal;
      }

      specimen = toEnglishDigits(translateQualitativeResult(specimen || inferCultureSpecimen(cult)));
      organism = toEnglishDigits(translateQualitativeResult(organism || 'Pending'));
      gramStain = toEnglishDigits(translateQualitativeResult(gramStain || ''));
      colonyCount = toEnglishDigits(translateQualitativeResult(colonyCount || ''));

      const orgLower = organism.toLowerCase();
      const colLower = colonyCount.toLowerCase();
      const isSterile =
        antibiogram.length === 0 &&
        (/no\s+(?:bacterial\s+|pathogenic\s+|significant\s+)?growth|sterile|^negative$|^nil$|no\s+organism/i.test(orgLower) ||
          /no\s+(?:bacterial\s+)?growth|sterile/i.test(colLower));
      const isPositive = !isSterile && organism !== 'Pending' && organism !== '-';

      if (!colonyCount) {
        colonyCount = isSterile ? 'No growth after 48 hours at 37°C' : '-';
      }
      if (!gramStain) {
        gramStain = isSterile ? 'No microorganisms seen' : '-';
      }

      // Sort antibiotics clinically: Sensitive (S) -> Intermediate (I) -> Resistant (R)
      const interpOrder: Record<'S' | 'I' | 'R', number> = { S: 0, I: 1, R: 2 };
      const sortedAntibiogram = antibiogram
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) => interpOrder[a.item.interp] - interpOrder[b.item.interp] || a.idx - b.idx)
        .map((x) => x.item);

      const sCount = sortedAntibiogram.filter((a) => a.interp === 'S').length;
      const iCount = sortedAntibiogram.filter((a) => a.interp === 'I').length;
      const rCount = sortedAntibiogram.filter((a) => a.interp === 'R').length;
      const hasAnyZone = sortedAntibiogram.some((a) => Boolean(a.zoneMm));

      const accentColor = primaryCol || '#0284c7';
      const cultFontSize = isA5 ? Math.max(9, specialFormFontSize - 1.5) : Math.max(11, specialFormFontSize - 0.5);
      const cultSecPad = scaleSpecialPad(isA5 ? 4 : 5.5, isA5 ? 10 : 12);
      const cultCellPadV = isA5 ? 3.5 : 5.5;
      const cultCellPad = scaleSpecialPad(cultCellPadV, isA5 ? 7 : 10);
      const cultMetaPad = scaleSpecialPad(isA5 ? 6 : 8, isA5 ? 10 : 12);
      const cultHeadPadV = isA5 ? 4.5 : 6;
      const cultHeadPadLeft = scaleSpecialPad(cultHeadPadV, isA5 ? 7 : 10);
      const cultHeadPadZone = scaleSpecialPad(cultHeadPadV, isA5 ? 5 : 6);
      const cultHeadPadRes = scaleSpecialPad(cultHeadPadV, isA5 ? 6 : 8);

      const half = Math.ceil(sortedAntibiogram.length / 2);
      const leftCol = sortedAntibiogram.slice(0, half);
      const rightCol = sortedAntibiogram.slice(half);

      const dualRowItems: string[] = [];
      for (let i = 0; i < half; i++) {
        const L = leftCol[i];
        const R = rightCol[i];
        const rowBg = i % 2 === 1 ? '#f8fafc' : '#ffffff';
        const renderHalfCells = (entry: typeof L | undefined, withRightDivider: boolean) => {
          const dividerCss = withRightDivider ? 'border-right: 2px solid #cbd5e1;' : '';
          if (!entry) {
            return `<td colspan="${hasAnyZone ? 3 : 2}" style="background:#f8fafc; ${dividerCss}"></td>`;
          }
          const diskHtml = entry.disk
            ? ` <span style="font-size:${Math.max(8.5, cultFontSize - 1.5)}px; color:#1e293b; font-weight:${unitFontWeight === 'bold' ? 800 : 700};">(${escapeHtml(entry.disk)})</span>`
            : '';
          const zoneCellHtml = hasAnyZone
            ? `<td style="padding:${cultCellPad}; text-align:center; font-variant-numeric:tabular-nums; font-weight:800; color:#0f172a; white-space:nowrap;">${entry.zoneMm ? `${escapeHtml(entry.zoneMm)} mm` : '-'}</td>`
            : '';
          return `
            <td style="padding:${cultCellPad}; font-weight:700; color:#0f172a;">${escapeHtml(entry.name)}${diskHtml}</td>
            ${zoneCellHtml}
            <td style="padding:${cultCellPad}; text-align:center; ${dividerCss}">${renderCultureSirBadge(entry.interp, isA5)}</td>
          `;
        };

        dualRowItems.push(`
          <tr style="background:${rowBg}; border-bottom:1px solid #e2e8f0; page-break-inside:avoid;">
            ${renderHalfCells(L, true)}
            ${renderHalfCells(R, false)}
          </tr>
        `);
      }

      const renderAntibiogramTableBox = (rowsHtml: string, includeLegend: boolean) => `
          <div style="border: 1px solid #cbd5e1; border-radius: 7px; overflow: hidden; margin-bottom: ${scaleSpecialPx(isA5 ? 7 : 10)};">
            <div style="background: #f1f5f9; padding: ${cultSecPad}; font-size: ${Math.max(9.5, cultFontSize - 0.5)}px;${specialFormLineHeightStyle} font-weight: 800; color: #0f172a; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
              <span>2. ANTIMICROBIAL SUSCEPTIBILITY PROFILE (ANTIBIOGRAM)</span>
              <div style="display: flex; gap: 10px; font-size: ${Math.max(8.5, cultFontSize - 1.5)}px;">
                <span style="color:#166534;">&#9679; Sensitive (S): <strong>${sCount}</strong></span>
                <span style="color:#92400e;">&#9679; Intermediate (I): <strong>${iCount}</strong></span>
                <span style="color:#991b1b;">&#9679; Resistant (R): <strong>${rCount}</strong></span>
              </div>
            </div>
            <table style="width: 100%; border-collapse: collapse; font-size: ${cultFontSize}px;${specialFormLineHeightStyle}">
              <thead>
                <tr style="background: #0f172a; color: #ffffff; font-size: ${Math.max(8.5, cultFontSize - 1.5)}px; letter-spacing: 0.3px;">
                  <th style="padding: ${cultHeadPadLeft}; text-align: left; width: ${hasAnyZone ? '31%' : '40%'};">ANTIBIOTIC AGENT</th>
                  ${hasAnyZone ? `<th style="padding: ${cultHeadPadZone}; text-align: center; width: 9%;">ZONE</th>` : ''}
                  <th style="padding: ${cultHeadPadRes}; text-align: center; width: 10%; border-right: 2px solid #475569;">RESULT</th>
                  <th style="padding: ${cultHeadPadLeft}; text-align: left; width: ${hasAnyZone ? '31%' : '40%'};">ANTIBIOTIC AGENT</th>
                  ${hasAnyZone ? `<th style="padding: ${cultHeadPadZone}; text-align: center; width: 9%;">ZONE</th>` : ''}
                  <th style="padding: ${cultHeadPadRes}; text-align: center; width: 10%;">RESULT</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
            ${includeLegend ? `
            <div style="background: #f8fafc; padding: ${scaleSpecialPad(isA5 ? 4 : 5, isA5 ? 10 : 12)}; border-top: 1px solid #cbd5e1; font-size: ${Math.max(8.5, cultFontSize - 1.5)}px;${specialFormLineHeightStyle} color: #0f172a; font-weight: 600; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
              <span><strong>Legend:</strong> <strong>S</strong> = Susceptible (Therapeutically Effective) &nbsp;|&nbsp; <strong>I</strong> = Intermediate (Dose-Dependent) &nbsp;|&nbsp; <strong>R</strong> = Resistant (Ineffective)</span>
              <span style="white-space: nowrap; font-weight: 700;">CLSI Breakpoints</span>
            </div>` : ''}
          </div>
        `;

      const nonAntibiogramSectionHtml = isSterile
        ? `
            <div style="border: 1.5px solid #86efac; background: #f0fdf4; border-radius: 8px; padding: ${scaleSpecialPad(isA5 ? 12 : 18, isA5 ? 14 : 20)}; text-align: center; margin-bottom: ${scaleSpecialPx(isA5 ? 7 : 10)};${specialFormLineHeightStyle}">
              <div style="display:inline-block; background:#16a34a; color:#ffffff; font-size:${Math.max(9, cultFontSize - 1)}px; font-weight:800; padding:3px 12px; border-radius:999px; letter-spacing:0.5px; margin-bottom:6px;">
                &#10003; STERILE CULTURE &mdash; NO BACTERIAL GROWTH
              </div>
              <div style="font-size: ${cultFontSize + 2}px; font-weight: 900; color: #14532d; margin-bottom: 4px;">
                ${escapeHtml(organism)}
              </div>
              <div style="font-size: ${cultFontSize}px; color: #166534; font-weight: 600;">
                Incubation Protocol: ${escapeHtml(colonyCount)} &bull; Antibiogram susceptibility testing not required.
              </div>
            </div>
          `
        : `
            <div style="border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 7px; padding: ${scaleSpecialPad(isA5 ? 8 : 12, isA5 ? 12 : 16)}; text-align: center; color: #475569; font-size: ${cultFontSize}px;${specialFormLineHeightStyle} font-weight: 600; margin-bottom: ${scaleSpecialPx(isA5 ? 7 : 10)};">
              Antimicrobial susceptibility panel not performed for this isolate.
            </div>
          `;

      const cultAvailablePx = computeSpecialAvailableBodyPx(355, 295);
      const cultEstRowPx =
        cultCellPadV * 2 * specialFormLineScale +
        cultFontSize * specialFormBodyLineHeight * (isA5 ? 1.5 : 1.1) +
        6;
      const cultSec1AndHeadPx = (isA5 ? 270 : 255) + 52 * specialFormLineScale;
      const cultEstNotePx = notesText ? 56 * specialFormLineScale + cultFontSize * specialFormBodyLineHeight : 0;
      const cultRowChunks: string[][] = [];
      if (
        dualRowItems.length === 0 ||
        cultSec1AndHeadPx + dualRowItems.length * cultEstRowPx + cultEstNotePx <= cultAvailablePx ||
        (specialFormLineSpacingPct <= 100 && specialFormFontSize <= 14)
      ) {
        cultRowChunks.push(dualRowItems);
      } else {
        const firstCap = Math.max(1, Math.floor((cultAvailablePx - cultSec1AndHeadPx) / cultEstRowPx));
        const nextCap = Math.max(2, Math.floor((cultAvailablePx - 105) / cultEstRowPx));
        cultRowChunks.push(dualRowItems.slice(0, firstCap));
        for (let idx = firstCap; idx < dualRowItems.length; idx += nextCap) {
          cultRowChunks.push(dualRowItems.slice(idx, idx + nextCap));
        }
      }

      cultRowChunks.forEach((chunkRows, chunkIdx) => {
        const isFirstCult = chunkIdx === 0;
        const isLastCult = chunkIdx === cultRowChunks.length - 1;
        const pageAntibiogramHtml =
          sortedAntibiogram.length > 0
            ? renderAntibiogramTableBox(chunkRows.join(''), isLastCult)
            : nonAntibiogramSectionHtml;

        renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}

            <!-- Full-Width Clinical Report for Microbiology Culture & Antibiogram (Model 1) -->
            <div style="margin-top: ${isA5 ? '4px' : '6px'}; margin-bottom: ${isA5 ? '8px' : '12px'}; text-align: left;" dir="ltr">
              <!-- Top Full-Width Clinical Banner -->
              <div style="background: ${accentColor}; color: #ffffff; padding: ${isA5 ? '6px 12px' : '9px 15px'}; border-radius: 7px; margin-bottom: ${scaleSpecialPx(isA5 ? 7 : 11)}; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <div>
                  <div style="font-size: ${isA5 ? specialFormFontSize + 0.5 : specialFormFontSize + 1.5}px; font-weight: 900; letter-spacing: 0.4px; text-transform: uppercase;">
                    MICROBIOLOGY CULTURE &amp; ANTIBIOGRAM REPORT
                  </div>
                  <div style="font-size: ${Math.max(8.5, specialFormFontSize - 2)}px; opacity: 0.92; font-weight: 600;">
                    ${cultRowChunks.length > 1 ? `Page ${chunkIdx + 1} of ${cultRowChunks.length} &bull; ` : ''}Clinical Bacteriology &amp; Antimicrobial Susceptibility &bull; ${testTitle}
                  </div>
                </div>
                <div style="background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.3); padding: 3px 10px; border-radius: 5px; font-size: ${Math.max(8.5, specialFormFontSize - 2.5)}px; font-weight: 800; white-space: nowrap;">
                  CLSI / KIRBY-BAUER STANDARD
                </div>
              </div>

              ${isFirstCult ? `
              <!-- Section 1: Specimen & Bacteriological Isolation Summary -->
              <div style="border: 1px solid #cbd5e1; border-radius: 7px; overflow: hidden; margin-bottom: ${scaleSpecialPx(isA5 ? 7 : 11)};">
                <div style="background: #f1f5f9; padding: ${cultSecPad}; font-size: ${Math.max(9.5, cultFontSize - 0.5)}px;${specialFormLineHeightStyle} font-weight: 800; color: #0f172a; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;">
                  <span>1. SPECIMEN &amp; BACTERIOLOGICAL ISOLATION SUMMARY</span>
                  <span style="color: ${isPositive ? '#dc2626' : isSterile ? '#15803d' : '#475569'}; font-weight: 900;">
                    &#9679; ${isPositive ? 'POSITIVE ISOLATION' : isSterile ? 'STERILE / NO GROWTH' : 'CULTURE REPORT'}
                  </span>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; background: #ffffff; font-size: ${cultFontSize}px;${specialFormLineHeightStyle}">
                  <div style="padding: ${cultMetaPad}; border-bottom: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0;">
                    <div style="font-size: ${Math.max(8.5, cultFontSize - 1.5)}px; font-weight: 800; color: #1e293b; text-transform: uppercase; letter-spacing: 0.3px;">Specimen Source</div>
                    <div style="font-weight: 800; color: #0f172a; margin-top: 2px;">${escapeHtml(specimen)}</div>
                  </div>
                  <div style="padding: ${cultMetaPad}; border-bottom: 1px solid #e2e8f0;">
                    <div style="font-size: ${Math.max(8.5, cultFontSize - 1.5)}px; font-weight: 800; color: #1e293b; text-transform: uppercase; letter-spacing: 0.3px;">Colony Count &amp; Incubation</div>
                    <div style="font-weight: 800; color: #0f172a; margin-top: 2px;">${escapeHtml(colonyCount)}</div>
                  </div>
                  <div style="padding: ${cultMetaPad}; border-right: 1px solid #e2e8f0;">
                    <div style="font-size: ${Math.max(8.5, cultFontSize - 1.5)}px; font-weight: 800; color: #1e293b; text-transform: uppercase; letter-spacing: 0.3px;">Direct Gram Stain &amp; Microscopy</div>
                    <div style="font-weight: 700; color: #0f172a; margin-top: 2px;">${escapeHtml(gramStain)}</div>
                  </div>
                  <div style="padding: ${cultMetaPad}; background: ${isPositive ? '#fef2f2' : isSterile ? '#f0fdf4' : '#f8fafc'}; border-left: 3.5px solid ${isPositive ? '#dc2626' : isSterile ? '#16a34a' : accentColor};">
                    <div style="font-size: ${Math.max(8, cultFontSize - 2)}px; font-weight: 800; color: ${isPositive ? '#991b1b' : isSterile ? '#166534' : '#475569'}; text-transform: uppercase; letter-spacing: 0.3px;">Isolated Microorganism</div>
                    <div style="font-size: ${cultFontSize + 1.5}px; font-weight: 900; color: ${isPositive ? '#dc2626' : isSterile ? '#15803d' : '#0f172a'}; font-style: ${isPositive ? 'italic' : 'normal'}; margin-top: 2px;">
                      ${escapeHtml(organism)}
                    </div>
                  </div>
                </div>
              </div>
              ` : ''}

              <!-- Section 2: Antibiogram or Sterile Confirmation -->
              ${pageAntibiogramHtml}

              ${isLastCult && notesText ? `
                <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid ${accentColor}; border-radius: 6px; padding: ${scaleSpecialPad(isA5 ? 5 : 7, isA5 ? 10 : 12)}; font-size: ${Math.max(9.5, cultFontSize - 0.5)}px;${specialFormLineHeightStyle} color: #1e293b; text-align: left; direction: ltr;" dir="ltr">
                  <strong style="color: #0f172a;">Microbiologist Remarks &amp; Clinical Notes:</strong>
                  <span style="unicode-bidi: isolate; margin-left: 4px;">${escapeHtml(toEnglishDigits(notesText))}</span>
                </div>
              ` : ''}
            </div>
          </div>

          <div class="report-footer-pinned">
            ${renderFooter(safeFooter, safeLabName)}
          </div>
        </div>
      `);
      });
    }
  }

  // 8. Specialized Clinical Forms (BLOOD_FILM, BODY_FLUID, STONE_ANALYSIS, COAG_PROFILE, OGTT_CURVE)
  if (shouldRenderSpecializedClinical) {
    for (const spTest of specializedClinicalTests) {
      const formType = detectFormType(spTest);
      if (!formType) continue;
      if (
        sec !== 'all' &&
        sec !== 'specialized' &&
        sec !== formType.toLowerCase() &&
        !(sec === 'hvs' && formType === 'HVS_SWAB')
      ) {
        continue;
      }

      let data: Record<string, any> = {};
      const rawVal = spTest.resultValue ? String(spTest.resultValue).trim() : '';
      if (rawVal.startsWith('{')) {
        try {
          data = JSON.parse(rawVal) || {};
        } catch {
          data = { notes: rawVal };
        }
      } else if (rawVal) {
        data = { notes: rawVal };
      }

      const pick = (...keys: string[]): string => {
        for (const k of keys) {
          if (data[k] !== undefined && data[k] !== null && String(data[k]).trim() !== '') {
            return toEnglishDigits(String(data[k]).trim());
          }
        }
        return '';
      };

      const testTitle = escapeHtml(getReportEnglishTestName(spTest.test || spTest));

      if (formType === 'BLOOD_FILM') {
        // AUD-39: Never fabricate normal peripheral smear findings when fields are blank
        const bfFieldFlags = extractClinicalFieldFlags(data);
        const rbcMorph = pick('rbcMorphology', 'rbc', 'redBloodCells');
        const wbcMorph = pick('wbcMorphology', 'wbc', 'whiteBloodCells');
        const pltMorph = pick('plateletsMorphology', 'plateletMorphology', 'platelets', 'pltMorphology', 'plt');
        const parasites = pick('parasites', 'bloodParasites', 'hemoparasites');
        const impression = pick('diagnosticImpression', 'impression', 'conclusion', 'diagnosis');
        const recommendation = pick('recommendation', 'recommendations', 'notes', 'comment');

        const morphSections = [
          { key: 'rbcMorphology' as const, title: 'RED BLOOD CELLS (ERYTHROCYTES) MORPHOLOGY', code: 'RBCs', value: rbcMorph, accent: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
          { key: 'wbcMorphology' as const, title: 'WHITE BLOOD CELLS (LEUKOCYTES) MORPHOLOGY', code: 'WBCs', value: wbcMorph, accent: '#0284c7', bg: '#f0f9ff', border: '#bae6fd' },
          { key: 'plateletsMorphology' as const, title: 'PLATELETS (THROMBOCYTES) MORPHOLOGY', code: 'PLTs', value: pltMorph, accent: '#d97706', bg: '#fffbeb', border: '#fde68a' },
          { key: 'parasites' as const, title: 'BLOOD PARASITES / HEMOPARASITES SCREEN', code: 'PARASITES', value: parasites, accent: '#059669', bg: '#ecfdf5', border: '#a7f3d0' },
        ]
          .filter(secItem => Boolean(secItem.value))
          .map(secItem => {
            const evalRes = evaluateBloodFilmSection(secItem.key, secItem.value, bfFieldFlags);
            return {
              ...secItem,
              isAbnormal: evalRes.isAbnormal,
              valColor: evalRes.isAbnormal ? '#dc2626' : '#0f172a',
              cardBorder: evalRes.isAbnormal ? '#fca5a5' : secItem.border,
              cardAccent: evalRes.isAbnormal ? '#dc2626' : secItem.accent,
            };
          });

        const bfCardGap = scaleSpecialPx(10);
        const bfCardPad = scaleSpecialPad(10, 14);
        const bfValueLh = scaleSpecialLineHeight(1.5);
        const bfCardBlocks: Array<{ html: string; estHeightPx: number }> =
          morphSections.length > 0
            ? morphSections.map(secItem => {
                const linesEst = Math.max(1, Math.ceil(secItem.value.length / (isA5 ? 48 : 74)));
                return {
                  estHeightPx:
                    (20 + 10) * specialFormLineScale +
                    (specialFormFontSize - 1) * 1.3 +
                    linesEst * specialFormFontSize * bfValueLh +
                    10,
                  html: `
                    <div style="border: 1px solid ${secItem.cardBorder}; border-left: 4px solid ${secItem.cardAccent}; border-radius: 6px; background: #ffffff; padding: ${bfCardPad}; box-shadow: 0 1px 2px rgba(0,0,0,0.02);">
                      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: ${scaleSpecialPx(4)};">
                        <span style="font-size: ${specialFormFontSize - 1}px; font-weight: 900; color: ${secItem.cardAccent}; letter-spacing: 0.4px;">${secItem.title}</span>
                        <span style="font-size: 9.5px; font-weight: 800; background: ${secItem.isAbnormal ? '#fef2f2' : secItem.bg}; color: ${secItem.cardAccent}; padding: 1px 7px; border-radius: 4px;">${secItem.code}</span>
                      </div>
                      <div style="font-size: ${specialFormFontSize}px; color: ${secItem.valColor}; line-height: ${bfValueLh}; font-weight: ${secItem.isAbnormal ? 800 : 600};">${escapeHtml(secItem.value)}</div>
                    </div>
                  `,
                };
              })
            : [
                {
                  estHeightPx: 46,
                  html: '<div style="padding: 12px; color: #64748b; border: 1px solid #e2e8f0; border-radius: 6px;">No microscopic findings recorded.</div>',
                },
              ];

        const bfNoteBlock =
          impression || recommendation
            ? {
                estHeightPx: 46 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight * (impression && recommendation ? 2 : 1),
                html: `
                  <div style="margin-top: ${scaleSpecialPx(12)}; background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid #991b1b; border-radius: 6px; padding: ${scaleSpecialPad(8, 12)}; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle} color: #1e293b;">
                    ${impression ? `<div style="margin-bottom: ${recommendation ? scaleSpecialPx(6) : '0'};"><strong style="color: #7f1d1d;">Diagnostic Impression:</strong> <span>${escapeHtml(impression)}</span></div>` : ''}
                    ${recommendation ? `<div><strong style="color: #0f172a;">Recommendation &amp; Comments:</strong> <span>${escapeHtml(recommendation)}</span></div>` : ''}
                  </div>
                `,
              }
            : null;

        const bfAvailablePx = computeSpecialAvailableBodyPx(345, 300);
        const bfTotalEstPx =
          bfCardBlocks.reduce((s, b) => s + b.estHeightPx, 0) + (bfNoteBlock ? bfNoteBlock.estHeightPx : 0);
        const bfPageChunks: Array<{ cards: string[]; showNote: boolean }> = [];
        if (bfTotalEstPx <= bfAvailablePx || (specialFormLineSpacingPct <= 100 && specialFormFontSize <= 14)) {
          bfPageChunks.push({ cards: bfCardBlocks.map(b => b.html), showNote: Boolean(bfNoteBlock) });
        } else {
          let curCards: string[] = [];
          let curH = 0;
          for (const blk of bfCardBlocks) {
            if (curCards.length > 0 && curH + blk.estHeightPx > bfAvailablePx) {
              bfPageChunks.push({ cards: curCards, showNote: false });
              curCards = [];
              curH = 0;
            }
            curCards.push(blk.html);
            curH += blk.estHeightPx;
          }
          if (bfNoteBlock && curCards.length > 0 && curH + bfNoteBlock.estHeightPx > bfAvailablePx) {
            bfPageChunks.push({ cards: curCards, showNote: false });
            bfPageChunks.push({ cards: [], showNote: true });
          } else {
            bfPageChunks.push({ cards: curCards, showNote: Boolean(bfNoteBlock) });
          }
        }

        bfPageChunks.forEach((chunk, chunkIdx) => {
          renderedPages.push(`
          <div class="${containerClass}${renderedPages.length > 0 ? ' page-break' : ''}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: 8px;">
                <div style="background: linear-gradient(135deg, #7f1d1d 0%, #b91c1c 100%); color: #ffffff; padding: 10px 16px; border-radius: 8px; margin-bottom: ${scaleSpecialPx(14)}; display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: ${specialFormFontSize + 2}px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase;">PERIPHERAL BLOOD SMEAR &amp; MORPHOLOGY REPORT</div>
                    <div style="font-size: 11px; opacity: 0.9;">${bfPageChunks.length > 1 ? `Page ${chunkIdx + 1} of ${bfPageChunks.length} • ` : ''}Microscopic Hematology Consultative Evaluation • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.2); padding: 3px 10px; border-radius: 6px; font-size: 10px; font-weight: 800;">LEISHMAN / WRIGHT STAIN</span>
                </div>

                ${chunk.cards.length > 0 ? `<div style="display: flex; flex-direction: column; gap: ${bfCardGap};">${chunk.cards.join('')}</div>` : ''}

                ${chunk.showNote && bfNoteBlock ? bfNoteBlock.html : ''}
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
        });
      } else if (formType === 'BODY_FLUID') {
        const bfFieldFlags = extractClinicalFieldFlags(data);
        const fluidType = pick('fluidType', 'specimenType', 'sampleType') || 'Serous / Body Fluid';
        // AUD-36: CSF protein/albumin is in mg/dL (normal 15-45 mg/dL), NOT g/dL (1000x clinical unit error)
        const isCsfSpecimen = /csf|cerebrospinal/i.test(fluidType) || /csf|cerebrospinal/i.test(testTitle);
        const proteinUnit = pick('proteinUnit') || (isCsfSpecimen ? 'mg/dL' : 'g/dL');
        const albuminUnit = pick('albuminUnit') || (isCsfSpecimen ? 'mg/dL' : 'g/dL');
        const bfEvalCtx = { fluidType: isCsfSpecimen ? 'CSF' : fluidType, proteinUnit, fieldFlags: bfFieldFlags };
        const formatBodyFluidValHtml = (fieldKey: string, val: string, unit: string) => {
          const ev = evaluateBodyFluidParameter(fieldKey, val, bfEvalCtx);
          const col = ev.isAbnormal ? ev.color : '#0f172a';
          const fw = ev.isAbnormal ? 900 : 800;
          const arrowHtml = ev.isAbnormal && ev.arrow
            ? ` <strong style="color:${ev.color};font-weight:900;margin-left:2px;font-family:Arial,sans-serif;">${ev.arrow}</strong>`
            : '';
          const unitHtml = unit && val && val !== '-' ? ` <span style="font-size:${Math.max(11, specialFormFontSize - 1)}px;color:#0f172a;font-weight:${unitFontWeight === 'bold' ? 800 : 700};">${escapeHtml(unit)}</span>` : '';
          return `<span style="font-weight:${fw};color:${col};">${escapeHtml(val || '-')}${arrowHtml}</span>${unitHtml}`;
        };
        // AUD-39: Never fabricate normal defaults ("Negative for AFB", "No organisms seen", "Clear", etc.)
        const physRows = [
          { key: 'volume', label: 'Volume', val: pick('volume') || '-', unit: 'mL' },
          { key: 'color', label: 'Color', val: pick('color') || '-', unit: '' },
          { key: 'appearance', label: 'Appearance', val: pick('appearance', 'turbidity') || '-', unit: '' },
          { key: 'coagulum', label: 'Coagulum / Clot', val: pick('coagulum', 'clot') || '-', unit: '' },
          { key: 'viscosity', label: 'Viscosity', val: pick('viscosity') || '-', unit: '' },
          { key: 'specificGravity', label: 'Specific Gravity', val: pick('specificGravity', 'sg') || '-', unit: '' },
        ];
        const chemRows = [
          { key: 'protein', label: 'Total Protein', val: pick('protein', 'totalProtein') || '-', unit: proteinUnit },
          { key: 'glucose', label: 'Fluid Glucose', val: pick('glucose') || '-', unit: 'mg/dL' },
          { key: 'ldh', label: 'Fluid LDH', val: pick('ldh') || '-', unit: 'U/L' },
          { key: 'albumin', label: 'Fluid Albumin', val: pick('albumin') || '-', unit: albuminUnit },
          { key: 'globulin', label: 'Rivalta / Pandy Test', val: pick('globulin', 'rivalta', 'pandy', 'globulinTest') || '-', unit: '' },
          { key: 'ada', label: 'ADA (Adenosine Deaminase)', val: pick('ada', 'adenosineDeaminase') || '-', unit: 'U/L' },
        ];
        const microRows = [
          { key: 'wbcCount', label: 'Total WBC Count', val: pick('totalWbc', 'wbcCount', 'wbc') || '-', unit: 'cells/µL' },
          { key: 'neutrophils', label: 'Neutrophils (Polymorphs)', val: pick('neutrophils', 'polymorphs') || '-', unit: '%' },
          { key: 'lymphocytes', label: 'Lymphocytes (Mononuclears)', val: pick('lymphocytes', 'mononuclears') || '-', unit: '%' },
          { key: 'rbcCount', label: 'RBC Count', val: pick('rbcCount', 'rbc') || '-', unit: 'cells/µL' },
          { key: 'gramStain', label: 'Gram Stain', val: pick('gramStain') || '-', unit: '' },
          { key: 'znStain', label: 'Ziehl-Neelsen (AFB) Stain', val: pick('znStain', 'afbStain') || '-', unit: '' },
          { key: 'crystals', label: 'Crystals / Cytology', val: pick('crystals', 'cytology') || '-', unit: '' },
        ];
        const impression = pick('impression', 'classification', 'notes', 'comment');

        const bfSecHeadPad = scaleSpecialPad(6, 12);
        const bfPhysCellPad = scaleSpecialPad(5, 10);
        const bfMicroCellPad = scaleSpecialPad(6, 12);
        const bfTopGridHtml = `
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: ${scaleSpecialPx(12)};">
                  <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                    <div style="background: #0284c7; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: ${bfSecHeadPad};${specialFormLineHeightStyle}">1. PHYSICAL EXAMINATION</div>
                    <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle}">
                      <tbody>
                        ${physRows.map((r, i) => `
                          <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                            <td style="padding: ${bfPhysCellPad}; font-weight: 700; color: #0f172a;">${escapeHtml(r.label)}</td>
                            <td style="padding: ${bfPhysCellPad}; text-align: right;">${formatBodyFluidValHtml(r.key, r.val, r.unit)}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>

                  <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                    <div style="background: #0d9488; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: ${bfSecHeadPad};${specialFormLineHeightStyle}">2. BIOCHEMICAL EXAMINATION</div>
                    <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle}">
                      <tbody>
                        ${chemRows.map((r, i) => `
                          <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                            <td style="padding: ${bfPhysCellPad}; font-weight: 700; color: #0f172a;">${escapeHtml(r.label)}</td>
                            <td style="padding: ${bfPhysCellPad}; text-align: right;">${formatBodyFluidValHtml(r.key, r.val, r.unit)}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>
                </div>`;
        const bfMicroBoxHtml = `
                <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                  <div style="background: #1e293b; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: ${bfSecHeadPad};${specialFormLineHeightStyle}">3. MICROSCOPIC, CELL DIFFERENTIAL &amp; MICROBIOLOGICAL STAIN</div>
                  <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle}">
                    <tbody>
                      ${microRows.map((r, i) => `
                        <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                          <td style="padding: ${bfMicroCellPad}; font-weight: 700; color: #0f172a; width: 45%;">${escapeHtml(r.label)}</td>
                          <td style="padding: ${bfMicroCellPad};">${formatBodyFluidValHtml(r.key, r.val, r.unit)}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>`;
        const bfImpressionHtml = impression
          ? `
                  <div style="margin-top: ${scaleSpecialPx(12)}; background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid #0369a1; border-radius: 6px; padding: ${scaleSpecialPad(8, 12)}; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle} color: #1e293b;">
                    <strong style="color: #0f172a;">Clinical Impression &amp; Remarks:</strong> <span>${escapeHtml(impression)}</span>
                  </div>
                `
          : '';

        const bfAvailablePx = computeSpecialAvailableBodyPx(350, 295);
        const bfTopEstPx = 6 * (10 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight * (isA5 ? 1.25 : 1) + 2) + 52 * specialFormLineScale;
        const bfMicroEstPx = 7 * (12 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight * (isA5 ? 1.35 : 1) + 2) + 50 * specialFormLineScale;
        const bfImpEstPx = impression ? 54 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight : 0;
        const splitBodyFluidPages =
          (specialFormLineSpacingPct > 100 || (isA5 && specialFormFontSize > 14)) &&
          bfTopEstPx + bfMicroEstPx + bfImpEstPx > bfAvailablePx;

        const bfPageBodies = splitBodyFluidPages
          ? bfImpressionHtml && bfMicroEstPx + bfImpEstPx > bfAvailablePx
            ? [bfTopGridHtml, bfMicroBoxHtml, bfImpressionHtml]
            : [bfTopGridHtml, `${bfMicroBoxHtml}${bfImpressionHtml}`]
          : [`${bfTopGridHtml}${bfMicroBoxHtml}${bfImpressionHtml}`];

        bfPageBodies.forEach((bodyHtml, chunkIdx) => {
          renderedPages.push(`
          <div class="${containerClass}${renderedPages.length > 0 ? ' page-break' : ''}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: 8px;">
                <div style="background: linear-gradient(135deg, #0f172a 0%, #0369a1 100%); color: #ffffff; padding: 10px 16px; border-radius: 8px; margin-bottom: ${scaleSpecialPx(14)}; display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: ${specialFormFontSize + 2}px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase;">BODY FLUID COMPREHENSIVE ANALYSIS REPORT</div>
                    <div style="font-size: 11px; opacity: 0.9;">${bfPageBodies.length > 1 ? `Page ${chunkIdx + 1} of ${bfPageBodies.length} • ` : ''}Physical, Biochemical &amp; Cytological Examination • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.22); padding: 4px 12px; border-radius: 6px; font-size: 11px; font-weight: 900;">SPECIMEN: ${escapeHtml(fluidType.toUpperCase())}</span>
                </div>

                ${bodyHtml}
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
        });
      } else if (formType === 'STONE_ANALYSIS') {
        const stoneWeightRaw = pick('weight', 'weightMg');
        // AUD-39: Never fabricate physical stone attributes when blank
        const physRows = [
          { label: 'Number of Calculi', val: pick('stoneCount', 'number', 'count') || '-' },
          { label: 'Dry Weight', val: stoneWeightRaw ? (/mg/i.test(stoneWeightRaw) ? stoneWeightRaw : `${stoneWeightRaw} mg`) : '-' },
          { label: 'Dimensions / Size', val: pick('size', 'dimensions') ? `${pick('size', 'dimensions')}` : '-' },
          { label: 'Macroscopic Color', val: pick('color') || '-' },
          { label: 'External Shape', val: pick('shape') || '-' },
          { label: 'Surface Texture', val: pick('surface') || '-' },
          { label: 'Consistency / Hardness', val: pick('consistency', 'hardness') || '-' },
        ];

        const compRows = [
          { name: 'Calcium Oxalate (Whewellite / Weddellite)', val: pick('calciumOxalate', 'caOxalate') },
          { name: 'Uric Acid / Urate', val: pick('uricAcid', 'urate') },
          { name: 'Calcium Phosphate (Carbonate Apatite / Brushite)', val: pick('calciumPhosphate', 'caPhosphate') },
          { name: 'Magnesium Ammonium Phosphate (Struvite)', val: pick('struvite', 'magnesiumAmmoniumPhosphate') },
          { name: 'Cystine', val: pick('cystine') },
          { name: 'Ammonium Acid Urate', val: pick('ammoniumUrate', 'ammonium') },
          { name: 'Calcium Carbonate', val: pick('carbonate', 'calciumCarbonate') },
        ];

        const primaryType = pick('primaryType', 'stoneType', 'dominantComponent');
        const impression = pick('impression', 'dietaryAdvice', 'notes', 'comment');

        const stoneSecHeadPad = scaleSpecialPad(6, 12);
        const stoneHeadPad = scaleSpecialPad(5, 10);
        const stoneCellPad = scaleSpecialPad(6, 10);
        const stonePhysBoxHtml = `
                  <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                    <div style="background: #92400e; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: ${stoneSecHeadPad};${specialFormLineHeightStyle}">1. MACROSCOPIC &amp; PHYSICAL PROPERTIES</div>
                    <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle}">
                      <tbody>
                        ${physRows.map((r, i) => `
                          <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#fffbeb' : '#ffffff'};">
                            <td style="padding: ${stoneCellPad}; font-weight: 700; color: #0f172a;">${escapeHtml(r.label)}</td>
                            <td style="padding: ${stoneCellPad}; font-weight: 800; color: #0f172a; text-align: right;">${escapeHtml(r.val)}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>`;
        const stoneChemBoxHtml = `
                  <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                    <div style="background: #0f172a; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: ${stoneSecHeadPad};${specialFormLineHeightStyle}">2. QUANTITATIVE CHEMICAL COMPOSITION</div>
                    <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle}">
                      <thead>
                        <tr style="background: #f1f5f9; border-bottom: 1px solid #cbd5e1; font-size: 10.5px; color: #0f172a; font-weight: 800;">
                          <th style="padding: ${stoneHeadPad}; text-align: left;">Constituent Compound</th>
                          <th style="padding: ${stoneHeadPad}; text-align: right;">Result / %</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${compRows.map((c, i) => {
                          const rawC = c.val || '-';
                          const numPct = rawC === '-' ? NaN : parseFloat(rawC.replace(/[^0-9.]/g, ''));
                          const isPos = (!isNaN(numPct) && numPct > 0) || /positive|\+|present/i.test(rawC);
                          return `
                            <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                              <td style="padding: ${stoneCellPad}; font-weight: 700; color: #1e293b;">${escapeHtml(c.name)}</td>
                              <td style="padding: ${stoneCellPad}; font-weight: 900; color: ${isPos ? '#b45309' : '#0f172a'}; text-align: right;">
                                ${escapeHtml(!isNaN(numPct) && !rawC.includes('%') ? `${rawC}%` : rawC)}
                              </td>
                            </tr>
                          `;
                        }).join('')}
                      </tbody>
                    </table>
                  </div>`;
        const stoneGridHtml = `
                <div style="display: grid; grid-template-columns: 1fr 1.3fr; gap: 14px;">
                  ${stonePhysBoxHtml}
                  ${stoneChemBoxHtml}
                </div>`;
        const stoneNoteHtml =
          primaryType || impression
            ? `
                  <div style="margin-top: ${scaleSpecialPx(12)}; background: #fffbeb; border: 1px solid #fde68a; border-left: 3.5px solid #b45309; border-radius: 6px; padding: ${scaleSpecialPad(8, 12)}; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle} color: #1e293b;">
                    ${primaryType ? `<div style="margin-bottom: ${impression ? scaleSpecialPx(6) : '0'};"><strong style="color: #92400e;">Primary Calculus Type:</strong> <span>${escapeHtml(primaryType)}</span></div>` : ''}
                    ${impression ? `<div><strong style="color: #0f172a;">Clinical Impression &amp; Advice:</strong> <span>${escapeHtml(impression)}</span></div>` : ''}
                  </div>
                `
            : '';

        const stoneAvailablePx = computeSpecialAvailableBodyPx(345, 295);
        const stoneGridEstPx = 7 * (12 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight * (isA5 ? 1.85 : 1.15) + 2) + 72 * specialFormLineScale;
        const stoneNoteEstPx = stoneNoteHtml ? 54 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight : 0;
        const splitStoneSectionsOnA5 =
          isA5 && (specialFormLineSpacingPct > 100 || specialFormFontSize > 14) && stoneGridEstPx > stoneAvailablePx;
        const splitStoneNote =
          !splitStoneSectionsOnA5 &&
          Boolean(stoneNoteHtml) &&
          (specialFormLineSpacingPct > 100 || (isA5 && specialFormFontSize > 14)) &&
          stoneGridEstPx + stoneNoteEstPx > stoneAvailablePx;
        const stonePageBodies = splitStoneSectionsOnA5
          ? stoneNoteHtml
            ? [stonePhysBoxHtml, stoneChemBoxHtml, stoneNoteHtml]
            : [stonePhysBoxHtml, stoneChemBoxHtml]
          : splitStoneNote
            ? [stoneGridHtml, stoneNoteHtml]
            : [`${stoneGridHtml}${stoneNoteHtml}`];

        stonePageBodies.forEach((bodyHtml, chunkIdx) => {
          renderedPages.push(`
          <div class="${containerClass}${renderedPages.length > 0 ? ' page-break' : ''}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: 8px;">
                <div style="background: linear-gradient(135deg, #78350f 0%, #d97706 100%); color: #ffffff; padding: 10px 16px; border-radius: 8px; margin-bottom: ${scaleSpecialPx(14)}; display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: ${specialFormFontSize + 2}px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase;">URINARY / RENAL CALCULUS (STONE) ANALYSIS</div>
                    <div style="font-size: 11px; opacity: 0.92;">${stonePageBodies.length > 1 ? `Page ${chunkIdx + 1} of ${stonePageBodies.length} • ` : ''}Morphological &amp; Quantitative Chemical Composition • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.22); padding: 4px 10px; border-radius: 6px; font-size: 10.5px; font-weight: 800;">CHEMICAL / FTIR ANALYSIS</span>
                </div>

                ${bodyHtml}
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
        });
      } else if (formType === 'COAG_PROFILE') {
        const ptControl = pick('ptControl', 'controlPt') || '12.0';
        const resolvedCoagDefs = resolveCoagEffectiveRanges(settings, ptControl);
        const coagDefByKey = new Map(resolvedCoagDefs.map((d) => [d.key, d]));
        const coagValByKey: Record<string, string> = {
          pt: pick('ptPatient', 'pt', 'prothrombinTime'),
          inr: pick('inr'),
          aptt: pick('apttPatient', 'aptt', 'ptt'),
          fibrinogen: pick('fibrinogen'),
          dDimer: pick('dDimer', 'ddimer'),
          bleedingTime: pick('bleedingTime', 'bt'),
          clottingTime: pick('clottingTime', 'ct'),
          platelets: pick('platelets', 'plt'),
        };
        const rawTherapy = pick('anticoagulantTherapy', 'therapy');
        const sampleCtxForCoag = parseSampleClinicalContext(
          (sample as any).clinicalContextJson ?? (sample as any).clinicalContext
        );
        const effectiveAnticoagCode =
          rawTherapy === 'WARFARIN_STANDARD' || rawTherapy === 'MECHANICAL_VALVE' || rawTherapy === 'NONE'
            ? rawTherapy
            : sampleCtxForCoag?.anticoagulantTherapy || null;
        const therapy =
          effectiveAnticoagCode === 'WARFARIN_STANDARD'
            ? 'Warfarin Therapy (Target INR 2.0 – 3.0)'
            : effectiveAnticoagCode === 'MECHANICAL_VALVE'
              ? 'Mechanical Heart Valve (Target INR 2.5 – 3.5)'
              : effectiveAnticoagCode === 'NONE'
                ? ''
                : rawTherapy;

        const coagParams: Array<{
          name: string;
          val: string;
          unit: string;
          ref: string;
          low: number | null;
          high: number | null;
          highExclusive?: boolean;
        }> = ['pt', 'inr', 'aptt', 'fibrinogen', 'dDimer', 'bleedingTime', 'clottingTime', 'platelets']
          .map((k) => {
            const def = coagDefByKey.get(k)!;
            let effLow = def.low;
            let effHigh = def.high;
            let effRef = def.ref;
            if (k === 'inr' && effectiveAnticoagCode === 'WARFARIN_STANDARD') {
              effLow = 2.0;
              effHigh = 3.0;
              effRef = '2.0 - 3.0 (Therapeutic Warfarin)';
            } else if (k === 'inr' && effectiveAnticoagCode === 'MECHANICAL_VALVE') {
              effLow = 2.5;
              effHigh = 3.5;
              effRef = '2.5 - 3.5 (Mechanical Heart Valve)';
            }
            return {
              name: def.name,
              val: coagValByKey[k] || '',
              unit: def.unit,
              ref: effRef,
              low: effLow,
              high: effHigh,
              highExclusive: def.highExclusive,
            };
          })
          .filter(row => row.val !== '' || ['Prothrombin Time (PT)', 'International Normalized Ratio (INR)', 'Activated Partial Thromboplastin Time (aPTT)'].includes(row.name));

        const impression = pick('impression', 'notes', 'comment');

        const coagCellPad = scaleSpecialPad(8, 12);
        const coagRowItems = coagParams.map((r, i) => {
          // AUD-40: Operator-aware evaluation ("> 120" -> HIGH, D-Dimer >= 0.50 -> HIGH)
          const parsedCoag = parseClinicalNumericValue(r.val);
          const num = parsedCoag.value;
          const isHigh =
            num !== null &&
            r.high !== null &&
            (r.highExclusive
              ? parsedCoag.operator === '<'
                ? num > r.high
                : num >= r.high
              : parsedCoag.operator === '>'
                ? num >= r.high
                : num > r.high);
          const isLow =
            !isHigh &&
            num !== null &&
            r.low !== null &&
            (parsedCoag.operator === '<' ? num <= r.low : num < r.low);
          const isAbn = isHigh || isLow;
          const clr = isHigh ? '#dc2626' : isLow ? '#2563eb' : '#0f172a';
          const arrow = isHigh ? ' ↑' : isLow ? ' ↓' : '';
          return `
            <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
              <td style="padding: ${coagCellPad}; font-weight: 700; color: #0f172a;">${escapeHtml(r.name)}</td>
              <td style="padding: ${coagCellPad}; text-align: center; font-weight: ${isAbn ? 900 : 700}; color: ${clr};">
                ${escapeHtml(r.val || '-')}${arrow ? `<strong style="margin-left:3px;">${arrow}</strong>` : ''}
              </td>
              <td style="padding: ${coagCellPad}; text-align: center; color: #0f172a; font-weight: ${unitFontWeight === 'bold' ? 800 : 700}; font-size: ${specialFormFontSize}px;">${escapeHtml(r.unit)}</td>
              <td style="padding: ${coagCellPad}; color: #0f172a; font-weight: ${refRangeFontWeight === 'bold' ? 800 : 700}; font-size: ${specialFormFontSize}px;">${escapeHtml(r.ref)}</td>
            </tr>
          `;
        });

        const coagAvailablePx = computeSpecialAvailableBodyPx(350, 295);
        const coagEstRowPx =
          16 * specialFormLineScale +
          specialFormFontSize * specialFormBodyLineHeight * (isA5 ? 2.0 : 1.15) +
          4;
        const coagHeaderOverheadPx = (therapy ? 52 : 0) + 70 + 24 * specialFormLineScale;
        const coagNoteEstPx = impression ? 54 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight : 0;
        const coagChunks: string[][] = [];
        if (
          coagHeaderOverheadPx + coagRowItems.length * coagEstRowPx + coagNoteEstPx <= coagAvailablePx ||
          (specialFormLineSpacingPct <= 100 && specialFormFontSize <= 14)
        ) {
          coagChunks.push(coagRowItems);
        } else {
          const firstCap = Math.max(1, Math.floor((coagAvailablePx - coagHeaderOverheadPx) / coagEstRowPx));
          const nextCap = Math.max(2, Math.floor((coagAvailablePx - 80) / coagEstRowPx));
          coagChunks.push(coagRowItems.slice(0, firstCap));
          for (let idx = firstCap; idx < coagRowItems.length; idx += nextCap) {
            coagChunks.push(coagRowItems.slice(idx, idx + nextCap));
          }
        }

        coagChunks.forEach((chunkRows, chunkIdx) => {
          const isFirstCoag = chunkIdx === 0;
          const isLastCoag = chunkIdx === coagChunks.length - 1;
          renderedPages.push(`
          <div class="${containerClass}${renderedPages.length > 0 ? ' page-break' : ''}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: 8px;">
                <div style="background: linear-gradient(135deg, #1e1b4b 0%, #4338ca 100%); color: #ffffff; padding: 10px 16px; border-radius: 8px; margin-bottom: ${scaleSpecialPx(14)}; display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: ${specialFormFontSize + 2}px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase;">HEMOSTASIS &amp; COAGULATION PROFILE REPORT</div>
                    <div style="font-size: 11px; opacity: 0.9;">${coagChunks.length > 1 ? `Page ${chunkIdx + 1} of ${coagChunks.length} • ` : ''}Citrated Plasma Coagulation Cascade Evaluation • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.2); padding: 4px 10px; border-radius: 6px; font-size: 10.5px; font-weight: 800;">3.2% SODIUM CITRATE</span>
                </div>

                ${isFirstCoag && therapy ? `
                  <div style="margin-bottom: ${scaleSpecialPx(10)}; background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 6px; padding: ${scaleSpecialPad(6, 12)}; font-size: ${specialFormFontSize - 1}px;${specialFormLineHeightStyle} color: #312e81;">
                    <strong>Anticoagulant / Clinical Context:</strong> <span style="margin-left: 6px; font-weight: 700;">${escapeHtml(therapy)}</span>
                  </div>
                ` : ''}

                <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                  <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle}">
                    <thead>
                      <tr style="background: #1e293b; color: #ffffff;">
                        <th style="padding: ${coagCellPad}; text-align: left; width: 42%;">COAGULATION PARAMETER</th>
                        <th style="padding: ${coagCellPad}; text-align: center; width: 18%;">RESULT</th>
                        <th style="padding: ${coagCellPad}; text-align: center; width: 12%;">UNIT</th>
                        <th style="padding: ${coagCellPad}; text-align: left; width: 28%;">REFERENCE INTERVAL</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${chunkRows.join('')}
                    </tbody>
                  </table>
                </div>

                ${isLastCoag && impression ? `
                  <div style="margin-top: ${scaleSpecialPx(12)}; background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid #4338ca; border-radius: 6px; padding: ${scaleSpecialPad(8, 12)}; font-size: ${specialFormFontSize}px;${specialFormLineHeightStyle} color: #1e293b;">
                    <strong style="color: #1e1b4b;">Clinical Impression &amp; Remarks:</strong> <span>${escapeHtml(impression)}</span>
                  </div>
                ` : ''}
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
        });
      } else if (formType === 'OGTT_CURVE') {
        const rawProtocol = pick('protocol');
        const resolvedOgttDefs = resolveOgttEffectiveRanges(settings);
        const hasCustomOgtt = hasSpecializedRangeCustomization(settings, 'ogtt');
        const protocolDef = resolveOgttProtocolDefinition(rawProtocol || 'STANDARD_75G', resolvedOgttDefs, hasCustomOgtt);
        const glucoseLoad = pick('glucoseLoad', 'load') || protocolDef.loadDisplay;

        const cleanDip = (val: string) => {
          const s = String(val || '').trim();
          if (!s || /^no\s*sample$/i.test(s)) return '-';
          return s;
        };

        const rawPointSeeds: Array<{
          key: OgttTimepointKey;
          min: number;
          blood: string;
          urine: string;
          acetone: string;
        }> = [
          { key: '0', min: 0, blood: pick('fastingBlood', 'fasting', 'g0', 'glucose0', 'min0'), urine: cleanDip(pick('fastingUrine', 'urineFasting', 'u0', 'urine0')), acetone: cleanDip(pick('fastingAcetone', 'acetone0', 'ketone0')) },
          { key: '30', min: 30, blood: pick('hour05Blood', 'min30', 'g30', 'glucose30'), urine: cleanDip(pick('hour05Urine', 'urine30', 'u30')), acetone: cleanDip(pick('hour05Acetone', 'acetone30', 'ketone30')) },
          { key: '60', min: 60, blood: pick('hour1Blood', 'min60', 'g60', 'glucose60', '1hr'), urine: cleanDip(pick('hour1Urine', 'urine60', 'u60')), acetone: cleanDip(pick('hour1Acetone', 'acetone60', 'ketone60')) },
          { key: '90', min: 90, blood: pick('hour15Blood', 'min90', 'g90', 'glucose90'), urine: cleanDip(pick('hour15Urine', 'urine90', 'u90')), acetone: cleanDip(pick('hour15Acetone', 'acetone90', 'ketone90')) },
          { key: '120', min: 120, blood: pick('hour2Blood', 'min120', 'g120', 'glucose120', '2hr'), urine: cleanDip(pick('hour2Urine', 'urine120', 'u120')), acetone: cleanDip(pick('hour2Acetone', 'acetone120', 'ketone120')) },
          { key: '150', min: 150, blood: pick('hour25Blood', 'min150', 'g150', 'glucose150'), urine: cleanDip(pick('hour25Urine', 'urine150', 'u150')), acetone: cleanDip(pick('hour25Acetone', 'acetone150', 'ketone150')) },
          { key: '180', min: 180, blood: pick('hour3Blood', 'min180', 'g180', 'glucose180', '3hr'), urine: cleanDip(pick('hour3Urine', 'urine180', 'u180')), acetone: cleanDip(pick('hour3Acetone', 'acetone180', 'ketone180')) },
        ];
        const rawTimePoints: Array<{
          key: OgttTimepointKey;
          min: number;
          label: string;
          blood: string;
          urine: string;
          acetone: string;
          cutoff: number;
          highExclusive: boolean;
          lowCutoff: number;
          refText: string;
          requiredInProtocol: boolean;
        }> = rawPointSeeds.map((item) => {
          const def = protocolDef.points.find((p) => p.key === item.key)!;
          return {
            ...item,
            label: def.shortLabel,
            cutoff: def.highCutoff,
            highExclusive: def.highExclusive,
            lowCutoff: def.lowCutoff,
            refText: def.refText,
            requiredInProtocol: def.requiredInProtocol,
          };
        });

        const ogttReadingsForEval = Object.fromEntries(
          rawTimePoints.map((tp) => [
            tp.key,
            {
              blood: tp.blood,
              urineGlucose: tp.urine === '-' ? 'No Sample' : tp.urine,
              urineAcetone: tp.acetone === '-' ? 'No Sample' : tp.acetone,
            },
          ])
        ) as Record<OgttTimepointKey, { blood?: string; urineGlucose?: string; urineAcetone?: string }>;
        const ogttEvalSummary = evaluateOgttCurve(protocolDef, ogttReadingsForEval, sample.patient?.gender);

        const anyEnteredBlood = rawTimePoints.some((tp) => tp.blood !== '');
        const timePoints = rawTimePoints.filter(
          (tp) =>
            tp.blood !== '' ||
            isMeaningfulUrineEntry(tp.urine) ||
            isMeaningfulUrineEntry(tp.acetone) ||
            (!anyEnteredBlood && tp.requiredInProtocol) ||
            (protocolDef.id === 'STANDARD_75G' && !rawProtocol && (tp.key === '0' || tp.key === '60' || tp.key === '120'))
        );

        const showAcetoneCol = timePoints.some((tp) => isMeaningfulUrineEntry(tp.acetone));
        const showUrineGlucoseCol =
          timePoints.some((tp) => isMeaningfulUrineEntry(tp.urine)) || !showAcetoneCol;

        const plottedPoints = timePoints
          .map((tp, idx) => ({ ...tp, idx, numVal: parseClinicalNumericValue(tp.blood).value ?? NaN }))
          .filter(tp => !isNaN(tp.numVal));

        // Build SVG glycemic curve chart with dynamic protocol threshold lines + hypoglycemia 70 line
        const svgW = 540;
        const svgH = isA5 ? 78 : 170;
        const padL = 44;
        const padR = 24;
        const padT = isA5 ? 13 : 18;
        const padB = isA5 ? 17 : 28;
        const plotW = svgW - padL - padR;
        const plotH = svgH - padT - padB;
        const highestThresh = Math.max(200, ...protocolDef.curveThresholds.map((th) => th.value));
        const maxVal = Math.max(highestThresh + 30, ...plottedPoints.map(p => p.numVal + 20));
        const minVal = 40;
        const xForIdx = (i: number, total: number) => padL + (total <= 1 ? plotW / 2 : (i / (total - 1)) * plotW);
        const yForVal = (v: number) => padT + plotH - ((Math.max(minVal, Math.min(maxVal, v)) - minVal) / (maxVal - minVal)) * plotH;

        const ptsCoords = timePoints.map((tp, i) => {
          const nv = parseClinicalNumericValue(tp.blood).value;
          const ev = ogttEvalSummary.pointEvals[tp.key];
          return {
            x: xForIdx(i, timePoints.length),
            y: nv === null ? null : yForVal(nv),
            nv: nv ?? NaN,
            status: ev?.status || 'EMPTY',
            label: `${tp.min}m`,
          };
        });
        const validCoords = ptsCoords.filter(p => p.y !== null) as Array<{ x: number; y: number; nv: number; status: string; label: string }>;
        const polyPoints = validCoords.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const y70 = yForVal(70);

        const rawImpression = pick('interpretation', 'impression', 'classification');
        const rawComment = pick('comment', 'comments', 'notes');
        const impression = rawImpression || ogttEvalSummary.suggestedInterpretation;
        const commentText =
          rawComment && rawComment !== impression
            ? rawComment
            : (!rawComment && ogttEvalSummary.suggestedComment && ogttEvalSummary.suggestedComment !== impression
                ? ogttEvalSummary.suggestedComment
                : '');

        const ogttCellPad = scaleSpecialPad(7, 12);
        const ogttSubCellPad = isA5 ? scaleSpecialPad(6, 4) : ogttCellPad;
        const ogttHeadPad = isA5 ? scaleSpecialPad(4, 4) : ogttCellPad;
        const ogttTableLhStyle = isA5
          ? ` line-height: ${Math.max(1.06, Number((1.16 * specialFormLineScale).toFixed(2)))};`
          : specialFormLineHeightStyle;
        const ogttRowItems = timePoints.map((tp, i) => {
          const ev = ogttEvalSummary.pointEvals[tp.key];
          const isHigh = ev?.status === 'HIGH';
          const isLow = ev?.status === 'LOW';
          const valColor = isBwArrowsMode ? '#000000' : (isHigh ? '#dc2626' : isLow ? '#2563eb' : '#0f172a');
          const arrowHtmlOgtt = isHigh
            ? ` <strong style="color:${isBwArrowsMode ? '#000000' : '#dc2626'};">↑</strong>`
            : isLow
              ? ` <strong style="color:${isBwArrowsMode ? '#000000' : '#2563eb'};">↓</strong>`
              : '';
          const stateBadgeHtml =
            ev?.status === 'HIGH'
              ? `<span style="font-weight:800;color:${isBwArrowsMode ? '#000000' : '#dc2626'};">High ↑</span>`
              : ev?.status === 'LOW'
                ? `<span style="font-weight:800;color:${isBwArrowsMode ? '#000000' : '#2563eb'};">Low ↓</span>`
                : ev?.status === 'NORMAL'
                  ? `<span style="font-weight:700;color:${isBwArrowsMode ? '#000000' : '#059669'};">Normal</span>`
                  : `<span style="color:#64748b;">-</span>`;
          const urineColor = isBwArrowsMode
            ? '#000000'
            : tp.urine === '-'
              ? '#0f172a'
              : /pos|\+|trace/i.test(tp.urine)
                ? '#dc2626'
                : '#059669';
          const acetoneColor = isBwArrowsMode
            ? '#000000'
            : tp.acetone === '-'
              ? '#0f172a'
              : /pos|\+|trace/i.test(tp.acetone)
                ? '#dc2626'
                : '#059669';
          return `
            <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
              <td style="padding: ${ogttCellPad}; font-weight: 700; color: #0f172a; white-space: nowrap;">${escapeHtml(tp.label)}</td>
              <td style="padding: ${ogttSubCellPad}; text-align: center; font-weight: 900; color: ${valColor}; font-variant-numeric: tabular-nums;${isA5 ? ' white-space: nowrap;' : ''}">
                ${escapeHtml(tp.blood || '-')} ${tp.blood ? `<span style="font-size:${Math.max(10.5, specialFormFontSize - 1)}px;font-weight:${unitFontWeight === 'bold' ? 800 : 700};color:#0f172a;">mg/dL</span>` : ''}${arrowHtmlOgtt}
              </td>
              <td style="padding: ${ogttSubCellPad}; text-align: center; font-size: ${Math.max(10.5, specialFormFontSize - 1)}px; white-space: nowrap;">${stateBadgeHtml}</td>
              ${showUrineGlucoseCol ? `<td style="padding: ${ogttSubCellPad}; text-align: center; font-weight: 700; color: ${urineColor}; white-space: nowrap;">${escapeHtml(tp.urine)}</td>` : ''}
              ${showAcetoneCol ? `<td style="padding: ${ogttSubCellPad}; text-align: center; font-weight: 700; color: ${acetoneColor}; white-space: nowrap;">${escapeHtml(tp.acetone)}</td>` : ''}
              <td style="padding: ${ogttSubCellPad}; font-size: ${specialFormFontSize}px; font-weight: ${refRangeFontWeight === 'bold' ? 800 : 700}; color: #0f172a; font-variant-numeric: tabular-nums;">${escapeHtml(tp.refText)}</td>
            </tr>
          `;
        });
        const renderOgttTableBox = (rowsHtml: string) => `
                <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: ${scaleSpecialPx(isA5 ? 5 : 12)};">
                  <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;${ogttTableLhStyle}">
                    <thead>
                      <tr style="background: ${isBwArrowsMode ? '#111111' : '#0f172a'}; color: #ffffff;${isA5 ? ` font-size: ${Math.max(9.5, specialFormFontSize - 3)}px;` : ''}">
                        <th style="padding: ${ogttHeadPad}; text-align: left;">TIMEPOINT</th>
                        <th style="padding: ${ogttHeadPad}; text-align: center;">PLASMA GLUCOSE</th>
                        <th style="padding: ${ogttHeadPad}; text-align: center;">STATE</th>
                        ${showUrineGlucoseCol ? `<th style="padding: ${ogttHeadPad}; text-align: center;">URINE GLUCOSE</th>` : ''}
                        ${showAcetoneCol ? `<th style="padding: ${ogttHeadPad}; text-align: center;">URINE ACETONE</th>` : ''}
                        <th style="padding: ${ogttHeadPad}; text-align: left;">REFERENCE (${escapeHtml(protocolDef.shortBadge)})</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${rowsHtml}
                    </tbody>
                  </table>
                </div>`;
        const curveLegendText = protocolDef.curveThresholds
          .map((th) => `--- ${th.label}`)
          .join(' | ');
        const ogttCurveHtml = validCoords.length >= 2 ? `
                  <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: ${scaleSpecialPad(isA5 ? 4 : 10, isA5 ? 8 : 14)}; background: #ffffff; margin-bottom: ${scaleSpecialPx(isA5 ? 5 : 10)};">
                    <div style="font-size: ${isA5 ? '9.5px' : '11px'}; font-weight: 900; color: #0f172a; margin-bottom: ${isA5 ? '3px' : '6px'}; display: flex; justify-content: space-between; align-items: baseline; gap: 6px; flex-wrap: wrap;">
                      <span>GLYCEMIC RESPONSE CURVE (PLASMA GLUCOSE mg/dL vs. TIME)</span>
                      <span style="color: ${isBwArrowsMode ? '#000000' : '#dc2626'}; font-size: ${isA5 ? '8.5px' : '10px'}; white-space: nowrap;">${escapeHtml(curveLegendText)}</span>
                    </div>
                    <svg width="100%" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}" style="display: block; background: ${isBwArrowsMode ? '#ffffff' : '#f8fafc'}; border: 1px solid #e2e8f0; border-radius: 6px;">
                      <!-- Hypoglycemia 70 mg/dL floor -->
                      <line x1="${padL}" y1="${y70.toFixed(1)}" x2="${svgW - padR}" y2="${y70.toFixed(1)}" stroke="${isBwArrowsMode ? '#666666' : '#60a5fa'}" stroke-width="1" stroke-dasharray="3,3" />
                      <text x="${padL - 6}" y="${(y70 + 3).toFixed(1)}" font-size="8.5" font-weight="700" fill="${isBwArrowsMode ? '#000000' : '#2563eb'}" text-anchor="end">70</text>
                      <!-- Dynamic Protocol Threshold lines -->
                      ${protocolDef.curveThresholds
                        .map((th) => {
                          const yPos = yForVal(th.value);
                          const clr = isBwArrowsMode ? '#000000' : th.color;
                          return `
                            <line x1="${padL}" y1="${yPos.toFixed(1)}" x2="${svgW - padR}" y2="${yPos.toFixed(1)}" stroke="${clr}" stroke-width="1.2" stroke-dasharray="4,4" />
                            <text x="${padL - 6}" y="${(yPos + 3).toFixed(1)}" font-size="9" font-weight="700" fill="${clr}" text-anchor="end">${th.value}</text>
                          `;
                        })
                        .join('')}
                      <!-- Axes -->
                      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${svgH - padB}" stroke="${isBwArrowsMode ? '#000000' : '#94a3b8'}" stroke-width="1.5" />
                      <line x1="${padL}" y1="${svgH - padB}" x2="${svgW - padR}" y2="${svgH - padB}" stroke="${isBwArrowsMode ? '#000000' : '#94a3b8'}" stroke-width="1.5" />
                      <!-- Curve line -->
                      <polyline fill="none" stroke="${isBwArrowsMode ? '#000000' : '#0d9488'}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" points="${polyPoints}" />
                      <!-- Data points -->
                      ${validCoords.map(pt => `
                        <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${isA5 ? '3.8' : '4.5'}" fill="${isBwArrowsMode ? '#000000' : (pt.status === 'HIGH' ? '#dc2626' : pt.status === 'LOW' ? '#2563eb' : '#0d9488')}" stroke="#ffffff" stroke-width="1.5" />
                        <text x="${pt.x.toFixed(1)}" y="${(pt.y - (isA5 ? 6 : 8)).toFixed(1)}" font-size="${isA5 ? '9.5' : '10'}" font-weight="800" fill="#0f172a" text-anchor="middle">${pt.nv}</text>
                        <text x="${pt.x.toFixed(1)}" y="${svgH - (isA5 ? 6 : 10)}" font-size="9.5" font-weight="800" fill="#0f172a" text-anchor="middle">${pt.label}</text>
                      `).join('')}
                    </svg>
                  </div>
                ` : '';
        const ogttImpressionHtml = (impression || commentText) ? `
                  <div style="margin-top: ${scaleSpecialPx(isA5 ? 5 : 10)}; background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid ${isBwArrowsMode ? '#000000' : '#0d9488'}; border-radius: 6px; padding: ${scaleSpecialPad(isA5 ? 4.5 : 8, isA5 ? 8 : 12)}; font-size: ${specialFormFontSize}px;${ogttTableLhStyle} color: #1e293b;">
                    ${impression ? `<div><strong style="color: ${isBwArrowsMode ? '#000000' : '#065f46'};">Clinical Interpretation:</strong> <span style="font-weight: 700;">${escapeHtml(impression)}</span></div>` : ''}
                    ${commentText ? `<div style="margin-top: ${impression ? '3px' : '0'}; font-size: ${Math.max(10, specialFormFontSize - 1)}px; color: #334155;"><strong>Comment / Criteria:</strong> ${escapeHtml(commentText)}</div>` : ''}
                  </div>
                ` : '';

        const ogttAvailablePx = computeSpecialAvailableBodyPx(350, 315);
        const ogttEstRowPx =
          14 * specialFormLineScale +
          specialFormFontSize * specialFormBodyLineHeight * (isA5 ? 2.25 : 1.15) +
          4;
        const ogttHeadPx = (isA5 ? 100 : 60) + 24 * specialFormLineScale;
        const ogttTableEstPx = ogttHeadPx + ogttRowItems.length * ogttEstRowPx;
        const ogttCurveEstPx = ogttCurveHtml ? svgH + 54 * specialFormLineScale : 0;
        const ogttImpEstPx = ogttImpressionHtml ? 54 * specialFormLineScale + specialFormFontSize * specialFormBodyLineHeight : 0;
        const ogttPageBodies: string[] = [];
        if (
          ogttTableEstPx + ogttCurveEstPx + ogttImpEstPx <= ogttAvailablePx ||
          (specialFormLineSpacingPct <= 100 && specialFormFontSize <= 14)
        ) {
          ogttPageBodies.push(`${renderOgttTableBox(ogttRowItems.join(''))}${ogttCurveHtml}${ogttImpressionHtml}`);
        } else if (ogttTableEstPx <= ogttAvailablePx) {
          ogttPageBodies.push(renderOgttTableBox(ogttRowItems.join('')));
          if (ogttCurveHtml || ogttImpressionHtml) {
            ogttPageBodies.push(`${ogttCurveHtml}${ogttImpressionHtml}`);
          }
        } else {
          const rowsPerPage = Math.max(1, Math.floor((ogttAvailablePx - ogttHeadPx) / ogttEstRowPx));
          for (let idx = 0; idx < ogttRowItems.length; idx += rowsPerPage) {
            ogttPageBodies.push(renderOgttTableBox(ogttRowItems.slice(idx, idx + rowsPerPage).join('')));
          }
          if (ogttCurveHtml || ogttImpressionHtml) {
            const lastIdx = ogttPageBodies.length - 1;
            const lastCount = ogttRowItems.length % rowsPerPage || rowsPerPage;
            const lastUsedPx = ogttHeadPx + lastCount * ogttEstRowPx;
            if (lastUsedPx + ogttCurveEstPx + ogttImpEstPx <= ogttAvailablePx) {
              ogttPageBodies[lastIdx] += `${ogttCurveHtml}${ogttImpressionHtml}`;
            } else {
              ogttPageBodies.push(`${ogttCurveHtml}${ogttImpressionHtml}`);
            }
          }
        }

        ogttPageBodies.forEach((bodyHtml, chunkIdx) => {
          renderedPages.push(`
          <div class="${containerClass}${renderedPages.length > 0 ? ' page-break' : ''}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: ${isA5 ? '2px' : '8px'};">
                <div style="background: ${isBwArrowsMode ? '#111111' : 'linear-gradient(135deg, #065f46 0%, #0d9488 100%)'}; color: #ffffff; padding: ${isA5 ? '4px 8px' : '10px 16px'}; border-radius: 8px; margin-bottom: ${scaleSpecialPx(isA5 ? 4 : 12)}; display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                  <div>
                    <div style="font-size: ${isA5 ? specialFormFontSize : specialFormFontSize + 2}px; font-weight: 900; letter-spacing: ${isA5 ? '0.3px' : '0.6px'}; text-transform: uppercase;">ORAL GLUCOSE TOLERANCE TEST (OGTT) &amp; GLYCEMIC CURVE</div>
                    <div style="font-size: ${isA5 ? '9.5px' : '11px'}; opacity: 0.92;">${ogttPageBodies.length > 1 ? `Page ${chunkIdx + 1} of ${ogttPageBodies.length} • ` : ''}${escapeHtml(protocolDef.titleEn)} • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.22); padding: ${isA5 ? '2px 7px' : '4px 10px'}; border-radius: 6px; font-size: ${isA5 ? '9.5px' : '10.5px'}; font-weight: 800; white-space: nowrap;">LOAD: ${escapeHtml(glucoseLoad.toUpperCase())}</span>
                </div>

                ${bodyHtml}
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
        });
      } else if (formType === 'HVS_SWAB') {
        const hvsFieldFlags = extractClinicalFieldFlags(data);
        const hvsNotes = pick('notes', 'comment', 'impression');
        const hasHvsAmendedBanner =
          Number(patientBoxParams?.reportVersion || (sample as any)?.reportVersion || 1) > 1;

        const formatHvsValHtml = (fieldKey: string, val: string) => {
          const ev = evaluateHvsSwabParameter(fieldKey, val, hvsFieldFlags);
          const col = ev.isAbnormal ? ev.color : '#0f172a';
          const fw = ev.isAbnormal ? 900 : 800;
          return `<span style="font-weight:${fw};color:${col};">${escapeHtml(val || '-')}</span>`;
        };

        const hvsIdealRanges = resolveHvsEffectiveRanges(settings);
        const macroRows = [
          { key: 'color', label: 'Color', val: pick('color') || '-', ideal: hvsIdealRanges.color || HVS_IDEAL_RANGES.color },
          { key: 'consistency', label: 'Consistency', val: pick('consistency') || '-', ideal: hvsIdealRanges.consistency || HVS_IDEAL_RANGES.consistency },
          { key: 'odor', label: 'Odor', val: pick('odor') || '-', ideal: hvsIdealRanges.odor || HVS_IDEAL_RANGES.odor },
          { key: 'amount', label: 'Amount', val: pick('amount', 'amunt') || '-', ideal: hvsIdealRanges.amount || HVS_IDEAL_RANGES.amount },
        ];
        const microRows = [
          { key: 'pusCells', label: 'PUS CELL (WBCs)', val: pick('pusCells', 'pusCell', 'wbc') || '-', ideal: hvsIdealRanges.pusCells || HVS_IDEAL_RANGES.pusCells },
          { key: 'rbcs', label: 'R.B.Cs', val: pick('rbcs', 'rbc') || '-', ideal: hvsIdealRanges.rbcs || HVS_IDEAL_RANGES.rbcs },
          { key: 'epithelialCells', label: 'Epithelial Cells', val: pick('epithelialCells', 'epithelial') || '-', ideal: hvsIdealRanges.epithelialCells || HVS_IDEAL_RANGES.epithelialCells },
          { key: 'clueCells', label: 'Clue Cells', val: pick('clueCells') || '-', ideal: hvsIdealRanges.clueCells || HVS_IDEAL_RANGES.clueCells },
          { key: 'yeastCells', label: 'Yeast Cells (Candida)', val: pick('yeastCells', 'candida', 'yeast') || '-', ideal: hvsIdealRanges.yeastCells || HVS_IDEAL_RANGES.yeastCells },
          { key: 'trichomonas', label: 'Trichomonas vaginalis (T.V)', val: pick('trichomonas', 'tv') || '-', ideal: hvsIdealRanges.trichomonas || HVS_IDEAL_RANGES.trichomonas },
          { key: 'bacterialFlora', label: 'Bacterial Flora', val: pick('bacterialFlora', 'flora') || '-', ideal: hvsIdealRanges.bacterialFlora || HVS_IDEAL_RANGES.bacterialFlora },
        ];
        const gramRows = [
          { key: 'gramPositive', label: 'Gram-Positive Cocci/Bacilli', val: pick('gramPositive') || '-', ideal: hvsIdealRanges.gramPositive || HVS_IDEAL_RANGES.gramPositive },
          { key: 'gramNegative', label: 'Gram-Negative Cocci/Bacilli', val: pick('gramNegative') || '-', ideal: hvsIdealRanges.gramNegative || HVS_IDEAL_RANGES.gramNegative },
          { key: 'gramClueCells', label: 'Clue Cells', val: pick('gramClueCells') || '-', ideal: hvsIdealRanges.gramClueCells || HVS_IDEAL_RANGES.gramClueCells },
          { key: 'gramCandida', label: 'Candida spp.', val: pick('gramCandida') || '-', ideal: hvsIdealRanges.gramCandida || HVS_IDEAL_RANGES.gramCandida },
        ];

        const hvsResolvedTpl = String(params.template || headerParams?.template || settings?.reportTemplate || 'CLASSIC');
        const hvsModernFooterActive = hasModernBottomFooterEnabled(settings, hvsResolvedTpl);
        const hvsIsArchTpl = isArchitecturalTemplate(settings?.headerStyle) || isArchitecturalTemplate(hvsResolvedTpl);
        const hvsEffContactPlace = String(settings?.contactPlacement || (hvsIsArchTpl ? 'footer' : 'header')).toLowerCase();
        const hvsEffOwnerPlace = String(settings?.ownerPlacement || 'header').toLowerCase();
        const hvsHasModernFooterOwner =
          hvsModernFooterActive &&
          headerParams.showDoctorInfo !== false &&
          (hvsEffOwnerPlace === 'footer' || hvsEffOwnerPlace === 'both') &&
          Boolean(
            (Array.isArray(headerParams.supervisors) && headerParams.supervisors.length > 0) ||
              headerParams.safeDocName ||
              headerParams.safeDocTitle
          );
        const hvsHasModernFooterContact =
          hvsModernFooterActive &&
          headerParams.showContactInfo !== false &&
          (hvsEffContactPlace === 'footer' || hvsEffContactPlace === 'both') &&
          Boolean(
            headerParams.safeAddress ||
              headerParams.safePhone ||
              settings?.whatsappNumber ||
              settings?.workingHours
          );
        const hvsSupervisorsList = Array.isArray(headerParams.supervisors)
          ? headerParams.supervisors.filter((o: any) => o?.name || o?.title)
          : [];
        const hvsSupervisorsInHeaderCount =
          headerParams.showDoctorInfo !== false && hvsEffOwnerPlace !== 'footer' && hvsEffOwnerPlace !== 'none'
            ? hvsSupervisorsList.length
            : 0;
        const hvsModernFooterOwnerCount = hvsHasModernFooterOwner
          ? hvsSupervisorsList.length > 0
            ? hvsSupervisorsList.length
            : 1
          : 0;
        const hvsHasLetterheadBg = Boolean(
          settings?.useLetterheadBackground && String(settings?.customLetterheadUrl || '').trim()
        );
        const hvsIsPreprintedMode = Boolean(
          !hvsHasLetterheadBg &&
            (headerParams?.isPreprinted ||
              settings?.headerMode === 'PREPRINTED' ||
              (!settings?.headerMode && settings?.letterheadMode === 'PREPRINTED') ||
              hvsResolvedTpl === 'PREPRINTED_STATIONERY')
        );
        const hvsQrEnabled = headerParams.qrEnabled !== false;
        const hvsQrPos = String(headerParams.qrPosition || settings?.qrCodePosition || 'HEADER').toUpperCase();
        const hvsBarcodeEnabled = headerParams.showBarcode ?? (settings?.showBarcode !== false);
        const hvsBarcodePos = String(headerParams.barcodePosition || settings?.barcodePosition || 'HEADER').toUpperCase();

        const hvsLayout = computeHvsAdaptiveLayout({
          isA5,
          topMarginMm: settings?.topMarginMm,
          bottomMarginMm: settings?.bottomMarginMm,
          leftMarginMm: settings?.leftMarginMm,
          rightMarginMm: settings?.rightMarginMm,
          hasAmendedBanner: hasHvsAmendedBanner,
          hasModernFooterOwner: hvsHasModernFooterOwner,
          hasModernFooterContact: hvsHasModernFooterContact,
          modernFooterOwnerCount: hvsModernFooterOwnerCount,
          headerPaddingY: Number.isFinite(Number(settings?.headerPaddingY)) ? Number(settings?.headerPaddingY) : undefined,
          supervisorsInHeaderCount: hvsSupervisorsInHeaderCount,
          logoWidthMm: Number.isFinite(Number(settings?.logoWidthMm)) ? Number(settings?.logoWidthMm) : undefined,
          isPreprinted: hvsIsPreprintedMode,
          hasLetterheadBg: hvsHasLetterheadBg,
          hasHeaderQrOrBarcode: (hvsQrEnabled && hvsQrPos === 'HEADER') || (hvsBarcodeEnabled && hvsBarcodePos === 'HEADER'),
          hasFooterQrOrBarcode: (hvsQrEnabled && hvsQrPos === 'FOOTER') || (hvsBarcodeEnabled && hvsBarcodePos === 'FOOTER'),
          hasPatientBoxBarcode: hvsBarcodeEnabled && hvsBarcodePos === 'PATIENT_BOX',
          showPatientBox: patientBoxParams?.showPatientBox !== false,
          patientLayout: settings?.patientLayout || patientBoxParams?.settings?.patientLayout || 'grid',
          showFooter: settings?.showFooter !== false,
          rows: [...macroRows, ...microRows, ...gramRows],
          notesText: hvsNotes,
          fontFamily: String(settings?.fontFamily || 'Tajawal'),
        });

        const scaleHvsPadStr = (padStr: string): string => {
          if (specialFormLineSpacingPct === 100) return padStr;
          const m = /^\s*(\d+(?:\.\d+)?)px\s+(.+)$/i.exec(padStr);
          if (!m) return padStr;
          const scaledV = Number((parseFloat(m[1]) * specialFormLineScale).toFixed(1));
          return `${scaledV}px ${m[2]}`;
        };
        const effHvsRowPad = scaleHvsPadStr(hvsLayout.rowPad);
        const effHvsHeadPad = scaleHvsPadStr(hvsLayout.headPad);
        const effHvsSecPad = scaleHvsPadStr(hvsLayout.secPad);
        const effHvsNotesPad = scaleHvsPadStr(hvsLayout.notesPad);
        const baseHvsLhNum = parseFloat(hvsLayout.lineHeight) || 1.22;
        const effHvsLineHeight =
          specialFormLineSpacingPct === 100
            ? hvsLayout.lineHeight
            : String(Math.max(1.06, Number((baseHvsLhNum * specialFormLineScale).toFixed(2))));

        const renderHvsSectionRows = (rows: Array<{ key: string; label: string; val: string; ideal: string }>) =>
          rows
            .map(
              (r, i) => `
              <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'}; page-break-inside: avoid;">
                <td style="padding: ${effHvsRowPad} !important; line-height: ${effHvsLineHeight} !important; font-size: ${hvsLayout.paramFontSize}px !important; font-weight: 800 !important; color: #0f172a; width: ${hvsLayout.colParamPct}%; overflow-wrap: break-word;">${escapeHtml(r.label)}</td>
                <td style="padding: ${effHvsRowPad} !important; line-height: ${effHvsLineHeight} !important; font-size: ${hvsLayout.resultFontSize}px !important; font-weight: 800 !important; text-align: center; width: ${hvsLayout.colResultPct}%; overflow-wrap: break-word;">${formatHvsValHtml(r.key, r.val)}</td>
                <td style="padding: ${effHvsRowPad} !important; line-height: ${effHvsLineHeight} !important; color: #0f172a; font-weight: ${refRangeFontWeight === 'bold' ? 800 : 700} !important; font-size: ${hvsLayout.idealFontSize}px !important; letter-spacing: ${isA5 ? '-0.1px' : '0'}; width: ${hvsLayout.colIdealPct}%; overflow-wrap: break-word;">${escapeHtml(r.ideal)}</td>
              </tr>
            `
            )
            .join('');

        const hvsBannerHtml = hvsLayout.bannerSingleLine
          ? `
                <div style="background: ${primaryCol}; color: #ffffff; padding: ${hvsLayout.bannerPad}; border-radius: ${hvsLayout.bannerRadius}; margin-bottom: ${hvsLayout.bannerMarginBottom}; display: flex; justify-content: space-between; align-items: center; gap: 8px; line-height: 1.15;">
                  <span style="font-size: ${hvsLayout.bannerTitleSize}px; font-weight: 900; letter-spacing: 0.35px; text-transform: uppercase; white-space: nowrap;">HIGH VAGINAL SWAB (H.V.SWAB) EXAMINATION</span>
                  <span style="background: rgba(255,255,255,0.22); padding: 2px 8px; border-radius: 5px; font-size: ${hvsLayout.bannerBadgeSize}px; font-weight: 800; white-space: nowrap;">H.V.SWAB</span>
                </div>
          `
          : `
                <div style="background: ${primaryCol}; color: #ffffff; padding: ${hvsLayout.bannerPad}; border-radius: ${hvsLayout.bannerRadius}; margin-bottom: ${hvsLayout.bannerMarginBottom}; display: flex; justify-content: space-between; align-items: center; gap: 10px;">
                  <div>
                    <div style="font-size: ${hvsLayout.bannerTitleSize}px; font-weight: 900; letter-spacing: 0.45px; text-transform: uppercase; line-height: 1.2;">HIGH VAGINAL SWAB (H.V.SWAB) EXAMINATION</div>
                    <div style="font-size: ${hvsLayout.bannerSubtitleSize}px; font-weight: 700; opacity: 0.94; line-height: 1.2; margin-top: 1px;">Macroscopic, Wet Mount (H.P.F) &amp; Gram Stain Examination</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.22); padding: ${isA5 ? '2.5px 8px' : '3.5px 11px'}; border-radius: 6px; font-size: ${hvsLayout.bannerBadgeSize}px; font-weight: 900; letter-spacing: 0.4px; white-space: nowrap;">H.V.SWAB</span>
                </div>
          `;

        const hvsSectionBlocks = [
          {
            rowCount: macroRows.length,
            html: `
                      <tr style="background: ${primaryCol}16; border-bottom: 1px solid #cbd5e1;">
                        <td colspan="3" style="padding: ${effHvsSecPad} !important; line-height: ${effHvsLineHeight} !important; text-align: left; font-weight: 900 !important; color: ${primaryCol}; font-size: ${hvsLayout.secFontSize}px !important; letter-spacing: 0.3px;">
                          1. MACROSCOPIC EXAMINATION (Appearance of Sample)
                        </td>
                      </tr>
                      ${renderHvsSectionRows(macroRows)}`,
          },
          {
            rowCount: microRows.length,
            html: `
                      <tr style="background: ${primaryCol}16; border-top: 1.5px solid #cbd5e1; border-bottom: 1px solid #cbd5e1;">
                        <td colspan="3" style="padding: ${effHvsSecPad} !important; line-height: ${effHvsLineHeight} !important; text-align: left; font-weight: 900 !important; color: ${primaryCol}; font-size: ${hvsLayout.secFontSize}px !important; letter-spacing: 0.3px;">
                          2. MICROSCOPIC EXAMINATION (Wet Mount) — H.P.F
                        </td>
                      </tr>
                      ${renderHvsSectionRows(microRows)}`,
          },
          {
            rowCount: gramRows.length,
            html: `
                      <tr style="background: ${primaryCol}16; border-top: 1.5px solid #cbd5e1; border-bottom: 1px solid #cbd5e1;">
                        <td colspan="3" style="padding: ${effHvsSecPad} !important; line-height: ${effHvsLineHeight} !important; text-align: left; font-weight: 900 !important; color: ${primaryCol}; font-size: ${hvsLayout.secFontSize}px !important; letter-spacing: 0.3px;">
                          3. GRAM STAIN EXAMINATION
                        </td>
                      </tr>
                      ${renderHvsSectionRows(gramRows)}`,
          },
        ];

        const effHvsEstPx = Math.round(hvsLayout.estimatedPx * specialFormLineScale);
        const hvsRowPadVNum = parseVerticalPaddingPx(effHvsRowPad);
        const hvsSecPadVNum = parseVerticalPaddingPx(effHvsSecPad);
        const hvsLhNum = parseFloat(effHvsLineHeight) || baseHvsLhNum;
        const hvsPerRowEstPx = hvsRowPadVNum * 2 + Math.max(hvsLayout.paramFontSize, hvsLayout.idealFontSize) * hvsLhNum * 1.15 + 2;
        const hvsPerSecEstPx = hvsSecPadVNum * 2 + hvsLayout.secFontSize * hvsLhNum + 3;
        const hvsBudgetPx = Math.max(200, hvsLayout.availablePx - (isA5 ? 70 : 88));

        const hvsPageChunks: string[][] = [];
        if (specialFormLineSpacingPct <= 100 || effHvsEstPx <= hvsLayout.availablePx) {
          hvsPageChunks.push(hvsSectionBlocks.map(b => b.html));
        } else {
          let curChunk: string[] = [];
          let curH = 0;
          for (const secBlk of hvsSectionBlocks) {
            const blkH = hvsPerSecEstPx + secBlk.rowCount * hvsPerRowEstPx;
            if (curChunk.length > 0 && curH + blkH > hvsBudgetPx) {
              hvsPageChunks.push(curChunk);
              curChunk = [];
              curH = 0;
            }
            curChunk.push(secBlk.html);
            curH += blkH;
          }
          if (curChunk.length > 0) hvsPageChunks.push(curChunk);
        }

        hvsPageChunks.forEach((chunkSections, chunkIdx) => {
          const isLastHvs = chunkIdx === hvsPageChunks.length - 1;
          renderedPages.push(`
          <div class="${containerClass}${renderedPages.length > 0 ? ' page-break' : ''}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div class="hvs-compact-sheet" data-hvs-tier="${hvsLayout.tier}" dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: ${hvsLayout.sheetMarginTop};">
                ${hvsBannerHtml}

                <div style="border: 1.5px solid #cbd5e1; border-radius: ${hvsLayout.tableRadius}; overflow: hidden; margin-bottom: 0;">
                  <table style="width: 100%; border-collapse: collapse; table-layout: fixed; font-size: ${hvsLayout.paramFontSize}px;">
                    <thead>
                      <tr style="background: #f1f5f9; border-bottom: 1.5px solid #cbd5e1; color: #0f172a;">
                        <th scope="col" style="padding: ${effHvsHeadPad} !important; line-height: ${effHvsLineHeight} !important; font-size: ${hvsLayout.headFontSize}px !important; text-align: left; font-weight: 900 !important; width: ${hvsLayout.colParamPct}%;">PARAMETER</th>
                        <th scope="col" style="padding: ${effHvsHeadPad} !important; line-height: ${effHvsLineHeight} !important; font-size: ${hvsLayout.headFontSize}px !important; text-align: center; font-weight: 900 !important; width: ${hvsLayout.colResultPct}%;">RESULT</th>
                        <th scope="col" style="padding: ${effHvsHeadPad} !important; line-height: ${effHvsLineHeight} !important; font-size: ${hvsLayout.headFontSize}px !important; text-align: left; font-weight: 900 !important; width: ${hvsLayout.colIdealPct}%;">IDEAL RANGES</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${chunkSections.join('')}
                    </tbody>
                  </table>
                </div>

                ${isLastHvs && hvsNotes ? `
                  <div style="margin-top: ${hvsLayout.notesMarginTop}; background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid ${primaryCol}; border-radius: ${hvsLayout.tableRadius}; padding: ${effHvsNotesPad}; font-size: ${hvsLayout.notesFontSize}px; font-weight: 700; line-height: ${effHvsLineHeight}; color: #0f172a;">
                    <strong style="color: #0f172a; font-weight: 900;">Clinical Remarks:</strong> <span>${escapeHtml(hvsNotes)}</span>
                  </div>
                ` : ''}
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
        });
      }
    }
  }

  // 9. Simple Custom Test Form Packs (`labryo.simple_test_form.v1` — e.g. Breast Discharge / Swabs)
  if (shouldRenderCustomSimpleForms) {
    for (const cfTest of customSimpleFormTests) {
      // Clinical Safety: NEVER render or fabricate an empty or notes-only custom simple form
      if (!hasEffectiveCustomSimpleFormResult(cfTest?.resultValue)) continue;
      const parsedRes = parseCustomSimpleFormResult(cfTest?.resultValue);
      if (!parsedRes) continue;
      const resolvedRecord = resolveCustomSimpleFormForTest(cfTest, settings);
      // Protect historical reports: always prioritize the frozen `_snapshot` embedded in saved results
      const effectiveDef = parsedRes._snapshot || resolvedRecord?.activeDefinition;
      if (!effectiveDef) continue;
      const bodyHtml = renderCustomSimpleFormBodyHtml({
        definition: effectiveDef,
        values: parsedRes.values,
        notes: parsedRes.notes,
        primaryColor: primaryCol,
        paperSize: isA5 ? 'A5' : 'A4',
        printColorMode: settings?.printColorMode === 'BW_ARROWS' ? 'BW_ARROWS' : 'COLOR',
        lineSpacingPct: specialFormLineSpacingPct,
        schemaVersion: parsedRes._schemaVersion || resolvedRecord?.localVersion,
      });

      renderedPages.push(`
        <div class="${containerClass}${renderedPages.length > 0 ? ' page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}
            ${bodyHtml}
          </div>
          <div class="report-footer-pinned">
            ${renderFooter(safeFooter, safeLabName)}
          </div>
        </div>
      `);
    }
  }

  // Fallback if empty
  if (renderedPages.length === 0) {
    renderedPages.push(`
      <div class="${containerClass}">
        ${renderWatermark()}
        <div class="report-main-content">
          ${renderPrintHeader(headerParams)}
          ${renderPatientMetaBox(patientBoxParams)}
          <div style="padding: 30px; text-align: center; color: #64748b; font-size: 13px;">
            No tests recorded for this sample.
          </div>
        </div>
        <div class="report-footer-pinned">
          ${renderFooter(safeFooter, safeLabName)}
        </div>
      </div>
    `);
  }

  return renderedPages;
}
