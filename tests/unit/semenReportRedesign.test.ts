import assert from 'node:assert';
import {
  DEFAULT_SEMEN_DATA,
  serializeSemen,
  parseSemen,
  applySemenFieldChange,
  computeSemenDerivedMetrics,
  renderSemenVitalityCurveSvg,
  renderSemenVitalityOvumSvg,
  renderSemenMotilityBarChartSvg,
  SemenAnalysisData,
} from '../../apps/web/src/lib/semenReportModel';
import { renderPrintBodyPages, PrintBodyParams } from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

console.log('🧪 Starting S.F.A 2-Page Redesign & Reactive Charts Unit Tests...');

function createParams(resultValue: string, paperSize: 'A4' | 'A5' = 'A4', template = 'MODERN'): PrintBodyParams {
  const sample = {
    id: 'sample-sfa-9376',
    sampleNumber: 9376,
    createdAt: '2026-06-14T19:08:31.000Z',
    patient: { id: 'p-9376', name: 'Ahmed Kareem Hashim', age: 49, gender: 'M' },
    tests: [
      {
        id: 'st-sfa-1',
        testId: 't-sfa',
        test: { code: 'SFA', name: 'Seminal Fluid Analysis' },
        resultValue,
      },
    ],
  };

  return {
    sample,
    store: { settings: {}, supervisors: [], tests: [] },
    settings: { paperSize, labName: 'Al-Qaisi Specialty Lab' },
    sectionParam: 'all',
    template,
    primaryCol: '#0284c7',
    textColor: '#0f172a',
    borderColor: '#cbd5e1',
    headerBgColor: '#0284c7',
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
    paperSize,
    containerClass: paperSize === 'A5' ? 'report-card paper-a5' : 'report-card',
    renderWatermark: () => '',
    renderFooter: () => '<footer>Verified Lab Footer</footer>',
    safePatientName: 'Ahmed Kareem Hashim',
    safeDoctorName: 'Dr. Ziad',
    safeLabName: 'Al-Qaisi Specialty Lab',
    safeFooter: 'Verified Lab Footer',
    clinicalAge: '49 Years',
    patient: sample.patient,
    doctor: { name: 'Dr. Ziad' },
    headerParams: {
      settings: {},
      safeLabName: 'Al-Qaisi Specialty Lab',
      safeLabSubtitle: 'Clinical Pathology & Microbiology',
      safeAddress: 'Baghdad',
      safePhone: '07724872216',
      safeDocName: 'Dr. Ziad',
      safeDocTitle: 'Ph.D. Medical Microbiology',
      safeLicense: '',
      paperSize,
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: 'Ahmed Kareem Hashim',
      safeDoctorName: 'Dr. Ziad',
      clinicalAge: '49 Years',
      gender: 'Male',
      sampleNumber: 9376,
      primaryCol: '#0284c7',
      createdAt: '2026-06-14T19:08:31.000Z',
      paperSize,
    },
  };
}

// 1. Exact Reference Photo Case (Volume 1.5, Conc 75 -> Total 112.5, Vitality 70% -> 52.5, A 25% / B 30% / C 15% / D 30%)
{
  const photoCase: SemenAnalysisData = {
    ...DEFAULT_SEMEN_DATA,
    sampleObtainedBy: 'Masturbation',
    abstinenceDays: '3 days',
    volume: '1.5',
    liquefactionTime: '30 minutes',
    color: 'Grayish white',
    reactionPh: 'Alkaline',
    viscosity: 'Viscous, grade (2)',
    concentration: '75',
    totalCount: '112.5',
    pusCells: '2-4',
    rbcs: '0-1',
    agglutination: '0 %',
    immatureGermCells: '1-3',
    epithelialCells: 'Nil',
    vitality30Min: '',
    vitalityViability: '70',
    vitality2ndHour: '',
    vitality3rdHour: '',
    vitality4thHour: '',
    rapidProgressivePR: '25',
    slowProgressivePR: '30',
    nonProgressiveNP: '15',
    immotileIM: '30',
    totalProgressivePR: '55',
    totalMotility: '70',
    deadFormsFirstHour: '30',
    normalForms: '70',
    abnormalForms: '30',
    headDefects: '',
    neckDefects: '',
    tailDefects: '',
    cytoplasmicDroplets: 'Nil',
    pathologistNotes: '',
  };

  const metrics = computeSemenDerivedMetrics(photoCase);
  assert.strictEqual(metrics.totalCountDisplay, '112.5');
  assert.strictEqual(metrics.vitality1stMillion, '52.5 million/ml');
  assert.strictEqual(metrics.gradeAMillion, '18.75 million/ml');
  assert.strictEqual(metrics.gradeBMillion, '22.5 million/ml');
  assert.strictEqual(metrics.gradeCMillion, '11.25 million/ml');
  assert.strictEqual(metrics.gradeDMillion, '22.5 million/ml');
  assert.strictEqual(metrics.gradeABNum, 55);
  assert.strictEqual(metrics.gradeABMillion, '41.25 million/ml');
  assert.strictEqual(metrics.deadFormsNum, 30);
  assert.strictEqual(metrics.deadFormsMillion, '22.5 million/ml');

  const serialized = serializeSemen(photoCase);
  const parsed = parseSemen(serialized);
  assert.strictEqual(parsed.sampleObtainedBy, 'Masturbation');
  assert.strictEqual(parsed.abstinenceDays, '3 days');
  assert.strictEqual(parsed.reactionPh, 'Alkaline');
  assert.strictEqual(parsed.viscosity, 'Viscous, grade (2)');
  assert.strictEqual(parsed.immatureGermCells, '1-3');
  assert.strictEqual(parsed.deadFormsFirstHour, '30');

  const [p1, p2] = renderPrintBodyPages(createParams(serialized, 'A4'));
  assert.ok(p1.includes('Seminal Fluid Analysis'));
  assert.ok(p1.includes('Sample obtained by') && p1.includes('Masturbation'));
  assert.ok(p1.includes('Abstinence period') && p1.includes('3 days'));
  assert.ok(p1.includes('1.5 mL') && p1.includes('30 minutes') && p1.includes('Grayish white') && p1.includes('Alkaline') && p1.includes('Viscous, grade (2)'));
  assert.ok(p1.includes('Total Sperm Count :') && p1.includes('75') && p1.includes('112.5'));
  assert.ok(p1.includes('(2-4) /HPF') && p1.includes('(0-1) /HPF') && p1.includes('(1-3) /HPF') && p1.includes('0 %') && p1.includes('Nil'));
  assert.ok(p1.includes('After 1 hour') && p1.includes('70 %') && p1.includes('52.5 million/ml'));
  assert.ok(p1.includes('Normal &gt;60%') && p1.includes('30min') && p1.includes('1st') && p1.includes('4th'));
  assert.ok(p1.includes('page 1 from 2'));

  assert.ok(p2.includes('Sperm Motility') && p2.includes('First hour profile'));
  assert.ok(p2.includes('Grade A (Rapid, straight line motility)') && p2.includes('18.75 million/ml'));
  assert.ok(p2.includes('Grade B (Slower, lateral movement)') && p2.includes('22.5 million/ml'));
  assert.ok(p2.includes('Grade C (No forward progression)') && p2.includes('11.25 million/ml'));
  assert.ok(p2.includes('Grade D (No movement)') && p2.includes('22.5 million/ml'));
  assert.ok(p2.includes('Grade A+B') && p2.includes('55 %') && p2.includes('41.25 million/ml'));
  assert.ok(p2.includes('Normal: Progressive Motility (Grade A+B) &ge; 30%, Total Motility (A+B+C) &ge; 42% (WHO 6th Ed. 2021)'));
  assert.ok(p2.includes('Dead forms in first hour:') && p2.includes('30 %') && p2.includes('22.5 million/ml'));
  assert.ok(p2.includes('Comment:') && p2.includes('Normal sperm') && p2.includes('70 %') && p2.includes('Abnormal sperm') && p2.includes('30 %'));
  assert.ok(p2.includes('First hour') && p2.includes('page 2 from 2'));

  // Zero Arabic leakage in medical body
  assert.ok(!/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(p1), 'Page 1 body must remain strictly English');
  assert.ok(!/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(p2), 'Page 2 body must remain strictly English');

  console.log('✅ 1. Exact reference photo case calculations, roundtrip, and 2-page HTML verified.');
}

// 2. Auto-balance Grade D when editing A, B, or C + Auto Dead Forms from Vitality
{
  let state: SemenAnalysisData = {
    ...DEFAULT_SEMEN_DATA,
    concentration: '75',
    volume: '1.5',
    rapidProgressivePR: '35',
    slowProgressivePR: '25',
    nonProgressiveNP: '15',
    immotileIM: '25',
  };

  // Increasing Grade A by +15 automatically subtracts 15 from Grade D (25 -> 10)
  state = applySemenFieldChange(state, 'rapidProgressivePR', '50', { autoBalanceD: true });
  assert.strictEqual(state.immotileIM, '10', 'Entering Grade A=50 must automatically reduce Grade D to 10');
  assert.strictEqual(state.totalProgressivePR, '75');
  assert.strictEqual(state.totalMotility, '90');

  // Changing Grade A to 25, B to 30, C to 15 -> Grade D auto-balances to 30
  state = applySemenFieldChange(state, 'rapidProgressivePR', '25', { autoBalanceD: true });
  state = applySemenFieldChange(state, 'slowProgressivePR', '30', { autoBalanceD: true });
  state = applySemenFieldChange(state, 'nonProgressiveNP', '15', { autoBalanceD: true });
  assert.strictEqual(state.immotileIM, '30');
  assert.strictEqual(state.totalProgressivePR, '55');

  // Direct manual override on Grade D is respected
  state = applySemenFieldChange(state, 'immotileIM', '22', { autoBalanceD: true });
  assert.strictEqual(state.immotileIM, '22');

  // Auto-balance OFF preserves Grade D
  state = applySemenFieldChange(state, 'rapidProgressivePR', '40', { autoBalanceD: false });
  assert.strictEqual(state.immotileIM, '22');

  // Changing Vitality automatically updates Dead forms = 100 - Vitality
  state = applySemenFieldChange(state, 'vitalityViability', '68');
  assert.strictEqual(state.deadFormsFirstHour, '32');

  // Changing Volume / Concentration updates Total Count
  state = applySemenFieldChange(state, 'volume', '2.0');
  assert.strictEqual(state.totalCount, '150');

  console.log('✅ 2. Auto-balance Grade D, Dead Forms, and Total Count reactive math verified.');
}

// 3. Reactive SVG Curves Verification (Vitality Line Curve + Ovum Visual + Motility Bars)
{
  const lowCase = computeSemenDerivedMetrics({
    ...DEFAULT_SEMEN_DATA,
    vitality30Min: '',
    vitalityViability: '35',
    vitality2ndHour: '',
    rapidProgressivePR: '10',
    slowProgressivePR: '15',
    nonProgressiveNP: '20',
    immotileIM: '55',
  });
  const highMultiHourCase = computeSemenDerivedMetrics({
    ...DEFAULT_SEMEN_DATA,
    vitality30Min: '85',
    vitalityViability: '75',
    vitality2ndHour: '60',
    vitality3rdHour: '45',
    vitality4thHour: '30',
    rapidProgressivePR: '50',
    slowProgressivePR: '25',
    nonProgressiveNP: '10',
    immotileIM: '15',
  });

  const curveLow = renderSemenVitalityCurveSvg(lowCase);
  const curveMulti = renderSemenVitalityCurveSvg(highMultiHourCase);
  assert.notStrictEqual(curveLow, curveMulti, 'Vitality curve SVG must dynamically react to vitality values');
  assert.ok(curveLow.includes('#dc2626'), 'Low vitality (<60%) curve should highlight in red');
  assert.ok(curveMulti.includes('points="'), 'Multi-hour vitality curve must contain polyline points');

  const ovumLow = renderSemenVitalityOvumSvg(lowCase);
  const ovumHigh = renderSemenVitalityOvumSvg(highMultiHourCase);
  assert.ok(ovumLow.includes('35 %') && ovumHigh.includes('75 %'), 'Ovum visual must show live vitality %');
  assert.notStrictEqual(ovumLow, ovumHigh, 'Ovum & sperm visual must dynamically react to vitality %');

  const barLow = renderSemenMotilityBarChartSvg(lowCase);
  const barHigh = renderSemenMotilityBarChartSvg(highMultiHourCase);
  assert.ok(barLow.includes('10%') && barLow.includes('55%'));
  assert.ok(barHigh.includes('50%') && barHigh.includes('15%'));
  assert.notStrictEqual(barLow, barHigh, 'Motility bar chart SVG must dynamically react to A/B/C/D values');

  console.log('✅ 3. All 3 reactive SVG charts (Vitality Curve, Ovum Graphic, Motility Bars) verified.');
}

// 4. Backward Compatibility with Legacy Stored SFA Records
{
  const legacyText = [
    '[SEMINAL FLUID ANALYSIS - S.F.A (WHO GUIDELINES)]',
    'PHYSICAL: Abstinence: 4 days | Volume: 2.8 mL | Color: Greyish-White | Appearance: Homogeneous | Liquefaction: 25 min | Viscosity: Normal | pH: 7.6 | Odor: Characteristic',
    'COUNT: Concentration: 50 M/mL | Total Count: 140 M/ejac | Pus Cells: 2-4 /HPF | RBCs: 0-1 /HPF | Agglutination: Nil | Aggregation: Nil | Epith: Few | Germ Cells: 1-2 | Bacteria: Nil',
    'MOTILITY: Rapid PR (A): 30% | Slow PR (B): 25% | Non-Prog (C): 15% | Immotile (D): 30% | Total PR: 55% | Total Motility: 70% | Vitality: 72%',
    'MORPHOLOGY: Normal Forms: 65% | Abnormal Forms: 35% | Head Defects: 20% | Neck Defects: 8% | Tail Defects: 7% | ERC: Nil%',
  ].join('\n');

  const parsedLegacy = parseSemen(legacyText);
  assert.strictEqual(parsedLegacy.sampleObtainedBy, 'Masturbation');
  assert.strictEqual(parsedLegacy.reactionPh, '7.6');
  assert.strictEqual(parsedLegacy.immatureGermCells, '1-2');
  assert.strictEqual(parsedLegacy.deadFormsFirstHour, '28', 'Legacy records without Dead Forms must auto-derive 100 - Vitality');

  const [lp1, lp2] = renderPrintBodyPages(createParams(legacyText, 'A5'));
  assert.ok(lp1.includes('140') && lp1.includes('72 %') && lp1.includes('36 million/ml'));
  assert.ok(lp2.includes('28 %') && lp2.includes('14 million/ml'));
  assert.ok(!(lp1 + lp2).includes('Nil%'), 'Legacy Nil% must be sanitized');

  console.log('✅ 4. Legacy stored SFA backward compatibility verified on A5.');
}

console.log('🎉 ALL S.F.A REDESIGN UNIT TESTS PASSED!');
