import assert from 'node:assert';
import {
  encodeManualFlagOverride,
  encodeQualitativeRuleInNote,
  evaluateQualitativeClinicalResult,
  parseManualFlagOverride,
  parseQualitativeRuleFromNote,
  stripManualFlagFromTechnicianNotes,
  stripQualitativeRuleFromNote,
} from '../../packages/domain/src/qualitativeEvaluation';
import { evaluateClinicalResult } from '../../apps/web/src/lib/formatters';
import {
  evaluateQualitativeResult,
  getQualitativeOptionsForTest,
} from '../../apps/web/src/lib/qualitativeResultOptions';
import {
  evaluateGueParameter,
  parseGueFlagOverrides,
  serializeGueFlagOverrides,
} from '../../apps/web/src/lib/gueEvaluation';
import {
  evaluateGseParameter,
  parseGseFlagOverrides,
  serializeGseFlagOverrides,
} from '../../apps/web/src/lib/gseEvaluation';
import {
  evaluateBloodFilmSection,
  evaluateBodyFluidParameter,
  extractClinicalFieldFlags,
} from '../../apps/web/src/lib/bodyFluidEvaluation';
import {
  DEFAULT_GSE_DATA,
  parseGse,
  serializeGse,
} from '../../apps/web/src/components/workstations/GseModal';
import {
  renderPrintBodyPages,
  type PrintBodyParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

console.log('🧪 Starting Qualitative & Ready-Made Forms Unified Coloring Tests...');

function createBasePrintParams(tests: any[], paperSize: 'A4' | 'A5' = 'A4'): PrintBodyParams {
  const sample = {
    id: 'sample-qual-1',
    sampleNumber: 2050,
    createdAt: '2026-12-06T09:00:00.000Z',
    patient: { id: 'p-1', name: 'Noor Hassan', age: 29, gender: 'F' },
    tests,
  };
  return {
    sample,
    store: { settings: {}, supervisors: [], tests: [] },
    settings: { paperSize, labName: 'Al-Noor Lab' },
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
    visibleColumns: [
      { id: 'testName', label: 'INVESTIGATION', visible: true, align: 'left' },
      { id: 'result', label: 'RESULT', visible: true, align: 'left' },
      { id: 'unit', label: 'UNIT', visible: true, align: 'left' },
      { id: 'refRange', label: 'REFERENCE RANGE', visible: true, align: 'left' },
    ],
    groupByCategory: true,
    paperSize,
    containerClass: paperSize === 'A5' ? 'page-container a5' : 'page-container a4',
    renderWatermark: () => '',
    renderFooter: () => '<footer>Verified Lab Footer</footer>',
    safePatientName: 'Noor Hassan',
    safeDoctorName: 'Dr. Ali',
    safeLabName: 'Al-Noor Lab',
    safeFooter: 'Verified Lab Footer',
    clinicalAge: '29 Years',
    patient: sample.patient,
    doctor: { name: 'Dr. Ali' },
    headerParams: {
      settings: {},
      safeLabName: 'Al-Noor Lab',
      safeLabSubtitle: 'Medical Laboratory',
      safeAddress: 'Baghdad',
      safePhone: '07700000000',
      safeDocName: 'Dr. Ali',
      safeDocTitle: 'Director',
      safeLicense: '1234',
      paperSize,
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: 'Noor Hassan',
      safeDoctorName: 'Dr. Ali',
      clinicalAge: '29 Years',
      gender: 'Female',
      sampleNumber: 2050,
      primaryCol: '#0f766e',
      createdAt: '2026-12-06T09:00:00.000Z',
      paperSize,
    },
  };
}

// 1. Metadata roundtrip in ReferenceRange.note & SampleTest.technicianNotes (zero schema change)
{
  const encoded = encodeQualitativeRuleInNote(
    {
      policy: 'CUSTOM',
      normalValues: ['Negative', '1:40', '1:80'],
      borderlineValues: ['Borderline'],
      abnormalValues: ['1:160', '1:320'],
    },
    'Widal clinical note'
  );
  assert.ok(encoded && encoded.includes('Widal clinical note'));
  const parsed = parseQualitativeRuleFromNote(encoded);
  assert.strictEqual(parsed?.policy, 'CUSTOM');
  assert.deepStrictEqual(parsed?.normalValues, ['Negative', '1:40', '1:80']);
  assert.deepStrictEqual(parsed?.borderlineValues, ['Borderline']);
  assert.deepStrictEqual(parsed?.abnormalValues, ['1:160', '1:320']);
  assert.strictEqual(stripQualitativeRuleFromNote(encoded), 'Widal clinical note');

  // AUTO clears metadata while preserving human note
  const cleared = encodeQualitativeRuleInNote({ policy: 'AUTO' }, encoded);
  assert.strictEqual(cleared, 'Widal clinical note');
  assert.strictEqual(parseQualitativeRuleFromNote(cleared), null);

  // Manual flag override roundtrip in technicianNotes
  const techAbn = encodeManualFlagOverride('ABNORMAL', 'Checked under microscope');
  assert.strictEqual(parseManualFlagOverride(techAbn), 'ABNORMAL');
  assert.strictEqual(stripManualFlagFromTechnicianNotes(techAbn), 'Checked under microscope');
  const techNorm = encodeManualFlagOverride('NORMAL', techAbn);
  assert.strictEqual(parseManualFlagOverride(techNorm), 'NORMAL');
  const techAuto = encodeManualFlagOverride('AUTO', techNorm);
  assert.strictEqual(parseManualFlagOverride(techAuto), 'AUTO');
  assert.strictEqual(techAuto, 'Checked under microscope');

  console.log('✅ 1. Metadata roundtrip (ReferenceRange.note & technicianNotes) passed.');
}

// 2. Screen & Print parity: Positive is NOT red for Pregnancy, Anti-HBs, Blood Group, or POSITIVE_IS_NORMAL; IS red for HBsAg
{
  const pregTest = {
    id: 't-preg',
    code: 'PREG-QUAL',
    name: 'Pregnancy Test (Urine hCG)',
    refRangeText: 'Negative: Non-pregnant | Positive: Pregnant',
  };
  const antiHbsTest = {
    id: 't-hbsab',
    code: 'HBSAB',
    name: 'Anti-HBs (Protective Antibody)',
    refRangeText: 'Positive: Immune | Negative: Non-immune',
  };
  const hbsagTest = {
    id: 't-hbsag',
    code: 'HBSAG',
    name: 'Hepatitis B Surface Antigen (HBsAg)',
    refRangeText: 'Negative',
  };
  const customPosNormalTest = {
    id: 't-g6pd-qual',
    code: 'G6PD-Q',
    name: 'G6PD Qualitative Screen',
    referenceRanges: [
      {
        label: 'General',
        sex: 'any',
        low: null,
        high: null,
        text: 'Positive',
        note: encodeQualitativeRuleInNote({ policy: 'POSITIVE_IS_NORMAL' }),
      },
    ],
  };

  // Clinical evaluator checks
  assert.strictEqual(evaluateClinicalResult('Positive', pregTest).isAbnormal, false, 'Pregnancy Positive must NOT be abnormal');
  assert.strictEqual(evaluateClinicalResult('Positive', antiHbsTest).isAbnormal, false, 'Anti-HBs Positive must NOT be abnormal');
  assert.strictEqual(evaluateClinicalResult('Positive', hbsagTest).isAbnormal, true, 'HBsAg Positive MUST be abnormal');
  assert.strictEqual(evaluateClinicalResult('Positive', customPosNormalTest).isAbnormal, false, 'POSITIVE_IS_NORMAL Positive must be normal');
  assert.strictEqual(evaluateClinicalResult('Negative', customPosNormalTest).isAbnormal, true, 'POSITIVE_IS_NORMAL Negative MUST be abnormal');

  // PrintBody HTML verification
  const pregHtml = renderPrintBodyPages(
    createBasePrintParams([{ id: 'st-1', testId: 't-preg', test: pregTest, resultValue: 'Positive' }])
  )[0];
  assert.ok(!pregHtml.includes('#dc2626'), 'Printed Pregnancy Positive must NEVER color red (#dc2626)');

  const antiHbsHtml = renderPrintBodyPages(
    createBasePrintParams([{ id: 'st-2', testId: 't-hbsab', test: antiHbsTest, resultValue: 'Positive' }])
  )[0];
  assert.ok(!antiHbsHtml.includes('#dc2626'), 'Printed Anti-HBs Positive must NEVER color red (#dc2626)');

  const g6pdPosHtml = renderPrintBodyPages(
    createBasePrintParams([{ id: 'st-3', testId: 't-g6pd-qual', test: customPosNormalTest, resultValue: 'Positive' }])
  )[0];
  assert.ok(!g6pdPosHtml.includes('#dc2626'), 'Printed POSITIVE_IS_NORMAL test with Positive must NOT color red');

  const g6pdNegHtml = renderPrintBodyPages(
    createBasePrintParams([{ id: 'st-4', testId: 't-g6pd-qual', test: customPosNormalTest, resultValue: 'Negative' }])
  )[0];
  assert.ok(g6pdNegHtml.includes('#dc2626'), 'Printed POSITIVE_IS_NORMAL test with Negative MUST color red');

  // Smart fallback inference from Normal Range = "Positive" without explicit policy tag
  const inferredPosTest = {
    id: 't-inferred-pos',
    code: 'CUSTOM-ENZ',
    name: 'Custom Enzyme Presence',
    refRangeText: 'Positive',
  };
  assert.strictEqual(evaluateClinicalResult('Positive', inferredPosTest).isAbnormal, false);
  assert.strictEqual(evaluateClinicalResult('Negative', inferredPosTest).isAbnormal, true);

  console.log('✅ 2. Screen & Print parity across Pregnancy, Anti-HBs, HBsAg, and POSITIVE_IS_NORMAL passed.');
}

// 3. Combined Antibody Subfields (Rubella IgG/IgM): IgG Positive = Immune (NOT red), IgM Positive = Acute Infection (RED!)
{
  const rubellaDual = {
    id: 't-rub-dual',
    code: 'RUB-DUAL',
    name: 'Rubella IgG / IgM',
    refRangeText: 'Negative',
  };

  // UI evaluation: IgG Positive + IgM Negative -> NOT abnormal
  const uiImmuneOnly = evaluateQualitativeResult('IgG: Positive | IgM: Negative', rubellaDual);
  assert.ok(uiImmuneOnly && uiImmuneOnly.isAbnormal === false, 'Rubella IgG Positive + IgM Negative must be normal (immune)');

  // UI evaluation: IgG Negative + IgM Positive -> ABNORMAL (acute infection)
  const uiAcute = evaluateQualitativeResult('IgG: Negative | IgM: Positive', rubellaDual);
  assert.ok(uiAcute && uiAcute.isAbnormal === true, 'Rubella IgM Positive MUST be abnormal');

  // PrintBody split rows: IgG Positive prints black, IgM Positive prints red
  const printHtml = renderPrintBodyPages(
    createBasePrintParams([
      { id: 'st-rub', testId: 't-rub-dual', test: rubellaDual, resultValue: 'IgG: Positive | IgM: Positive' },
    ])
  )[0];
  const iggRowIdx = printHtml.indexOf('Rubella - IgG');
  const igmRowIdx = printHtml.indexOf('Rubella - IgM');
  assert.ok(iggRowIdx > -1 && igmRowIdx > -1, 'Split Rubella IgG and IgM rows must exist');
  const iggRowSlice = printHtml.slice(iggRowIdx, igmRowIdx);
  const igmRowSlice = printHtml.slice(igmRowIdx, igmRowIdx + 600);
  assert.ok(!iggRowSlice.includes('#dc2626'), 'Rubella - IgG Positive row must NOT print red');
  assert.ok(igmRowSlice.includes('#dc2626'), 'Rubella - IgM Positive row MUST print red');

  console.log('✅ 3. Combined IgG / IgM subfield-aware coloring (Screen & Print) passed.');
}

// 4. Custom rules, Titer cutoffs (< 1:160), and Manual Technician Flag Override
{
  // Titer cutoff inference
  const widalTest = {
    id: 't-widal',
    code: 'WIDAL',
    name: 'Widal Test',
    refRangeText: '< 1:160',
  };
  assert.strictEqual(evaluateQualitativeClinicalResult('Positive (1:80)', widalTest)?.isAbnormal, false, '1:80 < 1:160 must be normal');
  assert.strictEqual(evaluateQualitativeClinicalResult('Positive (1:160)', widalTest)?.isAbnormal, true, '1:160 >= 1:160 must be abnormal');
  assert.strictEqual(evaluateQualitativeClinicalResult('Positive (1:320)', widalTest)?.isAbnormal, true, '1:320 >= 1:160 must be abnormal');

  // CUSTOM policy supplies dropdown options + evaluates 3 tiers (Normal / Borderline / Abnormal)
  const customTiterTest = {
    id: 't-custom-titer',
    code: 'BRUC-CUST',
    name: 'Brucella Custom',
    referenceRanges: [
      {
        label: 'General',
        sex: 'any',
        low: null,
        high: null,
        text: 'Up to 1:80',
        note: encodeQualitativeRuleInNote({
          policy: 'CUSTOM',
          normalValues: ['Negative', '1:40', '1:80'],
          borderlineValues: ['Weakly Positive'],
          abnormalValues: ['1:160', '1:320'],
        }),
      },
    ],
  };
  const customOpts = getQualitativeOptionsForTest(customTiterTest);
  assert.ok(customOpts && customOpts.includes('1:40') && customOpts.includes('1:160'));
  assert.strictEqual(evaluateQualitativeClinicalResult('1:80', customTiterTest)?.isAbnormal, false);
  assert.strictEqual(evaluateQualitativeClinicalResult('Weakly Positive', customTiterTest)?.status, 'BORDERLINE');
  assert.strictEqual(evaluateQualitativeClinicalResult('1:160', customTiterTest)?.isAbnormal, true);

  // Manual override in technicianNotes overrides automatic evaluation in PrintBody
  const hbsagForcedNormalHtml = renderPrintBodyPages(
    createBasePrintParams([
      {
        id: 'st-ov-1',
        testId: 't-hbsag',
        test: { code: 'HBSAG', name: 'HBsAg', refRangeText: 'Negative' },
        resultValue: 'Positive',
        technicianNotes: encodeManualFlagOverride('NORMAL'),
      },
    ])
  )[0];
  assert.ok(!hbsagForcedNormalHtml.includes('#dc2626'), '[FLAG:NORMAL] must suppress red highlight on print');

  const freeTextForcedAbnHtml = renderPrintBodyPages(
    createBasePrintParams([
      {
        id: 'st-ov-2',
        testId: 't-free',
        test: { code: 'SMEAR', name: 'Direct Smear', refRangeText: 'Normal flora' },
        resultValue: 'Heavy mixed flora seen',
        technicianNotes: encodeManualFlagOverride('ABNORMAL'),
      },
    ])
  )[0];
  assert.ok(freeTextForcedAbnHtml.includes('#dc2626'), '[FLAG:ABNORMAL] must highlight free-text result red on print');

  console.log('✅ 4. Titer cutoffs, CUSTOM 3-tier rules, and manual technician flag overrides passed.');
}

// 5. Ready-made Forms: G.S.E unified parity, G.U.E per-field FLAGS override, Body Fluid & Blood Film coloring
{
  // G.S.E: Black / Tar-like, Hard consistency, and Fat +++ MUST print red AND match GseModal
  const gseText = serializeGse({
    ...DEFAULT_GSE_DATA,
    color: 'Black / Tar-like',
    consistency: 'Hard',
    fatGlobules: '+++',
    _fieldFlags: { consistency: 'NORMAL' }, // Technician explicitly overrides Hard -> Normal!
  });
  assert.ok(gseText.includes('FLAGS:'), 'serializeGse must persist _fieldFlags');
  const reparsedGse = parseGse(gseText);
  assert.strictEqual(reparsedGse._fieldFlags?.consistency, 'NORMAL');
  assert.strictEqual(evaluateGseParameter('color', 'Black / Tar-like').isAbnormal, true);
  assert.strictEqual(evaluateGseParameter('fatGlobules', '+++').isAbnormal, true);
  assert.strictEqual(evaluateGseParameter('consistency', 'Hard').isAbnormal, true);
  assert.strictEqual(evaluateGseParameter('consistency', 'Hard', reparsedGse._fieldFlags).isAbnormal, false);

  const gsePrintHtml = renderPrintBodyPages(
    createBasePrintParams([{ id: 'st-gse', testId: 't-gse', test: { code: 'GSE', name: 'General Stool Examination' }, resultValue: gseText }])
  )[0];
  assert.ok(!gsePrintHtml.includes('FLAGS:'), 'G.S.E FLAGS metadata must never leak into printed report');
  const colorIdx = gsePrintHtml.indexOf('Black / Tar-like');
  const constIdx = gsePrintHtml.indexOf('Hard');
  const fatIdx = gsePrintHtml.indexOf('+++');
  assert.ok(colorIdx > -1 && constIdx > -1 && fatIdx > -1);
  assert.ok(gsePrintHtml.slice(Math.max(0, colorIdx - 140), colorIdx + 40).includes('#dc2626'), 'G.S.E Black / Tar-like must print red');
  assert.ok(!gsePrintHtml.slice(Math.max(0, constIdx - 140), constIdx + 40).includes('#dc2626'), 'G.S.E overridden Hard consistency must print normal');
  assert.ok(gsePrintHtml.slice(Math.max(0, fatIdx - 140), fatIdx + 40).includes('#dc2626'), 'G.S.E Fat +++ must print red');

  // G.U.E per-field FLAGS override roundtrip & print
  const gueFlagsLine = serializeGueFlagOverrides({ color: 'NORMAL', microscopicOther: 'ABNORMAL' });
  const gueWithFlags = `[GENERAL URINE EXAMINATION (G.U.E)]\nPHYSICAL: Color: Amber | Clarity: Clear | Sp.Gr: 1.020 | pH: 6.0\nCHEMICAL: Protein: Nil | Sugar: Nil\nMICROSCOPIC: Pus: 0-2 /HPF | RBCs: Nil | Epith: Few | Other: Spermatozoa seen\n${gueFlagsLine}`;
  const parsedGueFlags = parseGueFlagOverrides(gueWithFlags);
  assert.strictEqual(evaluateGueParameter('color', 'Amber', 'physical', parsedGueFlags).isAbnormal, false);
  assert.strictEqual(evaluateGueParameter('other', 'Spermatozoa seen', 'microscopic', parsedGueFlags).isAbnormal, true);
  const guePrintHtml = renderPrintBodyPages(
    createBasePrintParams([{ id: 'st-gue-ov', testId: 't-gue', test: { code: 'GUE', name: 'General Urine Examination' }, resultValue: gueWithFlags }])
  )[0];
  assert.ok(!guePrintHtml.includes('FLAGS:'), 'G.U.E FLAGS metadata must never leak into printed report');
  const amberIdx = guePrintHtml.indexOf('Amber');
  const otherIdx = guePrintHtml.indexOf('Spermatozoa seen');
  assert.ok(amberIdx > -1 && otherIdx > -1);
  assert.ok(!guePrintHtml.slice(Math.max(0, amberIdx - 120), amberIdx + 60).includes('#dc2626'), 'G.U.E overridden Amber color must print normal');
  assert.ok(guePrintHtml.slice(Math.max(0, otherIdx - 120), otherIdx + 60).includes('#dc2626'), 'G.U.E overridden Other finding must print red');

  // Body Fluid context-aware evaluation (CSF vs Pleural)
  assert.strictEqual(evaluateBodyFluidParameter('protein', '85', { fluidType: 'CSF', proteinUnit: 'mg/dL' }).flag, 'HIGH');
  assert.strictEqual(evaluateBodyFluidParameter('glucose', '28', { fluidType: 'CSF' }).flag, 'LOW');
  assert.strictEqual(evaluateBodyFluidParameter('protein', '2.1', { fluidType: 'Pleural', proteinUnit: 'g/dL' }).flag, 'NORMAL');
  assert.strictEqual(evaluateBodyFluidParameter('protein', '4.6', { fluidType: 'Pleural', proteinUnit: 'g/dL' }).flag, 'HIGH');
  assert.strictEqual(evaluateBodyFluidParameter('gramStain', 'Gram positive diplococci', { fluidType: 'CSF' }).isAbnormal, true);
  assert.strictEqual(evaluateBodyFluidParameter('znStain', 'No AFB seen', { fluidType: 'CSF' }).isAbnormal, false);
  assert.strictEqual(evaluateBodyFluidParameter('globulin', 'Positive', { fluidType: 'CSF' }).isAbnormal, true);

  const csfPrintHtml = renderPrintBodyPages(
    createBasePrintParams([
      {
        id: 'st-csf',
        testId: 't-csf',
        test: { code: 'CSF', name: 'CSF Fluid Analysis' },
        resultValue: JSON.stringify({
          _formType: 'BODY_FLUID',
          fluidType: 'CSF',
          color: 'Xanthochromic',
          appearance: 'Turbid',
          protein: '85',
          proteinUnit: 'mg/dL',
          glucose: '28',
          wbcCount: '420',
          gramStain: 'Gram negative diplococci',
          znStain: 'No AFB seen',
        }),
      },
    ])
  )[0];
  assert.ok(csfPrintHtml.includes('#dc2626'), 'Abnormal CSF findings (Xanthochromic, Turbid, Protein 85, WBC 420, Gram+) must print red');
  assert.ok(csfPrintHtml.includes('#2563eb'), 'Low CSF glucose (28 mg/dL) must print blue');

  // Blood Film parasites screen + manual _fieldFlags
  assert.strictEqual(evaluateBloodFilmSection('parasites', 'No malaria seen').isAbnormal, false);
  assert.strictEqual(evaluateBloodFilmSection('parasites', 'Plasmodium falciparum ring forms seen').isAbnormal, true);
  const bfFlags = extractClinicalFieldFlags({ _fieldFlags: { rbcMorphology: 'ABNORMAL' } });
  assert.strictEqual(evaluateBloodFilmSection('rbcMorphology', 'Severe microcytic hypochromic', bfFlags).isAbnormal, true);

  const bfPrintHtml = renderPrintBodyPages(
    createBasePrintParams([
      {
        id: 'st-bf-malaria',
        testId: 't-bf',
        test: { code: 'BLOOD-FILM', name: 'Peripheral Blood Film' },
        resultValue: JSON.stringify({
          _formType: 'BLOOD_FILM',
          rbcMorphology: 'Normocytic normochromic',
          parasites: 'Plasmodium vivax trophozoites seen',
        }),
      },
    ])
  )[0];
  const malariaIdx = bfPrintHtml.indexOf('Plasmodium vivax trophozoites seen');
  assert.ok(malariaIdx > -1 && bfPrintHtml.slice(Math.max(0, malariaIdx - 120), malariaIdx).includes('#dc2626'), 'Blood Film positive malaria parasites must print red');

  console.log('✅ 5. G.S.E parity, G.U.E overrides, Body Fluid (CSF/Pleural), and Blood Film coloring passed.');
}

console.log('🎉 ALL Qualitative & Ready-Made Forms Unified Coloring Tests PASSED!\n');
