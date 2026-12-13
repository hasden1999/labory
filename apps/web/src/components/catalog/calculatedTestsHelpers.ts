import {
  computeAllDerivedTests,
  getFormulaMetadataForTest,
  type ClinicalFormulaMetadata,
  type ComputedDerivedResult,
  type FormulaHelperField,
} from '@lab-manager/domain';

export type CalculatedTestAutoMode = 'AUTO_PURE' | 'BIDIRECTIONAL' | 'AUXILIARY';

export interface CalculatedCatalogEntry {
  test: any;
  meta: ClinicalFormulaMetadata;
  mode: CalculatedTestAutoMode;
  isPurelyDerivedFromSample: boolean;
  isBidirectional: boolean;
  needsPatientAgeOrGender: boolean;
  samplePreview: ComputedDerivedResult | null;
}

export interface CalculatedCatalogSummary {
  totalTests: number;
  uniqueFormulasCount: number;
  pureAutoCount: number;
  bidirectionalCount: number;
  auxiliaryCount: number;
  categories: string[];
}

const AGE_OR_SEX_FORMULA_IDS = new Set<string>([
  'EGFR',
  'EGFR_CYSC',
  'EGFR_CRCYS',
  'EGFR_MDRD',
  'CRCL_CG',
  'FIB4',
  'MELD_3',
  'ROMA',
  'FAI',
  'FREE_TESTO',
  'BIO_TESTO',
]);

export function buildDefaultHelperValues(fields: FormulaHelperField[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    if (field.defaultValue !== undefined && field.defaultValue !== '') {
      values[field.key] = String(field.defaultValue);
    } else if (field.type === 'select' && Array.isArray(field.options) && field.options.length > 0) {
      values[field.key] = String(field.options[0].value);
    } else if (field.placeholder !== undefined && field.placeholder !== '') {
      values[field.key] = String(field.placeholder);
    } else {
      values[field.key] = '';
    }
  }
  return values;
}

/**
 * Probes the domain engine once per formulaId with its placeholder helper inputs
 * to determine whether the formula is purely auto-derived from sample tests or
 * requires auxiliary non-lab inputs (e.g., Weight, Height, 24h Volume, PT Control/ISI).
 */
export function probeFormulaEngineBehavior(
  test: any,
  meta: ClinicalFormulaMetadata,
  overrideHelperValues?: Record<string, string>,
  patientContext?: { age?: number; gender?: 'MALE' | 'FEMALE' }
): ComputedDerivedResult | null {
  const key = String(test?.id || test?.code || meta.formulaId || 'probe');
  const helperValues = overrideHelperValues ?? buildDefaultHelperValues(meta.helperFields || []);
  const ageFromHelper = helperValues.age ? Number(helperValues.age) : undefined;
  const age =
    patientContext?.age !== undefined && Number.isFinite(patientContext.age)
      ? patientContext.age
      : ageFromHelper !== undefined && Number.isFinite(ageFromHelper) && ageFromHelper > 0
        ? ageFromHelper
        : 45;
  const gender = patientContext?.gender || 'MALE';

  const resultMap = computeAllDerivedTests(
    [
      {
        key,
        testId: test?.id ?? null,
        testCode: test?.code ?? null,
        testName: test?.name ?? meta.label,
        unit: test?.unit ?? null,
        sampleType: test?.sampleType ?? null,
        value: '',
        isCalculated: true,
        refRangeHigh: test?.refRangeHigh ?? null,
        normalMaleHigh: test?.normalMaleHigh ?? null,
        normalFemaleHigh: test?.normalFemaleHigh ?? null,
      },
    ],
    { age, ageYears: age, gender },
    { [key]: helperValues }
  );

  return resultMap.get(key) ?? null;
}

export function buildCalculatedCatalogEntries(tests: any[]): CalculatedCatalogEntry[] {
  if (!Array.isArray(tests) || tests.length === 0) return [];

  const probeCacheByFormulaId = new Map<string, ComputedDerivedResult | null>();
  const entries: CalculatedCatalogEntry[] = [];

  for (const test of tests) {
    if (!test) continue;
    const meta = getFormulaMetadataForTest(test);
    if (!meta) continue;

    let samplePreview: ComputedDerivedResult | null;
    if (probeCacheByFormulaId.has(meta.formulaId)) {
      samplePreview = probeCacheByFormulaId.get(meta.formulaId) ?? null;
    } else {
      samplePreview = probeFormulaEngineBehavior(test, meta);
      probeCacheByFormulaId.set(meta.formulaId, samplePreview);
    }

    const isBidirectional = Boolean(meta.bidirectional);
    const isPurelyDerivedFromSample =
      samplePreview !== null ? Boolean(samplePreview.isPurelyDerivedFromSample) : true;

    const mode: CalculatedTestAutoMode = isBidirectional
      ? 'BIDIRECTIONAL'
      : isPurelyDerivedFromSample
        ? 'AUTO_PURE'
        : 'AUXILIARY';

    const hasAgeField = (meta.helperFields || []).some((f) => f.key === 'age');
    const needsPatientAgeOrGender =
      AGE_OR_SEX_FORMULA_IDS.has(meta.formulaId) || hasAgeField;

    entries.push({
      test,
      meta,
      mode,
      isPurelyDerivedFromSample,
      isBidirectional,
      needsPatientAgeOrGender,
      samplePreview,
    });
  }

  // Deterministic ordering: category -> mode (AUTO_PURE first) -> English name
  const modeRank: Record<CalculatedTestAutoMode, number> = {
    AUTO_PURE: 0,
    BIDIRECTIONAL: 1,
    AUXILIARY: 2,
  };

  entries.sort((a, b) => {
    const catCmp = a.meta.category.localeCompare(b.meta.category);
    if (catCmp !== 0) return catCmp;
    const modeCmp = modeRank[a.mode] - modeRank[b.mode];
    if (modeCmp !== 0) return modeCmp;
    return String(a.test?.name || a.meta.label).localeCompare(
      String(b.test?.name || b.meta.label)
    );
  });

  return entries;
}

export function summarizeCalculatedCatalogEntries(
  entries: CalculatedCatalogEntry[]
): CalculatedCatalogSummary {
  const formulaIds = new Set<string>();
  const categorySet = new Set<string>();
  let pureAutoCount = 0;
  let bidirectionalCount = 0;
  let auxiliaryCount = 0;

  for (const entry of entries) {
    formulaIds.add(entry.meta.formulaId);
    if (entry.meta.category) categorySet.add(entry.meta.category);
    if (entry.mode === 'AUTO_PURE') pureAutoCount += 1;
    else if (entry.mode === 'BIDIRECTIONAL') bidirectionalCount += 1;
    else auxiliaryCount += 1;
  }

  return {
    totalTests: entries.length,
    uniqueFormulasCount: formulaIds.size,
    pureAutoCount,
    bidirectionalCount,
    auxiliaryCount,
    categories: Array.from(categorySet).sort((a, b) => a.localeCompare(b)),
  };
}

export function filterCalculatedCatalogEntries(
  entries: CalculatedCatalogEntry[],
  options: {
    search?: string;
    category?: string;
    mode?: 'ALL' | CalculatedTestAutoMode;
  }
): CalculatedCatalogEntry[] {
  const q = String(options.search || '').trim().toLowerCase();
  const cat = options.category || 'ALL';
  const mode = options.mode || 'ALL';

  return entries.filter((entry) => {
    if (cat !== 'ALL' && entry.meta.category !== cat) return false;
    if (mode !== 'ALL' && entry.mode !== mode) return false;
    if (!q) return true;

    const { test, meta } = entry;
    const helperText = (meta.helperFields || [])
      .map((f) => `${f.label} ${f.unit || ''} ${f.key}`)
      .join(' ')
      .toLowerCase();

    return (
      String(test?.name || '').toLowerCase().includes(q) ||
      String(test?.arabicName || '').toLowerCase().includes(q) ||
      String(test?.code || '').toLowerCase().includes(q) ||
      meta.formulaId.toLowerCase().includes(q) ||
      meta.label.toLowerCase().includes(q) ||
      meta.arabicLabel.toLowerCase().includes(q) ||
      meta.expression.toLowerCase().includes(q) ||
      meta.category.toLowerCase().includes(q) ||
      helperText.includes(q)
    );
  });
}
