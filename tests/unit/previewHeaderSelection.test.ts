import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ownsTempDir = !process.env.DATABASE_URL;
const tempDir = ownsTempDir
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-preview-header-'))
  : (process.env.LABRYO_DATA_DIR || os.tmpdir());

if (ownsTempDir) {
  const rootDir = path.resolve(__dirname, '..', '..');
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [rootDir] });
  const schemaPath = path.join(rootDir, 'apps', 'web', 'prisma', 'schema.prisma');
  const tempDb = path.join(tempDir, 'isolated.db');
  const pushUrl = prepareSqliteFixture(tempDb);
  const pushRes = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: rootDir,
      env: { ...process.env, DATABASE_URL: pushUrl },
      encoding: 'utf8',
      windowsHide: true,
    }
  );
  if (pushRes.status !== 0) {
    throw new Error(`Failed to bootstrap temp SQLite DB: ${pushRes.stdout || ''}\n${pushRes.stderr || ''}`);
  }
  process.env.LABRYO_DATA_DIR = tempDir;
  process.env.DATABASE_URL = `${pushUrl}?connection_limit=1&busy_timeout=5000`;
}

async function run() {
  console.log('🧪 Running Preview & Blank Header Selection Tests...');

  const { initDbWAL } = await import('../../apps/web/src/lib/prisma');
  await initDbWAL();
  const { POST: postPreviewRoute } = await import('../../apps/web/src/app/api/templates/preview/route');
  const { GET: getBlankRoute } = await import('../../apps/web/src/app/api/templates/blank/print/route');

  const baseSettings = {
    labName: 'مختبر الشفاء التخصصي',
    labSubtitle: 'فحوصات سريرية دقيقة',
    address: 'بغداد - الكرادة',
    phone: '07701234567',
    showLabName: true,
    showLabSubtitle: true,
    showContactInfo: true,
    showDoctorInfo: true,
    useLetterheadBackground: false,
    customLetterheadUrl: '',
    enableWatermark: false,
    watermarkEnabled: false,
  };

  // 1. Even if legacy letterheadMode === 'PREPRINTED' is present while headerMode === 'DIGITAL',
  //    preview MUST render the digital header & lab name (not preprinted-codes-strip).
  const resPrism = await postPreviewRoute(
    new Request('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'normal',
        settings: {
          ...baseSettings,
          headerMode: 'DIGITAL',
          letterheadMode: 'PREPRINTED',
          headerStyle: 'prism_wave',
          reportTemplate: 'PRISM_WAVE',
        },
      }),
    }) as any
  );
  assert.strictEqual(resPrism.status, 200);
  const prismData = await resPrism.json();
  assert.ok(prismData.html.includes('مختبر الشفاء التخصصي'), 'Digital preview must display labName');
  assert.ok(!prismData.html.includes('preprinted-codes-strip'), 'Digital preview must NOT render preprinted-codes-strip');

  // 2. Switching to another header style (navy_gold_prestige) must change the rendered header markup
  const resNavy = await postPreviewRoute(
    new Request('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'normal',
        settings: {
          ...baseSettings,
          headerMode: 'DIGITAL',
          letterheadMode: 'PREPRINTED',
          headerStyle: 'navy_gold_prestige',
          reportTemplate: 'NAVY_GOLD_PRESTIGE',
        },
      }),
    }) as any
  );
  assert.strictEqual(resNavy.status, 200);
  const navyData = await resNavy.json();
  assert.ok(navyData.html.includes('مختبر الشفاء التخصصي'), 'Navy header preview must display labName');
  assert.ok(!navyData.html.includes('preprinted-codes-strip'), 'Navy header preview must NOT render preprinted-codes-strip');
  assert.notStrictEqual(prismData.html, navyData.html, 'Switching headerStyle must produce distinct header HTML');

  // 3. Explicit headerMode === 'PREPRINTED' still suppresses digital header & shows preprinted-codes-strip
  const resPreprinted = await postPreviewRoute(
    new Request('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'normal',
        settings: {
          ...baseSettings,
          headerMode: 'PREPRINTED',
          letterheadMode: 'PREPRINTED',
          headerStyle: 'prism_wave',
          reportTemplate: 'PRISM_WAVE',
          showBarcode: true,
          enableQrCode: true,
        },
      }),
    }) as any
  );
  assert.strictEqual(resPreprinted.status, 200);
  const preprintedData = await resPreprinted.json();
  assert.ok(preprintedData.html.includes('preprinted-codes-strip'), 'Explicit PREPRINTED mode must render preprinted-codes-strip');
  assert.ok(!preprintedData.html.includes('مختبر الشفاء التخصصي'), 'Explicit PREPRINTED mode must hide digital labName');

  // 4. Blank print route with default DIGITAL mode renders digital header
  const blankRes = await getBlankRoute(
    new Request('http://127.0.0.1:8080/api/templates/blank/print?mode=sample&headerStyle=prism_wave') as any
  );
  assert.strictEqual(blankRes.status, 200);
  const blankHtml = await blankRes.text();
  assert.ok(!blankHtml.includes('preprinted-codes-strip'), 'Blank print in DIGITAL mode must NOT force preprinted-codes-strip');

  // 5. All 17 newly added curated header styles render distinct DIGITAL headers in preview (A4 & A5)
  const newStyleIds = [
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
  ];
  const seenHtmls = new Set<string>();
  for (const styleId of newStyleIds) {
    for (const paperSize of ['A4', 'A5'] as const) {
      const res = await postPreviewRoute(
        new Request('http://127.0.0.1:8080/api/templates/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            simulationMode: 'normal',
            settings: {
              ...baseSettings,
              paperSize,
              headerMode: 'DIGITAL',
              letterheadMode: 'DIGITAL_BACKGROUND',
              headerStyle: styleId,
              showBarcode: true,
              barcodePosition: 'HEADER',
              enableQrCode: true,
              qrCodePosition: 'HEADER',
              supervisors: [
                { name: 'د. سيف الدين العبيدي', title: 'استشاري التحليلات المرضية' },
                { name: 'د. مريم الكعبي', title: 'أخصائية الأحياء المجهرية' },
              ],
            },
          }),
        }) as any
      );
      assert.strictEqual(res.status, 200, `${styleId} (${paperSize}) preview must return 200`);
      const payload = await res.json();
      assert.ok(payload.html.includes('مختبر الشفاء التخصصي'), `${styleId} (${paperSize}) must include labName`);
      assert.ok(payload.html.includes('د. سيف الدين العبيدي'), `${styleId} (${paperSize}) must include supervisor 1`);
      assert.ok(payload.html.includes('د. مريم الكعبي'), `${styleId} (${paperSize}) must include supervisor 2`);
      assert.ok(payload.html.includes('barcode-1d-block'), `${styleId} (${paperSize}) must include header barcode`);
      if (paperSize === 'A4') {
        assert.ok(!seenHtmls.has(payload.html), `${styleId} must produce unique preview HTML`);
        seenHtmls.add(payload.html);
      }
    }
  }

  console.log('✅ Preview & Blank Header Selection Tests passed!');
}

run()
  .catch((err) => {
    console.error('❌ Test failed:', err);
    process.exit(1);
  })
  .finally(() => {
    if (ownsTempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignore Windows SQLite file lock on temp dir cleanup
      }
    }
  });
