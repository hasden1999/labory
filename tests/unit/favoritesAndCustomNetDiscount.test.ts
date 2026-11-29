import assert from 'node:assert/strict';
import {
  RECEPTION_CATEGORIES,
  getFavoriteTests,
  type TestCatalogItem,
} from '../../apps/web/src/widgets/unified-workspace/lib/catalogOrdering';
import {
  parseIraqiPriceInput,
  computeDiscountFromNetTotal,
  computeDiscountFromPercent,
} from '../../apps/web/src/widgets/unified-workspace/lib/discountPricing';
import { hydrateSettingsFromRow } from '../../apps/web/src/lib/repos/settingsLicenseRepo';

console.log('🧪 Running Favorites List & Post-Discount Net Price Unit Tests...');

// 1. Category Rail ordering: FAVORITES must appear directly below MOST_USED
assert.strictEqual(RECEPTION_CATEGORIES[0].id, 'MOST_USED', 'MOST_USED must stay first');
assert.strictEqual(RECEPTION_CATEGORIES[1].id, 'FAVORITES', 'FAVORITES must be directly below MOST_USED');
assert.strictEqual(RECEPTION_CATEGORIES[1].label, 'Favorites', 'FAVORITES label should be Favorites');
assert.strictEqual(RECEPTION_CATEGORIES[1].isFavorite, true, 'FAVORITES should carry isFavorite flag');
assert.strictEqual(RECEPTION_CATEGORIES[2].id, 'BIOCHEMISTRY', 'BIOCHEMISTRY follows FAVORITES');

// 2. getFavoriteTests: preserves order, deduplicates, supports id & code fallback, prefers active tests
const sampleCatalog: TestCatalogItem[] = [
  { id: 't-cbc', code: 'CBC', name: 'Complete Blood Count', category: 'Hematology', price: 10000, active: true },
  { id: 't-fbs', code: 'FBS', name: 'Fasting Blood Sugar', category: 'Biochemistry', price: 5000, active: true },
  { id: 't-tsh-old', code: 'TSH', name: 'TSH Inactive', category: 'Hormones', price: 12000, active: false },
  { id: 't-tsh', code: 'TSH', name: 'Thyroid Stimulating Hormone', category: 'Hormones', price: 15000, active: true },
  { id: 't-vitd', code: 'VITD', name: 'Vitamin D3', category: 'Hormones', price: 25000, active: true },
];

assert.deepStrictEqual(getFavoriteTests(sampleCatalog, []), [], 'Empty favorites yields empty list');
const resolvedFavs = getFavoriteTests(sampleCatalog, ['t-vitd', 'TSH', 't-cbc', 't-vitd', 'cbc', 'unknown-id']);
assert.deepStrictEqual(
  resolvedFavs.map((t) => t.id),
  ['t-vitd', 't-tsh', 't-cbc'],
  'Favorites should preserve order, resolve code fallback to active test, and deduplicate'
);

// 3. parseIraqiPriceInput: English, Arabic, Persian digits, commas, whitespace, invalid/empty
assert.strictEqual(parseIraqiPriceInput('25000'), 25000);
assert.strictEqual(parseIraqiPriceInput('25,000'), 25000);
assert.strictEqual(parseIraqiPriceInput('٢٥٠٠٠'), 25000);
assert.strictEqual(parseIraqiPriceInput('٢٥،٥٠٠'), 25500);
assert.strictEqual(parseIraqiPriceInput('۳۰,۰۰۰'), 30000);
assert.strictEqual(parseIraqiPriceInput('0'), 0);
assert.strictEqual(parseIraqiPriceInput('   '), null);
assert.strictEqual(parseIraqiPriceInput(''), null);

// 4. computeDiscountFromNetTotal: direct post-discount pricing
const mid = computeDiscountFromNetTotal(35000, 30000);
assert.deepStrictEqual(mid, {
  netTotal: 30000,
  discountAmount: 5000,
  discountPercent: 14.3,
  clamped: false,
});

const fullWaiver = computeDiscountFromNetTotal(25000, 0);
assert.deepStrictEqual(fullWaiver, {
  netTotal: 0,
  discountAmount: 25000,
  discountPercent: 100,
  clamped: false,
});

const noDiscount = computeDiscountFromNetTotal(25000, 25000);
assert.deepStrictEqual(noDiscount, {
  netTotal: 25000,
  discountAmount: 0,
  discountPercent: 0,
  clamped: false,
});

const overGross = computeDiscountFromNetTotal(35000, 42000);
assert.deepStrictEqual(overGross, {
  netTotal: 35000,
  discountAmount: 0,
  discountPercent: 0,
  clamped: true,
});

const negativeTarget = computeDiscountFromNetTotal(20000, -5000);
assert.deepStrictEqual(negativeTarget, {
  netTotal: 0,
  discountAmount: 20000,
  discountPercent: 100,
  clamped: true,
});

// 5. computeDiscountFromPercent: standard quick presets
assert.deepStrictEqual(computeDiscountFromPercent(40000, 25), {
  netTotal: 30000,
  discountAmount: 10000,
  discountPercent: 25,
  clamped: false,
});
assert.deepStrictEqual(computeDiscountFromPercent(40000, 0), {
  netTotal: 40000,
  discountAmount: 0,
  discountPercent: 0,
  clamped: false,
});
assert.deepStrictEqual(computeDiscountFromPercent(40000, 100), {
  netTotal: 0,
  discountAmount: 40000,
  discountPercent: 100,
  clamped: false,
});

// 6. Settings hydration normalizes favoriteTestIds cleanly
const hydrated = hydrateSettingsFromRow({
  extendedJson: JSON.stringify({
    favoriteTestIds: ['t-cbc', '  ', 't-fbs', 't-cbc', null, 't-vitd'],
  }),
});
assert.deepStrictEqual(hydrated.favoriteTestIds, ['t-cbc', 't-fbs', 't-vitd']);

const hydratedEmpty = hydrateSettingsFromRow(null);
assert.deepStrictEqual(hydratedEmpty.favoriteTestIds, []);

console.log('✅ Favorites List & Post-Discount Net Price Unit Tests PASSED!');
