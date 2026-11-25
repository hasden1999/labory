import assert from 'node:assert';
import {
  resolveCbcDemographicBracket,
  getPatientCbcDemographicRanges,
  DEFAULT_CBC_DEMOGRAPHIC_MATRIX,
} from '../../packages/domain/src/cbcDemographicRanges';
import { getPatientDeviceCbcFields } from '../../apps/web/src/lib/cbcDeviceConfig';
import {
  parseCbcData,
  renderCbcTemplate,
} from '../../apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates';

function runTests() {
  console.log('🧪 Testing CBC General (All Ages & Genders) Reference Ranges End-to-End...');

  const sampleRawCbc = [
    '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
    'DEVICE: MINDRAY_5PART',
    'ERYTHROID: RBC: 4.30 10^6/uL | HGB: 12.2 g/dL | HCT: 38.0 % | MCV: 88.0 fL | MCH: 28.4 pg | MCHC: 32.1 g/dL | RDW: 13.0 %',
    'PLATELETS: PLT: 240 10^3/uL | MPV: 9.2 fL | PDW: 12.5 % | PCT: 0.22 %',
    'LEUKOCYTES: Total WBC: 7.4 10^3/uL',
    'DIFFERENTIAL_3PART: GRA%: 60.0 % | GRA#: 4.44 10^3/uL | LYM%: 32.0 % | LYM#: 2.37 10^3/uL | MID%: 8.0 % | MID#: 0.59 10^3/uL',
    'DIFFERENTIAL: Neut: 60.0% | Lymph: 32.0% | Mono: 5.0% | Eos: 2.5% | Baso: 0.5% (Sum: 100%)',
    'DIFFERENTIAL_ABS: Neut#: 4.44 | Lymph#: 2.37 | Mono#: 0.37 | Eos#: 0.19 | Baso#: 0.04',
  ].join('\n');

  const parsed = parseCbcData(sampleRawCbc);

  const newborn = { name: 'Newborn Test', ageDays: 8, gender: 'MALE' };
  const infant = { name: 'Infant Test', ageMonths: 6, gender: 'FEMALE' };
  const adultFemale = { name: 'Adult Female Test', ageYears: 27, gender: 'FEMALE' };
  const adultMale = { name: 'Adult Male Test', ageYears: 45, gender: 'MALE' };

  const customMatrix = {
    NEWBORN: { hgb: { min: 15.0, max: 23.0 }, wbc: { min: 9.5, max: 29.0 } },
    ADULT_FEMALE: { hgb: { min: 12.0, max: 15.5 } },
    ADULT_MALE: { hgb: { min: 13.5, max: 18.0 } },
    GENERAL: {
      hgb: { min: 11.1, max: 17.9 },
      wbc: { min: 4.2, max: 10.8 },
      plt: { min: 145, max: 445 },
    },
  };

  // 1. Domain & device-field resolution ignores patient age/gender in GENERAL mode
  for (const patient of [newborn, infant, adultFemale, adultMale]) {
    assert.strictEqual(resolveCbcDemographicBracket(patient, 'GENERAL'), 'GENERAL');
    const fields = getPatientDeviceCbcFields('MINDRAY_5PART', patient, customMatrix, 'GENERAL');
    const hgbField = fields.find((f) => f.key === 'hgb');
    const wbcField = fields.find((f) => f.key === 'wbc');
    const rbcField = fields.find((f) => f.key === 'rbc');

    assert.strictEqual(hgbField?.refMin, 11.1);
    assert.strictEqual(hgbField?.refMax, 17.9);
    assert.strictEqual(wbcField?.refMin, 4.2);
    assert.strictEqual(wbcField?.refMax, 10.8);
    // Non-customized field falls back to DEFAULT_CBC_DEMOGRAPHIC_MATRIX.GENERAL
    assert.strictEqual(rbcField?.refMin, DEFAULT_CBC_DEMOGRAPHIC_MATRIX.GENERAL.rbc.min);
    assert.strictEqual(rbcField?.refMax, DEFAULT_CBC_DEMOGRAPHIC_MATRIX.GENERAL.rbc.max);
  }
  console.log('  ✓ getPatientDeviceCbcFields ignores age/gender in GENERAL mode');

  // 2. Switching back to DEMOGRAPHIC restores age/gender differentiation
  const maleFields = getPatientDeviceCbcFields('MINDRAY_5PART', adultMale, customMatrix, 'DEMOGRAPHIC');
  const femaleFields = getPatientDeviceCbcFields('MINDRAY_5PART', adultFemale, customMatrix, 'DEMOGRAPHIC');
  const newbornFields = getPatientDeviceCbcFields('MINDRAY_5PART', newborn, customMatrix, 'DEMOGRAPHIC');

  assert.strictEqual(maleFields.find((f) => f.key === 'hgb')?.refMin, 13.5);
  assert.strictEqual(femaleFields.find((f) => f.key === 'hgb')?.refMin, 12.0);
  assert.strictEqual(newbornFields.find((f) => f.key === 'hgb')?.refMin, 15.0);
  console.log('  ✓ DEMOGRAPHIC mode retains distinct per-bracket ranges');

  // 3. Printed CBC templates obey GENERAL mode across all layouts regardless of patient age/gender
  const layouts = [
    'CLASSIC_5PART',
    'SWELAB_3PART',
    'MINDRAY_3PART',
    'MINDRAY_5PART',
    'SYSMEX_3PART',
    'WITH_HISTOGRAMS',
    'COMPACT_GRID',
    'DUAL_COLUMN',
    'PEDIATRIC_CARDS',
    'CLINICAL_MINIMAL',
    'REFERENCE_BANDS',
    'FLAG_FOCUS',
    'FULL_DIFFERENTIAL',
  ];

  for (const layout of layouts) {
    const renderFor = (patient: any, isFemale: boolean, rangeMode: 'GENERAL' | 'DEMOGRAPHIC') =>
      renderCbcTemplate({
        layout,
        cbc: { resultValue: sampleRawCbc },
        parsed,
        priorCbcParsed: null,
        priorCbcDate: '',
        isFemale,
        specialFormFontSize: 12,
        customCellPadding: '4px 8px',
        textColor: '#0f172a',
        headerBgColor: '#0284c7',
        borderColor: '#cbd5e1',
        settings: {
          cbcRangeMode: rangeMode,
          cbcDemographicMatrix: customMatrix,
        },
        generateHistogramSvg: () => '<svg></svg>',
        sample: { sampleNumber: 101, patient },
        patient,
      });

    const htmlNewbornGen = renderFor(newborn, false, 'GENERAL');
    const htmlFemaleGen = renderFor(adultFemale, true, 'GENERAL');
    const htmlMaleGen = renderFor(adultMale, false, 'GENERAL');

    // Custom GENERAL HGB (11.1 - 17.9), WBC (4.2 - 10.8), PLT (145 - 445) must appear identically for every patient
    for (const html of [htmlNewbornGen, htmlFemaleGen, htmlMaleGen]) {
      assert.ok(html.includes('11.1 - 17.9'), `[${layout}] Expected GENERAL HGB range 11.1 - 17.9`);
      assert.ok(html.includes('4.2 - 10.8'), `[${layout}] Expected GENERAL WBC range 4.2 - 10.8`);
      assert.ok(html.includes('145 - 445'), `[${layout}] Expected GENERAL PLT range 145 - 445`);
      // Must NOT bleed newborn (15 - 23) or adult male (13.5 - 18) ranges
      assert.ok(!html.includes('15 - 23'), `[${layout}] Unexpected NEWBORN range leaked into GENERAL mode`);
      assert.ok(!html.includes('13.5 - 18'), `[${layout}] Unexpected ADULT_MALE range leaked into GENERAL mode`);
    }

    if (layout === 'CLASSIC_5PART') {
      assert.ok(htmlNewbornGen.includes('REF: GENERAL (ALL AGES)'), 'Expected GENERAL header badge in CLASSIC_5PART');
      // Verify default DEMOGRAPHIC mode still renders demographic bracket header & male range
      const htmlMaleDemo = renderFor(adultMale, false, 'DEMOGRAPHIC');
      assert.ok(htmlMaleDemo.includes('REF: ADULT MALES'), 'Expected ADULT MALES badge in DEMOGRAPHIC mode');
      assert.ok(htmlMaleDemo.includes('13.5 - 18'), 'Expected ADULT_MALE custom HGB range in DEMOGRAPHIC mode');
    }
  }
  console.log(`  ✓ All ${layouts.length} CBC print layouts verified in GENERAL and DEMOGRAPHIC modes`);

  // 4. Confirm patient range helper exposes isGeneralMode flag
  const genRes = getPatientCbcDemographicRanges(infant, customMatrix, 'GENERAL');
  assert.strictEqual(genRes.isGeneralMode, true);
  assert.strictEqual(genRes.bracketId, 'GENERAL');

  console.log('✅ ALL CBC GENERAL REFERENCE RANGE TESTS PASSED!');
}

runTests();
