import assert from 'node:assert/strict';
import {
  OGTT_TIMEPOINT_ORDER,
  OGTT_PROTOCOL_LIST,
  OGTT_PROTOCOLS,
  computePediatricGlucoseLoadGrams,
  detectDefaultOgttProtocol,
  evaluateOgttCurve,
  resolveOgttProtocolDefinition,
  type OgttTimepointKey,
} from '../../apps/web/src/lib/ogttProtocol';
import { detectSpecializedClinicalForm } from '../../apps/web/src/lib/testClassifier';
import { renderPrintBodyPages, type PrintBodyParams } from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

function makeFormPrintParams(
  sampleTest: any,
  patient: any,
  settingsOverride: Record<string, any> = {},
  sampleExtra: Record<string, any> = {}
): PrintBodyParams {
  const settings = {
    paperSize: 'A4',
    labName: 'OGTT & Coag QA Lab',
    groupingStyle: 'category',
    printRangeScope: 'ALL',
    tableRowSpacing: 'COMFORTABLE',
    topMarginMm: 15,
    bottomMarginMm: 15,
    ...settingsOverride,
  };
  const sample = {
    id: 's-form-1',
    sampleNumber: 888,
    createdAt: '2026-12-22T10:00:00Z',
    patient,
    tests: [sampleTest],
    ...sampleExtra,
  };
  return {
    sample,
    store: { samples: [], specialties: [], testGroups: [] },
    settings,
    sectionParam: 'all',
    template: 'CLASSIC',
    primaryCol: '#0d9488',
    textColor: '#0f172a',
    borderColor: '#cbd5e1',
    headerBgColor: '#0d9488',
    headerTextColor: '#ffffff',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    unitFontSize: 11,
    refRangeFontSize: 11,
    specialFormFontSize: 12,
    testNameFontWeight: 'bold',
    resultValueFontWeight: 'bold',
    customCellPadding: '7px 10px',
    tableRowBorders: true,
    tableZebraStriping: false,
    visibleColumns: [
      { id: 'testName', label: 'Investigation', visible: true, align: 'left' },
      { id: 'result', label: 'Result', visible: true, align: 'center' },
      { id: 'unit', label: 'Unit', visible: true, align: 'center' },
      { id: 'refRange', label: 'Reference Range', visible: true, align: 'left' },
    ],
    groupByCategory: true,
    paperSize: (settings.paperSize as 'A4' | 'A5') || 'A4',
    containerClass: 'report-card',
    renderWatermark: () => '',
    renderFooter: () => '<div class="test-footer">Verified Footer</div>',
    safePatientName: patient.name,
    safeDoctorName: 'Dr. Endocrine',
    safeLabName: settings.labName,
    safeFooter: 'Verified Footer',
    clinicalAge: `${patient.age} Y`,
    patient,
    doctor: { name: 'Dr. Endocrine' },
    headerParams: {
      settings,
      safeLabName: settings.labName,
      safeLabSubtitle: 'Clinical Diagnostics',
      safeAddress: 'Baghdad',
      safePhone: '07700000000',
      safeDocName: 'Dr. Endocrine',
      safeDocTitle: 'Consultant',
      safeLicense: '',
      sampleNumber: 888,
      template: 'CLASSIC',
      primaryCol: '#0d9488',
      paperSize: (settings.paperSize as 'A4' | 'A5') || 'A4',
    } as any,
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: patient.name,
      safeDoctorName: 'Dr. Endocrine',
      clinicalAge: `${patient.age} Y`,
      gender: patient.gender === 'FEMALE' ? 'Female' : 'Male',
      sampleNumber: 888,
      primaryCol: '#0d9488',
      createdAt: sample.createdAt,
      settings,
      paperSize: (settings.paperSize as 'A4' | 'A5') || 'A4',
    } as any,
  };
}

function emptyReadings(): Record<OgttTimepointKey, { blood?: string; urineGlucose?: string; urineAcetone?: string }> {
  return {
    '0': {},
    '30': {},
    '60': {},
    '90': {},
    '120': {},
    '150': {},
    '180': {},
  };
}

console.log('🧪 Starting OGTT Curve (ADA/WHO/ACOG 7-Point) & Coagulation Print Unit Tests...');

// 1. All 7 OGTT timepoints & protocol definitions + classifier check
{
  assert.deepEqual(
    OGTT_TIMEPOINT_ORDER,
    ['0', '30', '60', '90', '120', '150', '180'],
    'Must define all 7 timepoints (FBG + 30, 60, 90, 120, 150, 180 min)'
  );
  assert.equal(OGTT_PROTOCOL_LIST.length, 7, 'Must define all 7 accredited protocols');
  assert.equal(detectSpecializedClinicalForm({ code: 'OGTT-PREG', name: 'OGTT in Pregnancy' }), 'OGTT_CURVE');
  assert.equal(detectSpecializedClinicalForm({ code: 'OGTT-CURVE', name: 'OGTT Curve' }), 'OGTT_CURVE');

  // Pediatric load calculation (1.75 g/kg, max 75 g)
  assert.equal(computePediatricGlucoseLoadGrams(20), 35);
  assert.equal(computePediatricGlucoseLoadGrams(50), 75);
  assert.equal(computePediatricGlucoseLoadGrams(0), null);

  console.log('✅ 1. OGTT 7 timepoints, 7 protocols, classifier & pediatric weight dosing passed.');
}

// 2. ADA / WHO / ACOG Protocol Evaluation + Male Gender Guard
{
  // Gender guard: Male NEVER defaults to pregnancy protocol or gets GDM diagnosis
  assert.equal(detectDefaultOgttProtocol({ patientGender: 'MALE', patientAgeYears: 33 }), 'STANDARD_75G');
  assert.equal(
    detectDefaultOgttProtocol({ patientGender: 'MALE', patientAgeYears: 33, testCode: 'OGTT-PREG' }),
    'STANDARD_75G'
  );
  assert.equal(
    detectDefaultOgttProtocol({ patientGender: 'FEMALE', patientAgeYears: 28, isPregnantContext: true }),
    'PREGNANCY_75G_IADPSG'
  );
  assert.equal(
    detectDefaultOgttProtocol({ patientGender: 'MALE', patientAgeYears: 9 }),
    'PEDIATRIC_WEIGHT'
  );

  // 2a. 50g GCT (O'Sullivan 1-hr screen)
  const rGct = emptyReadings();
  rGct['60'] = { blood: '152' };
  const gctPos = evaluateOgttCurve(OGTT_PROTOCOLS.PREGNANCY_50G_GCT, rGct, 'FEMALE');
  assert.equal(gctPos.pointEvals['60'].status, 'HIGH');
  assert.equal(gctPos.isAbnormalOverall, true);
  assert.match(gctPos.suggestedInterpretation, /Positive 50g GCT/i);

  // 2b. 75g Adult (ADA/WHO): Normal, IGT, Diabetes, Hypoglycemia
  const rNorm = emptyReadings();
  rNorm['0'] = { blood: '88', urineGlucose: 'Nil' };
  rNorm['120'] = { blood: '125', urineGlucose: 'Nil' };
  const adultNorm = evaluateOgttCurve(OGTT_PROTOCOLS.STANDARD_75G, rNorm, 'MALE');
  assert.equal(adultNorm.isAbnormalOverall, false);
  assert.equal(adultNorm.pointEvals['0'].status, 'NORMAL');
  assert.equal(adultNorm.pointEvals['120'].status, 'NORMAL');
  assert.doesNotMatch(adultNorm.suggestedInterpretation, /Gestational/i);

  const rIgt = emptyReadings();
  rIgt['0'] = { blood: '108' };
  rIgt['120'] = { blood: '165' };
  const adultIgt = evaluateOgttCurve(OGTT_PROTOCOLS.STANDARD_75G, rIgt, 'MALE');
  assert.equal(adultIgt.isAbnormalOverall, true);
  assert.match(adultIgt.suggestedInterpretation, /Combined Impaired/i);

  const rDm = emptyReadings();
  rDm['0'] = { blood: '132', urineGlucose: '+', urineAcetone: '+' };
  rDm['120'] = { blood: '225', urineGlucose: '++', urineAcetone: '+' };
  const adultDm = evaluateOgttCurve(OGTT_PROTOCOLS.STANDARD_75G, rDm, 'MALE');
  assert.equal(adultDm.isAbnormalOverall, true);
  assert.equal(adultDm.hasKetonuria, true);
  assert.match(adultDm.suggestedInterpretation, /Diabetic/i);
  assert.match(adultDm.suggestedComment, /acetone|ketones/i);

  // Reactive Hypoglycemia (< 70 mg/dL at 150/180 min)
  const rHypo = emptyReadings();
  rHypo['0'] = { blood: '85' };
  rHypo['180'] = { blood: '58' };
  const adultHypo = evaluateOgttCurve(OGTT_PROTOCOLS.EXTENDED_75G_3HR, rHypo, 'MALE');
  assert.equal(adultHypo.pointEvals['180'].status, 'LOW');
  assert.equal(adultHypo.hasReactiveHypoglycemia, true);
  assert.match(adultHypo.suggestedInterpretation, /Reactive.*Hypoglycemia/i);

  // 2c. 75g IADPSG (1-Step Pregnancy): >= 1 abnormal value diagnoses GDM!
  const rIadpsg = emptyReadings();
  rIadpsg['0'] = { blood: '90' };
  rIadpsg['60'] = { blood: '185' };
  rIadpsg['120'] = { blood: '142' };
  const iadpsgGdm = evaluateOgttCurve(OGTT_PROTOCOLS.PREGNANCY_75G_IADPSG, rIadpsg, 'FEMALE');
  assert.equal(iadpsgGdm.elevatedCriteriaCount, 1);
  assert.equal(iadpsgGdm.isAbnormalOverall, true);
  assert.match(iadpsgGdm.suggestedInterpretation, /Gestational Diabetes Mellitus \(GDM\)/i);

  // 2d. 100g Carpenter-Coustan (2-Step Pregnancy): 1 abnormal = single elevated, >= 2 abnormal = GDM!
  const rCc1 = emptyReadings();
  rCc1['0'] = { blood: '98' };
  rCc1['60'] = { blood: '165' };
  rCc1['120'] = { blood: '145' };
  rCc1['180'] = { blood: '120' };
  const ccOne = evaluateOgttCurve(OGTT_PROTOCOLS.PREGNANCY_100G_CC, rCc1, 'FEMALE');
  assert.equal(ccOne.elevatedCriteriaCount, 1);
  assert.match(ccOne.suggestedInterpretation, /Single Elevated Value/i);

  const rCc2 = emptyReadings();
  rCc2['0'] = { blood: '98' };
  rCc2['60'] = { blood: '188' };
  rCc2['120'] = { blood: '145' };
  rCc2['180'] = { blood: '120' };
  const ccTwo = evaluateOgttCurve(OGTT_PROTOCOLS.PREGNANCY_100G_CC, rCc2, 'FEMALE');
  assert.equal(ccTwo.elevatedCriteriaCount, 2);
  assert.match(ccTwo.suggestedInterpretation, /Gestational Diabetes Mellitus \(GDM\)/i);

  // Male Gender Guard even if operator accidentally picks a pregnancy protocol!
  const maleGuardEval = evaluateOgttCurve(OGTT_PROTOCOLS.PREGNANCY_100G_CC, rCc2, 'MALE');
  assert.doesNotMatch(maleGuardEval.suggestedInterpretation, /Gestational/i, 'Male patient must NEVER receive Gestational Diabetes text');
  assert.doesNotMatch(maleGuardEval.suggestedComment, /Gestational/i, 'Male patient must NEVER receive Gestational rule comment');

  // 2e. 100g NDDG
  const rNddg = emptyReadings();
  rNddg['0'] = { blood: '102' };
  rNddg['60'] = { blood: '185' };
  rNddg['120'] = { blood: '160' };
  rNddg['180'] = { blood: '140' };
  const nddgEval = evaluateOgttCurve(OGTT_PROTOCOLS.PREGNANCY_100G_NDDG, rNddg, 'FEMALE');
  assert.equal(nddgEval.elevatedCriteriaCount, 0, 'Under NDDG (105/190/165/145), 102/185/160/140 are all normal');

  console.log('✅ 2. All 7 OGTT protocols (50g/75g/100g/IADPSG/CC/NDDG/Extended) & Male guard passed.');
}

// 3. Legacy 4-Point OGTT Payload Print Backward Compatibility
{
  const legacyPayload = JSON.stringify({
    _formType: 'OGTT_CURVE',
    glucoseLoad: '75g',
    fastingBlood: '92',
    hour1Blood: '155',
    hour2Blood: '130',
    hour3Blood: '98',
    fastingUrine: 'Nil',
    hour2Urine: 'Trace',
    comments: 'Legacy OGTT report preserved cleanly',
  });
  const legacyTest = {
    id: 'st-ogtt-legacy',
    testId: 't-ogtt-curve',
    resultValue: legacyPayload,
    test: { id: 't-ogtt-curve', code: 'OGTT-CURVE', name: 'OGTT Curve', category: 'Biochemistry' },
  };
  const pat = { id: 'p-leg', name: 'Hasan Ali', age: 40, gender: 'MALE' };
  const legacyHtml = renderPrintBodyPages(makeFormPrintParams(legacyTest, pat)).join('\n');
  assert.ok(legacyHtml.includes('92') && legacyHtml.includes('155') && legacyHtml.includes('130') && legacyHtml.includes('98'));
  assert.ok(legacyHtml.includes('Legacy OGTT report preserved cleanly'));

  console.log('✅ 3. Legacy OGTT payload print backward compatibility passed.');
}

// 4. PrintBody OGTT 7-Point Curve on A4, A5 & BW_ARROWS + Conditional Urine Acetone Column
{
  const ogtt7PtPayload: Record<string, string> = {
    _formType: 'OGTT_CURVE',
    protocol: 'EXTENDED_75G_3HR',
    glucoseLoad: '75 g',
    fastingBlood: '92',
    hour05Blood: '148',
    hour1Blood: '185',
    hour15Blood: '162',
    hour2Blood: '132',
    hour25Blood: '104',
    hour3Blood: '86',
    fastingUrine: 'Nil',
    hour05Urine: 'No Sample',
    hour1Urine: 'Trace',
    hour15Urine: 'No Sample',
    hour2Urine: 'Nil',
    hour25Urine: 'No Sample',
    hour3Urine: 'Nil',
    fastingAcetone: 'No Sample',
    hour05Acetone: 'No Sample',
    hour1Acetone: 'No Sample',
    hour15Acetone: 'No Sample',
    hour2Acetone: 'No Sample',
    hour25Acetone: 'No Sample',
    hour3Acetone: 'No Sample',
    interpretation: 'Lag Storage Curve Pattern',
    comments: '7-point extended glucose tolerance curve completed smoothly.',
  };

  const ogttTest = {
    id: 'st-ogtt',
    testId: 't-ogtt-curve',
    resultValue: JSON.stringify(ogtt7PtPayload),
    test: { id: 't-ogtt-curve', code: 'OGTT-CURVE', name: 'OGTT Curve', category: 'Biochemistry' },
  };
  const malePatient = { id: 'p-m1', name: 'Ali Kareem', age: 33, gender: 'MALE' };

  // 4a. A4 without Acetone values -> Acetone column auto-hidden, all 7 points & STATE shown
  const htmlA4NoAcetone = renderPrintBodyPages(makeFormPrintParams(ogttTest, malePatient, { paperSize: 'A4' })).join('\n');
  assert.ok(htmlA4NoAcetone.includes('FBG') || htmlA4NoAcetone.includes('Fasting'));
  assert.ok(htmlA4NoAcetone.includes('30 min'));
  assert.ok(htmlA4NoAcetone.includes('60 min'));
  assert.ok(htmlA4NoAcetone.includes('90 min'));
  assert.ok(htmlA4NoAcetone.includes('120 min'));
  assert.ok(htmlA4NoAcetone.includes('150 min'));
  assert.ok(htmlA4NoAcetone.includes('180 min'));
  assert.ok(htmlA4NoAcetone.includes('STATE'));
  assert.ok(htmlA4NoAcetone.includes('High'));
  assert.ok(!htmlA4NoAcetone.includes('URINE ACETONE'), 'Urine Acetone column must stay hidden when all entries are No Sample');
  assert.ok(htmlA4NoAcetone.includes('<svg'), 'Must render dynamic OGTT curve SVG');
  assert.ok(htmlA4NoAcetone.includes('7-point extended glucose tolerance curve completed smoothly.'));

  // 4b. With Urine Acetone = '+' -> URINE ACETONE column automatically appears on A5 too!
  const withAcetonePayload = { ...ogtt7PtPayload, hour1Acetone: '+' };
  const ogttTestWithAcetone = { ...ogttTest, resultValue: JSON.stringify(withAcetonePayload) };
  const htmlA5Acetone = renderPrintBodyPages(makeFormPrintParams(ogttTestWithAcetone, malePatient, { paperSize: 'A5' })).join('\n');
  assert.ok(htmlA5Acetone.includes('URINE ACETONE'), 'Urine Acetone column must appear when any meaningful acetone reading is entered');
  assert.ok(htmlA5Acetone.includes('150 min'));

  // 4c. BW_ARROWS monochrome mode -> strictly monochrome colors
  const htmlBw = renderPrintBodyPages(
    makeFormPrintParams(ogttTestWithAcetone, malePatient, { paperSize: 'A4', printColorMode: 'BW_ARROWS' })
  ).join('\n');
  assert.ok(htmlBw.includes('↑'));
  assert.ok(htmlBw.includes('stroke="#000000"'));
  assert.ok(!htmlBw.includes('#dc2626'), 'BW_ARROWS mode must not emit red chromatic color');

  // Check custom range resolver honors lab overrides on standard protocol
  const customProto = resolveOgttProtocolDefinition(
    'STANDARD_75G',
    [{ key: '0', label: 'FBG', lowCutoff: 65, highCutoff: 105, highExclusive: false, refText: '65 - 105 mg/dL' }],
    true
  );
  assert.equal(customProto.points.find((p) => p.key === '0')?.highCutoff, 105);

  console.log('✅ 4. PrintBody OGTT 7-point rendering (A4, A5, BW_ARROWS, conditional Acetone, SVG) passed.');
}

// 5. COAG_PROFILE Print with Warfarin / Mechanical Valve INR Target
{
  const coagPayload = JSON.stringify({
    _formType: 'COAG_PROFILE',
    pt: '26.5',
    controlPt: '12.5',
    inr: '2.6',
    aptt: '34',
    bt: '3.0',
    ct: '6.5',
    anticoagulantTherapy: 'WARFARIN_STANDARD',
    comments: 'On Warfarin therapy for AFib',
  });
  const coagTest = {
    id: 'st-coag',
    testId: 't-coag',
    resultValue: coagPayload,
    test: { id: 't-coag', code: 'COAG', name: 'Coagulation Profile', category: 'Hematology' },
  };
  const pat = { id: 'p-c', name: 'Kareem Jabbar', age: 62, gender: 'MALE' };

  const htmlCoagWarf = renderPrintBodyPages(makeFormPrintParams(coagTest, pat)).join('\n');
  assert.ok(htmlCoagWarf.includes('2.0 - 3.0'), 'COAG_PROFILE with Warfarin must display 2.0 - 3.0 therapeutic INR range');
  assert.ok(htmlCoagWarf.includes('Warfarin'), 'COAG_PROFILE must display anticoagulant therapy context');
  assert.ok(!htmlCoagWarf.includes('2.6 <'), 'INR 2.6 under Warfarin target 2.0-3.0 must NOT flag abnormal');

  // Mechanical Valve (2.5 - 3.5) with INR 2.1 -> LOW ↓
  const coagValve = {
    ...coagTest,
    resultValue: JSON.stringify({
      _formType: 'COAG_PROFILE',
      pt: '21',
      controlPt: '12.5',
      inr: '2.1',
      anticoagulantTherapy: 'MECHANICAL_VALVE',
    }),
  };
  const htmlCoagValve = renderPrintBodyPages(makeFormPrintParams(coagValve, pat)).join('\n');
  assert.ok(htmlCoagValve.includes('2.5 - 3.5'), 'Mechanical Valve must display 2.5 - 3.5 therapeutic INR range');
  assert.ok(htmlCoagValve.includes('↓'), 'INR 2.1 under Mechanical Valve target 2.5-3.5 must flag LOW ↓');

  console.log('✅ 5. COAG_PROFILE therapeutic INR targets (Warfarin & Mechanical Valve) passed.');
}

console.log('🎉 ALL OGTT Protocol, Print & Coagulation Unit Tests PASSED!\n');
