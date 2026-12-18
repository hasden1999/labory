import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import {
  CBC_LAYOUT_TEMPLATES,
  parseCbcData,
  renderCbcTemplate,
  buildCbcPatientHistoryHtml,
} from '../../apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates';
import {
  renderPrintBodyPages,
  generateHistogramSvg,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';
import { POST as postPreviewRoute } from '../../apps/web/src/app/api/templates/preview/route';
import { CBC_LAYOUT_TEMPLATES_LIST } from '../../apps/web/src/components/workspace/designer/designerState';

const CURRENT_5PART = [
  '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
  'DEVICE: MINDRAY_5PART',
  'ERYTHROID: RBC: 3.98 10^6/uL | HGB: 10.2 g/dL | HCT: 33.7 % | MCV: 84.7 fL | MCH: 25.6 pg | MCHC: 30.3 g/dL | RDW: 14.5 % | RDW-SD: 42.3 fL',
  'PLATELETS: PLT: 207 10^3/uL | MPV: 8.7 fL | PDW: 15.9 % | PCT: 0.18 %',
  'LEUKOCYTES: Total WBC: 4.4 10^3/uL',
  'DIFFERENTIAL: Neut: 50.6% | Lymph: 40.9% | Mono: 5.8% | Eos: 2.1% | Baso: 0.6% (Sum: 100%)',
  'DIFFERENTIAL_ABS: Neut#: 2.23 | Lymph#: 1.80 | Mono#: 0.26 | Eos#: 0.09 | Baso#: 0.03',
].join('\n');

const CURRENT_3PART = [
  '[CBC - COMPLETE BLOOD COUNT & 3-PART DIFFERENTIAL]',
  'DEVICE: MINDRAY_3PART',
  'ERYTHROID: RBC: 3.98 10^6/uL | HGB: 10.2 g/dL | HCT: 33.7 % | MCV: 84.7 fL | MCH: 25.6 pg | MCHC: 30.3 g/dL | RDW: 14.5 %',
  'PLATELETS: PLT: 207 10^3/uL | MPV: 8.7 fL | PDW: 15.9 % | PCT: 0.18 %',
  'LEUKOCYTES: Total WBC: 4.4 10^3/uL',
  'DIFFERENTIAL_3PART: GRA%: 50.6 % | GRA#: 2.23 10^3/uL | LYM%: 40.9 % | LYM#: 1.80 10^3/uL | MID%: 8.5 % | MID#: 0.37 10^3/uL',
].join('\n');

const PRIOR_1_3PART = [
  '[CBC - COMPLETE BLOOD COUNT & 3-PART DIFFERENTIAL]',
  'DEVICE: SWELAB_3PART',
  'ERYTHROID: RBC: 4.22 10^6/uL | HGB: 10.9 g/dL | HCT: 36.0 % | MCV: 85.3 fL | MCH: 25.8 pg | MCHC: 30.3 g/dL | RDW: 14.1 %',
  'PLATELETS: PLT: 238 10^3/uL | MPV: 8.9 fL | PDW: 15.2 % | PCT: 0.21 %',
  'LEUKOCYTES: Total WBC: 5.1 10^3/uL',
  'DIFFERENTIAL_3PART: GRA%: 56.4 % | GRA#: 2.88 10^3/uL | LYM%: 40.2 % | LYM#: 2.05 10^3/uL | MID%: 3.4 % | MID#: 0.17 10^3/uL',
].join('\n');

const PRIOR_2_5PART = [
  '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
  'DEVICE: MINDRAY_5PART',
  'ERYTHROID: RBC: 3.76 10^6/uL | HGB: 10.1 g/dL | HCT: 33.3 % | MCV: 88.6 fL | MCH: 26.9 pg | MCHC: 30.3 g/dL | RDW: 14.8 %',
  'PLATELETS: PLT: 224 10^3/uL | MPV: 8.6 fL | PDW: 15.6 % | PCT: 0.19 %',
  'LEUKOCYTES: Total WBC: 5.6 10^3/uL',
  'DIFFERENTIAL: Neut: 56.2% | Lymph: 37.6% | Mono: 4.5% | Eos: 1.3% | Baso: 0.4% (Sum: 100%)',
].join('\n');

const PRIOR_3_OLDER = [
  '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
  'ERYTHROID: RBC: 4.90 10^6/uL | HGB: 13.4 g/dL | HCT: 40.0 % | MCV: 82.0 fL | MCH: 27.3 pg | MCHC: 33.5 g/dL | RDW: 13.0 %',
  'PLATELETS: PLT: 280 10^3/uL',
  'LEUKOCYTES: Total WBC: 6.8 10^3/uL',
  'DIFFERENTIAL: Neut: 60.0% | Lymph: 30.0% | Mono: 6.0% | Eos: 3.0% | Baso: 1.0%',
].join('\n');

const ALL_SIX_LAYOUTS = [
  'CLINICAL_UNIFIED',
  'SWELAB_3PART',
  'MINDRAY_3PART',
  'MINDRAY_5PART',
  'SYSMEX_3PART',
  'CLASSIC_5PART',
] as const;

function buildPrintBodyParams(opts: {
  cbcRaw?: string;
  cbcLayout?: string;
  paperSize?: 'A4' | 'A5';
  priorSamples?: any[];
  extraSettings?: Record<string, any>;
  includePrevious?: boolean;
}) {
  const sample = {
    id: 'smp-current',
    sampleNumber: 2953,
    patientId: 'pat-cbc-hist',
    createdAt: '2026-11-25T19:41:11.000Z',
    patient: {
      id: 'pat-cbc-hist',
      name: 'Samira Hassan',
      ageYears: 76,
      gender: 'FEMALE',
    },
    tests: [
      {
        id: 'st-cbc-current',
        testId: 't-cbc',
        resultValue: opts.cbcRaw ?? CURRENT_5PART,
        ...(opts.includePrevious !== undefined ? { includePrevious: opts.includePrevious } : {}),
        test: { id: 't-cbc', code: 'CBC', name: 'Complete Blood Count (CBC)', category: 'Hematology' },
      },
    ],
  };

  const settings = {
    primaryColor: '#005691',
    headerBgColor: '#005691',
    paperSize: opts.paperSize ?? 'A4',
    cbcLayoutTemplate: opts.cbcLayout ?? 'CLINICAL_UNIFIED',
    showPreviousResults: true,
    showManualCbcHistograms: false,
    specialFormFontSize: 13,
    ...opts.extraSettings,
  };

  return {
    sample,
    store: { samples: opts.priorSamples ?? [], specialties: [], testGroups: [] },
    settings,
    paperSize: opts.paperSize ?? 'A4',
    sectionParam: 'cbc',
    cbcLayout: undefined,
    template: 'INDIAN_DUAL_WING',
    primaryCol: settings.primaryColor,
    textColor: '#0f172a',
    borderColor: '#cbd5e1',
    headerBgColor: settings.primaryColor,
    headerTextColor: '#ffffff',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    unitFontSize: 11,
    refRangeFontSize: 11,
    specialFormFontSize: 13,
    testNameFontWeight: 'bold',
    resultValueFontWeight: 'bold',
    customCellPadding: '4px 8px',
    tableRowBorders: true,
    tableZebraStriping: false,
    visibleColumns: [],
    groupByCategory: true,
    isSingleMode: false,
    containerClass: opts.paperSize === 'A5' ? 'report-card paper-a5' : 'report-card',
    renderWatermark: () => '',
    renderFooter: () => '<footer></footer>',
    safePatientName: 'Samira Hassan',
    safeDoctorName: 'Dr. Test',
    safeLabName: 'Test Lab',
    safeFooter: '',
    clinicalAge: '76 Years',
    patient: sample.patient,
    doctor: { name: 'Dr. Test' },
    headerParams: {
      settings,
      safeLabName: 'Test Lab',
      safeLabSubtitle: '',
      safeAddress: '',
      safePhone: '',
      safeDocName: '',
      safeDocTitle: '',
      safeLicense: '',
      isPreprinted: false,
      showLabName: true,
      labNameFontSize: 18,
      labNameColor: settings.primaryColor,
      labNameAlignment: 'RIGHT',
      labNameStyle: 'DEFAULT',
      showLabSubtitle: false,
      showContactInfo: false,
      showDoctorInfo: false,
      qrEnabled: false,
      qrPosition: 'HEADER',
      showBarcode: false,
      barcodePosition: 'HEADER',
      sampleNumber: 2953,
      template: 'INDIAN_DUAL_WING',
      primaryCol: settings.primaryColor,
      paperSize: opts.paperSize ?? 'A4',
    },
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: 'Samira Hassan',
      safeDoctorName: 'Dr. Test',
      clinicalAge: '76 Years',
      gender: 'FEMALE',
      sampleNumber: 2953,
      primaryCol: settings.primaryColor,
      createdAt: sample.createdAt,
      settings,
      paperSize: opts.paperSize ?? 'A4',
    },
    generateHistogramSvg,
  } as any;
}

const THREE_PRIOR_SAMPLES = [
  {
    id: 'smp-p1',
    sampleNumber: 2610,
    patientId: 'pat-cbc-hist',
    createdAt: '2026-10-26T10:15:00.000Z',
    tests: [{ id: 'st-p1', testId: 't-cbc', resultValue: PRIOR_1_3PART, test: { id: 't-cbc', code: 'CBC', name: 'CBC' } }],
  },
  {
    id: 'smp-p2',
    sampleNumber: 1890,
    patientId: 'pat-cbc-hist',
    createdAt: '2026-06-08T09:20:00.000Z',
    tests: [{ id: 'st-p2', testId: 't-cbc', resultValue: PRIOR_2_5PART, test: { id: 't-cbc', code: 'FBC', name: 'CBC' } }],
  },
  {
    id: 'smp-p3',
    sampleNumber: 1200,
    patientId: 'pat-cbc-hist',
    createdAt: '2026-01-12T08:00:00.000Z',
    tests: [{ id: 'st-p3', testId: 't-cbc', resultValue: PRIOR_3_OLDER, test: { id: 't-cbc', code: 'CBC', name: 'CBC' } }],
  },
];

async function main() {
  console.log('🧪 Running CBC Patient History & Unified Clinical Layout Unit Tests...');

  // 1. Metadata registry exposes all 6 certified CBC templates in sync with Designer
  assert.equal(CBC_LAYOUT_TEMPLATES.length, 6, 'CBC_LAYOUT_TEMPLATES must have 6 layouts');
  assert.equal(CBC_LAYOUT_TEMPLATES_LIST.length, 6, 'CBC_LAYOUT_TEMPLATES_LIST must have 6 layouts');
  for (const id of ALL_SIX_LAYOUTS) {
    assert.ok(CBC_LAYOUT_TEMPLATES.some((t) => t.id === id), `Missing ${id} in CBC_LAYOUT_TEMPLATES`);
    assert.ok(CBC_LAYOUT_TEMPLATES_LIST.some((t) => t.id === id), `Missing ${id} in CBC_LAYOUT_TEMPLATES_LIST`);
  }
  console.log('  ✓ 1/7 All 6 certified CBC templates registered & synced with Paper Designer');

  // 2. All 6 layouts render full-width Patient History In Our Lab on A4 (capped at 2 visits) & compact 1-visit strip on A5
  for (const layout of ALL_SIX_LAYOUTS) {
    const pagesA4 = renderPrintBodyPages(
      buildPrintBodyParams({
        cbcRaw: CURRENT_5PART.replace('DEVICE: MINDRAY_5PART', ''),
        cbcLayout: layout,
        paperSize: 'A4',
        priorSamples: THREE_PRIOR_SAMPLES,
        extraSettings: { primaryColor: '#0d9488' },
      })
    );
    assert.equal(pagesA4.length, 1, `${layout} A4 must produce 1 page`);
    const htmlA4 = pagesA4[0];
    assert.ok(htmlA4.includes('data-cbc-patient-history="true"'), `${layout} A4 missing patient history strip`);
    assert.ok(htmlA4.includes('Patient History In Our Lab'), `${layout} A4 missing history header`);
    assert.ok(htmlA4.includes('2026-10-26'), `${layout} A4 missing prior visit #1 date`);
    assert.ok(htmlA4.includes('2026-06-08'), `${layout} A4 missing prior visit #2 date`);
    assert.ok(!htmlA4.includes('2026-01-12'), `${layout} A4 must cap history at 2 most recent visits`);
    // Verify 3-part visit mapped GRA%->Neut (56.4) & LYM%->Lymp (40.2) and 5-part visit populated Mono (4.5)
    assert.ok(htmlA4.includes('56.4') && htmlA4.includes('40.2'), `${layout} A4 missing 3-part mapped values`);
    assert.ok(htmlA4.includes('4.5') && htmlA4.includes('224'), `${layout} A4 missing 5-part visit #2 values`);
    // Harmonized primaryColor applied
    assert.ok(htmlA4.includes('#0d9488'), `${layout} A4 must harmonize accent with primaryColor`);
    // Classic 5-Part must no longer render legacy cramped vertical PREVIOUS column header
    assert.ok(!htmlA4.includes('PREVIOUS ('), `${layout} A4 must not render legacy cramped vertical PREVIOUS column`);

    const pagesA5 = renderPrintBodyPages(
      buildPrintBodyParams({
        cbcRaw: CURRENT_5PART.replace('DEVICE: MINDRAY_5PART', ''),
        cbcLayout: layout,
        paperSize: 'A5',
        priorSamples: THREE_PRIOR_SAMPLES,
      })
    );
    assert.equal(pagesA5.length, 1, `${layout} A5 must produce 1 page`);
    assert.ok(pagesA5[0].includes('data-cbc-patient-history="true"'), `${layout} A5 missing history strip`);
    assert.ok(pagesA5[0].includes('2026-10-26'), `${layout} A5 missing most recent visit`);
    assert.ok(!pagesA5[0].includes('2026-06-08'), `${layout} A5 must cap history to 1 row for page safety`);
  }
  console.log('  ✓ 2/7 All 6 CBC layouts render 2-visit A4 & 1-visit A5 Patient History strips with color harmonization');

  // 3. First visit / opt-out guarantees: zero history table when no prior CBC, showPreviousResults=false, or includePrevious=false
  const noPriorHtml = renderPrintBodyPages(buildPrintBodyParams({ priorSamples: [] }))[0];
  assert.ok(!noPriorHtml.includes('data-cbc-patient-history'), 'First visit must NOT render history table');

  const globalOffHtml = renderPrintBodyPages(
    buildPrintBodyParams({ priorSamples: THREE_PRIOR_SAMPLES, extraSettings: { showPreviousResults: false } })
  )[0];
  assert.ok(!globalOffHtml.includes('data-cbc-patient-history'), 'showPreviousResults=false must hide history table');

  const perTestOffHtml = renderPrintBodyPages(
    buildPrintBodyParams({ priorSamples: THREE_PRIOR_SAMPLES, includePrevious: false })
  )[0];
  assert.ok(!perTestOffHtml.includes('data-cbc-patient-history'), 'includePrevious=false must hide history table');
  console.log('  ✓ 3/7 First-visit and opt-out guards (showPreviousResults=false & includePrevious=false) verified');

  // 4. CLINICAL_UNIFIED stays active even when sample has DEVICE: MINDRAY_3PART, adapts 3-part vs 5-part, and respects AUD-38 & line spacing
  const unifiedFrom3Part = renderPrintBodyPages(
    buildPrintBodyParams({
      cbcRaw: CURRENT_3PART,
      cbcLayout: 'CLINICAL_UNIFIED',
      priorSamples: THREE_PRIOR_SAMPLES,
      extraSettings: { showManualCbcHistograms: false },
    })
  )[0];
  assert.ok(unifiedFrom3Part.includes('data-cbc-layout="CLINICAL_UNIFIED"'), 'CLINICAL_UNIFIED must not be overridden by DEVICE: MINDRAY_3PART');
  assert.ok(unifiedFrom3Part.includes('Neutrophil') && unifiedFrom3Part.includes('MID'), 'CLINICAL_UNIFIED must adapt diff table to 3-Part');
  assert.ok(unifiedFrom3Part.includes('Hemoglobin %') && unifiedFrom3Part.includes('Mentzer Index'), 'CLINICAL_UNIFIED must show Hb% and Mentzer KPIs');
  assert.ok(!unifiedFrom3Part.includes('data-cbc-histograms="true"'), 'CLINICAL_UNIFIED must obey AUD-38 (no histogram strip when showManualCbcHistograms=false)');
  assert.ok(!unifiedFrom3Part.includes('RBC Histogram') && !unifiedFrom3Part.includes('WBC Histogram'), 'CLINICAL_UNIFIED must obey AUD-38 (no fabricated histograms)');
  const directUnifiedOff = renderCbcTemplate({
    layout: 'CLINICAL_UNIFIED',
    cbc: {},
    parsed: parseCbcData(CURRENT_3PART),
    priorCbcParsed: null,
    priorCbcDate: '',
    isFemale: true,
    specialFormFontSize: 13,
    customCellPadding: '4px 8px',
    textColor: '#0f172a',
    headerBgColor: '#005691',
    borderColor: '#cbd5e1',
    settings: { showManualCbcHistograms: false, primaryColor: '#005691' },
    generateHistogramSvg,
  });
  assert.ok(!directUnifiedOff.includes('<svg'), 'Direct renderCbcTemplate(CLINICAL_UNIFIED) must have 0 SVGs when showManualCbcHistograms=false');

  const unifiedWithHist = renderPrintBodyPages(
    buildPrintBodyParams({
      cbcRaw: CURRENT_5PART,
      cbcLayout: 'CLINICAL_UNIFIED',
      priorSamples: THREE_PRIOR_SAMPLES,
      extraSettings: { showManualCbcHistograms: true },
    })
  )[0];
  assert.ok(unifiedWithHist.includes('Neutrophils') && unifiedWithHist.includes('Monocytes') && unifiedWithHist.includes('Basophils'), 'CLINICAL_UNIFIED must render 5-Part diff when 5-part data exists');
  assert.ok(unifiedWithHist.includes('RBC Histogram') && unifiedWithHist.includes('PLT Histogram') && unifiedWithHist.includes('WBC Histogram'), 'CLINICAL_UNIFIED must render all 3 histograms when enabled');

  const unified80 = renderPrintBodyPages(buildPrintBodyParams({ cbcLayout: 'CLINICAL_UNIFIED', extraSettings: { specialFormLineSpacingPct: 80 } }))[0];
  const unified100 = renderPrintBodyPages(buildPrintBodyParams({ cbcLayout: 'CLINICAL_UNIFIED', extraSettings: { specialFormLineSpacingPct: 100 } }))[0];
  const unified150 = renderPrintBodyPages(buildPrintBodyParams({ cbcLayout: 'CLINICAL_UNIFIED', extraSettings: { specialFormLineSpacingPct: 150 } }))[0];
  assert.notStrictEqual(unified80, unified100, 'CLINICAL_UNIFIED 80% spacing must differ from 100%');
  assert.notStrictEqual(unified150, unified100, 'CLINICAL_UNIFIED 150% spacing must differ from 100%');
  console.log('  ✓ 4/7 CLINICAL_UNIFIED layout lock, 3-Part/5-Part adaptation, KPIs, AUD-38 & line spacing verified');

  // 5. BW_ARROWS / Monochrome laser mode renders pure black/white crisp history table
  const bwHtml = buildCbcPatientHistoryHtml(
    [{ parsed: parseCbcData(PRIOR_1_3PART), date: '2026-10-26' }],
    { settings: { printColorMode: 'BW_ARROWS', primaryColor: '#0284c7' }, isA5: false }
  );
  assert.ok(bwHtml.includes('border: 1px solid #000000'), 'BW_ARROWS history table must use solid black borders');
  assert.ok(!bwHtml.includes('#0284c7'), 'BW_ARROWS history table must not leak primary color');
  console.log('  ✓ 5/7 Monochrome / BW_ARROWS laser print compliance verified');

  // 6. Strict XSS escaping on priorCbcHistory dates & values
  const xssHtml = renderCbcTemplate({
    layout: 'CLINICAL_UNIFIED',
    cbc: {},
    parsed: parseCbcData(CURRENT_5PART),
    priorCbcParsed: null,
    priorCbcDate: '',
    priorCbcHistory: [
      {
        parsed: { ...parseCbcData(PRIOR_1_3PART), hgb: '<script>alert(1)</script>' },
        date: '2026-10-26<img src=x onerror=alert(2)>',
      },
    ],
    isFemale: true,
    specialFormFontSize: 13,
    customCellPadding: '4px 8px',
    textColor: '#0f172a',
    headerBgColor: '#005691',
    borderColor: '#cbd5e1',
    settings: { primaryColor: '#005691' },
    generateHistogramSvg,
  });
  assert.ok(!xssHtml.includes('<script>alert(1)</script>'), 'History cell values must be HTML-escaped');
  assert.ok(!xssHtml.includes('<img src=x onerror=alert(2)>'), 'History visit dates must be HTML-escaped');
  console.log('  ✓ 6/7 XSS escaping in Patient History strip verified');

  // 7. Live Designer Preview (/api/templates/preview simulationMode='cbc') renders history across all 6 layouts & toggles cleanly
  for (const layout of ALL_SIX_LAYOUTS) {
    const reqShow = new NextRequest('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'cbc',
        settings: {
          cbcLayoutTemplate: layout,
          showPreviousResults: true,
          showManualCbcHistograms: true,
          enableQrCode: false,
          showBarcode: false,
        },
      }),
    });
    const resShow = await postPreviewRoute(reqShow);
    assert.equal(resShow.status, 200);
    const dataShow = await resShow.json();
    assert.ok(String(dataShow.html).includes('data-cbc-patient-history="true"'), `Live preview for ${layout} must show history when showPreviousResults=true`);

    const reqHide = new NextRequest('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'cbc',
        settings: {
          cbcLayoutTemplate: layout,
          showPreviousResults: false,
          showManualCbcHistograms: false,
          enableQrCode: false,
          showBarcode: false,
        },
      }),
    });
    const resHide = await postPreviewRoute(reqHide);
    assert.equal(resHide.status, 200);
    const dataHide = await resHide.json();
    assert.ok(!String(dataHide.html).includes('data-cbc-patient-history="true"'), `Live preview for ${layout} must hide history when showPreviousResults=false`);
  }
  console.log('  ✓ 7/7 Live Designer Preview verified across all 6 CBC layouts (show & hide toggle)');

  console.log('🎉 ALL CBC PATIENT HISTORY & UNIFIED CLINICAL LAYOUT TESTS PASSED (7/7)!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
