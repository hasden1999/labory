import assert from 'node:assert';
import {
  INITIAL_TESTS_CATALOG,
  CATALOG_SYNC_VERSION,
  LEGACY_TEST_ID_ALIASES,
  computeMissingCatalogTests,
  reconcileStoreTestsInMemory,
} from '../../packages/data/src/index';
import {
  classifyResultRange,
  matchPatientReferenceRange,
  isAgeWithinRange,
  isPregnancyOnlyRangeLabel,
  resolveDynamicReferenceRange,
} from '../../packages/domain/src/index';
import { getQualitativeOptionsForTest } from '../../apps/web/src/lib/qualitativeResultOptions';

console.log('🧪 Starting Canonical Catalog Clinical Reference Ranges Unit Tests...');

const byId = new Map(INITIAL_TESTS_CATALOG.map((t) => [t.id, t]));

// 1. Catalog size, IDs & sync version unchanged (zero forced migration for existing users)
{
  assert.strictEqual(INITIAL_TESTS_CATALOG.length, 1484, 'Catalog count must remain strictly 1484');
  assert.ok(CATALOG_SYNC_VERSION.length > 0, 'CATALOG_SYNC_VERSION must remain defined');

  const ids = new Set<string>();
  for (const t of INITIAL_TESTS_CATALOG) {
    assert.strictEqual(ids.has(t.id), false, `Duplicate catalog ID: ${t.id}`);
    ids.add(t.id);
    assert.notStrictEqual(t.normalRange, 'Normal', `Placeholder normalRange="Normal" forbidden on ${t.id}`);
  }
  console.log('✅ 1. Catalog size (1484), unique IDs, and sync invariants passed.');
}

// 2. Accredited clinical cutoffs verification (WHO 2024/2021/2020, ACC/AHA, AAP 2022, IFCC, KDIGO, AUA/EAU, ISTH)
{
  // WHO March 2024 Hemoglobin cutoffs
  const hb = byId.get('t-hb');
  assert.ok(hb, 't-hb must exist');
  assert.strictEqual(resolveDynamicReferenceRange(hb, { gender: 'M', ageDays: 10 }).low, 13.5, 'Hb newborn 0-14d low');
  assert.strictEqual(resolveDynamicReferenceRange(hb, { gender: 'M', ageMonths: 3 }).low, 10.0, 'Hb infant 1-5m low');
  assert.strictEqual(resolveDynamicReferenceRange(hb, { gender: 'F', ageMonths: 12 }).low, 10.5, 'Hb WHO 2024 6-23m cutoff 10.5');
  assert.strictEqual(resolveDynamicReferenceRange(hb, { gender: 'F', ageYears: 3 }).low, 11.0, 'Hb WHO 2024 2-4y cutoff 11.0');
  assert.strictEqual(resolveDynamicReferenceRange(hb, { gender: 'M', ageYears: 8 }).low, 11.5, 'Hb WHO 2024 5-11y cutoff 11.5');
  assert.strictEqual(resolveDynamicReferenceRange(hb, { gender: 'F', ageYears: 13 }).low, 12.0, 'Hb WHO 2024 12-14y cutoff 12.0');
  assert.strictEqual(resolveDynamicReferenceRange(hb, { gender: 'M', age: 30 }).low, 13.0, 'Hb WHO 2024 Adult Men >= 13.0');
  assert.strictEqual(resolveDynamicReferenceRange(hb, { gender: 'F', age: 30 }).low, 12.0, 'Hb WHO 2024 Adult Non-pregnant Women >= 12.0');
  assert.strictEqual(
    resolveDynamicReferenceRange(hb, { gender: 'F', age: 30, selectedCategoryLabel: 'Pregnant (Trimesters 1 & 3)' }).low,
    11.0,
    'Hb WHO 2024 Pregnant T1/T3 cutoff 11.0'
  );
  assert.strictEqual(
    resolveDynamicReferenceRange(hb, { gender: 'F', age: 30, selectedCategoryLabel: 'Pregnant (Trimester 2)' }).low,
    10.5,
    'Hb WHO 2024 Pregnant T2 cutoff 10.5'
  );

  // WHO 6th Ed. (2021) Semen Analysis
  const sfa = byId.get('t-sfa');
  assert.ok(sfa && sfa.refRangeLow === 16, 'SFA WHO 6th Ed. 2021 concentration lower limit must be 16 M/mL');
  assert.ok(sfa.refRangeText?.includes('1.4 mL') && sfa.refRangeText?.includes('42%') && sfa.refRangeText?.includes('30%'), 'SFA text must match WHO 2021 6th Ed.');

  // WHO 2020 Ferritin cutoffs
  const fer = byId.get('t-fer');
  assert.ok(fer, 't-fer must exist');
  assert.strictEqual(resolveDynamicReferenceRange(fer, { gender: 'F', ageYears: 3 }).low, 12, 'Ferritin WHO 2020 < 5y cutoff 12');
  assert.strictEqual(resolveDynamicReferenceRange(fer, { gender: 'F', ageYears: 10 }).low, 15, 'Ferritin WHO 2020 5-14y cutoff 15');
  assert.strictEqual(resolveDynamicReferenceRange(fer, { gender: 'M', age: 30 }).low, 30, 'Ferritin Adult Men low 30');
  assert.strictEqual(resolveDynamicReferenceRange(fer, { gender: 'F', age: 30 }).low, 15, 'Ferritin Adult Women low 15');

  // ACC/AHA & NHLBI HDL Cholesterol (sex-stratified adult + pediatric)
  const hdl = byId.get('t-hdl');
  assert.ok(hdl, 't-hdl must exist');
  assert.strictEqual(resolveDynamicReferenceRange(hdl, { gender: 'M', age: 10 }).low, 45, 'HDL Pediatric > 45');
  assert.strictEqual(resolveDynamicReferenceRange(hdl, { gender: 'M', age: 35 }).low, 40, 'HDL Adult Men >= 40');
  assert.strictEqual(resolveDynamicReferenceRange(hdl, { gender: 'F', age: 35 }).low, 50, 'HDL Adult Women >= 50');

  // AAP 2022 Neonatal & Adult Total Bilirubin (TSB)
  const tsb = byId.get('t-tsb');
  assert.ok(tsb, 't-tsb must exist');
  assert.strictEqual(resolveDynamicReferenceRange(tsb, { gender: 'M', ageDays: 0 }).high, 6.0, 'TSB Day 0 < 6.0');
  assert.strictEqual(resolveDynamicReferenceRange(tsb, { gender: 'M', ageDays: 2 }).high, 8.0, 'TSB Day 1-2 < 8.0');
  assert.strictEqual(resolveDynamicReferenceRange(tsb, { gender: 'M', ageDays: 4 }).high, 12.0, 'TSB Day 3-5 < 12.0');
  assert.strictEqual(resolveDynamicReferenceRange(tsb, { gender: 'M', ageYears: 18 }).high, 1.2, 'TSB Adult >= 18y high 1.2');

  // IFCC Chloride single consolidated range (CLSI EP28-A3c)
  const cl = byId.get('t-cl');
  assert.ok(cl && cl.referenceRanges?.length === 1 && cl.refRangeLow === 98 && cl.refRangeHigh === 107, 'Chloride must be consolidated to 98-107 mmol/L');

  // IFCC GPT/GOT sex-stratified ranges
  const gpt = byId.get('t-gpt');
  assert.ok(gpt && resolveDynamicReferenceRange(gpt, { gender: 'M', age: 30 }).high === 41 && resolveDynamicReferenceRange(gpt, { gender: 'F', age: 30 }).high === 33, 'GPT must be sex-stratified (M: 10-41, F: 7-33)');
  const got = byId.get('t-got');
  assert.ok(got && resolveDynamicReferenceRange(got, { gender: 'M', age: 30 }).high === 40 && resolveDynamicReferenceRange(got, { gender: 'F', age: 30 }).high === 32, 'GOT must be sex-stratified (M: 10-40, F: 8-32)');

  // Prolactin pre/postmenopausal & explicit pregnant selection
  const prl = byId.get('t-prl');
  assert.ok(prl, 't-prl must exist');
  assert.strictEqual(resolveDynamicReferenceRange(prl, { gender: 'M', age: 35 }).high, 15.2, 'PRL Men <= 15.2');
  assert.strictEqual(resolveDynamicReferenceRange(prl, { gender: 'F', age: 30 }).high, 23.3, 'PRL Premenopausal <= 23.3');
  assert.strictEqual(resolveDynamicReferenceRange(prl, { gender: 'F', age: 58 }).high, 20.0, 'PRL Postmenopausal <= 20.0');
  assert.strictEqual(resolveDynamicReferenceRange(prl, { gender: 'F', age: 28, selectedCategoryLabel: 'Pregnant' }).high, 209.0, 'PRL Pregnant explicit selection <= 209.0');

  // AUA/EAU Age-specific PSA including >= 70y
  const psa = byId.get('t-psa');
  assert.ok(psa, 't-psa must exist');
  assert.strictEqual(resolveDynamicReferenceRange(psa, { gender: 'M', age: 45 }).high, 2.5, 'PSA < 50y <= 2.5');
  assert.strictEqual(resolveDynamicReferenceRange(psa, { gender: 'M', age: 55 }).high, 3.5, 'PSA 50-59y <= 3.5');
  assert.strictEqual(resolveDynamicReferenceRange(psa, { gender: 'M', age: 65 }).high, 4.5, 'PSA 60-69y <= 4.5');
  assert.strictEqual(resolveDynamicReferenceRange(psa, { gender: 'M', age: 75 }).high, 6.5, 'PSA >= 70y <= 6.5');

  // CA-125 single consolidated range (< 35.0 U/mL)
  const ca125 = byId.get('t-ca125');
  assert.ok(ca125 && ca125.referenceRanges?.length === 1 && ca125.refRangeHigh === 35, 'CA-125 must be single range < 35.0 U/mL');

  // KDIGO 2024 UACR & corrected ApoA1/ApoB units (mg/dL)
  const uacr = byId.get('t-uacr');
  assert.ok(uacr && uacr.refRangeHigh === 30 && uacr.unit === 'mg/g', 'UACR KDIGO A1 < 30 mg/g');
  const apoa1 = byId.get('t-apoa1');
  const apob = byId.get('t-apob');
  assert.ok(apoa1 && apoa1.unit === 'mg/dL' && apoa1.normalMaleLow === 110 && apoa1.normalFemaleLow === 115, 'ApoA1 must use mg/dL with sex-specific ranges');
  assert.ok(apob && apob.unit === 'mg/dL' && apob.refRangeHigh === 130, 'ApoB must use mg/dL with quantitative range');

  console.log('✅ 2. Accredited WHO/ACC/AHA/AAP/IFCC/KDIGO/AUA clinical cutoffs passed.');
}


// Distinguish contextual alternatives from diagnostic cutoffs across the catalog.
{
  const woman = { gender: 'FEMALE', age: 31 };
  const contextual = ['FSH', 'LH', 'E2', 'PROG', 'PRG', '17-OHP', 'ACTH', 'CEA'];
  const unresolved: string[] = [];
  for (const test of INITIAL_TESTS_CATALOG) {
    const resolved = resolveDynamicReferenceRange(test, woman, 15);
    if (resolved.text?.startsWith('Context required')) unresolved.push(test.code);
  }
  assert.deepEqual(unresolved.sort(), [...contextual, 'OGTT-CURVE', 'HB-ELECTRO', 'CKMB-RI', 'QALB'].sort());
  for (const code of contextual) {
    const test = INITIAL_TESTS_CATALOG.find(t => t.code === code)!;
    const rows = test.referenceRanges!;
    assert.equal(matchPatientReferenceRange(rows, woman), null, code);
    for (const value of ['0', '٢', '8', '15', '40', '200']) {
      for (const referenceRanges of [rows, [...rows].reverse()]) {
        const res = classifyResultRange(value, { ...test, referenceRanges }, woman);
        assert.deepEqual([res.flag, res.arrow, res.badgeText, res.matchedCategoryLabel, res.lowBound, res.highBound],
          ['NONE', '', '', null, null, null], code);
      }
    }
    for (const row of rows.filter(r => r.sex !== 'M' && r.ageMax == null && r.label)) {
      const patient = { ...woman, selectedCategoryLabel: row.label };
      const selected = resolveDynamicReferenceRange(test, patient, 15);
      assert.equal(selected.matchedBracket, row, code);
      assert.equal(matchPatientReferenceRange(rows, patient), row, code);
      assert.deepEqual([selected.low, selected.high], [row.low, row.high], code);
    }
  }

  const fsh = byId.get('t-fsh')!;
  for (const test of [fsh, { refRangeText: fsh.refRangeText }]) {
    assert.equal(classifyResultRange(15, test, woman).flag, 'NONE');
    assert.equal(classifyResultRange(15, test, { ...woman, selectedCategoryLabel: 'Midcycle' }).flag, 'NORMAL');
    assert.equal(classifyResultRange(15, test, { ...woman, selectedCategoryLabel: 'Follicular phase' }).flag, 'HIGH');
    assert.equal(classifyResultRange(15, test, { ...woman, selectedCategoryLabel: 'P. menopausal' }).flag, 'LOW');
    assert.equal(classifyResultRange(15, test, { gender: 'M', age: 31 }).flag, 'HIGH');
    assert.equal(classifyResultRange(15, test, {}).flag, 'NONE');
  }
  const byCode = (code: string) => INITIAL_TESTS_CATALOG.find(t => t.code === code)!;
  assert.equal(resolveDynamicReferenceRange(byCode('17-OHP'), { gender: 'M', age: 8 }).high, 1);
  assert.equal(resolveDynamicReferenceRange(byCode('CORT-AM'), { gender: 'F', age: 8 }).high, 15);
  assert.equal(classifyResultRange(4, byCode('CORT-AM'), woman).flag, 'LOW');
  assert.equal(classifyResultRange(4, byCode('CORT-PM'), woman).flag, 'NORMAL');
  assert.equal(classifyResultRange(45, byCode('LPA'), woman).flag, 'HIGH');
  assert.equal(classifyResultRange(5, byCode('CEA'), { ...woman, selectedCategoryLabel: 'Smokers' }).flag, 'HIGH');
  for (const code of ['APOB', 'APO-B']) {
    assert.equal(classifyResultRange(105, byCode(code), woman).flag, 'NORMAL');
    assert.equal(classifyResultRange(105, byCode(code), { ...woman, selectedCategoryLabel: 'Optimal for High Risk' }).flag, 'HIGH');
  }
  for (const code of ['INR', 'PT-INR']) {
    const res = classifyResultRange(2.7, byCode(code), woman);
    assert.equal(res.flag, 'HIGH');
    assert.doesNotMatch(res.matchedRangeText || '', /Therapeutic/);
  }
  assert.equal(classifyResultRange(7, byCode('HBA1C'), woman).matchedCategoryLabel, 'Diabetic');
  console.log('✅ Contextual ranges and explicit selections verified across the catalog.');
}

// 3. Zero wrong qualitative placeholders ("Not detected" / "Negative") on fixed quantitative tests
{
  const fixedQuantitativeIds = [
    't-inr', 't-ps-f', 't-sem-dfi', 't-iga', 't-igg', 't-igm', 't-igd', 't-igg4',
    't-calprot', 't-igg-idx', 't-sweat-cl', 't-trypt', 't-biotesto', 't-vip',
    't-ecp', 't-neop', 't-il2r', 't-tnfa', 't-pai1', 't-scc', 't-tpa',
  ];

  for (const id of fixedQuantitativeIds) {
    const t = byId.get(id);
    assert.ok(t, `Quantitative test ${id} must exist`);
    assert.strictEqual(
      /not detected|negative/i.test(String(t.normalRange || '')),
      false,
      `${id} (${t.code}) normalRange must not contain "Not detected" or "Negative": ${t.normalRange}`
    );
    assert.strictEqual(
      /not detected|negative/i.test(String(t.refRangeText || '')),
      false,
      `${id} (${t.code}) refRangeText must not contain "Not detected" or "Negative": ${t.refRangeText}`
    );
    assert.strictEqual(
      getQualitativeOptionsForTest(t),
      null,
      `${id} (${t.code}) must stay strictly quantitative (no qualitative dropdown)`
    );
    assert.ok(
      t.refRangeLow != null || t.refRangeHigh != null,
      `${id} (${t.code}) must have numeric reference bounds`
    );
  }

  // Group 2 panels (urine/stool/checkups) must have descriptive panel guidance, not "Not detected"
  for (const id of ['t-urine-re', 't-stool-re', 't-checkup-k', 't-checkup-l', 't-checkup-hepat', 't-checkup-onco-g']) {
    const t = byId.get(id);
    assert.ok(t, `Panel ${id} must exist`);
    assert.strictEqual(/not detected/i.test(String(t.normalRange || '')), false, `${id} must not say "Not detected"`);
  }

  // Group 3 previously empty core routine tests must all have non-empty reference ranges & units
  const filledCoreIds = [
    't-mcv', 't-mch', 't-mchc', 't-rdw', 't-retic', 't-aptt', 't-ua', 't-uacr',
    't-cysc', 't-hco3', 't-ph', 't-tbil', 't-glob', 't-amm', 't-nh3', 't-ca-corr',
    't-tsat', 't-uibc', 't-fol', 't-bnp', 't-pct', 't-apoa1', 't-apob', 't-tg-ab',
    't-dhea', 't-dheas',
  ];
  for (const id of filledCoreIds) {
    const t = byId.get(id);
    assert.ok(t, `Core test ${id} must exist`);
    assert.ok(t.unit && t.unit.trim().length > 0, `${id} must have a unit`);
    assert.ok(t.refRangeText && t.refRangeText.trim().length > 0, `${id} must have refRangeText`);
    assert.ok(t.normalRange && t.normalRange.trim().length > 0, `${id} must have normalRange`);
    assert.ok(t.refRangeLow != null || t.refRangeHigh != null, `${id} must have numeric bounds`);
  }

  console.log('✅ 3. Quantitative text hygiene & filled core routine ranges passed.');
}

// 4. Exhaustive age continuity (zero gaps & zero clinical overlaps across leap/non-leap years from Day 0 to Year 95)
{
  const continuousMultiAgeIds = [
    't-tsb', 't-hdl', 't-cl', 't-hb', 't-prl', 't-uric', 't-ca125', 't-calc',
    't-mg', 't-fer', 't-testo', 't-psa',
    'cmu8t1io60003ggs4wegn8m0a', // HCT
    'cmu8t1inj0001ggs4iqj7la41', // RBC
    'cmu8t1im70000ggs4ngieis4e', // WBC
    't-tsh', 't-ft4', 't-pth', 't-cort-am', 't-urea', 't-bun', 't-ft3', 't-igf1',
  ];

  const targetDates = [
    new Date('2024-03-15T12:00:00Z'), // leap year after Feb 29
    new Date('2025-03-15T12:00:00Z'), // non-leap year after Feb 28
    new Date('2026-06-15T12:00:00Z'),
    new Date('2027-04-15T12:00:00Z'), // after 31-day March
  ];

  for (const id of continuousMultiAgeIds) {
    const test = byId.get(id);
    assert.ok(test, `Multi-age test ${id} must exist`);
    const ranges = test.referenceRanges || [];
    assert.ok(ranges.length > 0, `${id} must have structured referenceRanges`);

    for (const targetDate of targetDates) {
      for (const sex of ['M', 'F'] as const) {
        if (id === 't-psa' && sex === 'F') continue;

        // Check days 0..735 (~2 years)
        for (let d = 0; d <= 735; d++) {
          const dob = new Date(targetDate.getTime() - d * 86400000);
          const matched = ranges.filter((r) => {
            if (isPregnancyOnlyRangeLabel(r.label)) return false;
            if (r.sex && r.sex !== 'any' && r.sex !== sex) return false;
            return isAgeWithinRange(r, { birthDate: dob }, targetDate);
          });
          assert.ok(
            matched.length >= 1,
            `AGE GAP on ${id} (${test.code}) at ${targetDate.toISOString().slice(0, 10)} sex=${sex} day=${d}`
          );
          if (matched.length > 1 && d > 30) {
            const distinctAgeKeys = new Set(matched.map((r) => `${r.sex}|${r.ageMin}|${r.ageMax}|${r.ageUnit}`));
            const distinctBounds = new Set(matched.map((r) => `${r.low}|${r.high}|${r.text}`));
            assert.strictEqual(
              distinctAgeKeys.size > 1 && distinctBounds.size > 1,
              false,
              `CLINICAL OVERLAP on ${id} (${test.code}) sex=${sex} day=${d}: ${matched.map((m) => m.label).join(' | ')}`
            );
          }
        }

        // Check integer years 0..95 (both birthDate & legacy age)
        for (let y = 0; y <= 95; y++) {
          const dob = new Date(Date.UTC(targetDate.getUTCFullYear() - y, targetDate.getUTCMonth(), targetDate.getUTCDate(), 12, 0, 0));
          const matchedDob = ranges.filter((r) => {
            if (isPregnancyOnlyRangeLabel(r.label)) return false;
            if (r.sex && r.sex !== 'any' && r.sex !== sex) return false;
            return isAgeWithinRange(r, { birthDate: dob }, targetDate);
          });
          assert.ok(
            matchedDob.length >= 1,
            `AGE GAP on ${id} (${test.code}) at ${targetDate.toISOString().slice(0, 10)} sex=${sex} year=${y}`
          );
          if (matchedDob.length > 1) {
            const distinctAgeKeys = new Set(matchedDob.map((r) => `${r.sex}|${r.ageMin}|${r.ageMax}|${r.ageUnit}`));
            const distinctBounds = new Set(matchedDob.map((r) => `${r.low}|${r.high}|${r.text}`));
            assert.strictEqual(
              distinctAgeKeys.size > 1 && distinctBounds.size > 1,
              false,
              `CLINICAL OVERLAP on ${id} (${test.code}) sex=${sex} year=${y}: ${matchedDob.map((m) => m.label).join(' | ')}`
            );
          }

          const matchedLegacy = ranges.filter((r) => {
            if (isPregnancyOnlyRangeLabel(r.label)) return false;
            if (r.sex && r.sex !== 'any' && r.sex !== sex) return false;
            return isAgeWithinRange(r, { age: y });
          });
          assert.ok(matchedLegacy.length >= 1, `LEGACY AGE GAP on ${id} (${test.code}) sex=${sex} age=${y}`);
        }

        // Check structured ageMonths 0..23
        for (let m = 0; m <= 23; m++) {
          const matchedM = ranges.filter((r) => {
            if (isPregnancyOnlyRangeLabel(r.label)) return false;
            if (r.sex && r.sex !== 'any' && r.sex !== sex) return false;
            return isAgeWithinRange(r, { ageMonths: m });
          });
          assert.ok(matchedM.length >= 1, `MONTH GAP on ${id} (${test.code}) sex=${sex} ageMonths=${m}`);
        }
      }
    }
  }

  console.log('✅ 4. Exhaustive age continuity across leap & non-leap years (Day 0 -> Age 95) passed with 0 gaps/overlaps.');
}

// 5. Strict Non-Impact Guarantee for Existing Users (Append-Only Protection)
{
  // Simulate an existing customer who already has older Hb, HDL, INR, and TSB reference ranges in their DB
  const existingUserTests: any[] = INITIAL_TESTS_CATALOG.map((t) => {
    if (t.id === 't-hb') {
      return {
        ...t,
        refRangeLow: 11.5,
        refRangeHigh: 16.5,
        refRangeText: 'Custom Lab Hb: 11.5 - 16.5',
        normalRange: 'Custom Lab Hb: 11.5 - 16.5',
        referenceRanges: [
          { id: 'user-rr-hb-1', label: 'Lab Custom', sex: 'any', ageMin: 0, ageMax: null, ageUnit: 'years', low: 11.5, high: 16.5, text: '11.5 - 16.5', unit: 'g/dL', sortOrder: 0 },
        ],
      };
    }
    if (t.id === 't-inr') {
      return {
        ...t,
        refRangeLow: null,
        refRangeHigh: null,
        refRangeText: 'Old User Range',
        normalRange: 'Old User Range',
      };
    }
    if (t.id === 't-hdl') {
      return {
        ...t,
        refRangeLow: 35,
        refRangeHigh: 75,
        refRangeText: 'Old User HDL: 35 - 75',
        normalRange: 'Old User HDL: 35 - 75',
      };
    }
    return { ...t };
  });

  const missing = computeMissingCatalogTests(existingUserTests, INITIAL_TESTS_CATALOG, LEGACY_TEST_ID_ALIASES);
  assert.strictEqual(missing.length, 0, 'Existing full catalog must report 0 missing tests');

  const syncRes = reconcileStoreTestsInMemory(existingUserTests, INITIAL_TESTS_CATALOG, true, LEGACY_TEST_ID_ALIASES);
  assert.strictEqual(syncRes.changed, false, 'Default append-only sync must report changed=false for existing users');
  assert.strictEqual(syncRes.updatedExistingTests.length, 0, 'Default append-only sync must mutate 0 existing customer tests');

  const afterHb = existingUserTests.find((t) => t.id === 't-hb');
  const afterInr = existingUserTests.find((t) => t.id === 't-inr');
  const afterHdl = existingUserTests.find((t) => t.id === 't-hdl');
  assert.strictEqual(afterHb.normalRange, 'Custom Lab Hb: 11.5 - 16.5', 'Existing user Hb ranges must be 100% preserved');
  assert.strictEqual(afterHb.referenceRanges.length, 1, 'Existing user Hb referenceRanges rows must be 100% preserved');
  assert.strictEqual(afterInr.normalRange, 'Old User Range', 'Existing user INR ranges must be 100% preserved');
  assert.strictEqual(afterHdl.normalRange, 'Old User HDL: 35 - 75', 'Existing user HDL ranges must be 100% preserved');

  console.log('✅ 5. Strict non-impact guarantee for existing users (0% overwrite on upgrade) passed.');
}

console.log('🎉 ALL Canonical Catalog Clinical Reference Ranges Unit Tests PASSED Successfully!\n');
