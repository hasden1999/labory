import assert from 'node:assert';
import {
  DEFAULT_AMH_BRACKETS,
  DEFAULT_BHCG_BRACKETS,
  sanitizeSpecializedFormRanges,
  mergeSpecializedFormRangesPatch,
  resolveAmhEffectiveRanges,
  matchAmhBracketForAge,
  resolveBhcgEffectiveRanges,
  resolveGueEffectiveRanges,
  resolveSfaEffectiveRanges,
  resolveCoagEffectiveRanges,
  resolveOgttEffectiveRanges,
  resolveHvsEffectiveRanges,
  hasSpecializedRangeCustomization,
} from '../../apps/web/src/lib/specializedFormRanges';
import { evaluateGueParameter } from '../../apps/web/src/lib/gueEvaluation';
import {
  DEFAULT_SEMEN_DATA,
  computeSemenDerivedMetrics,
  serializeSemen,
} from '../../apps/web/src/lib/semenReportModel';
import { parseMultiSegmentRefRangeText } from '../../apps/web/src/lib/refRangeTextParser';
import {
  renderPrintBodyPages,
  type PrintBodyParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

console.log('🧪 Starting Specialized Form Reference Ranges & Catalog Multi-Range Tests...');

function createPrintParams(
  tests: any[],
  settings: Record<string, any> = {},
  patientOverride: Partial<{ name: string; age: number; gender: string }> = {}
): PrintBodyParams {
  const patient = {
    id: 'p-spec-1',
    name: patientOverride.name || 'Noor Hasan',
    age: patientOverride.age ?? 28,
    gender: patientOverride.gender || 'F',
  };
  const sample = {
    id: 'sample-spec-1',
    sampleNumber: 2055,
    createdAt: '2026-12-07T10:00:00.000Z',
    patient,
    tests,
  };
  return {
    sample,
    store: { settings, supervisors: [], tests: [] },
    settings: { paperSize: 'A4', labName: 'Al-Shifa Lab', ...settings },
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
    tableZebraStriping: true,
    visibleColumns: [],
    groupByCategory: true,
    paperSize: 'A4',
    containerClass: 'page-container a4',
    renderWatermark: () => '',
    renderFooter: () => '<footer>Verified Lab Footer</footer>',
    safePatientName: patient.name,
    safeDoctorName: 'Dr. Ali',
    safeLabName: 'Al-Shifa Lab',
    safeFooter: 'Verified Lab Footer',
    clinicalAge: `${patient.age} Years`,
    patient,
    doctor: { name: 'Dr. Ali' },
    headerParams: {
      settings,
      safeLabName: 'Al-Shifa Lab',
      safeLabSubtitle: 'Medical Laboratory',
      safeAddress: 'Baghdad',
      safePhone: '07700000000',
      safeDocName: 'Dr. Ali',
      safeDocTitle: 'Director',
      safeLicense: '1234',
      paperSize: 'A4',
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: patient.name,
      safeDoctorName: 'Dr. Ali',
      clinicalAge: `${patient.age} Years`,
      gender: patient.gender === 'M' ? 'Male' : 'Female',
      sampleNumber: 2055,
      primaryCol: '#0f766e',
      createdAt: '2026-12-07T10:00:00.000Z',
      paperSize: 'A4',
    },
  };
}

// ============================================================================
// 1. Sanitize & Merge Patch Invariants
// ============================================================================
{
  const initial = sanitizeSpecializedFormRanges({
    amh: {
      mode: 'BRACKETS',
      brackets: [
        { id: 'r1', label: 'Reproductive', minAge: 18, maxAge: 35, low: 1.5, high: 6.5, rangeText: '1.50 - 6.50' },
        { id: 'r2', label: 'Over 35', minAge: 36, maxAge: 100, low: 0.5, high: 3.5, rangeText: '0.50 - 3.50' },
      ],
    },
    gue: {
      pusCells: { normalRange: '0 - 3 /HPF', maxCount: 3 },
    },
  });

  assert.strictEqual(initial.amh?.brackets?.length, 2, 'AMH should retain 2 sanitized brackets');
  assert.strictEqual(initial.gue?.pusCells?.maxCount, 3, 'GUE should retain custom pusCells maxCount');

  // Patching SFA must NOT overwrite AMH or GUE
  const afterSfaPatch = mergeSpecializedFormRangesPatch(initial, {
    sfa: { volumeMin: 2.0, concentrationMin: 20 },
  });
  assert.strictEqual(afterSfaPatch.amh?.brackets?.length, 2, 'Patching SFA must preserve AMH');
  assert.strictEqual(afterSfaPatch.gue?.pusCells?.maxCount, 3, 'Patching SFA must preserve GUE');
  assert.strictEqual(afterSfaPatch.sfa?.volumeMin, 2.0, 'SFA volumeMin should be updated');

  // Resetting GUE with null removes ONLY GUE
  const afterGueReset = mergeSpecializedFormRangesPatch(afterSfaPatch, { gue: null });
  assert.strictEqual(afterGueReset.gue, undefined, 'Resetting GUE with null should delete gue key');
  assert.strictEqual(afterGueReset.amh?.brackets?.length, 2, 'Resetting GUE must preserve AMH');
  assert.strictEqual(afterGueReset.sfa?.volumeMin, 2.0, 'Resetting GUE must preserve SFA');

  assert.strictEqual(hasSpecializedRangeCustomization({ specializedFormRanges: afterGueReset }, 'amh'), true);
  assert.strictEqual(hasSpecializedRangeCustomization({ specializedFormRanges: afterGueReset }, 'gue'), false);
  console.log('  ✅ 1. Sanitize & partial merge/reset patch passed');
}

// ============================================================================
// 2. AMH — Defaults, Settings Override (BRACKETS + GENERAL + pmol/L), Catalog Fallback
// ============================================================================
{
  const defaultAmh = resolveAmhEffectiveRanges({}, undefined, 'ng/mL');
  assert.strictEqual(defaultAmh.source, 'DEFAULT');
  assert.strictEqual(defaultAmh.brackets.length, DEFAULT_AMH_BRACKETS.length);

  // Priority 2: User-edited catalog ranges (2 rows) print instead of 8 defaults
  const catalogAmhTest = {
    id: 'st-amh-1',
    resultValue: JSON.stringify({ _formType: 'AMH', amhValue: '3.2', unit: 'ng/mL', method: 'ECLIA' }),
    test: {
      id: 't-amh',
      code: 'AMH',
      name: 'Anti-Müllerian Hormone (AMH)',
      unit: 'ng/mL',
      isUserEdited: true,
      referenceRanges: [
        { label: 'Reproductive (18-35y)', ageMin: 18, ageMax: 35, low: 1.5, high: 6.0, text: '1.5 - 6.0', isUserEdited: true },
        { label: 'Low Reserve (>35y)', ageMin: 36, ageMax: 100, low: 0.3, high: 2.5, text: '0.3 - 2.5', isUserEdited: true },
      ],
    },
  };
  const catResolved = resolveAmhEffectiveRanges({}, catalogAmhTest.test, 'ng/mL');
  assert.strictEqual(catResolved.source, 'CATALOG');
  assert.strictEqual(catResolved.brackets.length, 2);

  const catHtml = renderPrintBodyPages(createPrintParams([catalogAmhTest], {}, { age: 28, gender: 'F' })).join('\n');
  assert.ok(catHtml.includes('Reproductive (18-35y)'), 'Catalog-edited AMH row 1 should appear in print HTML');
  assert.ok(catHtml.includes('Low Reserve (&gt;35y)'), 'Catalog-edited AMH row 2 should appear escaped in print HTML');
  assert.ok(!catHtml.includes('From 40-44 years'), 'Hardcoded 8-row default AMH brackets must NOT appear when catalog is customized');

  // Priority 1: Settings specializedFormRanges.amh (GENERAL mode) overrides catalog
  const generalSettings = {
    specializedFormRanges: {
      amh: {
        mode: 'GENERAL',
        generalRange: { label: 'Lab Standard AMH', low: 1.2, high: 4.5, rangeText: '1.20 - 4.50' },
      },
    },
  };
  const generalResolved = resolveAmhEffectiveRanges(generalSettings, catalogAmhTest.test, 'ng/mL');
  assert.strictEqual(generalResolved.source, 'SETTINGS');
  assert.strictEqual(generalResolved.mode, 'GENERAL');
  assert.strictEqual(generalResolved.brackets.length, 1);

  const generalHtml = renderPrintBodyPages(
    createPrintParams([catalogAmhTest], generalSettings, { age: 28, gender: 'F' })
  ).join('\n');
  assert.ok(generalHtml.includes('Lab Standard AMH'), 'Settings GENERAL mode AMH label must appear in print HTML');
  assert.ok(generalHtml.includes('1.20 - 4.50'), 'Settings GENERAL mode AMH range must appear in print HTML');
  assert.ok(!generalHtml.includes('Reproductive (18-35y)'), 'Settings override must take precedence over catalog rows');

  // pmol/L unit scaling from ng/mL custom ranges
  const pmolResolved = resolveAmhEffectiveRanges(generalSettings, undefined, 'pmol/L');
  assert.strictEqual(pmolResolved.brackets[0].low, Number((1.2 * 7.14).toFixed(2)));
  assert.strictEqual(pmolResolved.brackets[0].high, Number((4.5 * 7.14).toFixed(2)));

  // Age bracket matching
  const matched = matchAmhBracketForAge(catResolved.brackets, 28);
  assert.strictEqual(matched?.label, 'Reproductive (18-35y)');
  console.log('  ✅ 2. AMH defaults, catalog fallback, settings override (BRACKETS/GENERAL/pmol/L) passed');
}

// ============================================================================
// 3. Total β-HCG — Settings Override & Catalog Fallback in PrintBody
// ============================================================================
{
  const defaultBhcg = resolveBhcgEffectiveRanges({});
  assert.strictEqual(defaultBhcg.brackets.length, DEFAULT_BHCG_BRACKETS.length);

  const bhcgSampleTest = {
    id: 'st-bhcg-1',
    resultValue: JSON.stringify({ _formType: 'BHCG', bhcgValue: '120', unit: 'mIU/mL' }),
    test: {
      id: 't-bhcg',
      code: 'BHCG',
      name: 'Total Beta-HCG',
      unit: 'mIU/mL',
      isUserEdited: true,
      referenceRanges: [
        { label: 'Non-Pregnant Custom', low: 0, high: 4, text: '< 4.0', isUserEdited: true },
        { label: 'Pregnant Custom', low: 25, high: 50000, text: '25 - 50,000', isUserEdited: true },
      ],
    },
  };

  const catBhcgHtml = renderPrintBodyPages(createPrintParams([bhcgSampleTest], {})).join('\n');
  assert.ok(catBhcgHtml.includes('Non-Pregnant Custom'), 'Catalog-edited β-HCG row 1 must print');
  assert.ok(catBhcgHtml.includes('Pregnant Custom'), 'Catalog-edited β-HCG row 2 must print');
  assert.ok(!catBhcgHtml.includes('25 – 40 Weeks'), 'Hardcoded 10-row default β-HCG must not override catalog rows');

  const customBhcgSettings = {
    specializedFormRanges: {
      bhcg: {
        brackets: [
          { id: 'b1', week: 'Negative Baseline', rangeText: '< 3.0', phase: 'Baseline', min: 0, max: 3, isPregnant: false },
          { id: 'b2', week: 'Early Gestation', rangeText: '50 - 500', phase: 'Early', min: 50, max: 500, isPregnant: true },
        ],
      },
    },
  };
  const customBhcgHtml = renderPrintBodyPages(createPrintParams([bhcgSampleTest], customBhcgSettings)).join('\n');
  assert.ok(customBhcgHtml.includes('Negative Baseline'), 'Settings β-HCG row 1 must print');
  assert.ok(customBhcgHtml.includes('Early Gestation'), 'Settings β-HCG row 2 must print');
  assert.ok(!customBhcgHtml.includes('Non-Pregnant Custom'), 'Settings β-HCG must override catalog fallback');
  console.log('  ✅ 3. Total β-HCG settings override & catalog fallback passed');
}

// ============================================================================
// 4. G.U.E — Custom Labels & Numeric Thresholds in Evaluator & PrintBody
// ============================================================================
{
  const gueSettings = {
    specializedFormRanges: {
      gue: {
        color: { normalRange: 'Straw Yellow' },
        spGravity: { normalRange: '1.010 - 1.025', low: 1.01, high: 1.025 },
        reactionPh: { normalRange: '5.0 - 7.5', low: 5.0, high: 7.5 },
        pusCells: { normalRange: '0 - 3 /HPF', maxCount: 3 },
        rbcs: { normalRange: '0 - 1 /HPF', maxCount: 1 },
      },
    },
  };
  const gueResolved = resolveGueEffectiveRanges(gueSettings);

  // Pus = 4-5 is NORMAL under default (<=5) but HIGH under custom maxCount=3!
  const defaultPusEval = evaluateGueParameter('pus', '4-5', 'microscopic');
  const customPusEval = evaluateGueParameter('pus', '4-5', 'microscopic', undefined, gueResolved);
  assert.strictEqual(defaultPusEval.isAbnormal, false, '4-5 pus should be NORMAL under default <=5');
  assert.strictEqual(customPusEval.isAbnormal, true, '4-5 pus should be HIGH under custom maxCount=3');
  assert.strictEqual(customPusEval.flag, 'HIGH');

  // Sp.Gr = 1.007 is NORMAL under default (1.005-1.030) but LOW under custom (1.010-1.025)!
  const defaultSgEval = evaluateGueParameter('spGravity', '1.007', 'physical');
  const customSgEval = evaluateGueParameter('spGravity', '1.007', 'physical', undefined, gueResolved);
  assert.strictEqual(defaultSgEval.isAbnormal, false);
  assert.strictEqual(customSgEval.flag, 'LOW');

  const gueText = [
    '[GENERAL URINE EXAMINATION - G.U.E]',
    'PHYSICAL: Color: Yellow | Clarity: Clear | Sp.Gr: 1.007 | pH: 6.0 | Volume: Random | Odor: Normal',
    'CHEMICAL: Protein: Nil | Sugar: Nil | Ketones: Negative | Bilirubin: Negative | Urob: Normal | Blood: Negative | Nitrite: Negative | Leukocytes: Negative',
    'MICROSCOPIC: Pus: 4-5 /HPF | RBCs: 0-1 /HPF | Epith: Few',
  ].join('\n');

  const gueHtml = renderPrintBodyPages(
    createPrintParams([{ id: 'st-gue-1', resultValue: gueText, test: { code: 'GUE', name: 'General Urine Examination' } }], gueSettings)
  ).join('\n');
  assert.ok(gueHtml.includes('Straw Yellow'), 'Custom GUE color range must appear in print HTML');
  assert.ok(gueHtml.includes('1.010 - 1.025'), 'Custom GUE Sp.Gr range must appear in print HTML');
  assert.ok(gueHtml.includes('0 - 3 /HPF'), 'Custom GUE Pus range must appear in print HTML');
  assert.ok(gueHtml.includes('↓'), 'Custom Sp.Gr low threshold should flag 1.007 with ↓ arrow');
  assert.ok(gueHtml.includes('↑'), 'Custom Pus maxCount=3 threshold should flag 4-5 with ↑ arrow');
  console.log('  ✅ 4. G.U.E custom labels & numeric cutoffs passed');
}

// ============================================================================
// 5. S.F.A — Custom WHO Cutoffs in Derived Metrics & SfaPrintTemplate
// ============================================================================
{
  const sfaSettings = {
    sfaReportTemplate: 'ADVANCED_3PAGE',
    specializedFormRanges: {
      sfa: {
        abstinenceText: '3-5 d',
        volumeMin: 2.0,
        liquefactionMax: 45,
        phMin: 7.4,
        concentrationMin: 20,
        totalCountMin: 45,
        vitalityMin: 60,
        progressiveABMin: 35,
        totalMotilityMin: 45,
        normalMorphologyMin: 6,
      },
    },
  };
  const sfaRef = resolveSfaEffectiveRanges(sfaSettings);
  const sfaData = {
    ...DEFAULT_SEMEN_DATA,
    volume: '1.8', // Normal under default (>=1.4), abnormal under custom (>=2.0)
    concentration: '18', // Normal under default (>=16), abnormal under custom (>=20)
    rapidProgressivePR: '18',
    slowProgressivePR: '14', // A+B = 32% (normal >=30, abnormal under custom >=35)
    nonProgressiveNP: '12', // Total = 44% (normal >=42, abnormal under custom >=45)
    immotileIM: '56',
    vitalityViability: '58', // Normal >=54, abnormal under custom >=60
    normalForms: '5', // Normal >=4, abnormal under custom >=6
  };

  const defaultMetrics = computeSemenDerivedMetrics(sfaData);
  const customMetrics = computeSemenDerivedMetrics(sfaData, sfaRef);
  assert.strictEqual(defaultMetrics.abnormal.volume, false);
  assert.strictEqual(customMetrics.abnormal.volume, true);
  assert.strictEqual(defaultMetrics.abnormal.concentration, false);
  assert.strictEqual(customMetrics.abnormal.concentration, true);
  assert.strictEqual(defaultMetrics.abnormal.gradeAB, false);
  assert.strictEqual(customMetrics.abnormal.gradeAB, true);
  assert.strictEqual(defaultMetrics.abnormal.vitality, false);
  assert.strictEqual(customMetrics.abnormal.vitality, true);

  const sfaHtml = renderPrintBodyPages(
    createPrintParams(
      [{ id: 'st-sfa-1', resultValue: serializeSemen(sfaData), test: { code: 'SFA', name: 'Seminal Fluid Analysis' } }],
      sfaSettings,
      { gender: 'M', age: 30 }
    )
  ).join('\n');
  assert.ok(sfaHtml.includes('(3-5 d)'), 'Custom SFA abstinence text must appear in print HTML');
  assert.ok(sfaHtml.includes('(&gt;=2 mL)'), 'Custom SFA volumeMin must appear in print HTML');
  assert.ok(sfaHtml.includes('&ge; 35%'), 'Custom SFA progressiveABMin must appear in print HTML');
  assert.ok(sfaHtml.includes('&ge; 45%'), 'Custom SFA totalMotilityMin must appear in print HTML');
  assert.ok(sfaHtml.includes('&ge; 6%'), 'Custom SFA normalMorphologyMin must appear in print HTML');
  console.log('  ✅ 5. S.F.A custom WHO cutoffs & print template passed');
}

// ============================================================================
// 6. COAG_PROFILE, OGTT_CURVE, HVS_SWAB — Custom Ranges in PrintBody
// ============================================================================
{
  // COAG_PROFILE
  const coagSettings = {
    specializedFormRanges: {
      coag: {
        pt: { ref: '10.5 - 14.0', low: 10.5, high: 14.0 },
        aptt: { ref: '24.0 - 38.0', low: 24.0, high: 38.0 },
      },
    },
  };
  const coagResolved = resolveCoagEffectiveRanges(coagSettings, '12.5');
  assert.strictEqual(coagResolved.find((r) => r.key === 'pt')?.ref, '10.5 - 14.0 (Control: 12.5 sec)');

  const coagHtml = renderPrintBodyPages(
    createPrintParams(
      [
        {
          id: 'st-coag-1',
          resultValue: JSON.stringify({
            _formType: 'COAG_PROFILE',
            ptPatient: '13.8',
            ptControl: '12.5',
            isi: '1.1',
            inr: '1.11',
            aptt: '36.5',
          }),
          test: { code: 'COAG-PROFILE', name: 'Coagulation Profile' },
        },
      ],
      coagSettings
    )
  ).join('\n');
  assert.ok(coagHtml.includes('10.5 - 14.0 (Control: 12.5 sec)'), 'Custom PT reference range must print');
  assert.ok(coagHtml.includes('24.0 - 38.0'), 'Custom aPTT reference range must print');

  // OGTT_CURVE
  const ogttSettings = {
    specializedFormRanges: {
      ogtt: {
        '0': { refText: '65 - 95 mg/dL (Pregnancy Fasting)', lowCutoff: 65, highCutoff: 95 },
        '60': { refText: '< 170 mg/dL', lowCutoff: 65, highCutoff: 170 },
        '120': { refText: '< 153 mg/dL (IADPSG)', lowCutoff: 65, highCutoff: 153 },
      },
    },
  };
  const ogttResolved = resolveOgttEffectiveRanges(ogttSettings);
  assert.strictEqual(ogttResolved.find((r) => r.key === '120')?.highCutoff, 153);

  const ogttHtml = renderPrintBodyPages(
    createPrintParams(
      [
        {
          id: 'st-ogtt-1',
          resultValue: JSON.stringify({
            _formType: 'OGTT_CURVE',
            fastingBlood: '97', // Normal under 99, HIGH under custom 95!
            hour1Blood: '160',
            hour2Blood: '145',
          }),
          test: { code: 'OGTT-CURVE', name: 'Oral Glucose Tolerance Test (OGTT)' },
        },
      ],
      ogttSettings
    )
  ).join('\n');
  assert.ok(ogttHtml.includes('65 - 95 mg/dL (Pregnancy Fasting)'), 'Custom OGTT fasting ref must print');
  assert.ok(ogttHtml.includes('&lt; 153 mg/dL (IADPSG)'), 'Custom OGTT 2h ref must print safely escaped');

  // HVS_SWAB
  const hvsSettings = {
    specializedFormRanges: {
      hvs: {
        pusCells: '0 - 4 /HPF (Lab Custom)',
        bacterialFlora: 'Predominant Lactobacilli',
      },
    },
  };
  const hvsResolved = resolveHvsEffectiveRanges(hvsSettings);
  assert.strictEqual(hvsResolved.pusCells, '0 - 4 /HPF (Lab Custom)');

  const hvsHtml = renderPrintBodyPages(
    createPrintParams(
      [
        {
          id: 'st-hvs-1',
          resultValue: JSON.stringify({
            _formType: 'HVS_SWAB',
            color: 'Whitish',
            pusCells: 'Few (0-2)',
            bacterialFlora: 'Normal Lactobacilli',
          }),
          test: { code: 'HVS-SWAB', name: 'High Vaginal Swab (H.V.Swab)' },
        },
      ],
      hvsSettings
    )
  ).join('\n');
  assert.ok(hvsHtml.includes('0 - 4 /HPF (Lab Custom)'), 'Custom HVS pusCells ideal range must print');
  assert.ok(hvsHtml.includes('Predominant Lactobacilli'), 'Custom HVS bacterialFlora ideal range must print');
  console.log('  ✅ 6. COAG_PROFILE, OGTT_CURVE, and HVS_SWAB custom print ranges passed');
}

// ============================================================================
// 7. Catalog Multi-Segment refRangeText Parser
// ============================================================================
{
  const mfRows = parseMultiSegmentRefRangeText('Male: 20 - 250 | Female: 10 - 120', 'ng/mL');
  assert.ok(mfRows && mfRows.length === 2);
  assert.strictEqual(mfRows[0].sex, 'M');
  assert.strictEqual(mfRows[0].low, 20);
  assert.strictEqual(mfRows[0].high, 250);
  assert.strictEqual(mfRows[1].sex, 'F');
  assert.strictEqual(mfRows[1].low, 10);
  assert.strictEqual(mfRows[1].high, 120);

  const homaRows = parseMultiSegmentRefRangeText(
    'Normal: < 2.0 | Insulin Resistance: 2.0 - 2.9 | Significant IR: >= 3.0',
    'Index'
  );
  assert.ok(homaRows && homaRows.length === 3);
  assert.strictEqual(homaRows[0].label, 'Normal');
  assert.strictEqual(homaRows[0].low, null);
  assert.strictEqual(homaRows[0].high, 2);
  assert.strictEqual(homaRows[1].low, 2);
  assert.strictEqual(homaRows[1].high, 2.9);
  assert.strictEqual(homaRows[2].low, 3);
  assert.strictEqual(homaRows[2].high, null);

  const reversedRows = parseMultiSegmentRefRangeText(
    '< 0.5: Low Risk | 0.5 - 1.5: Indeterminate | > 1.5: High Risk',
    null
  );
  assert.ok(reversedRows && reversedRows.length === 3);
  assert.strictEqual(reversedRows[0].label, 'Low Risk');
  assert.strictEqual(reversedRows[0].high, 0.5);
  assert.strictEqual(reversedRows[2].label, 'High Risk');
  assert.strictEqual(reversedRows[2].low, 1.5);

  const qualRows = parseMultiSegmentRefRangeText(
    'Negative (< 10 mIU/mL) | Positive (>= 25 mIU/mL)',
    'mIU/mL'
  );
  assert.ok(qualRows && qualRows.length === 2);
  assert.strictEqual(qualRows[0].valueType, 'text');
  assert.strictEqual(qualRows[0].label, 'General');
  assert.strictEqual(qualRows[0].text, 'Negative (< 10 mIU/mL)');
  assert.strictEqual(qualRows[1].text, 'Positive (>= 25 mIU/mL)');

  const singleRow = parseMultiSegmentRefRangeText('70 - 99', 'mg/dL');
  assert.strictEqual(singleRow, null, 'Single-segment string must return null');
  console.log('  ✅ 7. Catalog multi-segment refRangeText parser passed');
}

console.log('🎉 All Specialized Form Reference Ranges & Catalog Multi-Range Tests PASSED!');
