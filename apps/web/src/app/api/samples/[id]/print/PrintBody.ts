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
  computeHomaIrFromTestEntries,
  isHomaIrTest,
  formatClinicalAge,
  groupTests,
  CANONICAL_SPECIALTIES,
  CANONICAL_TEST_GROUPS,
  normalizeSectionToEnglish,
  isGenericReferenceRangeLabel,
  normalizeStandardRangeLabelToEnglish,
} from '@lab-manager/domain';
import { resolveReferenceRange } from '../../../../../lib/orderHelpers';
import {
  renderCbcTemplate,
  parseCbcData as parseCbcDataFromTemplates,
  ParsedCbc as ParsedCbcFromTemplates,
} from './cbc/CbcPrintTemplates';
import { renderSfaReportPages } from './sfa/SfaPrintTemplate';
import {
  evaluateGueEntry,
  formatGueMicroscopicHpf,
  parseGueDisplayMeta,
  type GueSection,
} from '../../../../../lib/gueEvaluation';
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
  let pathD = '';
  let color = '#2563eb';
  let title = 'WBC Histogram';
  let unit = '50 - 450 fL';

  if (type === 'WBC') {
    color = '#16a34a';
    title = 'WBC Histogram';
    unit = '30 - 300 fL';
    pathD = 'M 0,60 Q 20,58 35,22 Q 50,60 70,48 Q 85,42 100,52 Q 120,55 140,12 Q 165,15 185,58 L 200,60';
  } else if (type === 'RBC') {
    color = '#dc2626';
    title = 'RBC Histogram';
    unit = '25 - 250 fL';
    pathD = 'M 0,60 Q 30,60 60,55 Q 85,38 100,8 Q 115,38 140,55 Q 170,60 200,60';
  } else {
    color = '#d97706';
    title = 'PLT Histogram';
    unit = '2 - 30 fL';
    pathD = 'M 0,60 Q 15,58 30,10 Q 50,26 75,48 Q 120,58 200,60';
  }

  if (points && points.length > 5) {
    const maxVal = Math.max(...points, 1);
    const step = width / (points.length - 1);
    const coords = points.map((p, idx) => {
      const x = (idx * step).toFixed(1);
      const y = (height - 5 - (p / maxVal) * (height - 12)).toFixed(1);
      return `${idx === 0 ? 'M' : 'L'} ${x},${y}`;
    });
    pathD = coords.join(' ');
  }

  return `
    <div style="border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 8px; background: #ffffff; text-align: center; flex: 1;">
      <div style="font-size: 9.5px; font-weight: 800; color: #475569; margin-bottom: 2px; display: flex; justify-content: space-between;" dir="ltr">
        <span>${title}</span>
        <span style="color: #94a3b8; font-size: 8px;">${unit}</span>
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

export function renderClinicalFindingBadge(p: string, isPositive?: boolean, textColor = '#0f172a', badgeFontSize = 11.5): string {
  const colonIdx = p.indexOf(':');
  let innerHtml = '';
  if (colonIdx > 0) {
    const key = p.substring(0, colonIdx).trim();
    const val = p.substring(colonIdx + 1).trim();
    innerHtml = `<span style="color: #64748b; font-weight: 700; white-space: nowrap;">${escapeHtml(key)}:</span> <span style="color: ${isPositive ? '#dc2626' : textColor}; font-weight: 800; unicode-bidi: isolate; margin-left: 4px;">${escapeHtml(toEnglishDigits(val))}</span>`;
  } else {
    innerHtml = `<span style="color: ${isPositive ? '#dc2626' : textColor}; font-weight: 800; unicode-bidi: isolate;">${escapeHtml(toEnglishDigits(p))}</span>`;
  }

  const borderCol = isPositive ? '#fecaca' : '#e2e8f0';
  const bgCol = isPositive ? '#fef2f2' : '#f8fafc';
  return `<div style="background: ${bgCol}; border: 1px solid ${borderCol}; padding: 6px 10px; border-radius: 4px; font-size: ${badgeFontSize}px; text-align: left; direction: ltr; unicode-bidi: isolate; display: flex; align-items: center; justify-content: flex-start;">${innerHtml}</div>`;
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
    specialFormFontSize: rawSpecialFormFontSize,
  } = params;

  const isA5 = paperSize === 'A5';
  const testNameFontSize = isA5 ? Math.max(9.5, Math.round(rawTestNameFontSize * 0.85)) : rawTestNameFontSize;
  const resultValueFontSize = isA5 ? Math.max(9.5, Math.round(rawResultValueFontSize * 0.85)) : rawResultValueFontSize;
  const unitFontSize = isA5 ? Math.max(8.5, Math.round(rawUnitFontSize * 0.85)) : rawUnitFontSize;
  const refRangeFontSize = isA5 ? Math.max(8.5, Math.round(rawRefRangeFontSize * 0.85)) : rawRefRangeFontSize;
  const customCellPadding = isA5 ? '4px 6px' : rawCustomCellPadding;
  const baseSpecialFormFontSize = rawSpecialFormFontSize || Number(settings?.print_special_form_font_size) || Number(settings?.specialFormFontSize) || 13;
  const specialFormFontSize = isA5 ? Math.max(9.5, baseSpecialFormFontSize - 2) : baseSpecialFormFontSize;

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
          ['BLOOD_FILM', 'BODY_FLUID', 'STONE_ANALYSIS', 'COAG_PROFILE', 'OGTT_CURVE'].includes(parsed._formType)
        ) {
          return parsed._formType as SpecializedClinicalFormType;
        }
      } catch {}
    }
    return null;
  };
  const specializedClinicalTests = allTests.filter((t: any) => detectFormType(t) !== null);
  const generalTests = allTests.filter((t: any) => isGeneralTest(t) && detectFormType(t) === null);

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
      ['blood_film', 'body_fluid', 'stone_analysis', 'coag_profile', 'ogtt_curve'].includes(sec));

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
  const lipidUnit = normalizeLipidUnit(lipidTgSt?.test?.unit || lipidTcSt?.test?.unit || lipidHdlSt?.test?.unit || 'mg/dL');
  const lipidDirectLdl = (() => {
    const v = lipidLdlSt ? numOf(lipidLdlSt) : NaN;
    return isNaN(v) ? undefined : v;
  })();
  const lipidPanel = (() => {
    const tc = lipidTcSt ? numOf(lipidTcSt) : NaN;
    const hdl = lipidHdlSt ? numOf(lipidHdlSt) : NaN;
    const tg = lipidTgSt ? numOf(lipidTgSt) : NaN;
    try {
      return calculateLipidPanel(isNaN(tc) ? undefined : tc, isNaN(hdl) ? undefined : hdl, isNaN(tg) ? undefined : tg, lipidUnit, undefined);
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

  const homaPrintSummary = computeHomaIrFromTestEntries(allTests as any[]);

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
        } else if (isLdlHdlRatioRow && lipidPanel?.ldlHdlRatio.value !== null && lipidPanel?.ldlHdlRatio.value !== undefined) {
          effectiveValue = String(lipidPanel.ldlHdlRatio.value);
        } else if (isTcHdlRatioRow && lipidPanel?.tcHdlRatio.value !== null && lipidPanel?.tcHdlRatio.value !== undefined) {
          effectiveValue = String(lipidPanel.tcHdlRatio.value);
        } else if (isHomaIrTest(t) && homaPrintSummary.value !== null) {
          effectiveValue = homaPrintSummary.formattedValue;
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
        birthDate: sample.patient?.birthDate,
        targetDate: sample.createdAt,
      };

      const evalResult = classifyResultRange(effectiveValue, t.test || t, patientContext);
      const isAbnormal = evalResult.isAbnormal;
      const resColor = isAbnormal ? evalResult.color : textColor;
      const arrowHtml = isAbnormal
        ? ` <strong style="color: ${evalResult.color}; font-weight: 900; margin-left: 4px; font-family: Arial, sans-serif;">${evalResult.arrow}</strong>`
        : '';

      const baseName = t.__subtestName || getReportEnglishTestName(t.test || t);
      const testName = escapeHtml(baseName);
      const testUnit = escapeHtml(t.test?.unit || t.unit || '-');
      let testRef: string;
      const printScope = (settings as any).printRangeScope || 'ALL';
      const rRanges = t.test?.referenceRanges || [];
      const isTestUserEdited = Boolean(t.test?.isUserEdited || t.isUserEdited);
      const hasArabicChars = (s: string) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(s);

      const formatSingleRangeRowHtml = (r: any, isMatchedRow = false): string => {
        const isVerbatimRow = Boolean(r?.isUserEdited || isTestUserEdited);
        const effLow = r.low ?? r.min;
        const effHigh = r.high ?? r.max;
        const explicitText = r.text !== undefined && r.text !== null ? String(r.text).trim() : '';

        const rowHighlight = isMatchedRow && rRanges.length > 1
          ? 'background:rgba(2,132,199,0.08);border-radius:3px;padding:1px 4px;color:#0f172a;'
          : '';
        const matchDot = isMatchedRow && rRanges.length > 1
          ? '<span style="color:#0284c7;font-weight:900;margin-right:3px;">&#9656;</span>'
          : '';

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
            return `<div dir="${valDir}" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;${valDirCss}unicode-bidi:isolate;${rowHighlight}">${matchDot}<span style="font-weight:${isMatchedRow ? 800 : 600};">${escapeHtml(verbatimVal || '-')}</span></div>`;
          }
          const rowDir = hasArabicChars(displayLbl) || hasArabicChars(verbatimVal) ? 'auto' : 'ltr';
          const rowDirCss = rowDir === 'ltr' ? 'direction:ltr;' : '';
          return `<div style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;${rowDirCss}unicode-bidi:isolate;${rowHighlight}" dir="${rowDir}">${matchDot}<span style="font-weight:${isMatchedRow ? 800 : 700};">${escapeHtml(displayLbl)}:</span> <span dir="${valDir}" style="${valDirCss}unicode-bidi:isolate;display:inline-block;font-weight:${isMatchedRow ? 800 : 700};">${escapeHtml(verbatimVal || '-')}</span></div>`;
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
        if (!engLbl && rRanges.length > 1) {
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
          return `<div dir="ltr" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate;${rowHighlight}">${matchDot}<span style="font-weight:${isMatchedRow ? 800 : 600};">${escapeHtml(cleanVal || '-')}</span></div>`;
        }
        return `<div style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate;${rowHighlight}" dir="ltr">${matchDot}<span style="font-weight:${isMatchedRow ? 800 : 700};">${escapeHtml(engLbl)}:</span> <span dir="ltr" style="unicode-bidi:isolate;display:inline-block;font-weight:${isMatchedRow ? 800 : 700};">${escapeHtml(cleanVal || '-')}</span></div>`;
      };

      const resolved = resolveReferenceRange(
        t.test || t,
        sample.patient?.gender,
        sample.patient?.age,
        {
          birthDate: sample.patient?.birthDate,
          targetDate: sample.createdAt,
          resultValue: effectiveValue,
        },
        sample.createdAt,
        effectiveValue
      );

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
                return `<div dir="${pDir}" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;${pDirCss}unicode-bidi:isolate;${hl}">${dot}<span style="font-weight:${isMatchedLine ? 800 : 600};">${escapeHtml(part)}</span></div>`;
              })
              .join('');
          }
          const finalVerbatim = normalizedParts[0] || rawTrimmed;
          const lineDir = hasArabicChars(finalVerbatim) ? 'auto' : 'ltr';
          const lineDirCss = lineDir === 'ltr' ? 'direction:ltr;' : '';
          return `<div dir="${lineDir}" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;${lineDirCss}unicode-bidi:isolate;${hl}">${dot}<span style="font-weight:${isMatchedLine ? 800 : 600};">${escapeHtml(finalVerbatim)}</span></div>`;
        }
        const engLine = translateRefRangeToEnglish(lineStr);
        if (!engLine) return '';
        const colonIdx = engLine.indexOf(':');
        if (colonIdx > 0) {
          const lbl = engLine.substring(0, colonIdx).trim();
          const val = engLine.substring(colonIdx + 1).trim();
          return `<div style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate;${hl}" dir="ltr">${dot}<span style="font-weight:${isMatchedLine ? 800 : 700};">${escapeHtml(lbl)}:</span> <span dir="ltr" style="unicode-bidi:isolate;display:inline-block;font-weight:${isMatchedLine ? 800 : 700};">${escapeHtml(val)}</span></div>`;
        }
        return `<div dir="ltr" style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate;${hl}">${dot}<span style="font-weight:${isMatchedLine ? 800 : 600};">${escapeHtml(engLine)}</span></div>`;
      };

      if (printScope === 'APPLICABLE_ONLY') {
        if (resolved.matchedRange) {
          testRef = formatSingleRangeRowHtml(resolved.matchedRange, false);
        } else {
          const raw =
            (isTestUserEdited && t.test?.refRangeText && String(t.test.refRangeText).trim() !== ''
              ? t.test.refRangeText
              : resolved.rangeText) || '-';
          let segments = String(raw)
            .split(/\r?\n|\||;/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (segments.length < 2 && /\s+\/\s+/.test(String(raw))) {
            segments = String(raw).split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
          }
          if (segments.length > 1) {
            const pGender = String(sample.patient?.gender || '').toUpperCase();
            const matchedSeg = segments.find((seg) => {
              const segUpper = seg.toUpperCase();
              if (pGender === 'MALE' || pGender === 'M') {
                return segUpper.includes('MALE') || segUpper.startsWith('M:') || segUpper.includes('ذكر') || segUpper.includes('رجال');
              }
              if (pGender === 'FEMALE' || pGender === 'F') {
                return segUpper.includes('FEMALE') || segUpper.startsWith('F:') || segUpper.includes('أنثى') || segUpper.includes('نساء');
              }
              return false;
            });
            testRef = formatFreeRangeLineHtml(
              matchedSeg || (isTestUserEdited ? String(raw) : segments[0]),
              false,
              isTestUserEdited
            );
          } else {
            testRef = formatFreeRangeLineHtml(raw, false, isTestUserEdited) || `<span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">-</span>`;
          }
        }
      } else {
        // printScope === 'ALL': ALWAYS show ALL reference range categories/brackets (e.g. all 3 HbA1c brackets)
        if (rRanges.length > 0) {
          if (rRanges.length === 1) {
            testRef = formatSingleRangeRowHtml(rRanges[0], false);
          } else {
            const hasEnteredVal = effectiveValue !== undefined && effectiveValue !== null && String(effectiveValue).trim() !== '';
            testRef = rRanges
              .map((r: any) => {
                const isMatched =
                  hasEnteredVal &&
                  resolved.matchedRange &&
                  (resolved.matchedRange === r ||
                    (resolved.matchedRange.label === r.label &&
                      resolved.matchedRange.text === r.text &&
                      resolved.matchedRange.low === r.low &&
                      resolved.matchedRange.high === r.high));
                return formatSingleRangeRowHtml(r, Boolean(isMatched));
              })
              .join('');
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
                  const isMatched = hasEnteredVal && Boolean(matchedNorm) && (segNorm === matchedNorm || segNorm.endsWith(matchedNorm));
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
        ? `<span style="font-weight:${isAbnormal ? 900 : (resultValueFontWeight === 'bold' ? 800 : 500)};color:${resColor};">${escapeHtml(toEnglishDigits(effectiveValue))}${arrowHtml}</span>`
        : '<span style="color:#94a3b8;">Pending</span>';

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
          const priorEval = classifyResultRange(effectivePriorValue, t.test || t, patientContext);
          const priorArrow = priorEval.isAbnormal
            ? ` <strong style="color: ${priorEval.color}; font-weight: 900; margin-left: 2px; font-family: Arial, sans-serif;">${priorEval.arrow}</strong>`
            : '';
          priorHtml = `<span style="color:${priorEval.isAbnormal ? priorEval.color : '#475569'};font-weight:${priorEval.isAbnormal ? 800 : 500};">${escapeHtml(toEnglishDigits(effectivePriorValue))}${priorArrow}</span>`;
          if (prior.date) {
            priorHtml += `<br/><span style="font-size: 8.5px; color: #94a3b8; font-weight: 500; direction: ltr; display: inline-block;">${escapeHtml(prior.date)}</span>`;
          }
        }
      }

      return `
        <tr style="background-color: ${rowBg}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; ${borderStyle} page-break-inside: avoid;">
          ${effectiveColumns.map((col: any) => {
            const alignStyle = `text-align: ${col.align}; vertical-align: top; ${zebraCellCss}`;
            if (col.id === 'testName') {
              return `<td style="padding: ${customCellPadding}; font-size: ${testNameFontSize}px; font-weight: ${testNameFontWeight === 'bold' ? 800 : 500}; color: ${textColor}; ${alignStyle}">${testName}</td>`;
            }
            if (col.id === 'result') {
              const formattedDisplayVal = displayValue.includes("\n") ? displayValue.replace(/\n/g, "<br/>") : displayValue;
              return `<td style="padding: ${customCellPadding}; font-size: ${resultValueFontSize}px; word-break: break-word; overflow-wrap: anywhere; vertical-align: top; ${alignStyle}">${formattedDisplayVal}</td>`;
            }
            if (col.id === 'previous') {
              return `<td style="padding: ${customCellPadding}; ${alignStyle}">${priorHtml}</td>`;
            }
            if (col.id === 'unit') {
              return `<td style="padding: ${customCellPadding}; font-size: ${unitFontSize}px; color: ${textColor}; opacity: 0.85; ${alignStyle}">${testUnit}</td>`;
            }
            if (col.id === 'refRange') {
              return `<td style="padding: ${customCellPadding}; font-size: ${refRangeFontSize}px; color: ${textColor}; opacity: 0.85; word-break: break-word; overflow-wrap: anywhere; vertical-align: top; ${alignStyle}">${testRef}</td>`;
            }
            if (col.id === 'notes') {
              return `<td style="padding: ${customCellPadding}; font-size: ${unitFontSize}px; color: ${textColor}; opacity: 0.85; ${alignStyle}">${escapeHtml(t.notes || '-')}</td>`;
            }
            return '';
          }).join('')}
        </tr>`;
    };

    let maxWeightPerPage = isA5 ? 10 : 17;
    const paddingStr = customCellPadding || '';
    if (paddingStr.includes('4px') || paddingStr.includes('3px')) {
      maxWeightPerPage = isA5 ? 12 : 22;
    } else if (paddingStr.includes('11px') || paddingStr.includes('9px') || paddingStr.includes('10px')) {
      maxWeightPerPage = isA5 ? 8 : 13;
    }
    if (testNameFontSize >= 14 || resultValueFontSize >= 14) {
      maxWeightPerPage -= 2;
    }
    const totalVerticalMarginMm = Number(settings?.topMarginMm ?? 15) + Number(settings?.bottomMarginMm ?? 15);
    const extraVerticalMarginMm = Math.max(0, totalVerticalMarginMm - 30);
    if (extraVerticalMarginMm > 0) {
      const marginPenaltyRows = Math.floor(extraVerticalMarginMm / (isA5 ? 7 : 9));
      maxWeightPerPage = Math.max(isA5 ? 4 : 6, maxWeightPerPage - marginPenaltyRows);
    }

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
      expanded.forEach((subT) => {
        const rRanges = subT.test?.referenceRanges || [];
        const w = rRanges.length > 2 ? 1.5 : 1.0;
        renderItems.push({
          type: 'row',
          weight: w,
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
            weight: 1.5,
            categoryName: secTitle,
            html: `
              <tr style="background: ${headerBgColor}15; page-break-inside: avoid; break-inside: avoid; page-break-after: avoid; break-after: avoid;">
                <td colspan="${effectiveColumns.length}" style="padding: 7px 12px; font-weight: 900; font-size: ${testNameFontSize + 1}px; color: ${headerBgColor}; border-top: 2px solid ${headerBgColor}; border-bottom: 1.5px solid ${borderColor}; text-transform: uppercase; letter-spacing: 0.5px;">
                  🏥 ${escapeHtml(secTitle)}
                </td>
              </tr>
            `,
          });

          sec.groups.forEach((grp) => {
            const grpTitle = normalizeSectionToEnglish(grp.nameEn);
            renderItems.push({
              type: 'header',
              weight: 1.0,
              categoryName: grpTitle,
              html: `
                <tr style="background: rgba(0,0,0,0.03); page-break-inside: avoid; break-inside: avoid; page-break-after: avoid; break-after: avoid;">
                  <td colspan="${effectiveColumns.length}" style="padding: 5px 16px; font-weight: 800; font-size: ${testNameFontSize}px; color: #334155; border-bottom: 1px solid ${borderColor};">
                    📁 ${escapeHtml(grpTitle)}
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
          const cat = normalizeSectionToEnglish(t.test?.category || t.category || 'General');
          if (!categories[cat]) categories[cat] = [];
          categories[cat].push(t);
        });

        Object.keys(categories).forEach((catName) => {
          renderItems.push({
            type: 'header',
            weight: 1.25,
            categoryName: catName,
            html: `
              <tr style="background: rgba(0,0,0,0.04); page-break-inside: avoid; break-inside: avoid; page-break-after: avoid; break-after: avoid;">
                <td colspan="${effectiveColumns.length}" style="padding: 6px 12px; font-weight: 800; font-size: ${testNameFontSize}px; color: ${headerBgColor}; border-bottom: 2px solid ${borderColor};">
                  📂 ${escapeHtml(catName)}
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

    let currentPageRows: string[] = [];
    let currentWeight = 0;
    let activeCategoryName: string | undefined = undefined;

    for (let i = 0; i < renderItems.length; i++) {
      const item = renderItems[i];
      if (item.categoryName) {
        activeCategoryName = item.categoryName;
      }

      // Check if this item would overflow the current page
      if (currentWeight + item.weight > maxWeightPerPage && currentPageRows.length > 0) {
        generalPages.push(currentPageRows.join(''));
        currentPageRows = [];
        currentWeight = 0;

        // If breaking inside a category, prepend continuation banner
        if (item.type === 'row' && activeCategoryName && groupByCategory) {
          const contHeader = `
            <tr style="background: rgba(0,0,0,0.03); page-break-inside: avoid; break-inside: avoid;">
              <td colspan="${effectiveColumns.length}" style="padding: 4px 12px; font-weight: 700; font-size: ${testNameFontSize - 1}px; color: ${headerBgColor}; border-bottom: 1px dashed ${borderColor};">
                📂 ${escapeHtml(activeCategoryName)} <span style="font-size: 10px; font-weight: 500; color: #64748b;">(Continued)</span>
              </td>
            </tr>
          `;
          currentPageRows.push(contHeader);
          currentWeight += 0.8;
        }
      }

      currentPageRows.push(item.html);
      currentWeight += item.weight;
    }

    if (currentPageRows.length > 0) {
      generalPages.push(currentPageRows.join(''));
    }

    const totalGeneralPages = generalPages.length;
    generalPages.forEach((pageRowsHtml, pageIdx) => {
      const pageBadge = totalGeneralPages > 1
        ? `<div style="display: flex; justify-content: space-between; align-items: center; font-size: 10px; font-weight: 700; color: #475569; margin-bottom: 6px; padding: 0 4px;" dir="ltr">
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

  const isFemale = patient.gender === 'FEMALE';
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
  const cbcToggle = cbcTests.find((t: any) => (t as any).includePrevious);
  if (cbcToggle) {
    if ((cbcToggle as any).previousValue && String((cbcToggle as any).previousValue).trim() !== '') {
      priorCbcParsed = parseCbcDataFromTemplates(String((cbcToggle as any).previousValue));
      priorCbcDate = (cbcToggle as any).previousDate ? formatEnglishDate((cbcToggle as any).previousDate) : '';
    } else {
      const tid = (cbcToggle as any).testId || (cbcToggle as any).test?.id;
      const wantId = (cbcToggle as any).previousSampleId;
      const ordered = [...priorSamples].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const pick = wantId ? ordered.find((s) => s.id === wantId) : ordered.find((ps) => (ps.tests || []).some((x: any) => isCbcTest(x.test || x) && x.resultValue && String(x.resultValue).trim() !== ''));
      if (pick) {
        const pCbc: any = (pick.tests || []).find((x: any) => {
          if (tid && (x.testId === tid || x.test?.id === tid)) return true;
          return isCbcTest(x.test || x);
        }) || (pick.tests || []).find((x: any) => isCbcTest(x.test || x));
        if (pCbc && pCbc.resultValue && String(pCbc.resultValue).trim() !== '') {
          priorCbcParsed = parseCbcDataFromTemplates(String(pCbc.resultValue));
          priorCbcDate = formatEnglishDate(pick.createdAt);
        }
      }
      if (!priorCbcParsed) {
        for (const ps of priorSamples) {
          const pCbc = (ps.tests || []).find((t: any) => isCbcTest(t.test || t));
          if (pCbc && pCbc.resultValue && String(pCbc.resultValue).trim() !== '') {
            priorCbcParsed = parseCbcDataFromTemplates(String(pCbc.resultValue));
            priorCbcDate = formatEnglishDate(ps.createdAt);
            break;
          }
        }
      }
    }
  } else if ((settings as any)?.showPreviousResults !== false && !cbcTests.some((t: any) => (t as any).includePrevious === false)) {
    for (const ps of priorSamples) {
      const pCbc = (ps.tests || []).find((t: any) => isCbcTest(t.test || t));
      if (pCbc && pCbc.resultValue && String(pCbc.resultValue).trim() !== '') {
        priorCbcParsed = parseCbcDataFromTemplates(String(pCbc.resultValue));
        priorCbcDate = formatEnglishDate(ps.createdAt);
        break;
      }
    }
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
        <td style="padding: ${customCellPadding}; color: #64748b; font-weight: 600; text-align: left;">${unit}</td>
        <td style="padding: ${customCellPadding}; color: #334155; font-weight: 600; text-align: left;"><span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">${ref}</span></td>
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
        <td style="padding: ${customCellPadding}; font-weight: 700; color: ${headerBgColor}; text-align: left;">
          ${absVal !== '-' ? `${absVal} <span style="font-size: ${Math.max(9, specialFormFontSize - 2.5)}px; color: #64748b; font-weight: 600;">10^3/uL</span>` : '-'}
        </td>
        <td style="padding: ${customCellPadding}; color: #334155; font-weight: 600; text-align: left;"><span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">${refPct}</span></td>
      </tr>`;
  };

  if (shouldRenderCbc) {
    for (const cbc of cbcTests) {
      const rawVal = cbc.resultValue ? String(cbc.resultValue) : '';
      const parsed = parseCbcDataFromTemplates(rawVal);
      let activeCbcLayout = explicitCbcLayout || (settings as any)?.cbcLayoutTemplate || 'CLASSIC_5PART';
      const devName = String((cbc as any).importedFrom || (sample as any).importedFrom || (sample as any).deviceName || '').toLowerCase();
      if (!explicitCbcLayout) {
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

  const isGseFindingAbnormal = (entry: string): boolean => {
    const colonIdx = entry.indexOf(':');
    if (colonIdx < 0) return false;
    const k = entry.substring(0, colonIdx).trim().toLowerCase();
    const v = entry.substring(colonIdx + 1).trim().toLowerCase();
    if (!v || ['nil', 'none', 'negative', 'normal', 'not seen', '-', 'formed', 'soft', 'brown'].includes(v)) return false;
    if (k.includes('consistency') && (v.includes('loose') || v.includes('watery') || v.includes('diarrh') || v.includes('mucoid'))) return true;
    if ((k.includes('mucus') || k.includes('blood') || k.includes('yeast') || k.includes('monilia') || k.includes('sensitivity')) && !v.includes('nil') && !v.includes('neg') && !v.includes('not seen') && !v.includes('no bacterial')) return true;
    if (k.includes('pus') || k.includes('wbc')) {
      const nums = v.match(/\d+(?:\.\d+)?/g);
      return nums ? Math.max(...nums.map(Number)) > 5 : /numerous|many|\+{2,}/i.test(v);
    }
    if (k.includes('rbc')) {
      const nums = v.match(/\d+(?:\.\d+)?/g);
      return nums ? Math.max(...nums.map(Number)) > 2 : /numerous|many|\+{2,}/i.test(v);
    }
    return false;
  };

  const renderGueTableRows = (entries: string[], section: GueSection, cellPad: string, fontSizePx: number): string => {
    if (entries.length === 0) {
      return `<tr><td colspan="3" style="padding: ${cellPad}; color: #94a3b8; font-size: ${fontSizePx}px; text-align: left;">Pending</td></tr>`;
    }
    return entries.map((entry, idx) => {
      const colonIdx = entry.indexOf(':');
      const rawKey = colonIdx > 0 ? entry.substring(0, colonIdx).trim() : entry.trim();
      const rawVal = colonIdx > 0 ? entry.substring(colonIdx + 1).trim() : '-';
      const rawDisplayVal = toEnglishDigits(translateQualitativeResult(rawVal || '-'));
      const kLower = rawKey.toLowerCase();
      const cleanVal =
        section === 'microscopic' && (kLower.includes('pus') || kLower.includes('wbc') || kLower.includes('rbc'))
          ? formatGueMicroscopicHpf(rawDisplayVal)
          : rawDisplayVal;
      const meta = parseGueDisplayMeta(rawKey, section);
      const evalRes = evaluateGueEntry(`${rawKey}: ${cleanVal}`, section);
      const rowBg = idx % 2 === 1 ? '#f8fafc' : '#ffffff';

      const resColor = evalRes.isAbnormal ? evalRes.color : textColor;
      const arrowHtml = evalRes.isAbnormal && evalRes.arrow
        ? ` <strong style="color: ${evalRes.color}; font-weight: 900; margin-left: 4px; font-family: Arial, sans-serif;">${evalRes.arrow}</strong>`
        : '';
      const valueHtml = `<span style="font-weight: ${evalRes.isAbnormal ? 900 : 700}; color: ${resColor}; unicode-bidi: isolate;">${escapeHtml(cleanVal)}${arrowHtml}</span>`;

      return `
        <tr style="background: ${rowBg}; border-bottom: 1px solid #e2e8f0;">
          <td style="padding: ${cellPad}; font-weight: 600; color: #1e293b; text-align: left; font-size: ${fontSizePx}px;">${escapeHtml(meta.label)}</td>
          <td style="padding: ${cellPad}; text-align: center; font-size: ${fontSizePx}px;">${valueHtml}</td>
          <td style="padding: ${cellPad}; text-align: center; color: #64748b; font-weight: 500; font-size: ${Math.max(9, fontSizePx - 1)}px;">${escapeHtml(meta.normalRange)}</td>
        </tr>
      `;
    }).join('');
  };

  // 3. Dedicated General Urine Examination (G.U.E) Page
  if (shouldRenderGue) {
    for (const gue of gueTests) {
      const rawVal = gue.resultValue ? String(gue.resultValue) : '';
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

      const printablePhysical = physicalParts.filter((p) => {
        const idx = p.indexOf(':');
        if (idx < 0) return Boolean(p.trim());
        return p.substring(idx + 1).trim() !== '';
      });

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
          if (up === 'CRYSTALS: NIL' || up === 'CRYSTALS: NONE' || up === 'CRYSTALS: NOT SEEN' || up === 'CRYSTALS:') return false;
          if (up === 'CASTS: NIL' || up === 'CASTS: NONE' || up === 'CASTS: NOT SEEN' || up === 'CASTS:') return false;
          if (up === 'YEAST: NIL' || up === 'YEAST: NONE' || up === 'YEAST: NOT SEEN' || up === 'YEAST:') return false;
          if (up === 'OTHER: NIL' || up === 'OTHER: NONE' || up === 'OTHER: NOT SEEN' || up === 'OTHER:') return false;
          if (up.startsWith('TRICHOMONAS:')) return false;
          return true;
        });

      const gueRowPad = isA5 ? '2.5px 8px' : '4.5px 10px';
      const gueFontSize = isA5 ? Math.max(9, specialFormFontSize - 1) : specialFormFontSize;
      const gueHeadPad = isA5 ? '4px 8px' : '6px 10px';
      const gueSecPad = isA5 ? '3.5px 8px' : '5px 10px';
      const accentColor = primaryCol || '#0284c7';

      renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}

            <div style="background: ${accentColor}; color: #ffffff; padding: ${isA5 ? '6px 12px' : '8px 14px'}; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: ${isA5 ? '7px' : '11px'}; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
              <span>GENERAL URINE EXAMINATION (G.U.E)</span>
              <span style="font-size: ${Math.max(9, specialFormFontSize - 2)}px; font-weight: 600; letter-spacing: 0.5px; opacity: 0.92;">COMPLETE URINALYSIS REPORT</span>
            </div>

            <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: ${isA5 ? '7px' : '10px'};" dir="ltr">
              <table style="width: 100%; border-collapse: collapse; table-layout: fixed; font-size: ${gueFontSize}px;" dir="ltr">
                <thead>
                  <tr style="background: #f8fafc; color: #0f172a; border-bottom: 1.5px solid #94a3b8;">
                    <th style="padding: ${gueHeadPad}; text-align: left; width: 38%; font-weight: 800; font-size: ${Math.max(9, gueFontSize - 1)}px; letter-spacing: 0.3px;">PARAMETER</th>
                    <th style="padding: ${gueHeadPad}; text-align: center; width: 34%; font-weight: 800; font-size: ${Math.max(9, gueFontSize - 1)}px; letter-spacing: 0.3px;">RESULT</th>
                    <th style="padding: ${gueHeadPad}; text-align: center; width: 28%; font-weight: 800; font-size: ${Math.max(9, gueFontSize - 1)}px; letter-spacing: 0.3px;">NORMAL RANGE</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td colspan="3" style="background: #f1f5f9; color: #0f172a; font-weight: 800; padding: ${gueSecPad}; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; font-size: ${gueFontSize}px; text-align: left;">
                      1. PHYSICAL EXAMINATION
                    </td>
                  </tr>
                  ${renderGueTableRows(printablePhysical, 'physical', gueRowPad, gueFontSize)}

                  <tr>
                    <td colspan="3" style="background: #f1f5f9; color: #0f172a; font-weight: 800; padding: ${gueSecPad}; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; font-size: ${gueFontSize}px; text-align: left;">
                      2. CHEMICAL EXAMINATION
                    </td>
                  </tr>
                  ${renderGueTableRows(chemicalParts, 'chemical', gueRowPad, gueFontSize)}

                  <tr>
                    <td colspan="3" style="background: #f1f5f9; color: #0f172a; font-weight: 800; padding: ${gueSecPad}; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; font-size: ${gueFontSize}px; text-align: left;">
                      3. MICROSCOPIC EXAMINATION
                    </td>
                  </tr>
                  ${renderGueTableRows(printableMicro, 'microscopic', gueRowPad, gueFontSize)}
                </tbody>
              </table>
            </div>

            ${noteText ? `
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
    }
  }

  // 4. Dedicated General Stool Examination (G.S.E) Page
  if (shouldRenderGse) {
    for (const gse of gseTests) {
      const rawVal = gse.resultValue ? String(gse.resultValue) : '';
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

      renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}
            
            <div style="background: ${primaryCol}; color: #ffffff; padding: 8px 14px; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
              <span>GENERAL STOOL EXAMINATION (G.S.E)</span>
              <span style="font-size: ${Math.max(9.5, specialFormFontSize - 1.5)}px; font-weight: 600; letter-spacing: 0.5px; opacity: 0.9;">STOOL ROUTINE &amp; PARASITOLOGY REPORT</span>
            </div>

            <div style="margin-bottom: 16px;">
              <!-- Physical Examination Section -->
              <div style="margin-bottom: ${isA5 ? '10px' : '14px'}; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden;">
                <div style="background: #f8fafc; padding: ${isA5 ? '5px 10px' : '7px 12px'}; font-weight: 800; font-size: ${specialFormFontSize}px; color: ${primaryCol}; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
                  <span>PHYSICAL EXAMINATION</span>
                </div>
                <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: ${isA5 ? '5px' : '8px'}; padding: ${isA5 ? '8px' : '12px'}; font-size: ${specialFormFontSize}px;" dir="ltr">
                  ${physicalParts.length > 0 ? physicalParts.map(p => renderClinicalFindingBadge(p, isGseFindingAbnormal(p), textColor, specialFormFontSize)).join('') : '<div style="color: #94a3b8; text-align: left;">Pending</div>'}
                </div>
              </div>

              <!-- Chemical Evaluation (pH & Reducing Substances) Section -->
              ${(phVal || reducingVal || phReducingParts.length > 0) ? `
                <div style="margin-bottom: ${isA5 ? '10px' : '14px'}; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden;">
                  <div style="background: #f8fafc; padding: ${isA5 ? '5px 10px' : '7px 12px'}; font-weight: 800; font-size: ${specialFormFontSize}px; color: ${primaryCol}; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
                    <span>CHEMICAL EVALUATION ${reducingVal ? '(pH &amp; REDUCING SUBSTANCES)' : '(STOOL pH)'}</span>
                  </div>
                  <div style="display: grid; grid-template-columns: repeat(${reducingVal ? '2' : '1'}, 1fr); gap: ${isA5 ? '5px' : '8px'}; padding: ${isA5 ? '8px' : '12px'}; font-size: ${specialFormFontSize}px;" dir="ltr">
                    ${phVal ? renderClinicalFindingBadge(`pH: ${phVal}`, false, textColor, specialFormFontSize) : ''}
                    ${reducingVal ? renderClinicalFindingBadge(`Reducing Substances: ${reducingVal}`, reducingVal !== 'Negative', textColor, specialFormFontSize) : ''}
                    ${(!phVal && !reducingVal && phReducingParts.length > 0) ? phReducingParts.map(p => renderClinicalFindingBadge(p, isGseFindingAbnormal(p), textColor, specialFormFontSize)).join('') : ''}
                  </div>
                </div>
              ` : ''}

              <!-- Occult Blood FOBT Section -->
              ${fobtVal ? `
                <div style="margin-bottom: ${isA5 ? '10px' : '14px'}; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden;">
                  <div style="background: #f8fafc; padding: ${isA5 ? '5px 10px' : '7px 12px'}; font-weight: 800; font-size: ${specialFormFontSize}px; color: ${primaryCol}; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
                    <span>OCCULT BLOOD (F.O.B.T)</span>
                  </div>
                  <div style="padding: ${isA5 ? '8px 10px' : '12px'};" dir="ltr">
                    ${renderClinicalFindingBadge(`Occult Blood (FOBT): ${fobtVal}`, /positive|\+/i.test(fobtVal), textColor, specialFormFontSize)}
                  </div>
                </div>
              ` : ''}

              <!-- Microscopic Examination Section -->
              <div style="margin-bottom: ${isA5 ? '10px' : '14px'}; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden;">
                <div style="background: #f8fafc; padding: ${isA5 ? '5px 10px' : '7px 12px'}; font-weight: 800; font-size: ${specialFormFontSize}px; color: ${primaryCol}; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
                  <span>MICROSCOPIC EXAMINATION (HPF)</span>
                </div>
                <div style="display: grid; grid-template-columns: repeat(${isA5 ? 2 : 3}, 1fr); gap: ${isA5 ? '5px' : '8px'}; padding: ${isA5 ? '8px' : '12px'}; font-size: ${specialFormFontSize}px;" dir="ltr">
                  ${(() => {
                    const printableGseMicro = microParts.filter(p => {
                      const colonIdx = p.indexOf(':');
                      const val = colonIdx >= 0 ? p.substring(colonIdx + 1).trim().toLowerCase() : '';
                      const key = colonIdx >= 0 ? p.substring(0, colonIdx).trim().toLowerCase() : p.toLowerCase();
                      if (key.includes('yeast') || key.includes('monilia')) {
                        return Boolean(val) && !['not seen', 'nil', 'none', '-', 'negative'].includes(val);
                      }
                      return true;
                    });
                    return printableGseMicro.length > 0 ? printableGseMicro.map(p => renderClinicalFindingBadge(p, isGseFindingAbnormal(p), textColor, specialFormFontSize)).join('') : '<div style="color: #94a3b8; text-align: left;">Pending</div>';
                  })()}
                </div>
              </div>

              <!-- Parasitology & Helminths Section -->
              ${paraParts.length > 0 ? `
                <div style="margin-bottom: ${isA5 ? '10px' : '14px'}; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden;">
                  <div style="background: #f8fafc; padding: ${isA5 ? '5px 10px' : '7px 12px'}; font-weight: 800; font-size: ${specialFormFontSize}px; color: ${primaryCol}; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
                    <span>PARASITOLOGY &amp; HELMINTHS</span>
                  </div>
                  <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: ${isA5 ? '5px' : '8px'}; padding: ${isA5 ? '8px' : '12px'}; font-size: ${specialFormFontSize}px;" dir="ltr">
                    ${paraParts.map(p => renderClinicalFindingBadge(p, !p.toLowerCase().startsWith('nil') && !p.toLowerCase().startsWith('none') && !p.toLowerCase().startsWith('not seen'), textColor, specialFormFontSize)).join('')}
                  </div>
                </div>
              ` : ''}

              <!-- Culture & Sensitivity Section -->
              ${sensitivityParts.length > 0 ? `
                <div style="margin-bottom: ${isA5 ? '10px' : '14px'}; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden;">
                  <div style="background: #f8fafc; padding: ${isA5 ? '5px 10px' : '7px 12px'}; font-weight: 800; font-size: ${specialFormFontSize}px; color: ${primaryCol}; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
                    <span>STOOL CULTURE &amp; SENSITIVITY PROFILE</span>
                  </div>
                  <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: ${isA5 ? '5px' : '8px'}; padding: ${isA5 ? '8px' : '12px'}; font-size: ${specialFormFontSize}px;" dir="ltr">
                    ${sensitivityParts.map(p => renderClinicalFindingBadge(p, isGseFindingAbnormal(p), textColor, specialFormFontSize)).join('')}
                  </div>
                </div>
              ` : ''}
            </div>
          </div>

          <div class="report-footer-pinned">
            ${renderFooter(safeFooter, safeLabName)}
          </div>
        </div>
      `);
    }
  }

  // 5. Dedicated Seminal Fluid Analysis (S.F.A) 2-Page Report (with Reactive Curves)
  if (shouldRenderSfa) {
    for (const sfa of sfaTests) {
      const rawVal = sfa.resultValue ? String(sfa.resultValue) : '';
      const sfaPages = renderSfaReportPages({
        rawResultValue: rawVal,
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
      let displayResult = '';
      let flag = '';
      let interpretationText = '';
      let notesText = '';

      if (rawVal.includes('[ANTI-MULLERIAN')) {
        const lines = rawVal.split('\n');
        lines.forEach((l) => {
          const tr = l.trim();
          if (tr.toUpperCase().startsWith('METHOD:')) method = tr.replace(/METHOD:/i, '').trim();
          else if (tr.toUpperCase().startsWith('RESULT:')) displayResult = tr.replace(/RESULT:/i, '').trim();
          else if (tr.toUpperCase().startsWith('INTERPRETATION:')) interpretationText = tr.replace(/INTERPRETATION:/i, '').trim();
          else if (tr.toUpperCase().startsWith('NOTES:')) notesText = tr.replace(/NOTES?:/i, '').trim();
        });
      } else {
        displayResult = rawVal.replace(/\[.*?\]/g, '').trim();
      }

      if (!displayResult) displayResult = 'Pending';

      // Parse flag and unit
      let unit = amh.test?.unit || 'ng/mL';
      let cleanVal = displayResult;
      const flagMatch = displayResult.match(/^([LH])\s+(.+)$/i);
      if (flagMatch) {
        flag = flagMatch[1].toUpperCase();
        cleanVal = flagMatch[2];
      }
      cleanVal = cleanVal.replace(/(ng\/mL|pmol\/L)/gi, '').trim();

      // Determine patient age matching
      const pAge = patient?.age || sample.patient?.age;
      let numericAge: number | null = null;
      if (pAge !== undefined && pAge !== null) {
        const m = String(pAge).match(/(\d+)/);
        if (m) numericAge = parseInt(m[1], 10);
      }

      const amhAgeRanges = [
        { label: 'From 12-17 years', min: 12, max: 17, range: '1.57-7.60' },
        { label: 'From 18-24 years', min: 18, max: 24, range: '2.15-8.40' },
        { label: 'From 25-29 years', min: 25, max: 29, range: '1.56-7.76' },
        { label: 'From 30-34 years', min: 30, max: 34, range: '1.19-7.00' },
        { label: 'From 35-39 years', min: 35, max: 39, range: '0.36-5.15' },
        { label: 'From 40-44 years', min: 40, max: 44, range: '0.17-3.84' },
      ];

      const matchedBracket = numericAge !== null
        ? amhAgeRanges.find(r => numericAge >= r.min && numericAge <= r.max)
        : null;

      const amhRowsHtml = amhAgeRanges.map((r, idx) => {
        const isMatched = matchedBracket?.label === r.label;
        const bg = isMatched ? '#f0fdf4' : (idx % 2 === 0 ? '#ffffff' : '#f8fafc');
        const fontWt = isMatched ? '800' : '600';
        const txtCol = isMatched ? '#047857' : '#1e293b';
        return `
          <tr style="background: ${bg}; border-bottom: 1px solid #e2e8f0;">
            <td style="padding: 9px 18px; font-weight: ${fontWt}; color: ${txtCol}; text-align: left; font-size: ${specialFormFontSize}px;">
              ${r.label}${isMatched ? ' &nbsp;<span style="font-size: 10px; background: #059669; color: #ffffff; padding: 2px 6px; border-radius: 4px; font-weight: 700;">Patient Age Group</span>' : ''}
            </td>
            <td style="padding: 9px 18px; font-weight: 800; color: #0f172a; text-align: right; font-family: monospace; font-size: ${specialFormFontSize + 0.5}px;">
              ${r.range}
            </td>
          </tr>
        `;
      }).join('');

      renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}

            <!-- AMH Title & Result Container matching user image -->
            <div style="margin-top: 14px; margin-bottom: 24px; text-align: center;" dir="ltr">
              <div style="color: #15803d; font-size: ${specialFormFontSize + 5}px; font-weight: 800; margin-bottom: 22px; font-family: sans-serif; letter-spacing: 0.2px;">
                Anti-Mullerian Hormone by ${escapeHtml(method)}
              </div>

              <div style="margin-bottom: 26px; font-size: ${specialFormFontSize + 3}px; font-weight: 700; color: #0f172a; display: inline-flex; align-items: baseline; gap: 10px;">
                <span>Result:</span>
                ${flag ? `<span style="color: ${flag === 'L' || flag === 'H' ? '#dc2626' : '#059669'}; font-weight: 900; font-size: ${specialFormFontSize + 4}px;">${flag}</span>` : ''}
                <span style="font-size: ${specialFormFontSize + 7}px; font-weight: 900; color: ${flag === 'L' || flag === 'H' ? '#dc2626' : '#0f172a'}; font-family: monospace;">${escapeHtml(cleanVal)}</span>
                <span style="font-size: ${specialFormFontSize + 1}px; font-weight: 700; color: #475569;">${escapeHtml(unit)}</span>
              </div>

              <!-- Interpretation Table Box matching user image -->
              <div style="max-width: 580px; margin: 0 auto; border: 1px solid #94a3b8; border-radius: 6px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
                <div style="background: #cbd5e1; color: #0f172a; padding: 8px 16px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; text-align: center; border-bottom: 1px solid #94a3b8; letter-spacing: 0.5px;">
                  Interpretation
                </div>
                <table style="width: 100%; border-collapse: collapse;">
                  <tbody>
                    ${amhRowsHtml}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div class="report-footer-pinned">
            ${renderFooter(safeFooter, safeLabName)}
          </div>
        </div>
      `);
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

      const bhcgRanges = [
        { range: '< 5.0', week: 'Non-pregnant Females / Males', phase: 'Baseline (Non-Gestational)', min: 0, max: 5 },
        { range: '5.0 – 50', week: '3 Weeks', phase: 'Early 1st Trimester', min: 5, max: 50 },
        { range: '5.0 – 426', week: '4 Weeks', phase: '1st Trimester', min: 5, max: 426 },
        { range: '18 – 7,340', week: '5 Weeks', phase: '1st Trimester', min: 18, max: 7340 },
        { range: '1,080 – 56,500', week: '6 Weeks', phase: '1st Trimester', min: 1080, max: 56500 },
        { range: '7,650 – 229,000', week: '7 – 8 Weeks', phase: '1st Trimester (Peak Rising)', min: 7650, max: 229000 },
        { range: '25,700 – 288,000', week: '9 – 12 Weeks', phase: 'Late 1st Trimester (Peak)', min: 25700, max: 288000 },
        { range: '13,300 – 254,000', week: '13 – 16 Weeks', phase: 'Early 2nd Trimester', min: 13300, max: 254000 },
        { range: '4,060 – 165,400', week: '17 – 24 Weeks', phase: 'Mid 2nd Trimester', min: 4060, max: 165400 },
        { range: '3,640 – 117,000', week: '25 – 40 Weeks', phase: '3rd Trimester to Term', min: 3640, max: 117000 },
      ];

      // Detect matching row from explicit weeksText first, then fallback to numeric value
      const numMatch = parseFloat(cleanVal.replace(/^[<>=\s]+/, '').replace(/,/g, ''));
      let matchedIdx = -1;
      if (weeksText) {
        const wLower = weeksText.toLowerCase();
        if (wLower.includes('non-pregnant')) matchedIdx = 0;
        else {
          matchedIdx = bhcgRanges.findIndex((r, idx) => idx > 0 && wLower.includes(r.week.toLowerCase().replace('–', '-').split(' ')[0]));
        }
      }
      if (matchedIdx === -1) {
        if (cleanVal.startsWith('<') || (!isNaN(numMatch) && numMatch < 5)) {
          matchedIdx = 0;
        } else if (!isNaN(numMatch)) {
          matchedIdx = bhcgRanges.findIndex(r => r.min > 0 && numMatch >= r.min && numMatch <= r.max);
        }
      }

      const isReactive = !cleanVal.startsWith('<') && !isNaN(numMatch) && numMatch >= 25;
      const isBorderline = !cleanVal.startsWith('<') && !isNaN(numMatch) && numMatch >= 5 && numMatch < 25;
      const accentColor = primaryCol || '#0284c7';
      const valueInkColor = isReactive ? accentColor : '#0f172a';
      const statusInkColor = isReactive ? accentColor : '#0f172a';
      const bhcgRowPad = isA5 ? '3.5px 10px' : '5.5px 12px';
      const bhcgHeadPad = isA5 ? '4.5px 10px' : '6px 12px';
      const bhcgSecPad = isA5 ? '4px 10px' : '5px 12px';
      const bhcgFontSize = isA5 ? Math.max(9, specialFormFontSize - 1) : specialFormFontSize;

      const effectiveStatus = statusText
        ? translateRefRangeToEnglish(statusText) || statusText
        : isReactive
          ? 'Reactive / Positive for Pregnancy'
          : isBorderline
            ? 'Borderline / Equivocal (Repeat in 48–72 hrs)'
            : 'Negative (Non-Pregnant Baseline)';

      const effectiveWeeks = weeksText
        ? translateRefRangeToEnglish(weeksText) || weeksText
        : matchedIdx >= 0
          ? bhcgRanges[matchedIdx].week
          : '-';

      const bhcgRowsHtml = bhcgRanges.map((r, idx) => {
        const isMatched = idx === matchedIdx;
        const bg = isMatched ? '#f1f5f9' : (idx % 2 === 0 ? '#ffffff' : '#f8fafc');
        const fontWt = isMatched ? '800' : '600';
        const txtCol = isMatched ? '#0f172a' : '#1e293b';
        const matchedLeftBorder = isMatched ? `border-left: 3px solid ${accentColor};` : '';
        return `
          <tr style="background: ${bg}; border-bottom: 1px solid #e2e8f0;">
            <td style="padding: ${bhcgRowPad}; ${matchedLeftBorder} font-weight: ${fontWt}; color: ${txtCol}; text-align: left; border-right: 1px solid #e2e8f0; font-size: ${bhcgFontSize - 0.5}px;">
              ${r.week}
              ${isMatched ? `&nbsp;<span style="font-size: 9px; background: ${accentColor}; color: #ffffff; padding: 1.5px 6px; border-radius: 3px; font-weight: 800; letter-spacing: 0.3px;">&#10003; PATIENT BRACKET</span>` : ''}
            </td>
            <td style="padding: ${bhcgRowPad}; font-weight: ${fontWt}; color: ${isMatched ? accentColor : txtCol}; text-align: center; border-right: 1px solid #e2e8f0; font-family: monospace; font-size: ${bhcgFontSize}px;">
              ${r.range} <span style="font-size: ${Math.max(8.5, bhcgFontSize - 2)}px; color: #64748b; font-weight: 600;">${escapeHtml(unit)}</span>
            </td>
            <td style="padding: ${bhcgRowPad}; font-weight: ${isMatched ? '700' : '500'}; color: ${isMatched ? '#0f172a' : '#475569'}; text-align: left; font-size: ${Math.max(8.5, bhcgFontSize - 1)}px;">
              ${r.phase}
            </td>
          </tr>
        `;
      }).join('');

      renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}

            <!-- Full-Width Clinical Report for Total Beta-HCG (Harmonized with Primary Form Color & G.U.E. Style) -->
            <div style="margin-top: ${isA5 ? '4px' : '6px'}; margin-bottom: ${isA5 ? '8px' : '12px'}; text-align: left;" dir="ltr">
              <!-- Top Clinical Banner -->
              <div style="background: ${accentColor}; color: #ffffff; padding: ${isA5 ? '6px 12px' : '8px 14px'}; border-radius: 6px; margin-bottom: ${isA5 ? '7px' : '11px'}; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <div>
                  <div style="font-size: ${specialFormFontSize + 1}px; font-weight: 800; letter-spacing: 0.3px; text-transform: uppercase;">
                    QUANTITATIVE SERUM BETA-HCG ASSAY (Total &beta;-HCG)
                  </div>
                  <div style="font-size: ${Math.max(9, specialFormFontSize - 2)}px; opacity: 0.92; font-weight: 600;">
                    Reproductive Endocrinology &amp; Quantitative Pregnancy Report
                  </div>
                </div>
                <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap; justify-content: flex-end;">
                  <span style="background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.28); padding: 2px 8px; border-radius: 4px; font-size: ${Math.max(8.5, specialFormFontSize - 2.5)}px; font-weight: 700;">
                    SPECIMEN: ${escapeHtml(specimen.toUpperCase())}
                  </span>
                  <span style="background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.28); padding: 2px 8px; border-radius: 4px; font-size: ${Math.max(8.5, specialFormFontSize - 2.5)}px; font-weight: 700;">
                    METHOD: ${escapeHtml(method)}
                  </span>
                </div>
              </div>

              <!-- Section 1: Quantitative Assay & Diagnostic Summary Cards -->
              <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: ${isA5 ? '7px' : '10px'};">
                <div style="background: #f1f5f9; color: #0f172a; padding: ${bhcgSecPad}; font-weight: 800; font-size: ${bhcgFontSize}px; border-bottom: 1px solid #cbd5e1; text-align: left;">
                  1. QUANTITATIVE ASSAY RESULT &amp; DIAGNOSTIC SUMMARY
                </div>
                <div style="display: grid; grid-template-columns: 1.15fr 1.35fr 1.1fr; gap: ${isA5 ? '6px' : '10px'}; padding: ${isA5 ? '7px 10px' : '10px 12px'}; background: #ffffff;">
                  <!-- Quantitative Value Box -->
                  <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid ${accentColor}; border-radius: 6px; padding: ${isA5 ? '6px 10px' : '8px 12px'}; display: flex; flex-direction: column; justify-content: center;">
                    <div style="font-size: ${Math.max(8.5, bhcgFontSize - 2)}px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.3px; margin-bottom: 2px;">
                      Quantitative Total &beta;-HCG
                    </div>
                    <div style="display: flex; align-items: baseline; gap: 5px;">
                      <span style="font-size: ${isA5 ? bhcgFontSize + 5 : bhcgFontSize + 7}px; font-weight: 900; color: ${valueInkColor}; font-family: monospace; line-height: 1.1;">
                        ${escapeHtml(cleanVal)}
                      </span>
                      <span style="font-size: ${Math.max(9, bhcgFontSize - 1)}px; font-weight: 700; color: #475569;">
                        ${escapeHtml(unit)}
                      </span>
                    </div>
                  </div>

                  <!-- Diagnostic Impression Box -->
                  <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid ${accentColor}; border-radius: 6px; padding: ${isA5 ? '6px 10px' : '8px 12px'}; display: flex; flex-direction: column; justify-content: center;">
                    <div style="font-size: ${Math.max(8.5, bhcgFontSize - 2)}px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.3px; margin-bottom: 2px;">
                      Diagnostic Impression / Status
                    </div>
                    <div style="font-size: ${bhcgFontSize}px; font-weight: 800; color: ${statusInkColor}; line-height: 1.3;">
                      ${escapeHtml(effectiveStatus)}
                    </div>
                  </div>

                  <!-- Gestational Age Bracket Box -->
                  <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: ${isA5 ? '6px 10px' : '8px 12px'}; display: flex; flex-direction: column; justify-content: center;">
                    <div style="font-size: ${Math.max(8.5, bhcgFontSize - 2)}px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.3px; margin-bottom: 2px;">
                      Gestational Age (Since LMP*)
                    </div>
                    <div style="font-size: ${bhcgFontSize + 0.5}px; font-weight: 800; color: #0f172a; line-height: 1.3;">
                      ${escapeHtml(effectiveWeeks)}
                    </div>
                  </div>
                </div>
              </div>

              <!-- Section 2: Full-Width Gestational Reference Table -->
              <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                <div style="background: #f1f5f9; color: #0f172a; padding: ${bhcgSecPad}; font-weight: 800; font-size: ${bhcgFontSize}px; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;">
                  <span>2. GESTATIONAL AGE &amp; DEMOGRAPHIC REFERENCE INTERVALS (SINCE LMP*)</span>
                  <span style="font-size: ${Math.max(8.5, bhcgFontSize - 2)}px; font-weight: 600; color: #64748b;">WHO / Standardized International Reference</span>
                </div>
                <table style="width: 100%; border-collapse: collapse;">
                  <thead>
                    <tr style="background: #f8fafc; color: #0f172a; border-bottom: 1.5px solid #94a3b8;">
                      <th style="padding: ${bhcgHeadPad}; font-weight: 800; font-size: ${Math.max(9, bhcgFontSize - 1)}px; text-align: left; border-right: 1px solid #cbd5e1; width: 38%; letter-spacing: 0.3px;">
                        GESTATIONAL AGE (WEEKS SINCE LMP*)
                      </th>
                      <th style="padding: ${bhcgHeadPad}; font-weight: 800; font-size: ${Math.max(9, bhcgFontSize - 1)}px; text-align: center; border-right: 1px solid #cbd5e1; width: 34%; letter-spacing: 0.3px;">
                        REFERENCE INTERVAL (${escapeHtml(unit)})
                      </th>
                      <th style="padding: ${bhcgHeadPad}; font-weight: 800; font-size: ${Math.max(9, bhcgFontSize - 1)}px; text-align: left; width: 28%; letter-spacing: 0.3px;">
                        PHYSIOLOGICAL STAGE
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    ${bhcgRowsHtml}
                  </tbody>
                </table>
              </div>

              ${notesText ? `
                <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3px solid #475569; border-radius: 6px; padding: ${isA5 ? '5px 10px' : '7px 12px'}; margin-top: ${isA5 ? '6px' : '10px'}; font-size: ${Math.max(9.5, bhcgFontSize - 0.5)}px; color: #1e293b; text-align: left; direction: ltr;" dir="ltr">
                  <strong style="color: #0f172a; display: block; margin-bottom: 2px;">Laboratory Notes &amp; Remarks:</strong>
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
      const cultSecPad = isA5 ? '4px 10px' : '5.5px 12px';
      const cultCellPad = isA5 ? '3.5px 7px' : '5.5px 10px';
      const cultMetaPad = isA5 ? '6px 10px' : '8px 12px';

      const half = Math.ceil(sortedAntibiogram.length / 2);
      const leftCol = sortedAntibiogram.slice(0, half);
      const rightCol = sortedAntibiogram.slice(half);

      let dualRowsHtml = '';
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
            ? ` <span style="font-size:${Math.max(8, cultFontSize - 2)}px; color:#64748b; font-weight:600;">(${escapeHtml(entry.disk)})</span>`
            : '';
          const zoneCellHtml = hasAnyZone
            ? `<td style="padding:${cultCellPad}; text-align:center; font-family:monospace; font-weight:700; color:#475569; white-space:nowrap;">${entry.zoneMm ? `${escapeHtml(entry.zoneMm)} mm` : '-'}</td>`
            : '';
          return `
            <td style="padding:${cultCellPad}; font-weight:700; color:#0f172a;">${escapeHtml(entry.name)}${diskHtml}</td>
            ${zoneCellHtml}
            <td style="padding:${cultCellPad}; text-align:center; ${dividerCss}">${renderCultureSirBadge(entry.interp, isA5)}</td>
          `;
        };

        dualRowsHtml += `
          <tr style="background:${rowBg}; border-bottom:1px solid #e2e8f0; page-break-inside:avoid;">
            ${renderHalfCells(L, true)}
            ${renderHalfCells(R, false)}
          </tr>
        `;
      }

      const antibiogramSectionHtml = sortedAntibiogram.length > 0
        ? `
          <div style="border: 1px solid #cbd5e1; border-radius: 7px; overflow: hidden; margin-bottom: ${isA5 ? '7px' : '10px'};">
            <div style="background: #f1f5f9; padding: ${cultSecPad}; font-size: ${Math.max(9.5, cultFontSize - 0.5)}px; font-weight: 800; color: #0f172a; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
              <span>2. ANTIMICROBIAL SUSCEPTIBILITY PROFILE (ANTIBIOGRAM)</span>
              <div style="display: flex; gap: 10px; font-size: ${Math.max(8.5, cultFontSize - 1.5)}px;">
                <span style="color:#166534;">&#9679; Sensitive (S): <strong>${sCount}</strong></span>
                <span style="color:#92400e;">&#9679; Intermediate (I): <strong>${iCount}</strong></span>
                <span style="color:#991b1b;">&#9679; Resistant (R): <strong>${rCount}</strong></span>
              </div>
            </div>
            <table style="width: 100%; border-collapse: collapse; font-size: ${cultFontSize}px;">
              <thead>
                <tr style="background: #0f172a; color: #ffffff; font-size: ${Math.max(8.5, cultFontSize - 1.5)}px; letter-spacing: 0.3px;">
                  <th style="padding: ${isA5 ? '4.5px 7px' : '6px 10px'}; text-align: left; width: ${hasAnyZone ? '31%' : '40%'};">ANTIBIOTIC AGENT</th>
                  ${hasAnyZone ? `<th style="padding: ${isA5 ? '4.5px 5px' : '6px 6px'}; text-align: center; width: 9%;">ZONE</th>` : ''}
                  <th style="padding: ${isA5 ? '4.5px 6px' : '6px 8px'}; text-align: center; width: 10%; border-right: 2px solid #475569;">RESULT</th>
                  <th style="padding: ${isA5 ? '4.5px 7px' : '6px 10px'}; text-align: left; width: ${hasAnyZone ? '31%' : '40%'};">ANTIBIOTIC AGENT</th>
                  ${hasAnyZone ? `<th style="padding: ${isA5 ? '4.5px 5px' : '6px 6px'}; text-align: center; width: 9%;">ZONE</th>` : ''}
                  <th style="padding: ${isA5 ? '4.5px 6px' : '6px 8px'}; text-align: center; width: 10%;">RESULT</th>
                </tr>
              </thead>
              <tbody>
                ${dualRowsHtml}
              </tbody>
            </table>
            <div style="background: #f8fafc; padding: ${isA5 ? '4px 10px' : '5px 12px'}; border-top: 1px solid #cbd5e1; font-size: ${Math.max(8, cultFontSize - 2)}px; color: #475569; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
              <span><strong>Legend:</strong> <strong>S</strong> = Susceptible (Therapeutically Effective) &nbsp;|&nbsp; <strong>I</strong> = Intermediate (Dose-Dependent) &nbsp;|&nbsp; <strong>R</strong> = Resistant (Ineffective)</span>
              <span style="white-space: nowrap; font-weight: 700;">CLSI Breakpoints</span>
            </div>
          </div>
        `
        : isSterile
          ? `
            <div style="border: 1.5px solid #86efac; background: #f0fdf4; border-radius: 8px; padding: ${isA5 ? '12px 14px' : '18px 20px'}; text-align: center; margin-bottom: ${isA5 ? '7px' : '10px'};">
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
            <div style="border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 7px; padding: ${isA5 ? '8px 12px' : '12px 16px'}; text-align: center; color: #475569; font-size: ${cultFontSize}px; font-weight: 600; margin-bottom: ${isA5 ? '7px' : '10px'};">
              Antimicrobial susceptibility panel not performed for this isolate.
            </div>
          `;

      renderedPages.push(`
        <div class="${containerClass} ${renderedPages.length > 0 ? 'page-break' : ''}">
          ${renderWatermark()}
          <div class="report-main-content">
            ${renderPrintHeader(headerParams)}
            ${renderPatientMetaBox(patientBoxParams)}

            <!-- Full-Width Clinical Report for Microbiology Culture & Antibiogram (Model 1) -->
            <div style="margin-top: ${isA5 ? '4px' : '6px'}; margin-bottom: ${isA5 ? '8px' : '12px'}; text-align: left;" dir="ltr">
              <!-- Top Full-Width Clinical Banner -->
              <div style="background: ${accentColor}; color: #ffffff; padding: ${isA5 ? '6px 12px' : '9px 15px'}; border-radius: 7px; margin-bottom: ${isA5 ? '7px' : '11px'}; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <div>
                  <div style="font-size: ${isA5 ? specialFormFontSize + 0.5 : specialFormFontSize + 1.5}px; font-weight: 900; letter-spacing: 0.4px; text-transform: uppercase;">
                    MICROBIOLOGY CULTURE &amp; ANTIBIOGRAM REPORT
                  </div>
                  <div style="font-size: ${Math.max(8.5, specialFormFontSize - 2)}px; opacity: 0.92; font-weight: 600;">
                    Clinical Bacteriology &amp; Antimicrobial Susceptibility &bull; ${testTitle}
                  </div>
                </div>
                <div style="background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.3); padding: 3px 10px; border-radius: 5px; font-size: ${Math.max(8.5, specialFormFontSize - 2.5)}px; font-weight: 800; white-space: nowrap;">
                  CLSI / KIRBY-BAUER STANDARD
                </div>
              </div>

              <!-- Section 1: Specimen & Bacteriological Isolation Summary -->
              <div style="border: 1px solid #cbd5e1; border-radius: 7px; overflow: hidden; margin-bottom: ${isA5 ? '7px' : '11px'};">
                <div style="background: #f1f5f9; padding: ${cultSecPad}; font-size: ${Math.max(9.5, cultFontSize - 0.5)}px; font-weight: 800; color: #0f172a; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;">
                  <span>1. SPECIMEN &amp; BACTERIOLOGICAL ISOLATION SUMMARY</span>
                  <span style="color: ${isPositive ? '#dc2626' : isSterile ? '#15803d' : '#475569'}; font-weight: 900;">
                    &#9679; ${isPositive ? 'POSITIVE ISOLATION' : isSterile ? 'STERILE / NO GROWTH' : 'CULTURE REPORT'}
                  </span>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; background: #ffffff; font-size: ${cultFontSize}px;">
                  <div style="padding: ${cultMetaPad}; border-bottom: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0;">
                    <div style="font-size: ${Math.max(8, cultFontSize - 2)}px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.3px;">Specimen Source</div>
                    <div style="font-weight: 800; color: #0f172a; margin-top: 2px;">${escapeHtml(specimen)}</div>
                  </div>
                  <div style="padding: ${cultMetaPad}; border-bottom: 1px solid #e2e8f0;">
                    <div style="font-size: ${Math.max(8, cultFontSize - 2)}px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.3px;">Colony Count &amp; Incubation</div>
                    <div style="font-weight: 800; color: #0f172a; margin-top: 2px;">${escapeHtml(colonyCount)}</div>
                  </div>
                  <div style="padding: ${cultMetaPad}; border-right: 1px solid #e2e8f0;">
                    <div style="font-size: ${Math.max(8, cultFontSize - 2)}px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.3px;">Direct Gram Stain &amp; Microscopy</div>
                    <div style="font-weight: 700; color: #1e293b; margin-top: 2px;">${escapeHtml(gramStain)}</div>
                  </div>
                  <div style="padding: ${cultMetaPad}; background: ${isPositive ? '#fef2f2' : isSterile ? '#f0fdf4' : '#f8fafc'}; border-left: 3.5px solid ${isPositive ? '#dc2626' : isSterile ? '#16a34a' : accentColor};">
                    <div style="font-size: ${Math.max(8, cultFontSize - 2)}px; font-weight: 800; color: ${isPositive ? '#991b1b' : isSterile ? '#166534' : '#475569'}; text-transform: uppercase; letter-spacing: 0.3px;">Isolated Microorganism</div>
                    <div style="font-size: ${cultFontSize + 1.5}px; font-weight: 900; color: ${isPositive ? '#dc2626' : isSterile ? '#15803d' : '#0f172a'}; font-style: ${isPositive ? 'italic' : 'normal'}; margin-top: 2px;">
                      ${escapeHtml(organism)}
                    </div>
                  </div>
                </div>
              </div>

              <!-- Section 2: Antibiogram or Sterile Confirmation -->
              ${antibiogramSectionHtml}

              ${notesText ? `
                <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid ${accentColor}; border-radius: 6px; padding: ${isA5 ? '5px 10px' : '7px 12px'}; font-size: ${Math.max(9.5, cultFontSize - 0.5)}px; color: #1e293b; text-align: left; direction: ltr;" dir="ltr">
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
        sec !== formType.toLowerCase()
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
        const rbcMorph = pick('rbcMorphology', 'rbc', 'redBloodCells') || 'Normocytic normochromic red blood cells. No significant poikilocytosis or nucleated RBCs seen.';
        const wbcMorph = pick('wbcMorphology', 'wbc', 'whiteBloodCells') || 'Normal total and differential leukocyte distribution. Mature morphology without toxic granulation or blasts.';
        const pltMorph = pick('plateletsMorphology', 'plateletMorphology', 'platelets', 'pltMorphology', 'plt') || 'Adequate platelet number with normal granularity; no platelet clumping observed.';
        const parasites = pick('parasites', 'bloodParasites', 'hemoparasites') || 'No malaria parasites or other hemoparasites seen.';
        const impression = pick('diagnosticImpression', 'impression', 'conclusion', 'diagnosis');
        const recommendation = pick('recommendation', 'recommendations', 'notes', 'comment');

        const morphSections = [
          { title: 'RED BLOOD CELLS (ERYTHROCYTES) MORPHOLOGY', code: 'RBCs', value: rbcMorph, accent: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
          { title: 'WHITE BLOOD CELLS (LEUKOCYTES) MORPHOLOGY', code: 'WBCs', value: wbcMorph, accent: '#0284c7', bg: '#f0f9ff', border: '#bae6fd' },
          { title: 'PLATELETS (THROMBOCYTES) MORPHOLOGY', code: 'PLTs', value: pltMorph, accent: '#d97706', bg: '#fffbeb', border: '#fde68a' },
          { title: 'BLOOD PARASITES / HEMOPARASITES SCREEN', code: 'PARASITES', value: parasites, accent: '#059669', bg: '#ecfdf5', border: '#a7f3d0' },
        ];

        renderedPages.push(`
          <div class="${containerClass}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: 8px;">
                <div style="background: linear-gradient(135deg, #7f1d1d 0%, #b91c1c 100%); color: #ffffff; padding: 10px 16px; border-radius: 8px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: ${specialFormFontSize + 2}px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase;">PERIPHERAL BLOOD SMEAR &amp; MORPHOLOGY REPORT</div>
                    <div style="font-size: 11px; opacity: 0.9;">Microscopic Hematology Consultative Evaluation • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.2); padding: 3px 10px; border-radius: 6px; font-size: 10px; font-weight: 800;">LEISHMAN / WRIGHT STAIN</span>
                </div>

                <div style="display: flex; flex-direction: column; gap: 10px;">
                  ${morphSections.map(secItem => `
                    <div style="border: 1px solid ${secItem.border}; border-left: 4px solid ${secItem.accent}; border-radius: 6px; background: #ffffff; padding: 10px 14px; box-shadow: 0 1px 2px rgba(0,0,0,0.02);">
                      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                        <span style="font-size: ${specialFormFontSize - 1}px; font-weight: 900; color: ${secItem.accent}; letter-spacing: 0.4px;">${secItem.title}</span>
                        <span style="font-size: 9.5px; font-weight: 800; background: ${secItem.bg}; color: ${secItem.accent}; padding: 1px 7px; border-radius: 4px;">${secItem.code}</span>
                      </div>
                      <div style="font-size: ${specialFormFontSize}px; color: #0f172a; line-height: 1.5; font-weight: 600;">${escapeHtml(secItem.value)}</div>
                    </div>
                  `).join('')}
                </div>
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
      } else if (formType === 'BODY_FLUID') {
        const fluidType = pick('fluidType', 'specimenType', 'sampleType') || 'Serous / Body Fluid';
        const physRows = [
          { label: 'Volume', val: pick('volume'), unit: 'mL' },
          { label: 'Color', val: pick('color') || 'Pale Yellow', unit: '' },
          { label: 'Appearance', val: pick('appearance', 'turbidity') || 'Clear', unit: '' },
          { label: 'Coagulum / Clot', val: pick('coagulum', 'clot') || 'Absent', unit: '' },
          { label: 'Viscosity', val: pick('viscosity') || 'Normal', unit: '' },
          { label: 'Specific Gravity', val: pick('specificGravity', 'sg') || '-', unit: '' },
        ];
        const chemRows = [
          { label: 'Total Protein', val: pick('protein', 'totalProtein') || '-', unit: 'g/dL' },
          { label: 'Fluid Glucose', val: pick('glucose') || '-', unit: 'mg/dL' },
          { label: 'Fluid LDH', val: pick('ldh') || '-', unit: 'U/L' },
          { label: 'Fluid Albumin', val: pick('albumin') || '-', unit: 'g/dL' },
          { label: 'Rivalta / Pandy Test', val: pick('globulin', 'rivalta', 'pandy', 'globulinTest') || 'Negative', unit: '' },
          { label: 'ADA (Adenosine Deaminase)', val: pick('ada', 'adenosineDeaminase') || '-', unit: 'U/L' },
        ];
        const microRows = [
          { label: 'Total WBC Count', val: pick('totalWbc', 'wbcCount', 'wbc') || '-', unit: 'cells/µL' },
          { label: 'Neutrophils (Polymorphs)', val: pick('neutrophils', 'polymorphs') || '-', unit: '%' },
          { label: 'Lymphocytes (Mononuclears)', val: pick('lymphocytes', 'mononuclears') || '-', unit: '%' },
          { label: 'RBC Count', val: pick('rbcCount', 'rbc') || '-', unit: 'cells/µL' },
          { label: 'Gram Stain', val: pick('gramStain') || 'No organisms seen', unit: '' },
          { label: 'Ziehl-Neelsen (AFB) Stain', val: pick('znStain', 'afbStain') || 'Negative for AFB', unit: '' },
          { label: 'Crystals / Cytology', val: pick('crystals', 'cytology') || 'None detected', unit: '' },
        ];
        const impression = pick('impression', 'classification', 'notes', 'comment');

        renderedPages.push(`
          <div class="${containerClass}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: 8px;">
                <div style="background: linear-gradient(135deg, #0f172a 0%, #0369a1 100%); color: #ffffff; padding: 10px 16px; border-radius: 8px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: ${specialFormFontSize + 2}px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase;">BODY FLUID COMPREHENSIVE ANALYSIS REPORT</div>
                    <div style="font-size: 11px; opacity: 0.9;">Physical, Biochemical &amp; Cytological Examination • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.22); padding: 4px 12px; border-radius: 6px; font-size: 11px; font-weight: 900;">SPECIMEN: ${escapeHtml(fluidType.toUpperCase())}</span>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
                  <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                    <div style="background: #0284c7; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: 6px 12px;">1. PHYSICAL EXAMINATION</div>
                    <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;">
                      <tbody>
                        ${physRows.map((r, i) => `
                          <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                            <td style="padding: 5px 10px; font-weight: 700; color: #334155;">${escapeHtml(r.label)}</td>
                            <td style="padding: 5px 10px; font-weight: 800; color: #0f172a; text-align: right;">${escapeHtml(r.val || '-')} ${r.unit && r.val && r.val !== '-' ? `<span style="font-size:10px;color:#64748b;">${escapeHtml(r.unit)}</span>` : ''}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>

                  <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                    <div style="background: #0d9488; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: 6px 12px;">2. BIOCHEMICAL EXAMINATION</div>
                    <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;">
                      <tbody>
                        ${chemRows.map((r, i) => `
                          <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                            <td style="padding: 5px 10px; font-weight: 700; color: #334155;">${escapeHtml(r.label)}</td>
                            <td style="padding: 5px 10px; font-weight: 800; color: #0f172a; text-align: right;">${escapeHtml(r.val || '-')} ${r.unit && r.val && r.val !== '-' ? `<span style="font-size:10px;color:#64748b;">${escapeHtml(r.unit)}</span>` : ''}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                  <div style="background: #1e293b; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: 6px 12px;">3. MICROSCOPIC, CELL DIFFERENTIAL &amp; MICROBIOLOGICAL STAIN</div>
                  <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;">
                    <tbody>
                      ${microRows.map((r, i) => `
                        <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                          <td style="padding: 6px 12px; font-weight: 700; color: #334155; width: 45%;">${escapeHtml(r.label)}</td>
                          <td style="padding: 6px 12px; font-weight: 800; color: #0f172a;">${escapeHtml(r.val || '-')} ${r.unit && r.val && r.val !== '-' ? `<span style="font-size:10.5px;color:#64748b;">${escapeHtml(r.unit)}</span>` : ''}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
      } else if (formType === 'STONE_ANALYSIS') {
        const stoneWeightRaw = pick('weight', 'weightMg');
        const physRows = [
          { label: 'Number of Calculi', val: pick('stoneCount', 'number', 'count') || '1' },
          { label: 'Dry Weight', val: stoneWeightRaw ? (/mg/i.test(stoneWeightRaw) ? stoneWeightRaw : `${stoneWeightRaw} mg`) : '-' },
          { label: 'Dimensions / Size', val: pick('size', 'dimensions') ? `${pick('size', 'dimensions')}` : '-' },
          { label: 'Macroscopic Color', val: pick('color') || 'Brownish / Dark Yellow' },
          { label: 'External Shape', val: pick('shape') || 'Irregular / Jagged' },
          { label: 'Surface Texture', val: pick('surface') || 'Rough / Crystalline' },
          { label: 'Consistency / Hardness', val: pick('consistency', 'hardness') || 'Hard' },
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

        renderedPages.push(`
          <div class="${containerClass}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: 8px;">
                <div style="background: linear-gradient(135deg, #78350f 0%, #d97706 100%); color: #ffffff; padding: 10px 16px; border-radius: 8px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: ${specialFormFontSize + 2}px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase;">URINARY / RENAL CALCULUS (STONE) ANALYSIS</div>
                    <div style="font-size: 11px; opacity: 0.92;">Morphological &amp; Quantitative Chemical Composition • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.22); padding: 4px 10px; border-radius: 6px; font-size: 10.5px; font-weight: 800;">CHEMICAL / FTIR ANALYSIS</span>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1.3fr; gap: 14px;">
                  <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                    <div style="background: #92400e; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: 6px 12px;">1. MACROSCOPIC &amp; PHYSICAL PROPERTIES</div>
                    <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;">
                      <tbody>
                        ${physRows.map((r, i) => `
                          <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#fffbeb' : '#ffffff'};">
                            <td style="padding: 6px 10px; font-weight: 700; color: #475569;">${escapeHtml(r.label)}</td>
                            <td style="padding: 6px 10px; font-weight: 800; color: #0f172a; text-align: right;">${escapeHtml(r.val)}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>

                  <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                    <div style="background: #0f172a; color: #fff; font-weight: 800; font-size: ${specialFormFontSize - 1}px; padding: 6px 12px;">2. QUANTITATIVE CHEMICAL COMPOSITION</div>
                    <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;">
                      <thead>
                        <tr style="background: #f1f5f9; border-bottom: 1px solid #cbd5e1; font-size: 10.5px; color: #475569;">
                          <th style="padding: 5px 10px; text-align: left;">Constituent Compound</th>
                          <th style="padding: 5px 10px; text-align: right;">Result / %</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${compRows.map((c, i) => {
                          const rawC = c.val || 'Absent (0%)';
                          const numPct = parseFloat(rawC.replace(/[^0-9.]/g, ''));
                          const isPos = (!isNaN(numPct) && numPct > 0) || /positive|\+|present/i.test(rawC);
                          return `
                            <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                              <td style="padding: 6px 10px; font-weight: 700; color: #1e293b;">${escapeHtml(c.name)}</td>
                              <td style="padding: 6px 10px; font-weight: 900; color: ${isPos ? '#b45309' : '#64748b'}; text-align: right;">
                                ${escapeHtml(!isNaN(numPct) && !rawC.includes('%') ? `${rawC}%` : rawC)}
                              </td>
                            </tr>
                          `;
                        }).join('')}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
      } else if (formType === 'COAG_PROFILE') {
        const ptControl = pick('ptControl', 'controlPt') || '12.0';
        const coagParams = [
          { name: 'Prothrombin Time (PT)', val: pick('ptPatient', 'pt', 'prothrombinTime'), unit: 'sec', ref: `11.0 - 13.5 (Control: ${ptControl} sec)`, low: 11.0, high: 13.5 },
          { name: 'International Normalized Ratio (INR)', val: pick('inr'), unit: 'Ratio', ref: '0.8 - 1.2 (Therapeutic Warfarin: 2.0 - 3.0)', low: 0.8, high: 1.2 },
          { name: 'Activated Partial Thromboplastin Time (aPTT)', val: pick('apttPatient', 'aptt', 'ptt'), unit: 'sec', ref: '25.0 - 35.0', low: 25.0, high: 35.0 },
          { name: 'Plasma Fibrinogen (Clauss)', val: pick('fibrinogen'), unit: 'mg/dL', ref: '200 - 400', low: 200, high: 400 },
          { name: 'D-Dimer (Quantitative FEU)', val: pick('dDimer', 'ddimer'), unit: 'µg/mL FEU', ref: '< 0.50', low: null, high: 0.5 },
          { name: 'Bleeding Time (BT - Ivy)', val: pick('bleedingTime', 'bt'), unit: 'min', ref: '2.0 - 7.0', low: 2.0, high: 7.0 },
          { name: 'Clotting Time (CT - Lee & White)', val: pick('clottingTime', 'ct'), unit: 'min', ref: '4.0 - 10.0', low: 4.0, high: 10.0 },
          { name: 'Platelet Count (PLT)', val: pick('platelets', 'plt'), unit: '×10³/µL', ref: '150 - 450', low: 150, high: 450 },
        ].filter(row => row.val !== '' || ['Prothrombin Time (PT)', 'International Normalized Ratio (INR)', 'Activated Partial Thromboplastin Time (aPTT)'].includes(row.name));

        const therapy = pick('anticoagulantTherapy', 'therapy');
        const impression = pick('impression', 'notes', 'comment');

        renderedPages.push(`
          <div class="${containerClass}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: 8px;">
                <div style="background: linear-gradient(135deg, #1e1b4b 0%, #4338ca 100%); color: #ffffff; padding: 10px 16px; border-radius: 8px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: ${specialFormFontSize + 2}px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase;">HEMOSTASIS &amp; COAGULATION PROFILE REPORT</div>
                    <div style="font-size: 11px; opacity: 0.9;">Citrated Plasma Coagulation Cascade Evaluation • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.2); padding: 4px 10px; border-radius: 6px; font-size: 10.5px; font-weight: 800;">3.2% SODIUM CITRATE</span>
                </div>

                ${therapy ? `
                  <div style="margin-bottom: 10px; background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 6px; padding: 6px 12px; font-size: ${specialFormFontSize - 1}px; color: #312e81;">
                    <strong>Anticoagulant / Clinical Context:</strong> <span style="margin-left: 6px; font-weight: 700;">${escapeHtml(therapy)}</span>
                  </div>
                ` : ''}

                <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
                  <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;">
                    <thead>
                      <tr style="background: #1e293b; color: #ffffff;">
                        <th style="padding: 8px 12px; text-align: left; width: 42%;">COAGULATION PARAMETER</th>
                        <th style="padding: 8px 12px; text-align: center; width: 18%;">RESULT</th>
                        <th style="padding: 8px 12px; text-align: center; width: 12%;">UNIT</th>
                        <th style="padding: 8px 12px; text-align: left; width: 28%;">REFERENCE INTERVAL</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${coagParams.map((r, i) => {
                        const num = parseFloat(r.val);
                        const isHigh = !isNaN(num) && r.high !== null && num > r.high;
                        const isLow = !isNaN(num) && r.low !== null && num < r.low;
                        const isAbn = isHigh || isLow;
                        const clr = isHigh ? '#dc2626' : isLow ? '#2563eb' : '#0f172a';
                        const arrow = isHigh ? ' ↑' : isLow ? ' ↓' : '';
                        return `
                          <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                            <td style="padding: 8px 12px; font-weight: 700; color: #0f172a;">${escapeHtml(r.name)}</td>
                            <td style="padding: 8px 12px; text-align: center; font-weight: ${isAbn ? 900 : 700}; color: ${clr};">
                              ${escapeHtml(r.val || '-')}${arrow ? `<strong style="margin-left:3px;">${arrow}</strong>` : ''}
                            </td>
                            <td style="padding: 8px 12px; text-align: center; color: #475569; font-size: ${specialFormFontSize - 1}px;">${escapeHtml(r.unit)}</td>
                            <td style="padding: 8px 12px; color: #334155; font-size: ${specialFormFontSize - 1}px;">${escapeHtml(r.ref)}</td>
                          </tr>
                        `;
                      }).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
      } else if (formType === 'OGTT_CURVE') {
        const glucoseLoad = pick('glucoseLoad', 'load') || '75g Anhydrous Oral Glucose';
        const timePoints = [
          { min: 0, label: 'Fasting (0 min - Basal)', blood: pick('fastingBlood', 'fasting', 'g0', 'glucose0', 'min0'), urine: pick('fastingUrine', 'urineFasting', 'u0', 'urine0') || 'Negative', cutoff: 99, refText: '70 - 99 mg/dL (Normal Fasting)' },
          { min: 30, label: '30 Minutes Post-Glucose', blood: pick('hour05Blood', 'min30', 'g30', 'glucose30'), urine: pick('hour05Urine', 'urine30', 'u30') || 'Negative', cutoff: 180, refText: '< 180 mg/dL' },
          { min: 60, label: '60 Minutes (1 Hour) Post-Glucose', blood: pick('hour1Blood', 'min60', 'g60', 'glucose60', '1hr'), urine: pick('hour1Urine', 'urine60', 'u60') || 'Negative', cutoff: 180, refText: '< 180 mg/dL' },
          { min: 90, label: '90 Minutes (1.5 Hours) Post-Glucose', blood: pick('hour15Blood', 'min90', 'g90', 'glucose90'), urine: pick('hour15Urine', 'urine90', 'u90') || 'Negative', cutoff: 160, refText: '< 160 mg/dL' },
          { min: 120, label: '120 Minutes (2 Hours) Post-Glucose', blood: pick('hour2Blood', 'min120', 'g120', 'glucose120', '2hr'), urine: pick('hour2Urine', 'urine120', 'u120') || 'Negative', cutoff: 140, refText: '< 140 mg/dL (Normal) | 140-199 (IGT) | >= 200 (Diabetic)' },
          { min: 180, label: '180 Minutes (3 Hours) Post-Glucose', blood: pick('hour3Blood', 'min180', 'g180', 'glucose180', '3hr'), urine: pick('hour3Urine', 'urine180', 'u180') || 'Negative', cutoff: 140, refText: '< 140 mg/dL' },
        ].filter((tp, idx) => tp.blood !== '' || idx === 0 || idx === 2 || idx === 4);

        const plottedPoints = timePoints
          .map((tp, idx) => ({ ...tp, idx, numVal: parseFloat(tp.blood) }))
          .filter(tp => !isNaN(tp.numVal));

        // Build SVG glycemic curve chart
        const svgW = 540;
        const svgH = isA5 ? 130 : 170;
        const padL = 44;
        const padR = 24;
        const padT = 18;
        const padB = 28;
        const plotW = svgW - padL - padR;
        const plotH = svgH - padT - padB;
        const maxVal = Math.max(240, ...plottedPoints.map(p => p.numVal + 20));
        const minVal = 40;
        const xForIdx = (i: number, total: number) => padL + (total <= 1 ? plotW / 2 : (i / (total - 1)) * plotW);
        const yForVal = (v: number) => padT + plotH - ((Math.max(minVal, Math.min(maxVal, v)) - minVal) / (maxVal - minVal)) * plotH;

        const ptsCoords = timePoints.map((tp, i) => {
          const nv = parseFloat(tp.blood);
          return {
            x: xForIdx(i, timePoints.length),
            y: isNaN(nv) ? null : yForVal(nv),
            nv,
            label: `${tp.min}m`,
          };
        });
        const validCoords = ptsCoords.filter(p => p.y !== null) as Array<{ x: number; y: number; nv: number; label: string }>;
        const polyPoints = validCoords.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const y140 = yForVal(140);
        const y200 = yForVal(200);

        const impression = pick('interpretation', 'impression', 'classification', 'notes', 'comment');

        renderedPages.push(`
          <div class="${containerClass}">
            ${renderWatermark()}
            <div class="report-main-content">
              ${renderPrintHeader(headerParams)}
              ${renderPatientMetaBox(patientBoxParams)}

              <div dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin-top: 8px;">
                <div style="background: linear-gradient(135deg, #065f46 0%, #0d9488 100%); color: #ffffff; padding: 10px 16px; border-radius: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: ${specialFormFontSize + 2}px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase;">ORAL GLUCOSE TOLERANCE TEST (OGTT) &amp; GLYCEMIC CURVE</div>
                    <div style="font-size: 11px; opacity: 0.92;">Serial Venous Plasma Glucose &amp; Renal Threshold Evaluation • ${testTitle}</div>
                  </div>
                  <span style="background: rgba(255,255,255,0.22); padding: 4px 10px; border-radius: 6px; font-size: 10.5px; font-weight: 800;">LOAD: ${escapeHtml(glucoseLoad.toUpperCase())}</span>
                </div>

                <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: 12px;">
                  <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px;">
                    <thead>
                      <tr style="background: #0f172a; color: #ffffff;">
                        <th style="padding: 7px 12px; text-align: left;">SAMPLING TIMEPOINT</th>
                        <th style="padding: 7px 12px; text-align: center;">PLASMA GLUCOSE</th>
                        <th style="padding: 7px 12px; text-align: center;">URINE GLUCOSE</th>
                        <th style="padding: 7px 12px; text-align: left;">DIAGNOSTIC CUT-OFF (ADA/WHO)</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${timePoints.map((tp, i) => {
                        const nv = parseFloat(tp.blood);
                        const isHigh = !isNaN(nv) && nv > tp.cutoff;
                        return `
                          <tr style="border-bottom: 1px solid #e2e8f0; background: ${i % 2 === 1 ? '#f8fafc' : '#ffffff'};">
                            <td style="padding: 7px 12px; font-weight: 700; color: #0f172a;">${escapeHtml(tp.label)}</td>
                            <td style="padding: 7px 12px; text-align: center; font-weight: 900; color: ${isHigh ? '#dc2626' : '#0f172a'};">
                              ${escapeHtml(tp.blood || '-')} ${tp.blood ? '<span style="font-size:10px;font-weight:600;color:#64748b;">mg/dL</span>' : ''}${isHigh ? ' <strong style="color:#dc2626;">↑</strong>' : ''}
                            </td>
                            <td style="padding: 7px 12px; text-align: center; font-weight: 700; color: ${/pos|\+/i.test(tp.urine) ? '#dc2626' : '#059669'};">${escapeHtml(tp.urine)}</td>
                            <td style="padding: 7px 12px; font-size: ${specialFormFontSize - 1}px; color: #475569;">${escapeHtml(tp.refText)}</td>
                          </tr>
                        `;
                      }).join('')}
                    </tbody>
                  </table>
                </div>

                ${validCoords.length >= 2 ? `
                  <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; background: #ffffff; margin-bottom: 10px;">
                    <div style="font-size: 11px; font-weight: 900; color: #0f172a; margin-bottom: 6px; display: flex; justify-content: space-between;">
                      <span>GLYCEMIC RESPONSE CURVE (PLASMA GLUCOSE mg/dL vs. TIME)</span>
                      <span style="color: #dc2626; font-size: 10px;">--- 140 mg/dL (IGT Threshold) | --- 200 mg/dL (Diabetic Threshold)</span>
                    </div>
                    <svg width="100%" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}" style="display: block; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
                      <!-- Threshold lines -->
                      <line x1="${padL}" y1="${y140.toFixed(1)}" x2="${svgW - padR}" y2="${y140.toFixed(1)}" stroke="#f59e0b" stroke-width="1.2" stroke-dasharray="4,4" />
                      <text x="${padL - 6}" y="${(y140 + 3).toFixed(1)}" font-size="9" font-weight="700" fill="#d97706" text-anchor="end">140</text>
                      <line x1="${padL}" y1="${y200.toFixed(1)}" x2="${svgW - padR}" y2="${y200.toFixed(1)}" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="4,4" />
                      <text x="${padL - 6}" y="${(y200 + 3).toFixed(1)}" font-size="9" font-weight="700" fill="#dc2626" text-anchor="end">200</text>
                      <!-- Axes -->
                      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${svgH - padB}" stroke="#94a3b8" stroke-width="1.5" />
                      <line x1="${padL}" y1="${svgH - padB}" x2="${svgW - padR}" y2="${svgH - padB}" stroke="#94a3b8" stroke-width="1.5" />
                      <!-- Curve line -->
                      <polyline fill="none" stroke="#0d9488" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" points="${polyPoints}" />
                      <!-- Data points -->
                      ${validCoords.map(pt => `
                        <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4.5" fill="${pt.nv >= 200 ? '#dc2626' : pt.nv >= 140 ? '#d97706' : '#0d9488'}" stroke="#ffffff" stroke-width="1.5" />
                        <text x="${pt.x.toFixed(1)}" y="${(pt.y - 8).toFixed(1)}" font-size="10" font-weight="800" fill="#0f172a" text-anchor="middle">${pt.nv}</text>
                        <text x="${pt.x.toFixed(1)}" y="${svgH - 10}" font-size="9.5" font-weight="700" fill="#475569" text-anchor="middle">${pt.label}</text>
                      `).join('')}
                    </svg>
                  </div>
                ` : ''}
              </div>
            </div>

            <div class="report-footer-pinned">
              ${renderFooter(safeFooter, safeLabName)}
            </div>
          </div>
        `);
      }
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
