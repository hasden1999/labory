import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(__dirname, '..', '..');
const ownsTempDir = !process.env.DATABASE_URL;
const tempDir = ownsTempDir
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-designer-full-dom-'))
  : (process.env.LABRYO_DATA_DIR || os.tmpdir());

if (ownsTempDir) {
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

/**
 * Decodes an uncompressed 8-bit RGB/RGBA PNG buffer (as produced by Chromium page.screenshot)
 * and counts chromatic (colored) pixels vs total pixels.
 */
function analyzePngChromaPixels(pngBuf: Buffer): {
  totalPixels: number;
  coloredPixels: number;
  solidChromaticCells: number;
  templateHuePixels: number;
  maxChroma: number;
} {
  assert.equal(pngBuf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'Invalid PNG signature');
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset + 8 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = pngBuf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  assert.equal(bitDepth, 8, `Expected 8-bit PNG, got ${bitDepth}`);
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  assert.ok(bpp === 3 || bpp === 4, `Expected RGB(A) PNG colorType 2 or 6, got ${colorType}`);

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const recon = Buffer.alloc(height * stride);
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[srcRow + x];
      const a = x >= bpp ? recon[dstRow + x - bpp] : 0;
      const b = y > 0 ? recon[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[(y - 1) * stride + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paeth(a, b, c)) & 0xff;
      recon[dstRow + x] = out;
    }
  }

  let coloredPixels = 0;
  let templateHuePixels = 0;
  let maxChroma = 0;
  const totalPixels = width * height;
  for (let i = 0; i < recon.length; i += bpp) {
    const r = recon[i];
    const g = recon[i + 1];
    const b = recon[i + 2];
    const chroma = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
    if (chroma > maxChroma) maxChroma = chroma;
    if (chroma > 25) coloredPixels++;
    // Windows ClearType RGB subpixel anti-aliasing on B/W text is strictly monotonic (r<=g<=b or r>=g>=b).
    // Non-monotonic vivid hues (crimson #e11d48 where r>b>g, magenta, emerald green) are 100% real color.
    const isVividNonClearType =
      (r - g > 40 && b - g > 15) ||
      (g - r > 40 && g - b > 40);
    if (isVividNonClearType) templateHuePixels++;
  }
  // 16x16 tile average-RGB chroma cancels Windows ClearType opposing cyan/orange subpixels on B/W text
  // (max ClearType edge artifact <= 10) while exposing any real colored region (banner, table, QR, badge: 60..200).
  let solidChromaticCells = 0;
  for (let y = 0; y + 16 <= height; y += 16) {
    for (let x = 0; x + 16 <= width; x += 16) {
      let sumR = 0, sumG = 0, sumB = 0;
      for (let dy = 0; dy < 16; dy++) {
        const rowOff = (y + dy) * stride;
        for (let dx = 0; dx < 16; dx++) {
          const off = rowOff + (x + dx) * bpp;
          sumR += recon[off];
          sumG += recon[off + 1];
          sumB += recon[off + 2];
        }
      }
      const avgR = sumR / 256, avgG = sumG / 256, avgB = sumB / 256;
      const tileChroma = Math.max(Math.abs(avgR - avgG), Math.abs(avgG - avgB), Math.abs(avgR - avgB));
      if (tileChroma > 25) solidChromaticCells++;
    }
  }
  return { totalPixels, coloredPixels, solidChromaticCells, templateHuePixels, maxChroma };
}

async function run() {
  console.log('🧪 Running Full Report Design System Live Chromium DOM, CSS & Pixel Audit...');

  const { REPORT_HEADER_OPTIONS } = await import('../../packages/domain/src/index');
  const { initDbWAL } = await import('../../apps/web/src/lib/prisma');
  await initDbWAL();
  const { POST: postPreviewRoute } = await import('../../apps/web/src/app/api/templates/preview/route');
  const { getSharedBrowser, closeSharedBrowser } = await import('../../apps/web/src/lib/puppeteerLauncher');
  const {
    DEFAULT_REPORT_FOOTER,
    buildShowFooterTogglePatch,
    computeDesignerSettingsDiff,
    createInitialSnapshot,
    hydrateSnapshotFromServerProfile,
    resolveDesignerPrimaryCommitScope,
  } = await import('../../apps/web/src/components/workspace/designer/designerState');
  const { getSettingsSql, updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');

  // 1. All 39 templates carry recommended colors (no colorless modern templates!)
  assert.equal(REPORT_HEADER_OPTIONS.length, 39, 'Expected 39 report templates');
  for (const opt of REPORT_HEADER_OPTIONS) {
    assert.ok(opt.recommendedPrimary, `Template ${opt.id} missing recommendedPrimary`);
    assert.ok(opt.recommendedSecondary, `Template ${opt.id} missing recommendedSecondary`);
  }
  console.log('  ✔ 1. All 39 templates define recommendedPrimary & recommendedSecondary palettes.');

  // 2. Arabic diff labels cover labNameColor and all extended design fields (zero raw English fallback)
  const snapA = createInitialSnapshot({});
  const snapB = {
    ...snapA,
    labNameColor: '#e11d48',
    showRangeBar: true,
    reportTitleFontSize: 20,
    emblemId: 'dna_orb_crest',
    showEdgeArt: false,
    showFooterSignature: true,
    labNameFontSize: 26,
  };
  const diff = computeDesignerSettingsDiff(snapA, snapB, 'appearance');
  const labColorItem = diff.summaryItems.find((i) => i.key === 'labNameColor');
  assert.ok(labColorItem, 'Diff must include labNameColor');
  assert.equal(labColorItem.labelAr, 'لون اسم المختبر', 'labNameColor must have Arabic label');
  for (const item of diff.summaryItems) {
    assert.ok(/[\u0600-\u06FF]/.test(item.labelAr), `Field ${item.key} leaked raw English label "${item.labelAr}"`);
  }
  console.log('  ✔ 2. All designer diff labels render in Arabic (including labNameColor & extended fields).');

  const fetchPreviewHtml = async (settings: Record<string, any>, simulationMode = 'normal') => {
    const res = await postPreviewRoute(
      new Request('http://127.0.0.1:8080/api/templates/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ simulationMode, settings }),
      }) as any
    );
    assert.equal(res.status, 200, `Preview failed with ${res.status}`);
    const data = await res.json();
    return String(data.html || '');
  };

  const baseSettings = {
    labName: 'مختبر النخبة للتشخيص الدقيق',
    labNameEn: 'ELITE CLINICAL LAB',
    labSubtitle: 'للتحليلات المرضية والهرمونات',
    labTagline: 'دقة علمية وسرعة معتمدة',
    accreditationBadge: 'ISO 15189 Certified',
    address: 'بغداد - الكرادة الشرقية',
    phone: '07701234567',
    labLicense: 'MOH-BGW-9042',
    supervisors: [{ name: 'د. زيد العزاوي', title: 'اختصاصي التحليلات المرضية' }],
    headerMode: 'DIGITAL',
    letterheadMode: 'DIGITAL_BACKGROUND',
    useLetterheadBackground: false,
    printColorMode: 'COLOR',
    paperSize: 'A4',
    showLabName: true,
    showLabNameEn: true,
    showLabSubtitle: true,
    showTagline: true,
    showLabLicense: true,
    showContactInfo: true,
    showDoctorInfo: true,
    showReportBorder: true,
    showFooter: true,
    showFooterSignature: true,
    groupByCategory: true,
    contactPlacement: 'header',
    ownerPlacement: 'header',
    logoSource: 'library',
    emblemId: 'dna_orb_crest',
    fontFamily: 'Tajawal',
    headerFontFamily: 'Amiri',
  };

  const browser = await getSharedBrowser();
  const page = await browser.newPage();
  await page.setViewport({ width: 960, height: 1280, deviceScaleFactor: 1 });

  try {
    // 3. Modern Template Details, Gradients, Navy-Gold Borders & Independent Header Font in Real Chromium
    {
      const prismHtml = await fetchPreviewHtml({
        ...baseSettings,
        headerStyle: 'prism_wave',
        reportTemplate: 'PRISM_WAVE',
        primaryColor: '#0369a1',
        headerBgColor: '#0369a1',
        secondaryColor: '#06b6d4',
        labNameColor: '#fde047',
        tableHeadStyle: 'gradient',
      });
      await page.setContent(prismHtml, { waitUntil: 'load', timeout: 15000 });
      const metrics = await page.evaluate(() => {
        const th = document.querySelector('.table-header') as HTMLElement | null;
        const h1 = document.querySelector('.report-card h1') as HTMLElement | null;
        const badge = document.querySelector('.lab-accreditation-badge') as HTMLElement | null;
        const enLine = document.querySelector('.lab-name-en-line') as HTMLElement | null;
        const tagLine = document.querySelector('.lab-tagline-chip') as HTMLElement | null;
        return {
          thBgImg: th ? getComputedStyle(th).backgroundImage : '',
          h1Color: h1 ? getComputedStyle(h1).color : '',
          h1Font: h1 ? getComputedStyle(h1).fontFamily : '',
          badgeText: badge?.textContent?.trim() || '',
          enText: enLine?.textContent?.trim() || '',
          tagText: tagLine?.textContent?.trim() || '',
        };
      });
      assert.ok(metrics.thBgImg.includes('linear-gradient'), `PRISM_WAVE .table-header must keep linear-gradient, got: ${metrics.thBgImg}`);
      assert.equal(metrics.h1Color, 'rgb(253, 224, 71)', `PRISM_WAVE dark header must honor labNameColor #fde047, got: ${metrics.h1Color}`);
      assert.ok(metrics.h1Font.toLowerCase().includes('amiri'), `PRISM_WAVE must apply independent headerFontFamily Amiri, got: ${metrics.h1Font}`);
      assert.equal(metrics.badgeText, 'ISO 15189 Certified', 'PRISM_WAVE must display accreditationBadge');
      assert.equal(metrics.enText, 'ELITE CLINICAL LAB', 'PRISM_WAVE must display labNameEn');
      assert.equal(metrics.tagText, 'دقة علمية وسرعة معتمدة', 'PRISM_WAVE must display labTagline');

      // Navy Gold Prestige: gold top border + custom labNameColor + contrast guard
      const navyHtml = await fetchPreviewHtml({
        ...baseSettings,
        headerStyle: 'navy_gold_prestige',
        reportTemplate: 'NAVY_GOLD_PRESTIGE',
        primaryColor: '#0f172a',
        headerBgColor: '#0f172a',
        secondaryColor: '#d97706',
        borderColor: '#e2e8f0',
        labNameColor: '#fbbf24',
        tableHeadStyle: 'solid_dark',
      });
      await page.setContent(navyHtml, { waitUntil: 'load', timeout: 15000 });
      const navyMetrics = await page.evaluate(() => {
        const card = document.querySelector('.report-card') as HTMLElement | null;
        const h1 = document.querySelector('.report-card h1') as HTMLElement | null;
        const th = document.querySelector('.table-header') as HTMLElement | null;
        return {
          borderTopColor: card ? getComputedStyle(card).borderTopColor : '',
          borderTopWidth: card ? getComputedStyle(card).borderTopWidth : '',
          h1Color: h1 ? getComputedStyle(h1).color : '',
          thColor: th ? getComputedStyle(th).color : '',
        };
      });
      assert.equal(navyMetrics.borderTopColor, 'rgb(217, 119, 6)', `NAVY_GOLD_PRESTIGE must preserve gold border-top, got: ${navyMetrics.borderTopColor}`);
      assert.equal(navyMetrics.borderTopWidth, '4px', `NAVY_GOLD_PRESTIGE must preserve 4px border-top, got: ${navyMetrics.borderTopWidth}`);
      assert.equal(navyMetrics.h1Color, 'rgb(251, 191, 36)', `NAVY_GOLD_PRESTIGE must apply gold labNameColor, got: ${navyMetrics.h1Color}`);

      // Contrast guard: dark #1e3a8a on dark #0f172a falls back cleanly to legible bright color
      const navyContrastHtml = await fetchPreviewHtml({
        ...baseSettings,
        headerStyle: 'navy_gold_prestige',
        reportTemplate: 'NAVY_GOLD_PRESTIGE',
        primaryColor: '#0f172a',
        headerBgColor: '#0f172a',
        secondaryColor: '#d97706',
        labNameColor: '#1e3a8a',
      });
      await page.setContent(navyContrastHtml, { waitUntil: 'load', timeout: 15000 });
      const guardedColor = await page.evaluate(() => {
        const h1 = document.querySelector('.report-card h1') as HTMLElement | null;
        return h1 ? getComputedStyle(h1).color : '';
      });
      assert.notEqual(guardedColor, 'rgb(30, 58, 138)', 'Contrast guard must prevent dark #1e3a8a on dark #0f172a navy header');
      console.log('  ✔ 3. Modern gradients, NAVY_GOLD_PRESTIGE gold border, Amiri brand font, labNameColor & contrast guard verified.');
    }

    // 4. Verify labNameColor on ALL 13 dark-bg modern templates + light modern + architectural templates
    {
      const darkStyles = [
        'prism_wave',
        'diagonal_studio',
        'split_capsules',
        'navy_gold_prestige',
        'luminous_rings',
        'compact_colorful_a5',
        'bauhaus_mosaic_tiles',
        'smart_pass_ticket',
        'pill_stadium_banner',
        'intertwined_s_ribbons',
        'sculpted_notch_pocket',
        'crown_bridge_medallion',
        'aurora_floating_dock_pro',
      ];
      for (const st of darkStyles) {
        const html = await fetchPreviewHtml({
          ...baseSettings,
          headerStyle: st,
          primaryColor: '#0369a1',
          headerBgColor: '#0369a1',
          secondaryColor: '#06b6d4',
          labNameColor: '#fde047',
        });
        await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
        const col = await page.evaluate(() => {
          const h1 = document.querySelector('.report-card h1') as HTMLElement | null;
          return h1 ? getComputedStyle(h1).color : '';
        });
        assert.equal(col, 'rgb(253, 224, 71)', `[${st}] labNameColor #fde047 must be honored on dark header, got ${col}`);
      }

      // Light modern + Architectural templates
      for (const st of ['suspended_wave_orb', 'shield_bridge_dock', 'default', 'sana_editorial_sweep', 'architect_diagonal_fold']) {
        const targetHex = st === 'architect_diagonal_fold' ? '#fde047' : '#e11d48';
        const targetRgb = st === 'architect_diagonal_fold' ? 'rgb(253, 224, 71)' : 'rgb(225, 29, 72)';
        const html = await fetchPreviewHtml({
          ...baseSettings,
          headerStyle: st,
          primaryColor: '#0c4a6e',
          headerBgColor: '#0c4a6e',
          secondaryColor: '#06b6d4',
          labNameColor: targetHex,
        });
        await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
        const col = await page.evaluate(() => {
          const el = (document.querySelector('.report-card h1') || document.querySelector('.lab-header-brand-font')) as HTMLElement | null;
          return el ? getComputedStyle(el).color : '';
        });
        assert.equal(col, targetRgb, `[${st}] labNameColor ${targetHex} must apply, got ${col}`);
      }
      console.log('  ✔ 4. labNameColor verified live in Chromium across all 13 dark modern + light + architectural templates.');
    }

    // 5. Real Chromium PNG Pixel Analysis: COLOR mode vs BW_ARROWS mode (screen + @media print)
    {
      const colorHtml = await fetchPreviewHtml({
        ...baseSettings,
        headerStyle: 'prism_wave',
        reportTemplate: 'PRISM_WAVE',
        primaryColor: '#e11d48',
        headerBgColor: '#e11d48',
        secondaryColor: '#06b6d4',
        labNameColor: '#10b981',
        borderColor: '#f59e0b',
        printColorMode: 'COLOR',
        showRangeBar: true,
      });
      await page.emulateMediaType('screen');
      await page.setContent(colorHtml, { waitUntil: 'load', timeout: 15000 });
      const cardColorEl = await page.$('.report-card');
      assert.ok(cardColorEl, 'Missing .report-card in COLOR preview');
      const colorPng = Buffer.from(await cardColorEl.screenshot({ type: 'png' }));
      const colorStats = analyzePngChromaPixels(colorPng);
      assert.ok(
        colorStats.solidChromaticCells > 100 && colorStats.templateHuePixels > 3000,
        `COLOR mode must produce rich colored banner/table pixels, got solid16x16Tiles=${colorStats.solidChromaticCells}, huePx=${colorStats.templateHuePixels}`
      );

      // Now test BW_ARROWS mode under emulateMediaType('print') on gradient modern template!
      const bwHtml = await fetchPreviewHtml({
        ...baseSettings,
        headerStyle: 'prism_wave',
        reportTemplate: 'PRISM_WAVE',
        primaryColor: '#e11d48',
        headerBgColor: '#e11d48',
        secondaryColor: '#06b6d4',
        labNameColor: '#10b981',
        borderColor: '#f59e0b',
        printColorMode: 'BW_ARROWS',
        showRangeBar: true,
      });
      await page.emulateMediaType('print');
      await page.setContent(bwHtml, { waitUntil: 'load', timeout: 15000 });
      const bwDom = await page.evaluate(() => {
        const card = document.querySelector('.report-card') as HTMLElement | null;
        const banner = document.querySelector('.modern-header-banner') as HTMLElement | null;
        const h1 = document.querySelector('.report-card h1') as HTMLElement | null;
        const th = document.querySelector('.table-header') as HTMLElement | null;
        // Exhaustive 0-tolerance DOM + SVG computed-style chromatic audit across every visible node
        const domChromaticLeaks: Array<{ tag: string; prop: string; value: string; chroma: number }> = [];
        const root = card || document.body;
        for (const el of Array.from(root.querySelectorAll('*'))) {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          if (cs.backgroundImage && cs.backgroundImage !== 'none') {
            domChromaticLeaks.push({ tag: el.tagName, prop: 'backgroundImage', value: cs.backgroundImage, chroma: 999 });
          }
          for (const prop of [
            'color',
            'backgroundColor',
            'borderTopColor',
            'borderBottomColor',
            'borderLeftColor',
            'borderRightColor',
            'fill',
            'stroke',
          ] as const) {
            const val = cs[prop];
            if (!val || val === 'none' || val === 'transparent') continue;
            const m = val.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
            if (!m || (m[4] !== undefined && Number(m[4]) === 0)) continue;
            const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
            const chroma = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
            if (chroma > 5) {
              domChromaticLeaks.push({ tag: el.tagName, prop, value: val, chroma });
            }
          }
        }
        return {
          cardBg: card ? getComputedStyle(card).backgroundColor : '',
          bannerBgImg: banner ? getComputedStyle(banner).backgroundImage : '',
          bannerBg: banner ? getComputedStyle(banner).backgroundColor : '',
          h1Color: h1 ? getComputedStyle(h1).color : '',
          thBg: th ? getComputedStyle(th).backgroundColor : '',
          thColor: th ? getComputedStyle(th).color : '',
          domChromaticLeaks,
        };
      });
      assert.equal(bwDom.cardBg, 'rgb(255, 255, 255)', `BW_ARROWS card must be white, got ${bwDom.cardBg}`);
      assert.equal(bwDom.bannerBgImg, 'none', `BW_ARROWS modern banner must strip inline !important gradient, got ${bwDom.bannerBgImg}`);
      assert.equal(bwDom.bannerBg, 'rgb(255, 255, 255)', `BW_ARROWS modern banner bg must be white, got ${bwDom.bannerBg}`);
      assert.equal(bwDom.h1Color, 'rgb(0, 0, 0)', `BW_ARROWS h1 must be black, got ${bwDom.h1Color}`);
      assert.equal(bwDom.thColor, 'rgb(0, 0, 0)', `BW_ARROWS table header text must be black, got ${bwDom.thColor}`);
      assert.equal(
        bwDom.domChromaticLeaks.length,
        0,
        `BW_ARROWS DOM/SVG leaked chromatic styles: ${JSON.stringify(bwDom.domChromaticLeaks.slice(0, 5))}`
      );

      const cardBwEl = await page.$('.report-card');
      assert.ok(cardBwEl, 'Missing .report-card in BW_ARROWS print mode');
      const bwPng = Buffer.from(await cardBwEl.screenshot({ type: 'png' }));
      const bwStats = analyzePngChromaPixels(bwPng);
      assert.equal(
        bwStats.solidChromaticCells,
        0,
        `BW_ARROWS rendered PNG leaked ${bwStats.solidChromaticCells} chromatic 16x16 tiles!`
      );
      assert.ok(
        bwStats.templateHuePixels < Math.max(500, colorStats.templateHuePixels * 0.02),
        `BW_ARROWS rendered PNG leaked excessive template-hue pixels (${bwStats.templateHuePixels} vs COLOR=${colorStats.templateHuePixels})!`
      );
      await page.emulateMediaType('screen');
      console.log(
        `  ✔ 5. Real Chromium DOM+SVG & PNG Pixel Audit passed (COLOR=${colorStats.solidChromaticCells} 16x16 color tiles / ${colorStats.templateHuePixels} hue px vs BW_ARROWS=0 DOM leaks, 0 color tiles, ${bwStats.templateHuePixels} ClearType-only subpixels).`
      );
    }

    // 6. Newly Wired Controls: method column, showRangeBar, reportTitleFontSize, showLabLicense=false, logoSource='none', emblemPlacement, showFooterSignature=false
    {
      const wiredHtml = await fetchPreviewHtml({
        ...baseSettings,
        headerStyle: 'suspended_wave_orb',
        reportTemplate: 'SUSPENDED_WAVE_ORB',
        showLabLicense: false,
        showRangeBar: true,
        reportTitleFontSize: 21,
        tableStyle: 'compact',
        labEmblem: 'dna',
        emblemPlacement: 'both',
        tableColumns: [
          { id: 'testName', label: 'INVESTIGATION', visible: true, align: 'left' },
          { id: 'result', label: 'RESULT', visible: true, align: 'left' },
          { id: 'unit', label: 'UNIT', visible: true, align: 'left' },
          { id: 'refRange', label: 'REFERENCE RANGE', visible: true, align: 'left' },
          { id: 'method', label: 'METHOD', visible: true, align: 'left' },
          { id: 'notes', label: 'NOTES', visible: true, align: 'left' },
        ],
      });
      await page.setContent(wiredHtml, { waitUntil: 'load', timeout: 15000 });
      const wiredStats = await page.evaluate(() => {
        const thCount = document.querySelectorAll('table thead th').length;
        const rows = Array.from(document.querySelectorAll('table tbody tr')).filter(
          (tr) => !tr.querySelector('[data-section-header="true"]')
        );
        const tdCounts = rows.map((tr) => tr.querySelectorAll('td').length);
        const methodTexts = Array.from(document.querySelectorAll('.method-col-cell')).map((el) =>
          (el.textContent || '').trim()
        );
        const rangeBars = Array.from(document.querySelectorAll('.clinical-range-bar')).map((el) => ({
          width: el.getBoundingClientRect().width,
          pct: el.getAttribute('data-range-pct'),
        }));
        const secHeader = document.querySelector('[data-section-header="true"]') as HTMLElement | null;
        const secFontSize = secHeader ? getComputedStyle(secHeader).fontSize : '';
        const cornerEmblem = document.querySelector('.legacy-emblem-corner');
        const bodyText = document.body.innerText;
        return {
          thCount,
          tdCounts,
          methodTexts,
          rangeBars,
          secFontSize,
          hasCornerEmblem: Boolean(cornerEmblem),
          hasLicenseText: bodyText.includes('MOH-BGW-9042'),
        };
      });

      assert.equal(wiredStats.thCount, 6, `Expected 6 table header columns, got ${wiredStats.thCount}`);
      assert.ok(wiredStats.tdCounts.length >= 5, 'Expected >= 5 test rows');
      for (const c of wiredStats.tdCounts) {
        assert.equal(c, 6, `Every test row must have 6 <td> cells matching <th> (no shift!), got ${c}`);
      }
      assert.ok(
        wiredStats.methodTexts.some((m) => m.includes('GOD-PAP') || m.includes('HPLC')),
        `Method column must render test method values, got: ${JSON.stringify(wiredStats.methodTexts)}`
      );
      assert.ok(wiredStats.rangeBars.length >= 4, `showRangeBar must render clinical range bars, found ${wiredStats.rangeBars.length}`);
      assert.ok(wiredStats.rangeBars[0].width >= 60, `Range bar width must be >= 60px, got ${wiredStats.rangeBars[0].width}`);
      assert.equal(wiredStats.secFontSize, '21px', `reportTitleFontSize=21 must apply to section headers, got ${wiredStats.secFontSize}`);
      assert.equal(wiredStats.hasLicenseText, false, 'showLabLicense=false must hide license on modern 27 templates');
      assert.equal(wiredStats.hasCornerEmblem, true, 'emblemPlacement="both" must render corner emblem');

      // Architectural showFooterSignature: false hides signature line & stamp while keeping owner name
      const archNoSigHtml = await fetchPreviewHtml({
        ...baseSettings,
        headerStyle: 'sana_editorial_sweep',
        reportTemplate: 'SANA_EDITORIAL_SWEEP',
        ownerPlacement: 'footer',
        contactPlacement: 'footer',
        showFooterSignature: false,
      });
      assert.ok(archNoSigHtml.includes('د. زيد العزاوي'), 'Owner name must remain visible in modern footer');
      assert.ok(!archNoSigHtml.includes('التوقيع والاعتماد / Signature'), 'showFooterSignature=false must hide signature line in modern footer');

      // logoSource: 'none' suppresses vector/uploaded logo on modern template
      const noLogoHtml = await fetchPreviewHtml({
        ...baseSettings,
        headerStyle: 'prism_wave',
        reportTemplate: 'PRISM_WAVE',
        logoSource: 'none',
      });
      assert.ok(!noLogoHtml.includes('custom-logo-img'), 'logoSource="none" must not render uploaded logo');
      assert.ok(!noLogoHtml.includes('viewBox="0 0 80 80"'), 'logoSource="none" must not render vector emblem');

      console.log('  ✔ 6. All newly wired controls (method, showRangeBar, reportTitleFontSize, accreditationBadge, showLabLicense, emblemPlacement, showFooterSignature, logoSource) verified in live Chromium DOM.');
    }

    // 7. Regression: Global Search + Cross-Scope Commit (Appearance & Security) + Legacy watermarkEnabled round-trip
    {
      // 7a. Pure scope resolver across search, cross-tab edits & mixed-scope edits
      assert.equal(
        resolveDesignerPrimaryCommitScope({
          activeStep: 'STEP1_TEMPLATE',
          isSearching: true,
          isAppearanceDirty: false,
          isSecurityDirty: true,
        }),
        'security',
        'Searching from an appearance tab and editing a security/clinical setting must commit security scope'
      );
      assert.equal(
        resolveDesignerPrimaryCommitScope({
          activeStep: 'SECURITY_PANEL',
          isSearching: true,
          isAppearanceDirty: true,
          isSecurityDirty: false,
        }),
        'appearance',
        'Searching from security panel and editing an appearance setting must commit appearance scope'
      );
      assert.equal(
        resolveDesignerPrimaryCommitScope({
          activeStep: 'STEP1_TEMPLATE',
          isSearching: true,
          isAppearanceDirty: true,
          isSecurityDirty: true,
        }),
        'all',
        'Modifying both appearance and security settings (e.g. via Search or Quick Presets) must commit all scopes atomically'
      );
      assert.equal(
        resolveDesignerPrimaryCommitScope({
          activeStep: 'SECURITY_PANEL',
          isSearching: false,
          isAppearanceDirty: true,
          isSecurityDirty: false,
        }),
        'appearance',
        'Toggling any of the 8 appearance visibility switches inside SECURITY_PANEL must still be committable'
      );
      assert.equal(
        resolveDesignerPrimaryCommitScope({
          activeStep: 'STEP1_TEMPLATE',
          isSearching: false,
          isAppearanceDirty: true,
          isSecurityDirty: false,
        }),
        'appearance',
        'Normal appearance-only edit stays on appearance scope'
      );

      // 7b. End-to-end SQLite commit + re-hydration leaves ZERO dirty keys across both scopes (including legacy watermarkEnabled=true -> enableWatermark=false)
      await updateSettingsSql({
        watermarkEnabled: true,
        enableWatermark: true,
        enableQrCode: false,
        topMarginMm: 10,
      } as any);
      const baselineFromDb = await getSettingsSql();
      const baseSnap = hydrateSnapshotFromServerProfile(baselineFromDb as any, createInitialSnapshot(baselineFromDb as any));

      const mixedDraft = {
        ...baseSnap,
        topMarginMm: 14,
        enableWatermark: false,
        enableQrCode: true,
        showPreviousResults: !baseSnap.showPreviousResults,
      };
      const appDiff = computeDesignerSettingsDiff(baseSnap, mixedDraft, 'appearance');
      const secDiff = computeDesignerSettingsDiff(baseSnap, mixedDraft, 'security');
      assert.ok(appDiff.changedKeys.includes('topMarginMm'));
      assert.ok(secDiff.changedKeys.includes('enableWatermark'));
      assert.ok(secDiff.changedKeys.includes('enableQrCode'));
      assert.ok(secDiff.changedKeys.includes('showPreviousResults'));

      const scope = resolveDesignerPrimaryCommitScope({
        activeStep: 'STEP1_TEMPLATE',
        isSearching: true,
        isAppearanceDirty: appDiff.changedKeys.length > 0,
        isSecurityDirty: secDiff.changedKeys.length > 0,
      });
      assert.equal(scope, 'all');

      const commitDiff = computeDesignerSettingsDiff(baseSnap, mixedDraft, scope);
      const saved = await updateSettingsSql(commitDiff.patch);
      const reloaded = await getSettingsSql();
      assert.equal(reloaded.enableWatermark, false, 'Disabling enableWatermark must not revert due to stale legacy watermarkEnabled=true');
      assert.equal(reloaded.enableQrCode, true);
      assert.equal(reloaded.topMarginMm, 14);
      assert.equal(reloaded.showPreviousResults, mixedDraft.showPreviousResults);

      const postCommitBaseline = hydrateSnapshotFromServerProfile(saved as any, mixedDraft);
      const postAppDiff = computeDesignerSettingsDiff(postCommitBaseline, postCommitBaseline, 'appearance');
      const postSecDiff = computeDesignerSettingsDiff(postCommitBaseline, postCommitBaseline, 'security');
      assert.equal(postAppDiff.changedKeys.length, 0);
      assert.equal(postSecDiff.changedKeys.length, 0);

      // 7c. Static guard in PaperDesignerV2.tsx ensuring search edits are never blocked or silently skipped on Save
      const designerSrc = fs.readFileSync(
        path.join(rootDir, 'apps/web/src/components/workspace/PaperDesignerV2.tsx'),
        'utf8'
      );
      assert.ok(
        designerSrc.includes('resolveDesignerPrimaryCommitScope'),
        'PaperDesignerV2 must route Save via resolveDesignerPrimaryCommitScope'
      );
      assert.ok(
        designerSrc.includes('onClick={() => handleOpenCommitModal(primaryCommitScope)}'),
        'Primary Save button must commit primaryCommitScope rather than hardcoding activeStep'
      );
      assert.ok(
        designerSrc.includes('disabled={saving || !isAnyDirty}'),
        'Primary Save button must enable whenever any scope (appearance or security) is dirty'
      );
      console.log('  ✔ 7. Search cross-scope commit, leave-guard cleanliness & legacy watermarkEnabled persistence verified.');
    }

    // 8. Regression: Empty SQLite reportFooter must NOT fabricate phantom text in designer preview; enabling showFooter persists real reportFooter to SQLite
    {
      await updateSettingsSql({
        showFooter: false,
        reportFooter: '',
      } as any);
      const emptyFooterDb = await getSettingsSql();
      assert.equal(emptyFooterDb.reportFooter, '', 'Sanitized/empty reportFooter must remain empty in SQLite');

      const emptyInitSnap = createInitialSnapshot(emptyFooterDb as any);
      const emptyHydrated = hydrateSnapshotFromServerProfile(emptyFooterDb as any, emptyInitSnap);
      assert.equal(
        emptyInitSnap.reportFooter,
        '',
        'createInitialSnapshot must NOT fabricate DEFAULT_REPORT_FOOTER when DB reportFooter is empty'
      );
      assert.equal(
        emptyHydrated.reportFooter,
        '',
        'hydrateSnapshotFromServerProfile must NOT fabricate DEFAULT_REPORT_FOOTER when DB reportFooter is empty'
      );

      // Turning ON showFooter while reportFooter is empty populates DEFAULT_REPORT_FOOTER in draft and marks BOTH dirty
      const togglePatch = buildShowFooterTogglePatch(true, emptyHydrated.reportFooter);
      assert.equal(togglePatch.showFooter, true);
      assert.equal(togglePatch.reportFooter, DEFAULT_REPORT_FOOTER);

      const nextDraft = { ...emptyHydrated, ...togglePatch };
      const diff = computeDesignerSettingsDiff(emptyHydrated, nextDraft, 'appearance');
      assert.ok(diff.changedKeys.includes('showFooter'), 'showFooter must be in commit diff');
      assert.ok(
        diff.changedKeys.includes('reportFooter'),
        'reportFooter must be in commit diff so real printing renders the exact footer shown in preview'
      );

      await updateSettingsSql(diff.patch);
      const afterSave = await getSettingsSql();
      assert.equal(afterSave.showFooter, true);
      assert.equal(afterSave.reportFooter, DEFAULT_REPORT_FOOTER);

      const savedPreviewHtml = await fetchPreviewHtml({
        reportTemplate: 'SANA_EDITORIAL_SWEEP',
        headerStyle: 'sana_editorial_sweep',
        showFooter: afterSave.showFooter,
        reportFooter: afterSave.reportFooter,
      });
      assert.ok(
        savedPreviewHtml.includes(DEFAULT_REPORT_FOOTER),
        'Saved reportFooter must render identically in preview and print'
      );

      // Explicit clearing to empty string must remain empty after reload (no phantom resurrection)
      await updateSettingsSql({ reportFooter: '' } as any);
      const clearedDb = await getSettingsSql();
      const clearedSnap = hydrateSnapshotFromServerProfile(clearedDb as any, nextDraft);
      assert.equal(clearedSnap.reportFooter, '', 'Explicitly cleared reportFooter must stay empty after reload');

      console.log('  ✔ 8. reportFooter WYSIWYG parity (no phantom default on empty DB + atomic save when enabling showFooter) verified.');
    }
  } finally {
    await page.close().catch(() => {});
    await closeSharedBrowser().catch(() => {});
  }

  console.log('\n🎉 ALL Full Report Design System Live Chromium DOM & Pixel Tests PASSED!');
}

run()
  .catch((err) => {
    console.error('❌ designerFullSystemLiveDom.test.ts failed:', err);
    process.exit(1);
  })
  .finally(() => {
    if (ownsTempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignore Windows SQLite lock cleanup
      }
    }
  });
