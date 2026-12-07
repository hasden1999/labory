import assert from 'node:assert/strict';
import {
  calculateHomaIr,
  classifyResultRange,
  computeHomaIrFromTestEntries,
  isFastingGlucoseTest,
  isFastingInsulinTest,
  isHomaIrTest,
} from '../../packages/domain/src';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/catalog/catalogData';

// 1. Catalog metadata sanity check (t-homa & t-homa-ir)
const tHoma = INITIAL_TESTS_CATALOG.find((t) => t.id === 't-homa');
const tHomaIr = INITIAL_TESTS_CATALOG.find((t) => t.id === 't-homa-ir');
assert.ok(tHoma, 't-homa must exist in catalog');
assert.equal(tHoma.unit, 'Index');
assert.equal(tHoma.refRangeLow, 0.5);
assert.equal(tHoma.refRangeHigh, 1.9);
assert.ok(tHomaIr, 't-homa-ir must exist in catalog');
assert.equal(tHomaIr.isCalculated, true);

// 2. Unit-aware HOMA-IR formula (mg/dL vs mmol/L) & backward compatibility
const mgdlRes = calculateHomaIr(110, 15);
assert.equal(mgdlRes.value, 4.07);
assert.equal(mgdlRes.interpretation, 'Significant Insulin Resistance (>= 2.5)');

const mmolRes = calculateHomaIr(5.5, 10, 'mmol/L');
assert.equal(mmolRes.value, 2.44);
assert.equal(mmolRes.interpretation, 'Borderline Insulin Resistance (2.0 - 2.49)');

const invalidRes = calculateHomaIr(-50, 10);
assert.equal(invalidRes.value, 0);
assert.equal(invalidRes.interpretation, 'Indeterminate (Invalid input)');

// 3. Test matchers: strict inclusion / exclusion
assert.equal(isHomaIrTest({ id: 't-homa-ir', code: 'HOMA-IR', name: 'HOMA-IR' }), true);
assert.equal(isHomaIrTest({ id: 't-homa', code: 'HOMA', name: 'HOMA-IR (Insulin Resistance Index)' }), true);
assert.equal(isHomaIrTest({ id: 't-fbs', code: 'FBS', name: 'Fasting Blood Sugar' }), false);

assert.equal(isFastingGlucoseTest({ id: 't-fbs', code: 'FBS', name: 'Fasting Blood Sugar (Glucose)' }), true);
assert.equal(isFastingGlucoseTest({ id: 't-glu-f', code: 'GLU-F', name: 'Fasting Glucose' }), true);
assert.equal(isFastingGlucoseTest({ id: 't-rbs', code: 'RBS', name: 'Random Blood Sugar' }), false);
assert.equal(isFastingGlucoseTest({ id: 't-glu-2h', code: 'GLU-2H', name: '2-Hour Postprandial Glucose' }), false);
assert.equal(isFastingGlucoseTest({ id: 't-homa-ir', code: 'HOMA-IR', name: 'HOMA-IR' }), false);

assert.equal(isFastingInsulinTest({ id: 't-insulin', code: 'INSULIN', name: 'Insulin (Fasting)' }), true);
assert.equal(isFastingInsulinTest({ id: 't-ins-f', code: 'INS-F', name: 'Fasting Insulin' }), true);
assert.equal(isFastingInsulinTest({ id: 't-ins-pp', code: 'INS-PP', name: 'Insulin Postprandial' }), false);
assert.equal(isFastingInsulinTest({ id: 't-ins-ab', code: 'INSULIN-AB', name: 'Insulin Antibodies' }), false);

// 4. Multi-entry derivation including Arabic numerals and mmol/L conversion
const summaryMgDl = computeHomaIrFromTestEntries([
  { testId: 't-fbs', testCode: 'FBS', value: '١٠٠', unit: 'mg/dL' },
  { testId: 't-insulin', testCode: 'INSULIN', value: '12.5', unit: 'uIU/mL' },
  { testId: 't-rbs', testCode: 'RBS', value: '200', unit: 'mg/dL' }, // must be ignored!
]);
assert.equal(summaryMgDl.value, 3.09);
assert.equal(summaryMgDl.formattedValue, '3.09');

const summaryMmol = computeHomaIrFromTestEntries([
  { test: { id: 't-glu-f', code: 'GLU-F', name: 'Fasting Glucose', unit: 'mmol/L' }, resultValue: '5.5' },
  { test: { id: 't-insulin', code: 'INSULIN', name: 'Insulin (Fasting)', unit: 'uIU/mL' }, resultValue: '10' },
]);
assert.equal(summaryMmol.value, 2.44);
assert.equal(summaryMmol.formattedValue, '2.44');
assert.equal(summaryMmol.glucoseUnit, 'mmol/L');

const summaryMissing = computeHomaIrFromTestEntries([
  { testId: 't-fbs', testCode: 'FBS', value: '95' },
  { testId: 't-insulin', testCode: 'INSULIN', value: '' },
]);
assert.equal(summaryMissing.value, null);
assert.equal(summaryMissing.formattedValue, '');

// 5. Status classification against multi-bracket t-homa-ir and single-range t-homa
const homaIrHigh = classifyResultRange(4.07, tHomaIr, {});
assert.equal(homaIrHigh.status, 'HIGH');
assert.equal(homaIrHigh.isAbnormal, true);

const homaHigh = classifyResultRange(4.07, tHoma, {});
assert.equal(homaHigh.status, 'HIGH');
assert.equal(homaHigh.isAbnormal, true);

const homaNormal = classifyResultRange(1.4, tHomaIr, {});
assert.equal(homaNormal.status, 'NORMAL');
assert.equal(homaNormal.isAbnormal, false);

console.log('✅ homaIrCalculation.test.ts: All assertions passed.');
