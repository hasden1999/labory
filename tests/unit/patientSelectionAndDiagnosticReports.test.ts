import assert from 'node:assert';
import {
  evaluateCbcDiagnosticReport,
  CBC_DIAGNOSTIC_PRESETS,
  evaluateSemenDiagnosticReport,
  SEMEN_DIAGNOSTIC_PRESETS,
} from '@lab-manager/domain';
import {
  recordLastSavedSampleId,
  peekLastSavedSampleId,
  consumeLastSavedSampleId,
  clearLastSavedSampleId,
  resolvePatientsLogSelectedSampleId,
} from '../../apps/web/src/widgets/unified-workspace/lib/intakeAutoSave';
import {
  DEFAULT_SEMEN_DATA,
  serializeSemen,
  parseSemen,
  applySemenFieldChange,
  computeSemenDerivedMetrics,
  renderSemenMotilityPieChartSvg,
  renderSemenMorphologyBarChartSvg,
  renderSemenMorphologyDiagramSvg,
  SemenAnalysisData,
} from '../../apps/web/src/lib/semenReportModel';
import {
  renderCbcTemplate,
  parseCbcData,
} from '../../apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates';
import {
  renderPrintBodyPages,
  PrintBodyParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

console.log('🧪 Starting Patient Selection, Diagnostic Reports (CBC/SFA), and SFA Upgrade Tests...');

const ARABIC_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

// =========================================================================
// 1. Patients Log Selection Fix (Always Highlight Most Recently Saved Patient)
// =========================================================================
{
  clearLastSavedSampleId();
  recordLastSavedSampleId('sample-newest-999', 10000);
  assert.strictEqual(peekLastSavedSampleId(60000, 12000), 'sample-newest-999');
  assert.strictEqual(consumeLastSavedSampleId(60000, 12000), 'sample-newest-999');
  assert.strictEqual(peekLastSavedSampleId(60000, 12000), null, 'Consumed ID must clear immediately');

  // Expired record is discarded
  recordLastSavedSampleId('sample-stale-1', 1000);
  assert.strictEqual(consumeLastSavedSampleId(5000, 10000), null, 'Expired ID must return null');

  // Regression: Previously visited /patients had sample-prev selected; user registers sample-new and navigates back.
  // List is now ['sample-new', 'sample-prev', 'sample-older']. Must select 'sample-new' (NOT 2nd item 'sample-prev').
  const onRevisitAfterNewSave = resolvePatientsLogSelectedSampleId({
    sampleIds: ['sample-new', 'sample-prev', 'sample-older'],
    prevSelectedId: 'sample-prev',
    explicitTargetId: null,
    isInitialMountLoad: true,
    hasUserExplicitSelection: false,
    page: 1,
    hasSearchQuery: false,
    previousSnapshotTopId: 'sample-prev',
  });
  assert.strictEqual(
    onRevisitAfterNewSave,
    'sample-new',
    'Fresh entry to /patients must select newest sample instead of keeping 2nd row from stale cache'
  );

  // Explicit just-saved target (even if merged into an older visit row) always wins
  const explicitTargetWin = resolvePatientsLogSelectedSampleId({
    sampleIds: ['sample-1', 'sample-merged', 'sample-3'],
    prevSelectedId: 'sample-1',
    explicitTargetId: 'sample-merged',
    isInitialMountLoad: true,
    hasUserExplicitSelection: false,
    page: 1,
    hasSearchQuery: false,
  });
  assert.strictEqual(explicitTargetWin, 'sample-merged');

  // While staying inside /patients after manually clicking a patient row, background refresh preserves user's click
  const preserveManualSelection = resolvePatientsLogSelectedSampleId({
    sampleIds: ['sample-1', 'sample-2', 'sample-3'],
    prevSelectedId: 'sample-3',
    explicitTargetId: null,
    isInitialMountLoad: false,
    hasUserExplicitSelection: true,
    page: 1,
    hasSearchQuery: false,
    previousSnapshotTopId: 'sample-1',
  });
  assert.strictEqual(preserveManualSelection, 'sample-3');

  console.log('✅ 1. Patients log selection fix verified (stale cache, explicit target, manual browse).');
}

// =========================================================================
// 2. Evidence-Based CBC Diagnostic Report Engine + Presets + Toggle Gating
// =========================================================================
{
  // Normal profile
  const normalCbc = evaluateCbcDiagnosticReport({
    rbc: '4.8',
    hgb: '14.5',
    hct: '43.5',
    mcv: '90',
    mch: '30',
    mchc: '33.5',
    rdw: '12.5',
    wbc: '7.0',
    plt: '250',
    neutrophils: '60',
    lymphocytes: '30',
    monocytes: '6',
    eosinophils: '3',
    basophils: '1',
    gender: 'MALE',
    ageYears: 32,
  });
  assert.strictEqual(normalCbc.severity, 'NORMAL');
  assert.ok(normalCbc.reportText.includes('Normal hematological profile'));
  assert.ok(!ARABIC_REGEX.test(normalCbc.reportText), 'CBC diagnostic report must be English only');

  // Microcytic Hypochromic Anemia -> IDA (Mentzer > 13, RDW high)
  const idaCbc = evaluateCbcDiagnosticReport({
    rbc: '4.1',
    hgb: '9.2',
    hct: '29.0',
    mcv: '70.7',
    mch: '22.4',
    mchc: '30.1',
    rdw: '17.8',
    wbc: '6.8',
    plt: '380',
    gender: 'FEMALE',
    ageYears: 28,
  });
  assert.strictEqual(idaCbc.severity, 'ATTENTION');
  assert.ok(idaCbc.reportText.includes('Iron Deficiency Anemia (IDA)'), idaCbc.reportText);
  assert.ok(idaCbc.reportText.toLowerCase().includes('ferritin'));

  // Microcytic Anemia -> Thalassemia Trait (Mentzer < 13, normal RDW)
  const thalCbc = evaluateCbcDiagnosticReport({
    rbc: '5.8',
    hgb: '10.6',
    hct: '33.5',
    mcv: '63.0',
    mch: '19.5',
    mchc: '31.0',
    rdw: '13.1',
    wbc: '7.2',
    plt: '260',
    gender: 'MALE',
    ageYears: 26,
  });
  assert.ok(thalCbc.reportText.includes('Thalassemia Trait'), thalCbc.reportText);
  assert.ok(thalCbc.reportText.toLowerCase().includes('electrophoresis'));

  // Pancytopenia -> CRITICAL
  const pancyto = evaluateCbcDiagnosticReport({
    rbc: '2.5',
    hgb: '6.5',
    hct: '20.0',
    mcv: '88',
    wbc: '1.8',
    plt: '42',
    gender: 'MALE',
    ageYears: 55,
  });
  assert.strictEqual(pancyto.severity, 'CRITICAL');
  assert.ok(pancyto.reportText.includes('Pancytopenia'), pancyto.reportText);

  // All presets are English-only
  assert.ok(CBC_DIAGNOSTIC_PRESETS.length >= 12);
  for (const p of CBC_DIAGNOSTIC_PRESETS) {
    assert.ok(!ARABIC_REGEX.test(p.reportText), `CBC preset ${p.id} must be strictly English`);
  }

  // CBC Print Template Toggle Gating (Default OFF, Global ON, Per-Result Override)
  const rawCbcPlain = [
    '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
    'DEVICE: MINDRAY_5PART',
    'ERYTHROID: RBC: 4.1 10^6/uL | HGB: 9.2 g/dL | HCT: 29.0 % | MCV: 70.7 fL | MCH: 22.4 pg | MCHC: 30.1 g/dL | RDW: 17.8 %',
    'PLATELETS: PLT: 380 10^3/uL',
    'LEUKOCYTES: Total WBC: 6.8 10^3/uL',
  ].join('\n');

  const baseRenderCtx = {
    layout: 'CLASSIC_5PART',
    cbc: { id: 'st-cbc', resultValue: rawCbcPlain },
    parsed: parseCbcData(rawCbcPlain),
    priorCbcParsed: null,
    priorCbcDate: '',
    isFemale: true,
    specialFormFontSize: 12,
    customCellPadding: '4px 6px',
    textColor: '#0f172a',
    headerBgColor: '#0284c7',
    borderColor: '#cbd5e1',
    generateHistogramSvg: () => '',
    sample: { id: 's-cbc', patient: { gender: 'FEMALE', ageYears: 28 } },
    patient: { gender: 'FEMALE', ageYears: 28 },
    paperSize: 'A4' as const,
  };

  // Default OFF -> ZERO diagnostic box
  const cbcHtmlDefaultOff = renderCbcTemplate({ ...baseRenderCtx, settings: {} });
  assert.ok(
    !cbcHtmlDefaultOff.includes('Diagnostic Interpretation'),
    'CBC print must NOT render Diagnostic Interpretation when feature is OFF by default'
  );

  // Global ON -> auto-evaluates & renders English diagnostic box
  const cbcHtmlGlobalOn = renderCbcTemplate({
    ...baseRenderCtx,
    settings: { enableCbcDiagnosticReport: true },
  });
  assert.ok(cbcHtmlGlobalOn.includes('Diagnostic Interpretation'), 'CBC print must render diagnostic box when enabled');
  assert.ok(cbcHtmlGlobalOn.includes('Iron Deficiency Anemia (IDA)'), 'CBC auto diagnostic text must reflect patient IDA values');

  // Global ON + Per-Result OFF -> hidden completely
  const rawCbcPerOff = `${rawCbcPlain}\nDIAGNOSTIC_REPORT: Enabled: OFF | Mode: CUSTOM | Text: Should not appear`;
  const cbcHtmlPerOff = renderCbcTemplate({
    ...baseRenderCtx,
    cbc: { id: 'st-cbc', resultValue: rawCbcPerOff },
    parsed: parseCbcData(rawCbcPerOff),
    settings: { enableCbcDiagnosticReport: true },
  });
  assert.ok(!cbcHtmlPerOff.includes('Diagnostic Interpretation'), 'Per-result OFF must suppress CBC diagnostic box');
  assert.ok(!cbcHtmlPerOff.includes('Should not appear'));

  // Global OFF + Per-Result ON with Custom Preset -> prints custom preset
  const rawCbcCustomOn = `${rawCbcPlain}\nDIAGNOSTIC_REPORT: Enabled: ON | Mode: CUSTOM | Text: Custom verified hematology interpretation.`;
  const cbcHtmlCustomOn = renderCbcTemplate({
    ...baseRenderCtx,
    cbc: { id: 'st-cbc', resultValue: rawCbcCustomOn },
    parsed: parseCbcData(rawCbcCustomOn),
    settings: { enableCbcDiagnosticReport: false },
  });
  assert.ok(cbcHtmlCustomOn.includes('Diagnostic Interpretation'));
  assert.ok(cbcHtmlCustomOn.includes('Custom verified hematology interpretation.'));

  console.log('✅ 2. CBC diagnostic report engine, presets, serialization, and ON/OFF print gating verified.');
}

// =========================================================================
// 3. Semen Analysis (S.F.A) Diagnostic Engine + Detailed Morphology + Page 3 SVGs
// =========================================================================
{
  const normoEval = evaluateSemenDiagnosticReport(DEFAULT_SEMEN_DATA);
  assert.strictEqual(normoEval.severity, 'NORMAL');
  assert.strictEqual(normoEval.classification, 'Normozoospermia');
  assert.ok(!ARABIC_REGEX.test(normoEval.reportText));

  const oatEval = evaluateSemenDiagnosticReport({
    ...DEFAULT_SEMEN_DATA,
    volume: '1.2',
    concentration: '4',
    totalCount: '4.8',
    rapidProgressivePR: '5',
    slowProgressivePR: '10',
    totalProgressivePR: '15',
    nonProgressiveNP: '10',
    totalMotility: '25',
    vitalityViability: '38',
    normalForms: '2',
    pusCells: '10-15',
  });
  assert.strictEqual(oatEval.severity, 'CRITICAL');
  assert.ok(oatEval.classification.includes('Oligoasthenoteratozoospermia'), oatEval.classification);
  assert.ok(oatEval.reportText.includes('Hypospermia'));
  assert.ok(oatEval.reportText.includes('Leukocytospermia'));
  assert.ok(oatEval.reportText.includes('Necrozoospermia'));

  const azooEval = evaluateSemenDiagnosticReport({
    ...DEFAULT_SEMEN_DATA,
    volume: '1.0',
    seminalPh: '6.8',
    concentration: '0',
    totalCount: '0',
    fructose: 'Negative',
  });
  assert.strictEqual(azooEval.severity, 'CRITICAL');
  assert.strictEqual(azooEval.classification, 'Azoospermia');
  assert.ok(azooEval.reportText.toLowerCase().includes('obstruction'));

  assert.ok(SEMEN_DIAGNOSTIC_PRESETS.length >= 12);
  for (const p of SEMEN_DIAGNOSTIC_PRESETS) {
    assert.ok(!ARABIC_REGEX.test(p.reportText), `SFA preset ${p.id} must be strictly English`);
  }

  // Detailed sub-defect auto-summing + serialization roundtrip
  let sfaState: SemenAnalysisData = {
    ...DEFAULT_SEMEN_DATA,
    collectionTime: '7:40 PM',
    fructose: 'Positive',
    concentration: '31',
    volume: '2.0',
    totalCount: '62',
    rapidProgressivePR: '40',
    slowProgressivePR: '10',
    nonProgressiveNP: '15',
    immotileIM: '35',
    normalForms: '90',
    abnormalForms: '10',
    microSpermia: '0',
    diagnosticReportEnabled: true,
    diagnosticReportMode: 'AUTO',
  };
  sfaState = applySemenFieldChange(sfaState, 'headTapered', '2');
  sfaState = applySemenFieldChange(sfaState, 'headPyriform', '3');
  assert.strictEqual(sfaState.headDefects, '5', 'Head sub-defects must auto-sum into headDefects');
  sfaState = applySemenFieldChange(sfaState, 'neckBent', '2');
  sfaState = applySemenFieldChange(sfaState, 'neckThickInsertion', '1');
  assert.strictEqual(sfaState.neckDefects, '3', 'Neck sub-defects must auto-sum into neckDefects');
  sfaState = applySemenFieldChange(sfaState, 'tailShort', '1');
  sfaState = applySemenFieldChange(sfaState, 'tailCoiled', '1');
  assert.strictEqual(sfaState.tailDefects, '2', 'Tail sub-defects must auto-sum into tailDefects');

  const serializedSfa = serializeSemen(sfaState);
  const parsedSfa = parseSemen(serializedSfa);
  assert.strictEqual(parsedSfa.collectionTime, '7:40 PM');
  assert.strictEqual(parsedSfa.fructose, 'Positive');
  assert.strictEqual(parsedSfa.headDefects, '5');
  assert.strictEqual(parsedSfa.headTapered, '2');
  assert.strictEqual(parsedSfa.headPyriform, '3');
  assert.strictEqual(parsedSfa.neckDefects, '3');
  assert.strictEqual(parsedSfa.neckBent, '2');
  assert.strictEqual(parsedSfa.tailDefects, '2');
  assert.strictEqual(parsedSfa.tailCoiled, '1');
  assert.strictEqual(parsedSfa.diagnosticReportEnabled, true);

  const m = computeSemenDerivedMetrics(parsedSfa);
  assert.strictEqual(m.gradeAEjac, '24.8 million/ejac');
  assert.strictEqual(m.morphologyBreakdown.headTotal, 5);
  assert.strictEqual(m.morphologyBreakdown.neckTotal, 3);
  assert.strictEqual(m.morphologyBreakdown.tailTotal, 2);
  assert.strictEqual(m.morphologyBreakdown.shouldRenderMorphologyPage, true);

  // New reactive SVGs render validly
  assert.ok(renderSemenMotilityPieChartSvg(m).includes('PR:'));
  assert.ok(renderSemenMorphologyBarChartSvg(m.morphologyBreakdown).includes('Abnormal Forms'));
  assert.ok(renderSemenMorphologyDiagramSvg('HEAD', 5).includes('5 %'));
  assert.ok(renderSemenMorphologyDiagramSvg('NECK', 3).includes('3 %'));
  assert.ok(renderSemenMorphologyDiagramSvg('TAIL', 2).includes('2 %'));
  assert.ok(renderSemenMorphologyDiagramSvg('MICRO', 0).includes('0 %'));

  const makeSfaPrintParams = (
    rawVal: string,
    enableSfaDiagnosticReport = false,
    sfaReportTemplate?: 'CLASSIC_2PAGE' | 'ADVANCED_3PAGE'
  ): PrintBodyParams => ({
    sample: {
      id: 's-sfa-new',
      sampleNumber: 5879,
      createdAt: '2026-11-28T10:00:00.000Z',
      patient: { id: 'p-5879', name: 'Saad Abdulraheem', age: 39, gender: 'M' },
      tests: [{ id: 'st-1', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: rawVal }],
    },
    store: { settings: { enableSfaDiagnosticReport, sfaReportTemplate }, supervisors: [], tests: [] },
    settings: { paperSize: 'A4', labName: 'Labryo Specialty Lab', enableSfaDiagnosticReport, sfaReportTemplate },
    sectionParam: 'all',
    template: 'MODERN',
    primaryCol: '#0f766e',
    textColor: '#0f172a',
    borderColor: '#cbd5e1',
    headerBgColor: '#0f766e',
    headerTextColor: '#ffffff',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    unitFontSize: 11,
    refRangeFontSize: 11,
    specialFormFontSize: 12,
    resultValueFontWeight: 'bold',
    customCellPadding: '6px 10px',
    tableRowBorders: true,
    tableZebraStriping: false,
    visibleColumns: [],
    groupByCategory: true,
    paperSize: 'A4',
    containerClass: 'report-card',
    renderWatermark: () => '',
    renderFooter: () => '<footer>Verified Lab Footer</footer>',
    safePatientName: 'Saad Abdulraheem',
    safeDoctorName: 'Dr. Razzaq',
    safeLabName: 'Labryo Specialty Lab',
    safeFooter: 'Verified Lab Footer',
    clinicalAge: '39 Years',
    patient: { id: 'p-5879', name: 'Saad Abdulraheem', age: 39, gender: 'M' },
    doctor: { name: 'Dr. Razzaq' },
    headerParams: {
      settings: {},
      safeLabName: 'Labryo Specialty Lab',
      safeLabSubtitle: 'Clinical Pathology',
      safeAddress: 'Baghdad',
      safePhone: '07700000000',
      safeDocName: 'Dr. Razzaq',
      safeDocTitle: 'Specialist Bacteriology',
      safeLicense: '',
      paperSize: 'A4',
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: 'Saad Abdulraheem',
      safeDoctorName: 'Dr. Razzaq',
      clinicalAge: '39 Years',
      gender: 'Male',
      sampleNumber: 5879,
      primaryCol: '#0f766e',
      createdAt: '2026-11-28T10:00:00.000Z',
      paperSize: 'A4',
    },
  });

  // 3-page adaptive report with diagnostic ON -> Comment & Diagnostic Interpretation appear at end of Page 3 (not Page 2)
  const pages3 = renderPrintBodyPages(makeSfaPrintParams(serializedSfa, false, 'ADVANCED_3PAGE'));
  assert.strictEqual(pages3.length, 3, 'Advanced 3-page template must produce 3 pages');
  assert.ok(pages3[0].includes('7:40 PM') && pages3[0].includes('Fructose') && pages3[0].includes('page 1 from 3'));
  assert.ok(pages3[1].includes('24.8 million/ejac') && pages3[1].includes('Motility Distribution'));
  assert.ok(!pages3[1].includes('Comment:'), '3-page SFA must NOT place Comment on Page 2');
  assert.ok(!pages3[1].includes('Diagnostic Interpretation'), '3-page SFA must NOT place Diagnostic Interpretation on Page 2');
  assert.ok(pages3[1].includes('page 2 from 3'));
  assert.ok(pages3[2].includes('Detailed Sperm Morphology &amp; Illustrations'));
  assert.ok(pages3[2].includes('Head Abnormality') && pages3[2].includes('Neck / Midpiece') && pages3[2].includes('Tail Abnormality') && pages3[2].includes('Micro Spermia'));
  assert.ok(pages3[2].includes('Comment:'), '3-page SFA must place Comment at the end of Page 3');
  assert.ok(
    pages3[2].includes('Diagnostic Interpretation (WHO 6th Ed. 2021):') && pages3[2].includes('Normozoospermia'),
    '3-page SFA must place Diagnostic Interpretation at the end of Page 3'
  );
  assert.ok(pages3[2].includes('page 3 from 3'));
  assert.ok(!ARABIC_REGEX.test(pages3.join('')), 'All 3 SFA pages must remain strictly English');

  // Explicit CLASSIC_2PAGE selection -> strictly Classic 2-page report even when sub-defects exist (no Page 3, no Pie Chart, no Total No. column)
  // In 2-page mode, Page 2 IS the end of the report so Comment & Diagnostic Interpretation remain at end of Page 2
  const pagesClassicForced = renderPrintBodyPages(makeSfaPrintParams(serializedSfa, false, 'CLASSIC_2PAGE'));
  assert.strictEqual(pagesClassicForced.length, 2, 'CLASSIC_2PAGE template must always produce exactly 2 pages');
  assert.ok(pagesClassicForced[0].includes('page 1 from 2'));
  assert.ok(pagesClassicForced[1].includes('Comment:'), 'CLASSIC_2PAGE must place Comment at end of Page 2');
  assert.ok(
    pagesClassicForced[1].includes('Diagnostic Interpretation (WHO 6th Ed. 2021):') && pagesClassicForced[1].includes('Normozoospermia'),
    'CLASSIC_2PAGE must place Diagnostic Interpretation at end of Page 2'
  );
  assert.ok(pagesClassicForced[1].includes('page 2 from 2'));
  assert.ok(!pagesClassicForced[1].includes('Motility Distribution'), 'Classic 2-page report must not include Advanced Pie Chart');
  assert.ok(!pagesClassicForced[1].includes('WHO Motility Reference Definitions'), 'Classic 2-page report must not include Advanced WHO Definitions box');

  // Explicit ADVANCED_3PAGE selection even on simple data (no sub-defects entered yet) -> renders full 3-page illustrated report
  const simpleRaw = serializeSemen({ ...DEFAULT_SEMEN_DATA });
  const pagesAdvancedSimple = renderPrintBodyPages(makeSfaPrintParams(simpleRaw, false, 'ADVANCED_3PAGE'));
  assert.strictEqual(pagesAdvancedSimple.length, 3, 'ADVANCED_3PAGE template must include Page 3 illustrations by default');
  assert.ok(pagesAdvancedSimple[1].includes('Motility Distribution'));
  assert.ok(pagesAdvancedSimple[2].includes('Detailed Sperm Morphology &amp; Illustrations'));
  assert.ok(!pagesAdvancedSimple.join('').includes('Diagnostic Interpretation'), 'Default OFF must hide SFA diagnostic box across all pages');

  // Toggle OFF -> ZERO diagnostic box printed
  const offRaw = serializeSemen({ ...sfaState, diagnosticReportEnabled: false });
  const pagesOff = renderPrintBodyPages(makeSfaPrintParams(offRaw, true, 'ADVANCED_3PAGE'));
  assert.ok(!pagesOff.join('').includes('Diagnostic Interpretation'), 'Per-result OFF must completely hide SFA diagnostic box across all pages');

  // Legacy omitted template with simple data -> 2 pages, ZERO diagnostic box
  const pages2 = renderPrintBodyPages(makeSfaPrintParams(simpleRaw, false));
  assert.strictEqual(pages2.length, 2, 'Simple SFA without explicit template or defects must remain 2 pages');
  assert.ok(pages2[1].includes('Comment:'), '2-page SFA must keep Comment at end of Page 2');
  assert.ok(!pages2.join('').includes('Diagnostic Interpretation'), 'Default OFF must hide SFA diagnostic box');

  console.log('✅ 3. S.F.A diagnostic engine, dual template switcher (CLASSIC_2PAGE vs ADVANCED_3PAGE), Page 3 SVGs, and ON/OFF gating verified.');
}

console.log('🎉 ALL PATIENT SELECTION, DIAGNOSTIC REPORT & SFA UPGRADE TESTS PASSED!');
