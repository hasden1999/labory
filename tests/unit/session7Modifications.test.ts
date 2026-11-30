import assert from 'node:assert';
import {
  evaluateQualitativeResult,
  formatAntibodySubtestName,
  getAntibodySubfields,
  getQualitativeOptionsForTest,
  hasStructuredAntibodySubfields,
  parseAntibodySubfieldValues,
  serializeAntibodySubfieldValues,
} from '../../apps/web/src/lib/qualitativeResultOptions';
import {
  HEADER_STYLE_TO_TEMPLATE_MAP,
  REPORT_HEADER_OPTIONS,
  TEMPLATE_TO_HEADER_STYLE_MAP,
} from '../../packages/domain/src/reportTemplates';
import {
  buildReportQrPayload,
  generateRealCode128Svg,
  generateRealQrSvg,
} from '../../apps/web/src/lib/barcodeQr';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/index';

console.log('🧪 Starting Session 7-Point Verification Unit Tests...');

// 1. Combined IgG / IgM / NS1 Antibody Subfields Separation (Point 1)
{
  for (const code of ['DENGUE-IGM', 'BRUC-IGM', 'TYPHI-IGM', 'TYPH-RAPID', 'CHLAM-IGG', 'CPN', 'MYCO-PN', 'FTA-ABS']) {
    const t = INITIAL_TESTS_CATALOG.find((x) => x.code === code);
    assert.ok(t, `Catalog must include ${code}`);
    const subfields = getAntibodySubfields(t);
    assert.deepStrictEqual(subfields, ['IgG', 'IgM'], `${code} must split into IgG & IgM subfields`);
    const opts = getQualitativeOptionsForTest(t);
    assert.ok(Array.isArray(opts) && opts.includes('Positive') && opts.includes('Negative'), `${code} must have serology options`);
  }

  const denguePanel = INITIAL_TESTS_CATALOG.find((x) => x.code === 'DENGUE');
  if (denguePanel) {
    assert.deepStrictEqual(getAntibodySubfields(denguePanel), ['NS1 Ag', 'IgG', 'IgM']);
  }

  const singleTest = INITIAL_TESTS_CATALOG.find((x) => x.code === 'RUBIGG');
  if (singleTest) {
    assert.strictEqual(getAntibodySubfields(singleTest), null, 'Single-fraction IgG test must NOT split into dual inputs');
  }

  // Round-trip serialization & independent evaluation
  const serialized = serializeAntibodySubfieldValues({ IgG: 'Negative', IgM: 'Positive' }, ['IgG', 'IgM']);
  assert.strictEqual(serialized, 'IgG: Negative | IgM: Positive');
  assert.strictEqual(hasStructuredAntibodySubfields(serialized, ['IgG', 'IgM']), true);
  assert.deepStrictEqual(parseAntibodySubfieldValues(serialized, ['IgG', 'IgM']), {
    IgG: 'Negative',
    IgM: 'Positive',
  });

  const brucTest = INITIAL_TESTS_CATALOG.find((x) => x.code === 'BRUC-IGM')!;
  const evalMixed = evaluateQualitativeResult(serialized, brucTest);
  assert.ok(evalMixed && evalMixed.isAbnormal === true, 'IgG: Negative | IgM: Positive must flag abnormal');
  assert.strictEqual(
    evaluateQualitativeResult('Positive', { name: 'Brucella IgG' })?.isAbnormal,
    true
  );
  assert.strictEqual(
    evaluateQualitativeResult('Negative', { name: 'Brucella IgM' })?.isAbnormal,
    false
  );
  assert.strictEqual(
    evaluateQualitativeResult(serializeAntibodySubfieldValues({ IgG: 'Negative', IgM: 'Negative' }, ['IgG', 'IgM']), brucTest)?.isAbnormal,
    false
  );

  // Clean display label formatting for printed report rows
  assert.strictEqual(formatAntibodySubtestName('Brucella Antibodies (IgG/IgM)', 'IgG'), 'Brucella Antibodies - IgG');
  assert.strictEqual(formatAntibodySubtestName('Dengue Virus Antibodies (IgG / IgM)', 'IgM'), 'Dengue Virus Antibodies - IgM');

  console.log('✅ 1. IgG / IgM independent subfield parsing, serialization, evaluation & naming passed.');
}

// 2. Curated Form Templates (27 Classic + 12 Architectural = 39) & Legacy Remap Compatibility (Point 4)
{
  assert.strictEqual(REPORT_HEADER_OPTIONS.length, 39, 'Curated picker must contain exactly 39 distinct form designs (27 classic + 12 architectural)');
  const ids = REPORT_HEADER_OPTIONS.map((o) => o.id);
  for (const requiredId of [
    'prism_wave',
    'diagonal_studio',
    'split_capsules',
    'navy_gold_prestige',
    'ribbon_side_crest',
    'bilingual_modern_banner',
    'luminous_rings',
    'compact_colorful_a5',
    'default',
    'minimal_pure',
    'vertical_bookmark_tab',
    'bauhaus_mosaic_tiles',
    'pulse_wave_diagnostic',
    'smart_pass_ticket',
    'cover_overlap_stage',
    'corner_quadrant_arch',
    'pill_stadium_banner',
    'shield_bridge_dock',
    'suspended_wave_orb',
    'intertwined_s_ribbons',
    'orbital_ring_capsule',
    'sculpted_notch_pocket',
    'layered_fan_cards',
    'wraparound_corner_pill',
    'crown_bridge_medallion',
    'teardrop_flow_header',
    'aurora_floating_dock_pro',
  ]) {
    assert.ok(ids.includes(requiredId), `REPORT_HEADER_OPTIONS must include ${requiredId}`);
    const tpl = HEADER_STYLE_TO_TEMPLATE_MAP[requiredId];
    assert.ok(tpl, `${requiredId} must map to a backend template enum`);
    assert.strictEqual(TEMPLATE_TO_HEADER_STYLE_MAP[tpl], requiredId, `Reverse mapping for ${tpl} must point to ${requiredId}`);
  }
  // Backward compatibility for legacy stored styles
  assert.strictEqual(HEADER_STYLE_TO_TEMPLATE_MAP['aurora_wave'], 'PRISM_WAVE');
  assert.strictEqual(HEADER_STYLE_TO_TEMPLATE_MAP['gold_frame'], 'NAVY_GOLD_PRESTIGE');
  console.log('✅ 2. Curated 27 form templates & backward-compatible legacy remaps passed.');
}

// 3. Real QR Code & Code-128 Barcode Engine (Point 7)
{
  const offlinePayload = buildReportQrPayload({
    mode: 'OFFLINE_CARD',
    sample: { id: 'smp-1', sampleNumber: 'S-2026-0091', collectionTime: '2026-11-15T10:00:00Z' },
    patient: { name: 'Ahmed Ali', ageYears: 34, gender: 'MALE', phone: '07701234567' },
    tests: [
      { test: { name: 'Fasting Blood Sugar', unit: 'mg/dL' }, resultValue: '92', isAbnormal: false },
      { test: { name: 'Brucella IgG/IgM', unit: '' }, resultValue: 'IgG: Negative | IgM: Positive', isAbnormal: true },
    ],
    settings: { labName: 'مختبر الشفاء التخصصي', phone: '07700000000' },
  });
  assert.ok(offlinePayload.includes('S-2026-0091') && offlinePayload.includes('Ahmed Ali'));
  assert.ok(offlinePayload.includes('Fasting Blood Sugar: 92'));

  const qrSvg = generateRealQrSvg(offlinePayload, 84, '#0f172a');
  assert.ok(qrSvg.startsWith('<svg ') && qrSvg.includes('viewBox="0 0') && (qrSvg.includes('<path ') || qrSvg.includes('<rect ')), 'generateRealQrSvg must produce a real SVG QR matrix');

  const code128Svg = generateRealCode128Svg('S-2026-0091', 30);
  const code128Svg2 = generateRealCode128Svg('S-2026-0092', 30);
  assert.ok(
    code128Svg.startsWith('<svg ') &&
      code128Svg.includes('viewBox="0 0') &&
      code128Svg.includes('<rect ') &&
      code128Svg !== code128Svg2,
    'generateRealCode128Svg must produce real distinct Code-128B bars'
  );

  const whatsappPayload = buildReportQrPayload({
    mode: 'WHATSAPP_LINK',
    sample: { id: 'smp-1', sampleNumber: 'S-2026-0091' },
    patient: { name: 'Ahmed Ali' },
    settings: { labName: 'Labryo Lab', whatsappNumber: '07701112233' },
  });
  assert.ok(whatsappPayload.startsWith('https://wa.me/9647701112233?text='), `Expected Iraqi WhatsApp URL, got ${whatsappPayload}`);

  const verifyPayload = buildReportQrPayload({
    mode: 'VERIFY_URL',
    sample: { id: 'smp-1', sampleNumber: 'S-2026-0091' },
    baseUrl: 'http://labryo.local:8080',
  });
  assert.strictEqual(verifyPayload, 'http://labryo.local:8080/verify/smp-1');

  console.log('✅ 3. Real QR Code & Code-128B barcode generation & payload modes passed.');
}

console.log('🎉 ALL Session 7-Point Verification Tests PASSED!\n');
