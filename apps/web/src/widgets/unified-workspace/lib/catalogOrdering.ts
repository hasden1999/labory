/**
 * Catalog Frequency & Clinical Ordering Utility (Pure & Deterministic)
 * FSD Layer: widgets/unified-workspace/lib/catalogOrdering.ts
 *
 * Implements:
 * 1. Primary ordering: By actual database/usage request frequency (auto-learned).
 * 2. Clinical Priority ordering: WHO Model List of Essential In Vitro Diagnostics (EDL)
 *    and Iraqi routine laboratory practice standards (e.g., FBS, Urea, HbA1c, Creatinine
 *    at the top of Biochemistry; CBC, ESR, BG at the top of Hematology, etc.).
 * 3. Robust alias resolution: (GPT/ALT, GOT/AST, CALC/CA, URIC/UA, PT-INR/PT).
 * 4. Puts essential prioritized tests at the head of each category without duplicates.
 */

import { classifyTestCanonical } from '@lab-manager/domain';

export interface TestCatalogItem {
  id: string;
  name: string;
  code?: string;
  arabicName?: string;
  category?: string;
  price?: number;
  [key: string]: any;
}

/** Seeded fallback list for Most Used category when lab has no order history */
export const MOST_USED_FALLBACK_CODES = [
  'CBC',
  'FBS',
  'HBA1C',
  'UREA',
  'CREAT',
  'CA',
  'CHOL',
  'TG',
  'ALT',
  'AST',
  'TSH',
  'VITD',
];

export interface ReceptionCategoryItem {
  id: string;
  label: string;
  isStar?: boolean;
  isFavorite?: boolean;
}

export const RECEPTION_CATEGORIES: ReceptionCategoryItem[] = [
  { id: 'MOST_USED', label: 'Most used', isStar: true },
  { id: 'FAVORITES', label: 'Favorites', isFavorite: true },
  { id: 'BIOCHEMISTRY', label: 'Biochemistry' },
  { id: 'HEMATOLOGY', label: 'Hematology' },
  { id: 'HORMONES', label: 'Hormones' },
  { id: 'SEROLOGY', label: 'Serology' },
  { id: 'VIROLOGY', label: 'Virology' },
  { id: 'IMMUNOLOGY', label: 'Immunology' },
  { id: 'URINE_STOOL', label: 'GUE & GSE' },
  { id: 'TUMOR_MARKERS', label: 'Tumor Markers' },
  { id: 'MICROBIOLOGY', label: 'Microbiology' },
  { id: 'MOLECULAR_PCR', label: 'Molecular (PCR)' },
  { id: 'TOXICOLOGY', label: 'Toxicology' },
  { id: 'BLOOD_BANK', label: 'Blood Bank' },
  { id: 'PATHOLOGY', label: 'Histopathology' },
  { id: 'WELLNESS_PANELS', label: 'Wellness Panels' },
];

/** Standard laboratory aliases mapping for test codes */
export const CODE_ALIASES: Record<string, string[]> = {
  ALT: ['ALT', 'GPT', 'SGPT'],
  GPT: ['ALT', 'GPT', 'SGPT'],
  AST: ['AST', 'GOT', 'SGOT'],
  GOT: ['AST', 'GOT', 'SGOT'],
  CA: ['CA', 'CALC'],
  CALC: ['CA', 'CALC'],
  PT: ['PT', 'PT-INR', 'INR'],
  'PT-INR': ['PT', 'PT-INR', 'INR'],
  PTT: ['PTT', 'APTT'],
  APTT: ['PTT', 'APTT'],
  UA: ['UA', 'URIC'],
  URIC: ['UA', 'URIC'],
  FBS: ['FBS', 'GLU', 'GLUCOSE', 'GLU-F'],
  RBS: ['RBS', 'GLU-R'],
  HBA1C: ['HBA1C', 'A1C', 'HBA1-C'],
  UREA: ['UREA', 'BUN'],
  CREAT: ['CREAT', 'CREATININE', 'CR'],
  CHOL: ['CHOL', 'CHO', 'T-CHOL'],
  TG: ['TG', 'TRIG'],
  TSB: ['TSB', 'BIL-T', 'TBIL'],
  'DIR-BIL': ['DIR-BIL', 'DBIL', 'BIL-D'],
  ALP: ['ALP', 'ALK-P'],
  GUE: ['GUE', 'URINE', 'URINALYSIS'],
  GSE: ['GSE', 'STOOL'],
  SFA: ['SFA', 'SEMEN'],
  VITD: ['VITD', 'VIT-D', 'D3'],
  VITB12: ['VITB12', 'B12'],
  FER: ['FER', 'FERRITIN'],
  BHCG: ['BHCG', 'B-HCG', 'HCG'],
  PSA: ['PSA', 'T-PSA'],
  'F-PSA': ['F-PSA', 'FPSA'],
  CA125: ['CA125', 'CA-125'],
  'CA15-3': ['CA15-3', 'CA153'],
  'CA19-9': ['CA19-9', 'CA199'],
  'HPYLORI-AB': ['HPYLORI-AB', 'HPYLORI'],
  'HPYLORI-STOOL': ['HPYLORI-STOOL', 'HPYLORI-AG'],
  HBSAG: ['HBSAG', 'HBS'],
  HCV: ['HCV', 'HCV-AB'],
  HIV: ['HIV', 'HIV-AB'],
  VDRL: ['VDRL', 'RPR'],
  BG: ['BG', 'BLOOD-GROUP', 'ABO'],
};

const NORMALIZE_CATEGORY_CACHE = new Map<string, string>();
const MAX_NORMALIZE_CATEGORY_CACHE_SIZE = 500;

function normalizeCategoryUncached(c: string): string {
  // 0. Dedicated standalone Serology (الفحوصات السيرولوجية / Serology — distinct from Immunology & Serology)
  if (
    c.includes('سيرولوج') ||
    (c.includes('serology') && !c.includes('immunology'))
  ) {
    return 'SEROLOGY';
  }

  // 1. Virology & Infectious Disease
  if (
    c.includes('فايروس') ||
    c.includes('فيروس') ||
    c.includes('virology') ||
    c.includes('infectious') ||
    c.includes('معدية') ||
    c.includes('hepatitis')
  ) {
    return 'VIROLOGY';
  }

  // 2. Molecular Biology & Genetics / PCR / Newborn Screening
  if (
    c.includes('وراثة') ||
    c.includes('جزيئية') ||
    c.includes('molecular') ||
    c.includes('genetics') ||
    c.includes('pcr') ||
    c.includes('استقلابية') ||
    c.includes('newborn') ||
    c.includes('حديثي الولادة')
  ) {
    return 'MOLECULAR_PCR';
  }

  // 3. Toxicology & Drug Monitoring
  if (
    c.includes('سموم') ||
    c.includes('toxicology') ||
    c.includes('مخدرات') ||
    c.includes('drugs') ||
    c.includes('tdm')
  ) {
    return 'TOXICOLOGY';
  }

  // 4. Blood Bank & Transfusion (MUST be checked before 'دم' -> HEMATOLOGY)
  if (
    c.includes('بنك الدم') ||
    c.includes('blood bank') ||
    c.includes('transfusion') ||
    c.includes('توافق')
  ) {
    return 'BLOOD_BANK';
  }

  // 5. Histopathology & Cytology
  if (
    c.includes('أنسجة') ||
    c.includes('خلايا') ||
    c.includes('pathology') ||
    c.includes('histology') ||
    c.includes('cytology')
  ) {
    return 'PATHOLOGY';
  }

  // 6. Wellness & Health Checkup Panels
  if (
    c.includes('باقات') ||
    c.includes('فحص شامل') ||
    c.includes('wellness') ||
    c.includes('checkup') ||
    c.includes('health panel') ||
    c.includes('تغذية وصحة')
  ) {
    return 'WELLNESS_PANELS';
  }

  // 7. Microbiology, Cultures, Parasitology & Mycology
  if (
    c.includes('أحياء مجهرية') ||
    c.includes('مزارع') ||
    c.includes('microbiology') ||
    c.includes('culture') ||
    c.includes('parasit') ||
    c.includes('mycology') ||
    c.includes('طفيليات') ||
    c.includes('فطريات')
  ) {
    return 'MICROBIOLOGY';
  }

  // 8. Tumor Markers
  if (
    c.includes('أورام') ||
    c.includes('tumor') ||
    c.includes('marker')
  ) {
    return 'TUMOR_MARKERS';
  }

  // 9. Explicit Biochemistry Sub-sections (MUST be checked before 'دم' so 'دهون الدم' does not collide with Hematology!)
  if (
    c.includes('دهون') ||
    c.includes('lipid') ||
    c.includes('cardiac') ||
    c.includes('القلب') ||
    c.includes('كيمياء') ||
    c.includes('chemistry') ||
    c.includes('diabetes') ||
    c.includes('سكري') ||
    c.includes('liver') ||
    c.includes('كبد') ||
    c.includes('renal') ||
    c.includes('كلى') ||
    c.includes('electrolyte') ||
    c.includes('أملاح') ||
    c.includes('vitamin') ||
    c.includes('فيتامين') ||
    c.includes('mineral') ||
    c.includes('معادن') ||
    c.includes('functional')
  ) {
    return 'BIOCHEMISTRY';
  }

  // 10. Hematology & Coagulation
  if (
    c.includes('أمراض الدم') ||
    c.includes('دم') ||
    c.includes('hematology') ||
    c.includes('تخثر') ||
    c.includes('coagulation') ||
    c.includes('نزف')
  ) {
    return 'HEMATOLOGY';
  }

  // 11. Hormones, Thyroid, Endocrinology, Pregnancy & Fertility
  if (
    c.includes('هرمون') ||
    c.includes('hormone') ||
    c.includes('thyroid') ||
    c.includes('غدة') ||
    c.includes('غدد') ||
    c.includes('endocrin') ||
    c.includes('pregnancy') ||
    c.includes('fertility') ||
    c.includes('حمل') ||
    c.includes('ولادة') ||
    c.includes('خصوبة')
  ) {
    return 'HORMONES';
  }

  // 12. Immunology, Serology, Autoimmune & Rheumatology
  if (
    c.includes('مناعة') ||
    c.includes('immunology') ||
    c.includes('أمصال') ||
    c.includes('serology') ||
    c.includes('autoimmune') ||
    c.includes('rheumatology') ||
    c.includes('روماتيزم')
  ) {
    return 'IMMUNOLOGY';
  }

  // 13. Urine, Body Fluids, Stool, General Microscopy & Semen
  if (
    c.includes('إدرار') ||
    c.includes('خروج') ||
    c.includes('urine') ||
    c.includes('stool') ||
    c.includes('body fluid') ||
    c.includes('microscopy') ||
    c.includes('مجهري') ||
    c.includes('بول') ||
    c.includes('براز') ||
    c.includes('سائل منوي') ||
    c.includes('semen') ||
    c.includes('سوائل الجسم')
  ) {
    return 'URINE_STOOL';
  }

  // 14. Default fallback: Biochemistry
  return 'BIOCHEMISTRY';
}

/** Normalizes category names (Arabic or English) to standard category keys */
export function normalizeCategory(categoryName?: string): string {
  if (!categoryName) return 'BIOCHEMISTRY';
  const cached = NORMALIZE_CATEGORY_CACHE.get(categoryName);
  if (cached) return cached;

  const c = categoryName.toLowerCase().trim();
  const result = normalizeCategoryUncached(c);
  if (NORMALIZE_CATEGORY_CACHE.size >= MAX_NORMALIZE_CATEGORY_CACHE_SIZE) {
    NORMALIZE_CATEGORY_CACHE.clear();
  }
  NORMALIZE_CATEGORY_CACHE.set(categoryName, result);
  return result;
}

const SEROLOGY_EXACT_CODES = new Set([
  'HBSAG', 'HBSAB', 'ANTI-HBS', 'HBCAB-T', 'ANTI-HBC-TOT', 'HBCAB-M', 'ANTI-HBC-IGM',
  'HBEAG', 'HBEAB', 'ANTI-HBE', 'HCV', 'HCVAB', 'HCVAG', 'HDVAB',
  'HAVIGM', 'HAV-IGM', 'HAVIGG', 'HAV-IGG', 'HEVIGM', 'HEV-IGM', 'HEVIGG',
  'HIV', 'HIV-AB', 'HIV-CONF', 'HTLV',
  'VDRL', 'RPR', 'TPHA', 'FTA-ABS', 'TPPA', 'SYPH-EIA',
  'ROSE', 'ROSE-BENGAL', 'BRUC-ROSE', 'WRIGHT', 'BRUC-STA', 'BRUC-2ME', 'BRUC-COOMBS', 'BRUC-IGM',
  'WIDAL', 'TYPHI-IGM', 'TYPH-RAPID', 'TUBEX',
  'HPYLORI-AB', 'HP-IGG', 'HP-IGM', 'HP-AG', 'HPYLORI-STOOL', 'H-PYLORI-AB', 'H-PYLORI-AG',
  'TORCH', 'TOXIGG', 'TOXIGM', 'TOX-AVID', 'TOXO-G', 'TOXO-M', 'TOXO-IGG', 'TOXO-IGM',
  'RUBIGG', 'RUBIGM', 'RUB-AVID', 'RUB-G', 'RUB-M', 'RUBELLA-IGG', 'RUBELLA-IGM',
  'CMVIGG', 'CMVIGM', 'CMV-AVID', 'CMV-G', 'CMV-M',
  'HSV1-IGG', 'HSV2-IGG', 'HSV-IGM', 'HSV-G', 'HSV-M',
  'EBV-VCAG', 'EBV-VCAM', 'EBV-EBNA', 'EBV-EA', 'EBV-VCA', 'EBV-VCA-M', 'MONO',
  'VZV-IGG', 'VZV-IGM', 'MEAS-G', 'MEAS-M', 'MUMPS-G', 'MUMPS-M', 'POLIO',
  'INFL-AG', 'COVID-AG', 'COVID-IGG', 'COVID-IGM', 'ROTA',
  'DENGUE', 'DENGUE-NS1', 'DENGUE-IGM', 'WNV', 'RABIES', 'PARVO-B19-G', 'PARVO-B19-M',
  'CRP', 'CRP-Q', 'RF', 'ASO', 'ASOT', 'ADNASEB',
  'WEIL', 'RICKETT', 'QFEVER', 'LEPTO', 'BORREL', 'TULAR',
  'CHLAM-AG', 'CHLAM-IGG', 'CHLAM-IGM', 'CPN', 'MYCO-PN', 'MYCO-PN-G', 'MYCO-PN-M',
  'LEGION-AG', 'PNEUMO-AG', 'STREP-A', 'TETANUS', 'CDIFF-TOX',
  'LEISH-RK39', 'LEISH-IFAT', 'CHAGAS', 'SCHIST-AB', 'ECHINO-AB', 'CYSTI-AB',
  'TOXO-CAN', 'STRONGY', 'FILAR-AB', 'TRICHIN', 'ENTAM-AB', 'GIARD-AG', 'CRYPTO-AG',
]);

/** Identifies routine Serology tests while excluding PCR, cultures, and wellness panels */
export function isSerologyTest(t: TestCatalogItem): boolean {
  if (!t) return false;
  if (normalizeCategory(t.category) === 'SEROLOGY') return true;
  if ((t as any).categoryUserEdited) return false;

  const code = (t.code || '').toUpperCase().trim();
  if (code.startsWith('CHECKUP-') || code.includes('PCR') || code.includes('DNA') || code.includes('RNA')) {
    return false;
  }
  return SEROLOGY_EXACT_CODES.has(code);
}

/**
 * Checks whether a test belongs to a specific Reception Category (including clinical sub-profiles like DIABETIC, LIPID, RENAL, LIVER, etc.).
 */
export function matchesReceptionCategory(t: TestCatalogItem, categoryId: string): boolean {
  if (!t || !categoryId) return false;
  const key = categoryId.toUpperCase().trim();
  const rawCategory = String(t.category ?? '').trim();
  const rawCategoryLower = rawCategory.toLowerCase();
  const normalizedCat = normalizeCategory(rawCategory);

  // Respect manual section/category edits made by the lab inside Catalog Settings — NEVER fall back to classifyTestCanonical
  if ((t as any).categoryUserEdited) {
    switch (key) {
      case 'DIABETIC':
        return normalizedCat === 'BIOCHEMISTRY' && (rawCategoryLower.includes('diabet') || rawCategoryLower.includes('سكري'));
      case 'LIPID':
        return normalizedCat === 'BIOCHEMISTRY' && (rawCategoryLower.includes('lipid') || rawCategoryLower.includes('دهون'));
      case 'RENAL':
        return normalizedCat === 'BIOCHEMISTRY' && (rawCategoryLower.includes('renal') || rawCategoryLower.includes('كلى'));
      case 'ELECTROLYTES':
        return normalizedCat === 'BIOCHEMISTRY' && (rawCategoryLower.includes('electrolyte') || rawCategoryLower.includes('أملاح'));
      case 'LIVER':
        return normalizedCat === 'BIOCHEMISTRY' && (rawCategoryLower.includes('liver') || rawCategoryLower.includes('كبد'));
      case 'CARDIAC':
        return normalizedCat === 'BIOCHEMISTRY' && (rawCategoryLower.includes('cardiac') || rawCategoryLower.includes('قلب'));
      case 'VITAMINS':
        return normalizedCat === 'BIOCHEMISTRY' && (rawCategoryLower.includes('vitamin') || rawCategoryLower.includes('فيتامين') || rawCategoryLower.includes('mineral') || rawCategoryLower.includes('معادن'));
      default:
        return normalizedCat === key;
    }
  }

  if (key === 'SEROLOGY') {
    return isSerologyTest(t);
  }

  const isGenericOrEmptyCategory =
    !rawCategory || rawCategoryLower === 'general' || rawCategoryLower === 'عام' || rawCategoryLower === 'other';

  const canonical = classifyTestCanonical(t);

  switch (key) {
    case 'DIABETIC':
      return canonical.groupId === 'grp-diabetes';
    case 'LIPID':
      return canonical.groupId === 'grp-lipid';
    case 'RENAL':
      return canonical.groupId === 'grp-renal';
    case 'ELECTROLYTES':
      return canonical.groupId === 'grp-electrolytes';
    case 'LIVER':
      return canonical.groupId === 'grp-liver';
    case 'CARDIAC':
      return canonical.groupId === 'grp-cardiac';
    case 'VITAMINS':
      return canonical.groupId === 'grp-vitamins';
    case 'BIOCHEMISTRY':
      return isGenericOrEmptyCategory
        ? canonical.specialtyId === 'spec-chemistry' || normalizedCat === 'BIOCHEMISTRY'
        : normalizedCat === 'BIOCHEMISTRY';
    case 'HEMATOLOGY':
      return isGenericOrEmptyCategory
        ? canonical.specialtyId === 'spec-hematology'
        : normalizedCat === 'HEMATOLOGY';
    case 'HORMONES':
      return isGenericOrEmptyCategory
        ? canonical.specialtyId === 'spec-hormones'
        : normalizedCat === 'HORMONES';
    case 'TUMOR_MARKERS':
      return isGenericOrEmptyCategory
        ? canonical.specialtyId === 'spec-tumor'
        : normalizedCat === 'TUMOR_MARKERS';
    case 'URINE_STOOL':
      return isGenericOrEmptyCategory
        ? canonical.groupId === 'grp-micro-general'
        : normalizedCat === 'URINE_STOOL';
    case 'MICROBIOLOGY':
      return isGenericOrEmptyCategory
        ? canonical.groupId === 'grp-culture'
        : normalizedCat === 'MICROBIOLOGY';
    default:
      return normalizedCat === key;
  }
}

/** Matches a test against a priority code using code, aliases, ID, and canonical names */
export function matchTestToPriorityCode(t: TestCatalogItem, priorityCode: string): boolean {
  if (!t) return false;
  const p = priorityCode.toUpperCase().trim();
  const code = (t.code || '').toUpperCase().trim();
  const id = (t.id || '').toLowerCase().trim();
  const name = (t.name || '').toLowerCase();

  // 1. Exact code match
  if (code === p) return true;

  // 2. Alias match
  const aliases = CODE_ALIASES[p] || [];
  if (aliases.includes(code)) return true;

  // 3. ID match: 't-' + code or 't-' + alias
  if (id === `t-${p.toLowerCase()}` || id === p.toLowerCase()) return true;
  if (aliases.some((a) => id === `t-${a.toLowerCase()}` || id === a.toLowerCase())) return true;

  // 4. Targeted specific name checks for standard tests
  if (p === 'CREAT' && name.includes('creatinine')) return true;
  if (p === 'CHOL' && (name.includes('cholesterol') || name.includes('lipid profile'))) return true;
  if (p === 'TG' && name.includes('triglycerides')) return true;
  if (p === 'ALT' && (name.includes('sgpt') || name.includes('alanine aminotransferase') || name.includes('alt'))) return true;
  if (p === 'AST' && (name.includes('sgot') || name.includes('aspartate aminotransferase') || name.includes('ast'))) return true;
  if (p === 'VITD' && (name.includes('vitamin d') || name.includes('25-oh'))) return true;
  if (p === 'FBS' && (name.includes('fasting blood sugar') || name.includes('fasting glucose'))) return true;
  if (p === 'RBS' && (name.includes('random blood sugar') || name.includes('random glucose'))) return true;
  if (p === 'HBA1C' && (name.includes('glycated hemoglobin') || name.includes('hba1c'))) return true;
  if (p === 'UREA' && (name.includes('blood urea') || name.includes('urea'))) return true;
  if (p === 'URIC' && name.includes('uric acid')) return true;
  if (p === 'CBC' && (name.includes('complete blood count') || name.includes('cbc'))) return true;
  if (p === 'GUE' && (name.includes('general urine') || name.includes('gue'))) return true;
  if (p === 'GSE' && (name.includes('general stool') || name.includes('gse'))) return true;

  return false;
}

/** Fallback Clinical Priority Tests list per category (WHO EDL & Iraqi routine laboratory practice) */
export const CLINICAL_FALLBACK_TOP_CODES: Record<string, string[]> = {
  BIOCHEMISTRY: [
    'FBS',
    'UREA',
    'HBA1C',
    'CREAT',
    'RBS',
    'URIC',
    'CHOL',
    'TG',
    'HDL',
    'LDL',
    'GPT',
    'ALT',
    'GOT',
    'AST',
    'TSB',
    'DIR-BIL',
    'ALP',
    'CALC',
    'CA',
    'NA',
    'K',
    'CL',
    'TP',
    'ALB',
    'AMYLASE',
    'LIPASE',
    'CK',
    'CKMB',
    'LDH',
    'PHOS',
    'MG',
  ],
  CHEMISTRY: [
    'FBS',
    'UREA',
    'HBA1C',
    'CREAT',
    'RBS',
    'URIC',
    'CHOL',
    'TG',
    'HDL',
    'LDL',
    'GPT',
    'ALT',
    'GOT',
    'AST',
    'TSB',
    'DIR-BIL',
    'ALP',
    'CALC',
    'CA',
    'NA',
    'K',
    'CL',
    'TP',
    'ALB',
    'AMYLASE',
    'LIPASE',
    'CK',
    'CKMB',
    'LDH',
    'PHOS',
    'MG',
  ],
  HEMATOLOGY: [
    'CBC',
    'ESR',
    'BG',
    'PT-INR',
    'PT',
    'PTT',
    'APTT',
    'BT',
    'CT',
    'HB',
    'PCV',
    'PLT',
    'FER',
    'FERRITIN',
    'IRON',
    'TIBC',
    'RETIC',
    'B-FILM',
    'BLOOD-FILM',
    'G6PD',
    'HB-ELEC',
    'COOMBS-D',
    'COOMBS-IND',
    'SICKLING',
  ],
  HORMONES: [
    'TSH',
    'FT4',
    'FT3',
    'T4',
    'T3',
    'PRL',
    'TESTO',
    'F-TESTO',
    'LH',
    'FSH',
    'E2',
    'PROG',
    'BHCG',
    'B-HCG',
    'AMH',
    'CORTISOL',
    'DHEA-S',
    '17-OHP',
    'PTH',
    'ACTH',
    'GH',
    'INSULIN',
  ],
  SEROLOGY: [
    'WIDAL',
    'ROSE',
    'ROSE-BENGAL',
    'WRIGHT',
    'BRUC-STA',
    'CRP',
    'CRP-Q',
    'RF',
    'ASO',
    'ASOT',
    'HBSAG',
    'HCV',
    'HCVAB',
    'HIV',
    'VDRL',
    'RPR',
    'TPHA',
    'HPYLORI-AB',
    'HPYLORI-STOOL',
    'HP-IGG',
    'HP-IGM',
    'TORCH',
    'TOXO-IGG',
    'TOXO-IGM',
    'TOXIGG',
    'TOXIGM',
    'RUBELLA-IGG',
    'RUBELLA-IGM',
    'RUBIGG',
    'RUBIGM',
    'CMVIGG',
    'CMVIGM',
    'HSV-G',
    'HSV-M',
    'TYPHI-IGM',
    'DENGUE',
  ],
  IMMUNOLOGY: [
    'CRP',
    'RF',
    'ASO',
    'WIDAL',
    'ROSE',
    'HPYLORI-AB',
    'HPYLORI',
    'HBSAG',
    'HCV',
    'HIV',
    'VDRL',
    'RPR',
    'ANA',
    'ANTI-CCP',
    'DS-DNA',
    'TOXO-IGG',
    'TOXO-IGM',
    'RUBELLA-IGG',
    'RUBELLA-IGM',
  ],
  URINE_STOOL: [
    'GUE',
    'GSE',
    'SFA',
    'SEMEN',
    'FOBT',
    'HPYLORI-STOOL',
    'HPYLORI-AG',
    'PREG-TEST',
    'MALB',
    'ROTA-ADENO',
    'AFB-SMEAR',
  ],
  TUMOR_MARKERS: [
    'PSA',
    'FPSA',
    'F-PSA',
    'CEA',
    'CA125',
    'CA15-3',
    'CA19-9',
    'AFP',
    'B2M',
    'HE4',
    'ROMA',
    'NSE',
    'CYFRA',
    'CA72-4',
  ],
  VIROLOGY: [
    'HBSAG',
    'HCVAB',
    'HCV',
    'HIV',
    'VDRL',
    'TPHA',
    'TORCH',
    'COVID-PCR',
    'HBV-DNA',
    'HCV-RNA',
    'WIDAL',
    'BRUC-ROSE',
    'TOXIGG',
    'TOXIGM',
    'RUBIGG',
    'RUBIGM',
    'CMVIGG',
    'CMVIGM',
  ],
  MOLECULAR_PCR: [
    'HBV-DNA',
    'HCV-RNA',
    'HPV-DNA',
    'TB-PCR',
    'KARYO',
    'NIPT',
    'FMF',
    'WES',
    'FISH',
    'JAK2',
    'BCRABL',
  ],
  BLOOD_BANK: [
    'ABO',
    'RH',
    'WEAKD',
    'XM-MAJ',
    'XM-MIN',
    'AB-SCR',
    'COOMBS-D',
    'COOMBS-I',
  ],
  TOXICOLOGY: [
    'UDS',
    'HEAVY-PANEL',
    'DIGOX',
    'LITH',
    'VPA',
    'CBZ',
    'VANCO',
    'TACRO',
  ],
  PATHOLOGY: [
    'PAP',
    'FNA',
    'HISTO-PATH',
    'FROZEN',
    'IHC',
    'BIOPSY',
  ],
  WELLNESS_PANELS: [
    'CHECKUP-B',
    'CHECKUP-C',
    'CHECKUP-PREOP',
    'CHECKUP-PCOS',
    'CHECKUP-W',
    'CHECKUP-M',
    'CHECKUP-FERT-F',
    'CHECKUP-HAIR',
  ],
  MICROBIOLOGY: [
    'UCULT',
    'SCULT',
    'SPUT-CULT',
    'WOUND',
    'HVS',
    'BCULT',
    'KOH',
    'GRAM',
  ],
  VITAMINS_MARKERS: [
    'VITD',
    'VITB12',
    'FER',
    'FERRITIN',
    'FOLIC',
    'PSA',
    'F-PSA',
    'CEA',
    'CA125',
    'CA15-3',
    'CA19-9',
    'AFP',
    'B2M',
    'CA242',
    'CA72-4',
  ],
};

/**
 * Returns tests for the 'Most used' category, sorted by actual lab order frequency,
 * with fallback to the standard clinical essential tests list.
 */
export function getMostUsedTests(
  tests: TestCatalogItem[],
  frequencyMap: Record<string, number> = {},
  limit: number = 24
): TestCatalogItem[] {
  if (!tests || tests.length === 0) return [];

  const hasHistory = Object.values(frequencyMap).some((count) => count > 0);

  if (hasHistory) {
    // 1. Rank tests by frequency (strictly capped to limit so the DOM stays lightweight)
    const maxItems = Math.max(1, limit);
    const scored = tests
      .map((t) => {
        const idCount = frequencyMap[String(t.id)] || 0;
        const codeCount = t.code ? (frequencyMap[String(t.code).toUpperCase().trim()] || 0) : 0;
        return { test: t, count: Math.max(idCount, codeCount) };
      })
      .filter((item) => item.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, maxItems)
      .map((item) => item.test);

    // 2. Backfill with fallback essential codes if needed
    const existingIds = new Set(scored.map((t) => String(t.id)));
    for (const code of MOST_USED_FALLBACK_CODES) {
      if (scored.length >= maxItems && existingIds.size >= maxItems) break;
      const match = tests.find(
        (t) => !existingIds.has(String(t.id)) && matchTestToPriorityCode(t, code)
      );
      if (match) {
        scored.push(match);
        existingIds.add(String(match.id));
      }
    }
    return scored.slice(0, maxItems);
  }

  // Pure fallback: matching by code or name in fallback order
  const result: TestCatalogItem[] = [];
  const seenIds = new Set<string>();

  for (const code of MOST_USED_FALLBACK_CODES) {
    const match = tests.find(
      (t) => !seenIds.has(String(t.id)) && matchTestToPriorityCode(t, code)
    );
    if (match) {
      result.push(match);
      seenIds.add(String(match.id));
    }
  }

  return result;
}

/**
 * Returns tests saved in the laboratory's Favorites list, preserving the saved order
 * and deduplicating by test id (with code fallback when an id is not directly matched).
 */
export function getFavoriteTests(
  tests: TestCatalogItem[],
  favoriteIds: string[] = []
): TestCatalogItem[] {
  if (!tests || tests.length === 0 || !favoriteIds || favoriteIds.length === 0) return [];

  const byId = new Map<string, TestCatalogItem>();
  const byCode = new Map<string, TestCatalogItem>();

  for (let i = 0; i < tests.length; i++) {
    const t = tests[i];
    if (!t) continue;
    const idKey = String(t.id);
    if (!byId.has(idKey) || (byId.get(idKey)?.active === false && t.active !== false)) {
      byId.set(idKey, t);
    }
    const codeKey = (t.code || '').toUpperCase().trim();
    if (codeKey && (!byCode.has(codeKey) || (byCode.get(codeKey)?.active === false && t.active !== false))) {
      byCode.set(codeKey, t);
    }
  }

  const result: TestCatalogItem[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < favoriteIds.length; i++) {
    const rawKey = String(favoriteIds[i] ?? '').trim();
    if (!rawKey) continue;
    const matched = byId.get(rawKey) || byCode.get(rawKey.toUpperCase());
    if (matched) {
      const mId = String(matched.id);
      if (!seenIds.has(mId)) {
        seenIds.add(mId);
        result.push(matched);
      }
    }
  }

  return result;
}

/**
 * Re-orders a catalog array placing the most important tests first.
 * @param tests The catalog tests array
 * @param frequencyMap Optional map of testId/code -> count (from local offline stats & samples)
 * @param topLimit Maximum number of top tests prioritized at the head (default 30)
 * @param selectedCategory Optional category identifier to narrow prioritization
 */
export function orderCatalogByImportance(
  tests: TestCatalogItem[],
  frequencyMap: Record<string, number> = {},
  topLimit: number = 30,
  selectedCategory?: string
): TestCatalogItem[] {
  if (!tests || tests.length === 0) return [];

  const targetCategory = selectedCategory ? normalizeCategory(selectedCategory) : null;

  // Scoring function for a test
  const getTestScore = (t: TestCatalogItem): number => {
    let score = 0;

    // A. Real frequency (from samples / local usage)
    const idCount = frequencyMap[String(t.id)] || 0;
    const codeCount = t.code ? (frequencyMap[String(t.code).toUpperCase().trim()] || 0) : 0;
    const freq = Math.max(idCount, codeCount);
    if (freq > 0) {
      score += 100000 + freq * 100;
    }

    // B. Clinical essential priority in its category
    const cat = targetCategory || normalizeCategory(t.category);
    const priorityList = CLINICAL_FALLBACK_TOP_CODES[cat] || CLINICAL_FALLBACK_TOP_CODES.BIOCHEMISTRY;

    for (let idx = 0; idx < priorityList.length; idx++) {
      if (matchTestToPriorityCode(t, priorityList[idx])) {
        // Earlier in priority list = higher score
        score += 50000 - idx * 100;
        break;
      }
    }

    return score;
  };

  const scored = tests.map((t) => ({ test: t, score: getTestScore(t) }));

  // Tests with positive scores (frequent or clinical essentials) sorted descending by score
  const prioritized = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topLimit)
    .map((s) => s.test);

  const seenIds = new Set(prioritized.map((t) => String(t.id)));

  // Remainder preserves current stable catalog order
  const remainder = tests.filter((t) => !seenIds.has(String(t.id)));

  return [...prioritized, ...remainder];
}
