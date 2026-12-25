import assert from 'node:assert';
import {
  classifyResultRange,
  formatFlaggedResultHtml,
  isPregnancyOnlyRangeLabel,
  parseNumericBounds,
  matchPatientReferenceRange,
  parseMultiBracketLegacyText,
  resolveDynamicReferenceRange,
} from '../../packages/domain/src/rangeClassification';
import { renderPrintBodyPages } from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

console.log('🧪 Starting Range Classification & Clinical Alert Unit Tests...');

// 1. Numeric Range Evaluation - Normal, High, Low
{
  const fbsTest = {
    id: 'fbs-1',
    code: 'FBS',
    name: 'Fasting Blood Sugar',
    refRangeLow: 70,
    refRangeHigh: 110,
    unit: 'mg/dL',
  };

  const normalRes = classifyResultRange(85, fbsTest);
  assert.strictEqual(normalRes.flag, 'NORMAL');
  assert.strictEqual(normalRes.status, 'NORMAL');
  assert.strictEqual(normalRes.arrow, '');
  assert.strictEqual(normalRes.color, '');
  assert.strictEqual(normalRes.isAbnormal, false);
  assert.strictEqual(normalRes.isHigh, false);
  assert.strictEqual(normalRes.isLow, false);

  const highRes = classifyResultRange(145, fbsTest);
  assert.strictEqual(highRes.flag, 'HIGH');
  assert.strictEqual(highRes.status, 'HIGH');
  assert.strictEqual(highRes.arrow, '↑');
  assert.strictEqual(highRes.color, '#dc2626');
  assert.strictEqual(highRes.isAbnormal, true);
  assert.strictEqual(highRes.isHigh, true);
  assert.strictEqual(highRes.isLow, false);

  const lowRes = classifyResultRange(55, fbsTest);
  assert.strictEqual(lowRes.flag, 'LOW');
  assert.strictEqual(lowRes.status, 'LOW');
  assert.strictEqual(lowRes.arrow, '↓');
  assert.strictEqual(lowRes.color, '#2563eb');
  assert.strictEqual(lowRes.isAbnormal, true);
  assert.strictEqual(lowRes.isLow, true);
  assert.strictEqual(lowRes.isHigh, false);

  console.log('✅ 1. Basic numeric range checks (Normal, High, Low) passed.');
}

// 2. Qualitative / Non-numeric results -> No flag
{
  const urineProtein = {
    id: 'urine-prot',
    code: 'URINE_PROT',
    name: 'Urine Protein',
    refRangeText: 'Negative',
  };

  const negRes = classifyResultRange('Negative', urineProtein);
  assert.strictEqual(negRes.flag, 'NONE');
  assert.strictEqual(negRes.status, 'NORMAL');
  assert.strictEqual(negRes.arrow, '');
  assert.strictEqual(negRes.isAbnormal, false);

  const posRes = classifyResultRange('Positive', urineProtein);
  assert.strictEqual(posRes.flag, 'NONE');
  assert.strictEqual(posRes.status, 'NORMAL');
  assert.strictEqual(posRes.arrow, '');
  assert.strictEqual(posRes.isAbnormal, false);

  const bloodGroup = { id: 'bg', code: 'ABO', name: 'Blood Group' };
  const bgRes = classifyResultRange('O Positive', bloodGroup);
  assert.strictEqual(bgRes.flag, 'NONE');
  assert.strictEqual(bgRes.status, 'NORMAL');
  assert.strictEqual(bgRes.arrow, '');

  console.log('✅ 2. Qualitative / Non-numeric results suppression passed.');
}

// 3. Tests with no reference range -> No flag
{
  const arbitraryTest = { id: 'arb', code: 'ARB', name: 'Experimental Assay' };
  const arbRes = classifyResultRange(120, arbitraryTest);
  assert.strictEqual(arbRes.flag, 'NONE');
  assert.strictEqual(arbRes.status, 'NORMAL');
  assert.strictEqual(arbRes.arrow, '');
  assert.strictEqual(arbRes.isAbnormal, false);

  console.log('✅ 3. Tests with no reference range suppression passed.');
}

// 4. Calculated Lipid Panel Values
{
  const ldlCalc = { id: 'calc-ldl', code: 'LDL', isCalculated: true };
  const ldlHigh = classifyResultRange(142, ldlCalc);
  assert.strictEqual(ldlHigh.flag, 'HIGH');
  assert.strictEqual(ldlHigh.arrow, '↑');
  assert.strictEqual(ldlHigh.color, '#dc2626');
  assert.strictEqual(ldlHigh.isAbnormal, true);

  const ldlNormal = classifyResultRange(85, ldlCalc);
  assert.strictEqual(ldlNormal.flag, 'NORMAL');
  assert.strictEqual(ldlNormal.arrow, '');

  const vldlCalc = { id: 'calc-vldl', code: 'VLDL', isCalculated: true };
  const vldlHigh = classifyResultRange(44, vldlCalc);
  assert.strictEqual(vldlHigh.flag, 'HIGH');
  assert.strictEqual(vldlHigh.arrow, '↑');

  const nonHdlCalc = { id: 'calc-non-hdl', code: 'NON-HDL', isCalculated: true };
  const nonHdlHigh = classifyResultRange(165, nonHdlCalc);
  assert.strictEqual(nonHdlHigh.flag, 'HIGH');
  assert.strictEqual(nonHdlHigh.arrow, '↑');

  const tcHdlCalc = { id: 'calc-tc-hdl', code: 'TC/HDL', isCalculated: true };
  const tcHdlHigh = classifyResultRange(5.8, tcHdlCalc);
  assert.strictEqual(tcHdlHigh.flag, 'HIGH');
  assert.strictEqual(tcHdlHigh.arrow, '↑');

  console.log('✅ 4. Calculated lipid rows (LDL, VLDL, Non-HDL, Ratios) passed.');
}

// 5. Multi-range auto-selection by sex and age
{
  const uricAcidTest = {
    id: 'uric-acid',
    code: 'UA',
    name: 'Uric Acid',
    referenceRanges: [
      { id: 'r-child', ageMin: 0, ageMax: 12, ageUnit: 'years', sex: 'any', low: 2.0, high: 5.5, text: '2.0 - 5.5' },
      { id: 'r-male', ageMin: 13, ageMax: 120, ageUnit: 'years', sex: 'M', low: 3.5, high: 7.2, text: '3.5 - 7.2' },
      { id: 'r-female', ageMin: 13, ageMax: 120, ageUnit: 'years', sex: 'F', low: 2.6, high: 6.0, text: '2.6 - 6.0' },
    ],
  };

  // Male adult with value 6.8 -> Normal (max 7.2)
  const maleAdult = classifyResultRange(6.8, uricAcidTest, { gender: 'MALE', age: 40 });
  assert.strictEqual(maleAdult.flag, 'NORMAL');
  assert.strictEqual(maleAdult.isAbnormal, false);

  // Female adult with value 6.8 -> High (max 6.0)
  const femaleAdult = classifyResultRange(6.8, uricAcidTest, { gender: 'FEMALE', age: 40 });
  assert.strictEqual(femaleAdult.flag, 'HIGH');
  assert.strictEqual(femaleAdult.arrow, '↑');
  assert.strictEqual(femaleAdult.isAbnormal, true);

  // Child with value 6.0 -> High (child max 5.5)
  const child = classifyResultRange(6.0, uricAcidTest, { gender: 'MALE', age: 8 });
  assert.strictEqual(child.flag, 'HIGH');
  assert.strictEqual(child.arrow, '↑');

  console.log('✅ 5. Multi-range age & sex stratification passed.');
}

// 6. Previous result column evaluation
{
  const hbTest = { id: 'hb', code: 'HGB', refRangeLow: 12.0, refRangeHigh: 17.5 };
  const priorAbnormal = classifyResultRange('10.2', hbTest);
  assert.strictEqual(priorAbnormal.flag, 'LOW');
  assert.strictEqual(priorAbnormal.arrow, '↓');
  assert.strictEqual(priorAbnormal.color, '#2563eb');

  const priorNormal = classifyResultRange('13.5', hbTest);
  assert.strictEqual(priorNormal.flag, 'NORMAL');
  assert.strictEqual(priorNormal.arrow, '');

  console.log('✅ 6. Previous result column evaluation passed.');
}

// 7. HTML Output Formatting (Bold + Color + Arrow)
{
  const highEval = classifyResultRange(145, { refRangeLow: 70, refRangeHigh: 110 });
  const htmlHigh = formatFlaggedResultHtml(145, highEval);
  assert.ok(htmlHigh.includes('145'));
  assert.ok(htmlHigh.includes('↑'));
  assert.ok(htmlHigh.includes('#dc2626'));
  assert.ok(htmlHigh.includes('font-weight: 800'));

  const normalEval = classifyResultRange(85, { refRangeLow: 70, refRangeHigh: 110 });
  const htmlNormal = formatFlaggedResultHtml(85, normalEval);
  assert.ok(htmlNormal.includes('85'));
  assert.ok(!htmlNormal.includes('↑'));
  assert.ok(!htmlNormal.includes('↓'));
  assert.ok(!htmlNormal.includes('#dc2626'));

  console.log('✅ 7. HTML flagged output formatting passed.');
}

// 8. HDL Gender-Specific Ranges & Qualitative Non-Pathological Normalcy
{
  const hdlTest = {
    id: 't-hdl',
    code: 'HDL',
    name: 'HDL Cholesterol',
    refRangeLow: 35,
    refRangeHigh: 80,
    normalMaleLow: 35,
    normalMaleHigh: 80,
    normalFemaleLow: 40,
    normalFemaleHigh: 80,
    refRangeText: '35 - 80 mg/dL (Male) / 40 - 80 mg/dL (Female)',
  };

  // Male: 36 mg/dL is within [35, 80] -> NORMAL
  const hdlMale36 = classifyResultRange(36, hdlTest, { gender: 'MALE' });
  assert.strictEqual(hdlMale36.flag, 'NORMAL');
  assert.strictEqual(hdlMale36.isAbnormal, false);

  // Male: 34 mg/dL is below 35 -> LOW
  const hdlMale34 = classifyResultRange(34, hdlTest, { gender: 'MALE' });
  assert.strictEqual(hdlMale34.flag, 'LOW');
  assert.strictEqual(hdlMale34.arrow, '↓');
  assert.strictEqual(hdlMale34.isAbnormal, true);

  // Female: 36 mg/dL is below 40 -> LOW
  const hdlFemale36 = classifyResultRange(36, hdlTest, { gender: 'FEMALE' });
  assert.strictEqual(hdlFemale36.flag, 'LOW');
  assert.strictEqual(hdlFemale36.arrow, '↓');
  assert.strictEqual(hdlFemale36.isAbnormal, true);

  // Female: 45 mg/dL is within [40, 80] -> NORMAL
  const hdlFemale45 = classifyResultRange(45, hdlTest, { gender: 'FEMALE' });
  assert.strictEqual(hdlFemale45.flag, 'NORMAL');
  assert.strictEqual(hdlFemale45.isAbnormal, false);

  // Qualitative checks: Blood Group and Pregnancy
  const bloodGroupTest = { id: 't-bg', code: 'BG', name: 'Blood Group & Rh Factor' };
  const bgPos = classifyResultRange('O Positive (O+)', bloodGroupTest);
  assert.strictEqual(bgPos.flag, 'NONE');
  assert.strictEqual(bgPos.isAbnormal, false);

  const bgNeg = classifyResultRange('A Negative (A-)', bloodGroupTest);
  assert.strictEqual(bgNeg.flag, 'NONE');
  assert.strictEqual(bgNeg.isAbnormal, false);

  const pregTest = { id: 't-hcg-u', code: 'HCG-U', name: 'Pregnancy Test (Urine hCG)' };
  const pregPos = classifyResultRange('Positive', pregTest);
  assert.strictEqual(pregPos.flag, 'NONE');
  assert.strictEqual(pregPos.isAbnormal, false);

  const pregNeg = classifyResultRange('Negative', pregTest);
  assert.strictEqual(pregNeg.flag, 'NONE');
  assert.strictEqual(pregNeg.isAbnormal, false);

  console.log('✅ 8. HDL gender-specific ranges & qualitative normalcy checks passed.');
}

// 9. Parenthetical slash summaries (e.g. GUE) must NOT be torn open by multi-bracket parser
{
  const gueText = 'Normal (Pus: 0-4 / RBCs: 0-2 / Prot: Nil)';
  const parsedGue = parseMultiBracketLegacyText(gueText);
  assert.strictEqual(parsedGue.length, 0, 'Parenthetical " / " inside GUE range must not split into fake brackets');

  const resolvedGue = resolveDynamicReferenceRange(
    { id: 't-gue', code: 'GUE', name: 'General Urine Examination', refRangeText: gueText },
    { gender: 'MALE', age: 35 }
  );
  assert.strictEqual(resolvedGue.text, gueText, 'GUE resolved reference range text must remain balanced and intact');

  // Top-level slash separation outside parentheses must still split cleanly
  const topLevelSlash = parseMultiBracketLegacyText('Male: 13 - 17 / Female: 12 - 15');
  assert.strictEqual(topLevelSlash.length, 2, 'Top-level " / " outside parentheses must still split into 2 brackets');

  console.log('✅ 9. Parenthetical slash preservation (GUE) & top-level slash splitting passed.');
}

// 10. Clinical Safety: Pregnancy/Gestational/Trimester ranges MUST NOT override normal baselines for non-pregnant females
{
  assert.strictEqual(isPregnancyOnlyRangeLabel('Pregnant (Gestational Diabetes threshold)'), true);
  assert.strictEqual(isPregnancyOnlyRangeLabel('1st Trimester Pregnancy'), true);
  assert.strictEqual(isPregnancyOnlyRangeLabel('3rd Trimester'), true);
  assert.strictEqual(isPregnancyOnlyRangeLabel('للحوامل'), true);
  assert.strictEqual(isPregnancyOnlyRangeLabel('Women (Non-pregnant)'), false);
  assert.strictEqual(isPregnancyOnlyRangeLabel('Non-pregnant (DVT/PE Rule-out)'), false);
  assert.strictEqual(isPregnancyOnlyRangeLabel('غير حوامل'), false);
  assert.strictEqual(isPregnancyOnlyRangeLabel('Normal Fasting'), false);

  const fbsWithPregnancy = {
    id: 't-fbs',
    code: 'FBS',
    name: 'Fasting Blood Sugar (FBS)',
    refRangeLow: 70,
    refRangeHigh: 100,
    referenceRanges: [
      { id: 'rr-1', label: 'Normal Fasting', sex: 'any', low: 70, high: 99, text: '70 - 99' },
      { id: 'rr-2', label: 'Pre-diabetes (Impaired Fasting Glucose)', sex: 'any', low: 100, high: 125, text: '100 - 125' },
      { id: 'rr-3', label: 'Diabetes threshold', sex: 'any', low: 126, high: 999, text: '>= 126' },
      { id: 'rr-4', label: 'Pregnant (Gestational Diabetes threshold)', sex: 'F', low: null, high: 92, text: '< 92' },
    ],
  };

  // Non-pregnant female with FBS = 99 MUST be NORMAL (70-99), NOT High against Pregnant < 92
  const femaleFbs99 = classifyResultRange(99, fbsWithPregnancy, { gender: 'FEMALE', age: 31 });
  assert.strictEqual(femaleFbs99.flag, 'NORMAL', `Expected FEMALE FBS=99 to be NORMAL, got ${femaleFbs99.flag}`);
  assert.strictEqual(femaleFbs99.isAbnormal, false);
  assert.strictEqual(femaleFbs99.highBound, 99);
  assert.ok(
    !String(femaleFbs99.matchedRangeText || '').toLowerCase().includes('pregnant'),
    `Matched range must not show Pregnant for non-pregnant female: ${femaleFbs99.matchedRangeText}`
  );

  // Non-pregnant female with FBS = 112 MUST be HIGH against Normal Fasting (70-99)
  const femaleFbs112 = classifyResultRange(112, fbsWithPregnancy, { gender: 'FEMALE', age: 31 });
  assert.strictEqual(femaleFbs112.flag, 'HIGH');
  assert.strictEqual(femaleFbs112.isAbnormal, true);

  // Explicit pregnancy category selection MUST still apply Pregnant < 92
  const pregnantFbs95 = classifyResultRange(95, fbsWithPregnancy, {
    gender: 'FEMALE',
    age: 31,
    selectedCategoryLabel: 'Pregnant (Gestational Diabetes threshold)',
  });
  assert.strictEqual(pregnantFbs95.flag, 'HIGH', 'Explicitly selected Pregnant bracket must flag FBS=95 as HIGH (>92)');

  // D-Dimer non-pregnant female MUST match Non-pregnant (< 500), not 1st Trimester
  const ddimerTest = {
    id: 't-ddimer',
    code: 'DDIMER',
    referenceRanges: [
      { id: 'dd-1', label: 'Non-pregnant (DVT/PE Rule-out)', sex: 'any', low: null, high: 500, text: '< 500' },
      { id: 'dd-2', label: '1st Trimester Pregnancy', sex: 'F', low: null, high: 286, text: '< 286' },
      { id: 'dd-3', label: '3rd Trimester Pregnancy', sex: 'F', low: null, high: 1700, text: '< 1700' },
    ],
  };
  const femaleDdimer = classifyResultRange(420, ddimerTest, { gender: 'FEMALE', age: 40 });
  assert.strictEqual(femaleDdimer.flag, 'NORMAL');
  assert.strictEqual(femaleDdimer.highBound, 500);

  // matchPatientReferenceRange must also skip pregnancy-only rows by default
  const matchedFbsRow = matchPatientReferenceRange(fbsWithPregnancy.referenceRanges, { gender: 'FEMALE', age: 31 });
  assert.strictEqual(matchedFbsRow?.id, 'rr-1', 'matchPatientReferenceRange must pick Normal Fasting over Pregnant row');

  // Pregnancy-exclusive test (ONLY pregnancy ranges) must still match cleanly
  const pregnancyOnlyTest = {
    id: 't-pappa',
    code: 'PAPPA',
    referenceRanges: [
      { id: 'p-1', label: '1st Trimester', sex: 'F', low: 0.5, high: 2.5, text: '0.5 - 2.5' },
    ],
  };
  const pappaRes = classifyResultRange(1.2, pregnancyOnlyTest, { gender: 'FEMALE', age: 29 });
  assert.strictEqual(pappaRes.flag, 'NORMAL');

  console.log('✅ 10. Clinical safety pregnancy-range exclusion (FBS, D-Dimer, explicit override, pregnancy-only fallback) passed.');
}

// 11. Regression: Multi-tier diagnostic ranges (RBS / FBS / HbA1c) with mixed ageMin (0 vs null), custom spelling ("Predibetic"), and print highlight arrow (&#9656;)
{
  const customRbsMixedAgeMin = {
    id: 't-rbs',
    code: 'RBS',
    name: 'Random Blood Sugar (RBS)',
    unit: 'mg/dL',
    isUserEdited: true,
    referenceRanges: [
      { id: 'rr-1', label: 'Normal', sex: 'any', ageMin: 0, ageMax: null, ageUnit: 'years', low: 90, high: 150, text: '90 - 150', isUserEdited: true },
      { id: 'rr-2', label: 'Predibetic', sex: 'any', ageMin: null, ageMax: null, ageUnit: 'years', low: 150, high: 199, text: '150 - 199', isUserEdited: true },
      { id: 'rr-3', label: 'Diabetic', sex: 'any', ageMin: null, ageMax: null, ageUnit: 'years', low: 200, high: null, text: '>= 200', isUserEdited: true },
    ],
  };

  const patient64F = { gender: 'FEMALE', age: 64, ageYears: 64 };

  // High diabetic result (215): MUST flag HIGH and match "Diabetic", NEVER "Normal"
  const rbs215 = classifyResultRange(215, customRbsMixedAgeMin, patient64F);
  assert.strictEqual(rbs215.flag, 'HIGH');
  assert.strictEqual(rbs215.arrow, '↑');
  assert.strictEqual(rbs215.matchedCategoryLabel, 'Diabetic', `Expected matchedCategoryLabel="Diabetic" for RBS=215, got ${rbs215.matchedCategoryLabel}`);
  const resolved215 = resolveDynamicReferenceRange(customRbsMixedAgeMin, patient64F, '215');
  assert.strictEqual(resolved215.matchedBracket?.id, 'rr-3');
  assert.strictEqual(resolved215.low, 90);
  assert.strictEqual(resolved215.high, 150);

  // Prediabetic result (172): MUST flag HIGH and match "Predibetic"
  const rbs172 = classifyResultRange(172, customRbsMixedAgeMin, patient64F);
  assert.strictEqual(rbs172.flag, 'HIGH');
  assert.strictEqual(rbs172.matchedCategoryLabel, 'Predibetic');

  // Normal result (115): MUST be NORMAL and match "Normal"
  const rbs115 = classifyResultRange(115, customRbsMixedAgeMin, patient64F);
  assert.strictEqual(rbs115.flag, 'NORMAL');
  assert.strictEqual(rbs115.matchedCategoryLabel, 'Normal');

  // Low hypoglycemic result (55 < 90): MUST flag LOW and NOT highlight "Normal" as matched bracket
  const rbs55 = classifyResultRange(55, customRbsMixedAgeMin, patient64F);
  assert.strictEqual(rbs55.flag, 'LOW');
  assert.strictEqual(rbs55.arrow, '↓');
  const resolved55 = resolveDynamicReferenceRange(customRbsMixedAgeMin, patient64F, '55');
  assert.strictEqual(resolved55.matchedBracket, null, 'Out-of-range low value on diagnostic tiers must not match Normal bracket');
  assert.strictEqual(resolved55.low, 90);
  assert.strictEqual(resolved55.high, 150);

  // Even when lab customizes sex/age on Normal baseline alone, shared diagnostic tiers must still match
  const rbsDemographicNormalWithSharedTiers = {
    ...customRbsMixedAgeMin,
    referenceRanges: [
      { id: 'rr-f', label: 'Normal', sex: 'F', ageMin: 18, ageMax: null, ageUnit: 'years', low: 90, high: 150, text: '90 - 150', isUserEdited: true },
      { id: 'rr-2', label: 'Predibetic', sex: 'any', ageMin: null, ageMax: null, ageUnit: 'years', low: 150, high: 199, text: '150 - 199', isUserEdited: true },
      { id: 'rr-3', label: 'Diabetic', sex: 'any', ageMin: null, ageMax: null, ageUnit: 'years', low: 200, high: null, text: '>= 200', isUserEdited: true },
    ],
  };
  assert.strictEqual(
    resolveDynamicReferenceRange(rbsDemographicNormalWithSharedTiers, patient64F, '215').matchedBracket?.id,
    'rr-3'
  );

  // Verify live PrintBody HTML rendering: &#9656; arrow must appear on Diabetic (NOT Normal) for 215,
  // nowhere on Normal for 55, and still highlight Female demographic row on Uric Acid = 7.8
  const buildPrintHtml = (testObj: any, resultValue: string) => {
    const sample = {
      id: 's-2866',
      sampleNumber: 2866,
      createdAt: '2026-12-24T17:18:00.000Z',
      patient: { id: 'p-1', name: 'فوزة حمود', gender: 'FEMALE', age: 64, ageYears: 64 },
      tests: [{ id: 'st-1', testId: testObj.id, resultValue, unit: testObj.unit, test: testObj }],
    };
    const settings = { paperSize: 'A4', labName: 'QA Lab', printRangeScope: 'ALL', groupingStyle: 'category' };
    return renderPrintBodyPages({
      sample,
      store: { samples: [], specialties: [], testGroups: [] },
      settings,
      sectionParam: 'all',
      template: 'CLASSIC',
      primaryCol: '#1e3a8a',
      textColor: '#0f172a',
      borderColor: '#cbd5e1',
      headerBgColor: '#1e3a8a',
      headerTextColor: '#ffffff',
      testNameFontSize: 12,
      resultValueFontSize: 12,
      unitFontSize: 11,
      refRangeFontSize: 11,
      resultValueFontWeight: 'bold',
      customCellPadding: '7px 10px',
      tableRowBorders: true,
      tableZebraStriping: false,
      visibleColumns: [
        { id: 'testName', label: 'Investigation', visible: true, align: 'left' },
        { id: 'result', label: 'Result', visible: true, align: 'center' },
        { id: 'unit', label: 'Unit', visible: true, align: 'center' },
        { id: 'refRange', label: 'Reference Range', visible: true, align: 'center' },
      ],
      groupByCategory: true,
      containerClass: 'report-card',
      renderWatermark: () => '',
      renderFooter: () => '',
      safePatientName: 'فوزة حمود',
      safeDoctorName: 'Self / Direct',
      safeLabName: 'QA Lab',
      safeFooter: '',
      clinicalAge: '64 Y',
      patient: sample.patient,
      doctor: null,
      headerParams: { settings, safeLabName: 'QA Lab', sampleNumber: 2866, template: 'CLASSIC', primaryCol: '#1e3a8a' } as any,
      patientBoxParams: { showPatientBox: true, safePatientName: 'فوزة حمود', safeDoctorName: 'Self / Direct', clinicalAge: '64 Y', gender: 'Female', sampleNumber: 2866, primaryCol: '#1e3a8a', settings } as any,
    }).join('\n');
  };

  const html215 = buildPrintHtml(customRbsMixedAgeMin, '215');
  assert.ok(
    /&#9656;<\/span><span[^>]*>Diabetic:<\/span>/.test(html215),
    'Printed report for RBS=215 MUST place highlight arrow (&#9656;) on Diabetic tier'
  );
  assert.ok(
    !/&#9656;<\/span><span[^>]*>Normal:<\/span>/.test(html215),
    'Printed report for RBS=215 MUST NEVER place highlight arrow (&#9656;) on Normal tier'
  );

  const html55 = buildPrintHtml(customRbsMixedAgeMin, '55');
  assert.ok(
    !/&#9656;<\/span><span[^>]*>Normal:<\/span>/.test(html55),
    'Printed report for RBS=55 (LOW) MUST NEVER place highlight arrow (&#9656;) on Normal tier'
  );

  const demographicUaTest = {
    id: 't-ua',
    code: 'UA',
    name: 'Uric Acid',
    unit: 'mg/dL',
    referenceRanges: [
      { id: 'ua-m', label: 'Male', sex: 'M', ageMin: 0, ageMax: null, ageUnit: 'years', low: 3.5, high: 7.2, text: '3.5 - 7.2' },
      { id: 'ua-f', label: 'Female', sex: 'F', ageMin: 0, ageMax: null, ageUnit: 'years', low: 2.6, high: 6.0, text: '2.6 - 6.0' },
    ],
  };
  const htmlUaHighFemale = buildPrintHtml(demographicUaTest, '7.8');
  assert.ok(
    /&#9656;<\/span><span[^>]*>Female:<\/span>/.test(htmlUaHighFemale),
    'Demographic Female bracket MUST still carry highlight arrow (&#9656;) even when result is HIGH'
  );

  console.log('✅ 11. Multi-tier diagnostic range matching & print highlight arrow regression passed.');
}

console.log('🎉 ALL Range Classification Unit Tests PASSED Successfully!\n');
