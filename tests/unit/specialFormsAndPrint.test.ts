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
import { renderPrintBodyPages, PrintBodyParams } from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';
import { evaluateGueParameter } from '../../apps/web/src/lib/gueEvaluation';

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

  // PrintBody SFA A4 rendering (2-page clinical report with reactive Vitality curve, Ovum graphic & Motility bar chart)
  const sfaPagesA4 = renderPrintBodyPages(
    createBasePrintParams(
      [{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: semenText }],
      'A4'
    )
  );
  assert.strictEqual(sfaPagesA4.length, 2, 'SFA report should render 2 dedicated pages');
  const [sfaPage1A4, sfaPage2A4] = sfaPagesA4;
  const sfaHtmlA4 = sfaPage1A4 + '\n' + sfaPage2A4;
  assert.ok(sfaPage1A4.includes('Seminal Fluid Analysis'));
  assert.ok(sfaPage1A4.includes('Collection') && sfaPage1A4.includes('Macroscopic Examination') && sfaPage1A4.includes('Microscopic Examination') && sfaPage1A4.includes('Sperm Vitality'));
  assert.ok(sfaPage1A4.includes('page 1 from 2'));
  assert.ok(sfaPage1A4.includes('<polyline'), 'Page 1 must include reactive Vitality SVG curve');
  assert.ok(sfaPage2A4.includes('Sperm Motility') && sfaPage2A4.includes('First hour profile'));
  assert.ok(sfaPage2A4.includes('Normal: Grade A &gt; 25%, or Grade (A+B) &gt; 50%'));
  assert.ok(sfaPage2A4.includes('Dead forms in first hour:'));
  assert.ok(sfaPage2A4.includes('Comment:') && sfaPage2A4.includes('Normal sperm') && sfaPage2A4.includes('Abnormal sperm'));
  assert.ok(sfaPage2A4.includes('data-grade="Grade A"'), 'Page 2 must include reactive Motility bar chart');
  assert.ok(sfaPage2A4.includes('page 2 from 2'));
  assert.ok(!sfaHtmlA4.includes('Nil%'), 'SFA print must never display ERC: Nil%');
  assert.ok(!sfaHtmlA4.includes('Oligoasthenoteratozoospermia'), 'SFA print must keep Diagnostic Impression omitted');
  assert.ok(sfaHtmlA4.includes('<table'), 'SFA print should render structured tables');
  assert.ok(sfaHtmlA4.includes('#b91c1c'), 'Abnormal SFA values should be highlighted in red');

  // Legacy Nil% cleanup in PrintBody SFA + A5 layout check
  const legacySfaText = semenText.replace('ERC: Nil', 'ERC: Nil%');
  const sfaPagesA5 = renderPrintBodyPages(
    createBasePrintParams(
      [{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: legacySfaText }],
      'A5'
    )
  );
  assert.strictEqual(sfaPagesA5.length, 2, 'SFA A5 should render 2 dedicated pages');
  assert.ok(!(sfaPagesA5[0] + sfaPagesA5[1]).includes('Nil%'), 'Legacy stored ERC: Nil% should be sanitized on print');
  assert.ok(sfaPagesA5[0].includes('page 1 from 2') && sfaPagesA5[1].includes('page 2 from 2'));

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
  assert.strictEqual(evaluateGueParameter('rbc', '3-4 /HPF', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('pus', '0-5 /HPF', 'microscopic').flag, 'NORMAL');
  assert.strictEqual(evaluateGueParameter('pus', '6-8 /HPF', 'microscopic').flag, 'HIGH');
  assert.strictEqual(evaluateGueParameter('crystals', 'Calcium oxalate (++)', 'microscopic').flag, 'HIGH');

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

console.log('🎉 ALL SPECIALIZED FORMS & PRINT REGRESSION TESTS PASSED!');
