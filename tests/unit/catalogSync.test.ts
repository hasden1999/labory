import assert from 'node:assert';
import {
  INITIAL_TESTS_CATALOG,
  CATALOG_SYNC_VERSION,
  LEGACY_TEST_ID_ALIASES,
  computeMissingCatalogTests,
  reconcileStoreTestsInMemory,
  normalizeCatalogKey,
} from '../../packages/data/src/index';

console.log('🧪 Starting Canonical Catalog & Reconciliation Unit Tests...');

// 1. Canonical Catalog uniqueness & integrity invariants
{
  const seenIds = new Set<string>();
  const seenCodes = new Set<string>();
  const seenNames = new Set<string>();

  for (const t of INITIAL_TESTS_CATALOG) {
    assert.ok(t.id && t.id.trim().length > 0, 'Every catalog item must have non-empty id');
    assert.strictEqual(seenIds.has(t.id), false, `Duplicate id found: ${t.id}`);
    seenIds.add(t.id);

    const codeKey = normalizeCatalogKey(t.code);
    if (codeKey) {
      assert.strictEqual(seenCodes.has(codeKey), false, `Duplicate code found: ${t.code}`);
      seenCodes.add(codeKey);
    }

    const nameKey = normalizeCatalogKey(t.name);
    assert.ok(nameKey.length > 0, `Test ${t.id} must have name`);
    assert.strictEqual(seenNames.has(nameKey), false, `Duplicate name found: ${t.name}`);
    seenNames.add(nameKey);

    assert.notStrictEqual(t.normalRange, 'Normal', `Placeholder normalRange="Normal" forbidden on ${t.id}`);
  }

  assert.strictEqual(INITIAL_TESTS_CATALOG.length, 1484, 'Canonical catalog must have exactly 1484 unique tests');
  assert.ok(INITIAL_TESTS_CATALOG.some((t) => t.id === 't-hvs-swab' && t.code === 'HVS-SWAB'), 'Canonical catalog must include H.V.Swab (HVS-SWAB)');
  assert.ok(CATALOG_SYNC_VERSION.length > 0);
  console.log(`✅ 1. Catalog uniqueness invariants passed (${INITIAL_TESTS_CATALOG.length} unique tests).`);
}

// 2. Non-destructive missing test calculation & inactive/alias preservation
{
  const subset = INITIAL_TESTS_CATALOG.slice(0, 320).map((t, idx) => {
    if (idx === 0) {
      return { ...t, price: 99000, isUserEdited: true }; // User custom price
    }
    if (idx === 1) {
      return { ...t, active: false }; // Intentionally deactivated test
    }
    if (t.id === 't-latex-preg') {
      return { ...t, refRangeText: '—', normalRange: 'Normal' };
    }
    return { ...t };
  });

  // Include an inactive LATEX-PREG case and a legacy alias + custom test
  const sampleSubset = [
    ...subset,
    { id: 't-pt-2', code: 'PT', name: 'Prothrombin Time (PT)', active: true, price: 12345 },
    { id: 'custom-lab-99', code: 'MYCUSTOM', name: 'Custom Local Test', active: true, price: 25000 },
  ];

  const missing = computeMissingCatalogTests(sampleSubset, INITIAL_TESTS_CATALOG, LEGACY_TEST_ID_ALIASES);
  // t-pt should NOT be inserted because t-pt-2 maps to t-pt via LEGACY_TEST_ID_ALIASES (or code/name)
  assert.strictEqual(missing.some((m) => m.id === 't-pt'), false, 'Legacy alias/existing PT must not duplicate');
  // Deactivated test idx===1 must NOT be re-inserted
  assert.strictEqual(missing.some((m) => m.id === subset[1].id), false, 'Deactivated test must not be re-inserted');
  // Added qualitative tests must be in missing
  assert.strictEqual(missing.some((m) => m.code === 'PREG-QUAL'), true, 'PREG-QUAL must be detected as missing');
  assert.strictEqual(missing.some((m) => m.code === 'CRP-LATEX'), true, 'CRP-LATEX must be detected as missing');

  // 2A. Default reconcileStoreTestsInMemory is strictly APPEND-ONLY (never mutates existing rows or prices)
  const storeTestsDefault: any[] = JSON.parse(JSON.stringify(sampleSubset));
  storeTestsDefault.push({
    id: 't-latex-preg',
    code: 'LATEX-PREG',
    name: 'Beta-hCG Qualitative (Latex)',
    active: true,
    price: 8888,
    refRangeText: '—',
    normalRange: 'Normal',
  });
  const defaultRes = reconcileStoreTestsInMemory(storeTestsDefault, INITIAL_TESTS_CATALOG, true, LEGACY_TEST_ID_ALIASES);
  assert.strictEqual(defaultRes.changed, true);
  assert.strictEqual(defaultRes.updatedExistingTests.length, 0, 'Default append-only sync MUST NOT mutate any existing rows');
  const latexDefaultRow = storeTestsDefault.find((t) => t.id === 't-latex-preg');
  assert.strictEqual(latexDefaultRow.price, 8888, 'Existing user price must never be overwritten');
  assert.strictEqual(latexDefaultRow.normalRange, 'Normal', 'Default append-only mode must leave existing placeholder normalRange untouched');

  // 2B. Explicit opt-in { allowRangeOverwrite: true } gap-fills placeholder ranges while preserving user prices/edits
  const storeTests: any[] = JSON.parse(JSON.stringify(sampleSubset));
  storeTests.push({
    id: 't-latex-preg',
    code: 'LATEX-PREG',
    name: 'Beta-hCG Qualitative (Latex)',
    active: true,
    price: 8888,
    refRangeText: '—',
    normalRange: 'Normal',
  });

  const res = reconcileStoreTestsInMemory(storeTests, INITIAL_TESTS_CATALOG, true, LEGACY_TEST_ID_ALIASES, new Set(), {
    allowRangeOverwrite: true,
  });
  assert.strictEqual(res.changed, true);

  // User price on idx === 0 & custom price on LATEX-PREG & custom test must remain intact
  assert.strictEqual(storeTests[0].price, 99000);
  const latexRow = storeTests.find((t) => t.id === 't-latex-preg');
  assert.strictEqual(latexRow.price, 8888, 'Existing user price must never be overwritten');
  assert.strictEqual(latexRow.normalRange, 'Negative: Non-pregnant | Positive: Pregnant', 'Opt-in allowRangeOverwrite should gap-fill placeholder normalRange');
  assert.ok(storeTests.some((t) => t.id === 'custom-lab-99'), 'Custom user test must remain untouched');

  // Total store tests: 320 + t-pt-2 + custom-lab-99 + t-latex-preg + missing(excluding t-latex-preg already added)
  assert.strictEqual(
    storeTests.filter((t) => t.active !== false && t.code === 'PREG-QUAL').length,
    1,
    'PREG-QUAL inserted exactly once'
  );

  console.log('✅ 2. Non-destructive reconciliation, alias mapping & user-edit preservation passed.');
}

console.log('🎉 ALL Canonical Catalog & Reconciliation Unit Tests PASSED Successfully!\n');
