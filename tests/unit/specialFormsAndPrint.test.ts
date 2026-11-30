import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SEMEN_DATA,
  serializeSemen,
  parseSemen,
} from '../../apps/web/src/components/workstations/SemenFormModal';
import {
  DEFAULT_GSE_DATA,
  serializeGse,
  parseGse,
} from '../../apps/web/src/components/workstations/GseModal';
import {
  DEFAULT_MICROBIOLOGY_DATA,
  serializeMicrobiology,
} from '../../apps/web/src/components/workstations/MicrobiologyModal';
import { renderPrintBodyPages, PrintBodyParams, isCultureTest, isGeneralTest } from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';
import { evaluateGueParameter, formatGueMicroscopicHpf } from '../../apps/web/src/lib/gueEvaluation';
import { QUANTITY_OPTIONS } from '../../apps/web/src/components/UrineFormModal';

console.log('🧪 Starting Specialized Forms & Print Layout Unit Tests...');

function createBasePrintParams(tests: any[], paperSize: 'A4' | 'A5' = 'A4'): PrintBodyParams {
  const sample = {
    id: 'sample-test-1',
    sampleNumber: 1042,
    createdAt: '2026-11-15T10:00:00.000Z',
    patient: { id: 'p-1', name: 'Ahmed Ali', age: 32, gender: 'M' },
    tests,
  };
  return {
    sample,
    store: { settings: {}, supervisors: [], tests: [] },
    settings: { paperSize, labName: 'Al-Shifa Lab' },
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
    paperSize,
    containerClass: paperSize === 'A5' ? 'page-container a5' : 'page-container a4',
    renderWatermark: () => '',
    renderFooter: () => '<footer>Verified Lab Footer</footer>',
    safePatientName: 'Ahmed Ali',
    safeDoctorName: 'Dr. Hassan',
    safeLabName: 'Al-Shifa Lab',
    safeFooter: 'Verified Lab Footer',
    clinicalAge: '32 Years',
    patient: sample.patient,
    doctor: { name: 'Dr. Hassan' },
    headerParams: {
      settings: {},
      safeLabName: 'Al-Shifa Lab',
      safeLabSubtitle: 'Medical Laboratory',
      safeAddress: 'Baghdad',
      safePhone: '07700000000',
      safeDocName: 'Dr. Hassan',
      safeDocTitle: 'Director',
      safeLicense: '1234',
      paperSize,
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: 'Ahmed Ali',
      safeDoctorName: 'Dr. Hassan',
      clinicalAge: '32 Years',
      gender: 'Male',
      sampleNumber: 1042,
      primaryCol: '#0f766e',
      createdAt: '2026-11-15T10:00:00.000Z',
      paperSize,
    },
  };
}

// 1. SFA serialize/parse invariants
{
  const semenText = serializeSemen({
    ...DEFAULT_SEMEN_DATA,
    abstinenceDays: '3-5 days',
    volume: '2.5',
    reactionPh: '7.6',
    concentration: '12',
    totalCount: '30',
    pusCells: '6-8',
    rbcs: '0-2',
    epithelialCells: 'Few',
    agglutination: 'Nil',
    cytoplasmicDroplets: 'Nil',
    rapidProgressivePR: '15',
    slowProgressivePR: '10',
    totalProgressivePR: '25',
    nonProgressiveNP: '15',
    immotileIM: '60',
    totalMotility: '40',
    vitalityViability: '50',
    normalForms: '3',
    abnormalForms: '97',
    headDefects: '55',
    neckDefects: '22',
    tailDefects: '20',
    clinicalImpression: 'Oligoasthenoteratozoospermia (OAT)',
    pathologistNotes: 'Repeat after 3 months.',
  });

  assert.ok(semenText.includes('ERC: Nil'), 'ERC: Nil should NOT include %');
  assert.ok(!semenText.includes('ERC: Nil%'), 'ERC: Nil% regression detected');

  const semenNumericErc = serializeSemen({
    ...DEFAULT_SEMEN_DATA,
    cytoplasmicDroplets: '4',
  });
  assert.ok(semenNumericErc.includes('ERC: 4%'), 'Numeric ERC should append %');

  const reparsed = parseSemen(semenText);
  assert.strictEqual(reparsed.abstinenceDays, '3-5 days');
  assert.strictEqual(reparsed.cytoplasmicDroplets, 'Nil');
  assert.strictEqual(reparsed.concentration, '12');
  assert.strictEqual(reparsed.totalProgressivePR, '25');
  assert.strictEqual(reparsed.clinicalImpression, 'Oligoasthenoteratozoospermia (OAT)');
  assert.strictEqual(reparsed.pathologistNotes, 'Repeat after 3 months.');

  // PrintBody SFA A4 rendering:
  // (A) Adaptive / ADVANCED_3PAGE when morphology defects (head/neck/tail) are provided
  const sfaPagesA4 = renderPrintBodyPages(
    createBasePrintParams(
      [{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: semenText }],
      'A4'
    )
  );
  assert.strictEqual(sfaPagesA4.length, 3, 'SFA report with morphology defects should render 3 dedicated pages in adaptive/ADVANCED_3PAGE mode');
  const [sfaPage1A4, sfaPage2A4, sfaPage3A4] = sfaPagesA4;
  const sfaHtmlA4 = sfaPage1A4 + '\n' + sfaPage2A4 + '\n' + sfaPage3A4;
  assert.ok(sfaPage1A4.includes('Seminal Fluid Analysis'));
  assert.ok(sfaPage1A4.includes('Collection') && sfaPage1A4.includes('Macroscopic Examination') && sfaPage1A4.includes('Microscopic Examination') && sfaPage1A4.includes('Sperm Vitality'));
  assert.ok(sfaPage1A4.includes('page 1 from 3'));
  assert.ok(sfaPage1A4.includes('<polyline'), 'Page 1 must include reactive Vitality SVG curve');
  assert.ok(sfaPage2A4.includes('Sperm Motility') && sfaPage2A4.includes('First hour profile'));
  assert.ok(sfaPage2A4.includes('Normal: Grade A &gt; 25%, or Grade (A+B) &gt; 50%'));
  assert.ok(sfaPage2A4.includes('Dead forms in first hour:'));
  assert.ok(sfaPage2A4.includes('Comment:') && sfaPage2A4.includes('Normal sperm') && sfaPage2A4.includes('Abnormal sperm'));
  assert.ok(sfaPage2A4.includes('data-grade="Grade A"'), 'Page 2 must include reactive Motility bar chart');
  assert.ok(sfaPage2A4.includes('page 2 from 3'));
  assert.ok(sfaPage3A4.includes('page 3 from 3'), 'Page 3 must render morphology breakdown footer');
  assert.ok(!sfaHtmlA4.includes('Nil%'), 'SFA print must never display ERC: Nil%');
  assert.ok(!sfaHtmlA4.includes('Oligoasthenoteratozoospermia'), 'SFA print must keep Diagnostic Impression omitted');
  assert.ok(sfaHtmlA4.includes('<table'), 'SFA print should render structured tables');
  assert.ok(sfaHtmlA4.includes('#b91c1c'), 'Abnormal SFA values should be highlighted in red');

  // (B) Explicit CLASSIC_2PAGE mode must strictly render 2 dedicated pages (A4 & A5)
  const classicParamsA4 = createBasePrintParams(
    [{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: semenText }],
    'A4'
  );
  classicParamsA4.settings = { ...classicParamsA4.settings, sfaReportTemplate: 'CLASSIC_2PAGE' };
  const sfaClassicPagesA4 = renderPrintBodyPages(classicParamsA4);
  assert.strictEqual(sfaClassicPagesA4.length, 2, 'SFA CLASSIC_2PAGE A4 should render exactly 2 dedicated pages');
  assert.ok(sfaClassicPagesA4[0].includes('page 1 from 2') && sfaClassicPagesA4[1].includes('page 2 from 2'));

  // Legacy Nil% cleanup in PrintBody SFA + A5 layout check (both CLASSIC_2PAGE and adaptive 3-page)
  const legacySfaText = semenText.replace('ERC: Nil', 'ERC: Nil%');
  const sfaPagesA5 = renderPrintBodyPages(
    createBasePrintParams(
      [{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: legacySfaText }],
      'A5'
    )
  );
  assert.strictEqual(sfaPagesA5.length, 3, 'SFA A5 with morphology defects should render 3 dedicated pages in adaptive mode');
  assert.ok(!(sfaPagesA5.join('\n')).includes('Nil%'), 'Legacy stored ERC: Nil% should be sanitized on print');
  assert.ok(sfaPagesA5[0].includes('page 1 from 3') && sfaPagesA5[1].includes('page 2 from 3') && sfaPagesA5[2].includes('page 3 from 3'));

  const classicParamsA5 = createBasePrintParams(
    [{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: legacySfaText }],
    'A5'
  );
  classicParamsA5.settings = { ...classicParamsA5.settings, sfaReportTemplate: 'CLASSIC_2PAGE' };
  const sfaClassicPagesA5 = renderPrintBodyPages(classicParamsA5);
  assert.strictEqual(sfaClassicPagesA5.length, 2, 'SFA CLASSIC_2PAGE A5 should render 2 dedicated pages');
  assert.ok(sfaClassicPagesA5[0].includes('page 1 from 2') && sfaClassicPagesA5[1].includes('page 2 from 2'));

  // Azoospermia must NOT falsely flag 0% motility/vitality/morphology in red; only count fields flag
  const azooText = serializeSemen({
    ...DEFAULT_SEMEN_DATA,
    volume: '2.0',
    reactionPh: '7.5',
    concentration: 'Nil (Azoospermia)',
    totalCount: 'Nil (Azoospermia)',
    totalProgressivePR: '0',
    totalMotility: '0',
    vitalityViability: '0',
    normalForms: '0',
  });
  const azooPages = renderPrintBodyPages(
    createBasePrintParams(
      [{ id: 'st-sfa-azoo', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: azooText }],
      'A4'
    )
  );
  assert.strictEqual(azooPages.length, 2);
  const prZeroIdx = azooPages[1].indexOf('Grade A+B');
  assert.ok(prZeroIdx > -1, 'Expected Grade A+B row in SFA page 2');
  const prZeroSegment = azooPages[1].slice(prZeroIdx, prZeroIdx + 420);
  assert.ok(!prZeroSegment.includes('#b91c1c'), 'Azoospermia Grade A+B 0% should not be highlighted as red abnormal');

  console.log('✅ 1. SFA serialization, 2-page A4/A5 printing with reactive curves, ERC & Azoospermia checks passed.');
}

// 2. GUE & GSE serialize/parse & print responsiveness
{
  const gseText = serializeGse({
    ...DEFAULT_GSE_DATA,
    color: 'Greenish / Mucoid',
    consistency: 'Watery',
    pusCells: '20-25',
    rbcs: '8-10',
    yeastMonilia: '++',
    parasites: [{ id: 'p-1', organism: 'Giardia lamblia', stage: 'Trophozoite' }],
    notes: 'Immediate clinical correlation advised.',
  });
  const parsedGse = parseGse(gseText);
  assert.strictEqual(parsedGse.consistency, 'Watery');
  assert.strictEqual(parsedGse.parasites.length, 1);
  assert.strictEqual(parsedGse.parasites[0].organism, 'Giardia lamblia');

  const gsePagesA5 = renderPrintBodyPages(
    createBasePrintParams(
      [{ id: 'st-gse', testId: 't-gse', test: { code: 'GSE', name: 'General Stool Examination' }, resultValue: gseText }],
      'A5'
    )
  );
  assert.strictEqual(gsePagesA5.length, 1);
  assert.ok(gsePagesA5[0].includes('repeat(2, 1fr)'), 'GSE A5 microscopic grid should collapse to 2 columns');
  assert.ok(gsePagesA5[0].includes('#dc2626'), 'Abnormal GSE findings must highlight in red');

  const gueText = `[GENERAL URINE EXAMINATION (G.U.E)]\nPHYSICAL: Color: Yellow | Appearance: Turbid | Reaction (pH): 4.0 | Specific Gravity: 1.002\nCHEMICAL: Protein: ++ | Glucose: Negative | Ketone: Negative | Bilirubin: Negative | Urob: Normal | Blood: + | Nitrite: Positive | Leukocytes: ++\nMICROSCOPIC: Pus Cells: 25-30 /HPF | RBCs: 3-4 /HPF | Epithelial Cells: Few | Crystals: Calcium oxalate (++)\nNOTES: Significant pyuria.`;
  const guePagesA5 = renderPrintBodyPages(
    createBasePrintParams(
      [{ id: 'st-gue', testId: 't-gue', test: { code: 'GUE', name: 'General Urine Examination' }, resultValue: gueText }],
      'A5'
    )
  );
  assert.strictEqual(guePagesA5.length, 1);
  const gueSectionStart = guePagesA5[0].indexOf('GENERAL URINE EXAMINATION (G.U.E)');
  assert.ok(gueSectionStart > -1, 'GUE section heading must exist');
  const gueSectionHtml = guePagesA5[0].slice(gueSectionStart);
  assert.ok(gueSectionHtml.includes('<table'), 'GUE A5 should render unified structured table');
  assert.ok(gueSectionHtml.includes('COMPLETE URINALYSIS REPORT'), 'GUE report banner should include English subtitle');
  assert.ok(gueSectionHtml.includes('NORMAL RANGE'), 'GUE table should include NORMAL RANGE column');
  assert.ok(gueSectionHtml.includes('#dc2626') && gueSectionHtml.includes('↑'), 'Abnormal/High GUE findings must highlight in red with ↑ arrow');
  assert.ok(gueSectionHtml.includes('#2563eb') && gueSectionHtml.includes('↓'), 'Low GUE findings (pH 4.0 / Sp.Gr 1.002) must highlight in blue with ↓ arrow');
  assert.ok(!gueSectionHtml.includes('#dcfce7'), 'GUE report table must NOT render green background pills around normal results');
  assert.ok(!gueSectionHtml.includes('#fee2e2'), 'GUE report table must NOT render red background pills around abnormal results');
  assert.ok(!gueSectionHtml.includes('#fca5a5'), 'GUE report table must NOT render red capsule borders around abnormal results');
  assert.ok(gueSectionHtml.includes('Significant pyuria.'), 'GUE laboratory notes callout must render when present');
  assert.ok(!/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(guePagesA5[0]), 'GUE report must contain zero Arabic characters');

  // Direct unit checks on evaluateGueParameter parity (Normal=black, High/Abnormal=red ↑, Low=blue ↓)
  assert.strictEqual(evaluateGueParameter('spGravity', '1.002', 'physical').flag, 'LOW');
  assert.strictEqual(evaluateGueParameter('spGravity', '1.002', 'physical').color, '#2563eb');
  assert.strictEqual(evaluateGueParameter('spGravity', '1.002', 'physical').arrow, '↓');
  assert.strictEqual(evaluateGueParameter('spGravity', '1.020', 'physical').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('spGravity', '1.035', 'physical').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('spGravity', '1.035', 'physical').color, '#dc2626');
  assert.strictEqual(evaluateGueParameter('spGravity', '1.035', 'physical').arrow, '↑');
  assert.strictEqual(evaluateGueParameter('ph', '4.0', 'physical').flag, 'LOW');
  assert.strictEqual(evaluateGueParameter('ph', '6.0', 'physical').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('ph', '8.5', 'physical').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('protein', 'Nil', 'chemical').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('protein', '++', 'chemical').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('rbc', '0-2 /HPF', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('rbc', 'Nil', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('rbc', 'Nil /HPF', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('rbc', '3-4 /HPF', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('pus', '0-5 /HPF', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('pus', 'Nil /HPF', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('pus', '6-8 /HPF', 'microscopic').flag, 'HIGH');

  // formatGueMicroscopicHpf: Nil must never print with /HPF
  assert.strictEqual(formatGueMicroscopicHpf('Nil'), 'Nil');
  assert.strictEqual(formatGueMicroscopicHpf('Nil /HPF'), 'Nil');
  assert.strictEqual(formatGueMicroscopicHpf('Negative'), 'Negative');
  assert.strictEqual(formatGueMicroscopicHpf('0-2'), '0-2 /HPF');
  assert.strictEqual(formatGueMicroscopicHpf('0-2 /HPF'), '0-2 /HPF');

  // Epithelial Cells: Nil/Few normal; Moderate/Many and +..+++++ abnormal (red ↑)
  assert.strictEqual(evaluateGueParameter('epith', 'Nil', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('epith', 'Few', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('epith', 'Moderate', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('epith', 'Many', 'microscopic').flag, 'HIGH');
  for (const plus of ['+', '++', '+++', '++++', '+++++']) {
    const res = evaluateGueParameter('epith', plus, 'microscopic');
    assert.strictEqual(res.flag, 'HIGH', `Epithelial ${plus} must be HIGH`);
    assert.strictEqual(res.color, '#dc2626', `Epithelial ${plus} must be red`);
    assert.strictEqual(res.arrow, '↑', `Epithelial ${plus} must have ↑ arrow`);
  }

  // Crystals: physiological crystals in Few are NORMAL; +..+++++ or pathological crystals (even Few) are HIGH
  assert.strictEqual(evaluateGueParameter('crystals', 'Uric acid (Few)', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('crystals', 'Calcium oxalate (monohydrate) (Few)', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('crystals', 'Uric acid (Few), Calcium oxalate (Few)', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('crystals', 'Uric acid (Few), Calcium oxalate (+)', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('crystals', 'Calcium oxalate (++)', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('crystals', 'Uric acid (+++++)', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('crystals', 'Cystine (Few)', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('crystals', 'Leucine (Few)', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('crystals', 'Tyrosine (Few)', 'microscopic').flag, 'HIGH');

  // Bacteria: Few remains HIGH (red ↑)
  assert.strictEqual(evaluateGueParameter('bacteria', 'Few', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('bacteria', 'Few', 'microscopic').color, '#dc2626');

  // Crystals quantity options include 1 to 5 crosses
  for (const qty of ['Few', '+', '++', '+++', '++++', '+++++', 'Many']) {
    assert.ok(QUANTITY_OPTIONS.includes(qty), `QUANTITY_OPTIONS must include ${qty}`);
  }

  // PrintBody regression check: legacy "RBCs: Nil /HPF" + "Crystals: Uric acid (Few)" must print black without /HPF or ↑
  const gueNormalEdgeText = `[GENERAL URINE EXAMINATION (G.U.E)]\nPHYSICAL: Color: Yellow | Appearance: Clear | Reaction (pH): 6.0 | Specific Gravity: 1.020\nCHEMICAL: Protein: Nil | Glucose: Nil | Ketone: Nil | Bilirubin: Negative | Urob: Normal | Blood: Negative | Nitrite: Negative | Leukocytes: Negative\nMICROSCOPIC: Pus Cells: 0-2 /HPF | RBCs: Nil /HPF | Epithelial Cells: Few | Crystals: Uric acid (Few)`;
  const gueNormalEdgePages = renderPrintBodyPages(
    createBasePrintParams(
      [{ id: 'st-gue-normal', testId: 't-gue', test: { code: 'GUE', name: 'General Urine Examination' }, resultValue: gueNormalEdgeText }],
      'A4'
    )
  );
  const gueNormalSection = gueNormalEdgePages[0].slice(gueNormalEdgePages[0].indexOf('GENERAL URINE EXAMINATION (G.U.E)'));
  assert.ok(!gueNormalSection.includes('Nil /HPF'), 'Printed GUE must normalize legacy "Nil /HPF" to "Nil" without /HPF');
  assert.ok(gueNormalSection.includes('Uric acid (Few)'), 'Printed GUE must display Uric acid (Few)');
  assert.ok(!gueNormalSection.includes('#dc2626'), 'Normal GUE with RBCs Nil and Uric acid (Few) must NOT highlight in red');
  assert.ok(!gueNormalSection.includes('↑'), 'Normal GUE with RBCs Nil and Uric acid (Few) must NOT show ↑ arrow');

  const guePagesA4 = renderPrintBodyPages(
    createBasePrintParams(
      [{ id: 'st-gue', testId: 't-gue', test: { code: 'GUE', name: 'General Urine Examination' }, resultValue: gueText }],
      'A4'
    )
  );
  assert.strictEqual(guePagesA4.length, 1);
  assert.ok(guePagesA4[0].includes('1. PHYSICAL EXAMINATION') && guePagesA4[0].includes('2. CHEMICAL EXAMINATION') && guePagesA4[0].includes('3. MICROSCOPIC EXAMINATION'));

  console.log('✅ 2. GUE & GSE serialization, A5 grid responsiveness & abnormal highlighting checks passed.');
}

// 3. Five Specialized Clinical Forms (JSON parity between ClinicalFormWorkstationModal & PrintBody)
{
  const formsTests = [
    {
      id: 'st-bf',
      testId: 't-bf',
      test: { code: 'BLOOD-FILM', name: 'Peripheral Blood Film' },
      resultValue: JSON.stringify({
        _formType: 'BLOOD_FILM',
        rbcMorphology: 'Microcytic hypochromic picture with anisocytosis.',
        wbcMorphology: 'Mild neutrophilia with toxic granulation.',
        plateletsMorphology: 'Marked thrombocytosis with giant platelets.',
        parasites: 'No malaria seen.',
        diagnosticImpression: 'Iron deficiency picture.',
      }),
    },
    {
      id: 'st-fluid',
      testId: 't-fluid',
      test: { code: 'BODY-FLUID', name: 'Pleural Fluid Analysis' },
      resultValue: JSON.stringify({
        _formType: 'BODY_FLUID',
        fluidType: 'Pleural Fluid',
        volume: '25',
        color: 'Straw',
        appearance: 'Slightly Turbid',
        protein: '4.6',
        glucose: '62',
        ldh: '410',
        globulin: 'Positive (Exudate)',
        wbcCount: '1850',
      }),
    },
    {
      id: 'st-stone',
      testId: 't-stone',
      test: { code: 'STONE-ANALYSIS', name: 'Renal Stone Analysis' },
      resultValue: JSON.stringify({
        _formType: 'STONE_ANALYSIS',
        stoneCount: '2',
        weight: '42 mg',
        size: '6 x 4 mm',
        calciumOxalate: '70',
        uricAcid: '10',
        carbonate: '12',
        ammonium: '8',
        primaryType: 'Mixed Calcium Oxalate Calculus',
      }),
    },
    {
      id: 'st-coag',
      testId: 't-coag',
      test: { code: 'COAG-PROFILE', name: 'Coagulation Profile' },
      resultValue: JSON.stringify({
        _formType: 'COAG_PROFILE',
        ptPatient: '19.5',
        ptControl: '12.2',
        inr: '1.65',
        aptt: '41.0',
        fibrinogen: '310',
        dDimer: '0.85',
      }),
    },
    {
      id: 'st-ogtt',
      testId: 't-ogtt',
      test: { code: 'OGTT-CURVE', name: 'Oral Glucose Tolerance Curve' },
      resultValue: JSON.stringify({
        _formType: 'OGTT_CURVE',
        glucoseLoad: '75g Oral Glucose',
        fastingBlood: '108',
        fastingUrine: 'Negative',
        hour05Blood: '165',
        hour1Blood: '192',
        hour2Blood: '215',
        hour2Urine: 'Trace (+)',
        hour3Blood: '148',
        interpretation: 'Diabetic OGTT response.',
      }),
    },
  ];

  for (const ft of formsTests) {
    const pages = renderPrintBodyPages(createBasePrintParams([ft], 'A4'));
    assert.strictEqual(pages.length, 1, `Expected 1 printed page for ${ft.test.code}`);
  }

  const bfHtml = renderPrintBodyPages(createBasePrintParams([formsTests[0]], 'A4'))[0];
  assert.ok(bfHtml.includes('Marked thrombocytosis with giant platelets.'), 'BLOOD_FILM must read plateletsMorphology');

  const fluidHtml = renderPrintBodyPages(createBasePrintParams([formsTests[1]], 'A4'))[0];
  assert.ok(fluidHtml.includes('Positive (Exudate)'), 'BODY_FLUID must read globulin for Rivalta/Pandy test');

  const stoneHtml = renderPrintBodyPages(createBasePrintParams([formsTests[2]], 'A4'))[0];
  assert.ok(stoneHtml.includes('42 mg') && !stoneHtml.includes('42 mg mg'), 'STONE_ANALYSIS must not duplicate mg unit');
  assert.ok(stoneHtml.includes('Calcium Carbonate') && stoneHtml.includes('12%'), 'STONE_ANALYSIS must render Calcium Carbonate');
  assert.ok(stoneHtml.includes('Ammonium Acid Urate') && stoneHtml.includes('8%'), 'STONE_ANALYSIS must map ammonium key');

  const coagHtml = renderPrintBodyPages(createBasePrintParams([formsTests[3]], 'A4'))[0];
  assert.ok(coagHtml.includes('19.5'), 'COAG_PROFILE must read ptPatient');
  assert.ok(coagHtml.includes('41.0'), 'COAG_PROFILE must read apttPatient');
  assert.ok(coagHtml.includes('1.65'), 'COAG_PROFILE must read inr');

  const ogttHtml = renderPrintBodyPages(createBasePrintParams([formsTests[4]], 'A4'))[0];
  assert.ok(ogttHtml.includes('108') && ogttHtml.includes('165') && ogttHtml.includes('192') && ogttHtml.includes('215') && ogttHtml.includes('148'), 'OGTT_CURVE must print all timepoint glucose values');
  assert.ok(ogttHtml.includes('Trace (+)'), 'OGTT_CURVE must print hour2Urine');
  assert.ok(ogttHtml.includes('<polyline'), 'OGTT_CURVE must plot SVG curve polyline');
  assert.ok(!ogttHtml.includes('Glycemic Tolerance Interpretation:') && !ogttHtml.includes('Diabetic OGTT response.'), 'OGTT_CURVE must omit Glycemic Tolerance Interpretation');

  console.log('✅ 3. All 5 Specialized Clinical Form JSON-to-Print mappings passed.');
}

// 4. Workstation Modals Inline-CSS Parity (apps/web has no Tailwind CSS; modals must use inline styles)
{
  const workstationFiles = [
    'apps/web/src/components/workstations/ClinicalFormWorkstationModal.tsx',
    'apps/web/src/components/workstations/AmhFormModal.tsx',
    'apps/web/src/components/workstations/ChemistryModal.tsx',
    'apps/web/src/components/workstations/BhcgFormModal.tsx',
    'apps/web/src/components/workstations/GseModal.tsx',
    'apps/web/src/components/workstations/SemenFormModal.tsx',
    'apps/web/src/components/workstations/CbcModal.tsx',
    'apps/web/src/components/workstations/MicrobiologyModal.tsx',
    'apps/web/src/components/UrineFormModal.tsx',
  ];

  const forbiddenTailwindPattern = /\b(fixed\s+inset-0|bg-slate-\d+|bg-white|rounded-2xl|grid-cols-\d+|sm:grid-cols-\d+|space-y-\d+)\b/;

  for (const relPath of workstationFiles) {
    const absPath = path.resolve(process.cwd(), relPath);
    const content = fs.readFileSync(absPath, 'utf8');
    const match = content.match(forbiddenTailwindPattern);
    assert.strictEqual(
      match,
      null,
      `Workstation modal ${relPath} contains uncompiled Tailwind utility class "${match?.[0]}" which breaks layout in apps/web`
    );
  }

  console.log('✅ 4. All 9 Workstation Modals use pure inline/CSS-var styling without uncompiled Tailwind classes.');
}

// 5. Beta-HCG Print & Modal Color Harmonization with Official Form Primary Color (Matching G.U.E.)
{
  const bhcgText = [
    '[TOTAL BETA-HCG LEVEL ASSAY]',
    'METHOD: Roche Cobas (ECLIA)',
    'SPECIMEN: Serum',
    'RESULT: 14,200 mIU/mL',
    'STATUS: Pregnant (Estimated: 6 Weeks since LMP)',
    'GESTATIONAL_WEEKS: 6 Weeks',
    'NOTES: Clinical correlation with TVUS recommended.',
  ].join('\n');

  const customPrimary = '#1e3a8a';
  const bhcgParams = createBasePrintParams(
    [{ id: 'st-bhcg', testId: 't-bhcg', test: { code: 'BHCG', name: 'Quantitative Beta-HCG', unit: 'mIU/mL' }, resultValue: bhcgText }],
    'A4'
  );
  bhcgParams.primaryCol = customPrimary;

  const bhcgPages = renderPrintBodyPages(bhcgParams);
  assert.strictEqual(bhcgPages.length, 1, 'Beta-HCG report should render 1 dedicated page');
  const bhcgHtml = bhcgPages[0];
  const bhcgSectionStart = bhcgHtml.indexOf('QUANTITATIVE SERUM BETA-HCG ASSAY');
  assert.ok(bhcgSectionStart > -1, 'Beta-HCG section banner must exist');
  const bhcgSection = bhcgHtml.slice(Math.max(0, bhcgSectionStart - 300));

  assert.ok(bhcgSection.includes(`background: ${customPrimary};`), 'Beta-HCG banner and matched badge must follow official primaryCol');
  assert.ok(bhcgSection.includes('PATIENT BRACKET'), 'Beta-HCG matched gestational bracket badge must render');
  assert.ok(bhcgSection.includes('background: #f8fafc; color: #0f172a; border-bottom: 1.5px solid #94a3b8;'), 'Beta-HCG table header must match G.U.E. clean header style');
  assert.ok(bhcgSection.includes('Clinical correlation with TVUS recommended.'), 'Beta-HCG laboratory notes callout must render when present');

  const legacyRoseColors = ['#be123c', '#881337', '#9f1239', '#db2777', '#fff1f2', '#fecdd3', '#ffe4e6', '#f0fdf4', '#bbf7d0', '#fffbeb'];
  for (const hex of legacyRoseColors) {
    assert.ok(!bhcgSection.toLowerCase().includes(hex), `Beta-HCG print must NOT contain hardcoded legacy color ${hex}`);
  }

  // A5 check
  const bhcgParamsA5 = createBasePrintParams(
    [{ id: 'st-bhcg-a5', testId: 't-bhcg', test: { code: 'BHCG', name: 'Quantitative Beta-HCG', unit: 'mIU/mL' }, resultValue: bhcgText }],
    'A5'
  );
  bhcgParamsA5.primaryCol = '#0f766e';
  const bhcgPagesA5 = renderPrintBodyPages(bhcgParamsA5);
  assert.strictEqual(bhcgPagesA5.length, 1, 'Beta-HCG A5 should render 1 dedicated page');
  assert.ok(bhcgPagesA5[0].includes('background: #0f766e;'), 'Beta-HCG A5 must inherit primaryCol');

  // Workstation modal parity check
  const bhcgModalContent = fs.readFileSync(
    path.resolve(process.cwd(), 'apps/web/src/components/workstations/BhcgFormModal.tsx'),
    'utf8'
  );
  assert.ok(bhcgModalContent.includes('useLab'), 'BhcgFormModal must read primaryColor from LabContext');
  for (const hex of legacyRoseColors) {
    assert.ok(!bhcgModalContent.toLowerCase().includes(hex), `BhcgFormModal must NOT contain hardcoded legacy color ${hex}`);
  }

  console.log('✅ 5. Beta-HCG print & workstation modal color harmonization (matching official primaryCol & G.U.E.) passed.');
}

// 6. Full-Width Microbiology Culture & Antibiogram Report (Model 1: Executive Clinical Banner & Dual-Column Antibiogram)
{
  // Classification safety checks
  assert.strictEqual(isCultureTest({ code: 'UCULT', name: 'Urine Culture & Sensitivity' }), true);
  assert.strictEqual(isGeneralTest({ code: 'UCULT', name: 'Urine Culture & Sensitivity' }), false);
  assert.strictEqual(isCultureTest({ code: 'CHECKUP-SEPSIS', name: 'Sepsis Panel (CBC, CRP, PCT, Lactate, Culture)' }), false);
  assert.strictEqual(isCultureTest({ code: 'HS-CRP', name: 'High-Sensitivity CRP' }), false);
  assert.strictEqual(isCultureTest({ code: 'GUE', name: 'General Urine Examination' }), false);
  assert.strictEqual(isCultureTest({ code: 'GSE', name: 'General Stool Examination', resultValue: '[G.S.E]\nSENSITIVITY: Amikacin: S' }), false);

  // 6a. Positive ESBL E. coli isolation with Zone diameters
  const posCultureSerialized = serializeMicrobiology({
    ...DEFAULT_MICROBIOLOGY_DATA,
    specimen: 'Clean Catch Midstream Urine',
    gramStain: 'Gram-negative bacilli (GNB), moderate pus cells',
    colonyCount: '> 100,000 CFU/mL (Significant bacteriuria)',
    organism: 'Escherichia coli (ESBL-producing)',
    antibiogram: [
      { antibiotic: 'Ceftriaxone', diskContent: '30 ug', zoneMm: 10, interpretation: 'R' },
      { antibiotic: 'Imipenem', diskContent: '10 ug', zoneMm: 27, interpretation: 'S' },
      { antibiotic: 'Gentamicin', diskContent: '10 ug', zoneMm: 15, interpretation: 'I' },
      { antibiotic: 'Meropenem', diskContent: '10 ug', zoneMm: 28, interpretation: 'S' },
      { antibiotic: 'Ciprofloxacin', diskContent: '5 ug', zoneMm: 11, interpretation: 'R' },
      { antibiotic: 'Amikacin', diskContent: '30 ug', zoneMm: 23, interpretation: 'S' },
    ],
    notes: 'ESBL-producing strain. Recommend clinical correlation.',
  });

  const cultParams = createBasePrintParams(
    [{ id: 'st-cult-1', testId: 't-ucult', test: { code: 'UCULT', name: 'Urine Culture & Sensitivity' }, resultValue: posCultureSerialized }],
    'A4'
  );
  cultParams.primaryCol = '#0284c7';

  const cultPages = renderPrintBodyPages(cultParams);
  assert.strictEqual(cultPages.length, 1, 'Standalone Culture report must render 1 dedicated full-width page');
  const cultHtml = cultPages[0];

  assert.ok(!cultHtml.includes('max-width: 520px'), 'Culture report must NOT use legacy narrow 520px inline cell box');
  assert.ok(!cultHtml.includes('REFERENCE RANGE'), 'Culture report must NOT render inside General Tests outer table');
  assert.ok(cultHtml.includes('MICROBIOLOGY CULTURE &amp; ANTIBIOGRAM REPORT'), 'Must render Model 1 full-width banner');
  assert.ok(cultHtml.includes('background: #0284c7;'), 'Culture banner must follow official primaryCol');
  assert.ok(cultHtml.includes('1. SPECIMEN &amp; BACTERIOLOGICAL ISOLATION SUMMARY'), 'Must render Section 1 isolation summary');
  assert.ok(cultHtml.includes('POSITIVE ISOLATION'), 'Must highlight positive isolation status');
  assert.ok(cultHtml.includes('Escherichia coli (ESBL-producing)'), 'Must render isolated microorganism');
  assert.ok(cultHtml.includes('2. ANTIMICROBIAL SUSCEPTIBILITY PROFILE (ANTIBIOGRAM)'), 'Must render Section 2 antibiogram');
  assert.ok(cultHtml.includes('Sensitive (S): <strong>3</strong>'), 'Must display accurate Sensitive count');
  assert.ok(cultHtml.includes('Intermediate (I): <strong>1</strong>'), 'Must display accurate Intermediate count');
  assert.ok(cultHtml.includes('Resistant (R): <strong>2</strong>'), 'Must display accurate Resistant count');
  assert.ok(cultHtml.includes('>ZONE<'), 'Must render ZONE column when zoneMm values are provided');
  assert.ok(cultHtml.includes('27 mm') && cultHtml.includes('28 mm'), 'Must render inhibition zone diameters in mm');
  assert.ok(cultHtml.indexOf('Imipenem') < cultHtml.indexOf('Ceftriaxone'), 'Must sort Sensitive (S) agents ahead of Resistant (R)');
  assert.ok(cultHtml.includes('ESBL-producing strain. Recommend clinical correlation.'), 'Must render microbiologist notes');
  assert.ok(!/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(cultHtml), 'Culture report body must contain zero residual Arabic characters');

  // 6b. Positive isolation WITHOUT zoneMm -> auto-omits ZONE column
  const noZoneSerialized = serializeMicrobiology({
    ...DEFAULT_MICROBIOLOGY_DATA,
    organism: 'Staphylococcus aureus (MRSA)',
    antibiogram: [
      { antibiotic: 'Vancomycin', diskContent: '30 ug', interpretation: 'S' },
      { antibiotic: 'Ampicillin', diskContent: '10 ug', interpretation: 'R' },
    ],
  });
  const noZoneHtml = renderPrintBodyPages(
    createBasePrintParams([{ id: 'st-cult-2', test: { code: 'WOUND', name: 'Wound Swab Culture' }, resultValue: noZoneSerialized }], 'A5')
  )[0];
  assert.ok(!noZoneHtml.includes('>ZONE<'), 'Must omit ZONE column when no zoneMm numbers were entered');
  assert.ok(noZoneHtml.includes('Vancomycin') && noZoneHtml.includes('Ampicillin'));

  // 6c. Sterile / No Growth culture -> renders green confirmation card without antibiogram table
  const sterileSerialized = serializeMicrobiology({
    ...DEFAULT_MICROBIOLOGY_DATA,
    specimen: 'Clean Catch Midstream Urine',
    gramStain: 'No microorganisms seen. Few epithelial cells.',
    colonyCount: 'No growth after 48 hours at 37°C',
    organism: 'No Bacterial Growth (Sterile Culture)',
    antibiogram: [],
    notes: '',
  });
  const sterileHtml = renderPrintBodyPages(
    createBasePrintParams([{ id: 'st-cult-3', test: { code: 'UCULT', name: 'Urine Culture' }, resultValue: sterileSerialized }], 'A4')
  )[0];
  assert.ok(sterileHtml.includes('STERILE / NO GROWTH'), 'Must display STERILE / NO GROWTH badge');
  assert.ok(sterileHtml.includes('STERILE CULTURE &mdash; NO BACTERIAL GROWTH'), 'Must render dedicated sterile confirmation block');
  assert.ok(!sterileHtml.includes('2. ANTIMICROBIAL SUSCEPTIBILITY PROFILE'), 'Sterile culture must not render empty antibiogram table');

  // 6d. Mixed Chemistry + Culture sample separates into 2 distinct pages and supports ?section=culture
  const mixedTests = [
    { id: 'st-fbs', testId: 't-fbs', test: { code: 'FBS', name: 'Fasting Blood Sugar', unit: 'mg/dL', refRangeText: '70 - 100' }, resultValue: '94' },
    { id: 'st-cult-4', testId: 't-ucult', test: { code: 'UCULT', name: 'Urine Culture & Sensitivity' }, resultValue: posCultureSerialized },
  ];
  const stdCols = [
    { id: 'testName', label: 'INVESTIGATION', visible: true, align: 'left' },
    { id: 'result', label: 'RESULT', visible: true, align: 'left' },
    { id: 'unit', label: 'UNIT', visible: true, align: 'left' },
    { id: 'refRange', label: 'REFERENCE RANGE', visible: true, align: 'left' },
  ];
  const mixedParamsAll = createBasePrintParams(mixedTests, 'A4');
  mixedParamsAll.visibleColumns = stdCols;
  const allMixedPages = renderPrintBodyPages(mixedParamsAll);
  assert.strictEqual(allMixedPages.length, 2, 'Chemistry + Culture sample must produce 2 separate pages');
  assert.ok(allMixedPages[0].includes('Fasting Blood Sugar') && !allMixedPages[0].includes('ANTIBIOGRAM REPORT'));
  assert.ok(allMixedPages[1].includes('MICROBIOLOGY CULTURE &amp; ANTIBIOGRAM REPORT') && allMixedPages[1].includes('page-break'));

  const onlyCultureParams = createBasePrintParams(mixedTests, 'A4');
  onlyCultureParams.visibleColumns = stdCols;
  onlyCultureParams.sectionParam = 'culture';
  const onlyCulturePages = renderPrintBodyPages(onlyCultureParams);
  assert.strictEqual(onlyCulturePages.length, 1, '?section=culture must render only the Culture page');
  assert.ok(onlyCulturePages[0].includes('MICROBIOLOGY CULTURE &amp; ANTIBIOGRAM REPORT'));

  const onlyGeneralParams = createBasePrintParams(mixedTests, 'A4');
  onlyGeneralParams.visibleColumns = stdCols;
  onlyGeneralParams.sectionParam = 'general';
  const onlyGeneralPages = renderPrintBodyPages(onlyGeneralParams);
  assert.strictEqual(onlyGeneralPages.length, 1, '?section=general must render only the Chemistry page');
  assert.ok(onlyGeneralPages[0].includes('Fasting Blood Sugar') && !onlyGeneralPages[0].includes('Escherichia coli'));

  console.log('✅ 6. Full-Width Microbiology Culture & Antibiogram Report (Model 1, A4/A5, Positive/Sterile & Section Filtering) passed.');
}

console.log('🎉 ALL SPECIALIZED FORMS & PRINT REGRESSION TESTS PASSED!');
