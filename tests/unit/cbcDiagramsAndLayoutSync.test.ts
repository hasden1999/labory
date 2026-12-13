import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildIllustrativeCbcHistograms,
  parseCbcData,
  renderCbcTemplate,
} from '../../apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates';
import { generateHistogramSvg } from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';
import { POST as postPreviewRoute } from '../../apps/web/src/app/api/templates/preview/route';
import { NextRequest } from 'next/server';

async function main() {
  console.log('🧪 Running CBC Optional Manual Histograms, Layout Sync & Live Preview Tests...');

  const sampleCbcRaw = [
    '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
    'DEVICE: MINDRAY_3PART',
    'ERYTHROID: RBC: 4.22 10^6/uL | HGB: 10.6 g/dL | HCT: 27.1 % | MCV: 64.1 fL | MCH: 25.1 pg | MCHC: 39.1 g/dL | RDW: 13.0 % | RDW-SD: 42.1 fL',
    'PLATELETS: PLT: 241 10^3/uL | MPV: 7.6 fL | PDW: 13.5 % | PCT: 0.18 %',
    'LEUKOCYTES: Total WBC: 7.5 10^3/uL',
    'DIFFERENTIAL_3PART: GRA%: 66.9 % | GRA#: 5.1 10^3/uL | LYM%: 28.3 % | LYM#: 2.1 10^3/uL | MID%: 4.8 % | MID#: 0.3 10^3/uL',
  ].join('\n');
  const parsed = parseCbcData(sampleCbcRaw);
  const layouts = ['SWELAB_3PART', 'MINDRAY_3PART', 'MINDRAY_5PART', 'SYSMEX_3PART', 'CLASSIC_5PART'] as const;

  // 1. AUD-38 default safety: OFF by default -> zero fabricated SVGs across all 5 layouts
  for (const layout of layouts) {
    const htmlOff = renderCbcTemplate({
      layout,
      cbc: {},
      parsed,
      priorCbcParsed: null,
      priorCbcDate: '',
      isFemale: false,
      specialFormFontSize: 12,
      customCellPadding: '4px',
      textColor: '#0f172a',
      headerBgColor: '#0f172a',
      borderColor: '#cbd5e1',
      settings: { showManualCbcHistograms: false },
      generateHistogramSvg,
    });
    assert.ok(!htmlOff.includes('<svg'), `${layout}: must NOT render histogram SVGs when showManualCbcHistograms=false`);
  }
  console.log('  ✓ 1/5 AUD-38 default OFF safety verified across all 5 CBC layouts');

  // 2. Opt-in manual illustrative histograms: ON -> renders WBC/RBC/PLT SVGs across all 5 layouts
  for (const layout of layouts) {
    const htmlOn = renderCbcTemplate({
      layout,
      cbc: {},
      parsed,
      priorCbcParsed: null,
      priorCbcDate: '',
      isFemale: false,
      specialFormFontSize: 12,
      customCellPadding: '4px',
      textColor: '#0f172a',
      headerBgColor: '#0f172a',
      borderColor: '#cbd5e1',
      settings: { showManualCbcHistograms: true },
      generateHistogramSvg,
    });
    assert.ok(htmlOn.includes('<svg'), `${layout}: MUST render illustrative histogram SVGs when showManualCbcHistograms=true`);
    assert.ok(htmlOn.includes('WBC Histogram'), `${layout}: missing WBC Histogram`);
    assert.ok(htmlOn.includes('RBC Histogram'), `${layout}: missing RBC Histogram`);
    assert.ok(htmlOn.includes('PLT Histogram'), `${layout}: missing PLT Histogram`);
  }
  console.log('  ✓ 2/5 Opt-in illustrative histograms verified across all 5 CBC layouts');

  // 3. Clinical parameter responsiveness + real analyzer precedence
  const microHist = buildIllustrativeCbcHistograms(parseCbcData('ERYTHROID: RBC: 4.2 | MCV: 64.1 | RDW: 13.0\nLEUKOCYTES: Total WBC: 7.5\nPLATELETS: PLT: 241 | MPV: 7.6'));
  const normoHist = buildIllustrativeCbcHistograms(parseCbcData('ERYTHROID: RBC: 4.9 | MCV: 90.0 | RDW: 13.0\nLEUKOCYTES: Total WBC: 7.5\nPLATELETS: PLT: 241 | MPV: 9.2'));
  const macroHist = buildIllustrativeCbcHistograms(parseCbcData('ERYTHROID: RBC: 3.8 | MCV: 112.0 | RDW: 16.0\nLEUKOCYTES: Total WBC: 7.5\nPLATELETS: PLT: 241 | MPV: 11.4'));
  assert.ok(microHist?.rbc && normoHist?.rbc && macroHist?.rbc, 'RBC illustrative curves must be generated');
  const peakIdx = (arr: number[]) => arr.indexOf(Math.max(...arr));
  assert.ok(peakIdx(microHist!.rbc!) < peakIdx(normoHist!.rbc!), 'Microcytic MCV=64.1 must shift RBC peak left of MCV=90');
  assert.ok(peakIdx(normoHist!.rbc!) < peakIdx(macroHist!.rbc!), 'Macrocytic MCV=112 must shift RBC peak right of MCV=90');

  // Real analyzer curve must take strict precedence over illustrative curve
  const realCurve = [0, 5, 99, 5, 0, 0, 0, 0, 0, 0];
  const htmlWithReal = renderCbcTemplate({
    layout: 'MINDRAY_3PART',
    cbc: {},
    parsed,
    priorCbcParsed: null,
    priorCbcDate: '',
    isFemale: false,
    specialFormFontSize: 12,
    customCellPadding: '4px',
    textColor: '#0f172a',
    headerBgColor: '#0f172a',
    borderColor: '#cbd5e1',
    settings: { showManualCbcHistograms: true },
    generateHistogramSvg,
    histograms: { wbc: realCurve },
  });
  assert.ok(htmlWithReal.includes('WBC Histogram'), 'Real WBC histogram must render');
  assert.ok(!htmlWithReal.includes('RBC Histogram'), 'When real analyzer histogram object exists, do not mix synthetic RBC curve');
  console.log('  ✓ 3/5 Parameter-adaptive RBC/WBC/PLT curves & real-analyzer precedence verified');

  // 4. Live CBC Preview (/api/templates/preview with simulationMode='cbc') renders real CBC layouts & switches per template
  const layoutMarkers: Record<(typeof layouts)[number], string> = {
    SWELAB_3PART: 'SWELAB ALFA / LUMI 3-PART',
    MINDRAY_3PART: 'MINDRAY AUTO HEMATOLOGY ANALYZER REPORT',
    MINDRAY_5PART: 'MINDRAY 5-PART AUTO HEMATOLOGY ANALYZER REPORT',
    SYSMEX_3PART: 'SYSMEX AUTOMATED HEMATOLOGY ANALYZER REPORT',
    CLASSIC_5PART: 'COMPLETE BLOOD COUNT (CBC) &amp; 5-PART DIFFERENTIAL',
  };

  for (const layout of layouts) {
    const reqOff = new NextRequest('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'cbc',
        settings: { cbcLayoutTemplate: layout, showManualCbcHistograms: false, enableQrCode: false, showBarcode: false },
      }),
    });
    const resOff = await postPreviewRoute(reqOff);
    assert.equal(resOff.status, 200, `Preview OFF failed for ${layout}`);
    const bodyOff = await resOff.json();
    assert.ok(!String(bodyOff.html).includes('No tests recorded for this sample'), `Preview for ${layout} must NOT be empty`);
    assert.ok(String(bodyOff.html).includes(layoutMarkers[layout]), `Preview for ${layout} missing expected marker`);
    assert.ok(!String(bodyOff.html).includes('data-cbc-histograms="true"'), `Preview OFF for ${layout} must NOT show histogram strip`);
    assert.ok(!String(bodyOff.html).includes('data-histogram-channel="wbc"'), `Preview OFF for ${layout} must NOT show WBC histogram channel`);

    const reqOn = new NextRequest('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'cbc',
        settings: { cbcLayoutTemplate: layout, showManualCbcHistograms: true, enableQrCode: false, showBarcode: false },
      }),
    });
    const resOn = await postPreviewRoute(reqOn);
    assert.equal(resOn.status, 200, `Preview ON failed for ${layout}`);
    const bodyOn = await resOn.json();
    assert.ok(String(bodyOn.html).includes(layoutMarkers[layout]), `Preview ON for ${layout} missing expected marker`);
    assert.ok(String(bodyOn.html).includes('data-cbc-histograms="true"'), `Preview ON for ${layout} must show histogram strip`);
    assert.ok(String(bodyOn.html).includes('data-histogram-channel="wbc"'), `Preview ON for ${layout} must show WBC histogram channel`);
  }
  console.log('  ✓ 4/5 Live CBC preview renders & switches cleanly across all 5 layouts (ON & OFF)');

  // 5. Device dropdown in CbcModal syncs cbcLayoutTemplate via saveLastSelectedCbcDevice
  const cbcConfigSrc = fs.readFileSync(
    path.join(process.cwd(), 'apps/web/src/lib/cbcDeviceConfig.ts'),
    'utf8'
  );
  assert.ok(
    cbcConfigSrc.includes('DEVICE_TO_CBC_LAYOUT_MAP') &&
      cbcConfigSrc.includes('cbcLayoutTemplate: syncedLayout'),
    'saveLastSelectedCbcDevice must sync cbcLayoutTemplate with selected CBC analyzer device'
  );
  const designerStep4Src = fs.readFileSync(
    path.join(process.cwd(), 'apps/web/src/components/workspace/designer/Step4SecurityReports.tsx'),
    'utf8'
  );
  assert.ok(
    designerStep4Src.includes('showManualCbcHistograms'),
    'Step4SecurityReports must expose showManualCbcHistograms toggle'
  );
  console.log('  ✓ 5/5 CbcModal device->layout sync & PaperDesignerV2 toggle wiring verified');

  console.log('✅ All CBC Diagrams & Layout Sync Tests PASSED (5/5)!');
}

main().catch((err) => {
  console.error('❌ cbcDiagramsAndLayoutSync.test.ts failed:', err);
  process.exit(1);
});
