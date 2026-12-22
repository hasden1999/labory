import assert from 'node:assert/strict';
import {
  renderPrintBodyPages,
  generateHistogramSvg,
  type PrintBodyParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';
import { renderCbcHistogramsSvg } from '../../apps/web/src/lib/deviceEngine';
import { DEFAULT_GSE_DATA, serializeGse } from '../../apps/web/src/components/workstations/GseModal';
import { DEFAULT_SEMEN_DATA, serializeSemen } from '../../apps/web/src/components/workstations/SemenFormModal';
import { DEFAULT_MICROBIOLOGY_DATA, serializeMicrobiology } from '../../apps/web/src/components/workstations/MicrobiologyModal';
import { serializeAmhAnalysis } from '../../apps/web/src/components/workstations/AmhFormModal';

console.log('🧪 Running Ready-Made Clinical Forms Clarity & High-Contrast Unit/RefRange Tests...');

function buildParams(
  tests: any[],
  paperSize: 'A4' | 'A5' = 'A4',
  extraSettings: Record<string, any> = {},
  priorSamples: any[] = []
): PrintBodyParams {
  const sample = {
    id: 'smp-clarity-1',
    sampleNumber: 121215,
    patientId: 'pat-clarity-1',
    createdAt: '2026-12-19T09:24:00.000Z',
    patient: { id: 'pat-clarity-1', name: 'Mustafa Sahib', age: 35, gender: 'MALE' },
    tests,
  };
  const settings = {
    paperSize,
    labName: 'Al-Shifa Specialist Lab',
    primaryColor: '#005691',
    specialFormFontSize: 14,
    specialFormLineSpacingPct: 100,
    showPreviousResults: true,
    ...extraSettings,
  };
  return {
    sample,
    store: { settings, samples: priorSamples, supervisors: [], tests: [], specialties: [], testGroups: [] },
    settings,
    sectionParam: 'all',
    template: 'CLASSIC',
    primaryCol: '#005691',
    textColor: '#0f172a',
    borderColor: '#cbd5e1',
    headerBgColor: '#005691',
    headerTextColor: '#ffffff',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    unitFontSize: 11,
    refRangeFontSize: 11,
    specialFormFontSize: 14,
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
    containerClass: paperSize === 'A5' ? 'report-card paper-a5' : 'report-card',
    renderWatermark: () => '',
    renderFooter: () => '<footer>Verified</footer>',
    safePatientName: 'Mustafa Sahib',
    safeDoctorName: 'Self / Direct',
    safeLabName: 'Al-Shifa Specialist Lab',
    safeFooter: 'Verified',
    clinicalAge: '35 Years',
    patient: sample.patient,
    doctor: { name: 'Self / Direct' },
    headerParams: {
      settings,
      safeLabName: 'Al-Shifa Specialist Lab',
      safeLabSubtitle: 'Microbiology',
      safeAddress: 'Najaf',
      safePhone: '07800000000',
      safeDocName: 'Specialist',
      safeDocTitle: 'Microbiology',
      safeLicense: '4217',
      paperSize,
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: 'Mustafa Sahib',
      safeDoctorName: 'Self / Direct',
      clinicalAge: '35 Years',
      gender: 'Male',
      sampleNumber: 121215,
      primaryCol: '#005691',
      createdAt: sample.createdAt,
      paperSize,
    },
    generateHistogramSvg,
  } as any;
}

// 1. CBC Templates: crisp sans-serif tabular-nums (zero Consolas), high-contrast #0f172a units & ref ranges, 1-page fit
{
  const cbcRaw = [
    '[CBC - COMPLETE BLOOD COUNT & 3-PART DIFFERENTIAL]',
    'ERYTHROID: RBC: 5.0 10^12/L | HGB: 14.9 g/dL | HCT: 44.0 % | MCV: 88 fL | MCH: 29.8 pg | MCHC: 33.9 g/dL | RDW: 12 % | RDW-SD: 34 fL',
    'PLATELETS: PLT: 344 10^9/L | MPV: 7 fL | PDW: 16 fL | PCT: 0.200 % | P-LCR: 8.9 % | P-LCC: 25 10^9/L',
    'LEUKOCYTES: WBC: 8.8 10^9/L',
    'DIFFERENTIAL_3PART: GRA%: 39 % | GRA#: 3.43 10^9/L | LYM%: 66 % | LYM#: 5.81 10^9/L | MID%: 6 % | MID#: 0.53 10^9/L',
    'DIFFERENTIAL: Neut: 55% | Lymph: 35% | Mono: 6% | Eos: 3% | Baso: 1%',
  ].join('\n');

  const priorVisits = [
    {
      id: 'smp-prior-1',
      sampleNumber: 121100,
      patientId: 'pat-clarity-1',
      createdAt: '2026-12-13T09:00:00.000Z',
      tests: [{ id: 'st-p1', testId: 't-cbc', resultValue: cbcRaw, test: { id: 't-cbc', code: 'CBC', name: 'CBC' } }],
    },
  ];

  const layouts = [
    'MINDRAY_3PART',
    'MINDRAY_5PART',
    'SWELAB_3PART',
    'SYSMEX_3PART',
    'CLINICAL_UNIFIED',
    'CLASSIC_5PART',
  ];

  for (const layout of layouts) {
    const pages = renderPrintBodyPages(
      buildParams(
        [{ id: 'st-cbc', testId: 't-cbc', test: { code: 'CBC', name: 'CBC' }, resultValue: cbcRaw }],
        'A4',
        {
          cbcLayoutTemplate: layout,
          showManualCbcHistograms: true,
          enableCbcDiagnosticReport: true,
        },
        priorVisits
      )
    );
    assert.equal(pages.length, 1, `CBC ${layout} A4 must remain 1 single page`);
    const html = pages[0];
    assert.ok(!html.includes('Consolas'), `CBC ${layout} must not use thin Consolas monospace font`);
    assert.ok(html.includes('tabular-nums'), `CBC ${layout} must enforce tabular-nums alignment`);

    // Verify Unit cell (g/dL) uses #0f172a and bold weight 700, never pale #64748b
    const unitMatch = html.match(/<td[^>]*>g\/d[lL]<\/td>/);
    if (unitMatch) {
      assert.ok(unitMatch[0].includes('#0f172a'), `CBC ${layout} Unit cell must use crisp #0f172a: ${unitMatch[0]}`);
      assert.ok(unitMatch[0].includes('font-weight: 700'), `CBC ${layout} Unit cell must have font-weight: 700: ${unitMatch[0]}`);
      assert.ok(!unitMatch[0].includes('#64748b'), `CBC ${layout} Unit cell must not use pale #64748b`);
    }
  }

  // Bold designer setting elevates CBC Unit & RefRange to 800
  const boldMindrayHtml = renderPrintBodyPages(
    buildParams(
      [{ id: 'st-cbc', testId: 't-cbc', test: { code: 'CBC', name: 'CBC' }, resultValue: cbcRaw }],
      'A4',
      { cbcLayoutTemplate: 'MINDRAY_3PART', unitFontWeight: 'bold', refRangeFontWeight: 'bold' }
    )
  )[0];
  const boldUnitMatch = boldMindrayHtml.match(/<td[^>]*>10\^9\/L<\/td>/);
  assert.ok(boldUnitMatch && boldUnitMatch[0].includes('font-weight: 800'), 'CBC Mindray Unit must honor unitFontWeight=bold (800)');

  // Histogram SVG ticks use crisp #0f172a
  const histSvg = renderCbcHistogramsSvg({ wbc: [0, 12, 55, 22, 18, 40, 28, 5, 0] });
  assert.ok(histSvg.includes('fill="#0f172a"'), 'CBC histogram axis ticks must render in high-contrast #0f172a');
  assert.ok(!histSvg.includes('fill="#64748b"'), 'CBC histogram axis ticks must not use pale #64748b');

  console.log('  ✅ 1/3 CBC layouts & histograms verified (crisp sans-serif tabular-nums, #0f172a bold 700/800, 1-page fit)');
}

// 2. G.U.E: NORMAL RANGE column renders at full specialFormFontSize in #0f172a bold 700/800
{
  const gueRaw = [
    '[GENERAL URINE EXAMINATION (G.U.E)]',
    'PHYSICAL: Color: Yellow | Appearance: Clear | Specific Gravity: 1.020 | Reaction (pH): 6.0',
    'CHEMICAL: Protein: Trace | Glucose: + | Ketone: Nil | Bilirubin: Negative | Urob: Normal | Blood: Negative | Nitrite: Negative | Leukocytes: Negative',
    'MICROSCOPIC: Pus Cells: 4-6 /HPF | RBCs: 5-10 /HPF | Epithelial Cells: Moderate | Yeast: Yeast cells (Few)',
  ].join('\n');

  const gueHtml = renderPrintBodyPages(
    buildParams([{ id: 'st-gue', testId: 't-gue', test: { code: 'GUE', name: 'General Urine Examination' }, resultValue: gueRaw }])
  )[0];

  const normalRangeCellMatch = gueHtml.match(/<td[^>]*>Pale - Yellow<\/td>|<td[^>]*>1\.005 - 1\.030<\/td>/);
  assert.ok(normalRangeCellMatch, 'Expected G.U.E Normal Range cell in HTML');
  assert.ok(normalRangeCellMatch[0].includes('color: #0f172a'), `G.U.E Normal Range must use crisp #0f172a: ${normalRangeCellMatch[0]}`);
  assert.ok(normalRangeCellMatch[0].includes('font-weight: 700'), `G.U.E Normal Range must use bold 700: ${normalRangeCellMatch[0]}`);
  assert.ok(normalRangeCellMatch[0].includes('font-size: 14px'), `G.U.E Normal Range must match full 14px row size: ${normalRangeCellMatch[0]}`);
  assert.ok(!normalRangeCellMatch[0].includes('#64748b'), 'G.U.E Normal Range must never use pale #64748b');

  console.log('  ✅ 2/3 G.U.E NORMAL RANGE column verified (full font size, #0f172a, bold 700)');
}

// 3. All Other Ready-Made Forms (G.S.E, S.F.A, AMH, Beta-HCG, Culture, Body Fluid, Coag, OGTT, H.V.Swab) + General Tests
{
  const gseHtml = renderPrintBodyPages(
    buildParams([
      {
        id: 'st-gse',
        testId: 't-gse',
        test: { code: 'GSE', name: 'General Stool Examination' },
        resultValue: serializeGse({ ...DEFAULT_GSE_DATA, color: 'Brown', consistency: 'Soft', pusCells: '1-2' }),
      },
    ])
  )[0];
  assert.ok(gseHtml.includes('data-gse-table="true"'), 'G.S.E must render unified tabular layout matching G.U.E');
  assert.ok(gseHtml.includes('COMPLETE STOOL ANALYSIS REPORT'), 'G.S.E banner must match G.U.E structure');
  assert.ok(gseHtml.includes('color: #0f172a; font-weight: 700; font-size: 14px; overflow-wrap: break-word; word-break: normal;">Brown</td>'), 'G.S.E Normal Range cells must render crisp #0f172a bold 700');
  assert.ok(gseHtml.includes('>0 - 5 /HPF</td>'), 'G.S.E Pus Cells must display standardized Normal Range');

  const sfaPages = renderPrintBodyPages(
    buildParams(
      [
        {
          id: 'st-sfa',
          testId: 't-sfa',
          test: { code: 'SFA', name: 'Seminal Fluid Analysis' },
          resultValue: serializeSemen({
            ...DEFAULT_SEMEN_DATA,
            volume: '2.5',
            concentration: '24',
            totalCount: '60',
            totalProgressivePR: '40',
            nonProgressiveNP: '15',
            immotileIM: '45',
            vitalityViability: '70',
            normalForms: '5',
            abnormalForms: '95',
            headDefects: '50',
            neckDefects: '25',
            tailDefects: '20',
          }),
        },
      ],
      'A4',
      { sfaReportTemplate: 'ADVANCED_3PAGE' }
    )
  );
  assert.equal(sfaPages.length, 3, 'S.F.A ADVANCED_3PAGE must remain exactly 3 pages');
  const sfaAll = sfaPages.join('\n');
  assert.ok(sfaAll.includes('color: #0f172a; font-weight: 700; margin-left: 4px;'), 'S.F.A reference badges must use crisp #0f172a bold 700');
  assert.ok(sfaAll.includes('>million / mL</span>'), 'S.F.A count units must render clearly');

  const amhHtml = renderPrintBodyPages(
    buildParams([
      {
        id: 'st-amh',
        testId: 't-amh',
        test: { code: 'AMH', name: 'AMH', unit: 'ng/mL' },
        resultValue: serializeAmhAnalysis({ resultValue: '2.2', unit: 'ng/mL', analyzer: 'VIDAS', isManual: false, flag: '', interpretation: '', notes: '' }),
      },
    ])
  )[0];
  assert.ok(amhHtml.includes('color: #0f172a;">ng/mL</span>'), 'AMH unit must use #0f172a');

  const cultHtml = renderPrintBodyPages(
    buildParams([
      {
        id: 'st-cult',
        testId: 't-cult',
        test: { code: 'UCULT', name: 'Urine Culture' },
        resultValue: serializeMicrobiology({
          ...DEFAULT_MICROBIOLOGY_DATA,
          specimen: 'Midstream Urine',
          organism: 'E. coli',
          antibiogram: [{ antibiotic: 'Imipenem', diskContent: '10 ug', zoneMm: 26, interpretation: 'S' }],
        }),
      },
    ])
  )[0];
  assert.ok(cultHtml.includes('color:#0f172a; white-space:nowrap;">26 mm</td>'), 'Culture zone mm must render in #0f172a bold');

  const coagOgttFluidPages = renderPrintBodyPages(
    buildParams([
      {
        id: 'st-coag',
        testId: 't-coag',
        test: { code: 'COAG-PROFILE', name: 'Coagulation Profile' },
        resultValue: JSON.stringify({ _formType: 'COAG_PROFILE', ptPatient: '13.0', ptControl: '12.0', inr: '1.08', aptt: '32.0' }),
      },
      {
        id: 'st-ogtt',
        testId: 't-ogtt',
        test: { code: 'OGTT-CURVE', name: 'OGTT Curve' },
        resultValue: JSON.stringify({ _formType: 'OGTT_CURVE', fastingBlood: '92', hour1Blood: '145', hour2Blood: '118' }),
      },
      {
        id: 'st-bf',
        testId: 't-bf',
        test: { code: 'BODY-FLUID', name: 'CSF Analysis' },
        resultValue: JSON.stringify({ _formType: 'BODY_FLUID', fluidType: 'CSF', protein: '30', glucose: '60', wbcCount: '3' }),
      },
      {
        id: 'st-fbs',
        testId: 't-fbs',
        test: { code: 'FBS', name: 'Fasting Blood Sugar', category: 'Clinical Chemistry', unit: 'mg/dL', refRangeText: '70 - 100' },
        resultValue: '94',
      },
    ])
  ).join('\n');

  assert.ok(coagOgttFluidPages.includes('color: #0f172a; font-weight: 700; font-size: 14px;">sec</td>'), 'Coagulation unit must render in #0f172a bold 700');
  assert.ok(coagOgttFluidPages.includes('color: #0f172a; font-weight: 700; font-size: 14px;">25.0 - 35.0</td>'), 'Coagulation reference range must render in #0f172a bold 700');
  assert.ok(coagOgttFluidPages.includes('font-weight:700;color:#0f172a;">mg/dL</span>'), 'OGTT & Body Fluid units must render in #0f172a bold 700');
  assert.ok(!coagOgttFluidPages.includes('opacity: 0.85; text-align: left;">mg/dL'), 'General test Unit cell must not fade with opacity: 0.85');

  console.log('  ✅ 3/3 G.S.E, S.F.A, AMH, Culture, Coagulation, OGTT, Body Fluid & General Tests clarity verified');
}

console.log('🎉 ALL READY-MADE CLINICAL FORMS CLARITY & CONTRAST TESTS PASSED!');
