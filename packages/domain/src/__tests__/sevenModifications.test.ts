import assert from 'node:assert/strict';
import {
  formatClinicalAge,
  formatClinicalAgeArabic,
  normalizeAgeToBirthDate,
} from '../ageUtils';
import {
  classifyResultRange,
  formatRangeLineBidi,
  resolveDynamicReferenceRange,
} from '../rangeClassification';

function runSevenModificationsTests() {
  console.log('🧪 Testing Clinical Requirements Verification (7 Modifications)...');

  // --- Requirement 4: Patient Age Formatting in Months and Days ---

  // 1. formats infant age given in days only
  {
    const formatted = formatClinicalAge({ age: 0, ageMonths: 0, ageDays: 14 });
    assert.strictEqual(formatted, '14 D');

    const arabic = formatClinicalAgeArabic({ age: 0, ageMonths: 0, ageDays: 14 });
    assert.strictEqual(arabic, '14 يوماً');
  }

  // 2. formats infant age given in months only
  {
    const formatted = formatClinicalAge({ age: 0, ageMonths: 5, ageDays: 0 });
    assert.strictEqual(formatted, '5 M');

    const arabic = formatClinicalAgeArabic({ age: 0, ageMonths: 5, ageDays: 0 });
    assert.strictEqual(arabic, '5 أشهر');
  }

  // 3. formats infant age given in months and days
  {
    const formatted = formatClinicalAge({ age: 0, ageMonths: 3, ageDays: 12 });
    assert.strictEqual(formatted, '3 M 12 D');

    const arabic = formatClinicalAgeArabic({ age: 0, ageMonths: 3, ageDays: 12 });
    assert.strictEqual(arabic, '3 أشهر و 12 يوم');
  }

  // 4. formats toddler age given in years and months
  {
    const formatted = formatClinicalAge({ age: 2, ageMonths: 4, ageDays: 0 });
    assert.strictEqual(formatted, '2 Y 4 M');

    const arabic = formatClinicalAgeArabic({ age: 2, ageMonths: 4, ageDays: 0 });
    assert.strictEqual(arabic, 'سنتان و 4 أشهر');
  }

  // 5. formats pediatric (<18y) with years & months and adult (>=18y) in years only
  {
    const formatted = formatClinicalAge({ age: 7, ageMonths: 2, ageDays: 5 });
    assert.strictEqual(formatted, '7 Y 2 M');

    const arabic = formatClinicalAgeArabic({ age: 7, ageMonths: 2, ageDays: 5 });
    assert.strictEqual(arabic, '7 سنوات و شهران');

    const adultFormatted = formatClinicalAge({ age: 25, ageMonths: 4, ageDays: 0 });
    assert.strictEqual(adultFormatted, '25 Y');
  }

  // 6. normalizes age with months and days into estimated birthDate
  {
    const now = new Date('2026-10-15T12:00:00Z');
    const normalized = normalizeAgeToBirthDate({ years: 0, months: 6, days: 10 }, now);
    assert.notStrictEqual(normalized.birthDate, undefined);
    assert.strictEqual(normalized.birthDateEstimated, true);

    // Re-evaluating the estimated birthDate should give back 6 months ("6 M")
    const formatted = formatClinicalAge({ birthDate: normalized.birthDate }, now);
    assert.ok(formatted.includes('6 M'), `Expected formatted age to include "6 M", got "${formatted}"`);
  }

  // --- Requirement 5: Custom Category Sensing & Bidi Isolation ---

  // 7. senses high value for a single custom labeled category (e.g. طبيعي: 70 - 140)
  {
    const test = {
      name: 'Random Blood Sugar (RBS)',
      referenceRanges: [
        {
          id: 'r1',
          label: 'طبيعي',
          min: 70,
          max: 140,
          unit: 'mg/dL',
          sex: 'any',
        },
      ],
    };

    const resNormal = classifyResultRange(100, test, { gender: 'MALE', age: 30 });
    assert.strictEqual(resNormal.status, 'NORMAL');
    assert.strictEqual(resNormal.matchedCategoryLabel, 'طبيعي');
    assert.strictEqual(resNormal.patientStateSummary, 'ضمن (طبيعي)');

    const resHigh = classifyResultRange(200, test, { gender: 'MALE', age: 30 });
    assert.strictEqual(resHigh.status, 'HIGH');
    assert.strictEqual(resHigh.matchedCategoryLabel, 'طبيعي');
    assert.strictEqual(resHigh.patientStateSummary, 'مرتفع عن (طبيعي)');

    const resLow = classifyResultRange(50, test, { gender: 'MALE', age: 30 });
    assert.strictEqual(resLow.status, 'LOW');
    assert.strictEqual(resLow.matchedCategoryLabel, 'طبيعي');
    assert.strictEqual(resLow.patientStateSummary, 'منخفض عن (طبيعي)');
  }

  // 8. senses specific diagnostic state brackets when multiple custom categories exist
  {
    const test = {
      name: 'Fasting Blood Sugar (FBS)',
      referenceRanges: [
        { id: 'r1', label: 'طبيعي', min: 70, max: 99, sex: 'any' },
        { id: 'r2', label: 'ما قبل السكري', min: 100, max: 125, sex: 'any' },
        { id: 'r3', label: 'سكري', min: 126, max: 500, sex: 'any' },
      ],
    };

    const resPrediabetes = classifyResultRange(115, test, { gender: 'FEMALE', age: 45 });
    assert.strictEqual(resPrediabetes.status, 'HIGH');
    assert.strictEqual(resPrediabetes.matchedCategoryLabel, 'ما قبل السكري');
    assert.strictEqual(resPrediabetes.patientStateSummary, 'ما قبل السكري');

    const resDiabetes = classifyResultRange(180, test, { gender: 'FEMALE', age: 45 });
    assert.strictEqual(resDiabetes.status, 'HIGH');
    assert.strictEqual(resDiabetes.matchedCategoryLabel, 'سكري');
    assert.strictEqual(resDiabetes.patientStateSummary, 'سكري');
  }

  // 9. parses legacy string range when user writes "طبيعي : 70 - 140" inside label or text
  {
    const test = {
      name: 'Serum Uric Acid',
      referenceRanges: [
        { id: 'r1', label: 'طبيعي : 3.5 - 7.2', sex: 'any' },
      ],
    };

    const resHigh = classifyResultRange(9.0, test, { gender: 'MALE', age: 35 });
    assert.strictEqual(resHigh.status, 'HIGH');
    assert.strictEqual(resHigh.lowBound, 3.5);
    assert.strictEqual(resHigh.highBound, 7.2);
  }

  // 10. protects Bidi directional ordering to prevent reversal like 140 - 70 : طبيعي
  {
    const formatted = formatRangeLineBidi('طبيعي', '70 - 140');
    assert.ok(formatted.includes('\u206670 - 140\u2069'), 'Must contain Unicode LRI/PDI isolate');
    assert.strictEqual(formatted, 'طبيعي: \u206670 - 140\u2069');
  }

  // 11. resolves structured reference range & formats with Bidi isolation
  {
    const structured = [
      { label: 'طبيعي', min: 70, max: 140, text: '70 - 140', sex: 'any' },
    ];
    const resolved = resolveDynamicReferenceRange({ referenceRanges: structured }, { gender: 'MALE', age: 30 }, 100);
    assert.strictEqual(resolved.low, 70);
    assert.strictEqual(resolved.high, 140);
    const bidiText = formatRangeLineBidi(resolved.matchedBracket?.label, resolved.text);
    assert.ok(bidiText.includes('\u206670 - 140\u2069'), 'Structured range text must preserve LRI/PDI isolation');
  }

  console.log('✅ All 11 Clinical Requirements (7 Modifications) domain tests passed!');
}

runSevenModificationsTests();
