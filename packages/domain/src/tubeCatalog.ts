/**
 * @lab-manager/domain — Unified Tube Classification, CLSI GP41 Order of Draw,
 * Barcode Formatting & Parsing Engine (Single Source of Truth)
 */

import { normalizeSectionToEnglish } from './grouping';

export type TubeCode =
  | 'BLOOD_CULTURE'
  | 'CITRATE'
  | 'SST'
  | 'SST_HORMONES'
  | 'PLAIN'
  | 'HEPARIN'
  | 'EDTA'
  | 'ESR_BLACK'
  | 'FLUORIDE'
  | 'URINE'
  | 'STOOL'
  | 'SEMEN'
  | 'SWAB'
  | 'ALIQUOT';

export type TubeStatus =
  | 'PENDING_DRAW'
  | 'COLLECTED'
  | 'RECEIVED'
  | 'IN_ANALYSIS'
  | 'REJECTED';

export type TubeRejectionReasonCode =
  | 'HEMOLYZED'
  | 'CLOTTED'
  | 'QNS'
  | 'LIPEMIC'
  | 'WRONG_TUBE'
  | 'UNLABELED'
  | 'CONTAMINATED'
  | 'DELAYED_TRANSPORT'
  | 'OTHER';

export type BarcodeFormatMode =
  | 'SHORT_DASH'
  | 'NUMERIC_COMPACT'
  | 'PREFIXED'
  | 'SAMPLE_ONLY';

export type BarcodeLabelSizePreset =
  | '50x25'
  | '50x30'
  | '40x25'
  | '40x20'
  | '38x25'
  | '60x40'
  | 'custom';

export interface TubeDefinition {
  code: TubeCode;
  orderOfDraw: number;
  labelEn: string;
  labelAr: string;
  capColorAr: string;
  capColorEn: string;
  shortTagAr: string;
  shortTagEn: string;
  departmentName: string;
  colorHex: string;
  bgTint: string;
  isContainer: boolean;
  defaultVolumeMl?: string;
  handlingNoteAr?: string;
}

export const TUBE_DEFINITIONS: Record<TubeCode, TubeDefinition> = {
  BLOOD_CULTURE: {
    code: 'BLOOD_CULTURE',
    orderOfDraw: 1,
    labelEn: 'Blood Culture Bottle',
    labelAr: 'قنينة زرع الدم',
    capColorAr: 'معقم',
    capColorEn: 'Sterile',
    shortTagAr: 'زرع دم',
    shortTagEn: 'B.CULT',
    departmentName: 'Microbiology',
    colorHex: '#0f766e',
    bgTint: 'rgba(15, 118, 110, 0.14)',
    isContainer: true,
    defaultVolumeMl: '8-10 mL',
    handlingNoteAr: 'يُسحب أولاً بتعقيم كامل قبل أي أنبوب آخر',
  },
  CITRATE: {
    code: 'CITRATE',
    orderOfDraw: 2,
    labelEn: 'Sodium Citrate (3.2%)',
    labelAr: 'سترات الصوديوم (أزرق)',
    capColorAr: 'أزرق',
    capColorEn: 'Light Blue',
    shortTagAr: 'أنبوب أزرق',
    shortTagEn: 'CITRATE',
    departmentName: 'Coagulation',
    colorHex: '#0284c7',
    bgTint: 'rgba(2, 132, 199, 0.14)',
    isContainer: false,
    defaultVolumeMl: '2.7 mL',
    handlingNoteAr: 'تعبئة دقيقة حتى خط العلامة وتقليب هادئ 3-4 مرات',
  },
  SST: {
    code: 'SST',
    orderOfDraw: 3,
    labelEn: 'Serum Gel (SST)',
    labelAr: 'سيروم جل (أصفر)',
    capColorAr: 'أصفر',
    capColorEn: 'Yellow / Gold',
    shortTagAr: 'أنبوب أصفر',
    shortTagEn: 'SST',
    departmentName: 'Biochemistry',
    colorHex: '#d97706',
    bgTint: 'rgba(217, 119, 6, 0.14)',
    isContainer: false,
    defaultVolumeMl: '4-5 mL',
    handlingNoteAr: 'يُترك للتخثر 15-30 دقيقة قبل الطرد المركزي',
  },
  SST_HORMONES: {
    code: 'SST_HORMONES',
    orderOfDraw: 4,
    labelEn: 'Serum Gel — Hormones/Immuno',
    labelAr: 'سيروم هرمونات ومناعة (أصفر)',
    capColorAr: 'أصفر هرمونات',
    capColorEn: 'Gold (Immuno)',
    shortTagAr: 'أصفر هرمون',
    shortTagEn: 'SST-IMM',
    departmentName: 'Hormones & Immunology',
    colorHex: '#0891b2',
    bgTint: 'rgba(8, 145, 178, 0.14)',
    isContainer: false,
    defaultVolumeMl: '4-5 mL',
    handlingNoteAr: 'أنبوب سيروم مخصص لقسم الهرمونات والأمصال والمناعة',
  },
  PLAIN: {
    code: 'PLAIN',
    orderOfDraw: 5,
    labelEn: 'Plain / Clot Activator (Red)',
    labelAr: 'سيروم بدون جل (أحمر)',
    capColorAr: 'أحمر',
    capColorEn: 'Red',
    shortTagAr: 'أنبوب أحمر',
    shortTagEn: 'PLAIN',
    departmentName: 'Serology',
    colorHex: '#dc2626',
    bgTint: 'rgba(220, 38, 38, 0.14)',
    isContainer: false,
    defaultVolumeMl: '4 mL',
  },
  HEPARIN: {
    code: 'HEPARIN',
    orderOfDraw: 6,
    labelEn: 'Lithium Heparin (Green)',
    labelAr: 'هيبارين بلازما (أخضر)',
    capColorAr: 'أخضر',
    capColorEn: 'Green',
    shortTagAr: 'أنبوب أخضر',
    shortTagEn: 'HEP',
    departmentName: 'Stat Chemistry',
    colorHex: '#16a34a',
    bgTint: 'rgba(22, 163, 74, 0.14)',
    isContainer: false,
    defaultVolumeMl: '3-4 mL',
    handlingNoteAr: 'تقليب هادئ 8-10 مرات بدون رج',
  },
  EDTA: {
    code: 'EDTA',
    orderOfDraw: 7,
    labelEn: 'K2/K3 EDTA Whole Blood',
    labelAr: 'EDTA دم كامل (بنفسجي)',
    capColorAr: 'بنفسجي',
    capColorEn: 'Lavender / Purple',
    shortTagAr: 'أنبوب بنفسجي',
    shortTagEn: 'EDTA',
    departmentName: 'Hematology',
    colorHex: '#7c3aed',
    bgTint: 'rgba(124, 58, 237, 0.14)',
    isContainer: false,
    defaultVolumeMl: '2-3 mL',
    handlingNoteAr: 'تقليب هادئ 8-10 مرات فوراً لمنع التخثر الدقيق',
  },
  ESR_BLACK: {
    code: 'ESR_BLACK',
    orderOfDraw: 8,
    labelEn: 'ESR Sodium Citrate (Black)',
    labelAr: 'أنبوب ESR (أسود)',
    capColorAr: 'أسود',
    capColorEn: 'Black',
    shortTagAr: 'أنبوب أسود',
    shortTagEn: 'ESR',
    departmentName: 'Hematology (ESR)',
    colorHex: '#334155',
    bgTint: 'rgba(51, 65, 85, 0.16)',
    isContainer: false,
    defaultVolumeMl: '1.6 mL',
  },
  FLUORIDE: {
    code: 'FLUORIDE',
    orderOfDraw: 9,
    labelEn: 'Sodium Fluoride / Oxalate (Grey)',
    labelAr: 'فلورايد للسكر (رمادي)',
    capColorAr: 'رمادي',
    capColorEn: 'Grey',
    shortTagAr: 'أنبوب رمادي',
    shortTagEn: 'NaF',
    departmentName: 'Biochemistry (Glucose)',
    colorHex: '#64748b',
    bgTint: 'rgba(100, 116, 139, 0.15)',
    isContainer: false,
    defaultVolumeMl: '2 mL',
  },
  URINE: {
    code: 'URINE',
    orderOfDraw: 10,
    labelEn: 'Sterile Urine Cup',
    labelAr: 'عبوة إدرار معقمة',
    capColorAr: 'إدرار',
    capColorEn: 'Urine Cup',
    shortTagAr: 'عبوة إدرار',
    shortTagEn: 'URINE',
    departmentName: 'Urine (G.U.E)',
    colorHex: '#b45309',
    bgTint: 'rgba(180, 83, 9, 0.14)',
    isContainer: true,
  },
  STOOL: {
    code: 'STOOL',
    orderOfDraw: 11,
    labelEn: 'Sterile Stool Container',
    labelAr: 'عبوة خروج معقمة',
    capColorAr: 'خروج',
    capColorEn: 'Stool Cup',
    shortTagAr: 'عبوة خروج',
    shortTagEn: 'STOOL',
    departmentName: 'Stool (G.S.E)',
    colorHex: '#92400e',
    bgTint: 'rgba(146, 64, 14, 0.14)',
    isContainer: true,
  },
  SEMEN: {
    code: 'SEMEN',
    orderOfDraw: 12,
    labelEn: 'Sterile Semen Cup',
    labelAr: 'عبوة سائل منوي معقمة',
    capColorAr: 'منوي',
    capColorEn: 'Semen Cup',
    shortTagAr: 'عبوة منوي',
    shortTagEn: 'SEMEN',
    departmentName: 'Semen (S.F.A)',
    colorHex: '#059669',
    bgTint: 'rgba(5, 150, 105, 0.14)',
    isContainer: true,
  },
  SWAB: {
    code: 'SWAB',
    orderOfDraw: 13,
    labelEn: 'Culture Swab / Transport',
    labelAr: 'مسحة زرع بكتيري',
    capColorAr: 'مسحة',
    capColorEn: 'Swab',
    shortTagAr: 'مسحة زرع',
    shortTagEn: 'SWAB',
    departmentName: 'Microbiology',
    colorHex: '#be185d',
    bgTint: 'rgba(190, 24, 93, 0.14)',
    isContainer: true,
  },
  ALIQUOT: {
    code: 'ALIQUOT',
    orderOfDraw: 14,
    labelEn: 'Secondary / Aliquot Tube',
    labelAr: 'أنبوب فرعي / إضافي',
    capColorAr: 'فرعي',
    capColorEn: 'Aliquot',
    shortTagAr: 'أنبوب فرعي',
    shortTagEn: 'ALIQ',
    departmentName: 'Aliquot / Send-Out',
    colorHex: '#475569',
    bgTint: 'rgba(71, 85, 105, 0.15)',
    isContainer: false,
  },
};

export const TUBE_TYPE_OPTIONS: Array<{ value: TubeCode; labelAr: string; labelEn: string; colorHex: string }> = (
  Object.values(TUBE_DEFINITIONS) as TubeDefinition[]
)
  .sort((a, b) => a.orderOfDraw - b.orderOfDraw)
  .map((d) => ({
    value: d.code,
    labelAr: d.labelAr,
    labelEn: d.labelEn,
    colorHex: d.colorHex,
  }));

export const TUBE_REJECTION_REASONS: Array<{
  code: TubeRejectionReasonCode;
  labelAr: string;
  labelEn: string;
}> = [
  { code: 'HEMOLYZED', labelAr: 'انحلال الدم (Hemolyzed)', labelEn: 'Hemolyzed' },
  { code: 'CLOTTED', labelAr: 'تخثر العينة (Clotted)', labelEn: 'Clotted' },
  { code: 'QNS', labelAr: 'كمية غير كافية (QNS)', labelEn: 'Quantity Not Sufficient' },
  { code: 'LIPEMIC', labelAr: 'عينة دهنية شديدة (Lipemic)', labelEn: 'Severely Lipemic' },
  { code: 'WRONG_TUBE', labelAr: 'أنبوب خاطئ (Wrong Tube)', labelEn: 'Wrong Container/Tube' },
  { code: 'UNLABELED', labelAr: 'عينة بدون ملصق/خطأ تعريف', labelEn: 'Unlabeled / Mislabeled' },
  { code: 'CONTAMINATED', labelAr: 'تلوث العينة (Contaminated)', labelEn: 'Contaminated' },
  { code: 'DELAYED_TRANSPORT', labelAr: 'تأخر وصول العينة', labelEn: 'Delayed Transport' },
  { code: 'OTHER', labelAr: 'سبب آخر', labelEn: 'Other' },
];

export const BARCODE_LABEL_PRESETS: Record<
  Exclude<BarcodeLabelSizePreset, 'custom'>,
  { label: string; widthMm: number; heightMm: number; descriptionAr: string }
> = {
  '50x25': {
    label: '50 × 25 mm',
    widthMm: 50,
    heightMm: 25,
    descriptionAr: 'المقاس العالمي القياسي لأنابيب المختبرات (2" × 1")',
  },
  '50x30': {
    label: '50 × 30 mm',
    widthMm: 50,
    heightMm: 30,
    descriptionAr: 'مساحة أوسع لأسماء المرضى الطويلة والفحوصات المتعددة',
  },
  '40x25': {
    label: '40 × 25 mm',
    widthMm: 40,
    heightMm: 25,
    descriptionAr: 'ملصق متوسط ملائم للأنابيب الرفيعة',
  },
  '40x20': {
    label: '40 × 20 mm',
    widthMm: 40,
    heightMm: 20,
    descriptionAr: 'ملصق مدمج لأنابيب الأطفال والعينات الصغيرة',
  },
  '38x25': {
    label: '38 × 25 mm',
    widthMm: 38,
    heightMm: 25,
    descriptionAr: 'مقاس 1.5" × 1" الشائع في طابعات Zebra/TSC',
  },
  '60x40': {
    label: '60 × 40 mm',
    widthMm: 60,
    heightMm: 40,
    descriptionAr: 'ملصق كبير لعبوات الإدرار والخروج والزرع',
  },
};

export function resolveBarcodeLabelDimensions(settings?: {
  barcodeLabelSize?: string | null;
  barcodeLabelWidthMm?: number | null;
  barcodeLabelHeightMm?: number | null;
}): { preset: BarcodeLabelSizePreset; widthMm: number; heightMm: number } {
  const rawPreset = String(settings?.barcodeLabelSize || '50x25').trim() as BarcodeLabelSizePreset;
  if (rawPreset === 'custom') {
    const w = Number(settings?.barcodeLabelWidthMm);
    const h = Number(settings?.barcodeLabelHeightMm);
    return {
      preset: 'custom',
      widthMm: Number.isFinite(w) && w >= 25 && w <= 110 ? Math.round(w * 10) / 10 : 50,
      heightMm: Number.isFinite(h) && h >= 15 && h <= 80 ? Math.round(h * 10) / 10 : 25,
    };
  }
  const found = BARCODE_LABEL_PRESETS[rawPreset as Exclude<BarcodeLabelSizePreset, 'custom'>];
  if (found) {
    return { preset: rawPreset, widthMm: found.widthMm, heightMm: found.heightMm };
  }
  return { preset: '50x25', widthMm: 50, heightMm: 25 };
}

export interface TubeClassificationOptions {
  /** Separate Hormones / Immunology / Serology / Vitamins into their own Serum tube (default: true) */
  splitHormonesTube?: boolean;
  /** Separate ESR into dedicated ESR Black tube instead of sharing EDTA (default: false) */
  separateEsrTube?: boolean;
  /** Maximum number of tests placed on a single tube before splitting (default: 10) */
  maxTestsPerTube?: number;
}

export interface ClassifiableTestInput {
  sampleTestId?: string;
  testId?: string;
  code?: string | null;
  name?: string | null;
  category?: string | null;
  sampleType?: string | null;
  tubeType?: string | null;
  categoryUserEdited?: boolean | null;
}

export interface ClassifiedTubeTest {
  sampleTestId?: string;
  testId?: string;
  code: string;
  name: string;
  tubeCode: TubeCode;
  definition: TubeDefinition;
  departmentName: string;
  partitionKey: string;
}

export interface PlannedTube {
  tubeSequence: number;
  tubeCode: TubeCode;
  tubeLabel: string;
  capColorAr: string;
  capColorEn: string;
  shortTagAr: string;
  shortTagEn: string;
  departmentName: string;
  colorHex: string;
  bgTint: string;
  isContainer: boolean;
  orderOfDraw: number;
  handlingNoteAr?: string;
  tests: Array<{
    sampleTestId?: string;
    testId?: string;
    code: string;
    name: string;
  }>;
}

const CITRATE_CODES = new Set([
  'PT',
  'PT-INR',
  'INR',
  'PTT',
  'APTT',
  'DDIMER',
  'D-DIMER',
  'FIBRINOGEN',
  'TT',
  'COAG',
]);

const EDTA_CODES = new Set([
  'CBC',
  'HB',
  'HGB',
  'PLT',
  'PCV',
  'HCT',
  'WBC',
  'RBC',
  'BG',
  'BLOOD-GROUP',
  'ABO',
  'RH',
  'HBA1C',
  'A1C',
  'RETICS',
  'RETIC',
  'BF',
  'BLOOD-FILM',
  'G6PD',
  'HB-ELEC',
  'MALARIA',
  'COOMBS-D',
  'DIRECT-COOMBS',
]);

const SERUM_OVERRIDE_CODES = new Set(['FER', 'FERRITIN', 'IRON', 'TIBC', 'UIBC', 'TRANSFERRIN', 'COOMBS-I']);

const HORMONES_IMMUNO_CODES = new Set([
  'TSH',
  'FT4',
  'FT3',
  'T4',
  'T3',
  'PRL',
  'PROLACTIN',
  'FSH',
  'LH',
  'E2',
  'ESTRADIOL',
  'PROG',
  'PROGESTERONE',
  'TESTO',
  'TESTOSTERONE',
  'BHCG',
  'HCG',
  'AMH',
  'PTH',
  'CORTISOL',
  'ACTH',
  'GH',
  'DHEAS',
  'INSULIN',
  'CPEPTIDE',
  'C-PEPTIDE',
  'VITD',
  'VIT-D',
  'VITB12',
  'B12',
  'FOLATE',
  'FER',
  'FERRITIN',
  'CRP',
  'HS-CRP',
  'RF',
  'ASO',
  'ROSE',
  'BRUCELLA',
  'WIDAL',
  'TYPHOID',
  'HBSAG',
  'HCV',
  'HIV',
  'VDRL',
  'TPHA',
  'TOXO-IGG',
  'TOXO-IGM',
  'CMV-IGG',
  'CMV-IGM',
  'RUBELLA-IGG',
  'RUBELLA-IGM',
  'HSV',
  'ANA',
  'ANTI-DSDNA',
  'ANTI-CCP',
  'ANTI-TPO',
  'ANTI-TG',
  'IGE',
  'PSA',
  'PSA-TOT',
  'FPSA',
  'CEA',
  'CA125',
  'CA19-9',
  'CA15-3',
  'AFP',
  'TROPONIN',
  'TROP-I',
  'TROP-T',
  'PROC',
  'PCT',
  'IL6',
]);

const URINE_CODES = new Set([
  'GUE',
  'URINE',
  'MALB',
  'ACR',
  'URINE-PROT',
  'URINE-CULT',
  'URINE-CULTURE',
  'BENCE-JONES',
  'UPT',
  'PREG-URINE',
  'DRUG-SCREEN',
]);

const STOOL_CODES = new Set([
  'GSE',
  'STOOL',
  'FOBT',
  'OCCULT-BLOOD',
  'HP-AG',
  'HPYLORI-AG',
  'STOOL-CULT',
  'STOOL-CULTURE',
  'CALPROTECTIN',
  'ROTA-AG',
]);

const SEMEN_CODES = new Set(['SFA', 'SEMEN', 'SEMEN-ANALYSIS', 'SEMEN-CULTURE']);

/**
 * Resolves an explicit `TestCatalog.tubeType` string (from catalog DB or user customization)
 * into a canonical `TubeCode`, or returns null if unrecognized/empty.
 */
export function normalizeExplicitTubeType(rawTubeType?: string | null): TubeCode | null {
  const val = String(rawTubeType || '').trim();
  if (!val) return null;
  const upper = val.toUpperCase().replace(/[\s-]+/g, '_');

  if (upper in TUBE_DEFINITIONS) {
    return upper as TubeCode;
  }

  const lower = val.toLowerCase();
  if (lower.includes('blood culture') || lower.includes('زرع دم') || lower.includes('bactec')) {
    return 'BLOOD_CULTURE';
  }
  if (lower.includes('citrate') || lower.includes('سترات') || lower.includes('blue') || lower.includes('أزرق') || lower.includes('ازرق')) {
    return 'CITRATE';
  }
  if (lower.includes('esr') || lower.includes('black') || lower.includes('أسود') || lower.includes('اسود')) {
    return 'ESR_BLACK';
  }
  if (lower.includes('edta') || lower.includes('purple') || lower.includes('lavender') || lower.includes('بنفسجي')) {
    return 'EDTA';
  }
  if (lower.includes('heparin') || lower.includes('هيبارين') || lower.includes('green') || lower.includes('أخضر') || lower.includes('اخضر')) {
    return 'HEPARIN';
  }
  if (lower.includes('fluoride') || lower.includes('oxalate') || lower.includes('grey') || lower.includes('gray') || lower.includes('رمادي')) {
    return 'FLUORIDE';
  }
  if (lower.includes('hormone') || lower.includes('immuno') || lower.includes('هرمون') || lower.includes('مناعة')) {
    return 'SST_HORMONES';
  }
  if (lower.includes('plain') || lower.includes('red') || lower.includes('أحمر') || lower.includes('احمر')) {
    return 'PLAIN';
  }
  if (lower.includes('sst') || lower.includes('serum') || lower.includes('gel') || lower.includes('yellow') || lower.includes('gold') || lower.includes('سيروم') || lower.includes('أصفر') || lower.includes('اصفر')) {
    return 'SST';
  }
  if (lower.includes('urine') || lower.includes('إدرار') || lower.includes('ادرار') || lower.includes('بول')) {
    return 'URINE';
  }
  if (lower.includes('stool') || lower.includes('خروج') || lower.includes('براز')) {
    return 'STOOL';
  }
  if (lower.includes('semen') || lower.includes('سائل منوي') || lower.includes('منوي')) {
    return 'SEMEN';
  }
  if (lower.includes('swab') || lower.includes('مسحة') || lower.includes('مسحه') || lower.includes('culture')) {
    return 'SWAB';
  }
  if (lower.includes('aliquot') || lower.includes('فرعي')) {
    return 'ALIQUOT';
  }

  return null;
}

/**
 * Classifies a single test to its clinical collection tube/container.
 * Priority: explicit `tubeType` -> clinical code/sampleType/category rules.
 */
export function classifyTestToTubeSpec(
  test: ClassifiableTestInput,
  options: TubeClassificationOptions = {}
): ClassifiedTubeTest {
  const splitHormonesTube = options.splitHormonesTube !== false; // default true
  const separateEsrTube = options.separateEsrTube === true; // default false

  const rawCode = String(test.code || test.name || test.testId || 'TEST').trim();
  const code = rawCode.toUpperCase();
  const name = String(test.name || rawCode).trim();
  const rawCategory = String(test.category || '').trim();
  const category = rawCategory.toLowerCase();
  const sampleType = String(test.sampleType || '').trim().toLowerCase();
  const combined = `${code} ${name.toLowerCase()} ${sampleType} ${category}`;

  const userEditedDept =
    Boolean(test.categoryUserEdited) && rawCategory ? normalizeSectionToEnglish(rawCategory) : null;

  const finalize = (tubeCode: TubeCode): ClassifiedTubeTest => {
    const resolvedTubeCode: TubeCode =
      !splitHormonesTube && tubeCode === 'SST_HORMONES' ? 'SST' : tubeCode;
    const def = TUBE_DEFINITIONS[resolvedTubeCode] || TUBE_DEFINITIONS.SST;
    const deptName = userEditedDept || def.departmentName;
    const partitionKey = userEditedDept
      ? `${def.code}:${userEditedDept.toUpperCase()}`
      : def.code;
    return {
      sampleTestId: test.sampleTestId,
      testId: test.testId,
      code,
      name,
      tubeCode: def.code,
      definition: def,
      departmentName: deptName,
      partitionKey,
    };
  };

  // 1. Explicit catalog tubeType always takes priority
  const explicit = normalizeExplicitTubeType(test.tubeType);
  if (explicit) {
    return finalize(explicit);
  }

  // 2. Blood Culture
  if (
    code === 'BLOOD-CULTURE' ||
    code === 'BCULT' ||
    combined.includes('blood culture') ||
    combined.includes('زرع دم')
  ) {
    return finalize('BLOOD_CULTURE');
  }

  // 3. ESR (dedicated Black tube if enabled, otherwise EDTA — must precede Citrate check because ESR sampleType can list "EDTA / Citrate")
  if (code === 'ESR' || /\besr\b/.test(name.toLowerCase())) {
    return finalize(separateEsrTube ? 'ESR_BLACK' : 'EDTA');
  }

  // 4. Coagulation (Citrate - Light Blue)
  // NOTE: Never let combined "Hematology & Coagulation" category hijack EDTA hematology tests (CBC, Hb, PLT, etc.).
  const isPureCoagulationCategory =
    (category.includes('coagul') || category.includes('تخثر')) &&
    !category.includes('hematol') &&
    !category.includes('أمراض الدم') &&
    !category.includes('امراض الدم');
  const isCitrateSampleType =
    (sampleType.includes('citrate') || sampleType.includes('سترات')) &&
    !sampleType.includes('edta');
  if (CITRATE_CODES.has(code) || isCitrateSampleType || isPureCoagulationCategory) {
    return finalize('CITRATE');
  }

  // 5. Urinalysis / Urine Cup
  if (
    URINE_CODES.has(code) ||
    sampleType.includes('urine') ||
    sampleType.includes('إدرار') ||
    sampleType.includes('ادرار') ||
    sampleType.includes('بول') ||
    category.includes('urine') ||
    category.includes('إدرار') ||
    category.includes('ادرار') ||
    combined.includes('gue')
  ) {
    return finalize('URINE');
  }

  // 6. Stool Container
  if (
    STOOL_CODES.has(code) ||
    sampleType.includes('stool') ||
    sampleType.includes('خروج') ||
    sampleType.includes('براز') ||
    category.includes('stool') ||
    category.includes('خروج') ||
    combined.includes('gse')
  ) {
    return finalize('STOOL');
  }

  // 7. Seminal Fluid Cup
  if (
    SEMEN_CODES.has(code) ||
    sampleType.includes('semen') ||
    sampleType.includes('سائل منوي') ||
    category.includes('semen') ||
    category.includes('سائل منوي') ||
    combined.includes('sfa')
  ) {
    return finalize('SEMEN');
  }

  // 8. Swab / Culture (non-urine/non-stool/non-blood)
  if (
    sampleType.includes('swab') ||
    sampleType.includes('مسحة') ||
    sampleType.includes('مسحه') ||
    sampleType.includes('sputum') ||
    sampleType.includes('قشع') ||
    sampleType.includes('pus') ||
    code.includes('SWAB') ||
    code.includes('CULTURE') ||
    category.includes('microbiol') ||
    category.includes('زرع')
  ) {
    return finalize('SWAB');
  }

  // 9. Heparin / Fluoride explicit sampleType
  if (sampleType.includes('heparin') || sampleType.includes('هيبارين')) {
    return finalize('HEPARIN');
  }
  if (sampleType.includes('fluoride') || sampleType.includes('فلورايد')) {
    return finalize('FLUORIDE');
  }

  // 10. Hematology / EDTA Whole Blood (explicit EDTA codes always win; serum sampleType prevents broad Hematology category from hijacking serum iron/ferritin/immunology studies)
  const isExplicitSerumSample =
    (sampleType.includes('serum') || sampleType.includes('مصل') || sampleType.includes('clotted')) &&
    !sampleType.includes('edta') &&
    !sampleType.includes('whole blood') &&
    !sampleType.includes('دم كامل');
  if (
    !SERUM_OVERRIDE_CODES.has(code) &&
    !combined.includes('ferritin') &&
    !combined.includes('serum iron') &&
    (EDTA_CODES.has(code) ||
      sampleType.includes('edta') ||
      sampleType.includes('دم كامل') ||
      sampleType.includes('whole blood') ||
      (!isExplicitSerumSample &&
        (category.includes('hematol') ||
          category.includes('أمراض الدم') ||
          category.includes('امراض الدم'))))
  ) {
    return finalize('EDTA');
  }

  // 11. Hormones / Immunology / Serology / Vitamins / Tumor Markers
  if (
    HORMONES_IMMUNO_CODES.has(code) ||
    category.includes('غدة') ||
    category.includes('هرمون') ||
    category.includes('مناعة') ||
    category.includes('أمصال') ||
    category.includes('امصال') ||
    category.includes('فيتامين') ||
    category.includes('أورام') ||
    category.includes('اورام') ||
    category.includes('thyroid') ||
    category.includes('hormon') ||
    category.includes('immun') ||
    category.includes('serolog') ||
    category.includes('vitamin') ||
    category.includes('tumor') ||
    category.includes('pregnan') ||
    category.includes('fertil') ||
    category.includes('virol') ||
    category.includes('autoimmun') ||
    category.includes('cardiac')
  ) {
    return finalize(splitHormonesTube ? 'SST_HORMONES' : 'SST');
  }

  // 12. Default: Clinical Chemistry Serum Gel (SST - Yellow)
  return finalize('SST');
}

/**
 * Partitions a sample's tests into ordered collection tubes following CLSI GP41 Order of Draw.
 */
export function partitionSampleTestsToTubes(
  sampleTests: ClassifiableTestInput[],
  options: TubeClassificationOptions = {}
): PlannedTube[] {
  const maxTestsPerTube = Math.max(4, Math.min(25, Math.trunc(options.maxTestsPerTube || 10)));

  if (!Array.isArray(sampleTests) || sampleTests.length === 0) {
    const def = TUBE_DEFINITIONS.SST;
    return [
      {
        tubeSequence: 1,
        tubeCode: def.code,
        tubeLabel: def.labelAr,
        capColorAr: def.capColorAr,
        capColorEn: def.capColorEn,
        shortTagAr: def.shortTagAr,
        shortTagEn: def.shortTagEn,
        departmentName: 'General',
        colorHex: def.colorHex,
        bgTint: def.bgTint,
        isContainer: def.isContainer,
        orderOfDraw: def.orderOfDraw,
        handlingNoteAr: def.handlingNoteAr,
        tests: [{ code: 'ROUTINE', name: 'Routine Tests' }],
      },
    ];
  }

  const buckets = new Map<
    string,
    {
      def: TubeDefinition;
      departmentName: string;
      tests: Array<{ sampleTestId?: string; testId?: string; code: string; name: string }>;
    }
  >();

  for (const item of sampleTests) {
    const c = classifyTestToTubeSpec(item, options);
    let bucket = buckets.get(c.partitionKey);
    if (!bucket) {
      bucket = {
        def: c.definition,
        departmentName: c.departmentName,
        tests: [],
      };
      buckets.set(c.partitionKey, bucket);
    }
    const duplicate = bucket.tests.some(
      (t) =>
        (c.sampleTestId && t.sampleTestId === c.sampleTestId) ||
        (!c.sampleTestId && c.testId && t.testId === c.testId) ||
        (!c.sampleTestId && !c.testId && t.code === c.code)
    );
    if (!duplicate) {
      bucket.tests.push({
        sampleTestId: c.sampleTestId,
        testId: c.testId,
        code: c.code,
        name: c.name,
      });
    }
  }

  const sortedBuckets = Array.from(buckets.values()).sort((a, b) => {
    if (a.def.orderOfDraw !== b.def.orderOfDraw) {
      return a.def.orderOfDraw - b.def.orderOfDraw;
    }
    return a.departmentName.localeCompare(b.departmentName);
  });

  const planned: PlannedTube[] = [];
  let seq = 1;

  for (const bucket of sortedBuckets) {
    if (bucket.tests.length <= maxTestsPerTube) {
      planned.push({
        tubeSequence: seq++,
        tubeCode: bucket.def.code,
        tubeLabel: bucket.def.labelAr,
        capColorAr: bucket.def.capColorAr,
        capColorEn: bucket.def.capColorEn,
        shortTagAr: bucket.def.shortTagAr,
        shortTagEn: bucket.def.shortTagEn,
        departmentName: bucket.departmentName,
        colorHex: bucket.def.colorHex,
        bgTint: bucket.def.bgTint,
        isContainer: bucket.def.isContainer,
        orderOfDraw: bucket.def.orderOfDraw,
        handlingNoteAr: bucket.def.handlingNoteAr,
        tests: bucket.tests,
      });
    } else {
      const chunkSize = Math.max(4, Math.min(8, maxTestsPerTube - 2));
      const totalChunks = Math.ceil(bucket.tests.length / chunkSize);
      for (let i = 0; i < bucket.tests.length; i += chunkSize) {
        const subIdx = Math.floor(i / chunkSize) + 1;
        planned.push({
          tubeSequence: seq++,
          tubeCode: bucket.def.code,
          tubeLabel: bucket.def.labelAr,
          capColorAr: bucket.def.capColorAr,
          capColorEn: bucket.def.capColorEn,
          shortTagAr: bucket.def.shortTagAr,
          shortTagEn: bucket.def.shortTagEn,
          departmentName: `${bucket.departmentName} (${subIdx}/${totalChunks})`,
          colorHex: bucket.def.colorHex,
          bgTint: bucket.def.bgTint,
          isContainer: bucket.def.isContainer,
          orderOfDraw: bucket.def.orderOfDraw,
          handlingNoteAr: bucket.def.handlingNoteAr,
          tests: bucket.tests.slice(i, i + chunkSize),
        });
      }
    }
  }

  return planned;
}

/**
 * Formats a unique tube barcode according to lab configuration.
 * - SHORT_DASH (default, recommended): `1042-1`, `1042-2`
 * - NUMERIC_COMPACT: `104201`, `104202` (pure numeric for Code-128C high density)
 * - PREFIXED: `S1042-1`, `S1042-2`
 * - SAMPLE_ONLY: returns `S1042` for display/print barcode while DB still guarantees uniqueness via `1042-1` when needed
 */
export function formatTubeBarcode(
  sampleNumber: number | string,
  tubeSequence: number,
  format: BarcodeFormatMode = 'SHORT_DASH'
): string {
  const numStr = String(sampleNumber ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[^0-9A-Za-z]/g, '')
    .trim() || '0';
  const seq = Math.max(1, Math.trunc(Number(tubeSequence) || 1));

  switch (format) {
    case 'NUMERIC_COMPACT':
      return `${numStr}${String(seq).padStart(2, '0')}`;
    case 'PREFIXED':
      return `S${numStr}-${seq}`;
    case 'SAMPLE_ONLY':
      return `S${numStr}`;
    case 'SHORT_DASH':
    default:
      return `${numStr}-${seq}`;
  }
}

export interface ParsedTubeBarcode {
  raw: string;
  normalized: string;
  sampleNumber: number | null;
  tubeSequence: number | null;
}

/**
 * Parses any scanned or analyzer-transmitted barcode into sampleNumber & optional tubeSequence.
 * Handles: `1042-1`, `S1042-1`, `SMP-1042-2`, `*1042-1*`, `#1042`, `1042`, `S1042`.
 */
export function parseTubeBarcode(rawInput: string): ParsedTubeBarcode {
  const raw = String(rawInput || '').trim();
  const normalized = raw
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/^\*+|\*+$/g, '')
    .replace(/^#+/, '')
    .trim()
    .toUpperCase();

  if (!normalized) {
    return { raw, normalized: '', sampleNumber: null, tubeSequence: null };
  }

  // Pattern 1: [optional prefix S/SMP-] <sampleNumber> - <tubeSeq> [optional R]
  const dashMatch = normalized.match(/^(?:SMP-?|S-?)?(\d{1,10})-(\d{1,3})R?$/);
  if (dashMatch) {
    const sNum = Number(dashMatch[1]);
    const tSeq = Number(dashMatch[2]);
    return {
      raw,
      normalized,
      sampleNumber: Number.isSafeInteger(sNum) && sNum > 0 ? sNum : null,
      tubeSequence: Number.isSafeInteger(tSeq) && tSeq > 0 ? tSeq : null,
    };
  }

  // Pattern 2: [optional prefix S/SMP-] <sampleNumber>
  const simpleMatch = normalized.match(/^(?:SMP-?|S-?)?(\d{1,10})$/);
  if (simpleMatch) {
    const sNum = Number(simpleMatch[1]);
    return {
      raw,
      normalized,
      sampleNumber: Number.isSafeInteger(sNum) && sNum > 0 ? sNum : null,
      tubeSequence: null,
    };
  }

  return { raw, normalized, sampleNumber: null, tubeSequence: null };
}
