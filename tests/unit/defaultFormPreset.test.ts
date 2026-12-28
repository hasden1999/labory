import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';

const require = createRequire(import.meta.url);
const ownsTempDir = !process.env.DATABASE_URL;
const tempDir = ownsTempDir
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-default-form-preset-'))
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
  console.log('🧪 Running Default Report Form Preset Verification Tests...');

  const { DEFAULT_LAB_PROFILE } = await import('../../apps/web/src/components/LabContext');
  const {
    createInitialSnapshot,
    hydrateSnapshotFromServerProfile,
    buildResetDesignSnapshot,
    computeDesignerSettingsDiff,
  } = await import('../../apps/web/src/components/workspace/designer/designerState');
  const {
    readPrintColorMode,
    readReceiptDisplayMode,
    readUnitFontWeight,
    readRefRangeFontWeight,
  } = await import('../../apps/web/src/lib/printDesignExtensions');
  const { initDbWAL } = await import('../../apps/web/src/lib/prisma');
  const { getSettingsSql, hydrateSettingsFromRow } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
  const { ARCHITECTURAL_HEADER_OPTIONS } = await import('@lab-manager/domain');
  const { POST: postPreview } = await import('../../apps/web/src/app/api/templates/preview/route');

  await initDbWAL();

  const serverDefaults = await getSettingsSql();
  const initialSnap = createInitialSnapshot(DEFAULT_LAB_PROFILE);
  const hydratedSnap = hydrateSnapshotFromServerProfile(serverDefaults as any, initialSnap);
  const resetSnap = buildResetDesignSnapshot({
    ...initialSnap,
    headerStyle: 'default',
    reportTemplate: 'CLASSIC',
    primaryColor: '#000000',
    fontFamily: 'Cairo',
    tableStyle: 'grid',
    showReportBorder: true,
    showFooter: true,
    showFooterSignature: true,
  });

  const assertExpectedDefaults = (label: string, obj: Record<string, any>) => {
    // Section 1: Template & Colors (Sana Editorial Sweep / المدار المطبعي + Royal Navy preserved)
    assert.equal(obj.headerStyle, 'sana_editorial_sweep', `${label}: headerStyle`);
    assert.equal(obj.reportTemplate, 'SANA_EDITORIAL_SWEEP', `${label}: reportTemplate`);
    assert.equal(obj.paperSize, 'A4', `${label}: paperSize`);
    assert.equal(obj.primaryColor, '#1e3a8a', `${label}: primaryColor (Royal Navy)`);
    assert.equal(obj.secondaryColor, '#3b82f6', `${label}: secondaryColor (Royal Navy)`);
    assert.equal(obj.headerBgColor, '#1e3a8a', `${label}: headerBgColor`);
    assert.equal(obj.labNameColor, '#1e3a8a', `${label}: labNameColor`);

    // Section 2: Identity, Logo & Motif
    assert.equal(obj.labNameFontSize, 30, `${label}: labNameFontSize`);
    assert.equal(obj.labNameAlignment, 'RIGHT', `${label}: labNameAlignment`);
    assert.equal(obj.labNameStyle, 'BOLD', `${label}: labNameStyle`);
    assert.equal(obj.logoSource, 'library', `${label}: logoSource`);
    assert.equal(obj.emblemId, 'dna_orb_crest', `${label}: emblemId (DNA Orbit)`);
    assert.equal(obj.headerMotif, 'ecg', `${label}: headerMotif (ECG pulse)`);
    assert.equal(obj.showEdgeArt, true, `${label}: showEdgeArt`);

    // Section 3: Patient Box, Table & Typography
    assert.equal(obj.patientLayout, 'cards', `${label}: patientLayout`);
    assert.equal(obj.tableStyle, 'zebra', `${label}: tableStyle`);
    assert.equal(obj.tableHeadStyle, 'gradient', `${label}: tableHeadStyle`);
    assert.equal(obj.tableRowSpacing, 'RELAXED', `${label}: tableRowSpacing`);
    assert.equal(obj.tableZebraStriping, true, `${label}: tableZebraStriping`);
    assert.equal(obj.groupByCategory, false, `${label}: groupByCategory`);
    assert.equal(obj.tableRowBorders, false, `${label}: tableRowBorders`);
    assert.equal(obj.fontSize, 'LARGE', `${label}: fontSize`);
    assert.equal(obj.fontFamily, 'Alexandria', `${label}: fontFamily`);
    assert.equal(obj.headerFontFamily, 'Alexandria', `${label}: headerFontFamily`);
    assert.equal(obj.testNameFontWeight, 'bold', `${label}: testNameFontWeight`);
    assert.equal(obj.resultValueFontWeight, 'bold', `${label}: resultValueFontWeight`);
    assert.equal(readUnitFontWeight(obj), 'bold', `${label}: unitFontWeight`);
    assert.equal(readRefRangeFontWeight(obj), 'bold', `${label}: refRangeFontWeight`);
    assert.equal(obj.testNameFontSize, 14, `${label}: testNameFontSize`);
    assert.equal(obj.resultValueFontSize, 14.5, `${label}: resultValueFontSize`);
    assert.equal(obj.unitFontSize, 13, `${label}: unitFontSize`);
    assert.equal(obj.refRangeFontSize, 13, `${label}: refRangeFontSize`);
    assert.equal(obj.patientNameFontSize, 16, `${label}: patientNameFontSize`);
    assert.equal(obj.patientInfoFontSize, 12, `${label}: patientInfoFontSize`);

    // Section 4: Paper, Print, Receipt & Footer
    assert.equal(readPrintColorMode(obj), 'COLOR', `${label}: printColorMode`);
    assert.equal(readReceiptDisplayMode(obj), 'DETAILED', `${label}: receiptDisplayMode`);
    assert.equal(obj.topMarginMm, 6, `${label}: topMarginMm`);
    assert.equal(obj.bottomMarginMm, 5, `${label}: bottomMarginMm`);
    assert.equal(obj.leftMarginMm, 3, `${label}: leftMarginMm`);
    assert.equal(obj.rightMarginMm, 3, `${label}: rightMarginMm`);
    assert.equal(obj.showReportBorder, false, `${label}: showReportBorder`);
    assert.equal(obj.showFooter, false, `${label}: showFooter`);
    assert.equal(obj.showFooterSignature, false, `${label}: showFooterSignature`);
    assert.equal(obj.contactFontSize, 12.5, `${label}: contactFontSize`);
    assert.equal(obj.footerContactStyle, 'ribbon', `${label}: footerContactStyle`);
  };

  assert.equal(DEFAULT_LAB_PROFILE.lockReportsAfterPrint, false, 'DEFAULT_LAB_PROFILE: lockReportsAfterPrint must default to false');
  assert.equal(serverDefaults.lockReportsAfterPrint, false, 'getSettingsSql(): lockReportsAfterPrint must default to false');
  assert.equal(DEFAULT_LAB_PROFILE.defaultLanDeviceRole, 'ADMIN', 'DEFAULT_LAB_PROFILE: defaultLanDeviceRole must default to ADMIN (full permissions)');
  assert.equal(serverDefaults.defaultLanDeviceRole, 'ADMIN', 'getSettingsSql(): defaultLanDeviceRole must default to ADMIN (full permissions)');

  assertExpectedDefaults('DEFAULT_LAB_PROFILE', DEFAULT_LAB_PROFILE as any);
  assertExpectedDefaults('getSettingsSql()', serverDefaults as any);
  assertExpectedDefaults('createInitialSnapshot()', initialSnap as any);
  assertExpectedDefaults('hydrateSnapshotFromServerProfile()', hydratedSnap as any);
  assertExpectedDefaults('buildResetDesignSnapshot()', resetSnap as any);

  // Zero diff between initial snapshot from server defaults and server-hydrated snapshot on fresh boot
  const freshServerInit = createInitialSnapshot(serverDefaults as any);
  const freshDiff = computeDesignerSettingsDiff(freshServerInit, hydratedSnap, 'appearance');
  assert.deepEqual(
    freshDiff.changedKeys,
    [],
    `Fresh boot must have zero appearance diff between createInitialSnapshot(server) & hydrateSnapshotFromServerProfile(server), got: ${freshDiff.changedKeys.join(', ')}`
  );

  // Render live preview HTML with fresh server defaults + minimal lab identity/contact to verify visual output
  const previewRes = await postPreview(
    new Request('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'normal',
        settings: {
          ...serverDefaults,
          labName: 'مختبر النخبة التخصصي',
          phone: '07701234567',
          address: 'بغداد - المنصور',
        },
      }),
    }) as any
  );
  assert.equal(previewRes.status, 200, 'Preview with default preset must return 200');
  const previewData = await previewRes.json();
  const html: string = previewData.html || '';

  assert.ok(html.includes('alexandria-arabic-700.woff2'), 'Preview must load offline Alexandria bold font');
  assert.ok(
    html.includes('path d="M0,0 L72,0 C46,30 24,52 0,72 Z" fill="#1e3a8a"'),
    'Preview must render Sana Editorial Sweep (المدار المطبعي) top-left wave in Royal Navy'
  );
  assert.ok(
    html.includes('path d="M240,60 L132,60 C172,44 208,30 240,14 Z" fill="#1e3a8a"'),
    'Preview must render Sana Editorial Sweep bottom-right wave in Royal Navy'
  );
  assert.ok(html.includes('stroke-dasharray="14 5"'), 'Preview must render DNA Orbit vector emblem');
  assert.ok(html.includes('L86,8 L96,58'), 'Preview must render ECG pulse scientific motif');
  assert.ok(html.includes('font-size:30px; color:#1e3a8a;'), 'Preview must render labName at 30px in Royal Navy');
  assert.ok(html.includes('border-bottom:2.5px solid #3b82f6'), 'Preview must apply BOLD labName style underline');
  assert.ok(html.includes('linear-gradient(90deg, #1e3a8a, #3b82f6)'), 'Preview must render gradient table header & bottom ribbon');
  assert.ok(html.includes('background-color: #edf2f7;'), 'Preview must render zebra striping on alternating rows');
  assert.ok(html.includes('padding: 11px 14px;'), 'Preview must apply RELAXED row spacing');
  assert.ok(html.includes('font-size: 16px;'), 'Preview must render patient name at 16px');
  assert.ok(html.includes('font-size: 14px; font-weight: 800;'), 'Preview must render bold 14px test names');
  assert.ok(html.includes('font-size: 14.5px;'), 'Preview must render 14.5px result values');
  assert.ok(html.includes('font-size: 13px; font-weight: 800;'), 'Preview must render bold 13px units and reference ranges');
  assert.ok(html.includes('font-size:12.5px;'), 'Preview must render bottom contact bar at 12.5px');
  assert.ok(html.includes('border: none !important;'), 'Preview must disable outer report border');
  assert.ok(!html.includes('هذا التقرير تم إخراجه'), 'Preview must hide official footer text when showFooter=false');
  assert.ok(!html.includes('التوقيع والاعتماد'), 'Preview must hide signature line when showFooterSignature=false');

  // Verify Req 1: Designer Step1 displays first 6 New Architectural School presets before "كل القوالب"
  const rootDir = path.resolve(__dirname, '..', '..');
  const step1Src = fs.readFileSync(
    path.join(rootDir, 'apps', 'web', 'src', 'components', 'workspace', 'designer', 'Step1TemplateColors.tsx'),
    'utf8'
  );
  assert.ok(
    step1Src.includes('ARCHITECTURAL_HEADER_OPTIONS.slice(0, 6)'),
    'Step1TemplateColors must feature the first 6 new architectural templates before expanding all templates'
  );
  assert.ok(
    step1Src.includes('ArchitecturalPresetCard'),
    'Step1TemplateColors must render the featured 6 architectural cards'
  );
  assert.ok(
    !step1Src.includes('CURATED_SIX_PRESETS'),
    'Step1TemplateColors must no longer show the old legacy 6 presets before expanding all templates'
  );
  assert.deepEqual(
    ARCHITECTURAL_HEADER_OPTIONS.slice(0, 6).map((o) => o.id),
    [
      'sana_editorial_sweep',
      'swiss_vertical_spine',
      'royal_guilloche_crest',
      'bio_hex_molecular',
      'organic_liquid_wave',
      'diplomatic_bilingual',
    ],
    'First 6 architectural templates order must start with sana_editorial_sweep (المدار المطبعي)'
  );

  // Verify Req 2: First-run onboarding modal hides all template names & template picker and defaults to Sana Editorial Sweep
  const onboardingSrc = fs.readFileSync(
    path.join(rootDir, 'apps', 'web', 'src', 'components', 'LabOnboardingModal.tsx'),
    'utf8'
  );
  assert.ok(
    onboardingSrc.includes("DEFAULT_FIRST_RUN_TEMPLATE = 'SANA_EDITORIAL_SWEEP'"),
    'LabOnboardingModal must auto-assign SANA_EDITORIAL_SWEEP for fresh installs'
  );
  assert.ok(
    onboardingSrc.includes("DEFAULT_FIRST_RUN_HEADER_STYLE = 'sana_editorial_sweep'"),
    'LabOnboardingModal must auto-assign sana_editorial_sweep for fresh installs'
  );
  for (const forbiddenLabel of [
    'DIGITAL_TEMPLATES',
    'قالب التصميم الرقمي',
    'المدار المطبعي',
    'الطية السداسية',
    'كلاسيكي أكاديمي',
    'عصري حديث',
    'مؤسسي فخم',
    'مدمج مقتصد',
  ]) {
    assert.ok(
      !onboardingSrc.includes(forbiddenLabel),
      `LabOnboardingModal must never display form names or template picker (${forbiddenLabel})`
    );
  }

  // Verify Req 3: Existing users' settings remain 100% untouched during hydration/upgrades
  const legacyClassicNoExt = hydrateSettingsFromRow({
    id: 'singleton',
    labName: 'مختبر قديم',
    reportTemplate: 'CLASSIC',
    fontFamily: 'Cairo',
    extendedJson: null,
  });
  assert.equal(legacyClassicNoExt.reportTemplate, 'CLASSIC', 'Existing CLASSIC user reportTemplate must not change');
  assert.equal(legacyClassicNoExt.headerStyle, 'default', 'Existing CLASSIC user without extended.headerStyle must stay default (not drift to sana_editorial_sweep)');

  const legacyWaveNoHeaderStyle = hydrateSettingsFromRow({
    id: 'singleton',
    labName: 'مختبر سابق',
    reportTemplate: 'SUSPENDED_WAVE_ORB',
    fontFamily: 'Almarai',
    extendedJson: JSON.stringify({ isConfigured: true, primaryColor: '#0284c7' }),
  });
  assert.equal(legacyWaveNoHeaderStyle.reportTemplate, 'SUSPENDED_WAVE_ORB', 'Existing SUSPENDED_WAVE_ORB user reportTemplate must remain unchanged');
  assert.equal(legacyWaveNoHeaderStyle.headerStyle, 'suspended_wave_orb', 'Existing SUSPENDED_WAVE_ORB user headerStyle must derive from stored template');
  assert.equal(legacyWaveNoHeaderStyle.primaryColor, '#0284c7', 'Existing user primaryColor must remain unchanged');

  const existingBioHex = hydrateSettingsFromRow({
    id: 'singleton',
    labName: 'مختبر قائم',
    reportTemplate: 'BIO_HEX_MOLECULAR',
    fontFamily: 'Alexandria',
    extendedJson: JSON.stringify({
      isConfigured: true,
      headerStyle: 'bio_hex_molecular',
      primaryColor: '#0e7490',
      lockReportsAfterPrint: true,
    }),
  });
  assert.equal(existingBioHex.reportTemplate, 'BIO_HEX_MOLECULAR', 'Existing BIO_HEX_MOLECULAR user must remain untouched');
  assert.equal(existingBioHex.headerStyle, 'bio_hex_molecular', 'Existing BIO_HEX_MOLECULAR headerStyle must remain untouched');
  assert.equal(existingBioHex.primaryColor, '#0e7490', 'Existing BIO_HEX_MOLECULAR primaryColor must remain untouched');
  assert.equal(existingBioHex.lockReportsAfterPrint, true, 'Existing user with explicit lockReportsAfterPrint=true must stay true');

  const freshSeedRow = hydrateSettingsFromRow({
    id: 'singleton',
    labName: '',
    reportTemplate: 'SANA_EDITORIAL_SWEEP',
    fontFamily: 'Alexandria',
    fontSize: 'LARGE',
    printRangeScope: 'APPLICABLE_ONLY',
    enableWatermark: true,
    extendedJson: '{"isConfigured":false}',
  });
  assert.equal(freshSeedRow.lockReportsAfterPrint, false, 'Fresh install seed must keep lockReportsAfterPrint=false');
  assertExpectedDefaults('hydrateSettingsFromRow(freshSeedRow)', freshSeedRow as any);

  // Verify both installer seed sanitizers set SANA_EDITORIAL_SWEEP for fresh installs
  for (const rel of ['tools/build-standalone-installer.js', 'tools/build-legacy-installer.js']) {
    const installerSrc = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    assert.ok(
      installerSrc.includes("reportTemplate = 'SANA_EDITORIAL_SWEEP'"),
      `${rel} must seed fresh installs with SANA_EDITORIAL_SWEEP`
    );
  }

  console.log('✅ Default Report Form Preset Verification Tests passed!');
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
