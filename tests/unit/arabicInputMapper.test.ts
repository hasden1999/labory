import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  mapEnglishKeyToArabic,
  transliterateEnglishToArabicString,
  isArabicChar,
  ARABIC_101_UNSHIFTED,
  ARABIC_101_SHIFTED,
} from '../../apps/web/src/lib/arabicInputMapper';

describe('Arabic 101 Smart Keyboard Mapper', () => {
  it('correctly maps unshifted English keys to Arabic 101 letters', () => {
    // Test common patient name letters: "محمد" -> "lpl]"
    assert.strictEqual(mapEnglishKeyToArabic('l', false), 'م');
    assert.strictEqual(mapEnglishKeyToArabic('p', false), 'ح');
    assert.strictEqual(mapEnglishKeyToArabic(']', false), 'د');

    // Test "علي" -> "ugd" and "على" -> "ugn"
    assert.strictEqual(mapEnglishKeyToArabic('u', false), 'ع');
    assert.strictEqual(mapEnglishKeyToArabic('g', false), 'ل');
    assert.strictEqual(mapEnglishKeyToArabic('d', false), 'ي');
    assert.strictEqual(mapEnglishKeyToArabic('n', false), 'ى');

    // Test Lam-Alef "b" -> "لا"
    assert.strictEqual(mapEnglishKeyToArabic('b', false), 'لا');

    // Test home row keys
    assert.strictEqual(mapEnglishKeyToArabic('a', false), 'ش');
    assert.strictEqual(mapEnglishKeyToArabic('s', false), 'س');
    assert.strictEqual(mapEnglishKeyToArabic('d', false), 'ي');
    assert.strictEqual(mapEnglishKeyToArabic('f', false), 'ب');
    assert.strictEqual(mapEnglishKeyToArabic('h', false), 'ا');
    assert.strictEqual(mapEnglishKeyToArabic('j', false), 'ت');
    assert.strictEqual(mapEnglishKeyToArabic('k', false), 'ن');
  });

  it('correctly maps shifted English keys to Arabic letters with hamza and harakat', () => {
    // "أحمد" -> "Hpl]" with Shift+h
    assert.strictEqual(mapEnglishKeyToArabic('H', true), 'أ');
    assert.strictEqual(mapEnglishKeyToArabic('Y', true), 'إ');
    assert.strictEqual(mapEnglishKeyToArabic('N', true), 'آ');
    assert.strictEqual(mapEnglishKeyToArabic('T', true), 'لإ');
    assert.strictEqual(mapEnglishKeyToArabic('G', true), 'لأ');
    assert.strictEqual(mapEnglishKeyToArabic('B', true), 'لآ');
    assert.strictEqual(mapEnglishKeyToArabic('?', true), '؟');
    assert.strictEqual(mapEnglishKeyToArabic('K', true), '،');
    assert.strictEqual(mapEnglishKeyToArabic('P', true), '؛');
  });

  it('handles CapsLock being ON without Shift by keeping unshifted letters', () => {
    // When CapsLock is ON, e.key might be 'L' or 'P', but Shift is false
    assert.strictEqual(mapEnglishKeyToArabic('L', false, true), 'م');
    assert.strictEqual(mapEnglishKeyToArabic('P', false, true), 'ح');
    assert.strictEqual(mapEnglishKeyToArabic('A', false, true), 'ش');
  });

  it('does NOT alter existing Arabic characters (prevents double mapping)', () => {
    assert.strictEqual(mapEnglishKeyToArabic('م', false), null);
    assert.strictEqual(mapEnglishKeyToArabic('ح', false), null);
    assert.strictEqual(mapEnglishKeyToArabic('أ', true), null);
    assert.strictEqual(mapEnglishKeyToArabic('ي', false), null);
  });

  it('does NOT alter control keys or multi-character keys', () => {
    assert.strictEqual(mapEnglishKeyToArabic('Enter', false), null);
    assert.strictEqual(mapEnglishKeyToArabic('Backspace', false), null);
    assert.strictEqual(mapEnglishKeyToArabic('Tab', false), null);
    assert.strictEqual(mapEnglishKeyToArabic('ArrowLeft', false), null);
    assert.strictEqual(mapEnglishKeyToArabic('', false), null);
  });

  it('transliterates full English QWERTY phrases into clean Arabic text', () => {
    // "lpl] hpl] ugd" -> "محمد احمد علي"
    const input1 = 'lpl] hpl] ugd';
    const output1 = transliterateEnglishToArabicString(input1);
    assert.strictEqual(output1, 'محمد احمد علي');

    // "Hpl] shgl" -> "أحمد سالم"
    const input2 = 'Hpl] shgl';
    const output2 = transliterateEnglishToArabicString(input2);
    assert.strictEqual(output2, 'أحمد سالم');

    // Mixed with already-Arabic: "محمد hpl]" -> "محمد احمد"
    const input3 = 'محمد hpl]';
    const output3 = transliterateEnglishToArabicString(input3);
    assert.strictEqual(output3, 'محمد احمد');
  });

  it('verifies Arabic character detection', () => {
    assert.strictEqual(isArabicChar('م'), true);
    assert.strictEqual(isArabicChar('أ'), true);
    assert.strictEqual(isArabicChar('a'), false);
    assert.strictEqual(isArabicChar('1'), false);
    assert.strictEqual(isArabicChar(''), false);
  });
});
