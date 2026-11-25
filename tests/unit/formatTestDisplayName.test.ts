import assert from 'node:assert/strict';
import { formatTestDisplayName } from '../../apps/web/src/lib/formatters';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/catalog/catalogData';

// 1. Standard English-only names stay untouched
assert.equal(formatTestDisplayName('Complete Blood Count', 'CBC'), 'Complete Blood Count');
assert.equal(formatTestDisplayName('Beta-hCG Quantitative (Serum)', 'BHCG'), 'Beta-hCG Quantitative (Serum)');

// 2. Names with inline Arabic suffix (" - <Arabic>") are stripped to English only
assert.equal(
  formatTestDisplayName('Pleural Fluid Analysis - تحليل السائل الجنبي', 'PLEURAL-FLUID'),
  'Pleural Fluid Analysis'
);
assert.equal(
  formatTestDisplayName('HOMA-IR (Insulin Resistance Index) - مؤشر مقاومة الإنسولين', 'HOMA-IR'),
  'HOMA-IR (Insulin Resistance Index)'
);
assert.equal(
  formatTestDisplayName('Hemoglobin Electrophoresis (HbA, HbA2, HbF, HbS) - الترحيل الكهربائي للهيموغلوبين', 'HB-ELECTRO'),
  'Hemoglobin Electrophoresis (HbA, HbA2, HbF, HbS)'
);

// 3. Inline Arabic in parentheses or leading Arabic prefix
assert.equal(formatTestDisplayName('Glucose (فحص السكر)', 'GLU'), 'Glucose');
assert.equal(formatTestDisplayName('تحليل السكر - Fasting Blood Sugar', 'FBS'), 'Fasting Blood Sugar');

// 4. Arabic-only name with English in parentheses or fallback code
assert.equal(
  formatTestDisplayName('باقة دهون الدم وصحة القلب (Lipid & Cardiovascular Panel)'),
  'Lipid & Cardiovascular Panel'
);
assert.equal(formatTestDisplayName('تحليل خاص', 'CUSTOM-1'), 'CUSTOM-1');

// 5. All catalog items produce non-empty display names without Arabic characters while retaining arabicName for search
for (const t of INITIAL_TESTS_CATALOG) {
  const display = formatTestDisplayName(t.name, t.code);
  assert.ok(display.length > 0, `Display name must be non-empty for ${t.id}`);
  assert.equal(
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(display),
    false,
    `Display name for ${t.id} should not contain Arabic: ${display}`
  );
}

assert.ok(
  INITIAL_TESTS_CATALOG.some((t) => t.arabicName && t.arabicName.includes('صورة الدم')),
  'Catalog items must retain arabicName for search'
);

console.log('✅ formatTestDisplayName.test.ts: All assertions passed.');
