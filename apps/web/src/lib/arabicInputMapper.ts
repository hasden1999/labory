/**
 * Labryo LIMS - Arabic 101 Smart Keyboard Mapper
 * 
 * Automatically remaps physical QWERTY keystrokes to standard Arabic 101/102 layout
 * on designated demographic input fields (Patient Name, Notes, Referring Doctor)
 * even if the host machine's active keyboard layout is English (EN-US).
 * 
 * All other clinical fields (Test search CBC, TSH, Diagnostic Results, Numerical inputs)
 * remain in their native system-selected language.
 */

import React from 'react';

/**
 * Standard unshifted mapping (lowercase letters & symbols)
 */
export const ARABIC_101_UNSHIFTED: Record<string, string> = {
  // Top row
  '`': 'ذ',
  'q': 'ض',
  'w': 'ص',
  'e': 'ث',
  'r': 'ق',
  't': 'ف',
  'y': 'غ',
  'u': 'ع',
  'i': 'ه',
  'o': 'خ',
  'p': 'ح',
  '[': 'ج',
  ']': 'د',

  // Home row
  'a': 'ش',
  's': 'س',
  'd': 'ي',
  'f': 'ب',
  'g': 'ل',
  'h': 'ا',
  'j': 'ت',
  'k': 'ن',
  'l': 'م',
  ';': 'ك',
  "'": 'ط',

  // Bottom row
  'z': 'ئ',
  'x': 'ء',
  'c': 'ؤ',
  'v': 'ر',
  'b': 'لا', // Lam-Alef
  'n': 'ى',
  'm': 'ة',
  ',': 'و',
  '.': 'ز',
  '/': 'ظ',
};

/**
 * Standard shifted mapping (uppercase letters & symbols with Shift)
 */
export const ARABIC_101_SHIFTED: Record<string, string> = {
  // Top row
  '~': 'ّ', // Shadda
  'Q': 'َ', // Fatha
  'W': 'ً', // Tanwin Fath
  'E': 'ُ', // Damma
  'R': 'ٌ', // Tanwin Damm
  'T': 'لإ', // Lam with Alef Hamza below
  'Y': 'إ', // Alef with Hamza below
  'U': '‘',
  'I': '÷',
  'O': '×',
  'P': '؛', // Arabic semicolon
  '{': '<',
  '}': '>',

  // Home row
  'A': 'ِ', // Kasra
  'S': 'ٍ', // Tanwin Kasr
  'D': ']',
  'F': '[',
  'G': 'لأ', // Lam with Alef Hamza above
  'H': 'أ', // Alef with Hamza above
  'J': 'ـ', // Tatweel
  'K': '،', // Arabic comma
  'L': '/',
  ':': ':',
  '"': '"',

  // Bottom row
  'Z': '~',
  'X': 'ْ', // Sukun
  'C': '}',
  'V': '{',
  'B': 'لآ', // Lam with Alef Madda
  'N': 'آ', // Alef with Madda
  'M': "'",
  '<': ',',
  '>': '.',
  '?': '؟', // Arabic question mark
};

/**
 * Checks if a string contains any Arabic characters
 */
export function isArabicChar(char: string): boolean {
  if (!char) return false;
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(char);
}

/**
 * Maps an incoming physical key to its Arabic 101 equivalent.
 * 
 * Rules:
 * 1. If key is already Arabic, returns null (do not touch native Arabic input).
 * 2. If CapsLock is ON without Shift, treat letters as standard unshifted Arabic letters.
 * 3. If Shift is pressed, use the shifted Arabic character table.
 * 4. Control keys, numbers, spaces, and modifiers return null.
 */
export function mapEnglishKeyToArabic(
  key: string,
  isShift: boolean,
  isCapsLock: boolean = false
): string | null {
  if (!key || key.length !== 1) return null;

  // Already Arabic? Let it pass untouched
  if (isArabicChar(key)) return null;

  // CapsLock behavior: in Arabic layout, CapsLock does not type harakat/shifted symbols.
  // It still produces normal unshifted letters unless Shift is explicitly held.
  if (isCapsLock && !isShift) {
    const lowerKey = key.toLowerCase();
    if (ARABIC_101_UNSHIFTED[lowerKey]) {
      return ARABIC_101_UNSHIFTED[lowerKey];
    }
  }

  if (isShift) {
    // Check shifted map
    if (ARABIC_101_SHIFTED[key]) {
      return ARABIC_101_SHIFTED[key];
    }
    // If key is an uppercase letter and in unshifted table (fallback)
    const lower = key.toLowerCase();
    if (ARABIC_101_SHIFTED[key.toUpperCase()]) {
      return ARABIC_101_SHIFTED[key.toUpperCase()];
    }
    if (ARABIC_101_UNSHIFTED[lower]) {
      return ARABIC_101_UNSHIFTED[lower];
    }
  } else {
    // Standard unshifted
    if (ARABIC_101_UNSHIFTED[key]) {
      return ARABIC_101_UNSHIFTED[key];
    }
    const lower = key.toLowerCase();
    if (ARABIC_101_UNSHIFTED[lower]) {
      return ARABIC_101_UNSHIFTED[lower];
    }
  }

  return null;
}

/**
 * Converts a whole English QWERTY string to Arabic text (useful for pasted text or batch transliteration).
 */
export function transliterateEnglishToArabicString(text: string): string {
  if (!text) return '';
  let result = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (isArabicChar(char)) {
      result += char;
    } else if (ARABIC_101_SHIFTED[char]) {
      result += ARABIC_101_SHIFTED[char];
    } else if (ARABIC_101_UNSHIFTED[char]) {
      result += ARABIC_101_UNSHIFTED[char];
    } else if (ARABIC_101_UNSHIFTED[char.toLowerCase()]) {
      result += ARABIC_101_UNSHIFTED[char.toLowerCase()];
    } else {
      result += char;
    }
  }
  return result;
}

/**
 * Safely inserts text at current cursor position in an input/textarea element,
 * updating React state and maintaining native undo/redo history.
 */
export function insertTextAtCursor(
  element: HTMLInputElement | HTMLTextAreaElement,
  text: string
): void {
  element.focus();

  // Try document.execCommand first to preserve browser undo/redo stack
  let success = false;
  try {
    success = document.execCommand('insertText', false, text);
  } catch (err) {
    success = false;
  }

  // Fallback if execCommand is not available or blocked
  if (!success) {
    const start = element.selectionStart ?? element.value.length;
    const end = element.selectionEnd ?? element.value.length;
    const oldVal = element.value;
    const nextVal = oldVal.slice(0, start) + text + oldVal.slice(end);

    // Call native React value setter to ensure React picks up change
    const proto =
      element instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

    if (nativeSetter) {
      nativeSetter.call(element, nextVal);
    } else {
      element.value = nextVal;
    }

    const newPos = start + text.length;
    try {
      element.selectionStart = newPos;
      element.selectionEnd = newPos;
    } catch {
      // Some input types (e.g. number) do not expose selectionStart/selectionEnd
    }

    // Dispatch input event so React onChange triggers reliably
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

/**
 * Keyboard event handler for designated inputs.
 * Returns true if the key was intercepted and remapped to Arabic, false otherwise.
 */
export function handleArabicAutoKeyDown(
  e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  enabled: boolean = true
): boolean {
  if (!enabled) return false;

  // Never intercept control shortcuts (Ctrl+C, Ctrl+V, Ctrl+A, Ctrl+Z, Alt+Key, etc.)
  if (e.ctrlKey || e.altKey || e.metaKey) {
    return false;
  }

  // Never intercept non-printable / control keys
  if (e.key.length !== 1) {
    return false;
  }

  const isCapsLock = typeof e.getModifierState === 'function' ? e.getModifierState('CapsLock') : false;
  const mapped = mapEnglishKeyToArabic(e.key, e.shiftKey, isCapsLock);

  if (mapped) {
    e.preventDefault();
    insertTextAtCursor(e.currentTarget, mapped);
    return true;
  }

  return false;
}
