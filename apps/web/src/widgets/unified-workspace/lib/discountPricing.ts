/**
 * Pure Discount & Net-Total Pricing Helpers for Unified Workspace
 * FSD Layer: widgets/unified-workspace/lib/discountPricing.ts
 */

import { toEnglishDigits } from '../../../lib/formatters';

export interface ComputedDiscountResult {
  netTotal: number;
  discountAmount: number;
  discountPercent: number;
  clamped: boolean;
}

/**
 * Parses a user-entered Iraqi Dinar price string (supports Arabic/Persian digits and thousand separators).
 * Returns null if the input is empty or does not contain any valid digits.
 */
export function parseIraqiPriceInput(raw: string): number | null {
  if (raw === undefined || raw === null) return null;
  const normalized = toEnglishDigits(String(raw)).replace(/[,\s،_]/g, '').trim();
  if (!normalized) return null;
  // Reject negative signs or non-numeric garbage, allow integer or decimal then round to nearest IQD
  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    const digitsOnly = normalized.replace(/[^0-9]/g, '');
    if (!digitsOnly) return null;
    const fallbackNum = Number(digitsOnly);
    return Number.isFinite(fallbackNum) ? Math.round(fallbackNum) : null;
  }
  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.round(num));
}

/**
 * Computes discount amount and accurate percentage (1 decimal place) from a desired final price (netTotal).
 */
export function computeDiscountFromNetTotal(
  grossTotal: number,
  targetNetTotal: number
): ComputedDiscountResult {
  const safeGross = Math.max(0, Math.round(Number(grossTotal) || 0));
  if (safeGross <= 0) {
    return { netTotal: 0, discountAmount: 0, discountPercent: 0, clamped: targetNetTotal !== 0 };
  }

  const rawTarget = Number.isFinite(targetNetTotal) ? Math.round(targetNetTotal) : safeGross;
  const clampedNet = Math.min(safeGross, Math.max(0, rawTarget));
  const discountAmount = Math.max(0, safeGross - clampedNet);
  const discountPercent =
    discountAmount <= 0
      ? 0
      : discountAmount >= safeGross
        ? 100
        : Math.round((discountAmount / safeGross) * 1000) / 10;

  return {
    netTotal: clampedNet,
    discountAmount,
    discountPercent,
    clamped: clampedNet !== rawTarget,
  };
}

/**
 * Computes discount amount and net total from a discount percentage (0..100).
 */
export function computeDiscountFromPercent(
  grossTotal: number,
  percent: number
): ComputedDiscountResult {
  const safeGross = Math.max(0, Math.round(Number(grossTotal) || 0));
  const clampedPct = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  if (safeGross <= 0) {
    return { netTotal: 0, discountAmount: 0, discountPercent: 0, clamped: false };
  }

  const discountAmount = Math.min(safeGross, Math.max(0, Math.round((safeGross * clampedPct) / 100)));
  const netTotal = Math.max(0, safeGross - discountAmount);

  return {
    netTotal,
    discountAmount,
    discountPercent: clampedPct,
    clamped: clampedPct !== percent,
  };
}
