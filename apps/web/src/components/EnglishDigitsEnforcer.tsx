'use client';

import { useEffect, useRef } from 'react';
import { hasNonLatinDigits, toEnglishDigits } from '../lib/formatters';

const NON_TEXT_INPUT_TYPES = new Set([
  'file',
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'color',
  'range',
  'hidden',
  'date',
  'datetime-local',
  'time',
  'month',
  'week',
  'image',
]);

function isEditableTextElement(
  target: EventTarget | null
): target is HTMLInputElement | HTMLTextAreaElement {
  if (!target) return false;
  if (target instanceof HTMLTextAreaElement) {
    return !target.readOnly && !target.disabled;
  }
  if (target instanceof HTMLInputElement) {
    if (target.readOnly || target.disabled) return false;
    const type = (target.type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

function isNumericInputField(el: HTMLInputElement | HTMLTextAreaElement): boolean {
  if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'number') {
    return true;
  }
  const mode = (el.inputMode || el.getAttribute('inputmode') || '').toLowerCase();
  return mode === 'decimal' || mode === 'numeric';
}

function setNativeValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  nextValue: string
): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (nativeSetter) {
    nativeSetter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
}

function getSelectionSafely(
  el: HTMLInputElement | HTMLTextAreaElement
): { start: number | null; end: number | null } {
  try {
    return { start: el.selectionStart, end: el.selectionEnd };
  } catch {
    return { start: null, end: null };
  }
}

function setSelectionSafely(
  el: HTMLInputElement | HTMLTextAreaElement,
  start: number | null,
  end: number | null
): void {
  if (start === null || end === null) return;
  try {
    el.setSelectionRange(start, end);
  } catch {
    // <input type="number"> does not support setSelectionRange in all browsers
  }
}

function ensureNumberInputEnglishLang(target: EventTarget | null): void {
  if (
    target instanceof HTMLInputElement &&
    target.type.toLowerCase() === 'number' &&
    !target.getAttribute('lang')
  ) {
    target.lang = 'en';
  }
}

/**
 * Global capture-phase enforcer that converts non-Latin numerals
 * (Arabic-Indic ٠-٩, Persian/Kurdish ۰-۹, Arabic decimal ٫, Fullwidth ０-９)
 * into standard English digits (0-9) across all text, numeric, and textarea inputs
 * without touching Arabic letters.
 */
export default function EnglishDigitsEnforcer() {
  const isInsertingRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const insertNormalizedText = (
      el: HTMLInputElement | HTMLTextAreaElement,
      text: string
    ) => {
      if (isInsertingRef.current) return;
      isInsertingRef.current = true;
      try {
        if (document.activeElement !== el) {
          el.focus();
        }
        let inserted = false;
        try {
          inserted = document.execCommand('insertText', false, text);
        } catch {
          inserted = false;
        }

        if (!inserted) {
          const { start, end } = getSelectionSafely(el);
          const oldVal = el.value;
          const nextVal =
            start !== null && end !== null
              ? oldVal.slice(0, start) + text + oldVal.slice(end)
              : oldVal + text;

          setNativeValue(el, nextVal);

          if (start !== null) {
            const nextPos = start + text.length;
            setSelectionSafely(el, nextPos, nextPos);
          }

          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } finally {
        isInsertingRef.current = false;
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      if (!isEditableTextElement(e.target)) return;
      const el = e.target;

      let mapped: string | null = null;
      if (e.key && e.key.length === 1 && hasNonLatinDigits(e.key)) {
        mapped = toEnglishDigits(e.key);
      } else if (
        e.code === 'NumpadDecimal' &&
        e.key !== '.' &&
        isNumericInputField(el)
      ) {
        mapped = '.';
      }

      if (mapped !== null) {
        e.preventDefault();
        insertNormalizedText(el, mapped);
      }
    };

    const handleBeforeInput = (e: InputEvent) => {
      if (isInsertingRef.current || e.isComposing) return;
      if (!isEditableTextElement(e.target)) return;
      if (e.data && hasNonLatinDigits(e.data)) {
        e.preventDefault();
        insertNormalizedText(e.target, toEnglishDigits(e.data));
      }
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (isInsertingRef.current) return;
      if (!isEditableTextElement(e.target)) return;
      const text = e.clipboardData?.getData('text/plain');
      if (text && hasNonLatinDigits(text)) {
        e.preventDefault();
        insertNormalizedText(e.target, toEnglishDigits(text));
      }
    };

    const normalizeValueInPlace = (
      el: HTMLInputElement | HTMLTextAreaElement,
      dispatchInputAfter: boolean
    ) => {
      if (!el.value || !hasNonLatinDigits(el.value)) return;
      const { start, end } = getSelectionSafely(el);
      const normalized = toEnglishDigits(el.value);
      if (normalized === el.value) return;

      setNativeValue(el, normalized);
      setSelectionSafely(el, start, end);

      if (dispatchInputAfter && !isInsertingRef.current) {
        isInsertingRef.current = true;
        try {
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } finally {
          isInsertingRef.current = false;
        }
      }
    };

    const handleInput = (e: Event) => {
      if (e instanceof InputEvent && e.isComposing) return;
      if (!isEditableTextElement(e.target)) return;
      normalizeValueInPlace(e.target, false);
    };

    const handleCompositionEnd = (e: CompositionEvent) => {
      if (!isEditableTextElement(e.target)) return;
      normalizeValueInPlace(e.target, true);
    };

    const handleFocusIn = (e: FocusEvent) => {
      ensureNumberInputEnglishLang(e.target);
    };

    // Initial pass on mount for existing <input type="number"> elements
    try {
      document
        .querySelectorAll<HTMLInputElement>('input[type="number"]')
        .forEach((input) => ensureNumberInputEnglishLang(input));
    } catch {
      // Ignore query failures in restricted environments
    }

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('beforeinput', handleBeforeInput, true);
    window.addEventListener('paste', handlePaste, true);
    window.addEventListener('input', handleInput, true);
    window.addEventListener('compositionend', handleCompositionEnd, true);
    window.addEventListener('focusin', handleFocusIn, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('beforeinput', handleBeforeInput, true);
      window.removeEventListener('paste', handlePaste, true);
      window.removeEventListener('input', handleInput, true);
      window.removeEventListener('compositionend', handleCompositionEnd, true);
      window.removeEventListener('focusin', handleFocusIn, true);
    };
  }, []);

  return null;
}
