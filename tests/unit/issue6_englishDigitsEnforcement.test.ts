/**
 * Issue 6 Regression Suite: Strict Global English Digits Enforcement
 *
 * Exhaustive unit verification of:
 * - `toEnglishDigits`, `hasNonLatinDigits`, `formatEnglishNumber`
 * - `formatEnglishDate`, `formatEnglishDateTime`, `formatEnglishTime`
 * - `normalizeIraqiPhone`, `parseIraqiPriceInput`
 *
 * Run with: npx tsx tests/unit/issue6_englishDigitsEnforcement.test.ts
 */
import assert from 'node:assert';
import {
  toEnglishDigits,
  hasNonLatinDigits,
  formatEnglishNumber,
  formatEnglishDate,
  formatEnglishDateTime,
  formatEnglishTime,
} from '../../apps/web/src/lib/formatters';
import { normalizeIraqiPhone } from '../../apps/web/src/lib/orderHelpers';
import { parseIraqiPriceInput } from '../../apps/web/src/widgets/unified-workspace/lib/discountPricing';

const ARABIC_OR_NON_LATIN_DIGITS_RE = /[\u0660-\u0669\u06F0-\u06F9\u066B\uFF10-\uFF19]/;

async function runTests() {
  console.log('==================================================================');
  console.log('🧪 ISSUE 6: ENGLISH DIGITS ENFORCEMENT REGRESSION SUITE');
  console.log('==================================================================\n');

  // 1. Eastern Arabic (٠-٩), Persian/Kurdish (۰-۹), Arabic decimal (٫), Fullwidth (０-９)
  console.log('▶ [1/5] Verifying toEnglishDigits & hasNonLatinDigits across all numeral systems...');
  assert.strictEqual(toEnglishDigits('٠١٢٣٤٥٦٧٨٩'), '0123456789', 'Eastern Arabic digits must map 0-9');
  assert.strictEqual(toEnglishDigits('۰۱۲۳۴۵۶۷۸۹'), '0123456789', 'Persian/Kurdish digits must map 0-9');
  assert.strictEqual(toEnglishDigits('０１２３４５６７８９'), '0123456789', 'Fullwidth digits must map 0-9');
  assert.strictEqual(toEnglishDigits('١٢٫٥٠'), '12.50', 'Arabic decimal separator ٫ must convert to "."');
  assert.strictEqual(toEnglishDigits('۰٫۷۵'), '0.75', 'Persian digits with Arabic decimal separator must convert');
  assert.strictEqual(toEnglishDigits(null), '');
  assert.strictEqual(toEnglishDigits(undefined), '');
  assert.strictEqual(toEnglishDigits(12345), '12345');

  // Mixed Arabic names + digits -> preserves Arabic letters, converts digits only
  assert.strictEqual(toEnglishDigits('زينب ٢٥'), 'زينب 25', 'Mixed Arabic name + Eastern Arabic digits must preserve Arabic letters');
  assert.strictEqual(toEnglishDigits('أحمد علي ۰۷۷۰۱۲۳'), 'أحمد علي 0770123', 'Mixed Arabic name + Persian digits must preserve Arabic letters');
  assert.strictEqual(toEnglishDigits('مريض رقم ４２ — نتيجة ١٣٫٨'), 'مريض رقم 42 — نتيجة 13.8');

  assert.strictEqual(hasNonLatinDigits('٠'), true);
  assert.strictEqual(hasNonLatinDigits('۹'), true);
  assert.strictEqual(hasNonLatinDigits('١٢٫٥'), true);
  assert.strictEqual(hasNonLatinDigits('٫'), true);
  assert.strictEqual(hasNonLatinDigits('５'), true);
  assert.strictEqual(hasNonLatinDigits('زينب ٢٥'), true);
  assert.strictEqual(hasNonLatinDigits('زينب 25'), false);
  assert.strictEqual(hasNonLatinDigits('0123456789.50'), false);
  assert.strictEqual(hasNonLatinDigits('مختبر الرضا'), false);
  assert.strictEqual(hasNonLatinDigits(''), false);
  assert.strictEqual(hasNonLatinDigits(null), false);
  assert.strictEqual(hasNonLatinDigits(undefined), false);
  console.log('   ✅ Eastern Arabic, Persian/Kurdish, Fullwidth, decimal ٫ & mixed text verified');

  // 2. formatEnglishNumber
  console.log('▶ [2/5] Verifying formatEnglishNumber...');
  const num25k = formatEnglishNumber(25000);
  assert.strictEqual(num25k, '25,000', `Expected "25,000", got "${num25k}"`);
  assert.strictEqual(ARABIC_OR_NON_LATIN_DIGITS_RE.test(num25k), false);

  assert.strictEqual(formatEnglishNumber('٢٥٠٠٠'), '25,000', 'Eastern Arabic numeric string must format to "25,000"');
  assert.strictEqual(formatEnglishNumber('۱۲۵۰۰'), '12,500', 'Persian numeric string must format to "12,500"');
  assert.strictEqual(formatEnglishNumber('١٢٣٤٫٥', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), '1,234.50');
  assert.strictEqual(formatEnglishNumber(null), '0');
  assert.strictEqual(formatEnglishNumber(''), '0');
  console.log('   ✅ formatEnglishNumber verified with zero non-Latin digits');

  // 3. formatEnglishDate / formatEnglishDateTime / formatEnglishTime
  console.log('▶ [3/5] Verifying formatEnglishDate, formatEnglishDateTime & formatEnglishTime...');
  const sampleDate = new Date('2026-11-27T14:35:09Z');
  const dmy = formatEnglishDate(sampleDate, 'DMY');
  const iso = formatEnglishDate(sampleDate, 'ISO');
  const customDate = formatEnglishDate(sampleDate, { year: 'numeric', month: 'short', day: '2-digit' });
  const dtDefault = formatEnglishDateTime(sampleDate);
  const dtCustom = formatEnglishDateTime(sampleDate, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const tDefault = formatEnglishTime(sampleDate);
  const tWithSec = formatEnglishTime(sampleDate, true);
  const tCustom = formatEnglishTime(sampleDate, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  for (const [label, out] of [
    ['formatEnglishDate(DMY)', dmy],
    ['formatEnglishDate(ISO)', iso],
    ['formatEnglishDate(custom)', customDate],
    ['formatEnglishDateTime(default)', dtDefault],
    ['formatEnglishDateTime(custom)', dtCustom],
    ['formatEnglishTime(default)', tDefault],
    ['formatEnglishTime(seconds)', tWithSec],
    ['formatEnglishTime(custom)', tCustom],
    ['formatEnglishDateTime(now)', formatEnglishDateTime(new Date())],
  ] as const) {
    assert.ok(out && out !== '-', `${label} must produce non-empty formatted string`);
    assert.strictEqual(
      hasNonLatinDigits(out),
      false,
      `${label} must contain ZERO non-Latin digits; got: "${out}"`
    );
    assert.strictEqual(
      ARABIC_OR_NON_LATIN_DIGITS_RE.test(out),
      false,
      `${label} regex check failed; got: "${out}"`
    );
  }
  assert.ok(/^\d{2}\/\d{2}\/\d{4}$/.test(dmy), `Expected DD/MM/YYYY, got "${dmy}"`);
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(iso), `Expected YYYY-MM-DD, got "${iso}"`);
  assert.ok(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2} (AM|PM)$/.test(dtDefault), `Unexpected DateTime format: "${dtDefault}"`);
  assert.ok(/^\d{2}:\d{2} (AM|PM)$/.test(tDefault), `Unexpected Time format: "${tDefault}"`);
  assert.ok(/^\d{2}:\d{2}:\d{2} (AM|PM)$/.test(tWithSec), `Unexpected Time+Sec format: "${tWithSec}"`);
  console.log('   ✅ Date, DateTime & Time formatters verified with zero Arabic-Indic digits');

  // 4. normalizeIraqiPhone
  console.log('▶ [4/5] Verifying normalizeIraqiPhone with Arabic, Persian & Fullwidth numerals...');
  assert.strictEqual(
    normalizeIraqiPhone('٠٧٧٠١٢٣٤٥٦٧'),
    '9647701234567',
    'Eastern Arabic Iraqi phone must normalize to 9647701234567 (never empty string!)'
  );
  assert.strictEqual(
    normalizeIraqiPhone('۰۷۸۰۱۲۳۴۵۶۷'),
    '9647801234567',
    'Persian/Kurdish Iraqi phone must normalize to 9647801234567'
  );
  assert.strictEqual(
    normalizeIraqiPhone('+٩٦٤ ٧٧٠ ١٢٣ ٤٥٦٧'),
    '9647701234567',
    'International +964 Eastern Arabic phone must normalize cleanly'
  );
  assert.strictEqual(
    normalizeIraqiPhone('00٩٦٤٧٩٠٩٩٩٨٨٧٧'),
    '9647909998877'
  );
  assert.strictEqual(normalizeIraqiPhone('０７７１５５５４４３３'), '9647715554433');
  assert.strictEqual(normalizeIraqiPhone('07701234567'), '9647701234567');
  assert.strictEqual(normalizeIraqiPhone(''), '');
  assert.strictEqual(normalizeIraqiPhone(null), '');
  console.log('   ✅ normalizeIraqiPhone verified across all numeral systems');

  // 5. parseIraqiPriceInput
  console.log('▶ [5/5] Verifying parseIraqiPriceInput with Arabic/Persian/Fullwidth digits & separators...');
  assert.strictEqual(parseIraqiPriceInput('٢٥٠٠٠'), 25000);
  assert.strictEqual(parseIraqiPriceInput('٢٥,٠٠٠'), 25000);
  assert.strictEqual(parseIraqiPriceInput('٢٥،٠٠٠'), 25000);
  assert.strictEqual(parseIraqiPriceInput('۱۲۵۰۰'), 12500);
  assert.strictEqual(parseIraqiPriceInput('١٢٫٥٠'), 13, 'Decimal price 12.50 rounds to nearest IQD (13)');
  assert.strictEqual(parseIraqiPriceInput('２５,０００'), 25000);
  assert.strictEqual(parseIraqiPriceInput('15,000'), 15000);
  assert.strictEqual(parseIraqiPriceInput(''), null);
  assert.strictEqual(parseIraqiPriceInput('   '), null);
  console.log('   ✅ parseIraqiPriceInput verified');

  console.log('\n==================================================================');
  console.log('✅ ALL 5/5 ISSUE 6 ASSERTIONS PASSED!');
  console.log('==================================================================');
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n❌ ISSUE 6 TEST FAILED:', err);
    process.exit(1);
  });
