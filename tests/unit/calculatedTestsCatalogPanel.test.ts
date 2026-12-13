import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/catalog/catalogData';
import {
  buildCalculatedCatalogEntries,
  summarizeCalculatedCatalogEntries,
  filterCalculatedCatalogEntries,
  probeFormulaEngineBehavior,
} from '../../apps/web/src/components/catalog/calculatedTestsHelpers';

console.log('1. Verifying catalog calculated-tests extraction & mode classification...');

const entries = buildCalculatedCatalogEntries(INITIAL_TESTS_CATALOG);
const summary = summarizeCalculatedCatalogEntries(entries);

assert.ok(
  summary.totalTests >= 165,
  `Expected >= 165 calculated tests from INITIAL_TESTS_CATALOG, got ${summary.totalTests}`
);
assert.ok(
  summary.uniqueFormulasCount >= 115,
  `Expected >= 115 unique formulas, got ${summary.uniqueFormulasCount}`
);
assert.ok(summary.pureAutoCount >= 70, `Expected >= 70 AUTO_PURE tests, got ${summary.pureAutoCount}`);
assert.ok(summary.bidirectionalCount >= 5, `Expected >= 5 BIDIRECTIONAL tests, got ${summary.bidirectionalCount}`);
assert.ok(summary.auxiliaryCount >= 20, `Expected >= 20 AUXILIARY tests, got ${summary.auxiliaryCount}`);
assert.equal(
  summary.pureAutoCount + summary.bidirectionalCount + summary.auxiliaryCount,
  summary.totalTests,
  'Mode counts must partition totalTests exactly'
);

// Check representative tests across all 3 modes
const byFormulaId = new Map<string, typeof entries[number]>();
for (const e of entries) {
  if (!byFormulaId.has(e.meta.formulaId)) {
    byFormulaId.set(e.meta.formulaId, e);
  }
}

const egfr = byFormulaId.get('EGFR');
assert.ok(egfr, 'EGFR must exist in calculated catalog entries');
assert.equal(egfr.mode, 'AUTO_PURE', 'EGFR should be classified as AUTO_PURE');
assert.equal(egfr.needsPatientAgeOrGender, true, 'EGFR must indicate patient age/gender dependency');

const bun = byFormulaId.get('BUN');
assert.ok(bun, 'BUN must exist in calculated catalog entries');
assert.equal(bun.mode, 'BIDIRECTIONAL', 'BUN should be classified as BIDIRECTIONAL');

const crclCg = byFormulaId.get('CRCL_CG');
assert.ok(crclCg, 'CRCL_CG (Cockcroft-Gault) must exist in calculated catalog entries');
assert.equal(crclCg.mode, 'AUXILIARY', 'Cockcroft-Gault requires weight and must be AUXILIARY');

const inr = byFormulaId.get('INR');
assert.ok(inr, 'INR must exist in calculated catalog entries');
assert.equal(inr.mode, 'BIDIRECTIONAL', 'INR accepts direct analyzer values and must be BIDIRECTIONAL');
assert.equal(inr.isPurelyDerivedFromSample, false, 'INR formula also requires auxiliary PT Control & ISI');

const ptRatio = byFormulaId.get('PT_RATIO');
assert.ok(ptRatio, 'PT_RATIO must exist in calculated catalog entries');
assert.equal(ptRatio.mode, 'AUXILIARY', 'PT_RATIO requires PT Control and must be AUXILIARY');

// Verify every entry has non-empty expression & Arabic label
for (const e of entries) {
  assert.ok(e.meta.expression && e.meta.expression.trim().length > 0, `${e.meta.formulaId} missing expression`);
  assert.ok(e.meta.arabicLabel && e.meta.arabicLabel.trim().length > 0, `${e.meta.formulaId} missing arabicLabel`);
}

console.log('2. Verifying search, category & mode filtering...');

const egfrSearch = filterCalculatedCatalogEntries(entries, { search: 'CKD-EPI' });
assert.ok(egfrSearch.some((e) => e.meta.formulaId === 'EGFR'), 'Search by expression must find EGFR');

const arabicSearch = filterCalculatedCatalogEntries(entries, { search: 'الترشيح الكبيبي' });
assert.ok(arabicSearch.some((e) => e.meta.formulaId === 'EGFR'), 'Search by Arabic label must find EGFR');

const onlyBidi = filterCalculatedCatalogEntries(entries, { mode: 'BIDIRECTIONAL' });
assert.equal(onlyBidi.length, summary.bidirectionalCount);
assert.ok(onlyBidi.every((e) => e.mode === 'BIDIRECTIONAL'));

const renalOnly = filterCalculatedCatalogEntries(entries, { category: 'Renal Function & Electrolytes' });
assert.ok(renalOnly.length >= 10, `Expected >= 10 Renal formulas, got ${renalOnly.length}`);
assert.ok(renalOnly.every((e) => e.meta.category === 'Renal Function & Electrolytes'));

console.log('3. Verifying live read-only formula sandbox simulation...');

const egfrAdult = probeFormulaEngineBehavior(
  egfr.test,
  egfr.meta,
  { creat: '1.0', age: '45' },
  { age: 45, gender: 'MALE' }
);
assert.ok(egfrAdult && egfrAdult.value !== null && egfrAdult.value > 80, 'Adult eGFR simulation must return valid value');
assert.ok(egfrAdult.interpretation?.includes('KDIGO'), 'Adult eGFR simulation must include KDIGO stage');

const egfrChild = probeFormulaEngineBehavior(
  egfr.test,
  egfr.meta,
  { creat: '0.6', age: '12' },
  { age: 12, gender: 'MALE' }
);
assert.ok(egfrChild && egfrChild.value === null && Boolean(egfrChild.invalidReason), 'Pediatric eGFR must show clinical invalidReason');

const inrIsi1 = probeFormulaEngineBehavior(inr.test, inr.meta, { pt: '24', ptCtrl: '12', isi: '1.0' });
assert.equal(inrIsi1?.formattedValue, '2.00', 'INR(24/12, ISI=1.0) must equal 2.00');

const inrIsi15 = probeFormulaEngineBehavior(inr.test, inr.meta, { pt: '24', ptCtrl: '12', isi: '1.5' });
assert.equal(inrIsi15?.formattedValue, '2.83', 'INR(24/12, ISI=1.5) must equal 2.83');

console.log('4. Verifying CatalogManagerView header & lazy view wiring...');

const catalogViewSrc = fs.readFileSync(
  path.resolve('apps/web/src/components/catalog/CatalogManagerView.tsx'),
  'utf8'
);
assert.ok(catalogViewSrc.includes('الفحوصات الحاسبية'), 'Top bar button label must be present');
assert.ok(catalogViewSrc.includes("import('./CalculatedTestsPanel')"), 'CalculatedTestsPanel must be lazy-loaded via next/dynamic');
assert.ok(catalogViewSrc.includes('showCalculatedView'), 'Full-view toggle state must be wired');

console.log(
  `PASS: calculatedTestsCatalogPanel (${summary.totalTests} tests, ${summary.uniqueFormulasCount} formulas, ${summary.pureAutoCount} AUTO / ${summary.bidirectionalCount} BIDI / ${summary.auxiliaryCount} AUX)`
);
