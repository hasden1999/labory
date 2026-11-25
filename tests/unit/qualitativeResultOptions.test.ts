import assert from 'node:assert';
import {
  evaluateQualitativeResult,
  getQualitativeTestKind,
  getQualitativeOptionsForTest,
  getQualitativeVisualTokens,
  isHybridQualitativeNumericTest,
} from '../../apps/web/src/lib/qualitativeResultOptions';
import { isBhcgTest } from '../../apps/web/src/lib/testClassifier';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/index';

console.log('🧪 Starting Qualitative Result Options & Clinical Tokens Unit Tests...');

// 1. Blood Group Tests (Phenotypic - Both Pos & Neg are normal)
{
  const aboTest = { id: 't-abo', code: 'ABO', name: 'ABO Blood Group', arabicName: 'فصيلة الدم ABO' };
  assert.strictEqual(getQualitativeTestKind(aboTest), 'blood_group');

  const rhTest = { id: 't-rh', code: 'RH', name: 'Rh (D) Typing', arabicName: 'عامل ريسس Rh' };
  assert.strictEqual(getQualitativeTestKind(rhTest), 'blood_group');

  const bgTest = { id: 't-bg', code: 'BG', name: 'Blood Group & Rh Factor' };
  assert.strictEqual(getQualitativeTestKind(bgTest), 'blood_group');

  const tokensOPos = getQualitativeVisualTokens('O Positive (O+)', 'blood_group');
  assert.strictEqual(tokensOPos.isAbnormal, false);
  assert.strictEqual(tokensOPos.color, 'var(--text-main)');
  assert.strictEqual(tokensOPos.borderColor, 'var(--border-color)');

  const tokensANeg = getQualitativeVisualTokens('A Negative (A-)', 'blood_group');
  assert.strictEqual(tokensANeg.isAbnormal, false);
  assert.strictEqual(tokensANeg.color, 'var(--text-main)');

  const opts = getQualitativeOptionsForTest(bgTest);
  assert.ok(Array.isArray(opts) && opts.includes('O Positive (O+)'));

  console.log('✅ 1. Blood Group & Rh phenotype classification passed.');
}

// 2. Pregnancy Tests (Physiological status - Not pathology/disease)
{
  const pregTest = { id: 't-hcg-u', code: 'HCG-U', name: 'Pregnancy Test (Urine hCG)', arabicName: 'فحص الحمل في البول' };
  assert.strictEqual(getQualitativeTestKind(pregTest), 'pregnancy');

  const tokensPos = getQualitativeVisualTokens('Positive', 'pregnancy');
  assert.strictEqual(tokensPos.isAbnormal, false);
  assert.notStrictEqual(tokensPos.color, '#ef4444'); // NEVER alarm red!
  assert.ok(tokensPos.statusLabel?.includes('حامل'));

  const tokensNeg = getQualitativeVisualTokens('Negative', 'pregnancy');
  assert.strictEqual(tokensNeg.isAbnormal, false);
  assert.notStrictEqual(tokensNeg.color, '#ef4444');
  assert.ok(tokensNeg.statusLabel?.includes('غير حامل'));

  const pregOpts = getQualitativeOptionsForTest(pregTest);
  assert.ok(Array.isArray(pregOpts) && pregOpts.includes('Positive') && pregOpts.includes('Negative'));

  console.log('✅ 2. Pregnancy physiological state classification passed.');
}

// 3. Immunity / Protective Antibody Tests (Positive = Protected/Immune)
{
  const hbsabTest = { id: 't-hbsab', code: 'HBSAB', name: 'Anti-HBs (Total)', arabicName: 'الأضداد السطحية لالتهاب الكبد B' };
  assert.strictEqual(getQualitativeTestKind(hbsabTest), 'immunity');

  const rubTest = { id: 't-rubigg', code: 'RUBIGG', name: 'Rubella IgG', arabicName: 'الحصبة الألمانية IgG' };
  assert.strictEqual(getQualitativeTestKind(rubTest), 'immunity');

  const tokensImmune = getQualitativeVisualTokens('Positive', 'immunity');
  assert.strictEqual(tokensImmune.isAbnormal, false);
  assert.strictEqual(tokensImmune.color, '#10b981'); // Green = Immune!
  assert.ok(tokensImmune.statusLabel?.includes('محصن'));

  const tokensNonImmune = getQualitativeVisualTokens('Negative', 'immunity');
  assert.strictEqual(tokensNonImmune.isAbnormal, false);
  assert.strictEqual(tokensNonImmune.color, '#d97706'); // Warning amber = Non-immune
  assert.ok(tokensNonImmune.statusLabel?.includes('غير محصن'));

  console.log('✅ 3. Immunity & protective antibody classification passed.');
}

// 4. Infectious & Pathological Screening (Negative/Non-Reactive = Normal, Positive/Reactive = Infection alert)
{
  const hbsagTest = { id: 't-hbsag', code: 'HBSAG', name: 'Hepatitis B Surface Antigen (HBsAg)' };
  assert.strictEqual(getQualitativeTestKind(hbsagTest), 'infectious_screen');

  const tokensInfected = getQualitativeVisualTokens('Positive', 'infectious_screen');
  assert.strictEqual(tokensInfected.isAbnormal, true);
  assert.strictEqual(tokensInfected.color, '#ef4444'); // Red alert for hepatitis!

  const tokensHealthy = getQualitativeVisualTokens('Negative', 'infectious_screen');
  assert.strictEqual(tokensHealthy.isAbnormal, false);
  assert.strictEqual(tokensHealthy.color, '#10b981'); // Green for negative hepatitis!

  const tokensNonReactive = getQualitativeVisualTokens('Non-Reactive', 'infectious_screen');
  assert.strictEqual(tokensNonReactive.isAbnormal, false);
  assert.strictEqual(tokensNonReactive.color, '#10b981');

  const tokensReactive = getQualitativeVisualTokens('Reactive', 'infectious_screen');
  assert.strictEqual(tokensReactive.isAbnormal, true);
  assert.strictEqual(tokensReactive.color, '#ef4444');

  console.log('✅ 4. Infectious & pathological screening (incl. Non-Reactive) passed.');
}

// 5. All Qualitative Pregnancy Variants & False-Positive Exclusions
{
  for (const code of ['PREG-QUAL', 'HCG-U', 'HCG-S', 'URINE-PREG', 'LATEX-PREG']) {
    const t = INITIAL_TESTS_CATALOG.find((x) => x.code === code);
    assert.ok(t, `Catalog must include ${code}`);
    assert.strictEqual(getQualitativeTestKind(t), 'pregnancy', `${code} must classify as pregnancy`);
    const opts = getQualitativeOptionsForTest(t);
    assert.ok(Array.isArray(opts) && opts.includes('Positive') && opts.includes('Negative'), `${code} must have Positive/Negative options`);
    assert.strictEqual(isBhcgTest(t), false, `${code} must NOT route to quantitative Beta-hCG modal`);
    const posEval = evaluateQualitativeResult('Positive', t);
    assert.ok(posEval && posEval.isAbnormal === false && posEval.statusLabel?.includes('حامل'));
  }

  // Quantitative BHCG must still route to BhcgFormModal and have no qualitative dropdown
  const bhcg = INITIAL_TESTS_CATALOG.find((x) => x.code === 'BHCG');
  assert.ok(bhcg);
  assert.strictEqual(isBhcgTest(bhcg), true);
  assert.strictEqual(getQualitativeOptionsForTest(bhcg), null);

  // Quantitative pregnancy-context / coagulation tests must NOT get pregnancy qualitative dropdown
  for (const code of ['GCT', 'TSH-PREG', 'OGTT-PREG', 'ICP', 'UDS-PREG', 'PREG-S', 'FREE-BHCG', 'PT-INR']) {
    const t = INITIAL_TESTS_CATALOG.find((x) => x.code === code);
    assert.ok(t, `Catalog must include ${code}`);
    assert.notStrictEqual(getQualitativeTestKind(t), 'pregnancy', `${code} must NOT classify as pregnancy`);
    assert.strictEqual(getQualitativeOptionsForTest(t), null, `${code} must NOT return qualitative options`);
  }

  // Coagulation test with code PT must also be excluded from pregnancy classification
  const ptCoag = { id: 'custom-pt', code: 'PT', name: 'Prothrombin Time (PT)', refRangeLow: 11, refRangeHigh: 13.5 };
  assert.notStrictEqual(getQualitativeTestKind(ptCoag), 'pregnancy');
  assert.strictEqual(getQualitativeOptionsForTest(ptCoag), null);

  console.log('✅ 5. Qualitative pregnancy codes & false-positive exclusions passed.');
}

// 6. Hybrid Dual-Mode Serology (CRP, RF, ASO) vs Pure Latex vs Quantitative-Only
{
  for (const code of ['CRP', 'RF', 'ASO']) {
    const t = INITIAL_TESTS_CATALOG.find((x) => x.code === code);
    assert.ok(t, `Catalog must include ${code}`);
    assert.strictEqual(isHybridQualitativeNumericTest(t), true, `${code} must support hybrid numeric+qualitative mode`);
    const opts = getQualitativeOptionsForTest(t);
    assert.ok(Array.isArray(opts) && opts.includes('Negative') && opts.includes('Positive (+)'));
    assert.strictEqual(evaluateQualitativeResult('Positive (+)', t)?.isAbnormal, true);
    assert.strictEqual(evaluateQualitativeResult('Negative', t)?.isAbnormal, false);
    assert.strictEqual(evaluateQualitativeResult('18.5', t), null, `${code} pure number delegates to numeric classifier`);
  }

  for (const code of ['CRP-LATEX', 'RF-LATEX', 'ASO-LATEX', 'ASOT']) {
    const t = INITIAL_TESTS_CATALOG.find((x) => x.code === code);
    assert.ok(t, `Catalog must include ${code}`);
    assert.strictEqual(isHybridQualitativeNumericTest(t), false, `${code} is pure qualitative latex/titer`);
    const opts = getQualitativeOptionsForTest(t);
    assert.ok(Array.isArray(opts) && opts.includes('Negative') && opts.includes('Positive (+)'));
  }

  for (const code of ['CRP-Q', 'HS-CRP']) {
    const t = INITIAL_TESTS_CATALOG.find((x) => x.code === code);
    assert.ok(t, `Catalog must include ${code}`);
    assert.strictEqual(isHybridQualitativeNumericTest(t), false);
    assert.strictEqual(getQualitativeOptionsForTest(t), null, `${code} must stay strictly quantitative numeric`);
  }

  console.log('✅ 6. Hybrid dual-mode serology & pure latex tests passed.');
}

console.log('🎉 ALL Qualitative Result Options & Tokens Unit Tests PASSED Successfully!\n');
