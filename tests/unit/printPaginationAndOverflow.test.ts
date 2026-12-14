import assert from 'node:assert/strict';
import {
  computeGeneralPageMaxWeight,
  computeGeneralSectionHeaderWeights,
  computeGeneralTestRowWeight,
  parseVerticalPaddingPx,
  renderPrintBodyPages,
  type PrintBodyParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/index';

console.log('🧪 Starting Print Pagination, Overflow & Result Wrapping Regression Tests...');

// 1. Vertical padding parser must never confuse "11px 14px" (RELAXED) with "4px 8px" (COMPACT)
{
  assert.equal(parseVerticalPaddingPx('4px 8px'), 4);
  assert.equal(parseVerticalPaddingPx('5px 8px'), 5);
  assert.equal(parseVerticalPaddingPx('7px 10px'), 7);
  assert.equal(parseVerticalPaddingPx('9px 12px'), 9);
  assert.equal(parseVerticalPaddingPx('11px 14px'), 11);
  assert.equal(parseVerticalPaddingPx(undefined), 7);
  console.log('  ✅ 1. parseVerticalPaddingPx extracts first (vertical) px accurately');
}

// 2. Page weight budget must stay Chromium-calibrated, monotonic, and immune to preprinted double-counting
{
  const compactA4 = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '4px 8px',
    tableRowSpacing: 'COMPACT',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    refRangeFontSize: 11,
  });
  const comfortableA4 = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '7px 10px',
    tableRowSpacing: 'COMFORTABLE',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    refRangeFontSize: 11,
  });
  const relaxedMediumA4 = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    refRangeFontSize: 11,
  });
  const relaxedLargeA4 = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
  });
  const relaxedLargeAmendedA4 = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
    hasAmendedBanner: true,
  });
  const relaxedLargeModFtrMultiA4 = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
    hasModernFooterOwner: true,
    hasModernFooterContact: true,
  });
  const relaxedLargeModFtrSingleA4 = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
    hasModernFooterOwner: true,
    hasModernFooterContact: true,
    includePageBadge: false,
  });
  const preprinted35_25 = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
    topMarginMm: 35,
    bottomMarginMm: 25,
    isPreprinted: true,
  });
  const preprintedWithIgnoredDigitalHeaderParams = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
    topMarginMm: 35,
    bottomMarginMm: 25,
    isPreprinted: true,
    headerPaddingY: 26,
    supervisorsInHeaderCount: 3,
    logoWidthMm: 36,
  });
  const letterheadBg35_25 = computeGeneralPageMaxWeight({
    isA5: false,
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
    topMarginMm: 35,
    bottomMarginMm: 25,
    hasLetterheadBg: true,
    headerPaddingY: 26,
    supervisorsInHeaderCount: 3,
    logoWidthMm: 36,
  });

  assert.equal(compactA4, 24.21);
  assert.equal(comfortableA4, 19.46);
  assert.equal(relaxedMediumA4, 15.34, 'RELAXED (11px 14px) must NEVER jump to COMPACT budget');
  assert.equal(relaxedLargeA4, 14.53, 'LARGE (13.5px) must reflect exact Chromium pixel height');
  assert.equal(relaxedLargeAmendedA4, 13.2, 'AMENDED banner must reserve exact vertical budget');
  assert.equal(relaxedLargeModFtrMultiA4, 12.67, 'Modern owner+contact footer must reserve vertical budget');
  assert.equal(relaxedLargeModFtrSingleA4, 13.15, 'Single-page budget must recover 20px when Page X of Y badge is absent');
  assert.equal(preprinted35_25, 15.07, 'Preprinted 35/25 without digital header must not double-count header height');
  assert.equal(
    preprintedWithIgnoredDigitalHeaderParams,
    preprinted35_25,
    'Preprinted reports must ignore digital-only header penalties (padding/supervisors/logo)'
  );
  assert.equal(
    letterheadBg35_25,
    preprinted35_25,
    'Letterhead background reports must match preprinted header spacer accounting'
  );
  assert.ok(
    compactA4 > comfortableA4 &&
      comfortableA4 > relaxedMediumA4 &&
      relaxedMediumA4 > relaxedLargeA4 &&
      relaxedLargeA4 > relaxedLargeAmendedA4 &&
      relaxedLargeAmendedA4 > relaxedLargeModFtrMultiA4
  );
  console.log('  ✅ 2. computeGeneralPageMaxWeight enforces Chromium-calibrated monotonic budgets & preprinted parity');
}

// 3. Row weight reflects multi-line reference ranges (ALL vs APPLICABLE_ONLY), spacing ratios, and proportional header weights
{
  const twoRangeTest = {
    resultValue: '5.1',
    test: {
      name: 'S. Uric Acid',
      referenceRanges: [
        { label: 'Male', low: 3, high: 7 },
        { label: 'Female', low: 2.5, high: 6 },
      ],
    },
  };
  const threeRangeTest = {
    resultValue: '88',
    test: {
      name: 'Fasting Blood Sugar (FBS)',
      referenceRanges: [
        { label: 'Normal', low: 65, high: 100 },
        { label: 'Prediabetic', low: 100, high: 125 },
        { label: 'Diabetic', text: '> 126' },
      ],
    },
  };
  const tshFiveRangeTest = {
    resultValue: '2.2',
    test: {
      name: 'Thyroid Stimulating Hormone (TSH)',
      referenceRanges: [
        { label: 'Newborns (0 - 5 days)', low: 0.7, high: 15.2 },
        { label: 'Infants (6 days - 2 months)', low: 0.7, high: 11 },
        { label: 'Infants (3 - 11 months)', low: 0.7, high: 8.4 },
        { label: 'Children (1 - 18 years)', low: 0.5, high: 4.8 },
        { label: 'Adults', low: 0.3, high: 4.2 },
      ],
    },
  };
  const multiLineTextTest = {
    resultValue: '2',
    test: {
      name: 'LDL/HDL Ratio (calculated)',
      referenceRanges: [],
      refRangeText: '< 2.5 Desirable\n> 3.5 High (descriptive)',
    },
  };

  assert.equal(computeGeneralTestRowWeight(twoRangeTest, { printRangeScope: 'ALL' }), 1.51);
  assert.equal(computeGeneralTestRowWeight(twoRangeTest, { printRangeScope: 'APPLICABLE_ONLY' }), 1.0);
  assert.equal(computeGeneralTestRowWeight(threeRangeTest, { printRangeScope: 'ALL' }), 1.99);
  assert.equal(computeGeneralTestRowWeight(tshFiveRangeTest, { printRangeScope: 'ALL' }), 2.97);
  assert.equal(computeGeneralTestRowWeight(multiLineTextTest, { printRangeScope: 'ALL' }), 1.51);

  // Spacing-aware extra-line ratio: COMPACT extra line is a larger fraction of row height than RELAXED
  const tshRelaxedLarge = computeGeneralTestRowWeight(tshFiveRangeTest, {
    printRangeScope: 'ALL',
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
  });
  const tshCompactLarge = computeGeneralTestRowWeight(tshFiveRangeTest, {
    printRangeScope: 'ALL',
    customCellPadding: '4px 8px',
    tableRowSpacing: 'COMPACT',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
  });
  assert.ok(
    tshCompactLarge > tshRelaxedLarge && tshRelaxedLarge < 2.8,
    `COMPACT TSH weight (${tshCompactLarge}) must exceed RELAXED (${tshRelaxedLarge}) without inflating RELAXED`
  );

  // Previous column + prior date line accounting
  const simplePriorRow = computeGeneralTestRowWeight(twoRangeTest, {
    printRangeScope: 'APPLICABLE_ONLY',
    customCellPadding: '4px 8px',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    hasPreviousColumn: true,
    hasPriorDate: true,
  });
  assert.ok(simplePriorRow > 1.0, `Prior date sub-line must increase compact row weight (got ${simplePriorRow})`);

  // Proportional section header weights (never old inflated 1.5 / 1.0 on RELAXED+LARGE)
  const relLargeHeaders = computeGeneralSectionHeaderWeights({
    isA5: false,
    customCellPadding: '11px 14px',
    tableRowSpacing: 'RELAXED',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    refRangeFontSize: 12,
  });
  assert.equal(relLargeHeaders.specialty, 0.86);
  assert.equal(relLargeHeaders.group, 0.71);
  assert.equal(relLargeHeaders.category, 0.77);
  assert.equal(relLargeHeaders.continued, 0.64);
  console.log('  ✅ 3. computeGeneralTestRowWeight & section header weights match Chromium pixel ratios');
}

function makeBaseParams(
  tests: any[],
  overrides: Partial<PrintBodyParams> & { settingsOverride?: Record<string, any>; reportVersion?: number } = {}
): PrintBodyParams {
  const patient = { id: 'p-1', name: 'أحمد جاسم محمد', age: 42, gender: 'MALE' };
  const reportVersion = overrides.reportVersion ?? 1;
  const settings = {
    paperSize: 'A4',
    labName: 'ALSADEER Lab',
    groupingStyle: 'category',
    printRangeScope: 'ALL',
    tableRowSpacing: 'RELAXED',
    topMarginMm: 15,
    bottomMarginMm: 15,
    ...(overrides.settingsOverride || {}),
  };
  const sample = {
    id: 's-2691',
    sampleNumber: 2691,
    createdAt: '2026-12-12T17:44:00.000Z',
    reportVersion,
    patient,
    tests,
  };
  return {
    sample,
    store: { samples: [], specialties: [], testGroups: [] },
    settings,
    sectionParam: 'all',
    template: 'CLASSIC',
    primaryCol: '#0284c7',
    textColor: '#0f172a',
    borderColor: '#e2e8f0',
    headerBgColor: '#0284c7',
    headerTextColor: '#ffffff',
    testNameFontSize: 13.5,
    resultValueFontSize: 13.5,
    unitFontSize: 12,
    refRangeFontSize: 12,
    specialFormFontSize: 13,
    testNameFontWeight: 'bold',
    resultValueFontWeight: 'bold',
    customCellPadding: '11px 14px',
    tableRowBorders: true,
    tableZebraStriping: false,
    visibleColumns: [
      { id: 'testName', label: 'Investigation', visible: true, align: 'left' },
      { id: 'result', label: 'Result', visible: true, align: 'center' },
      { id: 'unit', label: 'Unit', visible: true, align: 'center' },
      { id: 'refRange', label: 'Reference Range', visible: true, align: 'center' },
    ],
    groupByCategory: true,
    paperSize: 'A4',
    containerClass: 'report-card',
    renderWatermark: () => '',
    renderFooter: () => '<div class="test-footer">Verified Footer</div>',
    safePatientName: patient.name,
    safeDoctorName: 'Self / Direct',
    safeLabName: 'ALSADEER Lab',
    safeFooter: 'Verified Footer',
    clinicalAge: '42 Y',
    patient,
    doctor: { name: 'Self / Direct' },
    headerParams: {
      settings,
      safeLabName: 'ALSADEER Lab',
      safeLabSubtitle: 'Diagnostics',
      safeAddress: 'Baghdad',
      safePhone: '07800000000',
      safeDocName: 'Dr. Mohammed',
      safeDocTitle: 'Pathologist',
      safeLicense: '',
      isPreprinted: false,
      showLabName: true,
      labNameFontSize: 20,
      labNameColor: '#0284c7',
      labNameAlignment: 'CENTER',
      labNameStyle: 'DEFAULT',
      showLabSubtitle: true,
      showContactInfo: true,
      showDoctorInfo: true,
      qrEnabled: false,
      qrPosition: 'FOOTER',
      showBarcode: false,
      barcodePosition: 'HEADER',
      sampleNumber: 2691,
      template: 'CLASSIC',
      primaryCol: '#0284c7',
      verifyUrl: 'http://127.0.0.1:8080/verify/s-2691',
      paperSize: 'A4',
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: patient.name,
      safeDoctorName: 'Self / Direct',
      clinicalAge: '42 Y',
      gender: 'MALE',
      sampleNumber: 2691,
      primaryCol: '#0284c7',
      createdAt: sample.createdAt,
      settings,
      paperSize: 'A4',
      reportVersion,
    },
    ...overrides,
  };
}

// 4. Full reproduction of multi-category RELAXED + LARGE + ALL report (#2691)
{
  const makeTest = (id: string, name: string, category: string, resultValue: string, unit: string, ranges: any[], refRangeText?: string) => ({
    id: `st-${id}`,
    testId: `t-${id}`,
    resultValue,
    test: { id: `t-${id}`, code: id.toUpperCase(), name, category, unit, referenceRanges: ranges, refRangeText },
  });

  const sample2691Tests = [
    makeTest('fbs', 'Fasting Blood Sugar (FBS)', 'Clinical Chemistry & Diabetes', '88', 'mg/dL', [
      { label: 'Normal', low: 65, high: 100 },
      { label: 'Prediabetic', low: 100, high: 125 },
      { label: 'Diabetic', text: '> 126' },
    ]),
    makeTest('hba1c', 'Glycated Hemoglobin (HbA1c)', 'Clinical Chemistry & Diabetes', '4.4', '%', [
      { label: 'Non-diabetic', low: 4, high: 5.7 },
      { label: 'Pre-diabetic', low: 5.8, high: 6.4 },
      { label: 'Diabetic', text: '>= 6.5' },
    ]),
    makeTest('ua', 'S. Uric Acid', 'Renal Function & Electrolytes', '5.1', 'mg/dL', [
      { label: 'Male', low: 3, high: 7 },
      { label: 'Female', low: 2.5, high: 6 },
    ]),
    makeTest('crea', 'S. Creatinine', 'Renal Function & Electrolytes', '0.7', 'mg/dL', [
      { label: 'Male', low: 0.7, high: 1.4 },
      { label: 'Female', low: 0.6, high: 1.2 },
    ]),
    makeTest('urea', 'Blood Urea', 'Renal Function & Electrolytes', '24', 'mg/dL', [
      { label: 'Adults', low: 15, high: 45 },
      { label: 'Children', low: 11, high: 38 },
    ]),
    makeTest('tg', 'S. Triglycerides (TG)', 'Lipid Profile & Cardiac', '121', 'mg/dL', [{ low: 40, high: 150 }]),
    makeTest('vldl', 'VLDL Cholesterol', 'Lipid Profile & Cardiac', '24', 'mg/dL', [{ low: 5, high: 30 }]),
    makeTest('ratio', 'LDL/HDL Ratio (calculated)', 'Lipid Profile & Cardiac', '2', 'Ratio', [], '< 2.5 Desirable\n> 3.5 High (descriptive)'),
    makeTest('chol', 'S. Cholesterol', 'Lipid Profile & Cardiac', '155', 'mg/dL', [{ low: 120, high: 200 }]),
    makeTest('hdl', 'HDL Cholesterol', 'Lipid Profile & Cardiac', '42', 'mg/dL', [
      { label: 'Male', low: 35, high: 80 },
      { label: 'Female', low: 40, high: 80 },
    ]),
    makeTest('ldl', 'LDL Cholesterol', 'Lipid Profile & Cardiac', '83', 'mg/dL', [{ low: 0, high: 150 }]),
    makeTest('vitd', 'Vitamin D3 (25-OH Total)', 'Vitamins & Minerals', '44', 'ng/mL', [
      { label: 'Deficient', text: '<= 10' },
      { label: 'Insufficient', low: 10, high: 29 },
      { label: 'Sufficient', low: 30, high: 100 },
    ]),
    makeTest('fer', 'S. Ferritin', 'Vitamins & Minerals', '81', 'ng/mL', [
      { label: 'Male', low: 30, high: 350 },
      { label: 'Female', low: 20, high: 250 },
    ]),
    makeTest('hbs', 'Hepatitis B Surface Antigen (HBs Ag)', 'Infectious Diseases & Virology', 'Negative', '-', [{ text: 'Negative' }]),
    makeTest('hcv', 'Hepatitis C Virus Antibody (HCV Ab)', 'Infectious Diseases & Virology', 'Negative', '-', [{ text: 'Negative' }]),
    makeTest('hiv', 'Anti-Human Immunodeficiency Virus (HIV Ab)', 'Infectious Diseases & Virology', 'Negative', '-', [{ text: 'Negative' }]),
    makeTest('alp', 'Alkaline Phosphatase (ALP)', 'Liver Function', '222', 'U/L', [
      { label: 'Child', low: 180, high: 1200 },
      { label: 'Adult', low: 64, high: 306 },
    ]),
    makeTest('ast', 'S.GOT / AST', 'Liver Function', '19', 'U/L', [{ text: '<= 46' }]),
    makeTest('alt', 'S.GPT / ALT', 'Liver Function', '22', 'U/L', [{ text: '<= 49' }]),
    makeTest('tsb', 'Total Bilirubin (TSB)', 'Liver Function', '0.7', 'mg/dL', [
      { label: 'Newborn', low: 0, high: 12 },
      { label: 'Adult', low: 0, high: 1.2 },
    ]),
    makeTest('t3', 'Total Triiodothyronine (T3)', 'Thyroid & Hormones', '1.13', 'ng/mL', [{ low: 0.79, high: 1.58 }]),
    makeTest('tsh', 'Thyroid Stimulating Hormone (TSH)', 'Thyroid & Hormones', '2.2', 'µIU/mL', [
      { label: 'Newborns (0 - 5 days)', low: 0.7, high: 15.2 },
      { label: 'Infants (6 days - 2 months)', low: 0.7, high: 11 },
      { label: 'Infants (3 - 11 months)', low: 0.7, high: 8.4 },
      { label: 'Children (1 - 18 years)', low: 0.5, high: 4.8 },
      { label: 'Adults', low: 0.3, high: 4.2 },
    ]),
    makeTest('t4', 'Total Thyroxine (T4)', 'Thyroid & Hormones', '7.9', 'µg/dL', [{ low: 5.0, high: 12.0 }]),
  ];

  const pages = renderPrintBodyPages(makeBaseParams(sample2691Tests));

  assert.ok(pages.length >= 3, `Expected >= 3 safe logical pages under RELAXED+LARGE+ALL, got ${pages.length}`);
  pages.forEach((pageHtml, idx) => {
    assert.ok(pageHtml.includes('ALSADEER Lab'), `Page ${idx + 1} must include lab header`);
    assert.ok(pageHtml.includes('أحمد جاسم محمد'), `Page ${idx + 1} must include patient name`);
    assert.ok(pageHtml.includes('Verified Footer'), `Page ${idx + 1} must include pinned footer`);
    assert.ok(pageHtml.includes(`Page ${idx + 1} of ${pages.length}`), `Page ${idx + 1} must carry accurate pagination badge`);

    // Must never leave an orphaned category header as the very last <tr> in <tbody>
    const tbodyMatch = /<tbody>([\s\S]*?)<\/tbody>/.exec(pageHtml);
    assert.ok(tbodyMatch, `Page ${idx + 1} must contain tbody`);
    const rows = tbodyMatch[1].match(/<tr[\s\S]*?<\/tr>/g) || [];
    assert.ok(rows.length > 0, `Page ${idx + 1} must not be empty`);
    const lastRow = rows[rows.length - 1];
    assert.ok(!lastRow.includes('colspan='), `Page ${idx + 1} must not end with an orphaned category header`);
  });

  // Result cells must NOT use overflow-wrap: anywhere (which split "Negative" into "Negativ / e")
  const combinedHtml = pages.join('\n');
  assert.ok(
    combinedHtml.includes('overflow-wrap: break-word; word-break: normal; min-width: 76px;'),
    'Result column must preserve whole words like Negative without mid-word character breaks'
  );
  assert.ok(
    !combinedHtml.includes('font-size: 13.5px; word-break: break-word; overflow-wrap: anywhere;'),
    'Old overflow-wrap: anywhere must be removed from result cells'
  );
  console.log(`  ✅ 4. Full #2691 report splits safely into ${pages.length} balanced pages with zero orphan headers and intact Negative text`);
}

// 5. G.U.E stays unchanged on normal reports and tightens slightly when AMENDED banner is present
{
  const gueTest = {
    id: 'st-gue',
    testId: 't-gue',
    resultValue:
      '[GENERAL URINE EXAMINATION (G.U.E)]\nPHYSICAL: Color: Yellow | Appearance: Clear | Sp.Gr: 1.020 | pH: 6.0 | Volume: Random | Odor: Normal\nCHEMICAL: Protein: Nil | Glucose: Nil | Ketones: Nil | Bilirubin: Negative | Urob: Normal | Blood: Negative | Nitrite: Negative | Leukocytes: Negative\nMICROSCOPIC: Pus Cells: 0-2 /HPF | RBCs: 0-2 /HPF | Epithelial Cells: Few',
    test: { id: 't-gue', code: 'GUE', name: 'General Urine Examination (G.U.E)', category: 'Urine' },
  };

  const normalGuePages = renderPrintBodyPages(makeBaseParams([gueTest], { reportVersion: 1 }));
  assert.equal(normalGuePages.length, 1);
  assert.ok(normalGuePages[0].includes('padding: 4.5px 10px'), 'Normal G.U.E without AMENDED banner must retain 4.5px 10px padding');

  const amendedGuePages = renderPrintBodyPages(makeBaseParams([gueTest], { reportVersion: 2 }));
  assert.equal(amendedGuePages.length, 1);
  assert.ok(amendedGuePages[0].includes('padding: 3px 10px'), 'Amended G.U.E must tighten row padding to prevent 1-line footer spill');
  console.log('  ✅ 5. G.U.E preserves standard padding normally and prevents footer spill when AMENDED');
}

// Helpers for catalog-backed multi-config pagination assertions
function getRealCatalogSampleTests(idsOrCodes: string[]) {
  return idsOrCodes.map((key, idx) => {
    const upper = key.toUpperCase();
    const ct =
      INITIAL_TESTS_CATALOG.find((t: any) => t.id === key) ||
      INITIAL_TESTS_CATALOG.find((t: any) => String(t.code || '').toUpperCase() === upper);
    assert.ok(ct, `Catalog test "${key}" must exist in INITIAL_TESTS_CATALOG`);
    return { id: `st-cat-${idx}`, testId: ct.id, resultValue: '12.5', test: ct };
  });
}

function assertPageRowIntegrity(pages: string[], label: string) {
  assert.ok(pages.length >= 1, `${label}: must render at least 1 page`);
  pages.forEach((pageHtml, idx) => {
    const tbodies = [...pageHtml.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)];
    assert.ok(tbodies.length > 0, `${label} p${idx + 1}: must contain tbody`);
    const tbody = tbodies[tbodies.length - 1][1];
    const rows = tbody.match(/<tr[\s\S]*?<\/tr>/g) || [];
    assert.ok(rows.length > 0, `${label} p${idx + 1}: tbody must not be empty`);
    const testRows = rows.filter((r) => !r.includes('colspan='));
    assert.ok(testRows.length >= 1, `${label} p${idx + 1}: must have >= 1 test row (no header-only empty page!)`);
    const lastRow = rows[rows.length - 1];
    assert.ok(!lastRow.includes('colspan='), `${label} p${idx + 1}: must NOT end with an orphaned section/group header`);
  });
}

function buildScenarioParams(
  testKeys: string[],
  cfg: {
    paperSize?: 'A4' | 'A5';
    spacing?: 'COMPACT' | 'COMFORTABLE' | 'RELAXED';
    fontSize?: 'SMALL' | 'MEDIUM' | 'LARGE';
    groupingStyle?: 'specialty' | 'category';
    groupByCategory?: boolean;
    printRangeScope?: 'ALL' | 'APPLICABLE_ONLY';
    isPreprinted?: boolean;
    hasHeaderCodes?: boolean;
    modernArchFooter?: boolean;
    topMarginMm?: number;
    bottomMarginMm?: number;
    reportVersion?: number;
    tallHeader?: boolean;
  } = {}
): PrintBodyParams {
  const paperSize = cfg.paperSize ?? 'A4';
  const spacing = cfg.spacing ?? 'RELAXED';
  const fontSize = cfg.fontSize ?? 'LARGE';
  const tn = fontSize === 'SMALL' ? 10.5 : fontSize === 'LARGE' ? 13.5 : 12;
  const rr = fontSize === 'SMALL' ? 9.5 : fontSize === 'LARGE' ? 12 : 11;
  const pad = spacing === 'COMPACT' ? '4px 8px' : spacing === 'RELAXED' ? '11px 14px' : '7px 10px';
  const isPreprinted = Boolean(cfg.isPreprinted);
  const template = cfg.modernArchFooter ? 'SANA_EDITORIAL_SWEEP' : 'CLASSIC';
  const topMarginMm = cfg.topMarginMm ?? (isPreprinted ? 35 : 15);
  const bottomMarginMm = cfg.bottomMarginMm ?? (isPreprinted ? 25 : 15);
  const hasCodes = cfg.hasHeaderCodes ?? !isPreprinted;
  const supervisors = cfg.tallHeader
    ? [
        { name: 'Dr. Ahmed', title: 'Consultant Pathologist' },
        { name: 'Dr. Sara', title: 'Hematology Specialist' },
        { name: 'Dr. Ali', title: 'Clinical Biochemist' },
      ]
    : [{ name: 'Dr. Mohammed', title: 'Pathologist' }];

  const settingsOverride: Record<string, any> = {
    paperSize,
    tableRowSpacing: spacing,
    fontSize,
    groupingStyle: cfg.groupingStyle ?? 'specialty',
    printRangeScope: cfg.printRangeScope ?? 'ALL',
    topMarginMm,
    bottomMarginMm,
    enableQrCode: hasCodes,
    qrCodePosition: 'HEADER',
    showBarcode: hasCodes,
    barcodePosition: 'HEADER',
    ...(isPreprinted ? { headerMode: 'PREPRINTED' } : {}),
    ...(cfg.modernArchFooter
      ? {
          headerStyle: 'sana_editorial_sweep',
          contactPlacement: 'footer',
          ownerPlacement: cfg.tallHeader ? 'both' : 'footer',
          whatsappNumber: '07701234567',
          workingHours: '8-9',
        }
      : {}),
    ...(cfg.tallHeader ? { headerPaddingY: 26, logoWidthMm: 36 } : {}),
  };

  const base = makeBaseParams(getRealCatalogSampleTests(testKeys), {
    paperSize,
    template,
    testNameFontSize: tn,
    resultValueFontSize: tn,
    unitFontSize: rr,
    refRangeFontSize: rr,
    customCellPadding: pad,
    groupByCategory: cfg.groupByCategory !== false,
    reportVersion: cfg.reportVersion ?? 1,
    settingsOverride,
  });

  base.headerParams = {
    ...base.headerParams,
    settings: base.settings,
    template,
    headerStyle: settingsOverride.headerStyle,
    paperSize,
    isPreprinted,
    supervisors,
    qrEnabled: hasCodes,
    qrPosition: 'HEADER',
    showBarcode: hasCodes,
    barcodePosition: 'HEADER',
  };
  base.patientBoxParams = {
    ...base.patientBoxParams,
    settings: base.settings,
    paperSize,
    reportVersion: cfg.reportVersion ?? 1,
  };
  return base;
}

// 6. 3-test single-page guarantees across A4/A5, RELAXED/COMFORTABLE, LARGE/MEDIUM, grouping, scopes, Preprinted/Digital, Classic/Modern
{
  const singlePageCases: Array<{ label: string; tests: string[]; cfg: Parameters<typeof buildScenarioParams>[1] }> = [
    {
      label: 'FBS+TSH+VITD A4 RELAXED+LARGE+specialty+ALL+Arch/ModFooter',
      tests: ['t-fbs', 't-tsh', 't-vitd'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'ALL', modernArchFooter: true },
    },
    {
      label: 'FBS+TSH+VITD A4 RELAXED+LARGE+specialty+ALL+Classic',
      tests: ['t-fbs', 't-tsh', 't-vitd'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'ALL' },
    },
    {
      label: 'FBS+TSH+VITD A4 RELAXED+LARGE+category+ALL+Arch/ModFooter',
      tests: ['t-fbs', 't-tsh', 't-vitd'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'category', printRangeScope: 'ALL', modernArchFooter: true },
    },
    {
      label: 'FBS+TSH+VITD A4 RELAXED+LARGE+specialty+ALL+Preprinted 35/25',
      tests: ['t-fbs', 't-tsh', 't-vitd'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'ALL', isPreprinted: true, hasHeaderCodes: false },
    },
    {
      label: 'FBS+TSH+VITD A4 RELAXED+LARGE+specialty+ALL+Preprinted+QR/BC',
      tests: ['t-fbs', 't-tsh', 't-vitd'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'ALL', isPreprinted: true, hasHeaderCodes: true },
    },
    {
      label: 'FBS+TSH+VITD A4 RELAXED+LARGE+no-grouping+ALL+Preprinted 35/25',
      tests: ['t-fbs', 't-tsh', 't-vitd'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupByCategory: false, printRangeScope: 'ALL', isPreprinted: true, hasHeaderCodes: false },
    },
    {
      label: 'FBS+TSH+VITD A5 COMFORTABLE+MEDIUM+specialty+ALL+Classic(noCodes)',
      tests: ['t-fbs', 't-tsh', 't-vitd'],
      cfg: { paperSize: 'A5', spacing: 'COMFORTABLE', fontSize: 'MEDIUM', groupingStyle: 'specialty', printRangeScope: 'ALL', hasHeaderCodes: false },
    },
    {
      label: 'UREA+CRP+FT3 A4 RELAXED+LARGE+specialty+APPLICABLE_ONLY+Arch/ModFooter',
      tests: ['t-urea', 't-crp', 't-ft3'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'APPLICABLE_ONLY', modernArchFooter: true },
    },
    {
      label: 'UREA+CRP+FT3 A4 RELAXED+LARGE+specialty+ALL+Arch/ModFooter',
      tests: ['t-urea', 't-crp', 't-ft3'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'ALL', modernArchFooter: true },
    },
    {
      label: 'UREA+CRP+FT3 A5 COMFORTABLE+MEDIUM+specialty+APPLICABLE_ONLY+Arch/ModFooter',
      tests: ['t-urea', 't-crp', 't-ft3'],
      cfg: { paperSize: 'A5', spacing: 'COMFORTABLE', fontSize: 'MEDIUM', groupingStyle: 'specialty', printRangeScope: 'APPLICABLE_ONLY', modernArchFooter: true },
    },
    {
      label: 'FSH+LH+PRG A4 RELAXED+LARGE+specialty+ALL+Classic',
      tests: ['t-fsh', 't-lh', 't-prg'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'ALL' },
    },
    {
      label: 'TSH+FER+PRG A4 RELAXED+LARGE+specialty+ALL+Classic',
      tests: ['t-tsh', 't-fer', 't-prg'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'ALL' },
    },
    {
      label: 'TSH+FER+PRG A4 COMFORTABLE+MEDIUM+specialty+ALL+Arch/ModFooter',
      tests: ['t-tsh', 't-fer', 't-prg'],
      cfg: { paperSize: 'A4', spacing: 'COMFORTABLE', fontSize: 'MEDIUM', groupingStyle: 'specialty', printRangeScope: 'ALL', modernArchFooter: true },
    },
    {
      label: 'HB+TSB+ALP A4 RELAXED+LARGE+specialty+ALL+Classic',
      tests: ['t-hb', 't-tsb', 't-alp'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'ALL' },
    },
    {
      label: 'HB+TSB+ALP A4 RELAXED+LARGE+specialty+ALL+Preprinted 35/25',
      tests: ['t-hb', 't-tsb', 't-alp'],
      cfg: { paperSize: 'A4', spacing: 'RELAXED', fontSize: 'LARGE', groupingStyle: 'specialty', printRangeScope: 'ALL', isPreprinted: true, hasHeaderCodes: false },
    },
    {
      label: 'HB+FBS+TSH A4 COMFORTABLE+MEDIUM+specialty+ALL+Classic',
      tests: ['t-hb', 't-fbs', 't-tsh'],
      cfg: { paperSize: 'A4', spacing: 'COMFORTABLE', fontSize: 'MEDIUM', groupingStyle: 'specialty', printRangeScope: 'ALL' },
    },
    {
      label: 'TSH+FT4+FT3 A5 COMFORTABLE+MEDIUM+specialty+ALL+Arch/ModFooter',
      tests: ['t-tsh', 't-ft4', 't-ft3'],
      cfg: { paperSize: 'A5', spacing: 'COMFORTABLE', fontSize: 'MEDIUM', groupingStyle: 'specialty', printRangeScope: 'ALL', modernArchFooter: true },
    },
  ];

  for (const sc of singlePageCases) {
    const pages = renderPrintBodyPages(buildScenarioParams(sc.tests, sc.cfg));
    assert.equal(pages.length, 1, `Expected 1 page for ${sc.label}, got ${pages.length}`);
    assertPageRowIntegrity(pages, sc.label);
  }
  console.log(`  ✅ 6. All ${singlePageCases.length} 3-test single-page scenarios render cleanly on 1 page`);
}

// 7. Zero empty/header-only pages and zero orphan headers on physically multi-page & extreme stress reports
{
  // HB + FBS + TSH under Preprinted 35/25 RELAXED+LARGE+specialty+ALL (physically >1 page: MUST be 2 clean pages, NEVER header-only page!)
  const hbPreprintedPages = renderPrintBodyPages(
    buildScenarioParams(['t-hb', 't-fbs', 't-tsh'], {
      paperSize: 'A4',
      spacing: 'RELAXED',
      fontSize: 'LARGE',
      groupingStyle: 'specialty',
      printRangeScope: 'ALL',
      isPreprinted: true,
      hasHeaderCodes: false,
    })
  );
  assert.equal(hbPreprintedPages.length, 2, `HB+FBS+TSH Preprinted RELAXED+LARGE should split cleanly into 2 pages (got ${hbPreprintedPages.length})`);
  assertPageRowIntegrity(hbPreprintedPages, 'HB+FBS+TSH Preprinted 35/25');

  // TSH + FER + PRG under Arch+ModernFooter RELAXED+LARGE+specialty+ALL (physically >1 page: 2 clean pages)
  const tshFerPrgArchPages = renderPrintBodyPages(
    buildScenarioParams(['t-tsh', 't-fer', 't-prg'], {
      paperSize: 'A4',
      spacing: 'RELAXED',
      fontSize: 'LARGE',
      groupingStyle: 'specialty',
      printRangeScope: 'ALL',
      modernArchFooter: true,
    })
  );
  assert.equal(tshFerPrgArchPages.length, 2, `TSH+FER+PRG Arch+ModFooter RELAXED+LARGE should split cleanly into 2 pages (got ${tshFerPrgArchPages.length})`);
  assertPageRowIntegrity(tshFerPrgArchPages, 'TSH+FER+PRG Arch+ModFooter');

  // Heavy stress: #2691-like catalog set under AMENDED + Modern Footer + Tall Header on A4 & A5
  const heavyCatalogIds = [
    't-fbs', 't-hba1c', 't-uric', 't-creat', 't-urea', 't-tg', 't-chol', 't-hdl', 't-ldl',
    't-vitd', 't-fer', 't-alp', 't-ast', 't-alt', 't-tsb', 't-ft3', 't-tsh', 't-ft4', 't-hb', 't-crp',
  ];
  for (const paperSize of ['A4', 'A5'] as const) {
    const heavyPages = renderPrintBodyPages(
      buildScenarioParams(heavyCatalogIds, {
        paperSize,
        spacing: 'RELAXED',
        fontSize: 'LARGE',
        groupingStyle: 'specialty',
        printRangeScope: 'ALL',
        modernArchFooter: true,
        tallHeader: true,
        reportVersion: 2,
      })
    );
    assert.ok(heavyPages.length >= (paperSize === 'A5' ? 4 : 3), `Heavy AMENDED+TallHeader report on ${paperSize} must paginate safely (got ${heavyPages.length})`);
    assertPageRowIntegrity(heavyPages, `Heavy AMENDED+TallHeader ${paperSize}`);
  }

  // Synthetic giant single test (16 brackets) under A5 Preprinted 45/25 specialty mode: MUST NEVER strand specialty/group headers on an empty page
  const giantTest = {
    id: 'st-giant',
    testId: 't-hb',
    resultValue: '13.5',
    test: {
      id: 't-hb',
      code: 'HB',
      name: 'Hemoglobin (Extended Pediatric/Adult Reference Table)',
      specialtyId: 'spec-hematology',
      groupId: 'grp-routine-heme',
      category: 'Hematology',
      unit: 'g/dL',
      referenceRanges: Array.from({ length: 16 }, (_, idx) => ({
        label: `Age Bracket ${idx + 1} (Cohort ${idx + 1})`,
        low: 10 + idx * 0.1,
        high: 15 + idx * 0.1,
      })),
    },
  };
  const giantBase = makeBaseParams([giantTest], {
    paperSize: 'A5',
    customCellPadding: '4px 6px',
    settingsOverride: {
      paperSize: 'A5',
      groupingStyle: 'specialty',
      printRangeScope: 'ALL',
      headerMode: 'PREPRINTED',
      topMarginMm: 45,
      bottomMarginMm: 25,
    },
  });
  giantBase.headerParams = { ...giantBase.headerParams, isPreprinted: true, paperSize: 'A5' };
  const giantPages = renderPrintBodyPages(giantBase);
  assert.equal(giantPages.length, 1, 'Giant single test with specialty+group headers must stay together on 1 page without empty header-only page');
  assertPageRowIntegrity(giantPages, 'Giant single test A5 Preprinted');

  console.log('  ✅ 7. Zero empty/header-only pages and zero orphan headers across Preprinted, AMENDED, Tall Header & A5 stress');
}

console.log('🎉 All Print Pagination, Overflow & Result Wrapping Regression Tests PASSED!');
