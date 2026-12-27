import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseClinicalNumericValue,
  normalizeClinicalGender,
  classifyResultRange,
  matchPatientReferenceRange,
  calculateEgfr,
  calculateLdlUnitAware,
  calculateNonHdlUnitAware,
  calculateLipidPanel,
  calculateHomaIr,
  evaluatePanicFlag,
  getPatientCbcDemographicRanges,
  getCbcParamDemographicRange,
  evaluateCbcDiagnosticReport,
} from '@lab-manager/domain';
import { buildCbcSummaryFromAnalyzerItems } from '../../apps/web/src/lib/repos/deviceRepo';
import {
  createPatientSql,
  createSampleSql,
  updateSampleSql,
  saveSampleResultsSql,
  lookupSampleByIdOrNumber,
  listCatalogTestsSql,
} from '../../apps/web/src/lib/repos';
import prisma from '../../apps/web/src/lib/prisma';
import { evaluateDeltaCheck } from '../../apps/web/src/lib/deltaCheck';
import { CBC_DEVICE_PROFILES } from '../../apps/web/src/lib/cbcDeviceConfig';
import { computeSemenDerivedMetrics, DEFAULT_SEMEN_DATA } from '../../apps/web/src/lib/semenReportModel';
import {
  DEFAULT_MICROBIOLOGY_DATA,
  serializeMicrobiology,
  parseMicrobiology,
} from '../../apps/web/src/components/workstations/MicrobiologyModal';
import { DEFAULT_CHEMISTRY_DATA } from '../../apps/web/src/components/workstations/ChemistryModal';
import {
  renderPrintBodyPages,
  generateHistogramSvg,
  type PrintBodyParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';
import { renderCbcTemplate, parseCbcData } from '../../apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates';
import { buildResultsGridGroupedView } from '../../apps/web/src/widgets/unified-workspace/lib/resultsGridGrouping';

function createBasePrintParams(tests: any[], patientOverrides?: Record<string, any>): PrintBodyParams {
  const patient = { id: 'p-b1', name: 'Test Patient', age: 30, gender: 'FEMALE', ...patientOverrides };
  const sample = {
    id: 'sample-b1',
    sampleNumber: 2026,
    createdAt: '2026-06-15T10:00:00.000Z',
    patient,
    tests,
  };
  return {
    sample,
    store: { settings: {}, supervisors: [], tests: [] },
    settings: { paperSize: 'A4', labName: 'Labryo Clinical Lab' },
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
    tableZebraStriping: false,
    visibleColumns: [
      { id: 'testName', label: 'INVESTIGATION', visible: true, align: 'left' },
      { id: 'result', label: 'RESULT', visible: true, align: 'left' },
      { id: 'unit', label: 'UNIT', visible: true, align: 'left' },
      { id: 'refRange', label: 'REFERENCE RANGE', visible: true, align: 'left' },
    ],
    groupByCategory: true,
    paperSize: 'A4',
    containerClass: 'page-container a4',
    renderWatermark: () => '',
    renderFooter: () => '<footer>Footer</footer>',
    safePatientName: patient.name,
    safeDoctorName: 'Dr. Test',
    safeLabName: 'Labryo Clinical Lab',
    safeFooter: 'Footer',
    clinicalAge: `${patient.age ?? 30} Years`,
    patient,
    doctor: { name: 'Dr. Test' },
    headerParams: {
      settings: {},
      safeLabName: 'Labryo Clinical Lab',
      safeLabSubtitle: 'Medical Laboratory',
      safeAddress: 'Baghdad',
      safePhone: '07700000000',
      safeDocName: 'Dr. Test',
      safeDocTitle: 'Director',
      safeLicense: '1234',
      paperSize: 'A4',
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: patient.name,
      safeDoctorName: 'Dr. Test',
      clinicalAge: `${patient.age ?? 30} Years`,
      gender: String(patient.gender || 'Female'),
      sampleNumber: 2026,
      primaryCol: '#0f766e',
      createdAt: '2026-06-15T10:00:00.000Z',
      paperSize: 'A4',
    },
  };
}

async function run() {
  console.log('🧪 Starting Batch 1 Clinical Safety & Accuracy Regression Tests...');

  // -------------------------------------------------------------------------
  // 1. AUD-40: Clinical number parser, strict bounds, thousands commas, age prefixes
  // -------------------------------------------------------------------------
  {
    assert.equal(parseClinicalNumericValue('1,200').value, 1200, 'Thousands comma must parse as 1200');
    assert.equal(parseClinicalNumericValue('١٬٢٥٠٫٥').value, 1250.5, 'Arabic-Indic thousands/decimal must parse');
    assert.deepEqual(
      { v: parseClinicalNumericValue('> 120').value, op: parseClinicalNumericValue('> 120').operator },
      { v: 120, op: '>' },
      'Comparison operator > must be extracted'
    );

    const strictLtAtBoundary = classifyResultRange('100', { refRangeText: '< 100' });
    assert.equal(strictLtAtBoundary.flag, 'HIGH', 'Value 100 must be HIGH for strict "< 100"');
    const inclusiveLeAtBoundary = classifyResultRange('100', { refRangeText: '<= 100' });
    assert.equal(inclusiveLeAtBoundary.flag, 'NORMAL', 'Value 100 must be NORMAL for inclusive "<= 100"');

    const commaHigh = classifyResultRange('1,200', { refRangeLow: 70, refRangeHigh: 110 });
    assert.equal(commaHigh.flag, 'HIGH', '1,200 must be HIGH, not truncated to 1');

    const agePrefixed = classifyResultRange('120', { refRangeText: '18-60: < 100' });
    assert.equal(agePrefixed.flag, 'HIGH', 'Age prefix "18-60:" must not override "< 100"');

    const gtOperator = classifyResultRange('> 120', { refRangeLow: 25, refRangeHigh: 35 });
    assert.equal(gtOperator.flag, 'HIGH', '"> 120" against 25-35 must be HIGH');
    console.log('  ✓ AUD-40 numeric parser, strict bounds, commas & operators passed');
  }

  // -------------------------------------------------------------------------
  // 2. AUD-41: Arabic gender, infant/newborn ages, narrowest bracket & historical refDate
  // -------------------------------------------------------------------------
  {
    assert.equal(normalizeClinicalGender('انثى'), 'FEMALE');
    assert.equal(normalizeClinicalGender('أنثى'), 'FEMALE');
    assert.equal(normalizeClinicalGender('انثي'), 'FEMALE');
    assert.equal(normalizeClinicalGender('ذكر'), 'MALE');

    const matchedNarrow = matchPatientReferenceRange(
      [
        { label: 'Child 0-12y', ageMin: 0, ageMax: 12, ageUnit: 'years', low: 11, high: 14 },
        { label: 'Newborn 0-28d', ageMin: 0, ageMax: 28, ageUnit: 'days', low: 14.5, high: 22.5 },
      ],
      { gender: 'انثى', ageDays: 10 }
    );
    assert.equal(matchedNarrow?.label, 'Newborn 0-28d', 'Narrowest matching age bracket must win');

    const newbornCbc = getPatientCbcDemographicRanges({ gender: 'انثى', ageDays: 10 });
    assert.equal(newbornCbc.bracketId, 'NEWBORN', '10-day-old must resolve to NEWBORN');
    const infantDaysCbc = getPatientCbcDemographicRanges({ gender: 'ذكر', ageDays: 45 });
    assert.equal(infantDaysCbc.bracketId, 'INFANT', '45-day-old without ageMonths must resolve to INFANT');

    // Historical referenceDate preservation: child born 2020-01-01 tested in 2022-06-01 (2y -> CHILD_2_5)
    const historicalCbc = getPatientCbcDemographicRanges(
      { gender: 'MALE', birthDate: '2020-01-01' },
      null,
      'DEMOGRAPHIC',
      '2022-06-01'
    );
    assert.equal(historicalCbc.bracketId, 'CHILD_2_5', 'Historical sample date must preserve patient age at testing time');

    // CBC diagnostic engine passes birthDate + referenceDate cleanly
    const diagNewborn = evaluateCbcDiagnosticReport({
      hgb: '15.0',
      gender: 'انثى',
      birthDate: '2026-06-05',
      referenceDate: '2026-06-15',
    });
    assert.equal(diagNewborn.severity, 'NORMAL', 'HGB 15.0 g/dL in 10-day newborn must be NORMAL');
    console.log('  ✓ AUD-41 Arabic gender, infant ages, narrowest bracket & historical refDate passed');
  }

  // -------------------------------------------------------------------------
  // 3. AUD-35: CBC analyzer summary must NEVER fabricate normal defaults
  // -------------------------------------------------------------------------
  {
    const summary = buildCbcSummaryFromAnalyzerItems({
      WBC: '18.5',
      HGB: '6.2',
    });
    assert.ok(summary.includes('WBC: 18.5'), 'Measured WBC must be kept');
    assert.ok(summary.includes('HGB: 6.2'), 'Measured HGB must be kept');
    assert.ok(!summary.includes('RBC: 4.80'), 'Missing RBC must NOT be fabricated as 4.80');
    assert.ok(!summary.includes('PLT: 250'), 'Missing PLT must NOT be fabricated as 250');
    assert.ok(!summary.includes('Neut: 60.0'), 'Missing Neutrophils must NOT be fabricated as 60.0');
    assert.ok(summary.includes('RBC: -'), 'Missing RBC must output "-"');
    console.log('  ✓ AUD-35 CBC analyzer summary zero-fabrication passed');
  }

  // -------------------------------------------------------------------------
  // 4. AUD-38: Zero fabricated CBC histograms & Mindray 5-Part scattergram
  // -------------------------------------------------------------------------
  {
    assert.equal(generateHistogramSvg('WBC'), '', 'generateHistogramSvg without real points must return empty string');
    assert.equal(generateHistogramSvg('RBC', [1, 2, 3]), '', 'generateHistogramSvg with <5 points must return empty string');
    assert.ok(
      generateHistogramSvg('WBC', [2, 10, 40, 80, 60, 20, 5]).includes('<svg'),
      'generateHistogramSvg WITH real points must render SVG'
    );

    const sampleCbcText = '[CBC - COMPLETE BLOOD COUNT]\nLEUKOCYTES: WBC: 8.2\nERYTHROID: RBC: 4.6 | HGB: 13.5 | HCT: 41 | MCV: 89 | MCH: 29 | MCHC: 33 | RDW: 13\nPLATELETS: PLT: 240 | MPV: 9.2';
    const parsedCbc = parseCbcData(sampleCbcText);
    const swelabHtmlNoHist = renderCbcTemplate({
      layout: 'SWELAB_3PART',
      cbc: {},
      parsed: parsedCbc,
      priorCbcParsed: null,
      priorCbcDate: '',
      isFemale: false,
      specialFormFontSize: 12,
      customCellPadding: '4px',
      textColor: '#0f172a',
      headerBgColor: '#0f172a',
      borderColor: '#cbd5e1',
      settings: {},
      generateHistogramSvg,
    });
    assert.ok(!swelabHtmlNoHist.includes('<svg'), 'Swelab template must NOT fabricate SVG curves when no analyzer histogram exists');

    const mindray5NoHist = renderCbcTemplate({
      layout: 'MINDRAY_5PART',
      cbc: {},
      parsed: parsedCbc,
      priorCbcParsed: null,
      priorCbcDate: '',
      isFemale: false,
      specialFormFontSize: 12,
      customCellPadding: '4px',
      textColor: '#0f172a',
      headerBgColor: '#7c3aed',
      borderColor: '#cbd5e1',
      settings: {},
      generateHistogramSvg,
    });
    assert.ok(!mindray5NoHist.includes('<ellipse'), 'Mindray 5-Part must NOT render fake hardcoded 5-ellipse scattergram');
    assert.ok(!mindray5NoHist.includes('DIFF SCATTERGRAM'), 'Mindray 5-Part must NOT show fake scattergram label');

    const swelabWithRealHist = renderCbcTemplate({
      layout: 'SWELAB_3PART',
      cbc: {},
      parsed: parsedCbc,
      priorCbcParsed: null,
      priorCbcDate: '',
      isFemale: false,
      specialFormFontSize: 12,
      customCellPadding: '4px',
      textColor: '#0f172a',
      headerBgColor: '#0f172a',
      borderColor: '#cbd5e1',
      settings: {},
      generateHistogramSvg,
      histograms: { wbc: [5, 20, 65, 90, 45, 10] },
    });
    assert.ok(swelabWithRealHist.includes('<svg'), 'Swelab template MUST render real attached histogram SVG');
    console.log('  ✓ AUD-38 zero fabricated histograms / scattergrams passed');
  }

  // -------------------------------------------------------------------------
  // 5. AUD-84: SYSMEX P-LCR key, decimal precision, & CBC custom device settings
  // -------------------------------------------------------------------------
  {
    const sysmexPlcr = CBC_DEVICE_PROFILES.SYSMEX_3PART.fields.find((f) => f.name === 'P-LCR');
    assert.equal(sysmexPlcr?.key, 'plcr', 'SYSMEX_3PART P-LCR key must be "plcr" (not "pct")');

    const pctRange = getCbcParamDemographicRange('pct', 'ADULT_MALE');
    assert.ok(
      pctRange.formatted.includes('0.15') || pctRange.formatted.includes('0.12') || pctRange.formatted.includes('0.11'),
      `PCT range must keep 2-decimal precision, got: ${pctRange.formatted}`
    );
    const eosAbsRange = getCbcParamDemographicRange('eosinophilsAbs', 'ADULT_MALE');
    assert.ok(!eosAbsRange.formatted.startsWith('0 -'), `Eos# min must not truncate to 0, got: ${eosAbsRange.formatted}`);

    const parsedCbc = parseCbcData('[CBC]\nLEUKOCYTES: WBC: 7.5\nERYTHROID: RBC: 4.5 | HGB: 14.0\nPLATELETS: PLT: 250');
    const customizedSwelab = renderCbcTemplate({
      layout: 'SWELAB_3PART',
      cbc: {},
      parsed: parsedCbc,
      priorCbcParsed: null,
      priorCbcDate: '',
      isFemale: false,
      specialFormFontSize: 12,
      customCellPadding: '4px',
      textColor: '#0f172a',
      headerBgColor: '#0f172a',
      borderColor: '#cbd5e1',
      settings: {
        cbcRangeMode: 'GENERAL',
        cbcConfig: {
          customProfilesByDevice: {
            SWELAB_3PART: {
              wbc: { name: 'WBC-CUSTOM', unit: 'K/uL', refMin: 4.5, refMax: 10.5 },
            },
          },
          activeFieldsByDevice: {
            SWELAB_3PART: ['wbc', 'hgb', 'plt'],
          },
        },
      },
      generateHistogramSvg,
    });
    assert.ok(customizedSwelab.includes('WBC-CUSTOM'), 'CBC print must honor custom device parameter name');
    assert.ok(customizedSwelab.includes('K/uL'), 'CBC print must honor custom device parameter unit');
    assert.ok(customizedSwelab.includes('4.5 - 10.5'), 'CBC print must honor custom device reference range in GENERAL mode');
    assert.ok(!customizedSwelab.includes('>MCV<'), 'CBC print must honor activeFieldsByDevice visibility');
    console.log('  ✓ AUD-84 SYSMEX P-LCR key, precision & custom CBC device config passed');
  }

  // -------------------------------------------------------------------------
  // 6. AUD-82, AUD-83, AUD-87: Unit-aware eGFR, Lipids, HOMA-IR & Panic Flags
  // -------------------------------------------------------------------------
  {
    // eGFR µmol/L conversion: 88.4 µmol/L === 1.0 mg/dL
    const egfrMg = calculateEgfr(1.0, 40, 'MALE', 'mg/dL');
    const egfrUmol = calculateEgfr(88.4, 40, 'MALE', 'µmol/L');
    assert.equal(egfrUmol.value, egfrMg.value, 'eGFR must convert µmol/L to mg/dL accurately');

    // Negative / implausible mmol/L LDL blocked
    const negLdlMmol = calculateLdlUnitAware(3.0, 1.5, 4.0, 'mmol/L');
    assert.equal(negLdlMmol.value, null, 'Clinically implausible mmol/L LDL (< 0.26) must return null');

    // Non-HDL guard when TC < HDL (never produces negative value; lipid panel yields null)
    const badNonHdl = calculateNonHdlUnitAware(40, 60, 'mg/dL');
    assert.equal(badNonHdl.value, 0, 'calculateNonHdlUnitAware must clamp TC < HDL to 0 (never negative)');
    assert.equal(calculateLipidPanel(40, 60, 100, 'mg/dL').nonHdl.value, null, 'calculateLipidPanel must return null Non-HDL when TC < HDL');

    // HOMA-IR pmol/L insulin conversion (69.45 pmol/L === 10 µIU/mL)
    const homaUiu = calculateHomaIr(100, 10, 'mg/dL', 'µIU/mL');
    const homaPmol = calculateHomaIr(100, 69.45, 'mg/dL', 'pmol/L');
    assert.equal(homaPmol.value, homaUiu.value, 'HOMA-IR must convert insulin pmol/L to µIU/mL');
    assert.ok(homaUiu.interpretation?.includes('2.0 - 2.49'), 'HOMA-IR borderline interpretation must cover 2.0 - 2.49');

    // AUD-87 Unit-aware & operator-aware panic flags
    assert.equal(evaluatePanicFlag('FBS', 30, 40, 'MALE', 'mmol/L').isPanic, true, 'FBS 30 mmol/L (540 mg/dL) must panic');
    assert.equal(evaluatePanicFlag('CREAT', 700, 40, 'MALE', 'µmol/L').isPanic, true, 'Creatinine 700 µmol/L (~7.9 mg/dL) must panic');
    assert.equal(evaluatePanicFlag('HGB', 60, 40, 'MALE', 'g/L').isPanic, true, 'HGB 60 g/L (6.0 g/dL) must panic');
    assert.equal(evaluatePanicFlag('FBS', '> 600', 40, 'MALE', 'mg/dL').isPanic, true, 'FBS "> 600" must panic');
    assert.equal(evaluatePanicFlag('PLT', '< 20', 40, 'MALE').isPanic, true, 'PLT "< 20" must panic');
    assert.equal(evaluatePanicFlag('PLT', '1,200', 40, 'MALE').isPanic, true, 'PLT "1,200" must panic');
    assert.equal(evaluatePanicFlag('K+', '6.5', 40, 'MALE', 'mmol/L').isPanic, true, 'K+ 6.5 mmol/L must panic');
    assert.equal(evaluatePanicFlag('RBS', '30', 40, 'MALE', 'mmol/L').isPanic, true, 'RBS 30 mmol/L must panic');
    console.log('  ✓ AUD-82/83/87 unit-aware calculations & panic flags passed');
  }

  // -------------------------------------------------------------------------
  // 7. AUD-85: SFA WHO 6th Ed. 2021 unification
  // -------------------------------------------------------------------------
  {
    const who6Metrics = computeSemenDerivedMetrics({
      ...DEFAULT_SEMEN_DATA,
      volume: '1.4',
      reactionPh: '7.4',
      concentration: '16',
      totalCount: '39',
      rapidProgressivePR: '20',
      slowProgressivePR: '10',
      totalProgressivePR: '30',
      nonProgressiveNP: '12',
      immotileIM: '58',
      totalMotility: '42',
      vitalityViability: '55',
      deadFormsFirstHour: '45',
      normalForms: '4',
      abnormalForms: '96',
      clinicalImpression: 'Previous Azoospermia note',
    });
    assert.equal(who6Metrics.isAzoospermia, false, 'Non-zero count must NOT stick as Azoospermia from impression text');
    assert.equal(who6Metrics.abnormal.volume, false, 'Volume 1.4 mL must be normal under WHO 6th Ed.');
    assert.equal(who6Metrics.abnormal.vitality, false, 'Vitality 55% must be normal under WHO 6th Ed. (>=54%)');
    assert.equal(who6Metrics.abnormal.gradeAB, false, 'Grade A+B 30% + total 42% must be normal under WHO 6th Ed.');
    assert.equal(who6Metrics.abnormal.deadForms, false, 'Dead forms 45% must be normal under WHO 6th Ed. (<=46%)');

    const overflowMetrics = computeSemenDerivedMetrics({
      ...DEFAULT_SEMEN_DATA,
      concentration: '50',
      rapidProgressivePR: '60',
      slowProgressivePR: '50',
      nonProgressiveNP: '30',
    });
    assert.ok(overflowMetrics.totalMotilityNum <= 100, 'SFA totalMotilityNum must be clamped <= 100%');
    assert.ok(overflowMetrics.gradeABNum <= 100, 'SFA gradeABNum must be clamped <= 100%');
    console.log('  ✓ AUD-85 SFA WHO 6th Ed. 2021 model unification passed');
  }

  // -------------------------------------------------------------------------
  // 8. AUD-36, AUD-37, AUD-39, AUD-81, AUD-124, AUD-126: PrintBody & Modals safety
  // -------------------------------------------------------------------------
  {
    // AUD-39: Default modal states start empty
    assert.equal(DEFAULT_MICROBIOLOGY_DATA.organism, '', 'Microbiology modal must start with empty organism');
    assert.equal(DEFAULT_CHEMISTRY_DATA.creatinine, '', 'Chemistry modal must start with empty creatinine');
    assert.equal(DEFAULT_CHEMISTRY_DATA.fbs, '', 'Chemistry modal must start with empty FBS');

    // AUD-126: Microbiology preserves decimal zoneMm and custom antibiotics
    const customMicroRaw = serializeMicrobiology({
      ...DEFAULT_MICROBIOLOGY_DATA,
      specimen: 'Wound Swab',
      organism: 'Acinetobacter baumannii',
      antibiogram: [
        { antibiotic: 'Tigecycline', diskContent: '15 ug', zoneMm: 18.5, interpretation: 'S' },
      ],
      notes: 'Custom drug tested.',
    });
    const reparsedMicro = parseMicrobiology(customMicroRaw);
    const customAb = reparsedMicro.antibiogram.find((a) => a.antibiotic === 'Tigecycline');
    assert.ok(customAb, 'Custom antibiotic Tigecycline must survive serialize -> parse');
    assert.equal(customAb?.zoneMm, 18.5, 'Decimal zoneMm 18.5 must survive serialize -> parse');

    // AUD-36 & AUD-37 & AUD-39: CSF Body Fluid prints mg/dL, zero fake defaults, and renders impression
    const csfHtml = renderPrintBodyPages(
      createBasePrintParams([
        {
          id: 'st-csf',
          testId: 't-csf',
          test: { code: 'CSF', name: 'CSF Analysis' },
          resultValue: JSON.stringify({
            _formType: 'BODY_FLUID',
            fluidType: 'CSF',
            protein: '32',
            glucose: '60',
            impression: 'Normal CSF biochemistry.',
          }),
        },
      ])
    )[0];
    assert.ok(csfHtml.includes('32') && csfHtml.includes('mg/dL'), 'CSF protein must print in mg/dL, not g/dL');
    assert.ok(!csfHtml.includes('Negative for AFB'), 'Blank ZN stain must NOT be fabricated as Negative for AFB');
    assert.ok(!csfHtml.includes('No organisms seen'), 'Blank Gram stain must NOT be fabricated as No organisms seen');
    assert.ok(csfHtml.includes('Normal CSF biochemistry.'), 'BODY_FLUID impression must print');

    // AUD-37 & AUD-39: BLOOD_FILM zero fabrication + renders impression/recommendation
    const bfHtml = renderPrintBodyPages(
      createBasePrintParams([
        {
          id: 'st-bf-b1',
          testId: 't-bf',
          test: { code: 'BLOOD-FILM', name: 'Blood Film' },
          resultValue: JSON.stringify({
            _formType: 'BLOOD_FILM',
            rbcMorphology: 'Target cells seen.',
            impression: 'Suspected thalassemia trait.',
            recommendation: 'Recommend Hb electrophoresis.',
          }),
        },
      ])
    )[0];
    assert.ok(bfHtml.includes('Target cells seen.'), 'Entered RBC morphology must print');
    assert.ok(!bfHtml.includes('without toxic granulation'), 'Blank WBC morphology must NOT fabricate normal smear');
    assert.ok(bfHtml.includes('Suspected thalassemia trait.'), 'BLOOD_FILM impression must print');
    assert.ok(bfHtml.includes('Recommend Hb electrophoresis.'), 'BLOOD_FILM recommendation must print');

    // AUD-37 & AUD-40: COAG > 120 and D-Dimer 0.50 flag HIGH red + impression renders
    const coagHtml = renderPrintBodyPages(
      createBasePrintParams([
        {
          id: 'st-coag-b1',
          testId: 't-coag',
          test: { code: 'COAG-PROFILE', name: 'Coagulation Profile' },
          resultValue: JSON.stringify({
            _formType: 'COAG_PROFILE',
            ptPatient: '12.5',
            inr: '1.05',
            aptt: '> 120',
            dDimer: '0.50',
            impression: 'Markedly prolonged aPTT.',
          }),
        },
      ])
    )[0];
    assert.ok(coagHtml.includes('&gt; 120') && coagHtml.includes('#dc2626') && coagHtml.includes('↑'), 'COAG "> 120" & D-Dimer 0.50 must flag red ↑');
    assert.ok(coagHtml.includes('Markedly prolonged aPTT.'), 'COAG impression must print');

    // AUD-39 & AUD-40: OGTT 2h = 140 red ↑, fasting 58 blue ↓, blank urine '-'
    const ogttHtml = renderPrintBodyPages(
      createBasePrintParams([
        {
          id: 'st-ogtt-b1',
          testId: 't-ogtt',
          test: { code: 'OGTT-CURVE', name: 'OGTT Curve' },
          resultValue: JSON.stringify({
            _formType: 'OGTT_CURVE',
            fastingBlood: '58',
            hour1Blood: '160',
            hour2Blood: '140',
            notes: 'Reactive hypoglycemia fasting.',
          }),
        },
      ])
    )[0];
    assert.ok(ogttHtml.includes('#2563eb') && ogttHtml.includes('↓'), 'OGTT fasting 58 must flag hypoglycemia blue ↓');
    assert.ok(ogttHtml.includes('#dc2626') && ogttHtml.includes('↑'), 'OGTT 2h = 140 must flag strict < 140 red ↑');
    assert.ok(!ogttHtml.includes('>Negative<'), 'Blank OGTT urine glucose must NOT fabricate Negative');
    assert.ok(ogttHtml.includes('Reactive hypoglycemia fasting.'), 'OGTT notes must print');

    // AUD-81: Qualitative Positive/Reactive prints red ↑ in General table
    const qualPages = renderPrintBodyPages(
      createBasePrintParams([
        {
          id: 'st-hbsag',
          testId: 't-hbsag',
          test: { code: 'HBSAG', name: 'HBsAg', unit: '', refRangeText: 'Negative' },
          resultValue: 'Positive',
        },
      ])
    );
    assert.ok(qualPages[0].includes('#dc2626') && qualPages[0].includes('↑'), 'Qualitative Positive result must print red with ↑');

    // AUD-124: β-HCG "13 - 16 Weeks" must NOT match "3 Weeks", and "< 100" must NOT print Negative
    const bhcg13Html = renderPrintBodyPages(
      createBasePrintParams([
        {
          id: 'st-bhcg-13',
          testId: 't-bhcg',
          test: { code: 'BHCG', name: 'Total Beta-HCG', unit: 'mIU/mL' },
          resultValue: '[TOTAL BETA-HCG LEVEL ASSAY]\nRESULT: 64,000 mIU/mL\nGESTATIONAL_WEEKS: 13 - 16 Weeks',
        },
      ])
    )[0];
    const row3Idx = bhcg13Html.indexOf('3 Weeks');
    const row13Idx = bhcg13Html.indexOf('13 – 16 Weeks');
    assert.ok(row3Idx > -1 && row13Idx > -1);
    assert.ok(
      !bhcg13Html.slice(row3Idx, row3Idx + 240).includes('PATIENT BRACKET'),
      '3 Weeks row must NOT be falsely highlighted for "13 - 16 Weeks"'
    );
    assert.ok(
      bhcg13Html.slice(row13Idx, row13Idx + 260).includes('PATIENT BRACKET'),
      '13 – 16 Weeks row MUST be highlighted for "13 - 16 Weeks"'
    );

    const bhcgLt100Html = renderPrintBodyPages(
      createBasePrintParams([
        {
          id: 'st-bhcg-lt100',
          testId: 't-bhcg',
          test: { code: 'BHCG', name: 'Total Beta-HCG', unit: 'mIU/mL' },
          resultValue: '[TOTAL BETA-HCG LEVEL ASSAY]\nRESULT: < 100 mIU/mL',
        },
      ])
    )[0];
    assert.ok(
      !bhcgLt100Html.includes('Negative (Non-Pregnant Baseline)'),
      'β-HCG "< 100" must NOT be reported as Negative (Non-Pregnant Baseline)'
    );

    // AUD-37 & AUD-126: AMH preserves pmol/L, blue L flag for < 0.01, >= 45 bracket, prints notes
    const amhHtml = renderPrintBodyPages(
      createBasePrintParams(
        [
          {
            id: 'st-amh-b1',
            testId: 't-amh',
            test: { code: 'AMH', name: 'Anti-Mullerian Hormone', unit: 'ng/mL' },
            resultValue: '[ANTI-MULLERIAN HORMONE - AMH]\nMETHOD: VIDAS\nRESULT: < 0.01 pmol/L\nINTERPRETATION: Very Low\nNOTES: Perimenopausal.',
          },
        ],
        { age: 30, gender: 'FEMALE' }
      )
    )[0];
    assert.ok(amhHtml.includes('pmol/L'), 'AMH must preserve pmol/L unit');
    assert.ok(amhHtml.includes('#2563eb'), 'AMH Low flag must render blue #2563eb');
    assert.ok(amhHtml.includes('45 years and older'), 'AMH table must include >= 45 years bracket');
    assert.ok(amhHtml.includes('Perimenopausal.'), 'AMH notes must print');

    // AUD-37 & AUD-126: G.S.E pH 4.5 abnormal, Reducing Substances Nil normal, notes render
    const gseHtml = renderPrintBodyPages(
      createBasePrintParams([
        {
          id: 'st-gse-b1',
          testId: 't-gse',
          test: { code: 'GSE', name: 'General Stool Examination' },
          resultValue: '[G.S.E]\nPHYSICAL: Color: Brown | Consistency: Soft\nPH: 4.5\nREDUCING: Nil\nMICROSCOPIC: Pus Cells: 0-2 /HPF\nNOTES: Acidic stool sample.',
        },
      ])
    )[0];
    assert.ok(gseHtml.includes('Acidic stool sample.'), 'GSE notes must print');
    const phIdx = gseHtml.indexOf('Reaction (pH)</td>');
    const phRowEnd = phIdx > -1 ? gseHtml.indexOf('</tr>', phIdx) : -1;
    const phRowHtml = phIdx > -1 && phRowEnd > phIdx ? gseHtml.slice(phIdx, phRowEnd) : '';
    assert.ok(phRowHtml.includes('#2563eb') && phRowHtml.includes('4.5') && phRowHtml.includes('↓'), 'GSE low pH 4.5 must flag abnormal blue with ↓');
    const redIdx = gseHtml.indexOf('Reducing Substances</td>');
    const redRowEnd = redIdx > -1 ? gseHtml.indexOf('</tr>', redIdx) : -1;
    const redRowHtml = redIdx > -1 && redRowEnd > redIdx ? gseHtml.slice(redIdx, redRowEnd) : '';
    assert.ok(redRowHtml.length > 0 && !redRowHtml.includes('#dc2626') && !redRowHtml.includes('#2563eb') && redRowHtml.includes('Nil'), 'GSE Reducing Substances: Nil must NOT flag abnormal');
    console.log('  ✓ AUD-36/37/39/81/124/126 print & modal clinical safety checks passed');
  }

  // -------------------------------------------------------------------------
  // 9. AUD-125: Delta Check zero-baseline & comma parsing
  // -------------------------------------------------------------------------
  {
    const zeroZero = evaluateDeltaCheck('PSA', 0, 0);
    assert.equal(zeroZero.badgeLevel, 'NORMAL');
    assert.equal(zeroZero.isBreached, false);
    assert.equal(zeroZero.direction, 'unchanged');

    const zeroNeg = evaluateDeltaCheck('PSA', -2, 0);
    assert.equal(zeroNeg.badgeLevel, 'WARNING');
    assert.equal(zeroNeg.direction, 'DOWN');
    assert.ok(!Number.isNaN(zeroNeg.delta ?? 0));

    const commaDelta = evaluateDeltaCheck('PLT', '1,500', '1,000');
    assert.equal(commaDelta.deltaPercent, 50, 'Delta check must parse thousands commas accurately');
    console.log('  ✓ AUD-125 Delta Check zero-baseline & comma parsing passed');
  }

  // -------------------------------------------------------------------------
  // 10. AUD-133: ResultsGridPanel grouping mode parity (category vs specialty)
  // -------------------------------------------------------------------------
  {
    const sampleGridTests = [
      { id: 't1', name: 'FBS', code: 'FBS', category: 'Custom Category A', specialtyId: 'spec-chem', groupId: 'grp-diabetes' },
      { id: 't2', name: 'CBC', code: 'CBC', category: 'Custom Category B', specialtyId: 'spec-hema', groupId: null },
    ];
    const byCat = buildResultsGridGroupedView(sampleGridTests, 'category');
    const bySpec = buildResultsGridGroupedView(sampleGridTests, 'specialty');
    assert.equal(byCat.orderedVisibleTestIds.length, 2);
    assert.equal(bySpec.orderedVisibleTestIds.length, 2);
    console.log('  ✓ AUD-133 results grid grouping mode parity passed');
  }

  // -------------------------------------------------------------------------
  // 11. AUD-30 & AUD-82/83 (SQLite Repo Integration): Status protection & stale clearing
  // -------------------------------------------------------------------------
  {
    const patient = await createPatientSql({ name: 'Batch1 Status Patient', age: 35, gender: 'MALE' });
    const catalog = await listCatalogTestsSql();
    let tcTest = catalog.find((t: any) => String(t.code || '').toUpperCase() === 'CHOL' || String(t.code || '').toUpperCase() === 'TC');
    let hdlTest = catalog.find((t: any) => String(t.code || '').toUpperCase() === 'HDL');
    let tgTest = catalog.find((t: any) => String(t.code || '').toUpperCase() === 'TG');
    let ldlTest = catalog.find((t: any) => String(t.code || '').toUpperCase() === 'LDL');

    // Create minimal tests if temp DB has empty catalog
    if (!tcTest) tcTest = await prisma.testCatalog.create({ data: { code: 'CHOL', name: 'Total Cholesterol', category: 'Lipids', unit: 'mg/dL', price: 5000, refRangeHigh: 200 } });
    if (!hdlTest) hdlTest = await prisma.testCatalog.create({ data: { code: 'HDL', name: 'HDL Cholesterol', category: 'Lipids', unit: 'mg/dL', price: 5000, refRangeLow: 40 } });
    if (!tgTest) tgTest = await prisma.testCatalog.create({ data: { code: 'TG', name: 'Triglycerides', category: 'Lipids', unit: 'mg/dL', price: 5000, refRangeHigh: 150 } });
    if (!ldlTest) ldlTest = await prisma.testCatalog.create({ data: { code: 'LDL', name: 'LDL Cholesterol', category: 'Lipids', unit: 'mg/dL', price: 0, refRangeHigh: 130 } });

    const sample = await createSampleSql({
      patientId: patient.id,
      testIds: [tcTest.id, hdlTest.id, tgTest.id, ldlTest.id],
    });
    const stByTestId = new Map<string, any>((sample.tests || []).map((st: any) => [st.testId, st]));

    // Save high lipids -> LDL should auto-calculate (240 - 40 - 150/5 = 170) AND flag isAbnormal = true (> 130)
    await saveSampleResultsSql(sample.id, {
      results: [
        { id: stByTestId.get(tcTest.id).id, resultValue: '240' },
        { id: stByTestId.get(hdlTest.id).id, resultValue: '40' },
        { id: stByTestId.get(tgTest.id).id, resultValue: '150' },
      ],
    });
    const afterLipid = await lookupSampleByIdOrNumber(sample.id);
    const ldlRow1 = (afterLipid?.tests || []).find((t: any) => t.testId === ldlTest.id);
    assert.equal(ldlRow1?.resultValue, '170', 'Derived LDL must auto-calculate to 170');
    assert.equal(ldlRow1?.isAbnormal, true, 'Derived LDL 170 (>130) must persist isAbnormal=true (AUD-82)');

    // Mark sample VERIFIED -> when post-print lock is enabled, Batch 7B (AUD-31) blocks direct saveSampleResultsSql (409 LOCKED_AFTER_PRINT),
    // and formal amendment (amendSampleResultsSql) preserves VERIFIED status (AUD-30) while clearing stale derived LDL (AUD-83)
    const { amendSampleResultsSql, updateSettingsSql } = await import('../../apps/web/src/lib/repos');
    await updateSettingsSql({ lockReportsAfterPrint: true });
    await updateSampleSql(sample.id, { status: 'VERIFIED' });
    await assert.rejects(
      () =>
        saveSampleResultsSql(sample.id, {
          results: [{ id: stByTestId.get(tcTest.id).id, resultValue: '' }],
        }),
      (err: any) => err?.code === 'LOCKED_AFTER_PRINT',
      'Direct saveSampleResultsSql on VERIFIED sample must throw LOCKED_AFTER_PRINT (AUD-31)'
    );
    await amendSampleResultsSql(sample.id, {
      reason: 'Repeat lipid panel after hemolysis check',
      results: [
        { id: stByTestId.get(tcTest.id).id, resultValue: '' },
        { id: stByTestId.get(hdlTest.id).id, resultValue: '' },
        { id: stByTestId.get(tgTest.id).id, resultValue: '' },
      ],
    });
    const afterClear = await lookupSampleByIdOrNumber(sample.id);
    assert.equal(afterClear?.status, 'VERIFIED', 'Formal amendment must NEVER downgrade VERIFIED status (AUD-30)');
    const ldlRow2 = (afterClear?.tests || []).find((t: any) => t.testId === ldlTest.id);
    assert.equal(ldlRow2?.resultValue || '', '', 'Clearing lipid inputs must clear stale calculated LDL (AUD-83)');
    assert.equal(ldlRow2?.isAbnormal, false, 'Cleared calculated LDL must reset isAbnormal=false');
    console.log('  ✓ AUD-30 status protection & AUD-82/83 SQLite derived persistence/clearing passed');
  }

  // -------------------------------------------------------------------------
  // 12. AUD-30 & AUD-86: Print route & WhatsApp route structural safety contracts
  // -------------------------------------------------------------------------
  {
    const printRouteSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'apps/web/src/app/api/samples/[id]/print/route.ts'),
      'utf8'
    );
    assert.ok(
      !printRouteSrc.includes("status: 'COMPLETED'"),
      'Print route must NOT downgrade/mutate sample status to COMPLETED (AUD-30)'
    );
    assert.ok(
      printRouteSrc.includes('getSampleCbcHistogramsSql'),
      'Print route must fetch real CBC histograms from DB (AUD-38)'
    );

    const waRouteSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'apps/web/src/app/api/whatsapp/send-result/route.ts'),
      'utf8'
    );
    assert.ok(waRouteSrc.includes('requestedTestIds'), 'WhatsApp route must filter by requested testIds (AUD-86)');
    assert.ok(waRouteSrc.includes('evaluateClinicalResult'), 'WhatsApp route must evaluate qualitative abnormality (AUD-81/86)');
    assert.ok(waRouteSrc.includes('hidePrevious'), 'WhatsApp route must respect hidePrevious flag (AUD-86)');
    assert.ok(waRouteSrc.includes('specialized'), 'WhatsApp route must route specialized clinical forms to PDF (AUD-86)');
    console.log('  ✓ AUD-30/38/86 Print & WhatsApp route contracts passed');
  }

  console.log('🎉 ALL BATCH 1 CLINICAL SAFETY TESTS PASSED!');
}

run()
  .catch((err) => {
    console.error('❌ Batch 1 Clinical Safety Test Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma?.$disconnect?.().catch(() => {});
  });
