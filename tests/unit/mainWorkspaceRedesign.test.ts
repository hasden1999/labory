import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RECEPTION_CATEGORIES } from '../../apps/web/src/widgets/unified-workspace/lib/catalogOrdering';
import { buildResultsGridGroupedView } from '../../apps/web/src/widgets/unified-workspace/lib/resultsGridGrouping';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/catalog/catalogData';

console.log('🧪 Running Main Workspace Redesign Verification Unit Tests...');

const root = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const sidebarSrc = read('apps/web/src/widgets/unified-workspace/ui/ReceptionSidebar.tsx');
const headerSrc = read('apps/web/src/widgets/unified-workspace/ui/ReceptionHeader.tsx');
const patientSrc = read('apps/web/src/widgets/unified-workspace/ui/PatientCardPanel.tsx');
const catalogSrc = read('apps/web/src/widgets/unified-workspace/ui/CatalogCartPanel.tsx');
const resultsSrc = read('apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx');
const actionBarSrc = read('apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx');
const globalsCssSrc = read('apps/web/src/app/globals.css');
const settingsSrc = read('apps/web/src/app/settings/page.tsx');
const catalogPageSrc = read('apps/web/src/app/catalog/page.tsx');
const catalogManagerSrc = read('apps/web/src/components/catalog/CatalogManagerView.tsx');
const phlebotomySrc = read('apps/web/src/app/phlebotomy/page.tsx');

// 1. Auto-hide sidebar on '/' triggered by hover
assert.ok(sidebarSrc.includes("const isAutoHideMain = pathname === '/'"), 'Sidebar must auto-hide on main screen /');
assert.ok(sidebarSrc.includes('openHoverMenu') && sidebarSrc.includes('scheduleCloseHoverMenu'), 'Sidebar must reveal/hide via hover handlers');

// 2. ReceptionHeader: removed static text ("محفوظ محلياً" -> "الاستقبال والتشخيص") and added Today's Patients field
assert.ok(!headerSrc.includes('محفوظ محلياً على هذا الجهاز'), 'Static saved-locally pill must be removed from ReceptionHeader');
assert.ok(!headerSrc.includes('الاستقبال والتشخيص'), 'Static reception title must be removed from ReceptionHeader');
assert.ok(headerSrc.includes('/samples?dateFilter=today'), 'ReceptionHeader must query today patients');
assert.ok(headerSrc.includes('مرضى اليوم'), 'ReceptionHeader must render Today Patients field');

// 3. Centered title-only headers across all 3 panels
for (const [name, src, expectedTitle] of [
  ['PatientCardPanel', patientSrc, 'بيانات المريض'],
  ['CatalogCartPanel', catalogSrc, 'قائمة اختيار الفحوصات'],
  ['ResultsGridPanel', resultsSrc, 'إدخال نتائج المريض'],
] as const) {
  assert.ok(src.includes(expectedTitle), `${name} must display title: ${expectedTitle}`);
  assert.ok(src.includes("justifyContent: 'center'"), `${name} header must center title`);
  assert.ok(!src.includes('>القسم 1<') && !src.includes('>القسم 2<') && !src.includes('>القسم 3<'), `${name} must not show section number badge`);
}

// 4. Fixed non-sliding Results panel (no collapsed 68px strip)
assert.ok(!resultsSrc.includes("width: '68px'"), 'ResultsGridPanel must stay fixed width and never collapse to 68px strip');
assert.ok(!resultsSrc.includes("writingMode: 'vertical-rl'"), 'ResultsGridPanel must not render vertical collapsed strip');

// 5. All test categories in English
for (const cat of RECEPTION_CATEGORIES) {
  assert.ok(!/[\u0600-\u06FF]/.test(cat.label), `Category label "${cat.label}" must be English only`);
}
assert.ok(!catalogSrc.includes('>تلقائي<'), 'Catalog category rail must not show Arabic badge');

// 6. Direct Normal Range click opens /catalog?editRanges=... and CatalogManagerView auto-opens Ranges Editor
assert.ok(resultsSrc.includes('/catalog?editRanges='), 'Clicking Normal Range must navigate directly to test ranges editor');
assert.ok(catalogPageSrc.includes('CatalogManagerView'), '/catalog page must mount dedicated CatalogManagerView');
assert.ok(catalogManagerSrc.includes("params.get('editRanges')"), 'CatalogManagerView must honor editRanges deep-link');
assert.ok(catalogManagerSrc.includes("params.get('returnTo')"), 'CatalogManagerView must honor returnTo back navigation');

// 6b. Sidebar clean 3-group navigation & dedicated standalone pages
assert.ok(
  sidebarSrc.includes('العمل اليومي') &&
    sidebarSrc.includes('المالية والتشغيل') &&
    sidebarSrc.includes('التهيئة والنظام'),
  'ReceptionSidebar must organize navigation into 3 clean workflow groups'
);
assert.ok(
  sidebarSrc.includes("href: '/catalog'") &&
    sidebarSrc.includes("label: 'التحاليل والأسعار'") &&
    sidebarSrc.includes("href: '/settings'") &&
    sidebarSrc.includes("label: 'تصميم فورمة المختبر'") &&
    sidebarSrc.includes("href: '/whatsapp'") &&
    sidebarSrc.includes("label: 'ربط الواتساب'") &&
    sidebarSrc.includes("href: '/system'") &&
    sidebarSrc.includes("label: 'الشبكة والنسخ الاحتياطي'"),
  'ReceptionSidebar must expose dedicated standalone sections for catalog, lab form designer, whatsapp, and system/backup'
);
assert.ok(
  settingsSrc.includes('PaperDesignerV2') &&
    !settingsSrc.includes('NetworkSettingsPanel') &&
    !settingsSrc.includes('WhatsAppOutboxPanel'),
  '/settings page must be dedicated exclusively to lab report form design'
);
assert.ok(
  phlebotomySrc.includes('BarcodeSettingsPanel'),
  '/phlebotomy page must host BarcodeSettingsPanel directly'
);

// 7. Clicking Unit opens inline input editor backed by updateCatalogTestUnit
assert.ok(resultsSrc.includes('editingUnitTestId') && resultsSrc.includes('updateCatalogTestUnit'), 'Unit cell must support direct inline typing & persistence');

// 8. Regression: ALL selected tests (including `categoryUserEdited: true` directTests like UREA/CREAT/VITD/CRP & custom tests)
// must render result input rows in ResultsGridPanel and never silently vanish when `sec.groups` is empty
assert.ok(
  resultsSrc.includes('buildResultsGridGroupedView(selectedTests'),
  'ResultsGridPanel must compute grouped sections via buildResultsGridGroupedView'
);
assert.ok(
  resultsSrc.includes('grp.tests.map((test) => renderTestRow(test))') &&
    resultsSrc.includes('sec.directTests.map((test) => renderTestRow(test))'),
  'ResultsGridPanel must render test rows for BOTH sec.groups and sec.directTests'
);

// 8a. Exact v2.5.2 reproduction: Urea, Creatinine, Vitamin D, CRP, Widal, and custom user-created test with categoryUserEdited=true
const lockedDirectTestsSelection = [
  { id: 't-urea', code: 'UREA', name: 'Blood Urea', category: 'Renal Function & Electrolytes', categoryUserEdited: true },
  { id: 't-creat', code: 'CREAT', name: 'Serum Creatinine', category: 'Renal Function & Electrolytes', categoryUserEdited: true },
  { id: 't-vitd', code: 'VITD', name: 'Vitamin D3 (25-OH)', category: 'Vitamins & Minerals', categoryUserEdited: true },
  { id: 't-crp', code: 'CRP', name: 'C-Reactive Protein', category: 'Immunology & Serology', categoryUserEdited: true },
  { id: 't-widal', code: 'WIDAL', name: 'Widal Test', category: 'Infectious Diseases & Virology', categoryUserEdited: true },
  { id: 'custom-lab-test-1', code: 'CUST_RENAL', name: 'Custom Renal Marker', category: 'Renal Function & Electrolytes', categoryUserEdited: true },
];
const lockedGrouped = buildResultsGridGroupedView(lockedDirectTestsSelection);
const renalSection = lockedGrouped.sections.find((s) => s.nameEn === 'Renal Function & Electrolytes');
assert.ok(renalSection, 'Renal Function & Electrolytes section must be created');
assert.equal(renalSection.groups.length, 0, 'User-edited section has empty subgroups');
assert.equal(renalSection.directTests.length, 3, 'Renal directTests must hold UREA, CREAT, and custom test');
assert.deepEqual(
  new Set(lockedGrouped.orderedVisibleTestIds),
  new Set(lockedDirectTestsSelection.map((t) => t.id)),
  '100% of locked/custom tests must appear in orderedVisibleTestIds (zero dropped inputs)'
);

// 8b. Mixed selection: standard subgrouped tests + canonical specialty directTests + user-section directTests + uncategorized
const mixedSelection = [
  { id: 't-fbs', code: 'FBS', name: 'Fasting Blood Sugar', category: 'Clinical Chemistry & Diabetes', categoryUserEdited: false },
  { id: 't-esr', code: 'ESR', name: 'Erythrocyte Sedimentation Rate', category: 'Hematology & Coagulation', categoryUserEdited: false },
  { id: 't-pt-locked', code: 'PT', name: 'Prothrombin Time', category: 'Hematology & Coagulation', categoryUserEdited: true },
  { id: 't-urea', code: 'UREA', name: 'Blood Urea', category: 'Renal Function & Electrolytes', categoryUserEdited: true },
  { id: 't-misc', code: 'MISC_CUSTOM', name: 'Misc Custom Assay', category: '', categoryUserEdited: false },
];
const mixedGrouped = buildResultsGridGroupedView(mixedSelection);
const hemaSec = mixedGrouped.sections.find((s) => s.nameEn === 'Hematology & Coagulation');
assert.ok(hemaSec && hemaSec.groups.length > 0 && hemaSec.directTests.length > 0, 'Canonical specialty section must preserve both groups and directTests simultaneously');
assert.equal(mixedGrouped.orderedVisibleTestIds.length, mixedSelection.length, 'Mixed selection must surface all tests in keyboard navigation order');
assert.deepEqual(
  new Set(mixedGrouped.orderedVisibleTestIds),
  new Set(mixedSelection.map((t) => t.id)),
  'Every test in mixed selection must be visible'
);

// 8c. Full catalog sweep with v2.5.2 fine-grained categories + categoryUserEdited=true
const finerCategoryOverrides: Record<string, string> = {
  UREA: 'Renal Function & Electrolytes',
  CREAT: 'Renal Function & Electrolytes',
  UA: 'Renal Function & Electrolytes',
  CHOL: 'Lipid Profile & Cardiac',
  TG: 'Lipid Profile & Cardiac',
  TSB: 'Liver Function',
  ALT: 'Liver Function',
  VITD: 'Vitamins & Minerals',
  FERR: 'Vitamins & Minerals',
};
const fullSimulatedLockedCatalog = INITIAL_TESTS_CATALOG.map((t, idx) => ({
  id: t.id || `cat-${idx}`,
  code: t.code,
  name: t.name,
  category: finerCategoryOverrides[String(t.code || '').toUpperCase()] || t.category || 'Clinical Chemistry & Diabetes',
  categoryUserEdited: idx % 2 === 0 || Boolean(finerCategoryOverrides[String(t.code || '').toUpperCase()]),
}));
const fullSweep = buildResultsGridGroupedView(fullSimulatedLockedCatalog);
const uniqueCatalogIds = new Set(fullSimulatedLockedCatalog.map((t) => t.id));
assert.equal(
  fullSweep.orderedVisibleTestIds.length,
  uniqueCatalogIds.size,
  'Zero tests from INITIAL_TESTS_CATALOG may ever be omitted from ResultsGridPanel'
);

// 9. Bottom UnifiedActionBar must stay strictly single-line (no wrap) and omit redundant patient auto-save status text
assert.ok(
  !actionBarSrc.includes('تم حفظ بيانات المريض تلقائياً'),
  'UnifiedActionBar must not render redundant "تم حفظ بيانات المريض تلقائياً" status text in the bottom bar'
);
assert.ok(
  !actionBarSrc.includes("flexWrap: 'wrap'") && actionBarSrc.includes("flexWrap: 'nowrap'"),
  'UnifiedActionBar must stay strictly on a single fixed line without flex wrapping'
);
assert.ok(
  !globalsCssSrc.match(/\.unified-action-bar(?:-group)?\s*\{[^}]*flex-wrap:\s*wrap/s) &&
    globalsCssSrc.includes('.unified-action-bar {'),
  'globals.css must enforce single-line nowrap layout for .unified-action-bar across viewports'
);

console.log('✅ Main Workspace Redesign Verification Unit Tests PASSED!');
