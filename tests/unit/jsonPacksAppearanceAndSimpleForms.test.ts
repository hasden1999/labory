import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  APPEARANCE_PACK_TYPE,
  buildAppearanceApplyPatch,
  buildAppearancePackFromState,
  buildRestoreAppearanceFromBaselinePatch,
  computeAppearancePackConflicts,
  importLegacyAppearanceJsonSafely,
  isAppearanceModifiedFromBaseline,
  isFullRowFlexibleSupervisorsMode,
  parseAndValidateAppearancePack,
  renderFlexibleSupervisorsHtml,
  renderSideOrnamentHtml,
  resolveImportedAppearanceSampleIdColor,
} from '../../apps/web/src/lib/appearanceThemePack';
import {
  MAX_CUSTOM_SIMPLE_FORMS,
  SIMPLE_TEST_FORM_PACK_TYPE,
  applyLocalEditToCustomSimpleForm,
  buildExplicitNormalPresetValues,
  buildIndependentCopySimpleTestFormPack,
  buildInitialValuesForSimpleForm,
  buildPreviewSampleValuesForSimpleForm,
  createEmptyCustomSimpleFormsRegistry,
  detectSimpleTestFormConflicts,
  evaluateCustomSimpleFormField,
  exportCustomSimpleFormAsPack,
  formatSimpleFormPartialInstallWarning,
  hasEffectiveCustomSimpleFormResult,
  hasEffectiveCustomSimpleFormValues,
  isBuiltInCatalogTest,
  parseAndValidateSimpleTestFormPack,
  parseCustomSimpleFormResult,
  prepareSimpleTestFormImportExecution,
  renderCustomSimpleFormBodyHtml,
  resolveCustomSimpleFormForTest,
  restoreCustomSimpleFormToBaseline,
  sanitizeCustomSimpleFormsRegistry,
  serializeCustomSimpleFormResult,
  suggestUniqueSimpleFormPackId,
  summarizeCustomSimpleFormResult,
  upsertCustomSimpleFormInRegistry,
} from '../../apps/web/src/lib/customSimpleForms';
import {
  DEFAULT_REPORT_FOOTER,
  createInitialSnapshot,
  hydrateSnapshotFromServerProfile,
  mergeImportedSnapshot,
} from '../../apps/web/src/components/workspace/designer/designerState';
import { DEFAULT_LAB_PROFILE } from '../../apps/web/src/components/LabContext';
import { hydrateSettingsFromRow } from '../../apps/web/src/lib/repos/settingsLicenseRepo';
import {
  HEADER_STYLE_TO_TEMPLATE_MAP,
  renderPatientMetaBox,
  renderPrintHeader,
  renderReportWatermarkLayer,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintHeader';
import { renderArchitecturalHeader } from '../../apps/web/src/app/api/samples/[id]/print/ArchitecturalTemplates';
import { renderUnifiedReportFooter } from '../../apps/web/src/app/api/samples/[id]/print/ReportFooterBuilder';
import { renderPrintBodyPages } from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

const repoRoot = path.resolve(__dirname, '..', '..');
const examplesDir = path.join(repoRoot, 'docs', 'json-packs', 'examples');

function readExampleJson(filename: string): string {
  return fs.readFileSync(path.join(examplesDir, filename), 'utf8');
}

function run() {
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`  ✅ [${passed}] ${name}`);
  };

  console.log('🧪 Running JSON Packs (Appearance-Only + Simple Custom Test Forms) Unit Suite...');

  // 1. Validate ALL synthetic example files in docs/json-packs/examples/
  check('All 4 synthetic AI example JSON files validate cleanly against strict schemas', () => {
    const appClassic = parseAndValidateAppearancePack(
      readExampleJson('appearance-classic-dual-supervisors.json')
    );
    assert.equal(appClassic.ok, true, `Classic appearance example failed: ${appClassic.errors.join('; ')}`);
    assert.equal(appClassic.pack?.packType, APPEARANCE_PACK_TYPE);
    assert.equal(appClassic.pack?.appearance.sideOrnamentStyle, 'classic_vine');
    assert.equal(appClassic.pack?.appearance.supervisorsLayout?.mode, 'split_edges');

    const appA5 = parseAndValidateAppearancePack(
      readExampleJson('appearance-a5-modern-compact.json')
    );
    assert.equal(appA5.ok, true, `A5 appearance example failed: ${appA5.errors.join('; ')}`);
    assert.equal(appA5.pack?.appearance.paperSize, 'A5');

    const formBreast = parseAndValidateSimpleTestFormPack(
      readExampleJson('simple-form-breast-discharge.json')
    );
    assert.equal(formBreast.ok, true, `Breast discharge example failed: ${formBreast.errors.join('; ')}`);
    assert.equal(formBreast.pack?.packType, SIMPLE_TEST_FORM_PACK_TYPE);
    assert.equal(formBreast.pack?.formDefinition.fields.length, 4);

    const formEar = parseAndValidateSimpleTestFormPack(
      readExampleJson('simple-form-ear-swab.json')
    );
    assert.equal(formEar.ok, true, `Ear swab example failed: ${formEar.errors.join('; ')}`);
  });

  // 2. Path 1 strict security & anti-identity / anti-PHI enforcement
  check('Path 1 rejects HTML/CSS/JS, URLs, prototype pollution, unknown fonts, and identity/PHI fields', () => {
    const validBase = JSON.parse(readExampleJson('appearance-classic-dual-supervisors.json'));

    // Forbidden identity & PHI keys
    for (const forbiddenKey of ['labName', 'supervisors', 'phone', 'logoUrl', 'patientName', 'reportFooter']) {
      const bad = JSON.parse(JSON.stringify(validBase));
      bad.appearance[forbiddenKey] = 'Forbidden Value';
      const res = parseAndValidateAppearancePack(bad);
      assert.equal(res.ok, false, `Expected forbidden key "${forbiddenKey}" to be rejected`);
    }

    // HTML / script / external URL / data URI injection
    const xssPayload = JSON.parse(JSON.stringify(validBase));
    xssPayload.meta.nameAr = '<script>alert(1)</script>';
    assert.equal(parseAndValidateAppearancePack(xssPayload).ok, false);

    const urlPayload = JSON.parse(JSON.stringify(validBase));
    urlPayload.meta.description = 'Check https://evil.example.com/payload.css';
    assert.equal(parseAndValidateAppearancePack(urlPayload).ok, false);

    const dataUriPayload = JSON.parse(JSON.stringify(validBase));
    dataUriPayload.meta.nameEn = 'data:image/svg+xml;base64,PHN2Zz4=';
    assert.equal(parseAndValidateAppearancePack(dataUriPayload).ok, false);

    // Prototype pollution key in raw JSON string
    const protoRaw = '{"packType":"labryo.appearance.v1","schemaVersion":1,"meta":{"packId":"custom-theme-proto","nameAr":"اختبار","version":1},"appearance":{"__proto__":{"polluted":true},"primaryColor":"#1e3a8a"}}';
    assert.equal(parseAndValidateAppearancePack(protoRaw).ok, false);

    // Unknown external font rejected
    const badFont = JSON.parse(JSON.stringify(validBase));
    badFont.appearance.fontFamily = 'ExternalWebFontPro';
    assert.equal(parseAndValidateAppearancePack(badFont).ok, false);

    // Oversized payload (> 48KB) rejected
    const oversized = JSON.stringify({
      ...validBase,
      meta: { ...validBase.meta, description: 'A'.repeat(55_000) },
    });
    assert.equal(parseAndValidateAppearancePack(oversized).ok, false);
  });

  // 3. Path 1 export (zero identity leakage), conflict diff, import, local edit, and restore baseline
  check('Path 1 exports appearance-only JSON, preserves lab identity on apply, supports local edit & restore', () => {
    const labStateWithIdentity = {
      labName: 'Synthetic Demo Lab',
      labSubtitle: 'Clinical Diagnostics Demo',
      supervisors: [
        { name: 'Synthetic Director One', title: 'Microbiology' },
        { name: 'Synthetic Director Two', title: 'Clinical Chemistry' },
      ],
      phone: '0000000000',
      whatsappNumber: '0000000001',
      address: 'Demo Street 1',
      logoUrl: 'data:image/png;base64,iVBORw0KGgo=',
      reportFooter: 'Synthetic Footer Notice',
      headerStyle: 'sana_editorial_sweep',
      paperSize: 'A4',
      primaryColor: '#1e3a8a',
      secondaryColor: '#3b82f6',
      fontFamily: 'Alexandria',
      headerFontFamily: 'Alexandria',
      sideOrnamentStyle: 'none',
      sideOrnamentColor: '#1e3a8a',
      sideOrnamentWidthPx: 18,
    };

    const exported = buildAppearancePackFromState(labStateWithIdentity, {
      nameAr: 'مظهر مصدّر للاختبار',
    });
    const exportedJson = JSON.stringify(exported);
    assert.equal(exportedJson.includes('Synthetic Demo Lab'), false, 'Lab name must never leak into appearance export');
    assert.equal(exportedJson.includes('Synthetic Director One'), false, 'Supervisors must never leak');
    assert.equal(exportedJson.includes('data:image/png'), false, 'Logo data URI must never leak');
    assert.equal(parseAndValidateAppearancePack(exported).ok, true);

    const parsedClassic = parseAndValidateAppearancePack(
      readExampleJson('appearance-classic-dual-supervisors.json')
    );
    assert.ok(parsedClassic.ok && parsedClassic.pack);

    const conflicts = computeAppearancePackConflicts(parsedClassic.pack, labStateWithIdentity);
    assert.ok(conflicts.changes.length > 0);
    assert.ok(conflicts.preservedIdentityLabelsAr.length >= 3);

    const { patch, baseline } = buildAppearanceApplyPatch(
      parsedClassic.pack,
      HEADER_STYLE_TO_TEMPLATE_MAP
    );
    const appliedState = { ...labStateWithIdentity, ...patch };
    assert.equal(appliedState.labName, 'Synthetic Demo Lab');
    assert.equal(appliedState.supervisors.length, 2);
    assert.equal(appliedState.logoUrl, 'data:image/png;base64,iVBORw0KGgo=');
    assert.equal(appliedState.sideOrnamentStyle, 'classic_vine');
    assert.equal(appliedState.supervisorsLayout.mode, 'split_edges');
    assert.equal(isAppearanceModifiedFromBaseline(appliedState, baseline), false);

    // Local edit by lab owner
    const locallyEdited = {
      ...appliedState,
      primaryColor: '#059669',
      supervisorsLayout: {
        ...appliedState.supervisorsLayout,
        primaryNameFontSizePx: 18,
        secondaryNameFontSizePx: 13,
      },
    };
    assert.equal(isAppearanceModifiedFromBaseline(locallyEdited, baseline), true);

    // Restore from immutable baseline without touching lab identity
    const restorePatch = buildRestoreAppearanceFromBaselinePatch(baseline, HEADER_STYLE_TO_TEMPLATE_MAP);
    assert.ok(restorePatch);
    const restored = { ...locallyEdited, ...restorePatch };
    assert.equal(restored.primaryColor, '#1e3a8a');
    assert.equal(restored.supervisorsLayout.primaryNameFontSizePx, 15);
    assert.equal(restored.labName, 'Synthetic Demo Lab');
    assert.equal(isAppearanceModifiedFromBaseline(restored, baseline), false);
  });

  // 4. Path 1 Print Hooks: dual side-by-side supervisors + independent sizes + side ornaments + zero legacy drift
  check('Path 1 PDF/HTML hooks render dual side-by-side supervisors & side ornaments with zero drift when unset', () => {
    const legacySettings = {
      headerStyle: 'sana_editorial_sweep',
      reportTemplate: 'SANA_EDITORIAL_SWEEP',
      primaryColor: '#1e3a8a',
      secondaryColor: '#3b82f6',
      showEdgeArt: true,
      ownerPlacement: 'header',
      showDoctorInfo: true,
    };

    const legacyWm = renderReportWatermarkLayer(legacySettings, 'A4');
    assert.equal(legacyWm.includes('data-side-ornament'), false, 'Legacy watermark must have zero side ornament when unset');

    const legacyArchHdr = renderArchitecturalHeader({
      settings: legacySettings,
      safeLabName: 'Legacy Lab',
      safeLabSubtitle: 'Sub',
      safeAddress: '',
      safePhone: '',
      safeDocName: 'Director A',
      safeDocTitle: 'Pathology',
      supervisors: [
        { name: 'Director A', title: 'Microbiology' },
        { name: 'Director B', title: 'Clinical Chemistry' },
      ],
      safeLicense: '',
      showLabName: true,
      labNameFontSize: 24,
      labNameColor: '#1e3a8a',
      labNameAlignment: 'RIGHT',
      labNameStyle: 'BOLD',
      showLabSubtitle: true,
      showContactInfo: false,
      showDoctorInfo: true,
      qrEnabled: false,
      qrPosition: 'HEADER',
      showBarcode: false,
      barcodePosition: 'HEADER',
      sampleNumber: '2026-100',
      template: 'SANA_EDITORIAL_SWEEP',
      primaryCol: '#1e3a8a',
      qrSvgHtml: '',
      barcodeSvgHtml: '',
      paperSize: 'A4',
    });
    assert.equal(legacyArchHdr.includes('data-supervisors-layout'), false, 'Legacy header must not activate flexible supervisor block when unset');

    // Now enable flexible side ornament + dual side-by-side supervisors with independent name sizes
    const customSettings = {
      ...legacySettings,
      sideOrnamentStyle: 'classic_vine',
      sideOrnamentColor: '#2b2d6e',
      sideOrnamentWidthPx: 20,
      ownerPlacement: 'both',
      supervisorsLayout: {
        mode: 'split_edges',
        placement: 'both',
        primaryNameFontSizePx: 17,
        secondaryNameFontSizePx: 13,
        titleFontSizePx: 11,
        distribution: 'space_between',
        gapPx: 24,
        showDivider: true,
        alignment: 'center',
      },
      a5Overrides: {
        primaryNameFontSizePx: 13.5,
        secondaryNameFontSizePx: 11,
        sideOrnamentWidthPx: 12,
      },
    };

    const sideHtml = renderSideOrnamentHtml(customSettings, 'A4');
    assert.ok(sideHtml.includes('data-side-ornament="classic_vine"'));
    assert.ok(sideHtml.includes('labryoSideOrn_classic_vine_20_right'));
    assert.ok(sideHtml.includes('labryoSideOrn_classic_vine_20_left'));

    const customWm = renderReportWatermarkLayer(customSettings, 'A4');
    assert.ok(customWm.includes('data-side-ornament="classic_vine"'));

    const dualA4 = renderFlexibleSupervisorsHtml(
      [
        { name: 'Synthetic Sup Right', title: 'Microbiology' },
        { name: 'Synthetic Sup Left', title: 'Clinical Chemistry' },
      ],
      customSettings,
      { paperSize: 'A4', nameColor: '#1e3a8a', titleColor: '#334155' }
    );
    assert.ok(dualA4 && dualA4.includes('data-supervisors-layout="split_edges"'));
    assert.ok(dualA4.includes('font-size:17px'));
    assert.ok(dualA4.includes('font-size:13px'));
    assert.ok(dualA4.includes('data-supervisor-slot="1"') && dualA4.includes('data-supervisor-slot="2"'));

    const dualA5 = renderFlexibleSupervisorsHtml(
      [
        { name: 'Synthetic Sup Right', title: 'Microbiology' },
        { name: 'Synthetic Sup Left', title: 'Clinical Chemistry' },
      ],
      customSettings,
      { paperSize: 'A5', nameColor: '#1e3a8a', titleColor: '#334155' }
    );
    assert.ok(dualA5 && dualA5.includes('font-size:13.5px') && dualA5.includes('font-size:11px'));

    const footerHtml = renderUnifiedReportFooter({
      settings: customSettings,
      template: 'SANA_EDITORIAL_SWEEP',
      paperSize: 'A4',
      isPreprinted: false,
      showFooter: true,
      showFooterSignature: true,
      showLabName: true,
      showContactInfo: false,
      showDoctorInfo: true,
      qrEnabled: false,
      qrPosition: 'HEADER',
      showBarcode: false,
      barcodePosition: 'HEADER',
      sampleNumber: '2026-100',
      qrSvgHtml: '',
      primaryCol: '#1e3a8a',
      borderColor: '#cbd5e1',
      safeFooter: 'Footer Note',
      safeLabName: 'Synthetic Lab',
      safeAddress: '',
      safePhone: '',
      supervisors: [
        { name: 'Synthetic Sup Right', title: 'Microbiology' },
        { name: 'Synthetic Sup Left', title: 'Clinical Chemistry' },
      ],
      safeDocName: 'Synthetic Sup Right',
      safeDocTitle: 'Microbiology',
    });
    assert.ok(footerHtml.includes('data-supervisors-layout="split_edges"'));
    assert.ok(footerHtml.includes('font-size:17px') && footerHtml.includes('font-size:13px'));

    const classicHeaderWithDualSups = renderPrintHeader({
      settings: { ...customSettings, headerStyle: 'default', reportTemplate: 'CLASSIC' },
      safeLabName: 'Synthetic Lab',
      safeLabSubtitle: 'Diagnostics',
      safeAddress: '',
      safePhone: '',
      safeDocName: 'Synthetic Sup Right',
      safeDocTitle: 'Microbiology',
      supervisors: [
        { name: 'Synthetic Sup Right', title: 'Microbiology' },
        { name: 'Synthetic Sup Left', title: 'Clinical Chemistry' },
      ],
      safeLicense: '',
      template: 'CLASSIC',
      headerStyle: 'default',
      primaryCol: '#1e3a8a',
      paperSize: 'A4',
    });
    assert.ok(classicHeaderWithDualSups.includes('data-supervisors-layout="split_edges"'));
  });

  // 5. Path 2 strict validation & built-in clinical form protection
  check('Path 2 rejects built-in reserved codes (CBC/GUE/HVS), code/URL injection, and invalid namespaces', () => {
    const validBreast = JSON.parse(readExampleJson('simple-form-breast-discharge.json'));

    for (const reservedCode of ['CBC', 'GUE', 'HVS', 'SFA', 'AMH', 'BHCG']) {
      const bad = JSON.parse(JSON.stringify(validBreast));
      bad.testCatalog.code = reservedCode;
      assert.equal(parseAndValidateSimpleTestFormPack(bad).ok, false, `Reserved code ${reservedCode} must fail`);
    }

    const badNs = JSON.parse(JSON.stringify(validBreast));
    badNs.meta.packId = 'breast-form-1';
    assert.equal(parseAndValidateSimpleTestFormPack(badNs).ok, false);

    const xssField = JSON.parse(JSON.stringify(validBreast));
    xssField.formDefinition.fields[0].label = '<img src=x onerror=alert(1)>';
    assert.equal(parseAndValidateSimpleTestFormPack(xssField).ok, false);

    const urlOption = JSON.parse(JSON.stringify(validBreast));
    urlOption.formDefinition.fields[3].options.push('https://malicious.invalid/test');
    assert.equal(parseAndValidateSimpleTestFormPack(urlOption).ok, false);
  });

  // 6. Path 2 full lifecycle: conflicts, import, entry, local edit, restore, & frozen historical report printing
  check('Path 2 supports conflicts, local edits, baseline restore, and protects historical results in PrintBody', () => {
    const parsedBreast = parseAndValidateSimpleTestFormPack(
      readExampleJson('simple-form-breast-discharge.json')
    );
    assert.ok(parsedBreast.ok && parsedBreast.pack);

    // Conflict detection against existing catalog row with same code
    const conflicts = detectSimpleTestFormConflicts(
      parsedBreast.pack,
      [{ id: 'existing-1', code: 'BREAST-SWAB', name: 'Existing Swab', active: true }],
      createEmptyCustomSimpleFormsRegistry()
    );
    assert.equal(conflicts.hardBlocked, false);
    assert.equal(conflicts.hasCatalogConflict, true);
    assert.equal(conflicts.suggestedUniqueCode, 'BREAST-SWAB-2');

    // Import into registry
    let registry = upsertCustomSimpleFormInRegistry(
      createEmptyCustomSimpleFormsRegistry(),
      parsedBreast.pack,
      {
        testId: parsedBreast.pack.testCatalog.id,
        testCode: parsedBreast.pack.testCatalog.code,
        testName: parsedBreast.pack.testCatalog.name,
      }
    );
    const installed = registry.items['custom-form-breast-discharge'];
    assert.ok(installed);
    assert.equal(installed.localVersion, 1);
    assert.equal(installed.isLocallyEdited, false);

    // Enter patient result matching the 4-line Breast Discharge structure
    // First verify NEW patient entry starts 100% EMPTY (never auto-fills defaults!)
    const initialVals = buildInitialValuesForSimpleForm(installed.activeDefinition, null);
    assert.deepEqual(initialVals.pus_cell, { descriptor: '', count: '' });
    assert.deepEqual(initialVals.rbcs, { descriptor: '', count: '' });
    assert.equal(initialVals.epithelial_cell, '');
    assert.equal(initialVals.others, '');
    assert.equal(hasEffectiveCustomSimpleFormValues(installed.activeDefinition, initialVals), false);

    // Explicit normal preset helper populates values ONLY when triggered explicitly
    const explicitNormal = buildExplicitNormalPresetValues(installed.activeDefinition);
    assert.equal(hasEffectiveCustomSimpleFormValues(installed.activeDefinition, explicitNormal), true);
    const previewSample = buildPreviewSampleValuesForSimpleForm(installed.activeDefinition);
    assert.equal(hasEffectiveCustomSimpleFormValues(installed.activeDefinition, previewSample), true);

    const enteredValues = {
      pus_cell: { descriptor: 'FEW', count: '3 - 4' },
      rbcs: { descriptor: 'FEW', count: '2 - 3' },
      epithelial_cell: 'NIL',
      others: 'NO SEEN OTHERS',
    };

    // Abnormal check on high pus cells
    const highEval = evaluateCustomSimpleFormField(installed.activeDefinition.fields[0], {
      descriptor: 'MANY',
      count: '15 - 20',
    });
    assert.equal(highEval.isAbnormal, true);

    const normalEval = evaluateCustomSimpleFormField(installed.activeDefinition.fields[0], {
      descriptor: 'FEW',
      count: '3 - 4',
    });
    assert.equal(normalEval.isAbnormal, false);

    const savedJson = serializeCustomSimpleFormResult({
      formId: installed.formId,
      schemaVersion: installed.localVersion,
      definition: installed.activeDefinition,
      values: enteredValues,
      notes: '',
    });

    const parsedSaved = parseCustomSimpleFormResult(savedJson);
    assert.ok(parsedSaved && parsedSaved._snapshot.fields.length === 4);
    const summary = summarizeCustomSimpleFormResult(savedJson, installed.activeDefinition);
    assert.ok(summary.includes('Pus cell') && summary.includes('3 - 4'));

    // Locally edit the form (rename banner, change layout to compact_table, add 5th row)
    const editedDef = {
      ...installed.activeDefinition,
      bannerTitle: 'MODIFIED BREAST SWAB V2',
      bodyLayout: 'compact_table' as const,
      fields: [
        ...installed.activeDefinition.fields,
        { key: 'gram_stain', label: 'Gram Stain', kind: 'text' as const, options: ['Not seen'] },
      ],
    };
    const editRes = applyLocalEditToCustomSimpleForm(registry, installed.formId, editedDef);
    assert.equal(editRes.ok, true);
    if (editRes.ok) {
      registry = editRes.registry;
    }
    assert.equal(registry.items[installed.formId].localVersion, 2);
    assert.equal(registry.items[installed.formId].isLocallyEdited, true);
    assert.equal(registry.items[installed.formId].versionHistory.length, 1);
    // Export reflects active local version cleanly
    const exportedEdited = exportCustomSimpleFormAsPack(registry.items[installed.formId]);
    assert.equal(parseAndValidateSimpleTestFormPack(exportedEdited).ok, true);
    assert.equal(exportedEdited.formDefinition.fields.length, 5);

    // Restore back to immutable baseline
    const restoredReg = restoreCustomSimpleFormToBaseline(registry, installed.formId);
    assert.ok(restoredReg);
    registry = restoredReg;
    assert.equal(registry.items[installed.formId].localVersion, 3);
    assert.equal(registry.items[installed.formId].isLocallyEdited, false);
    assert.equal(registry.items[installed.formId].activeDefinition.fields.length, 4);

    // Settings hydration preserves both Path 1 & Path 2 cleanly in SQLite extendedJson
    const hydrated = hydrateSettingsFromRow({
      id: 'singleton',
      labName: 'Synthetic Lab',
      currency: 'د.ع',
      enableWatermark: false,
      extendedJson: JSON.stringify({
        sideOrnamentStyle: 'classic_vine',
        sideOrnamentColor: '#2b2d6e',
        sideOrnamentWidthPx: 20,
        supervisorsLayout: { mode: 'split_edges', primaryNameFontSizePx: 16, secondaryNameFontSizePx: 14 },
        customSimpleForms: registry,
      }),
    }) as any;
    assert.equal(hydrated.sideOrnamentStyle, 'classic_vine');
    assert.equal(hydrated.supervisorsLayout.mode, 'split_edges');
    assert.ok(resolveCustomSimpleFormForTest({ id: 'custom-test-breast-discharge', code: 'BREAST-SWAB' }, hydrated));

    // Print the OLD saved patient result AFTER later edits/restores — frozen `_snapshot` MUST render faithfully!
    const pages = renderPrintBodyPages({
      sample: {
        id: 'smp-synthetic-1',
        sampleNumber: '2026-999',
        patientId: 'pat-synthetic-1',
        createdAt: '2026-12-29T10:00:00.000Z',
        patient: { id: 'pat-synthetic-1', name: 'Synthetic Patient', age: 29, gender: 'أنثى' },
        tests: [
          {
            id: 'st-1',
            testId: 'custom-test-breast-discharge',
            resultValue: savedJson,
            status: 'VERIFIED',
            test: {
              id: 'custom-test-breast-discharge',
              code: 'BREAST-SWAB',
              name: 'Breast Discharge Examination',
              category: 'Microbiology & Swabs',
              unit: 'HPF',
            },
          },
        ],
      },
      store: { samples: [], tests: [] },
      settings: hydrated,
      sectionParam: 'all',
      template: 'SANA_EDITORIAL_SWEEP',
      primaryCol: '#1e3a8a',
      textColor: '#0f172a',
      borderColor: '#cbd5e1',
      headerBgColor: '#1e3a8a',
      headerTextColor: '#ffffff',
      testNameFontSize: 13.5,
      resultValueFontSize: 14,
      unitFontSize: 12,
      refRangeFontSize: 12,
      resultValueFontWeight: 'bold',
      customCellPadding: '6px 8px',
      tableRowBorders: false,
      tableZebraStriping: true,
      visibleColumns: [],
      groupByCategory: false,
      paperSize: 'A4',
      containerClass: 'report-card',
      renderWatermark: () => renderReportWatermarkLayer(hydrated, 'A4'),
      renderFooter: (f) => `<div>${f}</div>`,
      safePatientName: 'Synthetic Patient',
      safeDoctorName: 'Synthetic Referring Dr',
      safeLabName: 'Synthetic Lab',
      safeFooter: 'Synthetic Footer',
      clinicalAge: '29 Years',
      patient: { id: 'pat-synthetic-1', name: 'Synthetic Patient', age: 29, gender: 'أنثى' },
      doctor: { name: 'Synthetic Referring Dr' },
      headerParams: {
        settings: hydrated,
        safeLabName: 'Synthetic Lab',
        safeLabSubtitle: 'Diagnostics',
        safeAddress: '',
        safePhone: '',
        safeDocName: 'Sup 1',
        safeDocTitle: 'Microbiology',
        supervisors: [
          { name: 'Sup 1', title: 'Microbiology' },
          { name: 'Sup 2', title: 'Clinical Chemistry' },
        ],
        safeLicense: '',
        template: 'SANA_EDITORIAL_SWEEP',
        primaryCol: '#1e3a8a',
        paperSize: 'A4',
      },
      patientBoxParams: {
        settings: hydrated,
        safePatientName: 'Synthetic Patient',
        safeDoctorName: 'Synthetic Referring Dr',
        clinicalAge: '29 Years',
        patient: { name: 'Synthetic Patient', age: 29, gender: 'أنثى' },
        sample: { sampleNumber: '2026-999', createdAt: '2026-12-29T10:00:00.000Z' },
        primaryCol: '#1e3a8a',
        borderColor: '#cbd5e1',
        textColor: '#0f172a',
        paperSize: 'A4',
      } as any,
    });

    assert.equal(pages.length, 1);
    const html = pages[0];
    assert.ok(html.includes('data-custom-simple-form="1"'));
    assert.ok(html.includes('BREAST DISCHARGE FOR EXAMINATION'));
    assert.ok(html.includes('Pus cell') && html.includes('FEW') && html.includes('3 - 4') && html.includes('HPF'));
    assert.ok(html.includes('RBCs') && html.includes('2 - 3'));
    assert.ok(html.includes('Epithelial Cell') && html.includes('( NIL )'));
    assert.ok(html.includes('Others') && html.includes('NO SEEN OTHERS'));
    // Must NOT leak later edited v2 title into the frozen v1 patient report!
    assert.equal(html.includes('MODIFIED BREAST SWAB V2'), false);
    assert.ok(html.includes('data-side-ornament="classic_vine"'));

    // Also verify standalone body renderer directly for A5
    const a5Body = renderCustomSimpleFormBodyHtml({
      definition: installed.activeDefinition,
      values: enteredValues,
      paperSize: 'A5',
      primaryColor: '#1e3a8a',
    });
    assert.ok(a5Body.includes('BREAST DISCHARGE FOR EXAMINATION') && a5Body.includes('Pus cell'));
  });

  // 7. Clinical Safety: Prevent saving/completing/printing empty or notes-only custom simple forms & freeze old snapshot
  check('Path 2 blocks saving/completing/printing empty or notes-only results and preserves frozen old snapshot', () => {
    const parsedBreast = parseAndValidateSimpleTestFormPack(
      readExampleJson('simple-form-breast-discharge.json')
    );
    assert.ok(parsedBreast.ok && parsedBreast.pack);
    const def = parsedBreast.pack.formDefinition;

    // Blank start
    const blankVals = buildInitialValuesForSimpleForm(def, null);
    assert.equal(hasEffectiveCustomSimpleFormValues(def, blankVals), false);

    // Refuse serialization when all fields are blank
    assert.equal(
      serializeCustomSimpleFormResult({
        formId: 'custom-form-breast-discharge',
        schemaVersion: 1,
        definition: def,
        values: blankVals,
        notes: '',
      }),
      ''
    );

    // Refuse serialization when ONLY notes are filled (no clinical field entered)
    assert.equal(
      serializeCustomSimpleFormResult({
        formId: 'custom-form-breast-discharge',
        schemaVersion: 1,
        definition: def,
        values: blankVals,
        notes: 'Notes alone must never mark the test complete',
      }),
      ''
    );

    // Hand-crafted empty JSON shell with notes-only must be rejected as incomplete everywhere
    const craftedEmptyShell = JSON.stringify({
      _formType: 'CUSTOM_SIMPLE_FORM',
      _schemaId: 'custom-form-breast-discharge',
      _schemaVersion: 1,
      _snapshot: def,
      values: {
        pus_cell: { descriptor: '', count: '' },
        rbcs: { descriptor: '', count: '' },
        epithelial_cell: '',
        others: '',
      },
      notes: 'Only notes present',
    });
    assert.equal(hasEffectiveCustomSimpleFormResult(craftedEmptyShell), false);
    assert.equal(summarizeCustomSimpleFormResult(craftedEmptyShell, def), '');

    // PrintBody MUST NOT print an empty/notes-only custom simple form
    const emptyPages = renderPrintBodyPages({
      sample: {
        id: 'smp-empty-1',
        sampleNumber: '2026-998',
        patientId: 'pat-empty-1',
        createdAt: '2026-12-29T10:00:00.000Z',
        patient: { id: 'pat-empty-1', name: 'Synthetic Empty Test', age: 25, gender: 'أنثى' },
        tests: [
          {
            id: 'st-empty',
            testId: 'custom-test-breast-discharge',
            resultValue: craftedEmptyShell,
            status: 'PENDING',
            test: {
              id: 'custom-test-breast-discharge',
              code: 'BREAST-SWAB',
              name: 'Breast Discharge Examination',
              category: 'Microbiology & Swabs',
            },
          },
        ],
      },
      store: { samples: [], tests: [] },
      settings: {},
      sectionParam: 'all',
      template: 'SANA_EDITORIAL_SWEEP',
      primaryCol: '#1e3a8a',
      textColor: '#0f172a',
      borderColor: '#cbd5e1',
      headerBgColor: '#1e3a8a',
      headerTextColor: '#ffffff',
      testNameFontSize: 13.5,
      resultValueFontSize: 14,
      unitFontSize: 12,
      refRangeFontSize: 12,
      resultValueFontWeight: 'bold',
      customCellPadding: '6px 8px',
      tableRowBorders: false,
      tableZebraStriping: true,
      visibleColumns: [],
      groupByCategory: false,
      paperSize: 'A4',
      containerClass: 'report-card',
      renderWatermark: () => '',
      renderFooter: (f) => `<div>${f}</div>`,
      safePatientName: 'Synthetic Empty Test',
      safeDoctorName: '',
      safeLabName: 'Synthetic Lab',
      safeFooter: '',
      clinicalAge: '25 Years',
      patient: { id: 'pat-empty-1', name: 'Synthetic Empty Test', age: 25, gender: 'أنثى' },
      doctor: null,
      headerParams: {
        settings: {},
        safeLabName: 'Synthetic Lab',
        safeLabSubtitle: '',
        safeAddress: '',
        safePhone: '',
        safeDocName: '',
        safeDocTitle: '',
        safeLicense: '',
        template: 'SANA_EDITORIAL_SWEEP',
        primaryCol: '#1e3a8a',
        paperSize: 'A4',
      },
      patientBoxParams: {
        settings: {},
        safePatientName: 'Synthetic Empty Test',
        safeDoctorName: '',
        clinicalAge: '25 Years',
        patient: { name: 'Synthetic Empty Test', age: 25, gender: 'أنثى' },
        sample: { sampleNumber: '2026-998', createdAt: '2026-12-29T10:00:00.000Z' },
        primaryCol: '#1e3a8a',
        borderColor: '#cbd5e1',
        textColor: '#0f172a',
        paperSize: 'A4',
      } as any,
    });
    assert.equal(emptyPages.some((p) => p.includes('data-custom-simple-form="1"')), false);

    // Partial real entry succeeds and re-hydrating keeps blank fields blank (never fills pack defaults!)
    const partialSaved = serializeCustomSimpleFormResult({
      formId: 'custom-form-breast-discharge',
      schemaVersion: 1,
      definition: def,
      values: {
        pus_cell: { descriptor: 'FEW', count: '3 - 4' },
        rbcs: { descriptor: '', count: '' },
        epithelial_cell: '',
        others: '',
      },
      notes: '',
    });
    assert.ok(partialSaved.length > 0);
    assert.equal(hasEffectiveCustomSimpleFormResult(partialSaved), true);
    const reparsed = parseCustomSimpleFormResult(partialSaved);
    assert.ok(reparsed);
    const rehydrated = buildInitialValuesForSimpleForm(reparsed._snapshot, reparsed);
    assert.deepEqual(rehydrated.pus_cell, { descriptor: 'FEW', count: '3 - 4' });
    assert.deepEqual(rehydrated.rbcs, { descriptor: '', count: '' });
    assert.equal(rehydrated.epithelial_cell, '');
    assert.equal(rehydrated.others, '');
  });

  // 8. Safe separate legacy design JSON import: strips all identity/image keys & enforces security
  check('Separate legacy design JSON import preserves lab identity, strips forbidden keys, and blocks unsafe code', () => {
    const legacyExport = {
      labName: 'Old External Lab Name',
      supervisors: [{ name: 'External Doctor', title: 'Pathologist' }],
      phone: '07709999999',
      whatsappNumber: '07809999999',
      address: 'External City',
      logoUrl: 'data:image/png;base64,AAAA',
      reportFooter: 'External Footer',
      headerStyle: 'mayo_hospital_journal',
      paperSize: 'A5',
      primaryColor: '#0f766e',
      secondaryColor: '#0284c7',
      fontFamily: 'Cairo',
      headerFontFamily: '',
      topMarginMm: 9,
      bottomMarginMm: 9,
    };

    const legacyRes = importLegacyAppearanceJsonSafely(legacyExport);
    assert.equal(legacyRes.ok, true, `Legacy safe import failed: ${legacyRes.errors.join('; ')}`);
    assert.ok(legacyRes.strippedIdentityKeys.includes('labName'));
    assert.ok(legacyRes.strippedIdentityKeys.includes('supervisors'));
    assert.ok(legacyRes.strippedIdentityKeys.includes('logoUrl'));
    assert.ok(legacyRes.strippedIdentityKeys.includes('reportFooter'));
    assert.equal(legacyRes.pack?.appearance.primaryColor, '#0f766e');
    assert.equal(legacyRes.pack?.appearance.paperSize, 'A5');
    assert.equal(legacyRes.pack?.appearance.headerFontFamily, 'SAME');

    // mergeImportedSnapshot uses the hardened legacy importer and NEVER overwrites current identity
    const currentSnapshot: any = {
      labName: 'My Protected Lab',
      supervisors: [{ name: 'My Real Director', title: 'Consultant' }],
      phone: '07701111111',
      logoUrl: 'data:image/png;base64,MYLOGO',
      reportFooter: 'My Protected Footer',
      headerStyle: 'sana_editorial_sweep',
      reportTemplate: 'SANA_EDITORIAL_SWEEP',
      paperSize: 'A4',
      primaryColor: '#1e3a8a',
    };
    const merged = mergeImportedSnapshot(legacyExport, currentSnapshot);
    assert.ok(merged);
    assert.equal(merged.labName, 'My Protected Lab');
    assert.equal(merged.supervisors[0].name, 'My Real Director');
    assert.equal(merged.logoUrl, 'data:image/png;base64,MYLOGO');
    assert.equal(merged.reportFooter, 'My Protected Footer');
    assert.equal(merged.primaryColor, '#0f766e');
    assert.equal(merged.paperSize, 'A5');

    // Legacy importer MUST still reject malicious CSS/HTML/URLs and cross-path simple test forms
    assert.equal(
      importLegacyAppearanceJsonSafely({ primaryColor: 'url(https://evil.example/x)' }).ok,
      false
    );
    assert.equal(
      importLegacyAppearanceJsonSafely(readExampleJson('simple-form-breast-discharge.json')).ok,
      false
    );
  });

  // 9. Horizontal dual-supervisors independent full-width row on A4 & A5 (split_edges & side_by_side)
  check('Dual supervisors render in an independent horizontal CSS Grid full-width row on A4 & A5 without flex-wrap or overlap', () => {
    const parsedClassic = parseAndValidateAppearancePack(
      readExampleJson('appearance-classic-dual-supervisors.json')
    );
    assert.ok(parsedClassic.ok && parsedClassic.pack);
    const { patch } = buildAppearanceApplyPatch(parsedClassic.pack, HEADER_STYLE_TO_TEMPLATE_MAP);
    const appliedSettings = {
      ...hydrateSettingsFromRow({ id: 'singleton', labName: 'QA isolated', currency: 'د.ع' }),
      ...patch,
    };

    assert.equal(isFullRowFlexibleSupervisorsMode(appliedSettings), true);
    assert.equal(isFullRowFlexibleSupervisorsMode({}), false);
    assert.equal(
      isFullRowFlexibleSupervisorsMode({ supervisorsLayout: { mode: 'stacked' } }),
      false
    );

    const longSupervisors = [
      { name: 'QA One — Senior Clinical Microbiology Specialist', title: 'Alpha Diagnostic Division' },
      { name: 'QA Two — Clinical Chemistry & Immunology Director', title: 'Beta Reference Division' },
    ];

    for (const paperSize of ['A4', 'A5'] as const) {
      const royalHtml = renderArchitecturalHeader({
        settings: appliedSettings,
        safeLabName: 'QA isolated',
        safeLabSubtitle: 'Clinical Diagnostics',
        safeAddress: '',
        safePhone: '',
        safeDocName: longSupervisors[0].name,
        safeDocTitle: longSupervisors[0].title,
        supervisors: longSupervisors,
        safeLicense: '',
        showLabName: true,
        labNameFontSize: 25,
        labNameColor: '#1e3a8a',
        labNameAlignment: 'CENTER',
        labNameStyle: 'BOLD',
        showLabSubtitle: true,
        showContactInfo: false,
        showDoctorInfo: true,
        qrEnabled: false,
        qrPosition: 'HEADER',
        showBarcode: false,
        barcodePosition: 'HEADER',
        sampleNumber: '2026-101',
        template: 'ROYAL_GUILLOCHE_CREST',
        primaryCol: '#1e3a8a',
        qrSvgHtml: '',
        barcodeSvgHtml: '',
        paperSize,
      });

      assert.ok(royalHtml.includes('data-supervisors-fullrow="1"'), `${paperSize}: must render independent full-width row`);
      assert.ok(royalHtml.includes('data-supervisors-row="horizontal"'), `${paperSize}: must mark horizontal row`);
      assert.ok(
        royalHtml.includes('display:grid; grid-template-columns:repeat(2, minmax(0, 1fr))'),
        `${paperSize}: must use strict 2-column CSS Grid`
      );
      assert.equal(royalHtml.includes('flex-wrap:wrap'), false, `${paperSize}: must never use flex-wrap for dual supervisors`);
      assert.equal(royalHtml.includes('min-width:145px'), false, `${paperSize}: must not hardcode min-width:145px`);
      assert.equal(royalHtml.includes('min-width:110px'), false, `${paperSize}: must not hardcode min-width:110px`);
      assert.ok(royalHtml.includes('min-width:0; max-width:100%'), `${paperSize}: columns must allow shrinking cleanly`);
      assert.ok(
        royalHtml.includes('overflow-wrap:anywhere; word-break:break-word'),
        `${paperSize}: text must wrap inside each column without overlap`
      );
      assert.ok(
        royalHtml.includes('justify-self:start;') && royalHtml.includes('justify-self:end;'),
        `${paperSize}: split_edges must pin slot 1 to start (right) and slot 2 to end (left)`
      );
      // Supervisors must appear ONLY ONCE (moved out of narrow identity column into the full-width row)
      assert.equal(royalHtml.split('QA One — Senior').length - 1, 1, `${paperSize}: slot 1 must not duplicate in narrow column`);
      assert.equal(royalHtml.split('QA Two — Clinical').length - 1, 1, `${paperSize}: slot 2 must not duplicate in narrow column`);
    }

    // Verify side_by_side mode as well on architectural & legacy CLASSIC templates
    const sideBySideSettings = {
      ...appliedSettings,
      supervisorsLayout: {
        ...appliedSettings.supervisorsLayout,
        mode: 'side_by_side',
        distribution: 'even_columns',
      },
    };
    const sideBySideClassic = renderPrintHeader({
      settings: { ...sideBySideSettings, headerStyle: 'default', reportTemplate: 'CLASSIC' },
      safeLabName: 'QA isolated',
      safeLabSubtitle: 'Diagnostics',
      safeAddress: '',
      safePhone: '',
      safeDocName: longSupervisors[0].name,
      safeDocTitle: longSupervisors[0].title,
      supervisors: longSupervisors,
      safeLicense: '',
      template: 'CLASSIC',
      headerStyle: 'default',
      primaryCol: '#1e3a8a',
      paperSize: 'A5',
    });
    assert.ok(sideBySideClassic.includes('data-supervisors-fullrow="1"'));
    assert.ok(sideBySideClassic.includes('data-supervisors-layout="side_by_side"'));
    assert.ok(sideBySideClassic.includes('grid-template-columns:repeat(2, minmax(0, 1fr))'));
    assert.equal(sideBySideClassic.split('QA One — Senior').length - 1, 1);

    // Legacy template with unset supervisorsLayout must remain untouched (no full-row injection)
    const legacyClassic = renderPrintHeader({
      settings: { headerStyle: 'default', reportTemplate: 'CLASSIC', primaryColor: '#0284c7' },
      safeLabName: 'Legacy Lab',
      safeLabSubtitle: 'Diagnostics',
      safeAddress: '',
      safePhone: '',
      safeDocName: 'Legacy Sup 1',
      safeDocTitle: 'Pathology',
      supervisors: [
        { name: 'Legacy Sup 1', title: 'Pathology' },
        { name: 'Legacy Sup 2', title: 'Chemistry' },
      ],
      safeLicense: '',
      template: 'CLASSIC',
      headerStyle: 'default',
      primaryCol: '#0284c7',
      paperSize: 'A4',
    });
    assert.equal(legacyClassic.includes('data-supervisors-fullrow'), false);
    assert.equal(legacyClassic.includes('data-supervisors-layout'), false);
    assert.ok(legacyClassic.includes('Legacy Sup 1') && legacyClassic.includes('Legacy Sup 2'));
  });

  // 10. No automatic ISO 15189 accreditation badge when unconfigured; explicit badge & legacy templates preserved
  check('Unconfigured lab identity never displays automatic ISO 15189 accreditation while explicit badges & legacy templates stay intact', () => {
    const freshDefault = hydrateSettingsFromRow(null);
    const freshRow = hydrateSettingsFromRow({
      id: 'singleton',
      labName: 'QA isolated',
      currency: 'د.ع',
      enableWatermark: false,
    });
    assert.equal(freshDefault.accreditationBadge, '');
    assert.equal(freshRow.accreditationBadge, '');
    assert.equal(String(freshDefault.reportFooter || '').includes('ISO 15189'), false);
    assert.equal(DEFAULT_REPORT_FOOTER.includes('ISO 15189'), false);
    assert.equal(DEFAULT_LAB_PROFILE.accreditationBadge, '');

    const initSnap = createInitialSnapshot({ ...DEFAULT_LAB_PROFILE, labName: 'QA isolated' });
    const hydSnap = hydrateSnapshotFromServerProfile({ ...DEFAULT_LAB_PROFILE, labName: 'QA isolated' }, initSnap);
    assert.equal(initSnap.accreditationBadge, '');
    assert.equal(hydSnap.accreditationBadge, '');

    // Architectural header with no accreditationBadge configured must NOT output ISO 15189 or badge markup
    const noBadgeHtml = renderArchitecturalHeader({
      settings: { ...freshRow, headerStyle: 'royal_guilloche_crest', reportTemplate: 'ROYAL_GUILLOCHE_CREST' },
      safeLabName: 'QA isolated',
      safeLabSubtitle: 'Diagnostics',
      safeAddress: '',
      safePhone: '',
      safeDocName: 'QA One',
      safeDocTitle: 'Alpha',
      supervisors: [{ name: 'QA One', title: 'Alpha' }],
      safeLicense: '',
      showLabName: true,
      labNameFontSize: 24,
      labNameColor: '#1e3a8a',
      labNameAlignment: 'CENTER',
      labNameStyle: 'BOLD',
      showLabSubtitle: true,
      showContactInfo: false,
      showDoctorInfo: true,
      qrEnabled: false,
      qrPosition: 'HEADER',
      showBarcode: false,
      barcodePosition: 'HEADER',
      sampleNumber: '2026-102',
      template: 'ROYAL_GUILLOCHE_CREST',
      primaryCol: '#1e3a8a',
      qrSvgHtml: '',
      barcodeSvgHtml: '',
      paperSize: 'A4',
    });
    assert.equal(noBadgeHtml.includes('ISO 15189'), false);
    assert.equal(noBadgeHtml.includes('lab-accreditation-badge'), false);

    // Explicit lab-configured accreditationBadge MUST still render faithfully
    const explicitBadgeHtml = renderArchitecturalHeader({
      settings: {
        ...freshRow,
        headerStyle: 'royal_guilloche_crest',
        reportTemplate: 'ROYAL_GUILLOCHE_CREST',
        accreditationBadge: 'ISO 15189 Certified',
      },
      safeLabName: 'Accredited Lab',
      safeLabSubtitle: 'Diagnostics',
      safeAddress: '',
      safePhone: '',
      safeDocName: '',
      safeDocTitle: '',
      supervisors: [],
      safeLicense: '',
      showLabName: true,
      labNameFontSize: 24,
      labNameColor: '#1e3a8a',
      labNameAlignment: 'CENTER',
      labNameStyle: 'BOLD',
      showLabSubtitle: true,
      showContactInfo: false,
      showDoctorInfo: false,
      qrEnabled: false,
      qrPosition: 'HEADER',
      showBarcode: false,
      barcodePosition: 'HEADER',
      sampleNumber: '2026-103',
      template: 'ROYAL_GUILLOCHE_CREST',
      primaryCol: '#1e3a8a',
      qrSvgHtml: '',
      barcodeSvgHtml: '',
      paperSize: 'A4',
    });
    assert.ok(explicitBadgeHtml.includes('ISO 15189 Certified'));
    assert.ok(explicitBadgeHtml.includes('lab-accreditation-badge'));

    // Legacy MULTI_ACCREDITED template remains untouched
    const legacyMultiAcc = renderPrintHeader({
      settings: { headerStyle: 'multi_accredited', reportTemplate: 'MULTI_ACCREDITED', primaryColor: '#0c4a6e' },
      safeLabName: 'Legacy Hospital Lab',
      safeLabSubtitle: 'Clinical',
      safeAddress: '',
      safePhone: '',
      safeDocName: '',
      safeDocTitle: '',
      safeLicense: '',
      template: 'MULTI_ACCREDITED',
      headerStyle: 'multi_accredited',
      primaryCol: '#0c4a6e',
      paperSize: 'A4',
    });
    assert.ok(legacyMultiAcc.includes('ISO 15189 Certified'));
  });

  // 11. Regression: Imported appearance packs with light headerBgColor/primaryColor must keep Sample ID high-contrast on A4 & A5 while leaving legacy path untouched
  check('Imported appearance pack guarantees high-contrast Sample ID on A4 & A5 even with light colors while preserving legacy path', () => {
    const parsedClassic = parseAndValidateAppearancePack(
      readExampleJson('appearance-classic-dual-supervisors.json')
    );
    assert.ok(parsedClassic.ok && parsedClassic.pack);
    assert.equal(parsedClassic.pack.appearance.headerBgColor, '#ffffff');
    const { patch: classicPatch } = buildAppearanceApplyPatch(
      parsedClassic.pack,
      HEADER_STYLE_TO_TEMPLATE_MAP
    );

    // Classic example has headerBgColor=#ffffff and primaryColor=#1e3a8a -> Sample ID must resolve to #1e3a8a, NEVER #ffffff
    assert.equal(
      resolveImportedAppearanceSampleIdColor(classicPatch, classicPatch.primaryColor),
      '#1e3a8a'
    );

    for (const paperSize of ['A4', 'A5'] as const) {
      for (const patientLayout of ['classic_box', 'grid', 'cards', 'compact', 'editorial_ribbon'] as const) {
        const boxHtml = renderPatientMetaBox({
          showPatientBox: true,
          safePatientName: 'QA Patient',
          safeDoctorName: 'Self / Direct',
          clinicalAge: '30 Y',
          gender: 'FEMALE',
          sampleNumber: 1042,
          primaryCol: classicPatch.primaryColor,
          createdAt: '2026-12-31T05:49:00.000Z',
          settings: { ...classicPatch, patientLayout, showBarcode: false },
          paperSize,
        });
        assert.ok(boxHtml.includes('#1042'), `${paperSize}/${patientLayout}: Sample ID value must be rendered`);
        assert.ok(
          boxHtml.includes('color: #1e3a8a; font-family: monospace;') ||
            boxHtml.includes('color: #1e3a8a; font-size:'),
          `${paperSize}/${patientLayout}: Sample ID must use high-contrast primaryColor (#1e3a8a) instead of white headerBgColor`
        );
        assert.equal(
          boxHtml.includes('color: #ffffff; font-family: monospace;') ||
            boxHtml.includes('color: #ffffff; font-size:'),
          false,
          `${paperSize}/${patientLayout}: Sample ID must NEVER render in white on light box`
        );
      }
    }

    // Even when ALL chosen colors in an imported pack are light/pastel, Sample ID must fall back to dark #0f172a
    const allLightImportedSettings = {
      ...classicPatch,
      headerBgColor: '#ffffff',
      primaryColor: '#fef08a',
      labNameColor: '#e2e8f0',
      textColor: '#f8fafc',
    };
    assert.equal(
      resolveImportedAppearanceSampleIdColor(allLightImportedSettings, '#fef08a'),
      '#0f172a'
    );
    const allLightBoxHtml = renderPatientMetaBox({
      showPatientBox: true,
      safePatientName: 'Pastel Pack Patient',
      safeDoctorName: 'Self / Direct',
      clinicalAge: '28 Y',
      gender: 'MALE',
      sampleNumber: 2048,
      primaryCol: '#fef08a',
      createdAt: '2026-12-31T05:49:00.000Z',
      settings: { ...allLightImportedSettings, showBarcode: false },
      paperSize: 'A5',
    });
    assert.ok(allLightBoxHtml.includes('#2048'));
    assert.ok(allLightBoxHtml.includes('color: #0f172a; font-family: monospace;'));

    // Imported pack with dark headerBgColor (appearance-a5-modern-compact.json -> #0f766e) keeps its dark color
    const parsedA5 = parseAndValidateAppearancePack(
      readExampleJson('appearance-a5-modern-compact.json')
    );
    assert.ok(parsedA5.ok && parsedA5.pack);
    const { patch: a5Patch } = buildAppearanceApplyPatch(parsedA5.pack, HEADER_STYLE_TO_TEMPLATE_MAP);
    assert.equal(resolveImportedAppearanceSampleIdColor(a5Patch, a5Patch.primaryColor), '#0f766e');

    // Legacy path (NO appearance pack baseline or pack-only extensions) MUST stay completely untouched
    const legacyLightHeaderSettings = {
      reportTemplate: 'CLASSIC',
      headerStyle: 'default',
      patientLayout: 'classic_box',
      headerBgColor: '#ffffff',
      primaryColor: '#0284c7',
      showBarcode: false,
    };
    assert.equal(resolveImportedAppearanceSampleIdColor(legacyLightHeaderSettings, '#0284c7'), null);
    const legacyBoxHtml = renderPatientMetaBox({
      showPatientBox: true,
      safePatientName: 'Legacy Patient',
      safeDoctorName: 'Self / Direct',
      clinicalAge: '40 Y',
      gender: 'MALE',
      sampleNumber: 3001,
      primaryCol: '#0284c7',
      createdAt: '2026-12-31T05:49:00.000Z',
      settings: legacyLightHeaderSettings,
      paperSize: 'A4',
    });
    assert.ok(
      legacyBoxHtml.includes('color: #ffffff; font-family: monospace;'),
      'Legacy path without imported appearance pack must remain byte-for-byte unchanged'
    );
  });

  // 12. Regression: Re-importing breast-discharge with CREATE_NEW_COPY creates a fully independent entry & preserves original + history
  check('CREATE_NEW_COPY creates an independent packId/link/baseline/export and preserves original form & history', () => {
    const parsedBreast = parseAndValidateSimpleTestFormPack(
      readExampleJson('simple-form-breast-discharge.json')
    );
    assert.ok(parsedBreast.ok && parsedBreast.pack);
    const pack = parsedBreast.pack;

    // Initial install of original Breast Discharge
    let registry = upsertCustomSimpleFormInRegistry(createEmptyCustomSimpleFormsRegistry(), pack, {
      testId: pack.testCatalog.id,
      testCode: pack.testCatalog.code,
      testName: pack.testCatalog.name,
    });

    // Locally edit original so it has v2 + versionHistory[v1]
    const editOrig = applyLocalEditToCustomSimpleForm(registry, pack.meta.packId, {
      ...registry.items[pack.meta.packId].activeDefinition,
      bannerTitle: 'ORIGINAL LOCALLY EDITED V2',
    });
    assert.equal(editOrig.ok, true);
    if (editOrig.ok) registry = editOrig.registry;
    const originalBeforeCopy = JSON.parse(JSON.stringify(registry.items[pack.meta.packId]));
    assert.equal(originalBeforeCopy.localVersion, 2);
    assert.equal(originalBeforeCopy.versionHistory.length, 1);

    const catalogAfterFirst = [
      {
        id: pack.testCatalog.id,
        code: pack.testCatalog.code,
        name: pack.testCatalog.name,
        active: true,
      },
    ];

    // Re-import the exact same breast-discharge JSON pack and choose CREATE_NEW_COPY
    const conflicts = detectSimpleTestFormConflicts(pack, catalogAfterFirst, registry);
    assert.equal(conflicts.hardBlocked, false);
    assert.equal(conflicts.canUpdateExisting, true);
    assert.equal(conflicts.canCreateNewCopy, true);
    assert.equal(conflicts.suggestedUniqueCode, 'BREAST-SWAB-2');
    assert.equal(conflicts.suggestedUniqueTestId, 'custom-test-breast-discharge-2');
    assert.equal(conflicts.suggestedUniquePackId, 'custom-form-breast-discharge-2');

    const copyPlan = prepareSimpleTestFormImportExecution(pack, conflicts, 'CREATE_NEW_COPY', registry);
    if (!copyPlan.ok || copyPlan.mode !== 'CREATE_NEW_COPY') {
      assert.fail(`Expected CREATE_NEW_COPY plan to succeed: ${!copyPlan.ok ? copyPlan.error : copyPlan.mode}`);
    }
    assert.equal(copyPlan.targetFormId, 'custom-form-breast-discharge-2');
    assert.equal(copyPlan.resolvedTestId, 'custom-test-breast-discharge-2');
    assert.equal(copyPlan.resolvedCode, 'BREAST-SWAB-2');

    const regAfterCopy = upsertCustomSimpleFormInRegistry(
      registry,
      copyPlan.effectivePack,
      {
        testId: copyPlan.resolvedTestId,
        testCode: copyPlan.resolvedCode,
        testName: copyPlan.resolvedName,
      },
      { mode: 'CREATE_NEW_COPY' }
    );

    // Must persist cleanly through sanitizeCustomSimpleFormsRegistry with 2 independent entries
    const sanitizedReg = sanitizeCustomSimpleFormsRegistry(regAfterCopy);
    assert.equal(Object.keys(sanitizedReg.items).length, 2, 'Registry must keep BOTH original and copy (registryEntries=2)');

    const origRec = sanitizedReg.items['custom-form-breast-discharge'];
    const copyRec = sanitizedReg.items['custom-form-breast-discharge-2'];
    assert.ok(origRec, 'Original form record must remain intact');
    assert.ok(copyRec, 'Copy form record must exist under independent packId');

    // Original record, its test link, local edit, baseline, and versionHistory remain 100% untouched
    assert.deepEqual(origRec, originalBeforeCopy);

    // Copy record has completely independent packId, test link, baseline, and v1 clean history
    assert.equal(copyRec.formId, 'custom-form-breast-discharge-2');
    assert.equal(copyRec.testId, 'custom-test-breast-discharge-2');
    assert.equal(copyRec.testCode, 'BREAST-SWAB-2');
    assert.equal(copyRec.localVersion, 1);
    assert.equal(copyRec.isLocallyEdited, false);
    assert.equal(copyRec.versionHistory.length, 0);
    assert.equal(copyRec.baseline.pack.meta.packId, 'custom-form-breast-discharge-2');
    assert.equal(copyRec.baseline.pack.testCatalog.id, 'custom-test-breast-discharge-2');
    assert.equal(copyRec.baseline.pack.testCatalog.code, 'BREAST-SWAB-2');

    // BOTH original AND copy resolve independently for NEW patient samples!
    const settingsObj = { customSimpleForms: sanitizedReg };
    const resolvedOrig = resolveCustomSimpleFormForTest(
      { id: 'custom-test-breast-discharge', code: 'BREAST-SWAB' },
      settingsObj
    );
    const resolvedCopy = resolveCustomSimpleFormForTest(
      { id: 'custom-test-breast-discharge-2', code: 'BREAST-SWAB-2' },
      settingsObj
    );
    assert.equal(resolvedOrig?.formId, 'custom-form-breast-discharge', 'Original test must still resolve to original form');
    assert.equal(resolvedCopy?.formId, 'custom-form-breast-discharge-2', 'Copy test must resolve to copy form');

    // Exporting copy produces a valid independent pack with distinct packId/code/id
    const exportedCopy = exportCustomSimpleFormAsPack(copyRec);
    assert.equal(parseAndValidateSimpleTestFormPack(exportedCopy).ok, true);
    assert.equal(exportedCopy.meta.packId, 'custom-form-breast-discharge-2');
    assert.equal(exportedCopy.testCatalog.id, 'custom-test-breast-discharge-2');
    assert.equal(exportedCopy.testCatalog.code, 'BREAST-SWAB-2');

    // Even a direct upsertCustomSimpleFormInRegistry call passing original `pack` with a NEW testId must NEVER overwrite original!
    const directUpsertCopy = upsertCustomSimpleFormInRegistry(registry, pack, {
      testId: 'custom-test-breast-discharge-2',
      testCode: 'BREAST-SWAB-2',
      testName: 'Breast Discharge Examination (BREAST-SWAB-2)',
    });
    assert.equal(Object.keys(directUpsertCopy.items).length, 2);
    assert.equal(directUpsertCopy.items['custom-form-breast-discharge'].testId, 'custom-test-breast-discharge');
    assert.equal(directUpsertCopy.items['custom-form-breast-discharge-2'].testId, 'custom-test-breast-discharge-2');
    assert.equal(
      suggestUniqueSimpleFormPackId('custom-form-breast-discharge', directUpsertCopy),
      'custom-form-breast-discharge-3'
    );
  });

  // 13. Regression: Block default/direct UPDATE_EXISTING for unlinked code/name matches, conflicting IDs, and built-in tests
  check('Blocks UPDATE_EXISTING for unlinked catalog matches, conflicting IDs, and built-in tests while permitting linked-only updates', () => {
    const parsedBreast = parseAndValidateSimpleTestFormPack(
      readExampleJson('simple-form-breast-discharge.json')
    );
    assert.ok(parsedBreast.ok && parsedBreast.pack);
    const pack = parsedBreast.pack;
    const emptyReg = createEmptyCustomSimpleFormsRegistry();

    // 13a. Unlinked catalog test matching ONLY by code -> UPDATE_EXISTING forbidden, defaults to CREATE_NEW_COPY
    const codeOnlyConflicts = detectSimpleTestFormConflicts(
      pack,
      [{ id: 'manual-code-1', code: 'BREAST-SWAB', name: 'Different Manual Swab', active: true }],
      emptyReg
    );
    assert.equal(codeOnlyConflicts.hardBlocked, false);
    assert.equal(codeOnlyConflicts.hasCatalogConflict, true);
    assert.equal(codeOnlyConflicts.canUpdateExisting, false);
    assert.equal(codeOnlyConflicts.recommendedStrategy, 'CREATE_NEW_COPY');
    assert.equal(
      prepareSimpleTestFormImportExecution(pack, codeOnlyConflicts, 'UPDATE_EXISTING', emptyReg).ok,
      false
    );

    // 13b. Unlinked catalog test matching ONLY by name -> UPDATE_EXISTING forbidden, defaults to CREATE_NEW_COPY
    const nameOnlyConflicts = detectSimpleTestFormConflicts(
      pack,
      [{ id: 'manual-name-1', code: 'OTHER-SWAB', name: 'Breast Discharge Examination', active: true }],
      emptyReg
    );
    assert.equal(nameOnlyConflicts.hardBlocked, false);
    assert.equal(nameOnlyConflicts.canUpdateExisting, false);
    assert.equal(nameOnlyConflicts.recommendedStrategy, 'CREATE_NEW_COPY');
    assert.equal(
      prepareSimpleTestFormImportExecution(pack, nameOnlyConflicts, 'UPDATE_EXISTING', emptyReg).ok,
      false
    );

    // 13c. Conflicting IDs (installed linked form + another catalog row owning the same code) -> UPDATE_EXISTING forbidden
    const linkedReg = upsertCustomSimpleFormInRegistry(emptyReg, pack, {
      testId: pack.testCatalog.id,
      testCode: 'BREAST-OLD',
      testName: pack.testCatalog.name,
    });
    const conflictingIdsReport = detectSimpleTestFormConflicts(
      pack,
      [
        { id: pack.testCatalog.id, code: 'BREAST-OLD', name: 'Old Linked Test', active: true },
        { id: 'other-catalog-row', code: 'BREAST-SWAB', name: 'Other Unlinked Test', active: true },
      ],
      linkedReg
    );
    assert.equal(conflictingIdsReport.hasConflictingIds, true);
    assert.equal(conflictingIdsReport.canUpdateExisting, false);
    assert.equal(conflictingIdsReport.recommendedStrategy, 'CREATE_NEW_COPY');
    assert.equal(
      prepareSimpleTestFormImportExecution(pack, conflictingIdsReport, 'UPDATE_EXISTING', linkedReg).ok,
      false
    );

    // 13d. Built-in catalog test protection (`t-*` ID) -> NEVER updatable even if stale link exists
    const builtInCatalogRow = {
      id: 't-breast-swab',
      code: 'BREAST-SWAB',
      name: 'Breast Discharge Examination',
      active: true,
    };
    assert.equal(isBuiltInCatalogTest(builtInCatalogRow), true);
    const builtInConflict = detectSimpleTestFormConflicts(pack, [builtInCatalogRow], emptyReg);
    assert.equal(builtInConflict.hasProtectedBuiltInConflict, true);
    assert.equal(builtInConflict.canUpdateExisting, false);
    assert.equal(builtInConflict.recommendedStrategy, 'CREATE_NEW_COPY');
    assert.equal(
      prepareSimpleTestFormImportExecution(pack, builtInConflict, 'UPDATE_EXISTING', emptyReg).ok,
      false
    );

    // 13e. Clean linked re-import (same formId + same linked testId + no conflicting IDs) -> UPDATE_EXISTING permitted
    const cleanLinkedReg = upsertCustomSimpleFormInRegistry(emptyReg, pack, {
      testId: pack.testCatalog.id,
      testCode: pack.testCatalog.code,
      testName: pack.testCatalog.name,
    });
    const cleanReport = detectSimpleTestFormConflicts(
      pack,
      [{ id: pack.testCatalog.id, code: pack.testCatalog.code, name: pack.testCatalog.name, active: true }],
      cleanLinkedReg
    );
    assert.equal(cleanReport.canUpdateExisting, true);
    assert.equal(cleanReport.recommendedStrategy, 'UPDATE_EXISTING');
    const updatePlan = prepareSimpleTestFormImportExecution(
      pack,
      cleanReport,
      'UPDATE_EXISTING',
      cleanLinkedReg
    );
    if (!updatePlan.ok || updatePlan.mode !== 'UPDATE_EXISTING') {
      assert.fail(`Expected UPDATE_EXISTING plan to succeed: ${!updatePlan.ok ? updatePlan.error : updatePlan.mode}`);
    }
    assert.equal(updatePlan.targetCatalogTestId, pack.testCatalog.id);
  });

  // 14. Regression: Enforce MAX_CUSTOM_SIMPLE_FORMS capacity BEFORE any catalog write (including CREATE_NEW_COPY at capacity)
  check('Enforces MAX_CUSTOM_SIMPLE_FORMS capacity limit before catalog write for both new packs and CREATE_NEW_COPY', () => {
    const parsedBreast = parseAndValidateSimpleTestFormPack(
      readExampleJson('simple-form-breast-discharge.json')
    );
    const parsedEar = parseAndValidateSimpleTestFormPack(
      readExampleJson('simple-form-ear-swab.json')
    );
    assert.ok(parsedBreast.ok && parsedBreast.pack && parsedEar.ok && parsedEar.pack);

    // Fill registry to exact MAX_CUSTOM_SIMPLE_FORMS (40), starting with breast-discharge
    let fullRegistry = upsertCustomSimpleFormInRegistry(
      createEmptyCustomSimpleFormsRegistry(),
      parsedBreast.pack,
      {
        testId: parsedBreast.pack.testCatalog.id,
        testCode: parsedBreast.pack.testCatalog.code,
        testName: parsedBreast.pack.testCatalog.name,
      }
    );
    for (let i = 2; i <= MAX_CUSTOM_SIMPLE_FORMS; i++) {
      const fillerPack = buildIndependentCopySimpleTestFormPack(parsedBreast.pack, {
        packId: `custom-form-cap-${i}`,
        testId: `custom-test-cap-${i}`,
        testCode: `CAP-${i}`,
        testName: `Capacity Filler ${i}`,
      });
      fullRegistry = upsertCustomSimpleFormInRegistry(fullRegistry, fillerPack, {
        testId: fillerPack.testCatalog.id,
        testCode: fillerPack.testCatalog.code,
        testName: fillerPack.testCatalog.name,
      });
    }
    assert.equal(Object.keys(fullRegistry.items).length, MAX_CUSTOM_SIMPLE_FORMS);

    // 14a. Importing a brand-new pack (ear-swab) at capacity -> hard-blocked BEFORE catalog write
    const newAtCap = detectSimpleTestFormConflicts(parsedEar.pack, [], fullRegistry);
    assert.equal(newAtCap.hardBlocked, true);
    assert.equal(newAtCap.canCreateNewCopy, false);
    assert.equal(
      prepareSimpleTestFormImportExecution(parsedEar.pack, newAtCap, 'CREATE_NEW_COPY', fullRegistry).ok,
      false
    );

    // 14b. Re-importing already-linked breast-discharge at capacity:
    // UPDATE_EXISTING is allowed (count stays 40), but CREATE_NEW_COPY MUST be blocked BEFORE catalog write!
    const existingCatalog = [
      {
        id: parsedBreast.pack.testCatalog.id,
        code: parsedBreast.pack.testCatalog.code,
        name: parsedBreast.pack.testCatalog.name,
        active: true,
      },
    ];
    const reimportAtCap = detectSimpleTestFormConflicts(parsedBreast.pack, existingCatalog, fullRegistry);
    assert.equal(reimportAtCap.hardBlocked, false);
    assert.equal(reimportAtCap.canUpdateExisting, true);
    assert.equal(reimportAtCap.canCreateNewCopy, false);
    assert.equal(
      prepareSimpleTestFormImportExecution(
        parsedBreast.pack,
        reimportAtCap,
        'CREATE_NEW_COPY',
        fullRegistry
      ).ok,
      false
    );
    assert.equal(
      prepareSimpleTestFormImportExecution(
        parsedBreast.pack,
        reimportAtCap,
        'UPDATE_EXISTING',
        fullRegistry
      ).ok,
      true
    );
    assert.throws(() =>
      upsertCustomSimpleFormInRegistry(
        fullRegistry,
        parsedBreast.pack!,
        { testId: 'custom-test-overflow', testCode: 'OVERFLOW-1' },
        { mode: 'CREATE_NEW_COPY' }
      )
    );
  });

  // 15. Regression: Incomplete install warning when catalog write succeeds & settings save fails — ZERO auto-delete
  check('Shows explicit incomplete-install warning without auto-deleting catalog test when settings save fails', () => {
    const warnMsg = formatSimpleFormPartialInstallWarning({
      createdNewCatalogTest: true,
      testName: 'Breast Discharge Examination (BREAST-SWAB-2)',
      testCode: 'BREAST-SWAB-2',
      reason: 'Settings save failed',
    });
    assert.ok(warnMsg.includes('غير مكتمل'));
    assert.ok(warnMsg.includes('BREAST-SWAB-2'));
    assert.ok(warnMsg.includes('لم يتم حذف الفحص تلقائياً'));

    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'apps/web/src/features/custom-simple-forms/ui/CustomSimpleFormPackModal.tsx'),
      'utf8'
    );
    assert.ok(
      modalSrc.includes('prepareSimpleTestFormImportExecution'),
      'Modal must execute pre-flight capacity/conflict plan BEFORE writing to catalog'
    );
    assert.ok(
      modalSrc.indexOf('prepareSimpleTestFormImportExecution(') <
        modalSrc.indexOf("apiRequest('/tests', 'POST'"),
      'Pre-flight capacity & conflict gate must run before POST /tests'
    );
    assert.ok(
      modalSrc.includes('formatSimpleFormPartialInstallWarning'),
      'Modal must inform the user clearly if catalog succeeded and settings save failed'
    );
    assert.equal(
      /apiRequest\([^)]*['"]DELETE['"]/.test(modalSrc),
      false,
      'Modal must NEVER auto-delete a created catalog test when settings save fails'
    );
  });

  console.log(`\n🎉 jsonPacksAppearanceAndSimpleForms passed (${passed}/${passed})!`);
}

run();
