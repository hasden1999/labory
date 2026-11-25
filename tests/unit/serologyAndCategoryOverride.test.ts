import assert from 'node:assert';
import {
  RECEPTION_CATEGORIES,
  normalizeCategory,
  matchesReceptionCategory,
} from '../../apps/web/src/widgets/unified-workspace/lib/catalogOrdering';
import { classifyTestCanonical } from '../../packages/domain/src/grouping';

console.log('🧪 Running Serology Section & Category Override Tests...');

// 1. Dedicated SEROLOGY section in RECEPTION_CATEGORIES
const seroCat = RECEPTION_CATEGORIES.find((c) => c.id === 'SEROLOGY');
assert.ok(seroCat, 'SEROLOGY must exist in RECEPTION_CATEGORIES');
assert.strictEqual(seroCat?.label, 'Serology');

// 2. Category normalization for Arabic and English Serology labels
assert.strictEqual(normalizeCategory('الفحوصات السيرولوجية'), 'SEROLOGY');
assert.strictEqual(normalizeCategory('سيرولوجي'), 'SEROLOGY');
assert.strictEqual(normalizeCategory('Serology'), 'SEROLOGY');
assert.strictEqual(normalizeCategory('المناعة والأمصال'), 'IMMUNOLOGY');

// 3. Routine serology tests match SEROLOGY automatically
for (const sample of [
  { id: 't-widal', code: 'WIDAL', name: 'Widal Test', category: 'الأمراض المعدية والفيروسات' },
  { id: 't-rose', code: 'ROSE-BENGAL', name: 'Rose Bengal', category: 'الأمراض المعدية والفيروسات' },
  { id: 't-hbsag', code: 'HBSAG', name: 'HBsAg', category: 'الأمراض المعدية والفيروسات' },
  { id: 't-crp', code: 'CRP', name: 'C-Reactive Protein', category: 'الكيمياء السريرية والسكري' },
  { id: 't-rf', code: 'RF', name: 'Rheumatoid Factor', category: 'المناعة والأمصال' },
  { id: 't-vdrl', code: 'VDRL', name: 'VDRL', category: 'الأمراض المعدية والفيروسات' },
]) {
  assert.strictEqual(
    matchesReceptionCategory(sample, 'SEROLOGY'),
    true,
    `Expected ${sample.code} to match SEROLOGY`
  );
}

// 4. User-edited category overrides old section in both Reception and Printed Report
const movedTsh = {
  id: 't-tsh',
  code: 'TSH',
  name: 'Thyroid Stimulating Hormone',
  category: 'الفحوصات السيرولوجية',
  categoryUserEdited: true,
};
assert.strictEqual(matchesReceptionCategory(movedTsh, 'SEROLOGY'), true);
assert.strictEqual(matchesReceptionCategory(movedTsh, 'HORMONES'), false);

const movedCanonical = classifyTestCanonical(movedTsh);
assert.strictEqual(movedCanonical.specialtyId, 'spec-immunology');
assert.strictEqual(movedCanonical.groupId, 'grp-infectious');

const movedCrpToBiochem = {
  id: 't-crp',
  code: 'CRP',
  name: 'C-Reactive Protein',
  category: 'الكيمياء السريرية والسكري',
  categoryUserEdited: true,
};
assert.strictEqual(matchesReceptionCategory(movedCrpToBiochem, 'BIOCHEMISTRY'), true);
assert.strictEqual(matchesReceptionCategory(movedCrpToBiochem, 'SEROLOGY'), false);

console.log('✅ Serology Section & Category Override Tests PASSED!');
