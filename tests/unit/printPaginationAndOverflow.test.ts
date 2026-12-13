import assert from 'node:assert/strict';
import {
  computeGeneralPageMaxWeight,
  computeGeneralTestRowWeight,
  parseVerticalPaddingPx,
  renderPrintBodyPages,
  type PrintBodyParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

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

// 2. Page weight budget must decrease for RELAXED, LARGE (>=13.5px), and AMENDED reports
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

  assert.equal(compactA4, 21);
  assert.equal(comfortableA4, 16.5);
  assert.equal(relaxedMediumA4, 12.5, 'RELAXED (11px 14px) must NEVER jump to COMPACT budget (21/22)');
  assert.equal(relaxedLargeA4, 11, 'LARGE (13.5px) must apply font penalty even below 14px');
  assert.equal(relaxedLargeAmendedA4, 9.5, 'AMENDED banner must reserve vertical budget');
  assert.ok(compactA4 > comfortableA4 && comfortableA4 > relaxedMediumA4 && relaxedMediumA4 > relaxedLargeA4);
  console.log('  ✅ 2. computeGeneralPageMaxWeight enforces monotonic budgets across spacing/font/amended');
}

// 3. Row weight reflects multi-line reference ranges (ALL vs APPLICABLE_ONLY) and long names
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

  assert.equal(computeGeneralTestRowWeight(twoRangeTest, { printRangeScope: 'ALL' }), 1.35);
  assert.equal(computeGeneralTestRowWeight(twoRangeTest, { printRangeScope: 'APPLICABLE_ONLY' }), 1.0);
  assert.equal(computeGeneralTestRowWeight(threeRangeTest, { printRangeScope: 'ALL' }), 1.7);
  assert.ok(computeGeneralTestRowWeight(tshFiveRangeTest, { printRangeScope: 'ALL' }) >= 2.4);
  assert.equal(computeGeneralTestRowWeight(multiLineTextTest, { printRangeScope: 'ALL' }), 1.35);
  console.log('  ✅ 3. computeGeneralTestRowWeight accounts for multi-line brackets and text');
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

console.log('🎉 All Print Pagination, Overflow & Result Wrapping Regression Tests PASSED!');
