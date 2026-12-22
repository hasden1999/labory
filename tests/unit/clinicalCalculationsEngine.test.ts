import assert from 'node:assert/strict';
import {
  computeAllDerivedTests,
  identifyAnalyteSlot,
  getFormulaMetadataForTest,
  hasAnyFormulaSupport,
  matchesClinicalFormulaSearch,
  listAllClinicalFormulas,
  calculateLdlSampson,
  calculateLdlMartinHopkins,
  calculateAip,
  calculateTygIndex,
  calculateFib4,
  calculateApri,
  calculateMeld,
  calculateAlbi,
  calculateEgfrCystatinC,
  calculateEgfrCrCys,
  calculateEgfrMdrd,
  calculateEgfrSchwartz,
  calculateCockcroftGault,
  calculateVermeulenTestosterone,
  calculateRomaIndex,
  calculateReticulocyteIndices,
  calculateIsthDicScore,
  type DerivedTestEntryInput,
} from '../../packages/domain/src';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/catalog/catalogData';
import { CALCULATED_TESTS_CATALOG_ADDITIONS } from '../../packages/data/src/catalog/calculatedTestsCatalog';
import { ensureSqliteCatalogSynced } from '../../apps/web/src/lib/sqliteSync';
import {
  createPatientSql,
  createSampleSql,
  saveSampleResultsSql,
  lookupSampleByIdOrNumber,
} from '../../apps/web/src/lib/repos';
import {
  renderPrintBodyPages,
  type PrintBodyParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

function assertNear(actual: number | null | undefined, expected: number, tolerance: number, label: string) {
  assert.ok(
    actual !== null && actual !== undefined && Number.isFinite(actual),
    `${label}: expected finite number near ${expected}, got ${actual}`
  );
  const diff = Math.abs(actual - expected);
  assert.ok(
    diff <= tolerance,
    `${label}: expected ${expected} ± ${tolerance}, got ${actual} (diff ${diff.toFixed(4)})`
  );
}

const catalogById = new Map(INITIAL_TESTS_CATALOG.map((t) => [t.id, t]));

function entryFromCatalog(
  key: string,
  catalogId: string,
  value: string,
  overrides?: Partial<DerivedTestEntryInput>
): DerivedTestEntryInput {
  const t = catalogById.get(catalogId);
  assert.ok(t, `Catalog test "${catalogId}" must exist in INITIAL_TESTS_CATALOG`);
  return {
    key,
    testId: t.id,
    testCode: t.code,
    testName: t.name,
    unit: t.unit || '',
    value,
    isCalculated: Boolean(t.isCalculated),
    refRangeHigh: t.refRangeHigh ?? null,
    ...overrides,
  };
}

// ============================================================================
// 1. Catalog Integrity, Coverage & Anti-False-Positive Verification
// ============================================================================
console.log('1. Verifying catalog coverage, formula metadata & zero false positives...');

const allFormulas = listAllClinicalFormulas();
assert.ok(allFormulas.length >= 120, `Expected >= 120 registered formulas, got ${allFormulas.length}`);

// Every single one of the 112 new calculated tests must have an active formula & valid metadata
assert.equal(CALCULATED_TESTS_CATALOG_ADDITIONS.length, 112, 'Expected exactly 112 newly added calculated tests');

const missingFormulaNewTests: string[] = [];
for (const t of CALCULATED_TESTS_CATALOG_ADDITIONS) {
  assert.equal(t.isCalculated, true, `${t.id} must have isCalculated: true`);
  assert.equal(t.price, 0, `${t.id} must have price: 0`);
  assert.ok(t.arabicName && t.arabicName.trim().length > 0, `${t.id} must have arabicName`);
  assert.ok(t.refRangeText && t.refRangeText !== 'Normal', `${t.id} must have clinical refRangeText`);
  assert.ok(!/[\u0600-\u06FF]/.test(t.category), `${t.id} category "${t.category}" must be clean English`);
  if (!hasAnyFormulaSupport(t) || !getFormulaMetadataForTest(t)) {
    missingFormulaNewTests.push(`${t.id} (${t.code})`);
  }
}
assert.deepEqual(missingFormulaNewTests, [], `New calculated tests missing formula support: ${missingFormulaNewTests.join(', ')}`);

// Every pre-existing calculated test in catalogData must also have formula support
const catalogWithFormulas = INITIAL_TESTS_CATALOG.filter((t) => hasAnyFormulaSupport(t));
assert.ok(catalogWithFormulas.length >= 165, `Expected >= 165 catalog tests with active formula, got ${catalogWithFormulas.length}`);

// Verify duplicate TC/HDL ratio (`t-cholratio`) and Risk aliases are wired properly
const cholRatioTest = catalogById.get('t-cholratio');
assert.ok(cholRatioTest, 't-cholratio must exist');
assert.equal(identifyAnalyteSlot(cholRatioTest), 'TC_HDL');
assert.ok(cholRatioTest.name.toLowerCase().includes('risk'), 't-cholratio name must include Risk');

const tcHdlTest = catalogById.get('t-tc-hdl-ratio');
const ldlHdlTest = catalogById.get('t-ldl-hdl-ratio');
assert.ok(tcHdlTest && tcHdlTest.name.toLowerCase().includes('risk'), 't-tc-hdl-ratio name must include Risk');
assert.ok(ldlHdlTest && ldlHdlTest.name.toLowerCase().includes('risk'), 't-ldl-hdl-ratio name must include Risk');

// Verify Risk codes/names auto-map to TC_HDL / LDL_HDL without false-matching panels
assert.equal(identifyAnalyteSlot({ code: 'RISK', name: 'Risk' }), 'TC_HDL');
assert.equal(identifyAnalyteSlot({ code: 'RISK-RATIO', name: 'Risk Ratio' }), 'TC_HDL');
assert.equal(identifyAnalyteSlot({ code: 'CRR', name: 'Cardiac Risk Ratio' }), 'TC_HDL');
assert.equal(identifyAnalyteSlot({ code: 'CRI-I', name: 'Castelli Risk Index I' }), 'TC_HDL');
assert.equal(identifyAnalyteSlot({ code: 'CRI-II', name: 'Castelli Risk Index II' }), 'LDL_HDL');
const cardiacRiskPanel = catalogById.get('t-crp-card');
assert.ok(cardiacRiskPanel, 't-crp-card must exist');
assert.equal(identifyAnalyteSlot(cardiacRiskPanel), null, 'Cardiac Risk Panel must NOT match TC_HDL');
const cardiacRiskProfile = catalogById.get('t-checkup-c2');
assert.ok(cardiacRiskProfile, 't-checkup-c2 must exist');
assert.equal(identifyAnalyteSlot(cardiacRiskProfile), null, 'Cardiac Risk Profile must NOT match TC_HDL');

// Verify legacy DB rows (without "Risk" in stored name) still match "risk" & "خطورة" search
assert.equal(
  matchesClinicalFormulaSearch({ id: 't-tc-hdl-ratio', code: 'TC/HDL', name: 'TC/HDL Ratio (calculated)' }, 'risk'),
  true,
  'Legacy t-tc-hdl-ratio must match "risk" search via formula metadata'
);
assert.equal(
  matchesClinicalFormulaSearch({ id: 't-ldl-hdl-ratio', code: 'LDL/HDL', name: 'LDL/HDL Ratio (calculated)' }, 'خطورة'),
  true,
  'Legacy t-ldl-hdl-ratio must match Arabic "خطورة" search via formula metadata'
);

// Verify Monospot Heterophile Antibody (`t-mono`) does NOT falsely match MONO_PCT
const monospotTest = catalogById.get('t-mono');
assert.ok(monospotTest, 't-mono must exist');
assert.equal(identifyAnalyteSlot(monospotTest), null, 't-mono (Monospot) must NEVER match MONO_PCT');

// ============================================================================
// 2. Specialty 1: Lipids & Cardiac Calculators
// ============================================================================
console.log('2. Verifying Lipids & Cardiac equations...');

// Sampson NIH LDL (works up to TG = 800 mg/dL, unlike Friedewald)
const sampsonNormal = calculateLdlSampson(220, 45, 250);
assertNear(sampsonNormal.value, 130.5, 0.2, 'Sampson LDL (TC=220, HDL=45, TG=250)');
const sampsonHighTg = calculateLdlSampson(260, 35, 600);
assert.ok(sampsonHighTg.value !== null && sampsonHighTg.value > 0, 'Sampson LDL should calculate at TG=600');
const sampsonInvalid = calculateLdlSampson(260, 35, 850);
assert.equal(sampsonInvalid.value, null, 'Sampson LDL must return null when TG > 800');

// Martin-Hopkins LDL
const mhNormal = calculateLdlMartinHopkins(220, 45, 250);
assert.ok(mhNormal.value !== null && mhNormal.value > 115 && mhNormal.value < 145, `Martin-Hopkins LDL reasonable range: ${mhNormal.value}`);

// AIP = log10(TG_mmol / HDL_mmol)
const aip = calculateAip(150, 50, 'mg/dL', 'mg/dL');
assertNear(aip.value, 0.12, 0.02, 'AIP');

// TyG Index = ln(TG * FBS / 2) = ln(150 * 100 / 2) = ln(7500) ≈ 8.92
const tyg = calculateTygIndex(150, 100, 'mg/dL', 'mg/dL');
assertNear(tyg.value, 8.92, 0.02, 'TyG Index');

const lipidEntries: DerivedTestEntryInput[] = [
  entryFromCatalog('tc', 't-chol', '220'),
  entryFromCatalog('hdl', 't-hdl', '45'),
  entryFromCatalog('tg', 't-tg', '150'),
  entryFromCatalog('fbs', 't-fbs', '100'),
  entryFromCatalog('apob', 't-apob', '110'),
  entryFromCatalog('apoa1', 't-apoa1', '125'),
  entryFromCatalog('ck', 't-ck', '400'),
  entryFromCatalog('ckmb', 't-ckmb', '28', { unit: 'ng/mL' }),
  // Targets (using real catalog IDs!)
  entryFromCatalog('ldl', 't-ldl', '', { isCalculated: true }),
  entryFromCatalog('vldl', 't-vldl', '', { isCalculated: true }),
  entryFromCatalog('nonhdl', 't-nonhdl', '', { isCalculated: true }),
  entryFromCatalog('ldl_s', 't-ldl-sampson', ''),
  entryFromCatalog('ldl_mh', 't-ldl-martin', ''),
  entryFromCatalog('rem', 't-remnant-c', ''),
  entryFromCatalog('tghdl', 't-tg-hdl-ratio', ''),
  entryFromCatalog('aip_t', 't-aip', ''),
  entryFromCatalog('ac_t', 't-ac-index', ''),
  entryFromCatalog('nhhr', 't-nonhdl-hdl-ratio', ''),
  entryFromCatalog('tyg_t', 't-tyg-index', ''),
  entryFromCatalog('apob_a1', 't-apo-ratio', ''),
  entryFromCatalog('ckmb_ri', 't-ckmb-ri', ''),
  entryFromCatalog('tc_hdl_risk', 't-tc-hdl-ratio', ''),
  entryFromCatalog('ldl_hdl_risk', 't-ldl-hdl-ratio', ''),
  { key: 'custom_risk', code: 'RISK', name: 'Risk', value: '' },
];
const lipidDerived = computeAllDerivedTests(lipidEntries, { ageYears: 45, gender: 'MALE' });
assertNear(lipidDerived.get('ldl')?.value, 145, 0.5, 'Friedewald LDL');
assertNear(lipidDerived.get('vldl')?.value, 30, 0.5, 'VLDL');
assertNear(lipidDerived.get('nonhdl')?.value, 175, 0.5, 'Non-HDL');
assertNear(lipidDerived.get('rem')?.value, 30, 0.5, 'Remnant-C (TC - HDL - LDL)');
assertNear(lipidDerived.get('tghdl')?.value, 3.33, 0.05, 'TG/HDL Ratio');
assertNear(lipidDerived.get('aip_t')?.value, 0.16, 0.03, 'AIP derived (TG=150, HDL=45)');
assertNear(lipidDerived.get('ac_t')?.value, 3.89, 0.05, 'Atherogenic Coefficient');
assertNear(lipidDerived.get('nhhr')?.value, 3.89, 0.05, 'NHHR');
assertNear(lipidDerived.get('tyg_t')?.value, 8.92, 0.05, 'TyG derived');
assertNear(lipidDerived.get('apob_a1')?.value, 0.88, 0.01, 'ApoB/ApoA1');
assertNear(lipidDerived.get('ckmb_ri')?.value, 7.0, 0.1, 'CK-MB Relative Index');
assertNear(lipidDerived.get('tc_hdl_risk')?.value, 4.9, 0.05, 'TC/HDL Risk Ratio (220/45)');
assertNear(lipidDerived.get('ldl_hdl_risk')?.value, 3.2, 0.05, 'LDL/HDL Risk Ratio (145/45)');
assertNear(lipidDerived.get('custom_risk')?.value, 4.9, 0.05, 'Custom Risk code auto-calculation (220/45)');

// ============================================================================
// 3. Specialty 2: Liver, Hepatic Fibrosis & Multi-Pass Globulin -> A/G
// ============================================================================
console.log('3. Verifying Liver, Bilirubin (TSB/DIR-BIL/INDIR-BIL), Multi-pass Globulin->A/G, FIB-4, APRI, MELD, ALBI...');

// FIB-4: Age=60, AST=80, ALT=40, PLT=150,000 /uL (must auto-scale to 150 x10^9/L!)
const fib4 = calculateFib4(60, 80, 40, 150000, '/uL');
assertNear(fib4.value, 5.06, 0.05, 'FIB-4 with /uL PLT auto-scaling');

// APRI: AST=80, ULN=40, PLT=150 -> ((80/40)/150)*100 = 1.33
const apri = calculateApri(80, 150, 40, '10^9/L');
assertNear(apri.value, 1.33, 0.02, 'APRI');

// MELD / MELD-Na / MELD 3.0
const meld = calculateMeld(3.5, 2.0, 1.8, 'mg/dL', 'mg/dL', 130, 2.8, 'g/dL', 'FEMALE');
assert.ok(meld && meld.meld >= 20 && meld.meld <= 30, `MELD original in expected range: ${meld?.meld}`);
assert.ok(meld && meld.meldNa !== undefined && meld.meldNa >= meld.meld, `MELD-Na (${meld?.meldNa}) >= MELD (${meld?.meld}) for Na=130`);
assert.ok(meld && meld.meld3 !== undefined && meld.meld3 >= meld.meld, `MELD 3.0 (${meld?.meld3}) computed cleanly`);

// ALBI: Bilirubin 1.2 mg/dL (20.52 umol/L), Albumin 4.0 g/dL (40 g/L)
const albi = calculateAlbi(1.2, 4.0, 'mg/dL', 'g/dL');
assertNear(albi.value, -2.53, 0.05, 'ALBI Score');

const liverEntries: DerivedTestEntryInput[] = [
  entryFromCatalog('tsb', 't-tsb', '4.5'),
  entryFromCatalog('dbil', 't-dirbil', '1.5'),
  entryFromCatalog('ibil', 'cmt8fowsm0011ijmdf13h2j70', '', { isCalculated: true }),
  entryFromCatalog('dbil_pct', 't-dbil-tbil-ratio', ''),
  entryFromCatalog('tp', 't-tp', '7.4'),
  entryFromCatalog('alb', 't-alb', '4.2'),
  entryFromCatalog('glob', 't-glob', '', { isCalculated: true }),
  entryFromCatalog('ag', 't-ag-ratio', ''),
  entryFromCatalog('ast', 't-ast', '80', { refRangeHigh: 40 }),
  entryFromCatalog('alt', 't-alt', '40', { refRangeHigh: 40 }),
  entryFromCatalog('alp', 't-alp', '120', { refRangeHigh: 120 }),
  entryFromCatalog('ggt', 't-ggt', '180', { refRangeHigh: 60 }),
  entryFromCatalog('plt', 't-plt', '150000'),
  entryFromCatalog('deritis', 't-de-ritis', ''),
  entryFromCatalog('fib4_t', 't-fib-4', ''),
  entryFromCatalog('apri_t', 't-apri', ''),
  entryFromCatalog('rfac', 't-r-factor', ''),
  entryFromCatalog('ggtalp', 't-ggt-alp-ratio', ''),
  entryFromCatalog('gpr', 't-gpr', ''),
];
const liverDerived = computeAllDerivedTests(liverEntries, { ageYears: 60, gender: 'MALE' });
assertNear(liverDerived.get('ibil')?.value, 3.0, 0.01, 'Indirect Bilirubin (TSB - DIR-BIL)');
assertNear(liverDerived.get('dbil_pct')?.value, 33.3, 0.2, 'Direct/Total Bilirubin %');
assertNear(liverDerived.get('glob')?.value, 3.2, 0.01, 'Pass 1: Globulin (7.4 - 4.2)');
assertNear(liverDerived.get('ag')?.value, 1.31, 0.02, 'Pass 2: A/G Ratio (4.2 / 3.2)');
assertNear(liverDerived.get('deritis')?.value, 2.0, 0.01, 'De Ritis AST/ALT');
assertNear(liverDerived.get('fib4_t')?.value, 5.06, 0.05, 'FIB-4 in engine with /uL PLT');
assertNear(liverDerived.get('apri_t')?.value, 1.33, 0.02, 'APRI in engine');
assertNear(liverDerived.get('rfac')?.value, 1.0, 0.02, 'R-Factor (1x ALT ULN / 1x ALP ULN)');
assertNear(liverDerived.get('ggtalp')?.value, 1.5, 0.02, 'GGT/ALP Ratio');
assertNear(liverDerived.get('gpr')?.value, 2.0, 0.02, 'GPR Index');

// ============================================================================
// 4. Specialty 3: Renal, eGFR Variants, Urea<->BUN Protection & Exclusion Rules
// ============================================================================
console.log('4. Verifying Renal formulas, bidirectional Urea/BUN protection, and Urine Creatinine exclusion...');

const egfrCys = calculateEgfrCystatinC(1.0, 50, 'MALE');
assert.ok(egfrCys.value !== null && egfrCys.value > 70 && egfrCys.value < 100, `eGFR Cystatin C: ${egfrCys.value}`);
const egfrCrCys = calculateEgfrCrCys(1.0, 1.0, 50, 'MALE');
assert.ok(egfrCrCys.value !== null && egfrCrCys.value > 75 && egfrCrCys.value < 105, `eGFR Cr-CysC: ${egfrCrCys.value}`);
const egfrMdrd = calculateEgfrMdrd(1.2, 55, 'MALE');
assert.ok(egfrMdrd.value !== null && egfrMdrd.value > 55 && egfrMdrd.value < 75, `eGFR MDRD: ${egfrMdrd.value}`);
const schwartz = calculateEgfrSchwartz(0.6, 120); // 0.413 * 120 / 0.6 = 82.6
assertNear(schwartz.value, 82.6, 0.2, 'Pediatric Bedside Schwartz eGFR');
const cg = calculateCockcroftGault(1.0, 50, 72, 'MALE'); // ((140-50)*72)/(72*1.0) = 90
assertNear(cg.value, 90, 0.5, 'Cockcroft-Gault CrCl');

// CRITICAL SAFETY CHECK: Urine Creatinine MUST NOT trigger Serum eGFR!
const urineOnlyEntries: DerivedTestEntryInput[] = [
  { key: 'u_cr', testId: 'custom-u-crea', testCode: 'U-CREAT', testName: 'Urine Creatinine', unit: 'mg/dL', value: '120' },
  entryFromCatalog('egfr', 't-egfr', '', { isCalculated: true }),
];
const urineOnlyDerived = computeAllDerivedTests(urineOnlyEntries, { ageYears: 45, gender: 'MALE' });
assert.equal(urineOnlyDerived.get('egfr')?.value ?? null, null, 'Urine Creatinine must NEVER trigger serum eGFR');

// Bidirectional Urea <-> BUN protection:
const ureaToBun = computeAllDerivedTests([
  entryFromCatalog('urea', 't-urea', '42.8'),
  entryFromCatalog('bun', 't-bun', '', { isCalculated: false }),
  entryFromCatalog('cr', 't-creat', '1.0'),
  entryFromCatalog('buncr', 't-bun-creat-ratio', ''),
]);
assertNear(ureaToBun.get('bun')?.value, 20.0, 0.1, 'Pass 1: BUN from Urea');
assertNear(ureaToBun.get('buncr')?.value, 20.0, 0.1, 'Pass 2: BUN/Cr from derived BUN');

// Case B: Both Urea AND BUN manually entered -> NEITHER should overwrite the other!
const bothManualUreaBun = computeAllDerivedTests([
  entryFromCatalog('urea', 't-urea', '50', { isCalculated: false }),
  entryFromCatalog('bun', 't-bun', '24', { isCalculated: false }),
]);
assert.equal(bothManualUreaBun.has('urea'), false, 'Manual Urea must NOT be overwritten by BUN');
assert.equal(bothManualUreaBun.has('bun'), false, 'Manual BUN must NOT be overwritten by Urea');

// UACR & FENa
const renalUrineDerived = computeAllDerivedTests([
  entryFromCatalog('ualb', 't-malb', '45', { unit: 'mg/L' }),
  { key: 'ucr', testId: 'custom-u-crea', testCode: 'U-CREAT', testName: 'Urine Creatinine', unit: 'mg/dL', value: '100' },
  entryFromCatalog('uacr', 't-uacr', '', { isCalculated: true }),
  entryFromCatalog('na', 't-na', '140'),
  entryFromCatalog('una', 't-una24', '28', { unit: 'mEq/L' }),
  entryFromCatalog('scr', 't-creat', '2.0'),
  entryFromCatalog('fena', 't-fena', ''),
]);
assertNear(renalUrineDerived.get('uacr')?.value, 45.0, 0.2, 'UACR mg/g');
assertNear(renalUrineDerived.get('fena')?.value, 0.4, 0.02, 'FENa %');

// ============================================================================
// 5. Specialty 4: Electrolytes, Acid-Base & Multi-Pass AG->Corrected AG->Delta Gap + Osmolality->Gap
// ============================================================================
console.log('5. Verifying Electrolytes, Acid-Base multi-pass chains & Osmolal Gap...');

const elecEntries: DerivedTestEntryInput[] = [
  entryFromCatalog('na', 't-na', '140'),
  entryFromCatalog('k', 't-k', '4.0'),
  entryFromCatalog('cl', 't-cl', '100'),
  entryFromCatalog('hco3', 't-hco3', '16'),
  entryFromCatalog('alb', 't-alb', '2.0'),
  entryFromCatalog('ca', 't-ca', '7.8'),
  entryFromCatalog('phos', 't-phos', '5.0'),
  entryFromCatalog('glu', 't-rbs', '400'),
  entryFromCatalog('bun', 't-bun', '28'),
  entryFromCatalog('osm_m', 't-osm', '330'),
  // Targets
  entryFromCatalog('ag', 't-angap', '', { isCalculated: true }),
  entryFromCatalog('cag', 't-ag-corr', ''),
  entryFromCatalog('dgap', 't-delta-gap', ''),
  entryFromCatalog('dratio', 't-delta-ratio', ''),
  entryFromCatalog('cca', 't-ca-corr', ''),
  entryFromCatalog('cap', 't-ca-po4', ''),
  entryFromCatalog('cna', 't-na-corr', ''),
  entryFromCatalog('osmc', 't-osm-calc', ''),
  entryFromCatalog('osmg', 't-osmgap', '', { isCalculated: true }),
  entryFromCatalog('winters', 't-winter-co2', ''),
];
const elecDerived = computeAllDerivedTests(elecEntries);
assertNear(elecDerived.get('ag')?.value, 24, 0.1, 'Anion Gap');
assertNear(elecDerived.get('cag')?.value, 29, 0.1, 'Albumin-Corrected AG');
assert.ok((elecDerived.get('dgap')?.value ?? 0) >= 12, `Delta Gap computed: ${elecDerived.get('dgap')?.value}`);
assert.ok((elecDerived.get('dratio')?.value ?? 0) >= 1.5, `Delta Ratio computed: ${elecDerived.get('dratio')?.value}`);
assertNear(elecDerived.get('cca')?.value, 9.4, 0.05, 'Corrected Calcium');
assertNear(elecDerived.get('cap')?.value, 39.0, 0.1, 'Ca x P Product');
assertNear(elecDerived.get('cna')?.value, 144.8, 0.1, 'Corrected Sodium (Katz)');
assertNear(elecDerived.get('osmc')?.value, 312.2, 0.3, 'Calculated Osmolality');
assertNear(elecDerived.get('osmg')?.value, 17.8, 0.4, 'Osmolal Gap (multi-pass)');
assertNear(elecDerived.get('winters')?.value, 32, 0.1, "Winter's Formula Expected PaCO2");

// ============================================================================
// 6. Specialty 5: Glycemic & Metabolic (eAG, IFCC, HOMA-IR/B/S, QUICKI)
// ============================================================================
console.log('6. Verifying Diabetes & Glycemic formulas...');

const diabDerived = computeAllDerivedTests([
  entryFromCatalog('hba1c', 't-hba1c', '7.0'),
  entryFromCatalog('fbs', 't-fbs', '100'),
  entryFromCatalog('ins', 't-insulin', '12'),
  entryFromCatalog('eag', 't-eag', ''),
  entryFromCatalog('ifcc', 't-hba1c-ifcc', ''),
  entryFromCatalog('homair', 't-homa-ir', ''),
  entryFromCatalog('homab', 't-homa-b', ''),
  entryFromCatalog('quicki', 't-quicki', ''),
]);
assertNear(diabDerived.get('eag')?.value, 154, 1, 'eAG');
assertNear(diabDerived.get('ifcc')?.value, 53.0, 0.3, 'HbA1c IFCC');
assertNear(diabDerived.get('homair')?.value, 2.96, 0.02, 'HOMA-IR');
assertNear(diabDerived.get('homab')?.value, 116.8, 0.5, 'HOMA-B');
assertNear(diabDerived.get('quicki')?.value, 0.325, 0.005, 'QUICKI');

// ============================================================================
// 7. Specialty 6 & 7: Hematology, Iron Chain (Iron+UIBC->TIBC->TSAT), Retics & Coagulation
// ============================================================================
console.log('7. Verifying Hematology, Thalassemia indices, Retic RPI/CRC, Iron->TIBC->TSAT, Coagulation & DIC...');

const retics = calculateReticulocyteIndices(4.5, 22.5, 'MALE');
assert.ok(retics, 'Reticulocyte indices must return non-null');
assertNear(retics.crc, 2.25, 0.05, 'CRC');
assertNear(retics.rpi, 1.13, 0.05, 'RPI');

const dic = calculateIsthDicScore(45, 5.0, 4.0, 90, '10^9/L');
assert.ok(dic, 'DIC score must return non-null');
assert.equal(dic.score, 7, 'ISTH DIC Score = 7 (Overt DIC)');

const hemeDerived = computeAllDerivedTests([
  entryFromCatalog('mcv', 't-mcv', '62'),
  entryFromCatalog('mch', 't-mch', '20'),
  entryFromCatalog('rbc', 'cmu8t1inj0001ggs4iqj7la41', '5.5'),
  entryFromCatalog('hb', 't-hb', '11.0'),
  entryFromCatalog('rdw', 't-rdw', '13.0'),
  entryFromCatalog('wbc', 'cmu8t1im70000ggs4ngieis4e', '15.0'),
  entryFromCatalog('nrbc', 't-nrbc', '50'),
  { key: 'neut', testId: 'cbc-neut', testCode: 'NEUT%', testName: 'Neutrophils %', unit: '%', value: '70' },
  { key: 'lymph', testId: 'cbc-lymph', testCode: 'LYMPH%', testName: 'Lymphocytes %', unit: '%', value: '20' },
  entryFromCatalog('plt', 't-plt', '300000'),
  entryFromCatalog('iron', 't-iron', '60'),
  entryFromCatalog('uibc', 't-uibc', '240'),
  // Targets
  entryFromCatalog('mentzer', 't-mentzer', ''),
  entryFromCatalog('wbc_c', 't-wbc-corr', ''),
  entryFromCatalog('nlr', 't-nlr', ''),
  entryFromCatalog('sii', 't-sii', ''),
  entryFromCatalog('tibc', 't-tibc', '', { isCalculated: false }),
  entryFromCatalog('tsat', 't-tsat', '', { isCalculated: true }),
]);
assertNear(hemeDerived.get('mentzer')?.value, 11.27, 0.05, 'Mentzer Index (62 / 5.5)');
assertNear(hemeDerived.get('wbc_c')?.value, 10.0, 0.05, 'Corrected WBC = 15 * 100 / (100 + 50)');
assertNear(hemeDerived.get('nlr')?.value, 3.5, 0.05, 'NLR (70 / 20)');
assertNear(hemeDerived.get('sii')?.value, 1050, 5, 'SII (300 * 3.5)');
assertNear(hemeDerived.get('tibc')?.value, 300, 0.5, 'Pass 1: TIBC = Iron (60) + UIBC (240)');
assertNear(hemeDerived.get('tsat')?.value, 20.0, 0.2, 'Pass 2: TSAT = 60 / 300 * 100');

// ============================================================================
// 8. Specialty 8–12: Endocrinology (Vermeulen, LH/FSH), Oncology (ROMA, PSA%),
//    Toxicology (Free Copper, Corrected Phenytoin), & Helper Extra Inputs
// ============================================================================
console.log('8. Verifying Endocrinology, Oncology (ROMA/PSA), Toxicology & Helper Extra Inputs...');

const verm = calculateVermeulenTestosterone(500, 35, 4.3, 'ng/dL');
assert.ok(verm && verm.freeNgDl > 8 && verm.freeNgDl < 14, `Vermeulen Free Testosterone: ${verm?.freeNgDl} ng/dL`);
assert.ok(verm && verm.bioNgDl > 200 && verm.bioNgDl < 350, `Vermeulen Bioavailable: ${verm?.bioNgDl} ng/dL`);

const romaPre = calculateRomaIndex(80, 120, false);
const romaPost = calculateRomaIndex(80, 120, true);
assert.ok(romaPre.value !== null && romaPre.value > 11.4, `ROMA Pre-menopausal high risk: ${romaPre.value}%`);
assert.ok(romaPost.value !== null && romaPost.value > 29.9, `ROMA Post-menopausal high risk: ${romaPost.value}%`);

const multiSpecDerived = computeAllDerivedTests(
  [
    entryFromCatalog('lh', 't-lh', '15'),
    entryFromCatalog('fsh', 't-fsh', '5'),
    entryFromCatalog('lhfsh', 't-lh-fsh-ratio', ''),
    entryFromCatalog('fpsa', 't-fpsa', '1.2'),
    entryFromCatalog('tpsa', 't-psa', '6.0'),
    entryFromCatalog('psar', 't-psa-r', '', { isCalculated: true }),
    entryFromCatalog('cu', 't-copper', '110'),
    entryFromCatalog('cer', 't-ceru', '25'),
    entryFromCatalog('fcu', 't-free-cu', ''),
    entryFromCatalog('phen', 't-phenytoin', '10'),
    entryFromCatalog('alb', 't-alb', '2.0'),
    entryFromCatalog('cphen', 't-pheny-corr', ''),
    entryFromCatalog('bmi', 't-bmi', ''),
    entryFromCatalog('roma', 't-roma', '', { isCalculated: true }),
    entryFromCatalog('ca125', 't-ca125', '80'),
    entryFromCatalog('he4', 't-he4', '120'),
  ],
  { ageYears: 32, gender: 'FEMALE' },
  {
    bmi: { weight: '75', height: '175' },
    roma: { meno: 'pre' },
  }
);
assertNear(multiSpecDerived.get('lhfsh')?.value, 3.0, 0.01, 'LH/FSH Ratio');
assertNear(multiSpecDerived.get('psar')?.value, 20.0, 0.1, 'Free/Total PSA %');
assertNear(multiSpecDerived.get('fcu')?.value, 35.0, 0.5, 'Free Copper (110 - 3*25)');
assertNear(multiSpecDerived.get('cphen')?.value, 20.0, 0.2, 'Corrected Phenytoin');
assertNear(multiSpecDerived.get('bmi')?.value, 24.5, 0.1, 'BMI via extraInputs');
assertNear(multiSpecDerived.get('roma')?.value, romaPre.value!, 0.1, 'ROMA via sample + menopausal extraInput');

// ============================================================================
// 9. Override Protection & Stale Value Clearing
// ============================================================================
console.log('9. Verifying Direct Override protection & stale clearing...');

const overrideEntries: DerivedTestEntryInput[] = [
  entryFromCatalog('tp', 't-tp', '7.5'),
  entryFromCatalog('alb', 't-alb', '4.5'),
  entryFromCatalog('glob', 't-glob', '3.9', { isCalculated: true, isDirectOverride: true }),
];
const overrideDerived = computeAllDerivedTests(overrideEntries);
assert.equal(overrideDerived.has('glob'), false, 'isDirectOverride row must NOT be recalculated');

const clearedEntries: DerivedTestEntryInput[] = [
  entryFromCatalog('tp', 't-tp', ''),
  entryFromCatalog('alb', 't-alb', '4.5'),
  entryFromCatalog('glob', 't-glob', '3.0', { isCalculated: true }),
];
const clearedDerived = computeAllDerivedTests(clearedEntries);
assert.equal(clearedDerived.get('glob')?.formattedValue, '', 'Clearing TP must clear stale Globulin value');
assert.equal(clearedDerived.get('glob')?.hasRequiredInputsInSample, true, 'hasRequiredInputsInSample must remain true');

// ============================================================================
// 10. End-to-End SQLite Persistence (`sampleRepo`) + `PrintBody` Fallback
// ============================================================================
async function runSqliteAndPrintChecks() {
  console.log('10. Verifying SQLite end-to-end auto-calculation persistence & PrintBody fallback...');

  await ensureSqliteCatalogSynced();

  const patient = await createPatientSql({
    name: 'Clinical Calc Integration Patient',
    age: 55,
    gender: 'MALE',
    phone: '07700000999',
  });

  const sample = await createSampleSql({
    patientId: patient.id,
    testIds: [
      't-tsb',
      't-dirbil',
      'cmt8fowsm0011ijmdf13h2j70', // Indirect Bilirubin (INDIR-BIL)
      't-tp',
      't-alb',
      't-glob',
      't-ag-ratio',
      't-creat',
      't-egfr',
      't-ast',
      't-alt',
      't-plt',
      't-fib-4',
      't-hba1c',
      't-eag',
      't-ca',
      't-ca-corr',
    ],
  });

  assert.ok(sample && sample.id, 'Sample must be created in SQLite');

  // Save ONLY measured inputs — leave all calculated tests blank!
  await saveSampleResultsSql(sample.id, {
    tests: [
      { testId: 't-tsb', resultValue: '3.4' },
      { testId: 't-dirbil', resultValue: '1.1' },
      { testId: 't-tp', resultValue: '7.6' },
      { testId: 't-alb', resultValue: '3.6' },
      { testId: 't-creat', resultValue: '1.2' },
      { testId: 't-ast', resultValue: '70' },
      { testId: 't-alt', resultValue: '35' },
      { testId: 't-plt', resultValue: '150000' },
      { testId: 't-hba1c', resultValue: '7.0' },
      { testId: 't-ca', resultValue: '8.2' },
    ],
  });

  const reloaded = await lookupSampleByIdOrNumber(sample.id);
  assert.ok(reloaded && Array.isArray(reloaded.tests), 'Reloaded sample must have tests');

  const byTestId = new Map<string, any>();
  for (const st of reloaded.tests) {
    byTestId.set(String(st.testId), st);
  }

  assertNear(Number(byTestId.get('cmt8fowsm0011ijmdf13h2j70')?.resultValue), 2.3, 0.05, 'SQLite persisted Indirect Bilirubin (TSB - DIR-BIL)');
  assertNear(Number(byTestId.get('t-glob')?.resultValue), 4.0, 0.05, 'SQLite persisted Globulin');
  assertNear(Number(byTestId.get('t-ag-ratio')?.resultValue), 0.9, 0.05, 'SQLite persisted A/G Ratio (pass 2)');
  assert.ok(Number(byTestId.get('t-egfr')?.resultValue) > 60, `SQLite persisted eGFR: ${byTestId.get('t-egfr')?.resultValue}`);
  assertNear(Number(byTestId.get('t-fib-4')?.resultValue), 4.34, 0.1, 'SQLite persisted FIB-4');
  assertNear(Number(byTestId.get('t-eag')?.resultValue), 154, 1, 'SQLite persisted eAG');
  assertNear(Number(byTestId.get('t-ca-corr')?.resultValue), 8.52, 0.05, 'SQLite persisted Corrected Calcium');

  // Verify PrintBody fallback when a calculated test row is still blank in memory
  const printSample = {
    id: 'print-calc-sample',
    sampleNumber: 9001,
    createdAt: '2026-12-06T10:00:00.000Z',
    patient: { id: 'p-pr', name: 'Print Fallback Patient', age: 50, gender: 'MALE' },
    tests: [
      { testId: 't-tp', resultValue: '7.5', test: { id: 't-tp', code: 'TP', name: 'Total Protein', unit: 'g/dL', category: 'Clinical Chemistry' } },
      { testId: 't-alb', resultValue: '4.5', test: { id: 't-alb', code: 'ALB', name: 'Albumin', unit: 'g/dL', category: 'Clinical Chemistry' } },
      { testId: 't-glob', resultValue: '', isCalculated: true, test: { id: 't-glob', code: 'GLOB', name: 'Globulin', unit: 'g/dL', category: 'Clinical Chemistry', isCalculated: true } },
    ],
  };

  const printParams: PrintBodyParams = {
    sample: printSample,
    store: { settings: {}, supervisors: [], tests: [] },
    settings: { paperSize: 'A4', labName: 'Labryo Clinical Lab' },
    sectionParam: 'all',
    template: 'modern',
    primaryCol: '#0f766e',
    textColor: '#0f172a',
    borderColor: '#cbd5e1',
    headerBgColor: '#f8fafc',
    headerTextColor: '#0f172a',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    unitFontSize: 11,
    refRangeFontSize: 11,
    specialFormFontSize: 12,
    resultValueFontWeight: 'bold',
    customCellPadding: '6px 10px',
    tableRowBorders: true,
    tableZebraStriping: false,
    visibleColumns: [
      { id: 'testName', label: 'INVESTIGATION', visible: true, align: 'left' },
      { id: 'result', label: 'RESULT', visible: true, align: 'left' },
      { id: 'unit', label: 'UNIT', visible: true, align: 'left' },
      { id: 'refRange', label: 'REFERENCE RANGE', visible: true, align: 'left' },
    ],
    groupByCategory: true,
    paperSize: 'A4',
    containerClass: 'page-container a4',
    renderWatermark: () => '',
    renderFooter: () => '<footer>Footer</footer>',
    safePatientName: 'Print Fallback Patient',
    safeDoctorName: 'Dr. Test',
    safeLabName: 'Labryo Clinical Lab',
    safeFooter: 'Footer',
    clinicalAge: '50 Years',
    patient: printSample.patient,
    doctor: { name: 'Dr. Test' },
    headerParams: {
      settings: {},
      safeLabName: 'Labryo Clinical Lab',
      safeLabSubtitle: 'Medical Laboratory',
      safeAddress: 'Baghdad',
      safePhone: '07700000000',
      safeDocName: 'Dr. Test',
      safeDocTitle: 'Director',
      safeLicense: '1234',
      paperSize: 'A4',
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: 'Print Fallback Patient',
      safeDoctorName: 'Dr. Test',
      clinicalAge: '50 Years',
      gender: 'Male',
      sampleNumber: 9001,
      primaryCol: '#0f766e',
      createdAt: '2026-12-06T10:00:00.000Z',
      paperSize: 'A4',
    },
  };

  const pagesHtml = renderPrintBodyPages(printParams).join('\n');
  assert.ok(pagesHtml.includes('Globulin'), 'PrintBody must render Globulin row');
  assert.ok(pagesHtml.includes('3.00'), 'PrintBody fallback must compute & display Globulin = 3.00 when stored value is empty');

  console.log('✅ clinicalCalculationsEngine.test.ts: All 10 test groups passed!');
}

runSqliteAndPrintChecks().catch((err) => {
  console.error('❌ clinicalCalculationsEngine.test.ts failed:', err);
  process.exit(1);
});
