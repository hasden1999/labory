/**
 * Pure Clinical Test Grouping Functions
 * Supports:
 * - 'category': Standard lab workstation/category grouping (Hematology, Clinical Chemistry, etc.)
 * - 'specialty': Hierarchical specialty-driven grouping (Specialty -> Group? -> Test)
 */

export type GroupingStyle = 'category' | 'specialty';

export interface GroupableTest {
  id: string;
  name?: string;
  code?: string;
  category?: string | null;
  categoryUserEdited?: boolean | null;
  specialtyId?: string | null;
  groupId?: string | null;
  sortOrder?: number | null;
  test?: {
    id?: string;
    name?: string;
    code?: string;
    category?: string | null;
    categoryUserEdited?: boolean | null;
    specialtyId?: string | null;
    groupId?: string | null;
    sortOrder?: number | null;
    [key: string]: any;
  } | null;
  [key: string]: any;
}

export interface SpecialtyContext {
  id: string;
  nameEn: string;
  nameAr?: string | null;
  sortOrder?: number;
}

export interface TestGroupContext {
  id: string;
  specialtyId: string;
  nameEn: string;
  nameAr?: string | null;
  sortOrder?: number;
}

export interface SubGroupBucket<T> {
  id: string;
  specialtyId: string;
  nameEn: string;
  nameAr?: string | null;
  sortOrder: number;
  tests: T[];
}

export interface GroupBucket<T> {
  id: string | null;
  nameEn: string;
  nameAr?: string | null;
  sortOrder: number;
  isOther?: boolean;
  groups: SubGroupBucket<T>[];
  directTests: T[];
  allTests: T[];
}

export interface GroupedTestsResult<T> {
  style: GroupingStyle;
  sections: GroupBucket<T>[];
}

/**
 * Canonical detailed English clinical sections (single source of truth).
 * Used for test catalog storage, test creation/editing section assignment, and report headers.
 */
export const DETAILED_ENGLISH_SECTIONS = [
  'Clinical Chemistry & Diabetes',
  'Liver Function',
  'Renal Function',
  'Electrolytes',
  'Lipid Profile & Cardiac',
  'Hematology & Coagulation',
  'Blood Bank',
  'Hormones',
  'Pregnancy & Fertility',
  'Immunology & Serology',
  'Autoimmune & Rheumatology',
  'Infectious Diseases & Virology',
  'Microbiology & Cultures',
  'Parasitology & Mycology',
  'Urine & Body Fluids',
  'General Microscopy',
  'Tumor Markers',
  'Molecular & Genetics',
  'Newborn Screening',
  'Toxicology & Drugs',
  'Vitamins & Minerals',
  'Histopathology & Cytology',
  'Special Functional Tests',
  'Wellness & Health Panels',
  'General',
] as const;

/**
 * The 5 unresolved tests from the combined "Renal Function & Electrolytes" section.
 * Explicitly preserved in their existing classification for human review (never force-reclassified).
 */
const UNRESOLVED_RENAL_ELECTROLYTE_CODES = new Set<string>([
  'AG-CORR',
  'TRP',
  'DELTA-GAP',
  'DELTA-RATIO',
  'TONICITY',
]);

/**
 * Reviewed standard Renal Function test codes (11 from combined section + common Renal tests).
 */
const STANDARD_RENAL_FUNCTION_CODES = new Set<string>([
  'UREA',
  'CREAT',
  'BUN',
  'EGFR',
  'URIC',
  'UA',
  'U-PROT-24H',
  'BUN/CREAT',
  'UREA/CREAT',
  'EGFR-PED',
  'EGFR-CYSC',
  'EGFR-CRCYS',
  'EGFR-MDRD',
  'CRCL-CG',
  'FEUREA',
  'FEUA',
  'CRCL',
  'CYSC',
  'MICROALB',
  'ACR',
  'UPCR',
]);

/**
 * Reviewed standard Electrolytes test codes (12 from combined section + common Electrolytes).
 */
const STANDARD_ELECTROLYTES_CODES = new Set<string>([
  'NA',
  'K',
  'CL',
  'MG',
  'CA',
  'CA-ION',
  'PHOS',
  'PO4',
  'HCO3',
  'CO2',
  'LI',
  'U-PHOS-24H',
  'OSM',
  'OSM-URINE',
  'FENA',
  'FEK',
  'TTKG',
  'NA-CORR',
  'CA-PO4',
  'OSM-CALC',
  'CA-ION-EST',
  'FWD',
  'NA/K',
  'ANION-GAP',
]);

const DEFAULT_SPLITTABLE_CATEGORIES = new Set<string>([
  'renal function & electrolytes',
  'renal function',
  'renal function tests',
  'electrolytes',
  'clinical chemistry & diabetes',
  'clinical chemistry',
  'biochemistry',
  'chemistry',
]);

export type DetailedEnglishSection = (typeof DETAILED_ENGLISH_SECTIONS)[number];

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

const EXACT_SECTION_NORMALIZATION_MAP: Record<string, string> = {
  // 24 canonical Arabic catalog categories -> exact canonical English sections
  'الكيمياء السريرية والسكري': 'Clinical Chemistry & Diabetes',
  'وظائف الكبد والمرارة': 'Liver Function',
  'وظائف الكلى والأملاح': 'Renal Function & Electrolytes',
  'دهون الدم وصحة القلب': 'Lipid Profile & Cardiac',
  'أمراض الدم والتخثر': 'Hematology & Coagulation',
  'بنك الدم': 'Blood Bank',
  'الغدة الدرقية والهرمونات': 'Thyroid & Hormones',
  'فحوص الحمل والولادة': 'Pregnancy & Fertility',
  'المناعة والأمصال': 'Immunology & Serology',
  'أمراض المناعة الذاتية والروماتيزم': 'Autoimmune & Rheumatology',
  'الأمراض المعدية والفيروسات': 'Infectious Diseases & Virology',
  'الأحياء المجهرية والمزارع': 'Microbiology & Cultures',
  'الطفيليات والفطريات': 'Parasitology & Mycology',
  'البول وسوائل الجسم': 'Urine & Body Fluids',
  'الفحص المجهري العام': 'General Microscopy',
  'دلالات الأورام': 'Tumor Markers',
  'الوراثة والبيولوجيا الجزيئية': 'Molecular & Genetics',
  'فحوصات حديثي الولادة والوراثة': 'Newborn Screening',
  'السموم والمخدرات': 'Toxicology & Drugs',
  'المعادن والفيتامينات': 'Vitamins & Minerals',
  'الأنسجة والخلايا المرضية': 'Histopathology & Cytology',
  'اختبارات وظيفية خاصة': 'Special Functional Tests',
  'باقات الفحص الشامل والصحي': 'Wellness & Health Panels',
  'عام': 'General',

  // Common Arabic short/legacy variants
  'الفحوصات السيرولوجية': 'Serology',
  'سيرولوجي': 'Serology',
  'سيرولوجيا': 'Serology',
  'كيمياء': 'Clinical Chemistry & Diabetes',
  'كيمياء سريرية': 'Clinical Chemistry & Diabetes',
  'الكيمياء السريرية': 'Clinical Chemistry & Diabetes',
  'الكيمياء الحيوية': 'Clinical Chemistry & Diabetes',
  'وظائف الكبد': 'Liver Function',
  'الكبد': 'Liver Function',
  'وظائف الكلى': 'Renal Function',
  'الكلى': 'Renal Function',
  'الأملاح': 'Electrolytes',
  'أملاح': 'Electrolytes',
  'الشوارد': 'Electrolytes',
  'الأملاح والمعادن': 'Electrolytes',
  'دهون الدم': 'Lipid Profile & Cardiac',
  'الدهون': 'Lipid Profile & Cardiac',
  'أمراض الدم': 'Hematology & Coagulation',
  'دمويات': 'Hematology & Coagulation',
  'الهيماتولوجي': 'Hematology & Coagulation',
  'هيماتولوجي': 'Hematology & Coagulation',
  'تخثر': 'Hematology & Coagulation',
  'التخثر': 'Hematology & Coagulation',
  'هرمونات': 'Hormones',
  'الهرمونات': 'Hormones',
  'الغدة الدرقية': 'Hormones',
  'غدد صماء': 'Hormones',
  'مناعة': 'Immunology & Serology',
  'المناعة': 'Immunology & Serology',
  'أمصال': 'Immunology & Serology',
  'الأمصال': 'Immunology & Serology',
  'روماتيزم': 'Autoimmune & Rheumatology',
  'الروماتيزم': 'Autoimmune & Rheumatology',
  'المناعة الذاتية': 'Autoimmune & Rheumatology',
  'فيروسات': 'Infectious Diseases & Virology',
  'الفيروسات': 'Infectious Diseases & Virology',
  'أمراض معدية': 'Infectious Diseases & Virology',
  'بكتيريا': 'Microbiology & Cultures',
  'البكتيريا': 'Microbiology & Cultures',
  'أحياء مجهرية': 'Microbiology & Cultures',
  'مزارع': 'Microbiology & Cultures',
  'المزارع': 'Microbiology & Cultures',
  'طفيليات': 'Parasitology & Mycology',
  'فطريات': 'Parasitology & Mycology',
  'إدرار': 'Urine & Body Fluids',
  'الإدرار': 'Urine & Body Fluids',
  'بول': 'Urine & Body Fluids',
  'البول': 'Urine & Body Fluids',
  'براز': 'Urine & Body Fluids',
  'خروج': 'Urine & Body Fluids',
  'البول والبراز': 'Urine & Body Fluids',
  'الإدرار والخروج': 'Urine & Body Fluids',
  'مجهري': 'General Microscopy',
  'فحص مجهري': 'General Microscopy',
  'أورام': 'Tumor Markers',
  'الأورام': 'Tumor Markers',
  'وراثة': 'Molecular & Genetics',
  'الوراثة': 'Molecular & Genetics',
  'جزيئية': 'Molecular & Genetics',
  'حديثي الولادة': 'Newborn Screening',
  'سموم': 'Toxicology & Drugs',
  'السموم': 'Toxicology & Drugs',
  'مخدرات': 'Toxicology & Drugs',
  'فيتامينات': 'Vitamins & Minerals',
  'الفيتامينات': 'Vitamins & Minerals',
  'معادن': 'Vitamins & Minerals',
  'المعادن': 'Vitamins & Minerals',
  'أنسجة': 'Histopathology & Cytology',
  'الأنسجة': 'Histopathology & Cytology',
  'خلايا': 'Histopathology & Cytology',
  'خزعة': 'Histopathology & Cytology',
  'باقات': 'Wellness & Health Panels',
  'فحص شامل': 'Wellness & Health Panels',
  'فحوصات أخرى': 'General',
  'أخرى': 'General',
  'غير مصنف': 'General',
  'متفرقات': 'General',

  // Canonical & short/legacy English variants (case-normalized)
  'clinical chemistry & diabetes': 'Clinical Chemistry & Diabetes',
  'liver function': 'Liver Function',
  'renal function & electrolytes': 'Renal Function & Electrolytes',
  'renal function': 'Renal Function',
  'renal function tests': 'Renal Function',
  'lipid profile & cardiac': 'Lipid Profile & Cardiac',
  'hematology & coagulation': 'Hematology & Coagulation',
  'blood bank': 'Blood Bank',
  'thyroid & hormones': 'Thyroid & Hormones',
  'pregnancy & fertility': 'Pregnancy & Fertility',
  'immunology & serology': 'Immunology & Serology',
  'autoimmune & rheumatology': 'Autoimmune & Rheumatology',
  'infectious diseases & virology': 'Infectious Diseases & Virology',
  'microbiology & cultures': 'Microbiology & Cultures',
  'parasitology & mycology': 'Parasitology & Mycology',
  'urine & body fluids': 'Urine & Body Fluids',
  'general microscopy': 'General Microscopy',
  'tumor markers': 'Tumor Markers',
  'molecular & genetics': 'Molecular & Genetics',
  'newborn screening': 'Newborn Screening',
  'toxicology & drugs': 'Toxicology & Drugs',
  'vitamins & minerals': 'Vitamins & Minerals',
  'histopathology & cytology': 'Histopathology & Cytology',
  'special functional tests': 'Special Functional Tests',
  'wellness & health panels': 'Wellness & Health Panels',
  'general': 'General',
  'general laboratory tests': 'General',
  'other tests': 'General',
  'biochemistry': 'Biochemistry',
  'chemistry': 'Chemistry',
  'clinical chemistry': 'Clinical Chemistry',
  'hematology': 'Hematology',
  'coagulation': 'Coagulation',
  'hormones': 'Hormones',
  'serology': 'Serology',
  'virology': 'Virology',
  'immunology': 'Immunology',
  'microbiology': 'Microbiology',
  'urine & stool': 'Urine & Stool',
  'molecular (pcr)': 'Molecular (PCR)',
  'toxicology': 'Toxicology',
  'histopathology': 'Histopathology',
  'lipid profile': 'Lipid Profile',
  'cardiac markers': 'Cardiac Markers',
  'electrolytes': 'Electrolytes',
};

const DETAILED_SECTION_SORT_INDEX = new Map<string, number>(
  DETAILED_ENGLISH_SECTIONS.map((s, idx) => [s.toLowerCase(), idx + 1])
);

/**
 * Deterministically normalizes any test category/section name into clean English.
 * - Converts all Arabic section names to canonical English sections from DETAILED_ENGLISH_SECTIONS.
 * - Preserves valid clean English section names (including custom English names).
 * - Never returns Arabic characters; falls back to 'General'.
 */
export function normalizeSectionToEnglish(rawCategory?: string | null): string {
  if (!rawCategory) return 'General';
  const trimmed = String(rawCategory).trim().replace(/\s+/g, ' ');
  if (!trimmed) return 'General';

  const exactDirect = EXACT_SECTION_NORMALIZATION_MAP[trimmed];
  if (exactDirect) return exactDirect;

  const lower = trimmed.toLowerCase();
  const exactLower = EXACT_SECTION_NORMALIZATION_MAP[lower];
  if (exactLower) return exactLower;

  // Preserve valid custom English section names (no Arabic characters)
  if (!ARABIC_CHAR_REGEX.test(trimmed)) {
    return trimmed;
  }

  // Strict collision-free keyword fallback for Arabic / mixed inputs
  if (lower.includes('سيرولوج') || lower.includes('serolog')) {
    return 'Serology';
  }
  // 1. Lipid / Cardiac BEFORE Hematology ('دهون الدم' contains 'دم')
  if (
    lower.includes('دهون') ||
    lower.includes('كولسترول') ||
    lower.includes('كوليسترول') ||
    lower.includes('شحوم') ||
    lower.includes('قلب') ||
    lower.includes('lipid') ||
    lower.includes('cardiac')
  ) {
    return 'Lipid Profile & Cardiac';
  }
  // 2. Blood Bank BEFORE Hematology ('بنك الدم' contains 'دم')
  if (
    lower.includes('بنك الدم') ||
    lower.includes('فصيلة') ||
    lower.includes('فصائل') ||
    lower.includes('توافق') ||
    lower.includes('blood bank') ||
    lower.includes('transfusion')
  ) {
    return 'Blood Bank';
  }
  // 3. Newborn Screening BEFORE Molecular & Genetics ('حديثي الولادة والوراثة' contains 'وراثة')
  if (
    lower.includes('حديثي الولادة') ||
    lower.includes('حديث الولادة') ||
    lower.includes('newborn')
  ) {
    return 'Newborn Screening';
  }
  // 4. Infectious Diseases & Virology BEFORE Immunology
  if (
    lower.includes('فيروس') ||
    lower.includes('فايروس') ||
    lower.includes('معدية') ||
    lower.includes('معدي') ||
    lower.includes('التهاب الكبد') ||
    lower.includes('virol') ||
    lower.includes('infect')
  ) {
    return 'Infectious Diseases & Virology';
  }
  // 5. Autoimmune & Rheumatology BEFORE Immunology ('المناعة الذاتية' contains 'مناعة')
  if (
    lower.includes('مناعة ذاتية') ||
    lower.includes('المناعة الذاتية') ||
    lower.includes('روماتيزم') ||
    lower.includes('autoimmun') ||
    lower.includes('rheuma')
  ) {
    return 'Autoimmune & Rheumatology';
  }
  // 6. Urine & Body Fluids
  if (
    lower.includes('بول') ||
    lower.includes('إدرار') ||
    lower.includes('ادرار') ||
    lower.includes('سوائل') ||
    lower.includes('براز') ||
    lower.includes('خروج') ||
    lower.includes('urine') ||
    lower.includes('stool') ||
    lower.includes('body fluid')
  ) {
    return 'Urine & Body Fluids';
  }
  // 7. Parasitology & Mycology
  if (
    lower.includes('طفيلي') ||
    lower.includes('فطري') ||
    lower.includes('parasit') ||
    lower.includes('mycol')
  ) {
    return 'Parasitology & Mycology';
  }
  // 8. Pregnancy & Fertility
  if (
    lower.includes('حمل') ||
    lower.includes('ولادة') ||
    lower.includes('خصوبة') ||
    lower.includes('تناسل') ||
    lower.includes('pregnan') ||
    lower.includes('fertil')
  ) {
    return 'Pregnancy & Fertility';
  }
  // 9. Special Functional Tests
  if (lower.includes('وظيفية خاصة') || lower.includes('functional')) {
    return 'Special Functional Tests';
  }
  // 10. Liver Function
  if (lower.includes('كبد') || lower.includes('مرارة') || lower.includes('liver')) {
    return 'Liver Function';
  }
  // 11. Renal Function & Electrolytes
  if (
    lower.includes('كلى') ||
    lower.includes('كلو') ||
    lower.includes('أملاح') ||
    lower.includes('املاح') ||
    lower.includes('شوارد') ||
    lower.includes('renal') ||
    lower.includes('kidney') ||
    lower.includes('electrolyte')
  ) {
    return 'Renal Function & Electrolytes';
  }
  // 12. Thyroid & Hormones
  if (
    lower.includes('درقية') ||
    lower.includes('هرمون') ||
    lower.includes('غدد') ||
    lower.includes('غدة') ||
    lower.includes('thyroid') ||
    lower.includes('hormon') ||
    lower.includes('endocrin')
  ) {
    return 'Thyroid & Hormones';
  }
  // 13. Immunology & Serology
  if (
    lower.includes('مناعة') ||
    lower.includes('أمصال') ||
    lower.includes('امصال') ||
    lower.includes('immun')
  ) {
    return 'Immunology & Serology';
  }
  // 14. Tumor Markers
  if (lower.includes('أورام') || lower.includes('اورام') || lower.includes('ورم') || lower.includes('tumor')) {
    return 'Tumor Markers';
  }
  // 15. General Microscopy
  if (lower.includes('مجهري') || lower.includes('microscop')) {
    return 'General Microscopy';
  }
  // 16. Microbiology & Cultures
  if (
    lower.includes('أحياء') ||
    lower.includes('احياء') ||
    lower.includes('مزرع') ||
    lower.includes('مزارع') ||
    lower.includes('بكتيري') ||
    lower.includes('جرثوم') ||
    lower.includes('microbiol') ||
    lower.includes('cultur')
  ) {
    return 'Microbiology & Cultures';
  }
  // 17. Molecular & Genetics
  if (
    lower.includes('وراثة') ||
    lower.includes('وراث') ||
    lower.includes('جزيئي') ||
    lower.includes('جين') ||
    lower.includes('molecular') ||
    lower.includes('genetic') ||
    lower.includes('pcr')
  ) {
    return 'Molecular & Genetics';
  }
  // 18. Toxicology & Drugs
  if (
    lower.includes('سموم') ||
    lower.includes('مخدر') ||
    lower.includes('أدوية') ||
    lower.includes('ادوية') ||
    lower.includes('toxicol') ||
    lower.includes('drug') ||
    lower.includes('tdm')
  ) {
    return 'Toxicology & Drugs';
  }
  // 19. Vitamins & Minerals
  if (
    lower.includes('فيتامين') ||
    lower.includes('معادن') ||
    lower.includes('حديد') ||
    lower.includes('vitamin') ||
    lower.includes('mineral')
  ) {
    return 'Vitamins & Minerals';
  }
  // 20. Histopathology & Cytology
  if (
    lower.includes('أنسجة') ||
    lower.includes('انسجة') ||
    lower.includes('خلايا') ||
    lower.includes('خزعة') ||
    lower.includes('مرضية') ||
    lower.includes('histopath') ||
    lower.includes('pathol') ||
    lower.includes('cytol')
  ) {
    return 'Histopathology & Cytology';
  }
  // 21. Wellness & Health Panels
  if (
    lower.includes('باقات') ||
    lower.includes('باقة') ||
    lower.includes('شامل') ||
    lower.includes('صحي') ||
    lower.includes('wellness') ||
    lower.includes('checkup') ||
    lower.includes('panel')
  ) {
    return 'Wellness & Health Panels';
  }
  // 22. Clinical Chemistry & Diabetes
  if (
    lower.includes('كيمياء') ||
    lower.includes('سكري') ||
    lower.includes('سكر') ||
    lower.includes('حيوية') ||
    lower.includes('chem') ||
    lower.includes('diabet')
  ) {
    return 'Clinical Chemistry & Diabetes';
  }
  // 23. Hematology & Coagulation
  if (
    lower.includes('دم') ||
    lower.includes('تخثر') ||
    lower.includes('سيولة') ||
    lower.includes('هيماتولوجي') ||
    lower.includes('hematol') ||
    lower.includes('coagul')
  ) {
    return 'Hematology & Coagulation';
  }

  // Extract clean English parenthetical if present, otherwise 'General'
  const parenMatch = trimmed.match(/\(([A-Za-z0-9\s&,.'\/\-+]+)\)/);
  if (parenMatch && parenMatch[1].trim().length > 1) {
    return parenMatch[1].trim();
  }

  return 'General';
}

export const CANONICAL_SPECIALTIES: SpecialtyContext[] = [
  { id: 'spec-chemistry', nameEn: 'Clinical Chemistry', nameAr: null, sortOrder: 1 },
  { id: 'spec-hematology', nameEn: 'Hematology & Coagulation', nameAr: null, sortOrder: 2 },
  { id: 'spec-hormones', nameEn: 'Hormones & Endocrinology', nameAr: null, sortOrder: 3 },
  { id: 'spec-virology', nameEn: 'Virology & Infectious Diseases', nameAr: null, sortOrder: 4 },
  { id: 'spec-immunology', nameEn: 'Immunology & Serology', nameAr: null, sortOrder: 5 },
  { id: 'spec-molecular', nameEn: 'Molecular Biology & Genetics', nameAr: null, sortOrder: 6 },
  { id: 'spec-microbiology', nameEn: 'Microbiology & Clinical Microscopy', nameAr: null, sortOrder: 7 },
  { id: 'spec-tumor', nameEn: 'Tumor Markers', nameAr: null, sortOrder: 8 },
  { id: 'spec-toxicology', nameEn: 'Toxicology & TDM', nameAr: null, sortOrder: 9 },
  { id: 'spec-bloodbank', nameEn: 'Blood Bank & Transfusion', nameAr: null, sortOrder: 10 },
  { id: 'spec-pathology', nameEn: 'Histopathology & Cytology', nameAr: null, sortOrder: 11 },
  { id: 'spec-wellness', nameEn: 'Health & Wellness Panels', nameAr: null, sortOrder: 12 },
];

export const CANONICAL_TEST_GROUPS: TestGroupContext[] = [
  // Chemistry Subgroups
  { id: 'grp-diabetes', specialtyId: 'spec-chemistry', nameEn: 'Diabetic Profile (Diabetes & Glucose)', nameAr: null, sortOrder: 1 },
  { id: 'grp-lipid', specialtyId: 'spec-chemistry', nameEn: 'Lipid Profile', nameAr: null, sortOrder: 2 },
  { id: 'grp-renal', specialtyId: 'spec-chemistry', nameEn: 'Renal Function Profile (RFT)', nameAr: null, sortOrder: 3 },
  { id: 'grp-electrolytes', specialtyId: 'spec-chemistry', nameEn: 'Electrolytes & Minerals Profile', nameAr: null, sortOrder: 4 },
  { id: 'grp-liver', specialtyId: 'spec-chemistry', nameEn: 'Liver Function Profile (LFT)', nameAr: null, sortOrder: 5 },
  { id: 'grp-cardiac', specialtyId: 'spec-chemistry', nameEn: 'Cardiac Markers & Enzymes Profile', nameAr: null, sortOrder: 6 },
  { id: 'grp-pancreatic', specialtyId: 'spec-chemistry', nameEn: 'Pancreatic & GI Enzymes', nameAr: null, sortOrder: 7 },
  { id: 'grp-vitamins', specialtyId: 'spec-chemistry', nameEn: 'Vitamins, Iron & Trace Elements', nameAr: null, sortOrder: 8 },
  { id: 'grp-biochem', specialtyId: 'spec-chemistry', nameEn: 'General Biochemistry & Enzymes', nameAr: null, sortOrder: 9 },

  // Hematology Subgroups
  { id: 'grp-cbc', specialtyId: 'spec-hematology', nameEn: 'Complete Blood Count & Indices (CBC)', nameAr: null, sortOrder: 1 },
  { id: 'grp-coag', specialtyId: 'spec-hematology', nameEn: 'Coagulation & Hemostasis Profile', nameAr: null, sortOrder: 2 },
  { id: 'grp-esr', specialtyId: 'spec-hematology', nameEn: 'ESR & Immunohematology', nameAr: null, sortOrder: 3 },

  // Hormones Subgroups
  { id: 'grp-thyroid', specialtyId: 'spec-hormones', nameEn: 'Thyroid Function Profile', nameAr: null, sortOrder: 1 },
  { id: 'grp-fertility', specialtyId: 'spec-hormones', nameEn: 'Fertility & Reproductive Hormones', nameAr: null, sortOrder: 2 },
  { id: 'grp-adrenal', specialtyId: 'spec-hormones', nameEn: 'Pituitary, Adrenal & Parathyroid Hormones', nameAr: null, sortOrder: 3 },

  // Immunology Subgroups
  { id: 'grp-rheuma', specialtyId: 'spec-immunology', nameEn: 'Inflammatory & Rheumatic Markers', nameAr: null, sortOrder: 1 },
  { id: 'grp-infectious', specialtyId: 'spec-immunology', nameEn: 'Infectious Serology & Virology Screen', nameAr: null, sortOrder: 2 },

  // Virology Subgroups
  { id: 'grp-virology-serology', specialtyId: 'spec-virology', nameEn: 'Viral Serology & Rapid Screens', nameAr: null, sortOrder: 1 },
  { id: 'grp-virology-pcr', specialtyId: 'spec-virology', nameEn: 'Viral Load & Molecular Virology', nameAr: null, sortOrder: 2 },

  // Molecular & Genetics
  { id: 'grp-molecular-genetics', specialtyId: 'spec-molecular', nameEn: 'Genetic & Molecular Testing', nameAr: null, sortOrder: 1 },

  // Blood Bank
  { id: 'grp-bloodbank-all', specialtyId: 'spec-bloodbank', nameEn: 'Blood Banking & Transfusion', nameAr: null, sortOrder: 1 },

  // Toxicology
  { id: 'grp-toxicology-all', specialtyId: 'spec-toxicology', nameEn: 'Therapeutic Drugs & Toxicology', nameAr: null, sortOrder: 1 },

  // Pathology & Cytology
  { id: 'grp-pathology-all', specialtyId: 'spec-pathology', nameEn: 'Histopathology & Cytopathology', nameAr: null, sortOrder: 1 },

  // Wellness & Checkups
  { id: 'grp-wellness-all', specialtyId: 'spec-wellness', nameEn: 'Comprehensive Health Panels', nameAr: null, sortOrder: 1 },

  // Microbiology Subgroups
  { id: 'grp-micro-general', specialtyId: 'spec-microbiology', nameEn: 'Routine Clinical Microscopy', nameAr: null, sortOrder: 1 },
  { id: 'grp-culture', specialtyId: 'spec-microbiology', nameEn: 'Cultures & Sensitivity', nameAr: null, sortOrder: 2 },

  // Tumor Markers
  { id: 'grp-tumor-all', specialtyId: 'spec-tumor', nameEn: 'Tumor Markers Profile', nameAr: null, sortOrder: 1 },
];

const CANONICAL_SPECIALTIES_MAP = new Map<string, SpecialtyContext>(
  CANONICAL_SPECIALTIES.map((s) => [s.id, s])
);

const CANONICAL_TEST_GROUPS_MAP = new Map<string, TestGroupContext>(
  CANONICAL_TEST_GROUPS.map((g) => [g.id, g])
);

const MAX_CLASSIFICATION_CACHE_SIZE = 5000;
const CANONICAL_CLASSIFICATION_CACHE = new Map<string, { specialtyId: string; groupId: string }>();
const WEAK_CLASSIFICATION_CACHE = new WeakMap<
  object,
  {
    code: unknown;
    subCode: unknown;
    name: unknown;
    subName: unknown;
    arabicName: unknown;
    subArabicName: unknown;
    cat: unknown;
    subCat: unknown;
    edited: boolean;
    result: { specialtyId: string; groupId: string };
  }
>();

function isAlphaNumCharCode(ch: number): boolean {
  return (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);
}

function matchCode(testCode: string, target: string): boolean {
  if (!testCode || !target) return false;
  if (testCode === target) return true;
  const targetLen = target.length;
  if (testCode.length <= targetLen || !testCode.startsWith(target)) return false;
  return !isAlphaNumCharCode(testCode.charCodeAt(targetLen));
}

export const CANONICAL_SPECIALTY_KEYWORDS: Record<string, string[]> = {
  'spec-bloodbank': ['blood bank', 'transfusion', 'بنك الدم', 'توافق', 'فصائل'],
  'spec-chemistry': ['chemistry', 'biochemistry', 'functional', 'كيمياء', 'حيوية', 'وظيفية خاصة'],
  'spec-hematology': ['hematology', 'coagulation', 'تخثر', 'هيماتولوجي', 'أمراض الدم'],
  'spec-hormones': ['hormone', 'endocrin', 'thyroid', 'pregnancy', 'fertility', 'هرمون', 'غدد', 'درقية', 'حمل', 'ولادة', 'خصوبة'],
  'spec-virology': ['virology', 'virus', 'infectious', 'فايروس', 'فيروس', 'التهاب الكبد', 'hepatitis', 'معدية', 'عدوى'],
  'spec-immunology': ['immunology', 'serology', 'autoimmune', 'rheumat', 'مناعة', 'أمصال', 'سيرولوج', 'روماتيزم'],
  'spec-molecular': ['molecular', 'genetics', 'newborn', 'pcr', 'dna', 'rna', 'وراثة', 'جزيئية', 'جينات', 'حديثي الولادة'],
  'spec-microbiology': ['microbiology', 'microscopy', 'culture', 'parasit', 'mycol', 'urine', 'body fluid', 'أحياء مجهرية', 'مجهري', 'مزارع', 'طفيليات', 'فطريات', 'بول', 'إدرار', 'سوائل'],
  'spec-tumor': ['tumor', 'أورام'],
  'spec-toxicology': ['toxicology', 'tdm', 'drugs', 'سموم', 'مخدرات', 'أدوية'],
  'spec-pathology': ['pathology', 'histopath', 'histology', 'cytology', 'أنسجة', 'خلايا', 'خزعة'],
  'spec-wellness': ['wellness', 'checkup', 'package', 'health panel', 'فحص شامل', 'باقة', 'باقات'],
};

export const CANONICAL_GROUP_KEYWORDS: Record<string, { specialtyKey: string; keywords: string[] }> = {
  'grp-bloodbank-all': {
    specialtyKey: 'spec-bloodbank',
    keywords: ['blood bank', 'transfusion', 'بنك الدم', 'توافق', 'فصائل'],
  },
  'grp-lipid': {
    specialtyKey: 'spec-chemistry',
    keywords: ['lipid', 'cholesterol', 'triglyceride', 'دهون', 'شحوم'],
  },
  'grp-cardiac': {
    specialtyKey: 'spec-chemistry',
    keywords: ['cardiac', 'troponin', 'heart', 'قلب', 'جلطة'],
  },
  'grp-diabetes': {
    specialtyKey: 'spec-chemistry',
    keywords: ['diabetes', 'diabetic', 'glucose', 'sugar', 'سكري', 'سكر'],
  },
  'grp-renal': {
    specialtyKey: 'spec-chemistry',
    keywords: ['renal', 'rft', 'kidney', 'كلى', 'كلوية'],
  },
  'grp-electrolytes': {
    specialtyKey: 'spec-chemistry',
    keywords: ['electrolyte', 'mineral', 'أملاح', 'شوارد'],
  },
  'grp-liver': {
    specialtyKey: 'spec-chemistry',
    keywords: ['liver', 'lft', 'كبد', 'مرارة'],
  },
  'grp-pancreatic': {
    specialtyKey: 'spec-chemistry',
    keywords: ['pancrea', 'amylase', 'lipase', 'بنكرياس'],
  },
  'grp-vitamins': {
    specialtyKey: 'spec-chemistry',
    keywords: ['vitamin', 'trace', 'iron', 'فيتامين', 'معادن', 'حديد'],
  },
  'grp-biochem': {
    specialtyKey: 'spec-chemistry',
    keywords: ['biochem', 'functional', 'كيمياء', 'إنزيم', 'وظيفية خاصة'],
  },
  'grp-cbc': {
    specialtyKey: 'spec-hematology',
    keywords: ['cbc', 'blood count', 'hematology', 'صورة الدم', 'تعداد الدم', 'أمراض الدم'],
  },
  'grp-coag': {
    specialtyKey: 'spec-hematology',
    keywords: ['coag', 'hemostasis', 'تخثر', 'سيولة'],
  },
  'grp-esr': {
    specialtyKey: 'spec-hematology',
    keywords: ['esr', 'immunohematology', 'ترسب'],
  },
  'grp-thyroid': {
    specialtyKey: 'spec-hormones',
    keywords: ['thyroid', 'درقية'],
  },
  'grp-fertility': {
    specialtyKey: 'spec-hormones',
    keywords: ['fertility', 'reproductive', 'pregnancy', 'خصوبة', 'تناسل', 'حمل', 'ولادة'],
  },
  'grp-adrenal': {
    specialtyKey: 'spec-hormones',
    keywords: ['adrenal', 'pituitary', 'parathyroid', 'غدد', 'كظرية', 'نخامية'],
  },
  'grp-virology-serology': {
    specialtyKey: 'spec-virology',
    keywords: ['virology', 'virus', 'infectious disease', 'فيروس', 'فايروس', 'الأمراض المعدية'],
  },
  'grp-rheuma': {
    specialtyKey: 'spec-immunology',
    keywords: ['rheuma', 'autoimmune', 'inflammatory', 'روماتيزم', 'مناعة ذاتية', 'التهاب'],
  },
  'grp-infectious': {
    specialtyKey: 'spec-immunology',
    keywords: ['serology', 'سيرولوج', 'أمصال'],
  },
  'grp-culture': {
    specialtyKey: 'spec-microbiology',
    keywords: ['culture', 'sensitivity', 'microbiology', 'مزرعة', 'مزارع', 'أحياء مجهرية'],
  },
  'grp-micro-general': {
    specialtyKey: 'spec-microbiology',
    keywords: ['microscopy', 'routine', 'urine', 'body fluid', 'stool', 'parasit', 'mycol', 'مجهري', 'إدرار', 'بول', 'سوائل', 'خروج', 'براز', 'طفيلي', 'فطري'],
  },
  'grp-tumor-all': {
    specialtyKey: 'spec-tumor',
    keywords: ['tumor', 'أورام'],
  },
  'grp-molecular-genetics': {
    specialtyKey: 'spec-molecular',
    keywords: ['molecular', 'genetic', 'newborn', 'pcr', 'وراثة', 'جزيئية', 'حديثي الولادة'],
  },
  'grp-toxicology-all': {
    specialtyKey: 'spec-toxicology',
    keywords: ['toxicolog', 'drug', 'tdm', 'سموم', 'مخدرات'],
  },
  'grp-pathology-all': {
    specialtyKey: 'spec-pathology',
    keywords: ['histopath', 'patholog', 'cytolog', 'أنسجة', 'خلايا'],
  },
  'grp-wellness-all': {
    specialtyKey: 'spec-wellness',
    keywords: ['wellness', 'health panel', 'checkup', 'باقات', 'فحص شامل'],
  },
};

const SECTION_TO_CANONICAL_CLASSIFICATION: Record<string, { specialtyId: string; groupId: string }> = {
  // All 24 canonical DETAILED_ENGLISH_SECTIONS (collision-free exact mappings)
  'clinical chemistry & diabetes': { specialtyId: 'spec-chemistry', groupId: 'grp-biochem' },
  'liver function': { specialtyId: 'spec-chemistry', groupId: 'grp-liver' },
  'renal function & electrolytes': { specialtyId: 'spec-chemistry', groupId: 'grp-renal' },
  'lipid profile & cardiac': { specialtyId: 'spec-chemistry', groupId: 'grp-lipid' },
  'hematology & coagulation': { specialtyId: 'spec-hematology', groupId: 'grp-cbc' },
  'blood bank': { specialtyId: 'spec-bloodbank', groupId: 'grp-bloodbank-all' },
  'thyroid & hormones': { specialtyId: 'spec-hormones', groupId: 'grp-thyroid' },
  'pregnancy & fertility': { specialtyId: 'spec-hormones', groupId: 'grp-fertility' },
  'immunology & serology': { specialtyId: 'spec-immunology', groupId: 'grp-infectious' },
  'autoimmune & rheumatology': { specialtyId: 'spec-immunology', groupId: 'grp-rheuma' },
  'infectious diseases & virology': { specialtyId: 'spec-virology', groupId: 'grp-virology-serology' },
  'microbiology & cultures': { specialtyId: 'spec-microbiology', groupId: 'grp-culture' },
  'parasitology & mycology': { specialtyId: 'spec-microbiology', groupId: 'grp-micro-general' },
  'urine & body fluids': { specialtyId: 'spec-microbiology', groupId: 'grp-micro-general' },
  'general microscopy': { specialtyId: 'spec-microbiology', groupId: 'grp-micro-general' },
  'tumor markers': { specialtyId: 'spec-tumor', groupId: 'grp-tumor-all' },
  'molecular & genetics': { specialtyId: 'spec-molecular', groupId: 'grp-molecular-genetics' },
  'newborn screening': { specialtyId: 'spec-molecular', groupId: 'grp-molecular-genetics' },
  'toxicology & drugs': { specialtyId: 'spec-toxicology', groupId: 'grp-toxicology-all' },
  'vitamins & minerals': { specialtyId: 'spec-chemistry', groupId: 'grp-vitamins' },
  'histopathology & cytology': { specialtyId: 'spec-pathology', groupId: 'grp-pathology-all' },
  'special functional tests': { specialtyId: 'spec-chemistry', groupId: 'grp-biochem' },
  'wellness & health panels': { specialtyId: 'spec-wellness', groupId: 'grp-wellness-all' },
  'general': { specialtyId: 'spec-chemistry', groupId: 'grp-biochem' },

  // Short/legacy English variants
  'serology': { specialtyId: 'spec-immunology', groupId: 'grp-infectious' },
  'biochemistry': { specialtyId: 'spec-chemistry', groupId: 'grp-biochem' },
  'chemistry': { specialtyId: 'spec-chemistry', groupId: 'grp-biochem' },
  'clinical chemistry': { specialtyId: 'spec-chemistry', groupId: 'grp-biochem' },
  'lipid profile': { specialtyId: 'spec-chemistry', groupId: 'grp-lipid' },
  'cardiac markers': { specialtyId: 'spec-chemistry', groupId: 'grp-cardiac' },
  'electrolytes': { specialtyId: 'spec-chemistry', groupId: 'grp-electrolytes' },
  'hematology': { specialtyId: 'spec-hematology', groupId: 'grp-cbc' },
  'coagulation': { specialtyId: 'spec-hematology', groupId: 'grp-coag' },
  'hormones': { specialtyId: 'spec-hormones', groupId: 'grp-adrenal' },
  'virology': { specialtyId: 'spec-virology', groupId: 'grp-virology-serology' },
  'immunology': { specialtyId: 'spec-immunology', groupId: 'grp-rheuma' },
  'microbiology': { specialtyId: 'spec-microbiology', groupId: 'grp-culture' },
  'urine & stool': { specialtyId: 'spec-microbiology', groupId: 'grp-micro-general' },
  'molecular (pcr)': { specialtyId: 'spec-molecular', groupId: 'grp-molecular-genetics' },
  'toxicology': { specialtyId: 'spec-toxicology', groupId: 'grp-toxicology-all' },
  'histopathology': { specialtyId: 'spec-pathology', groupId: 'grp-pathology-all' },
};

function isExplicitGeneralLabel(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  return (
    lower === 'general' ||
    lower === 'general laboratory tests' ||
    lower === 'other tests' ||
    lower === 'عام' ||
    lower === 'فحوصات أخرى' ||
    lower === 'أخرى'
  );
}

function classifyFromCategoryText(cat: string): { specialtyId: string; groupId: string } | null {
  if (!cat || !cat.trim()) return null;
  const trimmed = cat.trim();
  const normalized = normalizeSectionToEnglish(trimmed);
  const normLower = normalized.toLowerCase();

  // Exact match for all 24 canonical English sections & legacy short variants (zero collisions)
  if (normLower !== 'general' || isExplicitGeneralLabel(trimmed)) {
    const exactMatch = SECTION_TO_CANONICAL_CLASSIFICATION[normLower];
    if (exactMatch) {
      return exactMatch;
    }
  }

  const lower = trimmed.toLowerCase();
  if (lower.includes('سيرولوج') || lower === 'serology') {
    return { specialtyId: 'spec-immunology', groupId: 'grp-infectious' };
  }

  for (const [groupId, meta] of Object.entries(CANONICAL_GROUP_KEYWORDS)) {
    if (meta.keywords.some((kw) => lower.includes(kw))) {
      return { specialtyId: meta.specialtyKey, groupId };
    }
  }

  for (const [specialtyId, keywords] of Object.entries(CANONICAL_SPECIALTY_KEYWORDS)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      const defaultGroup = CANONICAL_TEST_GROUPS.find((g) => g.specialtyId === specialtyId);
      return {
        specialtyId,
        groupId: defaultGroup ? defaultGroup.id : 'grp-biochem',
      };
    }
  }

  return null;
}

function classifyTestCanonicalUncached(
  code: string,
  name: string,
  cat: string,
  categoryUserEdited: boolean
): { specialtyId: string; groupId: string } {
  if (categoryUserEdited && cat) {
    const manualMatch = classifyFromCategoryText(cat);
    if (manualMatch) {
      return manualMatch;
    }
  }

  if (cat.includes('سيرولوج') || cat === 'serology') {
    return { specialtyId: 'spec-immunology', groupId: 'grp-infectious' };
  }

  // 1. Tumor Markers (checked before Renal/Electrolytes to avoid CA125 / CA19-9 matching Calcium 'CA')
  if (
    [
      'PSA', 'FPSA', 'F-PSA', 'FREE-PSA', 'CEA', 'CA125', 'CA-125', 'CA15-3', 'CA153',
      'CA19-9', 'CA199', 'CA242', 'CA72-4', 'AFP', 'CGA', 'B2M', 'CYFRA-21',
      'CYFRA', 'HE4', 'ROMA', 'NSE', 'S100', 'CALCITONIN'
    ].some(c => matchCode(code, c)) ||
    name.includes('أورام') || name.includes('tumor') || cat.includes('أورام') || cat.includes('tumor')
  ) {
    return { specialtyId: 'spec-tumor', groupId: 'grp-tumor-all' };
  }

  // 2. Infectious Disease Serology & Virology
  if (
    [
      'HBSAG', 'HBS', 'HCV', 'HCV-AB', 'HCVAB', 'HIV', 'HIV-AB', 'WIDAL', 'ROSE',
      'ROSE-BENGAL', 'BRUCELLA', 'BRUC-STA', 'TYPHOID', 'HPYLORI', 'H-PYLORI',
      'HPYLORI-AB', 'HPYLORI-AG', 'HPYLORI-STOOL', 'TOXO', 'RUBELLA', 'CMV', 'HSV', 'VDRL', 'TPHA', 'RPR',
      'CHLAM-IGG', 'CHLAM-IGM', 'DENGUE', 'EBV', 'MONOSPOT', 'HAV', 'HEV', 'ROTAVIRUS', 'ADENOVIRUS'
    ].some(c => matchCode(code, c)) ||
    name.includes('hepatitis') || name.includes('التهاب الكبد') || name.includes('widal') ||
    name.includes('rose bengal') || name.includes('brucella') || name.includes('typhoid') ||
    name.includes('syphilis') || name.includes('h. pylori') || name.includes('hpylori') || name.includes('جرثومة المعدة')
  ) {
    return { specialtyId: 'spec-immunology', groupId: 'grp-infectious' };
  }

  // 3. Diabetic Profile (comprehensive clinical glucose / HbA1c / insulin profile)
  if (
    [
      'FBS', 'RBS', 'PPBS', 'GLU-F', 'GLU-R', 'GLU-PP', 'HBA1C', 'A1C', 'GLU', 'GLUCOSE',
      'OGTT', 'OGTT-75G', 'GCT', 'GCT-50G', 'INSULIN', 'INS-F', 'INS-PP', 'C-PEP', 'CPEPTIDE',
      'HOMAIR', 'HOMA-IR', 'OGTT-CURVE', 'FRUCT', 'FRUCTOSAMINE', 'GAD65-AB', 'IA2-AB',
      'INSULIN-AB', 'ADIPONECT', 'ISLET-AB'
    ].some(c => matchCode(code, c)) ||
    name.includes('hba1c') || name.includes('تراكمي') || name.includes('سكري') ||
    name.includes('glucose') || name.includes('insulin') || name.includes('c-peptide') ||
    name.includes('cpeptide') || name.includes('homa') || name.includes('sugar') ||
    name.includes('صائم') || name.includes('عشوائي') || name.includes('تحمل السكر') ||
    name.includes('diabetic')
  ) {
    return { specialtyId: 'spec-chemistry', groupId: 'grp-diabetes' };
  }

  // 4. Lipid Profile (Pure lipids & lipoproteins — separated from Cardiac markers)
  if (
    [
      'CHOL', 'TC', 'CHOL-TOTAL', 'T-CHOL', 'TG', 'TRIG', 'HDL', 'HDL-C', 'HDLC',
      'LDL', 'LDL-C', 'LDLC', 'VLDL', 'VLDL-C', 'NON-HDL', 'TC/HDL', 'LDL/HDL',
      'APO-A1', 'APO-B', 'APO-RATIO', 'LPA', 'LIPID'
    ].some(c => matchCode(code, c)) ||
    name.includes('lipid') || name.includes('دهون') || name.includes('شحوم') ||
    name.includes('cholesterol') || name.includes('triglyceride') ||
    name.includes('كوليسترول') || name.includes('ثلاثية') || name.includes('lipoprotein')
  ) {
    return { specialtyId: 'spec-chemistry', groupId: 'grp-lipid' };
  }

  // 5. Cardiac Markers & Enzymes Profile (Troponin, CK-MB, CK, Myoglobin, NT-proBNP, Homocysteine, hs-CRP)
  if (
    [
      'TROP', 'TROP-I', 'TROP-T', 'TROPONIN', 'HS-TROP', 'CKMB', 'CK-MB', 'CK', 'CPK',
      'MYO', 'MYOGLOBIN', 'HCY', 'HOMOCYSTEINE', 'HS-CRP', 'HSCRP', 'NT-PROBNP', 'BNP', 'ANP'
    ].some(c => matchCode(code, c)) ||
    name.includes('troponin') || name.includes('تروبونين') || name.includes('ck-mb') ||
    name.includes('myoglobin') || name.includes('nt-probnp') || name.includes('homocysteine') ||
    name.includes('hs-crp') || name.includes('إنزيمات القلب') || name.includes('جلطة القلب')
  ) {
    return { specialtyId: 'spec-chemistry', groupId: 'grp-cardiac' };
  }

  // 6. Pancreatic & GI Enzymes (Amylase, Lipase, Elastase)
  if (
    ['AMYLASE', 'AMY', 'U-AMY', 'LIPASE', 'LIP', 'ELASTASE', 'GASTRIN', 'PEPSINOGEN'].some(c => matchCode(code, c)) ||
    name.includes('amylase') || name.includes('lipase') || name.includes('أميليز') ||
    name.includes('ليبيز') || name.includes('بنكرياس') || name.includes('pancrea')
  ) {
    return { specialtyId: 'spec-chemistry', groupId: 'grp-pancreatic' };
  }

  // 7. Liver Function & Enzymes (LFT)
  if (
    [
      'GPT', 'ALT', 'SGPT', 'GOT', 'AST', 'SGOT', 'ALP', 'ALK-P', 'GGT', 'TSB', 'TBIL', 'BIL-T',
      'DBIL', 'IBIL', 'DIR-BIL', 'BIL-D', 'INDIR-BIL', 'ALB', 'ALBUMIN', 'TP', 'TOTAL-PROTEIN',
      'GLOB', 'GLOBULIN', 'LDH', 'AMMONIA', 'NH3', 'CHE-PSEUDO', 'AG-RATIO', 'FIB-4', 'BILE-ACIDS'
    ].some(c => matchCode(code, c)) ||
    name.includes('liver') || name.includes('كبد') || name.includes('bilirubin') ||
    name.includes('بيليروبين') || name.includes('أبو صفار') ||
    name.includes('transaminase') || name.includes('albumin') || name.includes('ألبومين') ||
    name.includes('مرارة')
  ) {
    return { specialtyId: 'spec-chemistry', groupId: 'grp-liver' };
  }

  // 8. Electrolytes & Minerals Profile (Na, K, Cl, Ca, Ionized Ca, Phos, Mg, Bicarbonate, Osmolality)
  if (
    [
      'NA', 'SODIUM', 'K', 'POTASSIUM', 'CL', 'CHLORIDE', 'CA', 'CALC', 'CALCIUM', 'CA-ION',
      'ION-CA', 'PHOS', 'PHOSPHORUS', 'PO4', 'MG', 'MAGNESIUM', 'BICARB', 'HCO3', 'CO2',
      'ANION-GAP', 'OSM', 'OSM-URINE', 'U-PHOS-24H', 'U-CA-24H', 'U-NA-24H', 'U-K-24H'
    ].some(c => matchCode(code, c)) ||
    name.includes('electrolyte') || name.includes('sodium') || name.includes('potassium') ||
    name.includes('chloride') || name.includes('calcium') || name.includes('magnesium') ||
    name.includes('phosphorus') || name.includes('صوديوم') || name.includes('بوتاسيوم') ||
    name.includes('كلورايد') || name.includes('كالسيوم') || name.includes('مغنيسيوم') ||
    name.includes('فسفور') || name.includes('شوارد')
  ) {
    return { specialtyId: 'spec-chemistry', groupId: 'grp-electrolytes' };
  }

  // 9. Renal Function Profile (RFT: Urea, Creatinine, Uric Acid, eGFR, Microalbumin, 24h Urine Protein)
  if (
    [
      'UREA', 'CREAT', 'CREA', 'CR', 'CREATININE', 'URIC', 'UA', 'BUN', 'EGFR', 'CR-CLEAR',
      'UPCR', 'UACR', 'MALB', 'MICROALB', 'U-PROT-24H', 'CYSTATIN', 'CYST-C', 'B2M-URINE'
    ].some(c => matchCode(code, c)) ||
    name.includes('renal') || name.includes('كلى') || name.includes('kidney') ||
    name.includes('creatinine') || name.includes('كرياتينين') || name.includes('urea') ||
    name.includes('uric') || name.includes('يوريا') || name.includes('نقرس')
  ) {
    return { specialtyId: 'spec-chemistry', groupId: 'grp-renal' };
  }

  // 10. Vitamins, Iron & Trace Elements
  if (
    [
      'VIT-D', 'VITD', 'D3', 'VIT-B12', 'VITB12', 'B12', 'FOLATE', 'FOLIC', 'RBC-FOLATE',
      'IRON', 'FE', 'FERRITIN', 'FER', 'TIBC', 'UIBC', 'TSAT', 'ZINC', 'ZN', 'COPPER', 'CU',
      'SELENIUM', 'CERULOPLAS', 'LEAD-BLOOD', 'VIT-A', 'VIT-B1', 'VIT-B6', 'VIT-C', 'VIT-E'
    ].some(c => matchCode(code, c)) ||
    name.includes('vitamin') || name.includes('فيتامين') || name.includes('iron') ||
    name.includes('حديد') || name.includes('ferritin') || name.includes('فيريتين') ||
    name.includes('مخزون الحديد') || name.includes('فوليك') || name.includes('زنك')
  ) {
    return { specialtyId: 'spec-chemistry', groupId: 'grp-vitamins' };
  }

  // 11. Coagulation & Hemostasis (including D-Dimer)
  if (
    [
      'PT', 'PT-INR', 'INR', 'PTT', 'APTT', 'FIB', 'FIBRINOGEN', 'D-DIMER', 'DDIMER',
      'BT', 'CT', 'FACT-VIII', 'FACT-IX', 'AT-III', 'ANTI-XA', 'APCR', 'PROT-C', 'PROT-S', 'LUPUS-AC'
    ].some(c => matchCode(code, c)) ||
    name.includes('coagulation') || name.includes('تخثر') || name.includes('prothrombin') ||
    name.includes('d-dimer') || name.includes('سيولة') || name.includes('نزف')
  ) {
    return { specialtyId: 'spec-hematology', groupId: 'grp-coag' };
  }

  // 9. ESR & Immunohematology
  if (
    [
      'ESR', 'ABO', 'BG', 'RH', 'COOMBS', 'DAT', 'IAT', 'COOMBS-D', 'COOMBS-I',
      'DAT-COOMBS'
    ].some(c => matchCode(code, c)) ||
    name.includes('esr') || name.includes('ترسب') || name.includes('فصيلة') ||
    name.includes('coombs')
  ) {
    return { specialtyId: 'spec-hematology', groupId: 'grp-esr' };
  }

  // 10. Complete Blood Count (CBC)
  if (
    [
      'CBC', 'HB', 'HGB', 'PCV', 'HCT', 'WBC', 'PLT', 'PLATELET', 'RBC',
      'MCV', 'MCH', 'MCHC', 'RDW', 'RETIC', 'DIFF', 'G6PD', 'HB-ELECTRO',
      'BLOOD-FILM'
    ].some(c => matchCode(code, c)) ||
    name.includes('cbc') || name.includes('هيموغلوبين') || name.includes('صورة الدم') ||
    name.includes('دم') || cat.includes('hematology')
  ) {
    return { specialtyId: 'spec-hematology', groupId: 'grp-cbc' };
  }

  // 11. Thyroid Hormones
  if (
    ['TSH', 'T3', 'T4', 'FT3', 'FT4', 'ANTI-TPO', 'ANTI-TG', 'THYRO'].some(c => matchCode(code, c)) ||
    name.includes('thyroid') || name.includes('درقية') || name.includes('tsh')
  ) {
    return { specialtyId: 'spec-hormones', groupId: 'grp-thyroid' };
  }

  // 12. Fertility & Reproductive Hormones
  if (
    [
      'FSH', 'LH', 'PRL', 'PROLACTIN', 'TESTO', 'TESTOSTERONE', 'E2',
      'ESTRADIOL', 'PROGESTERONE', 'AMH', 'BHCG', 'B-HCG', 'HCG', 'FREE-BHCG',
      'ANDROST', 'DHT'
    ].some(c => matchCode(code, c)) ||
    name.includes('fertility') || name.includes('خصوبة') || name.includes('حمل') ||
    name.includes('prolactin') || name.includes('testosterone')
  ) {
    return { specialtyId: 'spec-hormones', groupId: 'grp-fertility' };
  }

  // 13. Adrenal & Other Endocrine Hormones
  if (
    [
      'CORTISOL', 'ACTH', 'PTH', 'GH', 'DHEA', 'DHEA-S', '17-OHP', 'RENIN-DIR',
      'ARR', 'U-CORT-24'
    ].some(c => matchCode(code, c)) ||
    cat.includes('hormone') || cat.includes('هرمون') || cat.includes('thyroid') || cat.includes('fertility') || cat.includes('pregnancy')
  ) {
    return { specialtyId: 'spec-hormones', groupId: 'grp-adrenal' };
  }

  // 14. Rheumatic & Inflammatory Markers
  if (
    [
      'CRP', 'ASO', 'RF', 'ANTI-CCP', 'CCP', 'ANA', 'ANA-PROFILE', 'C3', 'C4',
      'DSDNA', 'ACL-IGG', 'ACL-IGM', 'B2GP1-G', 'B2GP1-M'
    ].some(c => matchCode(code, c)) ||
    name.includes('crp') || name.includes('روماتيزم') || name.includes('rheuma') ||
    cat.includes('autoimmune') || cat.includes('rheumat')
  ) {
    return { specialtyId: 'spec-immunology', groupId: 'grp-rheuma' };
  }

  // 14b. Virology & Infectious Diseases (category fallback for remaining viral/infectious tests)
  if (cat.includes('virolog') || cat.includes('infectious') || cat.includes('فيروس') || cat.includes('معدية')) {
    return { specialtyId: 'spec-virology', groupId: 'grp-virology-serology' };
  }

  // 15. Microbiology & Microscopy
  if (code.includes('CULT') || name.includes('مزرعة') || name.includes('culture')) {
    return { specialtyId: 'spec-microbiology', groupId: 'grp-culture' };
  }
  if (
    ['GUE', 'GSE', 'SFA', 'URINE', 'STOOL', 'SEMEN', 'FOBT', 'CALPRO-STOOL', 'BENCE-JONES'].some(c => matchCode(code, c)) ||
    cat.includes('مجهري') || cat.includes('microscop') || cat.includes('urine') ||
    cat.includes('body fluid') || cat.includes('parasit') || cat.includes('mycol')
  ) {
    return { specialtyId: 'spec-microbiology', groupId: 'grp-micro-general' };
  }
  if (cat.includes('microbiology') || cat.includes('culture')) {
    return { specialtyId: 'spec-microbiology', groupId: 'grp-culture' };
  }

  // 16. Blood Bank & Transfusion
  if (
    ['ABO', 'RH', 'WEAKD', 'RHPHENO', 'KELL', 'XM-MAJ', 'XM-MIN', 'AB-SCR', 'AB-ID'].some(c => matchCode(code, c)) ||
    name.includes('blood group') || name.includes('فصيلة الدم') || name.includes('cross-match') ||
    cat.includes('بنك الدم') || cat.includes('blood bank')
  ) {
    return { specialtyId: 'spec-bloodbank', groupId: 'grp-bloodbank-all' };
  }

  // 17. Toxicology & Drug Monitoring
  if (
    ['DIGOX', 'LITH', 'VPA', 'CBZ', 'PHT', 'PHB', 'THEO', 'VANCO', 'CYCLO', 'TACRO', 'MTX', 'UDS', 'HEAVY-PANEL'].some(c => matchCode(code, c)) ||
    code.startsWith('UDS-') || name.includes('toxicology') || name.includes('سموم') || name.includes('مخدرات') ||
    cat.includes('السموم') || cat.includes('toxicolog')
  ) {
    return { specialtyId: 'spec-toxicology', groupId: 'grp-toxicology-all' };
  }

  // 18. Molecular Biology & Genetics
  if (
    ['KARYO', 'FISH', 'CMA', 'MLPA', 'WES', 'WGS', 'NIPT', 'PGT', 'BRCA', 'EGFR', 'KRAS', 'CFTR'].some(c => matchCode(code, c)) ||
    code.startsWith('KARYO') || code.startsWith('FISH') || name.includes('mutation') || name.includes('وراثة') || name.includes('جين') ||
    cat.includes('الوراثة') || cat.includes('molecular') || cat.includes('genetic') || cat.includes('newborn')
  ) {
    return { specialtyId: 'spec-molecular', groupId: 'grp-molecular-genetics' };
  }

  // 19. Histopathology & Cytology
  if (
    ['HISTO-PATH', 'FROZEN', 'IHC', 'PAP', 'LBC', 'FNA', 'BIOPSY'].some(c => matchCode(code, c)) ||
    code.startsWith('FNA-') || code.endsWith('-BX') || name.includes('biopsy') || name.includes('خزعة') || name.includes('أنسجة') ||
    cat.includes('الأنسجة') || cat.includes('histopath') || cat.includes('cytolog')
  ) {
    return { specialtyId: 'spec-pathology', groupId: 'grp-pathology-all' };
  }

  // 20. Comprehensive Health & Wellness Panels
  if (
    code.startsWith('CHECKUP-') || code.startsWith('PANEL-') ||
    name.includes('checkup') || name.includes('باقة') ||
    cat.includes('باقات') || cat.includes('wellness') || cat.includes('health panel')
  ) {
    return { specialtyId: 'spec-wellness', groupId: 'grp-wellness-all' };
  }

  // Default fallback for general biochemistry
  return { specialtyId: 'spec-chemistry', groupId: 'grp-biochem' };
}

export function classifyTestCanonical(test: GroupableTest): { specialtyId: string; groupId: string } {
  const categoryUserEdited = Boolean((test as any).categoryUserEdited || (test as any).test?.categoryUserEdited);
  if (test && typeof test === 'object') {
    const weakHit = WEAK_CLASSIFICATION_CACHE.get(test);
    if (
      weakHit &&
      weakHit.code === test.code &&
      weakHit.subCode === test.test?.code &&
      weakHit.name === test.name &&
      weakHit.subName === test.test?.name &&
      weakHit.arabicName === (test as any).arabicName &&
      weakHit.subArabicName === test.test?.arabicName &&
      weakHit.cat === test.category &&
      weakHit.subCat === test.test?.category &&
      weakHit.edited === categoryUserEdited
    ) {
      return weakHit.result;
    }
  }

  const code = String(test.code || test.test?.code || '').toUpperCase().trim();
  const name = `${test.name || ''} ${test.test?.name || ''} ${(test as any).arabicName || ''} ${test.test?.arabicName || ''}`.toLowerCase();
  const cat = String(test.category || test.test?.category || '').toLowerCase();
  const cacheKey = `${code}|${name}|${cat}|${categoryUserEdited ? '1' : '0'}`;

  let result = CANONICAL_CLASSIFICATION_CACHE.get(cacheKey);
  if (!result) {
    result = classifyTestCanonicalUncached(code, name, cat, categoryUserEdited);
    if (CANONICAL_CLASSIFICATION_CACHE.size >= MAX_CLASSIFICATION_CACHE_SIZE) {
      CANONICAL_CLASSIFICATION_CACHE.clear();
    }
    CANONICAL_CLASSIFICATION_CACHE.set(cacheKey, result);
  }

  if (test && typeof test === 'object') {
    WEAK_CLASSIFICATION_CACHE.set(test, {
      code: test.code,
      subCode: test.test?.code,
      name: test.name,
      subName: test.test?.name,
      arabicName: (test as any).arabicName,
      subArabicName: test.test?.arabicName,
      cat: test.category,
      subCat: test.test?.category,
      edited: categoryUserEdited,
      result,
    });
  }

  return result;
}

export function getCanonicalGroupMeta(test: GroupableTest): TestGroupContext & { specialtyNameEn: string; specialtyNameAr: string } {
  const { specialtyId, groupId } = classifyTestCanonical(test);
  const grp = CANONICAL_TEST_GROUPS_MAP.get(groupId) || CANONICAL_TEST_GROUPS_MAP.get('grp-biochem') || CANONICAL_TEST_GROUPS[8];
  const spec = CANONICAL_SPECIALTIES_MAP.get(specialtyId) || CANONICAL_SPECIALTIES[0];

  const isCategoryUserEdited = Boolean(resolveTestField(test, 'categoryUserEdited'));
  const rawCat = resolveTestField(test, 'category');
  if (isCategoryUserEdited && rawCat && String(rawCat).trim()) {
    const editedSectionName = normalizeSectionToEnglish(rawCat);
    return {
      ...grp,
      nameEn: editedSectionName,
      nameAr: null,
      specialtyNameEn: editedSectionName,
      specialtyNameAr: editedSectionName,
    };
  }

  return {
    ...grp,
    specialtyNameEn: spec.nameEn,
    specialtyNameAr: spec.nameEn,
  };
}

function resolveTestField<T extends GroupableTest>(
  test: T,
  field: 'specialtyId' | 'groupId' | 'sortOrder' | 'category' | 'categoryUserEdited'
): any {
  if (test[field] !== undefined && test[field] !== null) {
    return test[field];
  }
  if (test.test && test.test[field] !== undefined && test.test[field] !== null) {
    return test.test[field];
  }
  return null;
}

function sortTestsByOrder<T extends GroupableTest>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const orderA = resolveTestField(a, 'sortOrder');
    const orderB = resolveTestField(b, 'sortOrder');
    if (orderA !== null && orderB !== null) return orderA - orderB;
    if (orderA !== null) return -1;
    if (orderB !== null) return 1;
    return 0;
  });
}

/**
 * Resolves the display category section for a test (Items 1 & 2):
 * - Preserves lab manual overrides (`categoryUserEdited === true`) verbatim.
 * - Preserves the 5 unresolved tests (`AG-CORR`, `TRP`, `DELTA-GAP`, `DELTA-RATIO`, `TONICITY`)
 *   in their existing classification for human review.
 * - Unifies non-user-edited `Thyroid & Hormones` -> `Hormones` without duplicate headers.
 * - Separates reviewed standard `Renal Function` and `Electrolytes` codes into two sections.
 */
function resolveDisplayCategorySection(test: GroupableTest): string {
  const isUserEdited = Boolean(resolveTestField(test, 'categoryUserEdited'));
  const rawCat = resolveTestField(test, 'category');
  const normalized = normalizeSectionToEnglish(rawCat);

  if (isUserEdited && rawCat && String(rawCat).trim()) {
    return normalized;
  }

  const code = String(test.code ?? test.test?.code ?? '').trim().toUpperCase();

  // Keep the 5 unresolved tests visible in their existing classification for review
  if (code && UNRESOLVED_RENAL_ELECTROLYTE_CODES.has(code)) {
    return normalized;
  }

  // Item 1: Unify default Thyroid & Hormones -> Hormones
  if (normalized === 'Thyroid & Hormones') {
    return 'Hormones';
  }

  // Item 2: Separate reviewed standard Renal Function & Electrolytes codes
  if (code && DEFAULT_SPLITTABLE_CATEGORIES.has(normalized.toLowerCase())) {
    if (STANDARD_RENAL_FUNCTION_CODES.has(code)) {
      return 'Renal Function';
    }
    if (STANDARD_ELECTROLYTES_CODES.has(code)) {
      return 'Electrolytes';
    }
  }

  return normalized;
}

/**
 * Checks whether a search query matches legacy section names (e.g. "Thyroid & Hormones",
 * "Renal Function & Electrolytes", "الغدة الدرقية", "وظائف الكلى والأملاح") for a test.
 */
function matchesLegacySectionSearch(test: GroupableTest, query: string): boolean {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return false;
  const displayCat = resolveDisplayCategorySection(test).toLowerCase();
  const rawCat = String(resolveTestField(test, 'category') || '').trim().toLowerCase();
  if (displayCat.includes(q) || rawCat.includes(q)) return true;
  if (displayCat === 'hormones') {
    return (
      'thyroid & hormones'.includes(q) ||
      'الغدة الدرقية والهرمونات'.includes(q) ||
      'هرمونات'.includes(q)
    );
  }
  if (displayCat === 'renal function' || displayCat === 'electrolytes') {
    return (
      'renal function & electrolytes'.includes(q) ||
      'وظائف الكلى والأملاح'.includes(q) ||
      (displayCat === 'renal function' && 'وظائف الكلى'.includes(q)) ||
      (displayCat === 'electrolytes' && ('الأملاح'.includes(q) || 'الشوارد'.includes(q)))
    );
  }
  return false;
}

/**
 * Pure function to group tests either by Category or by Specialty hierarchy.
 */
export function groupTests<T extends GroupableTest>(
  tests: T[],
  style: GroupingStyle = 'specialty',
  options?: {
    specialties?: SpecialtyContext[];
    groups?: TestGroupContext[];
  }
): GroupedTestsResult<T> {
  if (!Array.isArray(tests) || tests.length === 0) {
    return { style, sections: [] };
  }

  // -------------------------------------------------------------
  // Mode 1: Group By Category (English-Only Authoritative Section)
  // -------------------------------------------------------------
  if (style === 'category') {
    const categoryMap = new Map<string, T[]>();

    for (const t of tests) {
      const cat = resolveDisplayCategorySection(t);
      if (!categoryMap.has(cat)) {
        categoryMap.set(cat, []);
      }
      categoryMap.get(cat)!.push(t);
    }

    const sections: GroupBucket<T>[] = [];
    let order = 1;
    categoryMap.forEach((catTests, catName) => {
      const sorted = sortTestsByOrder(catTests);
      sections.push({
        id: null,
        nameEn: catName,
        nameAr: null,
        sortOrder: order++,
        groups: [],
        directTests: sorted,
        allTests: [...sorted],
      });
    });

    return { style: 'category', sections };
  }

  // -------------------------------------------------------------
  // Mode 2: Group By Clinical Specialty (Specialty -> Group? -> Test)
  // -------------------------------------------------------------
  // Flatten groups if specialties contain nested groups
  let effectiveGroups: TestGroupContext[] = [];
  if (Array.isArray(options?.groups) && options!.groups.length > 0) {
    effectiveGroups = [...options!.groups];
  } else if (Array.isArray(options?.specialties)) {
    for (const s of options!.specialties) {
      if (Array.isArray((s as any).groups)) {
        for (const g of (s as any).groups) {
          effectiveGroups.push(g);
        }
      }
    }
  }

  const specialties = (options?.specialties && options.specialties.length > 0) ? options.specialties : CANONICAL_SPECIALTIES;
  const groups = effectiveGroups.length > 0 ? effectiveGroups : CANONICAL_TEST_GROUPS;

  const specMap = new Map<string, SpecialtyContext>(specialties.map(s => [s.id, s]));
  const specByNormalizedName = new Map<string, SpecialtyContext>();
  for (const s of specialties) {
    const normName = normalizeSectionToEnglish(s.nameEn).toLowerCase();
    if (!specByNormalizedName.has(normName)) {
      specByNormalizedName.set(normName, s);
    }
  }
  const groupMap = new Map<string, TestGroupContext>(groups.map(g => [g.id, g]));

  // Specialty ID -> { direct: T[]; groups: Map<groupId, T[]> }
  const specialtyBuckets = new Map<string, { direct: T[]; groups: Map<string, T[]> }>();
  for (const s of specialties) {
    specialtyBuckets.set(s.id, {
      direct: [],
      groups: new Map<string, T[]>(),
    });
  }

  // Dedicated buckets for user-edited detailed English sections that don't share an identical specialty header
  const userSectionBuckets = new Map<string, { nameEn: string; sortOrder: number; tests: T[] }>();
  const otherTests: T[] = [];

  for (const t of tests) {
    const isCategoryUserEdited = Boolean(resolveTestField(t, 'categoryUserEdited'));
    const rawCat = resolveTestField(t, 'category');

    // CRITICAL: When user explicitly edited the test's section, ignore stale inherited specialtyId/groupId
    // and treat the normalized English category as authoritative so printed reports show the exact chosen section.
    if (isCategoryUserEdited && rawCat && String(rawCat).trim()) {
      const editedSectionName = normalizeSectionToEnglish(rawCat);
      const editedKey = editedSectionName.toLowerCase();

      // Check if an existing specialty explicitly matches the user's edited section name
      const rawSId = resolveTestField(t, 'specialtyId');
      const existingSpecForId = rawSId ? specMap.get(rawSId) : undefined;
      const matchedSpec =
        existingSpecForId && normalizeSectionToEnglish(existingSpecForId.nameEn).toLowerCase() === editedKey
          ? existingSpecForId
          : specByNormalizedName.get(editedKey);

      if (matchedSpec && specialtyBuckets.has(matchedSpec.id)) {
        specialtyBuckets.get(matchedSpec.id)!.direct.push(t);
      } else {
        let userBucket = userSectionBuckets.get(editedKey);
        if (!userBucket) {
          const inferred = classifyFromCategoryText(editedSectionName);
          const inferredSpec = inferred ? specMap.get(inferred.specialtyId) || CANONICAL_SPECIALTIES_MAP.get(inferred.specialtyId) : undefined;
          const baseOrder = inferredSpec?.sortOrder ?? 50;
          const subOffset = (DETAILED_SECTION_SORT_INDEX.get(editedKey) ?? 99) / 100;
          userBucket = {
            nameEn: editedSectionName,
            sortOrder: baseOrder + subOffset,
            tests: [],
          };
          userSectionBuckets.set(editedKey, userBucket);
        }
        userBucket.tests.push(t);
      }
      continue;
    }

    let sId = resolveTestField(t, 'specialtyId');
    let gId = resolveTestField(t, 'groupId');
    const canonical = classifyTestCanonical(t);

    // 1. Resolve group & specialty
    const grpMeta = CANONICAL_GROUP_KEYWORDS[canonical.groupId];
    const isGIdValid = gId && groupMap.has(gId) && (!sId || groupMap.get(gId)?.specialtyId === sId);

    if (!isGIdValid) {
      // Look for exact canonical group match first, then matching keywords
      const matchedGrp = groups.find(g => (sId ? g.specialtyId === sId : true) && g.id === canonical.groupId) ||
        groups.find(g => {
          if (sId && g.specialtyId !== sId) return false;
          const gName = `${g.nameEn} ${g.nameAr || ''}`.toLowerCase();
          return grpMeta?.keywords.some(kw => gName.includes(kw));
        });

      if (matchedGrp) {
        gId = matchedGrp.id;
        if (!sId) sId = matchedGrp.specialtyId;
      } else if (!options?.specialties || options.specialties.length === 0) {
        gId = canonical.groupId;
      } else {
        gId = null;
      }
    }

    // 2. Resolve specialty
    if (!sId || !specMap.has(sId)) {
      if (!options?.specialties || options.specialties.length === 0) {
        sId = canonical.specialtyId;
      } else {
        sId = null;
      }
    }

    // 3. Place into bucket
    if (sId && specialtyBuckets.has(sId)) {
      const bucket = specialtyBuckets.get(sId)!;
      if (gId && groupMap.has(gId)) {
        if (!bucket.groups.has(gId)) {
          bucket.groups.set(gId, []);
        }
        bucket.groups.get(gId)!.push(t);
      } else {
        bucket.direct.push(t);
      }
    } else {
      otherTests.push(t);
    }
  }

  const sections: GroupBucket<T>[] = [];

  // Sort specialties by sortOrder
  const sortedSpecs = [...specialties].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  for (const spec of sortedSpecs) {
    const bucket = specialtyBuckets.get(spec.id);
    if (!bucket) continue;

    // Subgroups under this specialty
    const specGroups = groups
      .filter(g => g.specialtyId === spec.id)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

    const subGroupBuckets: SubGroupBucket<T>[] = [];
    const allSpecTests: T[] = [];

    for (const grp of specGroups) {
      const gTests = bucket.groups.get(grp.id) || [];
      if (gTests.length === 0) continue; // Omit empty groups

      const sortedGroupTests = sortTestsByOrder(gTests);

      subGroupBuckets.push({
        id: grp.id,
        specialtyId: spec.id,
        nameEn: normalizeSectionToEnglish(grp.nameEn),
        nameAr: null,
        sortOrder: grp.sortOrder ?? 0,
        tests: sortedGroupTests,
      });

      allSpecTests.push(...sortedGroupTests);
    }

    // Direct tests inside specialty
    const sortedDirectTests = sortTestsByOrder(bucket.direct);

    allSpecTests.push(...sortedDirectTests);

    // Omit empty specialty section
    if (subGroupBuckets.length === 0 && sortedDirectTests.length === 0) {
      continue;
    }

    sections.push({
      id: spec.id,
      nameEn: normalizeSectionToEnglish(spec.nameEn),
      nameAr: null,
      sortOrder: spec.sortOrder ?? 0,
      groups: subGroupBuckets,
      directTests: sortedDirectTests,
      allTests: allSpecTests,
    });
  }

  // Merge user-edited English section buckets in logical clinical order
  if (userSectionBuckets.size > 0) {
    userSectionBuckets.forEach((uBucket, key) => {
      const sortedUserTests = sortTestsByOrder(uBucket.tests);
      sections.push({
        id: `user-section:${key}`,
        nameEn: uBucket.nameEn,
        nameAr: null,
        sortOrder: uBucket.sortOrder,
        groups: [],
        directTests: sortedUserTests,
        allTests: [...sortedUserTests],
      });
    });
    sections.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }

  // Append General section at the end if any tests are ungrouped
  if (otherTests.length > 0) {
    sections.push({
      id: null,
      nameEn: 'General',
      nameAr: null,
      sortOrder: 9999,
      isOther: true,
      groups: [],
      directTests: [...otherTests],
      allTests: [...otherTests],
    });
  }

  return { style: 'specialty', sections };
}
