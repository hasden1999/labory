'use client';

import { useEffect, useRef } from 'react';

export interface UseBarcodeScannerOptions {
  enabled?: boolean;
  /** Minimum barcode length to trigger scan callback (default: 3) */
  minLength?: number;
  /** Maximum ms between consecutive scanner keystrokes (default: 75ms) */
  maxInterKeyMs?: number;
  /** Allow scans even when focus is inside an <input> if it looks like a rapid scanner burst (default: false) */
  allowInsideInputs?: boolean;
  onScan: (barcode: string) => void;
}

/**
 * Global USB HID Barcode Scanner listener.
 * Distinguishes hardware scanner bursts (<75ms/char ending with Enter) from normal human typing.
 */
export function useBarcodeScanner({
  enabled = true,
  minLength = 3,
  maxInterKeyMs = 75,
  allowInsideInputs = false,
  onScan,
}: UseBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    let buffer = '';
    let lastKeyTs = 0;

    const reset = () => {
      buffer = '';
      lastKeyTs = 0;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) {
        reset();
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase();
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (isEditable && !allowInsideInputs) {
        reset();
        return;
      }

      const now = Date.now();
      if (lastKeyTs > 0 && now - lastKeyTs > maxInterKeyMs) {
        buffer = '';
      }

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (buffer.length >= minLength && lastKeyTs > 0 && now - lastKeyTs <= maxInterKeyMs * 2) {
          const scanned = buffer.trim();
          reset();
          if (scanned) {
            e.preventDefault();
            e.stopPropagation();
            onScanRef.current(scanned);
          }
          return;
        }
        reset();
        return;
      }

      if (e.key.length === 1 && /^[0-9A-Za-z\-_*#]$/.test(e.key)) {
        buffer += e.key;
        lastKeyTs = now;
        if (buffer.length > 32) {
          reset();
        }
      } else if (e.key !== 'Shift') {
        reset();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [enabled, minLength, maxInterKeyMs, allowInsideInputs]);
}
