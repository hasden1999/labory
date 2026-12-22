import assert from 'node:assert/strict';
import {
  renderPrintBodyPages,
  type PrintBodyParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';
import { buildUnifiedTemplateThemeCss } from '../../apps/web/src/app/api/samples/[id]/print/ReportShellCss';
import { DEFAULT_GSE_DATA, serializeGse } from '../../apps/web/src/components/workstations/GseModal';
import { DEFAULT_SEMEN_DATA, serializeSemen } from '../../apps/web/src/components/workstations/SemenFormModal';
import { DEFAULT_MICROBIOLOGY_DATA, serializeMicrobiology } from '../../apps/web/src/components/workstations/MicrobiologyModal';
import { serializeAmhAnalysis } from '../../apps/web/src/components/workstations/AmhFormModal';

console.log('🧪 Starting Isolated Special Form Line Spacing (80% / 100% / 150%, A4 & A5) Unit Tests...');

function createParams(
  tests: any[],
  paperSize: 'A4' | 'A5',
  lineSpacingPct: number,
  extraSettings: Record<string, any> = {}
): PrintBodyParams {
  const sample = {
    id: 'sample-ls-1',
    sampleNumber: 2048,
    createdAt: '2026-12-17T10:00:00.000Z',
    patient: { id: 'p-ls-1', name: 'Synthetic Patient', age: 30, gender: 'F' },
    tests,
  };
  const settings = {
    paperSize,
    labName: 'Synthetic Lab',
    specialFormFontSize: 14,
    specialFormLineSpacingPct: lineSpacingPct,
    ...extraSettings,
  };
  return {
    sample,
    store: { settings, supervisors: [], tests: [] },
    settings,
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
    containerClass: paperSize === 'A5' ? 'page-container a5' : 'page-container a4',
    renderWatermark: () => '',
    renderFooter: () => '<footer>Synthetic Footer</footer>',
    safePatientName: 'Synthetic Patient',
    safeDoctorName: 'Dr. Test',
    safeLabName: 'Synthetic Lab',
    safeFooter: 'Synthetic Footer',
    clinicalAge: '30 Years',
    patient: sample.patient,
    doctor: { name: 'Dr. Test' },
    headerParams: {
      settings,
      safeLabName: 'Synthetic Lab',
      safeLabSubtitle: 'Medical Laboratory',
      safeAddress: 'Baghdad',
      safePhone: '07700000000',
      safeDocName: 'Dr. Test',
      safeDocTitle: 'Director',
      safeLicense: '999',
      paperSize,
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: 'Synthetic Patient',
      safeDoctorName: 'Dr. Test',
      clinicalAge: '30 Years',
      gender: 'Female',
      sampleNumber: 2048,
      primaryCol: '#0f766e',
      createdAt: '2026-12-17T10:00:00.000Z',
      paperSize,
    },
  };
}

function extractFirstMatchFloat(html: string, regex: RegExp, label: string): number {
  const m = html.match(regex);
  assert.ok(m && m[1], `Expected metric match for ${label} using ${regex}`);
  const val = parseFloat(m[1]);
  assert.ok(Number.isFinite(val), `Expected finite number for ${label}, got ${m[1]}`);
  return val;
}

function extractBodyAfterPatientBox(pageHtml: string): string {
  const marker = 'class="patient-meta-box"';
  const idx = pageHtml.indexOf(marker);
  if (idx === -1) return pageHtml;
  const tableEnd = pageHtml.indexOf('</table>', idx);
  return tableEnd > -1 ? pageHtml.slice(tableEnd + 8) : pageHtml.slice(idx);
}

function extractHeaderAndPatientBox(pageHtml: string): string {
  const bodyStart = pageHtml.indexOf('<div class="report-main-content">');
  const pbMarker = pageHtml.indexOf('class="patient-meta-box"');
  assert.ok(bodyStart > -1 && pbMarker > -1, 'Expected header and patient-meta-box in page HTML');
  const pbEnd = pageHtml.indexOf('</table>', pbMarker);
  assert.ok(pbEnd > -1, 'Expected closing patient-meta-box table');
  return pageHtml.slice(bodyStart, pbEnd + 8);
}

// 1. ReportShellCss must NOT emit dead unused --special-form-line-scale CSS variable
{
  const css = buildUnifiedTemplateThemeCss({
    template: 'modern',
    paperSize: 'A4',
    topMm: 10,
    rightMm: 10,
    bottomMm: 10,
    leftMm: 10,
    settings: { specialFormFontSize: 14, specialFormLineSpacingPct: 150 },
    primaryCol: '#0f766e',
    headerBgColor: '#f8fafc',
    headerTextColor: '#0f172a',
    borderColor: '#cbd5e1',
    formBgColor: '#ffffff',
    textColor: '#0f172a',
    showReportBorder: true,
    hasLetterheadBg: false,
    safeLetterheadUrl: '',
    bodyFontSize: '12px',
    tableFontSize: '12px',
    tableCellPadding: '6px 10px',
  });
  assert.ok(
    !css.includes('--special-form-line-scale'),
    'ReportShellCss must not define unused --special-form-line-scale variable'
  );
  console.log('  ✅ 1. ReportShellCss has no dead unused --special-form-line-scale variable');
}

// 2. General Laboratory Tests + Header + Patient Box MUST stay 100% byte-for-byte identical across 80 / 100 / 150
{
  const generalTests = [
    { id: 'st-g1', testId: 't-fbs', test: { code: 'FBS', name: 'Fasting Blood Sugar', category: 'Chemistry', unit: 'mg/dL', refRangeText: '70 - 100' }, resultValue: '92' },
    { id: 'st-g2', testId: 't-urea', test: { code: 'UREA', name: 'Blood Urea', category: 'Renal', unit: 'mg/dL', refRangeText: '15 - 45' }, resultValue: '28' },
  ];
  for (const paperSize of ['A4', 'A5'] as const) {
    const html80 = renderPrintBodyPages(createParams(generalTests, paperSize, 80)).join('\n');
    const html100 = renderPrintBodyPages(createParams(generalTests, paperSize, 100)).join('\n');
    const html150 = renderPrintBodyPages(createParams(generalTests, paperSize, 150)).join('\n');
    assert.strictEqual(html80, html100, `General tests (${paperSize}) must be identical at 80% vs 100%`);
    assert.strictEqual(html150, html100, `General tests (${paperSize}) must be identical at 150% vs 100%`);
  }
  console.log('  ✅ 2. General laboratory tests, header, patient box & footer are 100% untouched across 80% / 100% / 150%');
}

// 3. Comprehensive Matrix Across ALL Ready-Made Special Forms (A4 & A5, fixed font=14, spacing=80/100/150)
const gsePayload = serializeGse({
  ...DEFAULT_GSE_DATA,
  color: 'Greenish / Mucoid',
  consistency: 'Watery',
  pusCells: '20-25',
  rbcs: '8-10',
  yeastMonilia: '++',
  parasites: [{ id: 'p-1', organism: 'Giardia lamblia', stage: 'Trophozoite' }],
  notes: 'Immediate clinical correlation advised.',
});

const guePayload = [
  '[GENERAL URINE EXAMINATION (G.U.E)]',
  'PHYSICAL: Color: Yellow | Appearance: Turbid | Reaction (pH): 6.0 | Specific Gravity: 1.020',
  'CHEMICAL: Protein: ++ | Glucose: Negative | Ketone: Negative | Bilirubin: Negative | Urob: Normal | Blood: + | Nitrite: Positive | Leukocytes: ++',
  'MICROSCOPIC: Pus Cells: 25-30 /HPF | RBCs: 3-4 /HPF | Epithelial Cells: Few | Crystals: Calcium oxalate (++)',
  'NOTES: Significant pyuria.',
].join('\n');

const amhPayload = serializeAmhAnalysis({
  resultValue: '2.45',
  unit: 'ng/mL',
  analyzer: 'Roche Cobas (ECLIA)',
  isManual: false,
  flag: '',
  interpretation: 'Normal Ovarian Reserve',
  notes: 'Correlate clinically.',
});

const bhcgPayload = [
  '[TOTAL BETA-HCG LEVEL ASSAY]',
  'METHOD: Roche Cobas (ECLIA)',
  'SPECIMEN: Serum',
  'RESULT: 14,200 mIU/mL',
  'STATUS: Pregnant (Estimated: 6 Weeks since LMP)',
  'GESTATIONAL_WEEKS: 6 Weeks',
  'NOTES: Clinical correlation with TVUS recommended.',
].join('\n');

const culturePayload = serializeMicrobiology({
  ...DEFAULT_MICROBIOLOGY_DATA,
  specimen: 'Clean Catch Midstream Urine',
  gramStain: 'Gram-negative bacilli (GNB), moderate pus cells',
  colonyCount: '> 100,000 CFU/mL (Significant bacteriuria)',
  organism: 'Escherichia coli (ESBL-producing)',
  antibiogram: [
    { antibiotic: 'Imipenem', diskContent: '10 ug', zoneMm: 27, interpretation: 'S' },
    { antibiotic: 'Meropenem', diskContent: '10 ug', zoneMm: 28, interpretation: 'S' },
    { antibiotic: 'Amikacin', diskContent: '30 ug', zoneMm: 23, interpretation: 'S' },
    { antibiotic: 'Gentamicin', diskContent: '10 ug', zoneMm: 15, interpretation: 'I' },
    { antibiotic: 'Ceftriaxone', diskContent: '30 ug', zoneMm: 10, interpretation: 'R' },
    { antibiotic: 'Ciprofloxacin', diskContent: '5 ug', zoneMm: 11, interpretation: 'R' },
  ],
  notes: 'ESBL-producing strain.',
});

const sfaPayload = serializeSemen({
  ...DEFAULT_SEMEN_DATA,
  abstinenceDays: '3-5 days',
  volume: '2.5',
  reactionPh: '7.6',
  concentration: '18',
  totalCount: '45',
  pusCells: '2-4',
  rbcs: '0-2',
  totalProgressivePR: '38',
  nonProgressiveNP: '12',
  immotileIM: '50',
  totalMotility: '50',
  vitalityViability: '65',
  normalForms: '4',
  abnormalForms: '96',
  headDefects: '50',
  neckDefects: '26',
  tailDefects: '20',
  pathologistNotes: 'Correlate clinically.',
});

const cbcPayload = [
  'WBC: 7.4',
  'RBC: 4.8',
  'HGB: 14.2',
  'HCT: 42.5',
  'MCV: 88.5',
  'MCH: 29.6',
  'MCHC: 33.4',
  'RDW: 13.1',
  'PLT: 265',
  'MPV: 9.4',
  'PCT: 0.25',
  'PDW: 12.5',
  'Neutrophils: 60',
  'Lymphocytes: 30',
  'Monocytes: 6',
  'Eosinophils: 3',
  'Basophils: 1',
  'GRA%: 60',
  'LYM%: 30',
  'MID%: 10',
  'GRA#: 4.4',
  'LYM#: 2.2',
  'MID#: 0.8',
].join(' | ');

interface SpecialFormCase {
  name: string;
  tests: any[];
  extraSettings?: Record<string, any>;
  /** Regex capturing the primary row/card vertical padding (px) or line-height from body HTML */
  rowMetricRegex: RegExp;
  /** Exact expected metric value at 100% (proves original template is preserved) */
  expectedAt100: { A4: number; A5: number };
  /** Exact linear expected metric at 80% and 150% (proves NO double-scaling) */
  expectedAt80: { A4: number; A5: number };
  expectedAt150: { A4: number; A5: number };
}

const formCases: SpecialFormCase[] = [
  {
    name: 'G.S.E (General Stool Examination)',
    tests: [{ id: 'st-gse', testId: 't-gse', test: { code: 'GSE', name: 'General Stool Examination' }, resultValue: gsePayload }],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px (?:8|10)px;\s*font-weight:\s*600;/,
    expectedAt80: { A4: 2.8, A5: 2 },
    expectedAt100: { A4: 3.5, A5: 2.5 },
    expectedAt150: { A4: 5.3, A5: 3.8 },
  },
  {
    name: 'G.U.E (General Urine Examination — already applied, verify linear no-doubling)',
    tests: [{ id: 'st-gue', testId: 't-gue', test: { code: 'GUE', name: 'General Urine Examination' }, resultValue: guePayload }],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px (?:8|10)px;\s*font-weight:\s*600;/,
    expectedAt80: { A4: 2.4, A5: 2 },
    expectedAt100: { A4: 3, A5: 2.5 },
    expectedAt150: { A4: 4.5, A5: 3.8 },
  },
  {
    name: 'A.M.H (Anti-Mullerian Hormone)',
    tests: [{ id: 'st-amh', testId: 't-amh', test: { code: 'AMH', name: 'Anti-Mullerian Hormone', unit: 'ng/mL' }, resultValue: amhPayload }],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px 18px;/,
    expectedAt80: { A4: 7.2, A5: 7.2 },
    expectedAt100: { A4: 9, A5: 9 },
    expectedAt150: { A4: 13.5, A5: 13.5 },
  },
  {
    name: 'Total Beta-HCG',
    tests: [{ id: 'st-bhcg', testId: 't-bhcg', test: { code: 'BHCG', name: 'Quantitative Beta-HCG', unit: 'mIU/mL' }, resultValue: bhcgPayload }],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px (?:10|12)px;[^"]*?font-weight:/,
    expectedAt80: { A4: 4.4, A5: 2.8 },
    expectedAt100: { A4: 5.5, A5: 3.5 },
    expectedAt150: { A4: 8.3, A5: 5.3 },
  },
  {
    name: 'Microbiology Culture & Antibiogram',
    tests: [{ id: 'st-cult', testId: 't-cult', test: { code: 'UCULT', name: 'Urine Culture & Sensitivity' }, resultValue: culturePayload }],
    rowMetricRegex: /<td style="padding:(\d+(?:\.\d+)?)px (?:7|10)px;\s*font-weight:700;/,
    expectedAt80: { A4: 4.4, A5: 2.8 },
    expectedAt100: { A4: 5.5, A5: 3.5 },
    expectedAt150: { A4: 8.3, A5: 5.3 },
  },
  {
    name: 'BLOOD_FILM',
    tests: [
      {
        id: 'st-bf',
        testId: 't-bf',
        test: { code: 'BLOOD-FILM', name: 'Peripheral Blood Film' },
        resultValue: JSON.stringify({
          _formType: 'BLOOD_FILM',
          rbcMorphology: 'Microcytic hypochromic picture.',
          wbcMorphology: 'Normal distribution.',
          plateletsMorphology: 'Adequate platelets.',
          parasites: 'No malaria seen.',
          diagnosticImpression: 'Iron deficiency picture.',
        }),
      },
    ],
    rowMetricRegex: /line-height:\s*(\d+(?:\.\d+)?);\s*font-weight:/,
    expectedAt80: { A4: 1.2, A5: 1.2 },
    expectedAt100: { A4: 1.5, A5: 1.5 },
    expectedAt150: { A4: 2.25, A5: 2.25 },
  },
  {
    name: 'BODY_FLUID',
    tests: [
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
          impression: 'Exudative effusion.',
        }),
      },
    ],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px 10px;\s*font-weight:\s*700;/,
    expectedAt80: { A4: 4, A5: 4 },
    expectedAt100: { A4: 5, A5: 5 },
    expectedAt150: { A4: 7.5, A5: 7.5 },
  },
  {
    name: 'STONE_ANALYSIS',
    tests: [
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
          uricAcid: '30',
          primaryType: 'Mixed Calcium Oxalate Calculus',
          impression: 'Increase oral hydration.',
        }),
      },
    ],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px 10px;\s*font-weight:\s*700;/,
    expectedAt80: { A4: 4.8, A5: 4.8 },
    expectedAt100: { A4: 6, A5: 6 },
    expectedAt150: { A4: 9, A5: 9 },
  },
  {
    name: 'COAG_PROFILE',
    tests: [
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
          impression: 'Mildly prolonged PT/INR.',
        }),
      },
    ],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px 12px;\s*font-weight:\s*700;/,
    expectedAt80: { A4: 6.4, A5: 6.4 },
    expectedAt100: { A4: 8, A5: 8 },
    expectedAt150: { A4: 12, A5: 12 },
  },
  {
    name: 'OGTT_CURVE',
    tests: [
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
    ],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px 12px;\s*font-weight:\s*700;/,
    expectedAt80: { A4: 5.6, A5: 5.6 },
    expectedAt100: { A4: 7, A5: 7 },
    expectedAt150: { A4: 10.5, A5: 10.5 },
  },
  {
    name: 'HVS_SWAB',
    tests: [
      {
        id: 'st-hvs',
        testId: 't-hvs',
        test: { code: 'HVS-SWAB', name: 'H.V.Swab (High Vaginal Swab Examination)' },
        resultValue: JSON.stringify({
          _formType: 'HVS_SWAB',
          color: 'Whitish',
          consistency: 'Thin',
          odor: 'Normal',
          amount: 'Moderate',
          pusCells: '(6-8)',
          rbcs: '(2-4)',
          epithelialCells: '(+)',
          clueCells: '(NIL)',
          yeastCells: '(++)',
          trichomonas: '(NIL)',
          bacterialFlora: 'Normal Lactobacilli',
          gramPositive: 'nil',
          gramNegative: '(-ve) GC not seen',
          gramClueCells: 'nil',
          gramCandida: 'Seen',
          notes: 'Correlate clinically.',
        }),
      },
    ],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px \d+(?:\.\d+)?px !important;\s*line-height:/,
    expectedAt80: { A4: 3.4, A5: 1.4 },
    expectedAt100: { A4: 4.2, A5: 1.8 },
    expectedAt150: { A4: 6.3, A5: 2.7 },
  },
  {
    name: 'CBC (Classic 5-Part Default — verify linear no-doubling)',
    tests: [{ id: 'st-cbc', testId: 't-cbc', test: { code: 'CBC', name: 'Complete Blood Count' }, resultValue: cbcPayload }],
    extraSettings: { cbcLayoutTemplate: 'CLASSIC_5PART' },
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px (?:5|8)px;\s*font-weight:\s*700;/,
    expectedAt80: { A4: 3.2, A5: 1.6 },
    expectedAt100: { A4: 4, A5: 2 },
    expectedAt150: { A4: 6, A5: 3 },
  },
  {
    name: 'CBC (SWELAB_3PART Device Layout)',
    tests: [{ id: 'st-cbc-sw', testId: 't-cbc', test: { code: 'CBC', name: 'Complete Blood Count' }, resultValue: cbcPayload }],
    extraSettings: { cbcLayoutTemplate: 'SWELAB_3PART' },
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px 6px;\s*font-weight:\s*800;/,
    expectedAt80: { A4: 1.6, A5: 1.6 },
    expectedAt100: { A4: 2, A5: 2 },
    expectedAt150: { A4: 3, A5: 3 },
  },
  {
    name: 'CBC (MINDRAY_3PART Device Layout)',
    tests: [{ id: 'st-cbc-m3', testId: 't-cbc', test: { code: 'CBC', name: 'Complete Blood Count' }, resultValue: cbcPayload }],
    extraSettings: { cbcLayoutTemplate: 'MINDRAY_3PART' },
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px 6px;\s*font-weight:\s*700;/,
    expectedAt80: { A4: 1.4, A5: 1.4 },
    expectedAt100: { A4: 1.8, A5: 1.8 },
    expectedAt150: { A4: 2.7, A5: 2.7 },
  },
  {
    name: 'S.F.A (Seminal Fluid Analysis — verify Page 1, Page 2 & Page 3 linear scaling)',
    tests: [{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: sfaPayload }],
    rowMetricRegex: /<td style="padding:\s*(\d+(?:\.\d+)?)px (?:4|6)px;\s*width:\s*22%;/,
    expectedAt80: { A4: 2.8, A5: 1.2 },
    expectedAt100: { A4: 3.5, A5: 1.5 },
    expectedAt150: { A4: 5.3, A5: 2.3 },
  },
];

for (const fc of formCases) {
  for (const paperSize of ['A4', 'A5'] as const) {
    const pages80 = renderPrintBodyPages(createParams(fc.tests, paperSize, 80, fc.extraSettings));
    const pages100 = renderPrintBodyPages(createParams(fc.tests, paperSize, 100, fc.extraSettings));
    const pages150 = renderPrintBodyPages(createParams(fc.tests, paperSize, 150, fc.extraSettings));

    const body80 = pages80.map(extractBodyAfterPatientBox).join('\n');
    const body100 = pages100.map(extractBodyAfterPatientBox).join('\n');
    const body150 = pages150.map(extractBodyAfterPatientBox).join('\n');

    assert.notStrictEqual(body80, body100, `${fc.name} (${paperSize}): 80% body must differ from 100%`);
    assert.notStrictEqual(body150, body100, `${fc.name} (${paperSize}): 150% body must differ from 100%`);
    assert.notStrictEqual(body80, body150, `${fc.name} (${paperSize}): 80% body must differ from 150%`);

    // Header & Patient Box on Page 1 must remain 100% unchanged regardless of specialFormLineSpacingPct
    const hp80 = extractHeaderAndPatientBox(pages80[0]);
    const hp100 = extractHeaderAndPatientBox(pages100[0]);
    const hp150 = extractHeaderAndPatientBox(pages150[0]);
    assert.strictEqual(hp80, hp100, `${fc.name} (${paperSize}): Header/PatientBox must not change at 80%`);
    assert.strictEqual(hp150, hp100, `${fc.name} (${paperSize}): Header/PatientBox must not change at 150%`);

    const m80 = extractFirstMatchFloat(body80, fc.rowMetricRegex, `${fc.name} ${paperSize} 80%`);
    const m100 = extractFirstMatchFloat(body100, fc.rowMetricRegex, `${fc.name} ${paperSize} 100%`);
    const m150 = extractFirstMatchFloat(body150, fc.rowMetricRegex, `${fc.name} ${paperSize} 150%`);

    assert.ok(m80 < m100 && m100 < m150, `${fc.name} (${paperSize}): expected ${m80} < ${m100} < ${m150}`);
    assert.strictEqual(m80, fc.expectedAt80[paperSize], `${fc.name} (${paperSize}): 80% metric mismatch`);
    assert.strictEqual(m100, fc.expectedAt100[paperSize], `${fc.name} (${paperSize}): 100% original baseline mismatch`);
    assert.strictEqual(m150, fc.expectedAt150[paperSize], `${fc.name} (${paperSize}): 150% metric mismatch (check no double-scaling)`);
  }
  console.log(`  ✅ ${fc.name} (A4 & A5): strict 80% < 100% < 150% linear row spacing verified`);
}

// 4. Extra check on S.F.A Page 2 (Motility) & Page 3 (Morphology) scaling
{
  const sfa80 = renderPrintBodyPages(createParams([{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: sfaPayload }], 'A4', 80));
  const sfa100 = renderPrintBodyPages(createParams([{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: sfaPayload }], 'A4', 100));
  const sfa150 = renderPrintBodyPages(createParams([{ id: 'st-sfa', testId: 't-sfa', test: { code: 'SFA', name: 'Seminal Fluid Analysis' }, resultValue: sfaPayload }], 'A4', 150));

  const p2_80 = extractFirstMatchFloat(sfa80[1], /<td style="padding:\s*(\d+(?:\.\d+)?)px 5px;/, 'SFA P2 80%');
  const p2_100 = extractFirstMatchFloat(sfa100[1], /<td style="padding:\s*(\d+(?:\.\d+)?)px 5px;/, 'SFA P2 100%');
  const p2_150 = extractFirstMatchFloat(sfa150[1], /<td style="padding:\s*(\d+(?:\.\d+)?)px 5px;/, 'SFA P2 150%');
  assert.ok(p2_80 < p2_100 && p2_100 < p2_150, `SFA Page 2 motility padding must scale monotonically (${p2_80} < ${p2_100} < ${p2_150})`);

  const p3_80 = extractFirstMatchFloat(sfa80[2], /<td style="padding:\s*(\d+(?:\.\d+)?)px 5px;\s*border:\s*1px solid #cbd5e1;/, 'SFA P3 80%');
  const p3_100 = extractFirstMatchFloat(sfa100[2], /<td style="padding:\s*(\d+(?:\.\d+)?)px 5px;\s*border:\s*1px solid #cbd5e1;/, 'SFA P3 100%');
  const p3_150 = extractFirstMatchFloat(sfa150[2], /<td style="padding:\s*(\d+(?:\.\d+)?)px 5px;\s*border:\s*1px solid #cbd5e1;/, 'SFA P3 150%');
  assert.ok(p3_80 < p3_100 && p3_100 < p3_150, `SFA Page 3 morphology padding must scale monotonically (${p3_80} < ${p3_100} < ${p3_150})`);
  console.log('  ✅ 4. S.F.A Page 2 (Motility) & Page 3 (Morphology) monotonic row padding verified');
}

// 5. Remaining CBC layouts (MINDRAY_5PART, SYSMEX_3PART, WITH_HISTOGRAMS, COMPACT_GRID, PEDIATRIC_CARDS, CLINICAL_MINIMAL, REFERENCE_BANDS, FLAG_FOCUS)
{
  const extraCbcLayouts = [
    'MINDRAY_5PART',
    'SYSMEX_3PART',
    'WITH_HISTOGRAMS',
    'COMPACT_GRID',
    'PEDIATRIC_CARDS',
    'CLINICAL_MINIMAL',
    'REFERENCE_BANDS',
    'FLAG_FOCUS',
  ];
  for (const layout of extraCbcLayouts) {
    const t = [{ id: 'st-cbc-x', testId: 't-cbc', test: { code: 'CBC', name: 'Complete Blood Count' }, resultValue: cbcPayload }];
    const b80 = extractBodyAfterPatientBox(renderPrintBodyPages(createParams(t, 'A4', 80, { cbcLayoutTemplate: layout }))[0]);
    const b100 = extractBodyAfterPatientBox(renderPrintBodyPages(createParams(t, 'A4', 100, { cbcLayoutTemplate: layout }))[0]);
    const b150 = extractBodyAfterPatientBox(renderPrintBodyPages(createParams(t, 'A4', 150, { cbcLayoutTemplate: layout }))[0]);
    assert.notStrictEqual(b80, b100, `CBC ${layout} 80% must differ from 100%`);
    assert.notStrictEqual(b150, b100, `CBC ${layout} 150% must differ from 100%`);
  }
  console.log('  ✅ 5. All remaining 8 CBC layouts respond cleanly to 80% / 100% / 150%');
}

console.log('🎉 ALL SPECIAL FORM LINE SPACING TESTS PASSED!');
