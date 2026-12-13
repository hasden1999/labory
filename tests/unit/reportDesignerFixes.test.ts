import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { REPORT_HEADER_OPTIONS } from '@lab/domain';
import {
  renderPrintHeader,
  sanitizeReportLicense,
  resolveEffectiveWatermarkConfig,
  renderReportWatermarkLayer,
  getReportWatermarkCss,
  HEADER_STYLE_TO_TEMPLATE_MAP,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintHeader';
import { POST as postPreviewRoute } from '../../apps/web/src/app/api/templates/preview/route';
import { GET as getBlankRoute } from '../../apps/web/src/app/api/templates/blank/print/route';
import { getSettingsSql, updateSettingsSql } from '../../apps/web/src/lib/repos';
import { getSharedBrowser, closeSharedBrowser } from '../../apps/web/src/lib/puppeteerLauncher';

function buildSolidPngDataUrl(width: number, height: number, r: number, g: number, b: number, a = 255): string {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Buffer): Buffer => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rowLen = 1 + width * 4;
  const raw = Buffer.alloc(rowLen * height);
  for (let y = 0; y < height; y++) {
    const base = y * rowLen;
    raw[base] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const px = base + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }
  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const png = Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('IDAT', idat), makeChunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

// Valid Magic-Byte PNG data URIs (AUD-50 prohibits SVG uploads for XSS safety)
const TEST_LOGO_DATA_URL = buildSolidPngDataUrl(160, 80, 2, 132, 199, 255);
const TEST_WATERMARK_DATA_URL = buildSolidPngDataUrl(240, 240, 14, 165, 233, 255);

async function callPreviewHtml(settings: Record<string, any>, simulationMode = 'normal'): Promise<string> {
  const res = await postPreviewRoute(
    new Request('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulationMode, settings }),
    }) as any
  );
  assert.strictEqual(res.status, 200, `Preview API failed with status ${res.status}`);
  const data = await res.json();
  assert.ok(typeof data.html === 'string' && data.html.length > 200, 'Preview HTML must be non-empty');
  return data.html;
}

async function run() {
  console.log('🧪 Running Comprehensive Report Designer Fixes Verification Suite...');

  // =========================================================================
  // 1. ISSUE #1: Clean Supervisor Header & Zero English/License/Date Noise
  // =========================================================================
  console.log('▶ 1. Verifying supervisor header cleanup & placeholder license stripping...');

  assert.strictEqual(sanitizeReportLicense('MOH-IQ-2026-8842'), '');
  assert.strictEqual(sanitizeReportLicense('moh-iq-2026-8842'), '');
  assert.strictEqual(sanitizeReportLicense('MOH-2026'), '');
  assert.strictEqual(sanitizeReportLicense(''), '');
  assert.strictEqual(sanitizeReportLicense('MOH-BAGHDAD-771'), 'MOH-BAGHDAD-771');

  const cleanSupervisors = [
    { name: 'د. علي حسن', title: '' },
    { name: 'د. سارة كريم', title: '' },
  ];

  const allTemplatesToCheck = [
    ...REPORT_HEADER_OPTIONS.map((o) => ({ styleId: o.id, template: o.template })),
    { styleId: 'mayo_executive', template: 'MAYO_EXECUTIVE' },
    { styleId: 'academic_hospital', template: 'ACADEMIC_HOSPITAL' },
    { styleId: 'bilingual_wings', template: 'BILINGUAL_WINGS' },
    { styleId: 'black_white', template: 'BLACK_WHITE' },
    { styleId: 'modern', template: 'MODERN' },
    { styleId: 'executive', template: 'EXECUTIVE' },
    { styleId: 'royal_classic', template: 'ROYAL_CLASSIC' },
  ];

  for (const { styleId, template } of allTemplatesToCheck) {
    const html = renderPrintHeader({
      settings: {
        headerStyle: styleId,
        reportTemplate: template,
        headerMode: 'DIGITAL',
        labLicense: 'MOH-IQ-2026-8842',
        doctorLicense: 'MOH-2026',
        supervisors: cleanSupervisors,
        showBarcode: false,
        enableQrCode: false,
        logoUrl: TEST_LOGO_DATA_URL,
      },
      safeLabName: 'مختبر النور التخصصي',
      safeLabSubtitle: 'فحوصات مرضية',
      safeAddress: 'بغداد',
      safePhone: '07701112222',
      safeDocName: 'د. علي حسن',
      safeDocTitle: '',
      supervisors: cleanSupervisors,
      safeLicense: 'MOH-IQ-2026-8842',
      isPreprinted: false,
      showLabName: true,
      labNameFontSize: 20,
      labNameColor: '#0284c7',
      labNameAlignment: 'RIGHT',
      labNameStyle: 'DEFAULT',
      showLabSubtitle: true,
      showContactInfo: true,
      showDoctorInfo: true,
      qrEnabled: false,
      qrPosition: 'HEADER',
      showBarcode: false,
      barcodePosition: 'HEADER',
      sampleNumber: '1001',
      template,
      headerStyle: styleId,
      primaryCol: '#0284c7',
      verifyUrl: 'http://127.0.0.1:8080/verify/1001',
      paperSize: 'A4',
    });

    assert.ok(html.includes('د. علي حسن'), `[${template}] must include first supervisor name`);
    assert.ok(html.includes('د. سارة كريم'), `[${template}] must include second supervisor name`);
    assert.ok(!html.includes('MOH-IQ-2026-8842'), `[${template}] must strip MOH-IQ-2026-8842`);
    assert.ok(!html.includes('MOH-2026'), `[${template}] must strip MOH-2026`);
    assert.ok(!html.includes('Consultant Clinical Pathologist'), `[${template}] must not inject English fallback title`);
    assert.ok(!html.includes('Dr. Laboratory Director'), `[${template}] must not inject English fallback name`);
    assert.ok(!html.includes('DATE:'), `[${template}] must not inject hardcoded DATE: next to supervisor`);
    assert.ok(!html.includes('DIRECTOR:'), `[${template}] must not inject hardcoded DIRECTOR: prefix`);
    assert.ok(!html.includes('SPECIFICATION:'), `[${template}] must not inject hardcoded SPECIFICATION: prefix`);

    if (template === 'BILINGUAL_WINGS') {
      assert.ok(!html.includes('د. علي حسن - <'), '[BILINGUAL_WINGS] must not leave trailing dash when title is empty');
    }
    if (template === 'BLACK_WHITE') {
      assert.ok(!html.includes('vertical-align: middle;" filter: grayscale(100%);"'), '[BLACK_WHITE] must have valid HTML style attribute');
    }
  }

  // Real license entered manually IS preserved
  const withRealLicense = renderPrintHeader({
    settings: { headerStyle: 'prism_wave', reportTemplate: 'PRISM_WAVE', labLicense: 'MOH-IQ-9955' },
    safeLabName: 'مختبر النور',
    safeLabSubtitle: '',
    safeAddress: 'بغداد',
    safePhone: '07701112222',
    safeDocName: 'د. علي حسن',
    safeDocTitle: '',
    supervisors: [{ name: 'د. علي حسن', title: '' }],
    safeLicense: sanitizeReportLicense('MOH-IQ-9955'),
    isPreprinted: false,
    showLabName: true,
    labNameFontSize: 20,
    labNameColor: '#0284c7',
    labNameAlignment: 'RIGHT',
    labNameStyle: 'DEFAULT',
    showLabSubtitle: false,
    showContactInfo: true,
    showDoctorInfo: true,
    qrEnabled: false,
    qrPosition: 'HEADER',
    showBarcode: false,
    barcodePosition: 'HEADER',
    template: 'PRISM_WAVE',
    headerStyle: 'prism_wave',
    primaryCol: '#0284c7',
    verifyUrl: 'http://127.0.0.1:8080/verify/1',
    paperSize: 'A4',
  });
  assert.ok(withRealLicense.includes('MOH-IQ-9955'), 'User-entered real license must be preserved');
  console.log('  ✔ Issue #1 checks passed across all 27 + legacy templates.');

  // =========================================================================
  // 2. ISSUE #3 (UNIT): Unified Image Watermark Helper & CSS Checks
  // =========================================================================
  console.log('▶ 2. Verifying unified image watermark config, fallback & print CSS...');

  const explicitWmHtml = renderReportWatermarkLayer(
    {
      enableWatermark: true,
      watermarkType: 'IMAGE',
      watermarkImage: TEST_WATERMARK_DATA_URL,
      watermarkOpacity: 0.16,
      watermarkAngle: 0,
      watermarkSize: 55,
    },
    'A4'
  );
  assert.ok(explicitWmHtml.includes('class="watermark-image"'), 'Must render watermark-image img element');
  assert.ok(explicitWmHtml.includes(TEST_WATERMARK_DATA_URL), 'Must render explicit watermarkImage src');
  assert.ok(explicitWmHtml.includes(`width: ${Math.round(55 * 4.8)}px`), 'Must apply A4 scaled width');

  // Auto-fallback to logoUrl when watermarkType === 'IMAGE' and watermarkImage is empty
  const fallbackWmHtml = renderReportWatermarkLayer(
    {
      watermarkEnabled: true,
      watermarkType: 'IMAGE',
      watermarkImage: '',
      logoUrl: TEST_LOGO_DATA_URL,
      watermarkOpacity: 0.14,
      watermarkAngle: 0,
      watermarkSize: 50,
    },
    'A5'
  );
  assert.ok(fallbackWmHtml.includes('class="watermark-image"'), 'Must render watermark-image via logoUrl fallback');
  assert.ok(fallbackWmHtml.includes(TEST_LOGO_DATA_URL), 'Must fall back to logoUrl when watermarkImage is empty');
  assert.ok(fallbackWmHtml.includes(`width: ${Math.round(50 * 3.4)}px`), 'Must apply A5 scaled width');

  const wmCss = getReportWatermarkCss({ enableWatermark: true, watermarkType: 'IMAGE' }, 'A4');
  assert.ok(!wmCss.includes('mix-blend-mode'), 'Watermark CSS must NOT use mix-blend-mode: multiply');
  assert.ok(wmCss.includes('@media print'), 'Watermark CSS must include explicit @media print rules');
  assert.ok(wmCss.includes('.watermark-image'), 'Watermark CSS must style .watermark-image');

  const disabledWmCfg = resolveEffectiveWatermarkConfig({ enableWatermark: false, watermarkType: 'IMAGE', watermarkImage: TEST_WATERMARK_DATA_URL });
  assert.strictEqual(disabledWmCfg.enableWatermark, false);
  assert.strictEqual(renderReportWatermarkLayer({ enableWatermark: false, watermarkType: 'IMAGE', watermarkImage: TEST_WATERMARK_DATA_URL }), '');
  console.log('  ✔ Unified image watermark helper & CSS checks passed.');

  // =========================================================================
  // 3. REPO & BLANK ROUTE PERSISTENCE NORMALIZATION (Restore DB in finally!)
  // =========================================================================
  console.log('▶ 3. Verifying settingsLicenseRepo & /api/templates/blank/print route...');

  const originalSettings = await getSettingsSql();
  try {
    const saved = await updateSettingsSql({
      labName: 'مختبر الاختبار المعتمد',
      labLicense: 'MOH-IQ-2026-8842',
      doctorLicense: 'MOH-2026',
      supervisors: cleanSupervisors,
      headerMode: 'DIGITAL',
      headerStyle: 'prism_wave',
      reportTemplate: 'PRISM_WAVE',
      logoUrl: TEST_LOGO_DATA_URL,
      logoAlign: 'center',
      logoWidthMm: 24,
      watermarkEnabled: true,
      watermarkType: 'IMAGE',
      watermarkImage: '',
      watermarkOpacity: 0.16,
      watermarkAngle: 0,
      watermarkSize: 55,
      showBarcode: false,
      enableQrCode: false,
    });

    assert.strictEqual(saved.labLicense, '', 'settingsLicenseRepo must clear placeholder labLicense');
    assert.strictEqual(saved.doctorLicense, '', 'settingsLicenseRepo must clear placeholder doctorLicense');
    assert.strictEqual(saved.doctorName, 'د. علي حسن', 'settingsLicenseRepo must sync supervisors[0].name -> doctorName');
    assert.strictEqual(saved.doctorTitle, '', 'settingsLicenseRepo must sync empty supervisors[0].title -> doctorTitle');
    assert.strictEqual(saved.enableWatermark, true, 'settingsLicenseRepo must normalize watermarkEnabled -> enableWatermark');

    const blankRes = await getBlankRoute(
      new Request('http://127.0.0.1:8080/api/templates/blank/print?mode=sample&headerStyle=prism_wave') as any
    );
    assert.strictEqual(blankRes.status, 200);
    const blankHtml = await blankRes.text();

    assert.ok(blankHtml.includes('د. علي حسن') && blankHtml.includes('د. سارة كريم'), 'Blank print must show configured supervisors');
    assert.ok(!blankHtml.includes('MOH-IQ-2026-8842'), 'Blank print must NEVER show placeholder MOH-IQ-2026-8842');
    assert.ok(!blankHtml.includes('MOH-2026'), 'Blank print must NEVER show placeholder MOH-2026');
    assert.ok(!blankHtml.includes('Consultant Clinical Pathologist'), 'Blank print must NOT inject Consultant Clinical Pathologist');
    assert.ok(blankHtml.includes('class="watermark-image"'), 'Blank print must render image watermark (auto-fallback to logoUrl)');
    assert.ok(!blankHtml.includes('mix-blend-mode: multiply'), 'Blank print must NOT use mix-blend-mode: multiply');
    assert.ok(blankHtml.includes('data-logo-align="center"'), 'Blank print must honor center logo alignment');
    console.log('  ✔ Repo normalization & /api/templates/blank/print checks passed.');
  } finally {
    if (originalSettings) {
      await updateSettingsSql(originalSettings);
    }
  }

  // =========================================================================
  // 4. REAL PUPPETEER CHROMIUM DOM GEOMETRY ACROSS ALL 27 TEMPLATES + WATERMARK PDF
  // =========================================================================
  console.log('▶ 4. Running real Puppeteer Chromium DOM bounding-box verification across ALL 39 templates (12 architectural + 27 legacy)...');
  assert.strictEqual(REPORT_HEADER_OPTIONS.length, 39, 'Expected 39 templates in REPORT_HEADER_OPTIONS (12 architectural + 27 legacy)');

  const proofDir = process.env.SAVE_PROOF_DIR || '';
  const browser = await getSharedBrowser();
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 1400, deviceScaleFactor: 1 });

  try {
    const basePreviewSettings = {
      labName: 'مختبر النور التخصصي',
      labSubtitle: 'فحوصات مرضية وسريرية دقيقة',
      address: 'بغداد - شارع الكندي',
      phone: '07701234567',
      supervisors: cleanSupervisors,
      labLicense: '',
      headerMode: 'DIGITAL',
      letterheadMode: 'DIGITAL_BACKGROUND',
      useLetterheadBackground: false,
      logoUrl: TEST_LOGO_DATA_URL,
      logoWidthMm: 20,
      logoOffsetXMm: 0,
      logoOffsetYMm: 0,
      showLabName: true,
      showLabSubtitle: true,
      showContactInfo: true,
      showDoctorInfo: true,
      enableQrCode: true,
      qrCodePosition: 'HEADER',
      showBarcode: false,
      enableWatermark: false,
    };

    const measureLogoGeometry = async (html: string) => {
      await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
      return page.evaluate(() => {
        const card = document.querySelector('.report-card') as HTMLElement | null;
        const img = document.querySelector('.custom-logo-img') as HTMLImageElement | null;
        const heading = document.querySelector('.report-card h1') as HTMLElement | null;
        if (!card || !img) return null;
        const cardRect = card.getBoundingClientRect();
        const imgRect = img.getBoundingClientRect();
        const headingRect = heading ? heading.getBoundingClientRect() : null;
        return {
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          imgWidth: imgRect.width,
          imgHeight: imgRect.height,
          centerX: imgRect.left + imgRect.width / 2 - cardRect.left,
          centerY: imgRect.top + imgRect.height / 2 - cardRect.top,
          imgLeftRel: imgRect.left - cardRect.left,
          imgRightRel: imgRect.right - cardRect.left,
          imgTopRel: imgRect.top - cardRect.top,
          imgBottomRel: imgRect.bottom - cardRect.top,
          cardWidth: cardRect.width,
          headingTopRel: headingRect ? headingRect.top - cardRect.top : null,
          headingBottomRel: headingRect ? headingRect.bottom - cardRect.top : null,
        };
      });
    };

    // 4A. Verify ALL 27 templates on A4: left < center < right, same-row inline center, zero clipping
    for (const opt of REPORT_HEADER_OPTIONS) {
      const results: Record<'left' | 'center' | 'right', NonNullable<Awaited<ReturnType<typeof measureLogoGeometry>>>> = {} as any;
      for (const align of ['left', 'center', 'right'] as const) {
        const html = await callPreviewHtml({
          ...basePreviewSettings,
          paperSize: 'A4',
          headerStyle: opt.id,
          reportTemplate: opt.template,
          logoAlign: align,
        });
        const geom = await measureLogoGeometry(html);
        assert.ok(geom, `[A4:${opt.id}:${align}] .custom-logo-img not rendered`);
        assert.ok(geom.complete && geom.naturalWidth > 0, `[A4:${opt.id}:${align}] logo image failed to load`);
        assert.ok(geom.imgWidth >= 40 && geom.imgHeight >= 15, `[A4:${opt.id}:${align}] logo clipped too small (${geom.imgWidth}x${geom.imgHeight})`);
        assert.ok(
          geom.imgLeftRel >= -2 && geom.imgRightRel <= geom.cardWidth + 2,
          `[A4:${opt.id}:${align}] logo overflowed card bounds (${geom.imgLeftRel}..${geom.imgRightRel} vs card ${geom.cardWidth})`
        );
        results[align] = geom;

        if (proofDir && opt.id === 'prism_wave') {
          fs.mkdirSync(proofDir, { recursive: true });
          await page.screenshot({
            path: path.join(proofDir, `proof_logo_${align}.png`),
            clip: { x: 100, y: 0, width: 800, height: 220 },
          });
        }
      }

      const sepLR = results.right.centerX - results.left.centerX;
      assert.ok(
        results.left.centerX < results.center.centerX && results.center.centerX < results.right.centerX,
        `[A4:${opt.id}] Expected centerX(left) < centerX(center) < centerX(right), got left=${results.left.centerX.toFixed(1)}, center=${results.center.centerX.toFixed(1)}, right=${results.right.centerX.toFixed(1)}`
      );
      assert.ok(
        sepLR >= 180,
        `[A4:${opt.id}] Expected right-left logo separation >= 180px on A4, got ${sepLR.toFixed(1)}px`
      );

      // Verify inline same-row placement for center (center logo vertical center must be close to right/left vertical center, NOT stacked in a separate top row)
      const verticalDeltaFromLeft = Math.abs(results.center.centerY - results.left.centerY);
      const verticalDeltaFromRight = Math.abs(results.center.centerY - results.right.centerY);
      assert.ok(
        Math.min(verticalDeltaFromLeft, verticalDeltaFromRight) <= 45,
        `[A4:${opt.id}] Center logo appears stacked on a separate row! centerY(center)=${results.center.centerY.toFixed(1)}, left=${results.left.centerY.toFixed(1)}, right=${results.right.centerY.toFixed(1)}`
      );
    }
    console.log(`  ✔ All 27 templates passed A4 Puppeteer bounding-box tests (left < center < right, inline same-row center, zero clipping).`);

    // 4B. Verify A5 across diverse structural layouts (classic, minimal, compact, split, bookmark, bauhaus, pulse, pill, orbital, bridge, aurora)
    const a5Styles = [
      'prism_wave',
      'split_capsules',
      'compact_colorful_a5',
      'default',
      'minimal_pure',
      'vertical_bookmark_tab',
      'bauhaus_mosaic_tiles',
      'pulse_wave_diagnostic',
      'smart_pass_ticket',
      'pill_stadium_banner',
      'orbital_ring_capsule',
      'crown_bridge_medallion',
      'aurora_floating_dock_pro',
    ];
    for (const styleId of a5Styles) {
      const tpl = HEADER_STYLE_TO_TEMPLATE_MAP[styleId] || 'CLASSIC';
      const geoms: Record<'left' | 'center' | 'right', NonNullable<Awaited<ReturnType<typeof measureLogoGeometry>>>> = {} as any;
      for (const align of ['left', 'center', 'right'] as const) {
        const html = await callPreviewHtml({
          ...basePreviewSettings,
          paperSize: 'A5',
          headerStyle: styleId,
          reportTemplate: tpl,
          logoAlign: align,
          logoWidthMm: 18,
        });
        const geom = await measureLogoGeometry(html);
        assert.ok(geom, `[A5:${styleId}:${align}] .custom-logo-img not rendered`);
        assert.ok(geom.imgLeftRel >= -2 && geom.imgRightRel <= geom.cardWidth + 2, `[A5:${styleId}:${align}] overflowed A5 card`);
        geoms[align] = geom;
      }
      assert.ok(
        geoms.left.centerX < geoms.center.centerX && geoms.center.centerX < geoms.right.centerX,
        `[A5:${styleId}] Expected left < center < right on A5, got left=${geoms.left.centerX.toFixed(1)}, center=${geoms.center.centerX.toFixed(1)}, right=${geoms.right.centerX.toFixed(1)}`
      );
    }
    console.log(`  ✔ ${a5Styles.length} structural templates passed A5 Puppeteer bounding-box tests.`);

    // 4C. Verify logoWidthMm & logoOffsetXMm / logoOffsetYMm shift/scale bounding box accurately
    const baseHtml = await callPreviewHtml({
      ...basePreviewSettings,
      paperSize: 'A4',
      headerStyle: 'prism_wave',
      reportTemplate: 'PRISM_WAVE',
      logoAlign: 'center',
      logoWidthMm: 20,
      logoOffsetXMm: 0,
      logoOffsetYMm: 0,
    });
    const shiftedHtml = await callPreviewHtml({
      ...basePreviewSettings,
      paperSize: 'A4',
      headerStyle: 'prism_wave',
      reportTemplate: 'PRISM_WAVE',
      logoAlign: 'center',
      logoWidthMm: 34,
      logoOffsetXMm: 10,
      logoOffsetYMm: 6,
    });
    const baseGeom = await measureLogoGeometry(baseHtml);
    const shiftedGeom = await measureLogoGeometry(shiftedHtml);
    assert.ok(baseGeom && shiftedGeom);
    assert.ok(shiftedGeom.imgWidth > baseGeom.imgWidth + 30, `Expected wider logoWidthMm=34 (${shiftedGeom.imgWidth} vs ${baseGeom.imgWidth})`);
    assert.ok(shiftedGeom.centerX > baseGeom.centerX + 25, `Expected positive logoOffsetXMm=10 to shift X right (${shiftedGeom.centerX} vs ${baseGeom.centerX})`);
    assert.ok(shiftedGeom.centerY > baseGeom.centerY + 12, `Expected positive logoOffsetYMm=6 to shift Y down (${shiftedGeom.centerY} vs ${baseGeom.centerY})`);
    console.log('  ✔ Logo width scaling & X/Y offset translation verified in Chromium DOM.');

    // 4D. Verify Image Watermark in Chromium DOM + real PDF export
    const watermarkPreviewHtml = await callPreviewHtml({
      ...basePreviewSettings,
      paperSize: 'A4',
      headerStyle: 'prism_wave',
      reportTemplate: 'PRISM_WAVE',
      logoAlign: 'center',
      enableWatermark: true,
      watermarkType: 'IMAGE',
      watermarkImage: TEST_WATERMARK_DATA_URL,
      watermarkOpacity: 0.18,
      watermarkAngle: 0,
      watermarkSize: 60,
    });
    await page.setContent(watermarkPreviewHtml, { waitUntil: 'load', timeout: 15000 });
    const wmGeom = await page.evaluate(() => {
      const card = document.querySelector('.report-card') as HTMLElement | null;
      const layer = document.querySelector('.watermark-layer') as HTMLElement | null;
      const img = document.querySelector('.watermark-image') as HTMLImageElement | null;
      if (!card || !layer || !img) return null;
      const cardRect = card.getBoundingClientRect();
      const imgRect = img.getBoundingClientRect();
      const layerStyle = window.getComputedStyle(layer);
      const imgStyle = window.getComputedStyle(img);
      return {
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        width: imgRect.width,
        height: imgRect.height,
        centerXRatio: (imgRect.left + imgRect.width / 2 - cardRect.left) / cardRect.width,
        centerYRatio: (imgRect.top + imgRect.height / 2 - cardRect.top) / cardRect.height,
        mixBlendMode: layerStyle.mixBlendMode,
        opacity: parseFloat(imgStyle.opacity),
        visibility: imgStyle.visibility,
      };
    });
    assert.ok(wmGeom, 'Watermark layer and .watermark-image must exist in DOM');
    assert.ok(wmGeom.complete && wmGeom.naturalWidth > 0, 'Watermark image must load cleanly');
    assert.ok(wmGeom.width >= 200 && wmGeom.height >= 200, `Watermark image size expected >=200px, got ${wmGeom.width}x${wmGeom.height}`);
    assert.strictEqual(wmGeom.mixBlendMode, 'normal', 'Watermark layer must NOT use mix-blend-mode: multiply');
    assert.ok(wmGeom.opacity >= 0.15 && wmGeom.opacity <= 0.21, `Expected opacity ~0.18, got ${wmGeom.opacity}`);
    assert.ok(wmGeom.centerXRatio > 0.42 && wmGeom.centerXRatio < 0.58, `Watermark must be centered horizontally (${wmGeom.centerXRatio})`);
    assert.ok(wmGeom.centerYRatio > 0.40 && wmGeom.centerYRatio < 0.60, `Watermark must be centered vertically (${wmGeom.centerYRatio})`);

    if (proofDir) {
      fs.mkdirSync(proofDir, { recursive: true });
      await page.screenshot({
        path: path.join(proofDir, 'proof_full_report_watermark_and_center_logo.png'),
        fullPage: false,
      });
    }

    const pdfBytes = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: '0mm', right: '0mm', bottom: '0mm', left: '0mm' },
    });
    const pdfBuf = Buffer.from(pdfBytes);
    assert.ok(pdfBuf.length > 5000, `PDF output too small (${pdfBuf.length} bytes)`);
    assert.strictEqual(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-', 'Generated output must be a valid PDF');
    console.log(`  ✔ Image watermark DOM visibility & PDF export verified (${pdfBuf.length} bytes).`);
  } finally {
    await page.close().catch(() => {});
    await closeSharedBrowser().catch(() => {});
  }

  // =========================================================================
  // 7. Always-Visible Form Designer Options (No Collapsible <details>/<summary>)
  // =========================================================================
  console.log('▶ 7. Verifying all PaperDesignerV2 options are always visible without collapsible disclosures...');
  const designerFiles = [
    'apps/web/src/components/workspace/PaperDesignerV2.tsx',
    'apps/web/src/components/workspace/designer/DesignerPrimitives.tsx',
    'apps/web/src/components/workspace/designer/Step1TemplateColors.tsx',
    'apps/web/src/components/workspace/designer/Step2LabIdentityLogo.tsx',
    'apps/web/src/components/workspace/designer/Step3PaperTable.tsx',
    'apps/web/src/components/workspace/designer/Step4SecurityReports.tsx',
  ];
  for (const relPath of designerFiles) {
    const src = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
    assert.ok(!/<details\b/i.test(src), `${relPath} must not bury options inside collapsible <details>`);
    assert.ok(!/<summary\b/i.test(src), `${relPath} must not require clicking <summary> to reveal options`);
  }
  const step4Src = fs.readFileSync(
    path.join(process.cwd(), 'apps/web/src/components/workspace/designer/Step4SecurityReports.tsx'),
    'utf8'
  );
  assert.ok(
    !step4Src.includes('فتح جميع مفاتيح العناصر الثمانية'),
    'Step4SecurityReports must display all 8 visibility switches directly without a click-to-open wrapper'
  );
  console.log('  ✔ All form designer options render permanently expanded across all 4 steps.');

  console.log('\n🎉 ALL Report Designer Fixes Verification Tests PASSED!');
}

run().catch(async (err) => {
  console.error('❌ Report Designer Fixes Verification Failed:', err);
  await closeSharedBrowser().catch(() => {});
  process.exit(1);
});
