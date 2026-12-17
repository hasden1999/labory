/**
 * Internal helpers for reading & sanitizing print/design extension fields
 * persisted inside `Settings.extendedJson` without altering exported
 * `LabSettings`, `LabProfile`, or `PrintBodyParams` contracts.
 */

export type PrintColorMode = 'COLOR' | 'BW_ARROWS';
export type ReceiptDisplayMode = 'DETAILED' | 'TOTAL_ONLY';
export type ColumnFontWeight = 'normal' | 'bold';

function asRecord(val: unknown): Record<string, any> | null {
  return val && typeof val === 'object' ? (val as Record<string, any>) : null;
}

export function readPrintColorMode(settings: unknown): PrintColorMode {
  const rec = asRecord(settings);
  return rec?.printColorMode === 'BW_ARROWS' ? 'BW_ARROWS' : 'COLOR';
}

export function readReceiptDisplayMode(settings: unknown): ReceiptDisplayMode {
  const rec = asRecord(settings);
  return rec?.receiptDisplayMode === 'TOTAL_ONLY' ? 'TOTAL_ONLY' : 'DETAILED';
}

export function readSpecialFormLineSpacingPct(settings: unknown): number {
  const rec = asRecord(settings);
  const raw = Number(rec?.specialFormLineSpacingPct);
  return Number.isFinite(raw) ? Math.min(150, Math.max(80, Math.round(raw))) : 100;
}

export function readUnitFontWeight(settings: unknown): ColumnFontWeight {
  const rec = asRecord(settings);
  return rec?.unitFontWeight === 'bold' ? 'bold' : 'normal';
}

export function readRefRangeFontWeight(settings: unknown): ColumnFontWeight {
  const rec = asRecord(settings);
  return rec?.refRangeFontWeight === 'bold' ? 'bold' : 'normal';
}

/**
 * Normalizes the optional print/design extension fields in-place on an
 * internal `extendedJson` record during settings hydration/persistence.
 */
export function sanitizePrintDesignExtensionsInPlace(target: Record<string, any>): void {
  target.printColorMode = readPrintColorMode(target);
  target.receiptDisplayMode = readReceiptDisplayMode(target);
  target.specialFormLineSpacingPct = readSpecialFormLineSpacingPct(target);
  target.unitFontWeight = readUnitFontWeight(target);
  target.refRangeFontWeight = readRefRangeFontWeight(target);
}
