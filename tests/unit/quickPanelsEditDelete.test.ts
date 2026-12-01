import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_QUICK_BUNDLES,
  filterVisibleQuickBundles,
  filterUserCustomPanels,
  resolveQuickBundleTestIds,
  extractPanelTestIds,
} from '../../apps/web/src/widgets/unified-workspace/lib/quickBundles';
import {
  createPanelSql,
  updatePanelSql,
  deletePanelSql,
  listPanelsSql,
  listCatalogTestsSql,
  getSettingsSql,
  updateSettingsSql,
} from '../../apps/web/src/lib/repos';

async function run() {
  console.log('🧪 Running Main Screen Quick Panels Edit & Delete Unit Tests...');

  // 1. Pure quickBundles helpers
  assert.equal(DEFAULT_QUICK_BUNDLES.length, 5, 'Should expose 5 default quick bundles');

  const visibleAfterHide = filterVisibleQuickBundles(['THYROID', 'lipid']);
  assert.deepEqual(
    visibleAfterHide.map((b) => b.key),
    ['diabetes', 'liver', 'kidney'],
    'Hidden built-in bundles must be filtered case-insensitively'
  );

  const mockCatalog = [
    { id: 't-gpt', code: 'GPT', name: 'ALT / GPT', active: true },
    { id: 't-got', code: 'GOT', name: 'AST / GOT', active: true },
    { id: 't-tsb', code: 'TSB', name: 'Total Bilirubin', active: true },
    { id: 't-alp', code: 'ALP', name: 'Alkaline Phosphatase', active: true },
    { id: 't-tsh', code: 'TSH', name: 'TSH', active: true },
  ];
  const liverIds = resolveQuickBundleTestIds('liver', mockCatalog);
  assert.deepEqual(
    liverIds,
    ['t-gpt', 't-got', 't-tsb', 't-alp'],
    'Liver bundle must resolve ALT->GPT and AST->GOT aliases cleanly'
  );

  const filteredPanels = filterUserCustomPanels([
    { id: 'p-5', name: 'باقة دهون الدم', price: 25000 },
    { id: 'panel_1700000000_ab12', name: 'Thyroid', price: 0 },
    { id: 'panel_1700000001_cd34', name: 'باقة الغدة الدرقية المعدلة', price: 40000 },
  ]);
  assert.deepEqual(
    filteredPanels.map((p) => p.id),
    ['panel_1700000000_ab12', 'panel_1700000001_cd34'],
    'Edited/promoted panel_* records must always remain visible regardless of name'
  );

  assert.deepEqual(
    extractPanelTestIds({ items: [{ testId: 't-tsh' }, { test: { id: 't-gpt' } }] }, mockCatalog),
    ['t-tsh', 't-gpt'],
    'extractPanelTestIds must read items[].testId and items[].test.id'
  );
  assert.deepEqual(
    extractPanelTestIds({ testCodes: ['ALT', 'TSH'] }, mockCatalog),
    ['t-gpt', 't-tsh'],
    'extractPanelTestIds must fall back to testCodes alias lookup when needed'
  );

  // 2. SQLite persistence round-trip: Create -> Update (name/desc/price/testIds) -> Delete
  const catalog = await listCatalogTestsSql();
  assert.ok(catalog.length >= 3, 'Seeded catalog must contain at least 3 tests');
  const [t1, t2, t3] = catalog;

  const created = await createPanelSql({
    name: 'باقة اختبار رئيسية',
    description: 'وصف أولي',
    price: 30000,
    testIds: [t1.id, t2.id],
  });
  assert.ok(String(created.id).startsWith('panel_'), 'Created panel ID must start with panel_');
  assert.equal(created.name, 'باقة اختبار رئيسية');
  assert.equal(created.price, 30000);
  assert.deepEqual(new Set(created.testIds), new Set([t1.id, t2.id]));

  const updated = await updatePanelSql(created.id, {
    name: 'باقة معدلة بالكامل',
    description: 'وصف محدث',
    price: 0,
    testIds: [t2.id, t3.id],
  });
  assert.ok(updated, 'updatePanelSql must return updated panel');
  assert.equal(updated.name, 'باقة معدلة بالكامل');
  assert.equal(updated.description, 'وصف محدث');
  assert.equal(updated.price, 0, 'Panel price must allow 0 (individual test pricing)');
  assert.deepEqual(new Set(updated.testIds), new Set([t2.id, t3.id]), 'Panel testIds must reflect edit');

  const listedAfterUpdate = await listPanelsSql();
  const foundUpdated = listedAfterUpdate.find((p) => p.id === created.id);
  assert.ok(foundUpdated, 'Updated panel must appear in listPanelsSql');
  assert.equal(foundUpdated.name, 'باقة معدلة بالكامل');
  assert.deepEqual(new Set(foundUpdated.testIds), new Set([t2.id, t3.id]));

  const deleted = await deletePanelSql(created.id);
  assert.equal(deleted, true, 'deletePanelSql must succeed');
  const listedAfterDelete = await listPanelsSql();
  assert.equal(
    listedAfterDelete.some((p) => p.id === created.id),
    false,
    'Deleted panel must not appear in listPanelsSql'
  );

  // 3. SQLite Settings persistence for hiddenQuickBundles (including preservation on unrelated PATCH)
  await updateSettingsSql({ hiddenQuickBundles: ['Thyroid', 'KIDNEY', 'thyroid', ''] });
  const settingsAfterHide = await getSettingsSql();
  assert.deepEqual(
    settingsAfterHide.hiddenQuickBundles,
    ['thyroid', 'kidney'],
    'hiddenQuickBundles must normalize to unique lowercase keys in SQLite'
  );

  await updateSettingsSql({ labName: 'مختبر الاختبار' });
  const settingsAfterUnrelated = await getSettingsSql();
  assert.deepEqual(
    settingsAfterUnrelated.hiddenQuickBundles,
    ['thyroid', 'kidney'],
    'Unrelated settings updates must never wipe hiddenQuickBundles'
  );

  // 4. Static UI wiring assertions on CatalogCartPanel.tsx
  const root = path.resolve(__dirname, '../..');
  const catalogCartSrc = fs.readFileSync(
    path.join(root, 'apps/web/src/widgets/unified-workspace/ui/CatalogCartPanel.tsx'),
    'utf8'
  );
  assert.ok(
    catalogCartSrc.includes('openEditBuiltinBundleModal') &&
      catalogCartSrc.includes('handleDeleteBuiltinBundle'),
    'Built-in quick packages on main screen must expose edit and delete handlers'
  );
  assert.ok(
    catalogCartSrc.includes('openEditCustomPanelModal') &&
      catalogCartSrc.includes('handleDeleteCustomPanel'),
    'Custom packages on main screen must expose edit and delete handlers'
  );
  assert.ok(
    catalogCartSrc.includes("'PATCH'") && catalogCartSrc.includes("'DELETE'") && catalogCartSrc.includes('/tests/panels/'),
    'CatalogCartPanel must wire PATCH and DELETE requests to /tests/panels/[id]'
  );
  assert.ok(
    catalogCartSrc.includes('<Pencil') && catalogCartSrc.includes('<Trash2'),
    'CatalogCartPanel must render visible Pencil (edit) and Trash2 (delete) action icons'
  );

  console.log('✅ Main Screen Quick Panels Edit & Delete Unit Tests PASSED!');
}

run().catch((err) => {
  console.error('❌ Quick Panels Edit & Delete Unit Tests FAILED:', err);
  process.exit(1);
});
