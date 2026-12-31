/**
 * Path 2: Simple Custom Test Form JSON Pack Engine (`labryo.simple_test_form.v1`)
 *
 * Pure, zero-Node-dependency module for lightweight custom clinical test forms
 * (e.g., Breast Discharge Examination, Ear/Eye/Wound Direct Swab) without CBC/SFA complexity.
 *
 * Guarantees:
 * - Strict schema & security validation: ZERO HTML/SVG/JS/CSS code, ZERO URLs/data-URIs,
 *   ZERO prototype pollution, strict `custom-form-*` & `custom-test-*` namespacing,
 *   and hard-block against overriding built-in clinical workstations (CBC/GUE/GSE/SFA/AMH/BHCG/HVS/OGTT).
 * - Immutable imported baseline + local editability + 1-click restore to baseline.
 * - Full protection of previously saved patient results via frozen `_snapshot` embedded in
 *   every saved `SampleTest.resultValue` PLUS `versionHistory` in `Settings.extendedJson.customSimpleForms`.
 * - Shared 1:1 XSS-safe HTML renderer used in both UI live preview and server PDF print (`PrintBody.ts`).
 */

import {
  computeDeterministicFingerprint,
  hasUnsafeClinicalTextOrLink,
} from './appearanceThemePack';

export const SIMPLE_TEST_FORM_PACK_TYPE = 'labryo.simple_test_form.v1' as const;
export const SIMPLE_TEST_FORM_SCHEMA_VERSION = 1 as const;
export const CUSTOM_SIMPLE_FORM_RESULT_TYPE = 'CUSTOM_SIMPLE_FORM' as const;
export const MAX_SIMPLE_FORM_PACK_BYTES = 48 * 1024;
export const MAX_CUSTOM_SIMPLE_FORMS = 40;
export const MAX_SIMPLE_FORM_FIELDS = 16;
export const MAX_VERSION_HISTORY_PER_FORM = 12;

export type SimpleFormBannerStyle = 'oval' | 'ribbon' | 'clean';
export type SimpleFormBodyLayout = 'report_lines' | 'compact_table';
export type SimpleFormFieldKind = 'descriptor_count_unit' | 'bracketed_value' | 'text' | 'select';

export interface SimpleFormFieldDefinition {
  key: string;
  label: string;
  arabicLabel?: string;
  kind: SimpleFormFieldKind;
  unit?: string;
  normalRange?: string;
  descriptorOptions?: string[];
  countOptions?: string[];
  options?: string[];
  defaultDescriptor?: string;
  defaultCount?: string;
  defaultValue?: string;
  abnormalDescriptors?: string[];
  abnormalValues?: string[];
  maxNormalCount?: number;
}

export type SimpleFormFieldEntryValue =
  | string
  | {
      descriptor?: string;
      count?: string;
      value?: string;
    };

export interface CustomSimpleFormDefinition {
  bannerTitle: string;
  bannerSubtitle?: string;
  bannerStyle: SimpleFormBannerStyle;
  bannerColor: string; // 'INHERIT' | '#RGB' | '#RRGGBB'
  bodyLayout: SimpleFormBodyLayout;
  paperPreference: 'INHERIT' | 'A4' | 'A5';
  fontSizePx: number;
  highlightAbnormal: boolean;
  showNotesField: boolean;
  fields: SimpleFormFieldDefinition[];
  normalPreset?: Record<string, SimpleFormFieldEntryValue>;
}

export interface SimpleTestCatalogSpec {
  id: string;
  code: string;
  name: string;
  arabicName?: string;
  category: string;
  price: number;
  unit?: string;
  sampleType?: string;
  tubeType?: string;
  refRangeText?: string;
}

export interface SimpleTestFormPackMeta {
  packId: string;
  titleAr: string;
  titleEn?: string;
  description?: string;
  version: number;
}

export interface SimpleTestFormPack {
  packType: typeof SIMPLE_TEST_FORM_PACK_TYPE;
  schemaVersion: typeof SIMPLE_TEST_FORM_SCHEMA_VERSION;
  meta: SimpleTestFormPackMeta;
  testCatalog: SimpleTestCatalogSpec;
  formDefinition: CustomSimpleFormDefinition;
}

export interface CustomSimpleFormVersionEntry {
  version: number;
  archivedAt: string;
  definition: CustomSimpleFormDefinition;
}

export interface StoredCustomSimpleFormRecord {
  formId: string;
  testId: string;
  testCode: string;
  testName: string;
  arabicName?: string;
  category: string;
  price: number;
  unit?: string;
  sampleType?: string;
  tubeType?: string;
  localVersion: number;
  isLocallyEdited: boolean;
  updatedAt: string;
  activeDefinition: CustomSimpleFormDefinition;
  baseline: {
    pack: SimpleTestFormPack;
    importedAt: string;
    fingerprint: string;
  };
  versionHistory: CustomSimpleFormVersionEntry[];
}

export interface CustomSimpleFormsRegistry {
  version: 1;
  items: Record<string, StoredCustomSimpleFormRecord>;
}

export interface CustomSimpleFormResultPayload {
  _formType: typeof CUSTOM_SIMPLE_FORM_RESULT_TYPE;
  _schemaId: string;
  _schemaVersion: number;
  _snapshot: CustomSimpleFormDefinition;
  values: Record<string, SimpleFormFieldEntryValue>;
  notes?: string;
}

export interface SimpleTestFormValidationResult {
  ok: boolean;
  pack?: SimpleTestFormPack;
  errors: string[];
  warnings: string[];
}

export type SimpleTestFormConflictStrategy = 'UPDATE_EXISTING' | 'CREATE_NEW_COPY';

export interface SimpleTestFormConflictReport {
  hardBlocked: boolean;
  hardBlockReason?: string;
  existingFormRecord?: StoredCustomSimpleFormRecord;
  existingCatalogById?: any;
  existingCatalogByCode?: any;
  existingCatalogByName?: any;
  linkedCatalogTest?: any;
  updateExistingTarget?: any;
  canUpdateExisting: boolean;
  updateExistingBlockedReason?: string;
  canCreateNewCopy: boolean;
  createNewCopyBlockedReason?: string;
  recommendedStrategy: SimpleTestFormConflictStrategy;
  hasCatalogConflict: boolean;
  hasConflictingIds: boolean;
  hasProtectedBuiltInConflict: boolean;
  installedCount: number;
  maxCapacity: number;
  suggestedUniquePackId: string;
  suggestedUniqueCode: string;
  suggestedUniqueTestId: string;
  suggestedUniqueName: string;
  warnings: string[];
}

export type SimpleTestFormImportExecutionPlan =
  | {
      ok: false;
      error: string;
    }
  | {
      ok: true;
      mode: 'UPDATE_EXISTING';
      targetFormId: string;
      targetCatalogTestId: string;
      resolvedTestId: string;
      resolvedCode: string;
      resolvedName: string;
      effectivePack: SimpleTestFormPack;
    }
  | {
      ok: true;
      mode: 'CREATE_NEW_COPY';
      targetFormId: string;
      resolvedTestId: string;
      resolvedCode: string;
      resolvedName: string;
      effectivePack: SimpleTestFormPack;
    };

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PACK_ID_RE = /^custom-form-[a-z0-9][a-z0-9-]{1,46}$/;
const TEST_ID_RE = /^custom-test-[a-z0-9][a-z0-9-]{1,46}$/;
const TEST_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,23}$/;
const FIELD_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export const RESERVED_BUILTIN_TEST_CODES = new Set<string>([
  'CBC',
  'FBC',
  'COMPLETE-BLOOD-COUNT',
  'GUE',
  'URINE',
  'URINE-ROUTINE',
  'CUE',
  'URINE-RE',
  'GSE',
  'STOOL',
  'STOOL-ROUTINE',
  'CSE',
  'STOOL-RE',
  'SFA',
  'SEMEN',
  'SEMEN-ANALYSIS',
  'AMH',
  'BHCG',
  'B-HCG',
  'BETA-HCG',
  'HCG',
  'OGTT',
  'GTT',
  'COAG',
  'COAG-PROFILE',
  'PT',
  'INR',
  'APTT',
  'HVS',
  'HVS-SWAB',
  'H.V.SWAB',
  'CULTURE',
  'C&S',
  'BLOOD-FILM',
  'BODY-FLUID',
  'STONE',
  'STONE-ANALYSIS',
]);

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

function normalizeNameForMatch(name: unknown): string {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function scanSafetyRecursive(
  node: unknown,
  pathPrefix: string,
  errors: string[],
  depth = 0
): void {
  if (depth > 7) {
    errors.push(`تجاوز عمق البنية المسموح في "${pathPrefix}".`);
    return;
  }
  if (typeof node === 'string') {
    if (hasUnsafeClinicalTextOrLink(node)) {
      errors.push(`تم رفض نص يحتوي على كود HTML/CSS/JS أو رابط خارجي في "${pathPrefix}".`);
    }
    return;
  }
  if (Array.isArray(node)) {
    if (node.length > 40) {
      errors.push(`تجاوز عدد العناصر المسموح في "${pathPrefix}".`);
      return;
    }
    node.forEach((item, idx) => scanSafetyRecursive(item, `${pathPrefix}[${idx}]`, errors, depth + 1));
    return;
  }
  if (isPlainRecord(node)) {
    for (const k of Object.keys(node)) {
      if (PROTOTYPE_POLLUTION_KEYS.has(k)) {
        errors.push(`مفتاح محظور أمنياً "${k}" في "${pathPrefix}".`);
        continue;
      }
      scanSafetyRecursive(node[k], pathPrefix ? `${pathPrefix}.${k}` : k, errors, depth + 1);
    }
  }
}

function validateStringArray(
  raw: unknown,
  fieldPath: string,
  maxItems: number,
  maxLen: number,
  errors: string[]
): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(`${fieldPath} يجب أن يكون مصفوفة نصوص.`);
    return undefined;
  }
  if (raw.length > maxItems) {
    errors.push(`${fieldPath} يتجاوز الحد الأقصى (${maxItems} خياراً).`);
    return undefined;
  }
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = typeof raw[i] === 'string' ? raw[i].trim() : '';
    if (!item || item.length > maxLen) {
      errors.push(`خيار غير صالح في ${fieldPath}[${i}] (1 إلى ${maxLen} حرفاً).`);
      continue;
    }
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

export function isReservedBuiltInTestCodeOrName(code?: string | null, name?: string | null): boolean {
  const c = String(code || '').trim().toUpperCase();
  if (c && RESERVED_BUILTIN_TEST_CODES.has(c)) return true;
  if (c.startsWith('CULT-')) return true;
  const n = normalizeNameForMatch(name);
  if (
    n === 'complete blood count' ||
    n === 'cbc' ||
    n === 'general urine examination' ||
    n === 'general stool examination' ||
    n === 'seminal fluid analysis' ||
    n === 'high vaginal swab'
  ) {
    return true;
  }
  return false;
}

/**
 * Strict parser & validator for `labryo.simple_test_form.v1` JSON packs.
 */
export function parseAndValidateSimpleTestFormPack(
  input: unknown
): SimpleTestFormValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let rawObj: unknown = input;
  if (typeof input === 'string') {
    if (input.length > MAX_SIMPLE_FORM_PACK_BYTES) {
      return {
        ok: false,
        errors: [`حجم ملف الفحص يتجاوز الحد المسموح (${Math.round(MAX_SIMPLE_FORM_PACK_BYTES / 1024)} KB).`],
        warnings: [],
      };
    }
    try {
      rawObj = JSON.parse(input);
    } catch {
      return {
        ok: false,
        errors: ['صيغة JSON غير صالحة — يرجى مراجعة الأقواس وعلامات التنصيص.'],
        warnings: [],
      };
    }
  } else {
    try {
      if (JSON.stringify(input ?? '').length > MAX_SIMPLE_FORM_PACK_BYTES) {
        return {
          ok: false,
          errors: [`حجم بيانات الفحص يتجاوز الحد المسموح (${Math.round(MAX_SIMPLE_FORM_PACK_BYTES / 1024)} KB).`],
          warnings: [],
        };
      }
    } catch {
      return { ok: false, errors: ['تعذر قراءة كائن JSON.'], warnings: [] };
    }
  }

  if (!isPlainRecord(rawObj)) {
    return { ok: false, errors: ['يجب أن يكون جذر ملف الفحص كائناً (JSON Object).'], warnings: [] };
  }

  scanSafetyRecursive(rawObj, '', errors, 0);

  const allowedRoot = new Set(['packType', 'schemaVersion', 'meta', 'testCatalog', 'formDefinition']);
  for (const k of Object.keys(rawObj)) {
    if (!allowedRoot.has(k) && !PROTOTYPE_POLLUTION_KEYS.has(k)) {
      errors.push(`حقل غير معرّف في الجذر: "${k}".`);
    }
  }

  if (rawObj.packType !== SIMPLE_TEST_FORM_PACK_TYPE) {
    errors.push(`نوع الحزمة غير صحيح؛ المتوقع "${SIMPLE_TEST_FORM_PACK_TYPE}".`);
  }
  if (rawObj.schemaVersion !== SIMPLE_TEST_FORM_SCHEMA_VERSION) {
    errors.push(`إصدار المخطط غير مدعوم؛ المتوقع ${SIMPLE_TEST_FORM_SCHEMA_VERSION}.`);
  }

  // Validate meta
  const rawMeta = rawObj.meta;
  const meta: SimpleTestFormPackMeta = { packId: '', titleAr: '', version: 1 };
  if (!isPlainRecord(rawMeta)) {
    errors.push('القسم "meta" مطلوب.');
  } else {
    const allowedMeta = new Set(['packId', 'titleAr', 'titleEn', 'description', 'version']);
    for (const k of Object.keys(rawMeta)) {
      if (!allowedMeta.has(k)) errors.push(`حقل غير مسموح في meta: "${k}".`);
    }
    const packId = typeof rawMeta.packId === 'string' ? rawMeta.packId.trim() : '';
    if (!PACK_ID_RE.test(packId)) {
      errors.push('meta.packId يجب أن يبدأ بـ "custom-form-" وبأحرف إنجليزية صغيرة وأرقام وشرطات فقط.');
    }
    const titleAr = typeof rawMeta.titleAr === 'string' ? rawMeta.titleAr.trim() : '';
    if (titleAr.length < 2 || titleAr.length > 90) {
      errors.push('meta.titleAr مطلوب (2 إلى 90 حرفاً).');
    }
    const ver = rawMeta.version;
    if (typeof ver !== 'number' || !Number.isInteger(ver) || ver < 1 || ver > 999) {
      errors.push('meta.version يجب أن يكون عدداً صحيحاً بين 1 و 999.');
    }
    meta.packId = packId;
    meta.titleAr = titleAr;
    meta.version = Number.isInteger(ver) ? ver : 1;
    if (typeof rawMeta.titleEn === 'string' && rawMeta.titleEn.trim()) {
      if (rawMeta.titleEn.trim().length > 90) errors.push('meta.titleEn يتجاوز 90 حرفاً.');
      meta.titleEn = rawMeta.titleEn.trim();
    }
    if (typeof rawMeta.description === 'string' && rawMeta.description.trim()) {
      if (rawMeta.description.trim().length > 240) errors.push('meta.description يتجاوز 240 حرفاً.');
      meta.description = rawMeta.description.trim();
    }
  }

  // Validate testCatalog
  const rawCat = rawObj.testCatalog;
  const testCatalog: SimpleTestCatalogSpec = {
    id: '',
    code: '',
    name: '',
    category: 'Microbiology & Swabs',
    price: 0,
  };
  if (!isPlainRecord(rawCat)) {
    errors.push('القسم "testCatalog" مطلوب.');
  } else {
    const allowedCat = new Set([
      'id',
      'code',
      'name',
      'arabicName',
      'category',
      'price',
      'unit',
      'sampleType',
      'tubeType',
      'refRangeText',
    ]);
    for (const k of Object.keys(rawCat)) {
      if (!allowedCat.has(k)) errors.push(`حقل غير مسموح في testCatalog: "${k}".`);
    }
    const id = typeof rawCat.id === 'string' ? rawCat.id.trim() : '';
    if (!TEST_ID_RE.test(id)) {
      errors.push('testCatalog.id يجب أن يبدأ بـ "custom-test-" وبأحرف إنجليزية صغيرة وأرقام وشرطات فقط.');
    }
    const code = typeof rawCat.code === 'string' ? rawCat.code.trim().toUpperCase() : '';
    if (!TEST_CODE_RE.test(code)) {
      errors.push('testCatalog.code يجب أن يكون من 2 إلى 24 حرفاً إنجليزياً كبيراً أو أرقاماً أو _ أو -.');
    }
    const name = typeof rawCat.name === 'string' ? rawCat.name.trim() : '';
    if (name.length < 2 || name.length > 100) {
      errors.push('testCatalog.name مطلوب (2 إلى 100 حرف).');
    }
    if (isReservedBuiltInTestCodeOrName(code, name)) {
      errors.push(
        `الكود "${code}" أو الاسم "${name}" محجوز لفحص تخصصي أصلي في النظام ولا يمكن استبداله بحزمة فحص بسيط.`
      );
    }
    const category = typeof rawCat.category === 'string' ? rawCat.category.trim() : '';
    if (category.length < 2 || category.length > 80) {
      errors.push('testCatalog.category مطلوب (2 إلى 80 حرفاً).');
    }
    const price = rawCat.price;
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0 || price > 10_000_000) {
      errors.push('testCatalog.price يجب أن يكون رقماً غير سالب.');
    }
    testCatalog.id = id;
    testCatalog.code = code;
    testCatalog.name = name;
    testCatalog.category = category;
    testCatalog.price = typeof price === 'number' && Number.isFinite(price) ? price : 0;

    if (typeof rawCat.arabicName === 'string' && rawCat.arabicName.trim()) {
      if (rawCat.arabicName.trim().length > 100) errors.push('testCatalog.arabicName يتجاوز 100 حرف.');
      testCatalog.arabicName = rawCat.arabicName.trim();
    }
    if (typeof rawCat.unit === 'string' && rawCat.unit.trim()) {
      if (rawCat.unit.trim().length > 24) errors.push('testCatalog.unit يتجاوز 24 حرفاً.');
      testCatalog.unit = rawCat.unit.trim();
    }
    if (typeof rawCat.sampleType === 'string' && rawCat.sampleType.trim()) {
      if (rawCat.sampleType.trim().length > 48) errors.push('testCatalog.sampleType يتجاوز 48 حرفاً.');
      testCatalog.sampleType = rawCat.sampleType.trim();
    }
    if (typeof rawCat.tubeType === 'string' && rawCat.tubeType.trim()) {
      if (rawCat.tubeType.trim().length > 48) errors.push('testCatalog.tubeType يتجاوز 48 حرفاً.');
      testCatalog.tubeType = rawCat.tubeType.trim();
    }
    if (typeof rawCat.refRangeText === 'string' && rawCat.refRangeText.trim()) {
      if (rawCat.refRangeText.trim().length > 120) errors.push('testCatalog.refRangeText يتجاوز 120 حرفاً.');
      testCatalog.refRangeText = rawCat.refRangeText.trim();
    }
  }

  // Validate formDefinition
  const rawForm = rawObj.formDefinition;
  const formDefinition: CustomSimpleFormDefinition = {
    bannerTitle: '',
    bannerStyle: 'oval',
    bannerColor: 'INHERIT',
    bodyLayout: 'report_lines',
    paperPreference: 'INHERIT',
    fontSizePx: 14,
    highlightAbnormal: true,
    showNotesField: true,
    fields: [],
  };

  if (!isPlainRecord(rawForm)) {
    errors.push('القسم "formDefinition" مطلوب.');
  } else {
    const allowedFormKeys = new Set([
      'bannerTitle',
      'bannerSubtitle',
      'bannerStyle',
      'bannerColor',
      'bodyLayout',
      'paperPreference',
      'fontSizePx',
      'highlightAbnormal',
      'showNotesField',
      'fields',
      'normalPreset',
    ]);
    for (const k of Object.keys(rawForm)) {
      if (!allowedFormKeys.has(k)) errors.push(`حقل غير مسموح في formDefinition: "${k}".`);
    }

    const bannerTitle = typeof rawForm.bannerTitle === 'string' ? rawForm.bannerTitle.trim() : '';
    if (bannerTitle.length < 2 || bannerTitle.length > 110) {
      errors.push('formDefinition.bannerTitle مطلوب (2 إلى 110 أحرف).');
    }
    formDefinition.bannerTitle = bannerTitle;

    if (typeof rawForm.bannerSubtitle === 'string' && rawForm.bannerSubtitle.trim()) {
      if (rawForm.bannerSubtitle.trim().length > 140) errors.push('formDefinition.bannerSubtitle يتجاوز 140 حرفاً.');
      formDefinition.bannerSubtitle = rawForm.bannerSubtitle.trim();
    }

    if (!['oval', 'ribbon', 'clean'].includes(String(rawForm.bannerStyle))) {
      errors.push('formDefinition.bannerStyle يجب أن يكون oval أو ribbon أو clean.');
    } else {
      formDefinition.bannerStyle = rawForm.bannerStyle as SimpleFormBannerStyle;
    }

    const rawColor = rawForm.bannerColor === undefined ? 'INHERIT' : String(rawForm.bannerColor).trim();
    if (rawColor !== 'INHERIT' && !HEX_COLOR_RE.test(rawColor)) {
      errors.push('formDefinition.bannerColor يجب أن يكون "INHERIT" أو لون Hex صالح مثل #d89b79.');
    } else {
      formDefinition.bannerColor = rawColor;
    }

    if (!['report_lines', 'compact_table'].includes(String(rawForm.bodyLayout))) {
      errors.push('formDefinition.bodyLayout يجب أن يكون report_lines أو compact_table.');
    } else {
      formDefinition.bodyLayout = rawForm.bodyLayout as SimpleFormBodyLayout;
    }

    if (rawForm.paperPreference !== undefined) {
      if (!['INHERIT', 'A4', 'A5'].includes(String(rawForm.paperPreference))) {
        errors.push('formDefinition.paperPreference يجب أن يكون INHERIT أو A4 أو A5.');
      } else {
        formDefinition.paperPreference = rawForm.paperPreference as 'INHERIT' | 'A4' | 'A5';
      }
    }

    if (rawForm.fontSizePx !== undefined) {
      if (
        typeof rawForm.fontSizePx !== 'number' ||
        !Number.isFinite(rawForm.fontSizePx) ||
        rawForm.fontSizePx < 11 ||
        rawForm.fontSizePx > 20
      ) {
        errors.push('formDefinition.fontSizePx يجب أن يكون بين 11 و 20.');
      } else {
        formDefinition.fontSizePx = rawForm.fontSizePx;
      }
    }

    if (rawForm.highlightAbnormal !== undefined) {
      if (typeof rawForm.highlightAbnormal !== 'boolean') errors.push('highlightAbnormal يجب أن يكون boolean.');
      else formDefinition.highlightAbnormal = rawForm.highlightAbnormal;
    }

    if (rawForm.showNotesField !== undefined) {
      if (typeof rawForm.showNotesField !== 'boolean') errors.push('showNotesField يجب أن يكون boolean.');
      else formDefinition.showNotesField = rawForm.showNotesField;
    }

    if (!Array.isArray(rawForm.fields) || rawForm.fields.length < 1 || rawForm.fields.length > MAX_SIMPLE_FORM_FIELDS) {
      errors.push(`formDefinition.fields يجب أن يحتوي على 1 إلى ${MAX_SIMPLE_FORM_FIELDS} حقلاً.`);
    } else {
      const seenKeys = new Set<string>();
      const allowedFieldKeys = new Set([
        'key',
        'label',
        'arabicLabel',
        'kind',
        'unit',
        'normalRange',
        'descriptorOptions',
        'countOptions',
        'options',
        'defaultDescriptor',
        'defaultCount',
        'defaultValue',
        'abnormalDescriptors',
        'abnormalValues',
        'maxNormalCount',
      ]);

      for (let i = 0; i < rawForm.fields.length; i++) {
        const rf = rawForm.fields[i];
        const fPath = `formDefinition.fields[${i}]`;
        if (!isPlainRecord(rf)) {
          errors.push(`${fPath} يجب أن يكون كائناً.`);
          continue;
        }
        for (const fk of Object.keys(rf)) {
          if (!allowedFieldKeys.has(fk)) errors.push(`حقل غير مسموح في ${fPath}: "${fk}".`);
        }

        const key = typeof rf.key === 'string' ? rf.key.trim() : '';
        if (!FIELD_KEY_RE.test(key)) {
          errors.push(`${fPath}.key غير صالح (أحرف إنجليزية صغيرة وأرقام و_ فقط).`);
        } else if (seenKeys.has(key)) {
          errors.push(`مفتاح الحقل "${key}" مكرر في formDefinition.fields.`);
        } else {
          seenKeys.add(key);
        }

        const label = typeof rf.label === 'string' ? rf.label.trim() : '';
        if (label.length < 1 || label.length > 64) {
          errors.push(`${fPath}.label مطلوب (1 إلى 64 حرفاً).`);
        }

        const kind = String(rf.kind || '');
        if (!['descriptor_count_unit', 'bracketed_value', 'text', 'select'].includes(kind)) {
          errors.push(`${fPath}.kind غير مدعوم: "${kind}".`);
        }

        const fieldDef: SimpleFormFieldDefinition = {
          key,
          label,
          kind: (['descriptor_count_unit', 'bracketed_value', 'text', 'select'].includes(kind)
            ? kind
            : 'text') as SimpleFormFieldKind,
        };

        if (typeof rf.arabicLabel === 'string' && rf.arabicLabel.trim()) {
          if (rf.arabicLabel.trim().length > 64) errors.push(`${fPath}.arabicLabel يتجاوز 64 حرفاً.`);
          fieldDef.arabicLabel = rf.arabicLabel.trim();
        }
        if (typeof rf.unit === 'string' && rf.unit.trim()) {
          if (rf.unit.trim().length > 24) errors.push(`${fPath}.unit يتجاوز 24 حرفاً.`);
          fieldDef.unit = rf.unit.trim();
        }
        if (typeof rf.normalRange === 'string' && rf.normalRange.trim()) {
          if (rf.normalRange.trim().length > 80) errors.push(`${fPath}.normalRange يتجاوز 80 حرفاً.`);
          fieldDef.normalRange = rf.normalRange.trim();
        }

        const descOpts = validateStringArray(rf.descriptorOptions, `${fPath}.descriptorOptions`, 24, 40, errors);
        if (descOpts) fieldDef.descriptorOptions = descOpts;
        const cntOpts = validateStringArray(rf.countOptions, `${fPath}.countOptions`, 24, 24, errors);
        if (cntOpts) fieldDef.countOptions = cntOpts;
        const opts = validateStringArray(rf.options, `${fPath}.options`, 24, 80, errors);
        if (opts) fieldDef.options = opts;

        if (fieldDef.kind === 'select' && (!fieldDef.options || fieldDef.options.length === 0)) {
          errors.push(`${fPath} من نوع select ويجب أن يحتوي على قائمة options.`);
        }

        if (typeof rf.defaultDescriptor === 'string') {
          if (rf.defaultDescriptor.length > 40) errors.push(`${fPath}.defaultDescriptor طويل جداً.`);
          else fieldDef.defaultDescriptor = rf.defaultDescriptor.trim();
        }
        if (typeof rf.defaultCount === 'string') {
          if (rf.defaultCount.length > 24) errors.push(`${fPath}.defaultCount طويل جداً.`);
          else fieldDef.defaultCount = rf.defaultCount.trim();
        }
        if (typeof rf.defaultValue === 'string') {
          if (rf.defaultValue.length > 120) errors.push(`${fPath}.defaultValue طويل جداً.`);
          else fieldDef.defaultValue = rf.defaultValue.trim();
        }

        const abDesc = validateStringArray(rf.abnormalDescriptors, `${fPath}.abnormalDescriptors`, 16, 40, errors);
        if (abDesc) fieldDef.abnormalDescriptors = abDesc;
        const abVals = validateStringArray(rf.abnormalValues, `${fPath}.abnormalValues`, 16, 80, errors);
        if (abVals) fieldDef.abnormalValues = abVals;

        if (rf.maxNormalCount !== undefined) {
          if (
            typeof rf.maxNormalCount !== 'number' ||
            !Number.isFinite(rf.maxNormalCount) ||
            rf.maxNormalCount < 0 ||
            rf.maxNormalCount > 1000
          ) {
            errors.push(`${fPath}.maxNormalCount يجب أن يكون بين 0 و 1000.`);
          } else {
            fieldDef.maxNormalCount = rf.maxNormalCount;
          }
        }

        formDefinition.fields.push(fieldDef);
      }

      if (rawForm.normalPreset !== undefined) {
        if (!isPlainRecord(rawForm.normalPreset)) {
          errors.push('formDefinition.normalPreset يجب أن يكون كائناً.');
        } else {
          const preset: Record<string, SimpleFormFieldEntryValue> = {};
          for (const [pk, pv] of Object.entries(rawForm.normalPreset)) {
            if (!seenKeys.has(pk)) {
              warnings.push(`المفتاح "${pk}" في normalPreset لا يطابق أي حقل وسيتم تجاهله.`);
              continue;
            }
            if (typeof pv === 'string') {
              if (pv.length > 120) errors.push(`normalPreset.${pk} يتجاوز 120 حرفاً.`);
              else preset[pk] = pv.trim();
            } else if (isPlainRecord(pv)) {
              const descriptor = typeof pv.descriptor === 'string' ? pv.descriptor.trim().slice(0, 40) : '';
              const count = typeof pv.count === 'string' ? pv.count.trim().slice(0, 24) : '';
              preset[pk] = { descriptor, count };
            } else {
              errors.push(`قيمة normalPreset.${pk} غير صالحة.`);
            }
          }
          formDefinition.normalPreset = preset;
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings };
  }

  return {
    ok: true,
    pack: {
      packType: SIMPLE_TEST_FORM_PACK_TYPE,
      schemaVersion: SIMPLE_TEST_FORM_SCHEMA_VERSION,
      meta,
      testCatalog,
      formDefinition,
    },
    errors: [],
    warnings,
  };
}

export function createEmptyCustomSimpleFormsRegistry(): CustomSimpleFormsRegistry {
  return { version: 1, items: {} };
}

/**
 * Strictly sanitizes `Settings.extendedJson.customSimpleForms` during SQLite hydration & persistence.
 */
export function sanitizeCustomSimpleFormsRegistry(raw: unknown): CustomSimpleFormsRegistry {
  if (!isPlainRecord(raw) || !isPlainRecord(raw.items)) {
    return createEmptyCustomSimpleFormsRegistry();
  }
  const items: Record<string, StoredCustomSimpleFormRecord> = {};
  const entries = Object.entries(raw.items).slice(0, MAX_CUSTOM_SIMPLE_FORMS);

  for (const [formId, rec] of entries) {
    if (!PACK_ID_RE.test(formId) || !isPlainRecord(rec)) continue;
    const basePackRaw = isPlainRecord(rec.baseline) ? rec.baseline.pack : undefined;
    const baseCheck = parseAndValidateSimpleTestFormPack(basePackRaw);
    if (!baseCheck.ok || !baseCheck.pack) continue;

    // Validate activeDefinition via synthetic pack wrapper
    const activeCheck = parseAndValidateSimpleTestFormPack({
      packType: SIMPLE_TEST_FORM_PACK_TYPE,
      schemaVersion: SIMPLE_TEST_FORM_SCHEMA_VERSION,
      meta: baseCheck.pack.meta,
      testCatalog: {
        ...baseCheck.pack.testCatalog,
        id: typeof rec.testId === 'string' && TEST_ID_RE.test(rec.testId) ? rec.testId : baseCheck.pack.testCatalog.id,
        code: typeof rec.testCode === 'string' && TEST_CODE_RE.test(rec.testCode.toUpperCase())
          ? rec.testCode.toUpperCase()
          : baseCheck.pack.testCatalog.code,
        name: typeof rec.testName === 'string' && rec.testName.trim().length >= 2
          ? rec.testName.trim().slice(0, 100)
          : baseCheck.pack.testCatalog.name,
        category: typeof rec.category === 'string' && rec.category.trim().length >= 2
          ? rec.category.trim().slice(0, 80)
          : baseCheck.pack.testCatalog.category,
        price: typeof rec.price === 'number' && Number.isFinite(rec.price) && rec.price >= 0
          ? rec.price
          : baseCheck.pack.testCatalog.price,
      },
      formDefinition: rec.activeDefinition || baseCheck.pack.formDefinition,
    });

    const effectiveActive = activeCheck.ok && activeCheck.pack
      ? activeCheck.pack.formDefinition
      : baseCheck.pack.formDefinition;

    const history: CustomSimpleFormVersionEntry[] = [];
    if (Array.isArray(rec.versionHistory)) {
      for (const hv of rec.versionHistory.slice(-MAX_VERSION_HISTORY_PER_FORM)) {
        if (!isPlainRecord(hv) || !Number.isInteger(hv.version) || hv.version < 1) continue;
        const hvCheck = parseAndValidateSimpleTestFormPack({
          packType: SIMPLE_TEST_FORM_PACK_TYPE,
          schemaVersion: SIMPLE_TEST_FORM_SCHEMA_VERSION,
          meta: baseCheck.pack.meta,
          testCatalog: baseCheck.pack.testCatalog,
          formDefinition: hv.definition,
        });
        if (hvCheck.ok && hvCheck.pack) {
          history.push({
            version: hv.version,
            archivedAt: typeof hv.archivedAt === 'string' ? hv.archivedAt : new Date().toISOString(),
            definition: hvCheck.pack.formDefinition,
          });
        }
      }
    }

    const testId =
      typeof rec.testId === 'string' && rec.testId.trim()
        ? rec.testId.trim()
        : baseCheck.pack.testCatalog.id;
    const testCode =
      typeof rec.testCode === 'string' && rec.testCode.trim()
        ? rec.testCode.trim().toUpperCase()
        : baseCheck.pack.testCatalog.code;

    items[formId] = {
      formId,
      testId,
      testCode,
      testName: typeof rec.testName === 'string' && rec.testName.trim() ? rec.testName.trim() : baseCheck.pack.testCatalog.name,
      ...(typeof rec.arabicName === 'string' && rec.arabicName.trim() ? { arabicName: rec.arabicName.trim() } : baseCheck.pack.testCatalog.arabicName ? { arabicName: baseCheck.pack.testCatalog.arabicName } : {}),
      category: typeof rec.category === 'string' && rec.category.trim() ? rec.category.trim() : baseCheck.pack.testCatalog.category,
      price: typeof rec.price === 'number' && Number.isFinite(rec.price) && rec.price >= 0 ? rec.price : baseCheck.pack.testCatalog.price,
      ...(typeof rec.unit === 'string' && rec.unit.trim() ? { unit: rec.unit.trim() } : baseCheck.pack.testCatalog.unit ? { unit: baseCheck.pack.testCatalog.unit } : {}),
      ...(typeof rec.sampleType === 'string' && rec.sampleType.trim() ? { sampleType: rec.sampleType.trim() } : baseCheck.pack.testCatalog.sampleType ? { sampleType: baseCheck.pack.testCatalog.sampleType } : {}),
      ...(typeof rec.tubeType === 'string' && rec.tubeType.trim() ? { tubeType: rec.tubeType.trim() } : baseCheck.pack.testCatalog.tubeType ? { tubeType: baseCheck.pack.testCatalog.tubeType } : {}),
      localVersion: Number.isInteger(rec.localVersion) && rec.localVersion >= 1 ? rec.localVersion : 1,
      isLocallyEdited: Boolean(rec.isLocallyEdited),
      updatedAt: typeof rec.updatedAt === 'string' && rec.updatedAt.trim() ? rec.updatedAt : new Date().toISOString(),
      activeDefinition: effectiveActive,
      baseline: {
        pack: baseCheck.pack,
        importedAt:
          typeof rec.baseline?.importedAt === 'string' && rec.baseline.importedAt.trim()
            ? rec.baseline.importedAt
            : new Date().toISOString(),
        fingerprint:
          typeof rec.baseline?.fingerprint === 'string' && rec.baseline.fingerprint.trim()
            ? rec.baseline.fingerprint
            : computeDeterministicFingerprint(baseCheck.pack.formDefinition),
      },
      versionHistory: history,
    };
  }

  return { version: 1, items };
}

export function listCustomSimpleFormsFromSettings(settings: unknown): StoredCustomSimpleFormRecord[] {
  const reg = sanitizeCustomSimpleFormsRegistry(isPlainRecord(settings) ? settings.customSimpleForms : undefined);
  return Object.values(reg.items);
}

/**
 * Resolves a custom simple form record for a given test row or saved sample test.
 */
export function resolveCustomSimpleFormForTest(
  test: any,
  settings: unknown
): StoredCustomSimpleFormRecord | null {
  if (!test) return null;
  const reg = sanitizeCustomSimpleFormsRegistry(isPlainRecord(settings) ? settings.customSimpleForms : undefined);
  const items = Object.values(reg.items);

  // 1. Check saved resultValue _schemaId first (even if testId/code changed later)
  const parsedRes = parseCustomSimpleFormResult(test.resultValue);
  if (parsedRes?._schemaId && reg.items[parsedRes._schemaId]) {
    return reg.items[parsedRes._schemaId];
  }

  if (items.length === 0) return null;

  const candidateIds = new Set<string>(
    [test.testId, test.test?.id, test.id].filter(Boolean).map((v) => String(v).trim())
  );
  const candidateCodes = new Set<string>(
    [test.test?.code, test.testCode, test.code]
      .filter(Boolean)
      .map((v) => String(v).trim().toUpperCase())
  );

  for (const item of items) {
    if (candidateIds.has(item.testId)) return item;
  }
  for (const item of items) {
    if (item.testCode && candidateCodes.has(item.testCode.toUpperCase())) return item;
  }
  return null;
}

export function isBuiltInCatalogTest(test: any): boolean {
  if (!test || typeof test !== 'object') return false;
  if (isReservedBuiltInTestCodeOrName(test.code, test.name)) return true;
  const id = String(test.id || '').trim();
  // Standard built-in catalog entries in INITIAL_TESTS_CATALOG use `t-*` IDs.
  if (/^t-[a-z0-9-]+$/i.test(id)) return true;
  return false;
}

function buildSuffixedLowerId(
  base: string,
  suffixNum: number,
  maxTotalLen: number,
  minPrefixLen: number
): string {
  const suffix = `-${suffixNum}`;
  const rawPrefix = base.slice(0, Math.max(minPrefixLen, maxTotalLen - suffix.length));
  const cleanPrefix = rawPrefix.replace(/-+$/g, '') || base.slice(0, minPrefixLen);
  return `${cleanPrefix}${suffix}`;
}

function buildSuffixedCode(baseCodeUpper: string, suffixNum: number): string {
  const suffix = `-${suffixNum}`;
  const rawPrefix = baseCodeUpper.slice(0, Math.max(2, 24 - suffix.length));
  const cleanPrefix = rawPrefix.replace(/[-_]+$/g, '') || baseCodeUpper.slice(0, 2);
  return `${cleanPrefix}${suffix}`;
}

function appendUniqueSuffixToLabel(baseText: string, suffix: string, maxLen: number): string {
  const trimmed = baseText.trim();
  if (trimmed.endsWith(suffix)) return trimmed.slice(0, maxLen);
  const avail = Math.max(2, maxLen - suffix.length);
  const head = trimmed.slice(0, avail).trim();
  return `${head}${suffix}`;
}

/**
 * Generates a unique, schema-valid `custom-form-*` packId that does not collide with any
 * existing record in the custom simple forms registry.
 */
export function suggestUniqueSimpleFormPackId(
  basePackId: string,
  registryInput: unknown
): string {
  const registry = sanitizeCustomSimpleFormsRegistry(registryInput);
  const existingPackIds = new Set(Object.keys(registry.items));
  const normalizedBase = PACK_ID_RE.test(basePackId.trim())
    ? basePackId.trim()
    : 'custom-form-copy';
  if (!existingPackIds.has(normalizedBase)) {
    return normalizedBase;
  }
  let suffix = 2;
  let candidate = buildSuffixedLowerId(normalizedBase, suffix, 58, 14);
  while (existingPackIds.has(candidate) || !PACK_ID_RE.test(candidate)) {
    suffix += 1;
    candidate = buildSuffixedLowerId(normalizedBase, suffix, 58, 14);
  }
  return candidate;
}

/**
 * Builds a completely independent, schema-valid copy pack with its own distinct `meta.packId`,
 * `testCatalog.{id,code,name}`, and clean `version: 1` so baseline, registry link, local edits,
 * restore, and export never overwrite or collide with the original installed form.
 */
export function buildIndependentCopySimpleTestFormPack(
  sourcePack: SimpleTestFormPack,
  target: {
    packId: string;
    testId: string;
    testCode: string;
    testName?: string;
    arabicName?: string;
    category?: string;
    price?: number;
  }
): SimpleTestFormPack {
  const cloned: SimpleTestFormPack = JSON.parse(JSON.stringify(sourcePack));
  const resolvedPackId = PACK_ID_RE.test(target.packId.trim())
    ? target.packId.trim()
    : cloned.meta.packId;
  const resolvedTestId = TEST_ID_RE.test(target.testId.trim())
    ? target.testId.trim()
    : cloned.testCatalog.id;
  const resolvedCode = target.testCode.trim().toUpperCase();
  const resolvedName = (target.testName?.trim() || cloned.testCatalog.name).slice(0, 100);
  const isRenamedCopy =
    resolvedPackId !== sourcePack.meta.packId ||
    resolvedCode !== sourcePack.testCatalog.code.toUpperCase() ||
    resolvedTestId !== sourcePack.testCatalog.id;

  const titleSuffix = ` (${resolvedCode})`;
  const nextTitleAr = isRenamedCopy
    ? appendUniqueSuffixToLabel(cloned.meta.titleAr, titleSuffix, 90)
    : cloned.meta.titleAr;
  const nextTitleEn =
    cloned.meta.titleEn && isRenamedCopy
      ? appendUniqueSuffixToLabel(cloned.meta.titleEn, titleSuffix, 90)
      : cloned.meta.titleEn;

  return {
    packType: SIMPLE_TEST_FORM_PACK_TYPE,
    schemaVersion: SIMPLE_TEST_FORM_SCHEMA_VERSION,
    meta: {
      ...cloned.meta,
      packId: resolvedPackId,
      titleAr: nextTitleAr,
      ...(nextTitleEn ? { titleEn: nextTitleEn } : {}),
      version: isRenamedCopy ? 1 : Math.max(1, cloned.meta.version),
    },
    testCatalog: {
      ...cloned.testCatalog,
      id: resolvedTestId,
      code: resolvedCode,
      name: resolvedName,
      ...(target.arabicName !== undefined
        ? target.arabicName.trim()
          ? { arabicName: target.arabicName.trim().slice(0, 100) }
          : {}
        : cloned.testCatalog.arabicName
          ? { arabicName: cloned.testCatalog.arabicName }
          : {}),
      category: (target.category?.trim() || cloned.testCatalog.category).slice(0, 80),
      price:
        typeof target.price === 'number' && Number.isFinite(target.price) && target.price >= 0
          ? target.price
          : cloned.testCatalog.price,
    },
    formDefinition: cloned.formDefinition,
  };
}

/**
 * Formats an explicit incomplete-install warning when catalog creation/update succeeded
 * but saving `customSimpleForms` to Settings failed (without auto-deleting the catalog entry).
 */
export function formatSimpleFormPartialInstallWarning(params: {
  createdNewCatalogTest: boolean;
  testName: string;
  testCode: string;
  reason?: string;
}): string {
  const actionAr = params.createdNewCatalogTest ? 'إنشاء' : 'تحديث';
  const detail = params.reason && params.reason.trim() ? ` (${params.reason.trim()})` : '';
  return `التثبيت غير مكتمل: نجح ${actionAr} الفحص «${params.testName}» (${params.testCode}) في دليل التحاليل، لكن فشل حفظ تعريف الفورمة في إعدادات المختبر${detail}. لم يتم حذف الفحص تلقائياً حفاظاً على بيانات الدليل؛ يرجى التحقق من الحفظ وإعادة المحاولة أو مراجعة الدليل يدوياً.`;
}

/**
 * Detects collisions against built-in clinical forms, existing TestCatalog rows, and existing custom forms.
 */
export function detectSimpleTestFormConflicts(
  pack: SimpleTestFormPack,
  existingCatalogTests: any[],
  existingRegistryInput: unknown
): SimpleTestFormConflictReport {
  const warnings: string[] = [];
  const registry = sanitizeCustomSimpleFormsRegistry(existingRegistryInput);
  const installedCount = Object.keys(registry.items).length;
  const isAtCapacity = installedCount >= MAX_CUSTOM_SIMPLE_FORMS;

  const allCatalog = (existingCatalogTests || []).filter((t) => Boolean(t));
  const activeCatalog = allCatalog.filter((t) => t.active !== false);
  const targetCodeUpper = pack.testCatalog.code.toUpperCase();
  const targetNameNorm = normalizeNameForMatch(pack.testCatalog.name);

  const existingPackIds = new Set(Object.keys(registry.items));
  const existingIds = new Set<string>([
    ...allCatalog.map((t) => String(t.id || '').trim()).filter(Boolean),
    ...Object.values(registry.items).map((r) => String(r.testId || '').trim()).filter(Boolean),
  ]);
  const existingCodes = new Set<string>([
    ...allCatalog.map((t) => String(t.code || '').trim().toUpperCase()).filter(Boolean),
    ...Object.values(registry.items).map((r) => String(r.testCode || '').trim().toUpperCase()).filter(Boolean),
  ]);
  const existingNames = new Set<string>(
    activeCatalog.map((t) => normalizeNameForMatch(t.name)).filter(Boolean)
  );

  let suggestedUniquePackId = pack.meta.packId;
  if (existingPackIds.has(suggestedUniquePackId)) {
    suggestedUniquePackId = suggestUniqueSimpleFormPackId(pack.meta.packId, registry);
  }

  let codeSuffix = 2;
  let suggestedUniqueCode = targetCodeUpper;
  while (
    existingCodes.has(suggestedUniqueCode) ||
    isReservedBuiltInTestCodeOrName(suggestedUniqueCode, null)
  ) {
    suggestedUniqueCode = buildSuffixedCode(targetCodeUpper, codeSuffix);
    codeSuffix += 1;
  }

  let idSuffix = 2;
  let suggestedUniqueTestId = pack.testCatalog.id;
  while (existingIds.has(suggestedUniqueTestId) || !TEST_ID_RE.test(suggestedUniqueTestId)) {
    suggestedUniqueTestId = buildSuffixedLowerId(pack.testCatalog.id, idSuffix, 58, 14);
    idSuffix += 1;
  }

  let suggestedUniqueName = pack.testCatalog.name;
  if (existingNames.has(targetNameNorm)) {
    let nameCandidate = appendUniqueSuffixToLabel(
      pack.testCatalog.name,
      ` (${suggestedUniqueCode})`,
      100
    );
    let nameSuffix = 2;
    while (existingNames.has(normalizeNameForMatch(nameCandidate))) {
      nameCandidate = appendUniqueSuffixToLabel(
        pack.testCatalog.name,
        ` (${suggestedUniqueCode}-${nameSuffix})`,
        100
      );
      nameSuffix += 1;
    }
    suggestedUniqueName = nameCandidate;
  }

  const capacityBlockedReason = `تم الوصول إلى الحد الأقصى لعدد الفورمات المخصصة (${MAX_CUSTOM_SIMPLE_FORMS})؛ لا يمكن إضافة نسخة جديدة قبل إزالة أو تفريغ فورمة مخصصة.`;

  if (isReservedBuiltInTestCodeOrName(pack.testCatalog.code, pack.testCatalog.name)) {
    return {
      hardBlocked: true,
      hardBlockReason: `الكود "${pack.testCatalog.code}" أو الاسم "${pack.testCatalog.name}" محجوز لفورمة سريرية أصلية مدمجة.`,
      canUpdateExisting: false,
      canCreateNewCopy: false,
      recommendedStrategy: 'CREATE_NEW_COPY',
      hasCatalogConflict: true,
      hasConflictingIds: false,
      hasProtectedBuiltInConflict: true,
      installedCount,
      maxCapacity: MAX_CUSTOM_SIMPLE_FORMS,
      suggestedUniquePackId,
      suggestedUniqueCode,
      suggestedUniqueTestId,
      suggestedUniqueName,
      warnings: [],
    };
  }

  const existingFormRecord = registry.items[pack.meta.packId];
  const linkedCatalogTest = existingFormRecord
    ? activeCatalog.find((t) => String(t.id) === String(existingFormRecord.testId))
    : undefined;
  const existingCatalogById = activeCatalog.find((t) => String(t.id) === pack.testCatalog.id);
  const existingCatalogByCode = activeCatalog.find(
    (t) => t.code && String(t.code).trim().toUpperCase() === targetCodeUpper
  );
  const existingCatalogByName = activeCatalog.find(
    (t) => normalizeNameForMatch(t.name) === targetNameNorm
  );

  const matchedCatalogTests: any[] = [];
  const seenMatchedIds = new Set<string>();
  for (const cand of [existingCatalogById, existingCatalogByCode, existingCatalogByName]) {
    if (!cand) continue;
    const cid = String(cand.id || '');
    if (!seenMatchedIds.has(cid)) {
      seenMatchedIds.add(cid);
      matchedCatalogTests.push(cand);
    }
  }

  const reservedBuiltInMatch = matchedCatalogTests.find((t) =>
    isReservedBuiltInTestCodeOrName(t.code, t.name)
  );
  if (reservedBuiltInMatch) {
    return {
      hardBlocked: true,
      hardBlockReason: `تعارض مع الفحص التخصصي المدمج "${reservedBuiltInMatch.name}" (${reservedBuiltInMatch.code}) ولا يُسمح باستبداله أو التعديل عليه.`,
      existingFormRecord,
      existingCatalogById,
      existingCatalogByCode,
      existingCatalogByName,
      linkedCatalogTest,
      canUpdateExisting: false,
      canCreateNewCopy: false,
      recommendedStrategy: 'CREATE_NEW_COPY',
      hasCatalogConflict: true,
      hasConflictingIds: false,
      hasProtectedBuiltInConflict: true,
      installedCount,
      maxCapacity: MAX_CUSTOM_SIMPLE_FORMS,
      suggestedUniquePackId,
      suggestedUniqueCode,
      suggestedUniqueTestId,
      suggestedUniqueName,
      warnings: [],
    };
  }

  const hasCatalogConflict = matchedCatalogTests.length > 0;
  const hasProtectedBuiltInConflict =
    matchedCatalogTests.some((t) => isBuiltInCatalogTest(t)) ||
    Boolean(linkedCatalogTest && isBuiltInCatalogTest(linkedCatalogTest));

  const otherLinkedForms = Object.values(registry.items).filter(
    (item) =>
      item.formId !== pack.meta.packId &&
      matchedCatalogTests.some((t) => String(t.id) === String(item.testId))
  );

  const distinctIdsWithLink = new Set<string>(seenMatchedIds);
  if (linkedCatalogTest) distinctIdsWithLink.add(String(linkedCatalogTest.id || ''));

  const hasConflictingIds =
    distinctIdsWithLink.size > 1 ||
    otherLinkedForms.length > 0 ||
    Boolean(
      existingFormRecord &&
        existingCatalogById &&
        String(existingCatalogById.id) !== String(existingFormRecord.testId)
    );

  let canUpdateExisting = false;
  let updateExistingTarget: any = undefined;
  let updateExistingBlockedReason: string | undefined;

  if (!existingFormRecord) {
    if (hasCatalogConflict) {
      updateExistingBlockedReason = hasProtectedBuiltInConflict
        ? 'الفحص المتطابق في الدليل فحص مدمج محمي ولا يمكن تحديثه عبر حزمة مخصصة؛ الخيار الآمن هو إنشاء نسخة مستقلة جديدة.'
        : 'الفحص الموجود في الدليل غير مرتبط بهذه الحزمة (تطابق بالكود أو الاسم أو المعرّف فقط)؛ مُنع التحديث الافتراضي حفاظاً على بياناته، ويجب إنشاء نسخة مستقلة جديدة.';
    }
  } else if (!linkedCatalogTest) {
    updateExistingBlockedReason =
      'الفحص الأصلي المرتبط بهذه الحزمة غير موجود أو غير مفعّل في الدليل حالياً؛ لا يمكن التحديث المباشر ويمكنك إنشاء نسخة مستقلة جديدة.';
  } else if (hasProtectedBuiltInConflict) {
    updateExistingBlockedReason =
      'الفحص المتطابق فحص مدمج محمي في النظام ولا يُسمح بتحديثه من خلال حزم الفحوصات البسيطة.';
  } else if (hasConflictingIds) {
    updateExistingBlockedReason =
      'تعارضت معرفات مختلفة بين الفحص المرتبط بالحزمة وفحص آخر في الدليل بنفس الكود أو الاسم؛ مُنع التحديث المباشر ويجب إنشاء نسخة مستقلة جديدة.';
  } else {
    canUpdateExisting = true;
    updateExistingTarget = linkedCatalogTest;
  }

  if (existingFormRecord) {
    warnings.push(
      `توجد نسخة سابقة من الفورمة «${existingFormRecord.baseline.pack.meta.titleAr}» (الإصدار المحلي v${existingFormRecord.localVersion}). إنشاء نسخة جديدة سيحفظها بمعرّف حزمة وكود مستقلّين (${suggestedUniquePackId} / ${suggestedUniqueCode}) مع إبقاء الأصل وتاريخه كما هما.`
    );
  }
  if (
    existingCatalogByCode &&
    (!linkedCatalogTest || String(existingCatalogByCode.id) !== String(linkedCatalogTest.id))
  ) {
    warnings.push(
      `الكود "${targetCodeUpper}" مستخدم مسبقاً في الكتالوج للفحص "${existingCatalogByCode.name}" (غير مرتبط بهذه الحزمة).`
    );
  }
  if (
    existingCatalogByName &&
    (!linkedCatalogTest || String(existingCatalogByName.id) !== String(linkedCatalogTest.id))
  ) {
    warnings.push(
      `الاسم "${pack.testCatalog.name}" موجود مسبقاً في الكتالوج للفحص "${existingCatalogByName.name}" (غير مرتبط بهذه الحزمة).`
    );
  }
  if (hasConflictingIds) {
    warnings.push(
      'تم رصد تعارض بين معرفات فحوصات مختلفة في الدليل؛ تم تعطيل التحديث المباشر تلقائياً حمايةً للفحوصات القائمة.'
    );
  }
  if (hasProtectedBuiltInConflict) {
    warnings.push(
      'تم رصد تطابق مع فحص مدمج في النظام؛ الفحوصات المدمجة محمية من التحديث أو الاستبدال.'
    );
  }

  const canCreateNewCopy = !isAtCapacity;
  const createNewCopyBlockedReason = isAtCapacity ? capacityBlockedReason : undefined;

  if (isAtCapacity && !canUpdateExisting) {
    return {
      hardBlocked: true,
      hardBlockReason: capacityBlockedReason,
      existingFormRecord,
      existingCatalogById,
      existingCatalogByCode,
      existingCatalogByName,
      linkedCatalogTest,
      canUpdateExisting: false,
      updateExistingBlockedReason,
      canCreateNewCopy: false,
      createNewCopyBlockedReason: capacityBlockedReason,
      recommendedStrategy: 'CREATE_NEW_COPY',
      hasCatalogConflict,
      hasConflictingIds,
      hasProtectedBuiltInConflict,
      installedCount,
      maxCapacity: MAX_CUSTOM_SIMPLE_FORMS,
      suggestedUniquePackId,
      suggestedUniqueCode,
      suggestedUniqueTestId,
      suggestedUniqueName,
      warnings,
    };
  }

  if (isAtCapacity && canUpdateExisting) {
    warnings.push(
      `تم الوصول إلى الحد الأقصى (${MAX_CUSTOM_SIMPLE_FORMS} فورمة مخصصة): يمكنك تحديث الفحص المرتبط نفسه فقط ولا يمكن إنشاء نسخة مستقلة جديدة.`
    );
  }

  return {
    hardBlocked: false,
    existingFormRecord,
    existingCatalogById,
    existingCatalogByCode,
    existingCatalogByName,
    linkedCatalogTest,
    updateExistingTarget,
    canUpdateExisting,
    updateExistingBlockedReason,
    canCreateNewCopy,
    createNewCopyBlockedReason,
    recommendedStrategy: canUpdateExisting ? 'UPDATE_EXISTING' : 'CREATE_NEW_COPY',
    hasCatalogConflict,
    hasConflictingIds,
    hasProtectedBuiltInConflict,
    installedCount,
    maxCapacity: MAX_CUSTOM_SIMPLE_FORMS,
    suggestedUniquePackId,
    suggestedUniqueCode,
    suggestedUniqueTestId,
    suggestedUniqueName,
    warnings,
  };
}

/**
 * Validates and builds the exact pre-flight import plan BEFORE any write to `TestCatalog`
 * or `Settings` (enforcing capacity limits, built-in protection, linked-only updates, and
 * fully independent identifiers/baseline for `CREATE_NEW_COPY`).
 */
export function prepareSimpleTestFormImportExecution(
  pack: SimpleTestFormPack,
  conflictReport: SimpleTestFormConflictReport,
  requestedStrategy: SimpleTestFormConflictStrategy,
  registryInput: unknown
): SimpleTestFormImportExecutionPlan {
  if (conflictReport.hardBlocked) {
    return {
      ok: false,
      error: conflictReport.hardBlockReason || 'تم منع استيراد هذه الحزمة.',
    };
  }

  const registry = sanitizeCustomSimpleFormsRegistry(registryInput);
  const installedCount = Object.keys(registry.items).length;

  if (requestedStrategy === 'UPDATE_EXISTING') {
    const target = conflictReport.updateExistingTarget;
    const linkedRecord = registry.items[pack.meta.packId];
    if (
      !conflictReport.canUpdateExisting ||
      !target ||
      !linkedRecord ||
      String(linkedRecord.testId) !== String(target.id) ||
      isBuiltInCatalogTest(target) ||
      conflictReport.hasConflictingIds ||
      conflictReport.hasProtectedBuiltInConflict
    ) {
      return {
        ok: false,
        error:
          conflictReport.updateExistingBlockedReason ||
          'التحديث المباشر مسموح فقط للفحص المرتبط بنفس الحزمة دون تعارض معرفات أو مساس بالفحوصات المدمجة.',
      };
    }

    return {
      ok: true,
      mode: 'UPDATE_EXISTING',
      targetFormId: pack.meta.packId,
      targetCatalogTestId: String(target.id),
      resolvedTestId: String(target.id),
      resolvedCode: String(target.code || pack.testCatalog.code).trim().toUpperCase(),
      resolvedName: pack.testCatalog.name,
      effectivePack: JSON.parse(JSON.stringify(pack)),
    };
  }

  // CREATE_NEW_COPY (or fresh install): enforce capacity limit BEFORE any catalog write!
  if (!conflictReport.canCreateNewCopy || installedCount >= MAX_CUSTOM_SIMPLE_FORMS) {
    return {
      ok: false,
      error:
        conflictReport.createNewCopyBlockedReason ||
        `تم الوصول إلى الحد الأقصى لعدد الفورمات المخصصة (${MAX_CUSTOM_SIMPLE_FORMS})؛ لا يمكن إضافة نسخة جديدة قبل إزالة فورمة مخصصة.`,
    };
  }

  const uniquePackId = registry.items[conflictReport.suggestedUniquePackId]
    ? suggestUniqueSimpleFormPackId(pack.meta.packId, registry)
    : conflictReport.suggestedUniquePackId;

  const copyPack = buildIndependentCopySimpleTestFormPack(pack, {
    packId: uniquePackId,
    testId: conflictReport.suggestedUniqueTestId,
    testCode: conflictReport.suggestedUniqueCode,
    testName: conflictReport.suggestedUniqueName,
  });

  const validatedCopy = parseAndValidateSimpleTestFormPack(copyPack);
  if (!validatedCopy.ok || !validatedCopy.pack) {
    return {
      ok: false,
      error: validatedCopy.errors[0] || 'تعذر تجهيز النسخة المستقلة من الحزمة.',
    };
  }

  return {
    ok: true,
    mode: 'CREATE_NEW_COPY',
    targetFormId: validatedCopy.pack.meta.packId,
    resolvedTestId: validatedCopy.pack.testCatalog.id,
    resolvedCode: validatedCopy.pack.testCatalog.code,
    resolvedName: validatedCopy.pack.testCatalog.name,
    effectivePack: validatedCopy.pack,
  };
}

/**
 * Inserts or updates an imported custom simple form in the registry while preserving
 * previous versions in `versionHistory` and keeping the imported `baseline` immutable.
 *
 * Isolation guarantee:
 * - When `options?.mode === 'CREATE_NEW_COPY'` OR when an existing entry with `pack.meta.packId`
 *   is linked to a DIFFERENT `testId`, creates a completely independent entry with a distinct
 *   `formId`, independent `baseline`, `localVersion: 1`, and empty `versionHistory`, leaving the
 *   original entry and its history 100% untouched.
 * - Enforces `MAX_CUSTOM_SIMPLE_FORMS` before inserting any new entry.
 */
export function upsertCustomSimpleFormInRegistry(
  registryInput: unknown,
  pack: SimpleTestFormPack,
  resolvedCatalogLink: {
    testId: string;
    testCode: string;
    testName?: string;
    arabicName?: string;
    category?: string;
    price?: number;
  },
  options?: {
    mode?: SimpleTestFormConflictStrategy;
  }
): CustomSimpleFormsRegistry {
  const registry = sanitizeCustomSimpleFormsRegistry(registryInput);
  const nowIso = new Date().toISOString();
  const prevAtPackId = registry.items[pack.meta.packId];

  const isIndependentNewCopy =
    options?.mode === 'CREATE_NEW_COPY' ||
    Boolean(
      prevAtPackId &&
        resolvedCatalogLink.testId &&
        String(prevAtPackId.testId) !== String(resolvedCatalogLink.testId)
    );

  let effectivePack: SimpleTestFormPack = JSON.parse(JSON.stringify(pack));
  let prev: StoredCustomSimpleFormRecord | undefined = prevAtPackId;

  if (isIndependentNewCopy) {
    if (Object.keys(registry.items).length >= MAX_CUSTOM_SIMPLE_FORMS) {
      throw new Error(
        `تم الوصول إلى الحد الأقصى لعدد الفورمات المخصصة (${MAX_CUSTOM_SIMPLE_FORMS})؛ لا يمكن إضافة نسخة جديدة.`
      );
    }
    const targetPackId = registry.items[effectivePack.meta.packId]
      ? suggestUniqueSimpleFormPackId(effectivePack.meta.packId, registry)
      : effectivePack.meta.packId;
    effectivePack = buildIndependentCopySimpleTestFormPack(effectivePack, {
      packId: targetPackId,
      testId: TEST_ID_RE.test(String(resolvedCatalogLink.testId || '').trim())
        ? String(resolvedCatalogLink.testId).trim()
        : effectivePack.testCatalog.id,
      testCode: resolvedCatalogLink.testCode || effectivePack.testCatalog.code,
      testName: resolvedCatalogLink.testName || effectivePack.testCatalog.name,
      arabicName: resolvedCatalogLink.arabicName,
      category: resolvedCatalogLink.category,
      price: resolvedCatalogLink.price,
    });
    prev = undefined;
  } else if (!prev && Object.keys(registry.items).length >= MAX_CUSTOM_SIMPLE_FORMS) {
    throw new Error(
      `تم الوصول إلى الحد الأقصى لعدد الفورمات المخصصة (${MAX_CUSTOM_SIMPLE_FORMS})؛ لا يمكن إضافة فورمة جديدة.`
    );
  }

  const nextHistory: CustomSimpleFormVersionEntry[] = prev ? [...prev.versionHistory] : [];

  if (prev) {
    nextHistory.push({
      version: prev.localVersion,
      archivedAt: nowIso,
      definition: JSON.parse(JSON.stringify(prev.activeDefinition)),
    });
  }

  const nextVersion = prev ? prev.localVersion + 1 : 1;
  const clonedPack: SimpleTestFormPack = JSON.parse(JSON.stringify(effectivePack));
  const targetFormId = clonedPack.meta.packId;

  const nextItems: Record<string, StoredCustomSimpleFormRecord> = {
    ...registry.items,
    [targetFormId]: {
      formId: targetFormId,
      testId: resolvedCatalogLink.testId,
      testCode: resolvedCatalogLink.testCode.toUpperCase(),
      testName: resolvedCatalogLink.testName || clonedPack.testCatalog.name,
      ...(resolvedCatalogLink.arabicName || clonedPack.testCatalog.arabicName
        ? { arabicName: resolvedCatalogLink.arabicName || clonedPack.testCatalog.arabicName }
        : {}),
      category: resolvedCatalogLink.category || clonedPack.testCatalog.category,
      price: resolvedCatalogLink.price ?? clonedPack.testCatalog.price,
      ...(clonedPack.testCatalog.unit ? { unit: clonedPack.testCatalog.unit } : {}),
      ...(clonedPack.testCatalog.sampleType ? { sampleType: clonedPack.testCatalog.sampleType } : {}),
      ...(clonedPack.testCatalog.tubeType ? { tubeType: clonedPack.testCatalog.tubeType } : {}),
      localVersion: nextVersion,
      isLocallyEdited: false,
      updatedAt: nowIso,
      activeDefinition: JSON.parse(JSON.stringify(clonedPack.formDefinition)),
      baseline: {
        pack: clonedPack,
        importedAt: nowIso,
        fingerprint: computeDeterministicFingerprint(clonedPack.formDefinition),
      },
      versionHistory: nextHistory.slice(-MAX_VERSION_HISTORY_PER_FORM),
    },
  };

  return { version: 1, items: nextItems };
}

/**
 * Applies a validated local edit to an installed custom simple form, archiving the prior version
 * so previous results remain protected and leaving `baseline` completely untouched.
 */
export function applyLocalEditToCustomSimpleForm(
  registryInput: unknown,
  formId: string,
  nextDefinition: CustomSimpleFormDefinition,
  catalogUpdates?: { testName?: string; arabicName?: string; price?: number; category?: string }
): { ok: true; registry: CustomSimpleFormsRegistry } | { ok: false; errors: string[] } {
  const registry = sanitizeCustomSimpleFormsRegistry(registryInput);
  const existing = registry.items[formId];
  if (!existing) {
    return { ok: false, errors: ['الفورمة المخصصة غير موجودة.'] };
  }

  const candidatePack: SimpleTestFormPack = {
    packType: SIMPLE_TEST_FORM_PACK_TYPE,
    schemaVersion: SIMPLE_TEST_FORM_SCHEMA_VERSION,
    meta: existing.baseline.pack.meta,
    testCatalog: {
      ...existing.baseline.pack.testCatalog,
      id: TEST_ID_RE.test(existing.testId) ? existing.testId : existing.baseline.pack.testCatalog.id,
      code: TEST_CODE_RE.test(existing.testCode) ? existing.testCode : existing.baseline.pack.testCatalog.code,
      name: catalogUpdates?.testName?.trim() || existing.testName,
      category: catalogUpdates?.category?.trim() || existing.category,
      price: catalogUpdates?.price ?? existing.price,
      ...(catalogUpdates?.arabicName !== undefined
        ? catalogUpdates.arabicName.trim()
          ? { arabicName: catalogUpdates.arabicName.trim() }
          : {}
        : existing.arabicName
          ? { arabicName: existing.arabicName }
          : {}),
    },
    formDefinition: nextDefinition,
  };

  const check = parseAndValidateSimpleTestFormPack(candidatePack);
  if (!check.ok || !check.pack) {
    return { ok: false, errors: check.errors };
  }

  const nowIso = new Date().toISOString();
  const nextHistory = [
    ...existing.versionHistory,
    {
      version: existing.localVersion,
      archivedAt: nowIso,
      definition: JSON.parse(JSON.stringify(existing.activeDefinition)),
    },
  ].slice(-MAX_VERSION_HISTORY_PER_FORM);

  const nextFp = computeDeterministicFingerprint(check.pack.formDefinition);

  return {
    ok: true,
    registry: {
      version: 1,
      items: {
        ...registry.items,
        [formId]: {
          ...existing,
          testName: check.pack.testCatalog.name,
          arabicName: check.pack.testCatalog.arabicName,
          category: check.pack.testCatalog.category,
          price: check.pack.testCatalog.price,
          localVersion: existing.localVersion + 1,
          isLocallyEdited: nextFp !== existing.baseline.fingerprint,
          updatedAt: nowIso,
          activeDefinition: JSON.parse(JSON.stringify(check.pack.formDefinition)),
          versionHistory: nextHistory,
        },
      },
    },
  };
}

/**
 * Restores an installed custom simple form back to its immutable imported baseline.
 * Archives the pre-restore edited version in `versionHistory`; NEVER alters saved patient results.
 */
export function restoreCustomSimpleFormToBaseline(
  registryInput: unknown,
  formId: string
): CustomSimpleFormsRegistry | null {
  const registry = sanitizeCustomSimpleFormsRegistry(registryInput);
  const existing = registry.items[formId];
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const nextHistory = [
    ...existing.versionHistory,
    {
      version: existing.localVersion,
      archivedAt: nowIso,
      definition: JSON.parse(JSON.stringify(existing.activeDefinition)),
    },
  ].slice(-MAX_VERSION_HISTORY_PER_FORM);

  return {
    version: 1,
    items: {
      ...registry.items,
      [formId]: {
        ...existing,
        localVersion: existing.localVersion + 1,
        isLocallyEdited: false,
        updatedAt: nowIso,
        activeDefinition: JSON.parse(JSON.stringify(existing.baseline.pack.formDefinition)),
        versionHistory: nextHistory,
      },
    },
  };
}

/**
 * Removes an installed custom simple form from the settings registry.
 * Previously saved patient results remain 100% intact because every saved result carries
 * its own frozen `_snapshot` inside `SampleTest.resultValue`.
 */
export function removeCustomSimpleFormFromRegistry(
  registryInput: unknown,
  formId: string
): CustomSimpleFormsRegistry | null {
  const registry = sanitizeCustomSimpleFormsRegistry(registryInput);
  if (!registry.items[formId]) return null;
  const nextItems = { ...registry.items };
  delete nextItems[formId];
  return {
    version: 1,
    items: nextItems,
  };
}

/**
 * Exports an installed custom simple form as a clean, valid `labryo.simple_test_form.v1` JSON pack.
 */
export function exportCustomSimpleFormAsPack(record: StoredCustomSimpleFormRecord): SimpleTestFormPack {
  return {
    packType: SIMPLE_TEST_FORM_PACK_TYPE,
    schemaVersion: SIMPLE_TEST_FORM_SCHEMA_VERSION,
    meta: {
      ...record.baseline.pack.meta,
      packId: record.formId,
      version: Math.max(1, record.localVersion),
    },
    testCatalog: {
      id: TEST_ID_RE.test(record.testId) ? record.testId : record.baseline.pack.testCatalog.id,
      code: record.testCode,
      name: record.testName,
      ...(record.arabicName ? { arabicName: record.arabicName } : {}),
      category: record.category,
      price: record.price,
      ...(record.unit ? { unit: record.unit } : {}),
      ...(record.sampleType ? { sampleType: record.sampleType } : {}),
      ...(record.tubeType ? { tubeType: record.tubeType } : {}),
      ...(record.baseline.pack.testCatalog.refRangeText
        ? { refRangeText: record.baseline.pack.testCatalog.refRangeText }
        : {}),
    },
    formDefinition: JSON.parse(JSON.stringify(record.activeDefinition)),
  };
}

/**
 * Parses a saved `SampleTest.resultValue` JSON string for a custom simple form.
 */
export function parseCustomSimpleFormResult(raw: unknown): CustomSimpleFormResultPayload | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') || !trimmed.includes(CUSTOM_SIMPLE_FORM_RESULT_TYPE)) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!isPlainRecord(parsed) || parsed._formType !== CUSTOM_SIMPLE_FORM_RESULT_TYPE) {
      return null;
    }
    if (typeof parsed._schemaId !== 'string' || !isPlainRecord(parsed.values)) {
      return null;
    }
    if (parsed._snapshot !== undefined) {
      const snap = parsed._snapshot;
      if (!isPlainRecord(snap) || !Array.isArray(snap.fields) || snap.fields.length === 0) {
        delete parsed._snapshot;
      }
    }
    return parsed as CustomSimpleFormResultPayload;
  } catch {
    return null;
  }
}

/**
 * Returns `true` ONLY when at least one clinical field contains a non-empty entered value.
 * Clinical Safety: blank fields and notes-only payloads MUST NOT count as a completed test.
 */
export function hasEffectiveCustomSimpleFormValues(
  definition: CustomSimpleFormDefinition | null | undefined,
  values: Record<string, SimpleFormFieldEntryValue> | null | undefined
): boolean {
  if (!values || !isPlainRecord(values)) return false;
  const fields = Array.isArray(definition?.fields) ? definition.fields : [];
  if (fields.length > 0) {
    for (const field of fields) {
      const rawVal = values[field.key];
      if (field.kind === 'descriptor_count_unit') {
        if (isPlainRecord(rawVal)) {
          if (String(rawVal.descriptor ?? '').trim() || String(rawVal.count ?? '').trim()) {
            return true;
          }
        } else if (typeof rawVal === 'string' && rawVal.trim()) {
          return true;
        }
      } else {
        const strVal = isPlainRecord(rawVal)
          ? String(rawVal.value ?? rawVal.descriptor ?? '').trim()
          : String(rawVal ?? '').trim();
        if (strVal.length > 0) return true;
      }
    }
    return false;
  }

  for (const rawVal of Object.values(values)) {
    if (typeof rawVal === 'string' && rawVal.trim()) return true;
    if (isPlainRecord(rawVal)) {
      if (
        String(rawVal.descriptor ?? '').trim() ||
        String(rawVal.count ?? '').trim() ||
        String(rawVal.value ?? '').trim()
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns `true` ONLY when `raw` is a valid `CUSTOM_SIMPLE_FORM` JSON payload containing
 * at least one non-empty clinical field value (rejecting empty JSON shells and notes-only payloads).
 */
export function hasEffectiveCustomSimpleFormResult(raw: unknown): boolean {
  const parsed = parseCustomSimpleFormResult(raw);
  if (!parsed) return false;
  return hasEffectiveCustomSimpleFormValues(parsed._snapshot, parsed.values);
}

/**
 * Serializes technician-entered results WITH a frozen `_snapshot` of the form definition
 * so historical printed reports and archived visits stay 100% intact forever.
 *
 * Clinical Safety: returns `''` (refuses to serialize) when all clinical fields are blank
 * (including when only notes are entered).
 */
export function serializeCustomSimpleFormResult(params: {
  formId: string;
  schemaVersion: number;
  definition: CustomSimpleFormDefinition;
  values: Record<string, SimpleFormFieldEntryValue>;
  notes?: string;
}): string {
  const cleanValues: Record<string, SimpleFormFieldEntryValue> = {};
  for (const field of params.definition.fields) {
    const rawVal = params.values[field.key];
    if (field.kind === 'descriptor_count_unit') {
      if (isPlainRecord(rawVal)) {
        cleanValues[field.key] = {
          descriptor: String(rawVal.descriptor ?? '').trim().slice(0, 60),
          count: String(rawVal.count ?? '').trim().slice(0, 40),
        };
      } else if (typeof rawVal === 'string') {
        cleanValues[field.key] = { descriptor: rawVal.trim().slice(0, 60), count: '' };
      } else {
        cleanValues[field.key] = { descriptor: '', count: '' };
      }
    } else {
      const strVal = isPlainRecord(rawVal)
        ? String(rawVal.value ?? rawVal.descriptor ?? '').trim()
        : String(rawVal ?? '').trim();
      cleanValues[field.key] = strVal.slice(0, 180);
    }
  }

  if (!hasEffectiveCustomSimpleFormValues(params.definition, cleanValues)) {
    return '';
  }

  const payload: CustomSimpleFormResultPayload = {
    _formType: CUSTOM_SIMPLE_FORM_RESULT_TYPE,
    _schemaId: params.formId,
    _schemaVersion: Math.max(1, Math.trunc(params.schemaVersion || 1)),
    _snapshot: JSON.parse(JSON.stringify(params.definition)),
    values: cleanValues,
    ...(params.notes && params.notes.trim() ? { notes: params.notes.trim().slice(0, 400) } : {}),
  };
  return JSON.stringify(payload);
}

/**
 * Builds editable initial form values for patient entry.
 *
 * Clinical Safety Rule:
 * - For a NEW patient result (`existingResult` is null/undefined), EVERY field starts strictly EMPTY
 *   so unentered patient findings are NEVER auto-filled or fabricated from pack defaults.
 * - For an EXISTING saved result, ONLY actually saved values are restored (no fallback to defaults).
 */
export function buildInitialValuesForSimpleForm(
  definition: CustomSimpleFormDefinition,
  existingResult?: CustomSimpleFormResultPayload | null
): Record<string, SimpleFormFieldEntryValue> {
  const out: Record<string, SimpleFormFieldEntryValue> = {};
  for (const field of definition.fields) {
    const saved = existingResult?.values?.[field.key];
    if (field.kind === 'descriptor_count_unit') {
      if (isPlainRecord(saved)) {
        out[field.key] = {
          descriptor: String(saved.descriptor ?? ''),
          count: String(saved.count ?? ''),
        };
      } else if (typeof saved === 'string' && saved.trim()) {
        out[field.key] = { descriptor: saved.trim(), count: '' };
      } else {
        out[field.key] = { descriptor: '', count: '' };
      }
    } else {
      if (typeof saved === 'string') {
        out[field.key] = saved;
      } else if (isPlainRecord(saved)) {
        out[field.key] = String(saved.value ?? saved.descriptor ?? '');
      } else {
        out[field.key] = '';
      }
    }
  }
  return out;
}

/**
 * Explicitly applies normal preset values ONLY when the technician intentionally triggers
 * the "Fill Normal" action. Never called automatically on modal open.
 */
export function buildExplicitNormalPresetValues(
  definition: CustomSimpleFormDefinition
): Record<string, SimpleFormFieldEntryValue> {
  const preset = definition.normalPreset;
  const out: Record<string, SimpleFormFieldEntryValue> = {};
  for (const field of definition.fields) {
    if (preset && preset[field.key] !== undefined) {
      const pv = preset[field.key];
      out[field.key] = isPlainRecord(pv)
        ? { descriptor: String(pv.descriptor ?? ''), count: String(pv.count ?? '') }
        : String(pv ?? '');
    } else if (field.kind === 'descriptor_count_unit') {
      out[field.key] = {
        descriptor: field.defaultDescriptor ?? 'NIL',
        count: field.defaultCount ?? '',
      };
    } else {
      out[field.key] = field.defaultValue ?? 'NIL';
    }
  }
  return out;
}

/**
 * Builds illustrative template-design preview values (for Catalog Import/Edit visual preview ONLY;
 * NEVER used for real patient result entry).
 */
export function buildPreviewSampleValuesForSimpleForm(
  definition: CustomSimpleFormDefinition
): Record<string, SimpleFormFieldEntryValue> {
  return buildExplicitNormalPresetValues(definition);
}

/**
 * Evaluates a single custom simple form field value for display text & abnormality.
 */
export function evaluateCustomSimpleFormField(
  field: SimpleFormFieldDefinition,
  rawVal: SimpleFormFieldEntryValue | undefined
): { isAbnormal: boolean; displayText: string; isEmpty: boolean } {
  if (field.kind === 'descriptor_count_unit') {
    const desc = isPlainRecord(rawVal) ? String(rawVal.descriptor ?? '').trim() : String(rawVal ?? '').trim();
    const cnt = isPlainRecord(rawVal) ? String(rawVal.count ?? '').trim() : '';
    const isEmpty = !desc && !cnt;

    let isAbnormal = false;
    if (desc && Array.isArray(field.abnormalDescriptors)) {
      const upperDesc = desc.toUpperCase();
      if (field.abnormalDescriptors.some((a) => a.toUpperCase() === upperDesc)) {
        isAbnormal = true;
      }
    }
    if (!isAbnormal && cnt && typeof field.maxNormalCount === 'number' && Number.isFinite(field.maxNormalCount)) {
      const nums = cnt.match(/\d+(?:\.\d+)?/g);
      if (nums && nums.length > 0) {
        const maxVal = Math.max(...nums.map(Number).filter(Number.isFinite));
        const hasStrictGreater = /^\s*(?:>|≥|>=|more\s+than|above|over)/i.test(cnt);
        const hasStrictLess = /^\s*(?:<|≤|<=|less\s+than|below|under)/i.test(cnt);
        if (!hasStrictLess && (maxVal > field.maxNormalCount || (hasStrictGreater && maxVal >= field.maxNormalCount))) {
          isAbnormal = true;
        }
      }
    }

    const parts: string[] = [];
    if (desc) parts.push(desc);
    if (cnt) parts.push(`( ${cnt} )`);
    if (field.unit && (desc || cnt)) parts.push(field.unit);
    return {
      isAbnormal,
      displayText: parts.join('   ') || '—',
      isEmpty,
    };
  }

  const str = isPlainRecord(rawVal)
    ? String(rawVal.value ?? rawVal.descriptor ?? '').trim()
    : String(rawVal ?? '').trim();
  const isEmpty = str.length === 0;
  let isAbnormal = false;
  if (!isEmpty && Array.isArray(field.abnormalValues)) {
    const lowerStr = str.toLowerCase();
    isAbnormal = field.abnormalValues.some((a) => a.trim().toLowerCase() === lowerStr);
  }

  const displayText =
    field.kind === 'bracketed_value'
      ? str
        ? `( ${str} )`
        : '—'
      : str || '—';

  return { isAbnormal, displayText, isEmpty };
}

/**
 * Evaluates a saved `CUSTOM_SIMPLE_FORM` result payload and returns `true` if ANY non-empty
 * clinical field is flagged abnormal according to its frozen `_snapshot` or fallback definition.
 */
export function hasAbnormalCustomSimpleFormResult(
  raw: unknown,
  fallbackDefinition?: CustomSimpleFormDefinition | null
): boolean {
  const parsed = parseCustomSimpleFormResult(raw);
  if (!parsed) return false;
  const def = parsed._snapshot || fallbackDefinition;
  if (!def || !Array.isArray(def.fields) || def.fields.length === 0) return false;
  return def.fields.some((field) => {
    const res = evaluateCustomSimpleFormField(field, parsed.values?.[field.key]);
    return !res.isEmpty && res.isAbnormal;
  });
}

/**
 * Generates a short human-readable summary for workspace & patient result rows (instead of raw JSON).
 */
export function summarizeCustomSimpleFormResult(
  raw: unknown,
  fallbackDef?: CustomSimpleFormDefinition | null
): string {
  if (!hasEffectiveCustomSimpleFormResult(raw)) return '';
  const parsed = parseCustomSimpleFormResult(raw);
  if (!parsed) return '';
  const def = parsed._snapshot || fallbackDef;
  if (!def || !Array.isArray(def.fields)) return '';
  const parts: string[] = [];
  for (const f of def.fields.slice(0, 3)) {
    const ev = evaluateCustomSimpleFormField(f, parsed.values[f.key]);
    if (!ev.isEmpty) {
      parts.push(`${f.label}: ${ev.displayText.replace(/\s{2,}/g, ' ')}`);
    }
  }
  return parts.join(' | ');
}

export interface CustomSimpleFormRenderParams {
  definition: CustomSimpleFormDefinition;
  values: Record<string, SimpleFormFieldEntryValue>;
  notes?: string;
  primaryColor?: string;
  paperSize?: 'A4' | 'A5';
  printColorMode?: 'COLOR' | 'BW_ARROWS';
  lineSpacingPct?: number;
  schemaVersion?: number;
}

function isDarkHexColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (full.length !== 6) return true;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.56;
}

/**
 * Pure, XSS-safe HTML body renderer for Path 2 simple custom test forms.
 * Shared between UI live preview and server PDF rendering (`PrintBody.ts`) for 1:1 parity.
 */
export function renderCustomSimpleFormBodyHtml(params: CustomSimpleFormRenderParams): string {
  const {
    definition,
    values,
    notes,
    primaryColor = '#1e3a8a',
    paperSize = 'A4',
    printColorMode = 'COLOR',
    lineSpacingPct = 100,
    schemaVersion,
  } = params;

  const isA5 = paperSize === 'A5';
  const isBw = printColorMode === 'BW_ARROWS';
  const safePrimary = HEX_COLOR_RE.test(primaryColor) ? primaryColor : '#1e3a8a';
  const rawBannerCol =
    definition.bannerColor === 'INHERIT' || !HEX_COLOR_RE.test(definition.bannerColor)
      ? safePrimary
      : definition.bannerColor;
  const bannerBg = isBw
    ? definition.bannerStyle === 'clean'
      ? 'transparent'
      : '#ffffff'
    : definition.bannerStyle === 'clean'
      ? 'transparent'
      : rawBannerCol;
  const bannerTextColor = isBw
    ? '#000000'
    : definition.bannerStyle === 'clean'
      ? rawBannerCol
      : isDarkHexColor(rawBannerCol)
        ? '#ffffff'
        : '#1e293b';
  const bannerBorder = isBw
    ? definition.bannerStyle === 'clean'
      ? 'border-bottom: 2px solid #000000;'
      : 'border: 1.8px solid #000000;'
    : definition.bannerStyle === 'clean'
      ? `border-bottom: 2.2px solid ${rawBannerCol};`
      : '';

  const baseFs = Number.isFinite(Number(definition.fontSizePx)) ? Number(definition.fontSizePx) : 14;
  const effFs = isA5 ? Math.max(11, Number((baseFs * 0.88).toFixed(1))) : baseFs;
  const bannerFs = isA5 ? Math.max(13, Math.round(effFs + 2)) : Math.min(21, Math.round(effFs + 3));
  const spacingScale = Math.min(1.5, Math.max(0.8, (Number(lineSpacingPct) || 100) / 100));
  const rowGapPx = Math.round((isA5 ? 14 : 20) * spacingScale);

  const bannerShapeCss =
    definition.bannerStyle === 'oval'
      ? `border-radius: 50%; padding: ${isA5 ? '11px 24px' : '15px 34px'}; min-width: 72%; max-width: 94%;`
      : definition.bannerStyle === 'ribbon'
        ? `border-radius: 8px; padding: ${isA5 ? '8px 18px' : '11px 26px'}; width: 100%;`
        : `padding: ${isA5 ? '5px 10px' : '7px 14px'}; min-width: 65%;`;

  const bannerHtml = `
    <div style="display: flex; justify-content: center; margin: ${isA5 ? '14px 10px 14px' : '22px 16px 20px'};">
      <div style="background: ${bannerBg}; color: ${bannerTextColor}; ${bannerBorder} ${bannerShapeCss} text-align: center; box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="font-size: ${bannerFs}px; font-weight: 800; letter-spacing: 0.4px; line-height: 1.3;">
          ${escapeHtmlSafe(definition.bannerTitle)}
        </div>
        ${
          definition.bannerSubtitle
            ? `<div style="font-size: ${Math.max(10, bannerFs - 4)}px; font-weight: 600; opacity: 0.9; margin-top: 2px;">${escapeHtmlSafe(definition.bannerSubtitle)}</div>`
            : ''
        }
      </div>
    </div>`;

  let bodyHtml = '';
  if (definition.bodyLayout === 'report_lines') {
    const labelColW = isA5 ? '130px' : '175px';
    const rowsHtml = definition.fields
      .map((field) => {
        const rawVal = values[field.key];
        const evalRes = evaluateCustomSimpleFormField(field, rawVal);
        const abn = definition.highlightAbnormal && evalRes.isAbnormal;
        const valColor = abn ? (isBw ? '#000000' : '#b91c1c') : '#0f172a';
        const valWeight = abn ? 800 : 600;

        let formattedHtml = '';
        if (field.kind === 'descriptor_count_unit') {
          const desc = isPlainRecord(rawVal) ? String(rawVal.descriptor ?? '').trim() : String(rawVal ?? '').trim();
          const cnt = isPlainRecord(rawVal) ? String(rawVal.count ?? '').trim() : '';
          const parts: string[] = [];
          if (desc) parts.push(`<span>${escapeHtmlSafe(desc)}</span>`);
          if (cnt) parts.push(`<span style="margin-left: ${isA5 ? 12 : 18}px; letter-spacing: 0.4px;">( ${escapeHtmlSafe(cnt)} )</span>`);
          if (field.unit && (desc || cnt)) {
            parts.push(`<span style="margin-left: ${isA5 ? 14 : 22}px; color: #334155; font-weight: 700;">${escapeHtmlSafe(field.unit)}</span>`);
          }
          formattedHtml = parts.join('') || '—';
        } else {
          formattedHtml = escapeHtmlSafe(evalRes.displayText);
        }

        const flagHtml = abn
          ? isBw
            ? '<span style="margin-left: 8px; font-weight: 900;">↑</span>'
            : '<span style="margin-left: 10px; font-size: 10.5px; background: #fee2e2; color: #991b1b; padding: 1.5px 6px; border-radius: 4px; font-weight: 800;">ABNORMAL</span>'
          : '';

        return `
          <div data-custom-field="${escapeHtmlSafe(field.key)}" style="display: grid; grid-template-columns: ${labelColW} 16px 1fr; align-items: baseline; line-height: 1.45; page-break-inside: avoid;">
            <div style="font-weight: 700; color: #0f172a;">${escapeHtmlSafe(field.label)}</div>
            <div style="font-weight: 700; color: #334155; text-align: center;">:</div>
            <div style="font-weight: ${valWeight}; color: ${valColor};">${formattedHtml}${flagHtml}</div>
          </div>`;
      })
      .join('');

    bodyHtml = `
      <div style="margin: ${isA5 ? '18px 18px 14px' : '28px 32px 18px'}; display: flex; flex-direction: column; gap: ${rowGapPx}px; font-size: ${effFs}px;">
        ${rowsHtml}
      </div>`;
  } else {
    const padV = Math.round((isA5 ? 6 : 8) * spacingScale);
    const rowsHtml = definition.fields
      .map((field, idx) => {
        const evalRes = evaluateCustomSimpleFormField(field, values[field.key]);
        const abn = definition.highlightAbnormal && evalRes.isAbnormal;
        const rowBg = abn && !isBw ? '#fef2f2' : idx % 2 === 1 ? '#f8fafc' : '#ffffff';
        const valColor = abn ? (isBw ? '#000000' : '#b91c1c') : '#0f172a';
        return `
          <tr data-custom-field="${escapeHtmlSafe(field.key)}" style="border-bottom: 1px solid #e2e8f0; background: ${rowBg}; page-break-inside: avoid;">
            <td style="padding: ${padV}px 10px; font-weight: 700; color: #0f172a;">${escapeHtmlSafe(field.label)}</td>
            <td style="padding: ${padV}px 10px; font-weight: ${abn ? 800 : 600}; color: ${valColor}; text-align: center;">
              ${escapeHtmlSafe(evalRes.displayText)}${abn ? ' ↑' : ''}
            </td>
            <td style="padding: ${padV}px 10px; color: #334155; text-align: center;">${escapeHtmlSafe(field.unit || '—')}</td>
            <td style="padding: ${padV}px 10px; color: #334155;">${escapeHtmlSafe(field.normalRange || '—')}</td>
          </tr>`;
      })
      .join('');

    bodyHtml = `
      <div style="margin: ${isA5 ? '12px 10px' : '18px 16px'}; border: 1.5px solid #cbd5e1; border-radius: 7px; overflow: hidden;">
        <table style="width: 100%; border-collapse: collapse; font-size: ${Math.max(11, effFs - 0.5)}px;">
          <thead>
            <tr style="background: #f1f5f9; border-bottom: 1.5px solid #cbd5e1; color: #0f172a;">
              <th style="padding: ${padV}px 10px; text-align: left; font-weight: 900;">PARAMETER</th>
              <th style="padding: ${padV}px 10px; text-align: center; font-weight: 900;">RESULT</th>
              <th style="padding: ${padV}px 10px; text-align: center; font-weight: 900;">UNIT</th>
              <th style="padding: ${padV}px 10px; text-align: left; font-weight: 900;">REFERENCE</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>`;
  }

  const notesHtml =
    definition.showNotesField && notes && notes.trim()
      ? `
        <div style="margin: ${isA5 ? '14px 16px 4px' : '20px 30px 6px'}; padding: ${isA5 ? '7px 10px' : '9px 12px'}; background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid ${isBw ? '#000000' : safePrimary}; border-radius: 6px; font-size: ${Math.max(11, effFs - 1.5)}px; color: #0f172a; line-height: 1.45;">
          <strong>Notes / Remarks:</strong> <span>${escapeHtmlSafe(notes.trim())}</span>
        </div>`
      : '';

  return `
    <div class="custom-simple-form-sheet" data-custom-simple-form="1" ${schemaVersion ? `data-schema-version="${schemaVersion}"` : ''} dir="ltr" style="text-align: left; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;">
      ${bannerHtml}
      ${bodyHtml}
      ${notesHtml}
    </div>`;
}
