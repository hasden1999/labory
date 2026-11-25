import {
  normalizeArabic,
  normalizePhone,
  toEpochMs,
  toLocalDayString,
} from '../dbMigration';

export { normalizeArabic, normalizePhone, toEpochMs, toLocalDayString };

/**
 * Computes the exclusive upper bound string for an indexed SQLite prefix range scan:
 * `"normalizedName" >= prefix AND "normalizedName" < nextLexPrefix(prefix)`.
 */
export function nextLexPrefix(prefix: string): string {
  if (!prefix) return '\uffff';
  const lastCode = prefix.charCodeAt(prefix.length - 1);
  if (lastCode >= 0xffff) {
    return prefix + '\uffff';
  }
  return prefix.slice(0, -1) + String.fromCharCode(lastCode + 1);
}

/**
 * Escapes `%`, `_`, and `\` for `LIKE ? ESCAPE '\'` patterns.
 */
export function escapeSqlLike(term: string): string {
  return String(term || '').replace(/[\\%_]/g, '\\$&');
}

/**
 * Wraps a search phrase safely for SQLite FTS5 trigram `MATCH` queries.
 */
export function escapeFts5TrigramQuery(term: string): string {
  const clean = String(term || '').trim().replace(/\0/g, '');
  if (!clean) return '""';
  return `"${clean.replace(/"/g, '""')}"`;
}

/**
 * Builds an FTS5 trigram MATCH query joining tokens with >= 3 characters via implicit AND.
 */
export function buildFtsMatchStringFromTokens(tokens: string[]): string | null {
  const longTokens = tokens.filter((t) => t.length >= 3);
  if (longTokens.length === 0) return null;
  return longTokens.map((t) => escapeFts5TrigramQuery(t)).join(' ');
}

/**
 * Normalizes test names consistently for duplicate detection.
 */
export function normalizeTestNameKey(s?: string | null): string {
  if (!s) return '';
  return normalizeArabic(s).replace(/[^a-z0-9\u0600-\u06FF]/g, '').trim();
}

/**
 * Returns local wall-clock epoch millisecond bounds `[startMs, endMs]` for common date/timeframe filters.
 */
export function buildLocalDayRange(
  dateFilter?: string | null,
  customDate?: string | null
): { startMs: number; endMs: number } | null {
  if (customDate && String(customDate).trim()) {
    const raw = String(customDate).trim();
    const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    const d = ymd
      ? new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), 0, 0, 0, 0)
      : new Date(raw);
    if (Number.isFinite(d.getTime())) {
      const startMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
      const endMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
      return { startMs, endMs };
    }
  }

  const tf = String(dateFilter || '').trim().toUpperCase();
  if (!tf || tf === 'ALL') return null;

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (tf === 'TODAY') {
    return { startMs: todayStart.getTime(), endMs: todayEnd.getTime() };
  }
  if (tf === 'YESTERDAY') {
    const yStart = new Date(todayStart);
    yStart.setDate(yStart.getDate() - 1);
    const yEnd = new Date(todayEnd);
    yEnd.setDate(yEnd.getDate() - 1);
    return { startMs: yStart.getTime(), endMs: yEnd.getTime() };
  }
  if (tf === 'WEEK') {
    const wStart = new Date(todayStart);
    wStart.setDate(wStart.getDate() - 7);
    return { startMs: wStart.getTime(), endMs: todayEnd.getTime() };
  }
  if (tf === 'MONTH') {
    const mStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return { startMs: mStart.getTime(), endMs: todayEnd.getTime() };
  }
  if (tf === 'ROLLING_MONTH') {
    const rmStart = new Date(now.getTime() - 30 * 86400000);
    return { startMs: rmStart.getTime(), endMs: todayEnd.getTime() };
  }

  return null;
}

/**
 * Classifies paymentMethod strings identically to DailyFinancialSummary SQL aggregation.
 */
export function isElectronicPaymentMethod(method?: string | null): boolean {
  const m = String(method || '').trim();
  const low = m.toLowerCase();
  return (
    low.includes('zain') ||
    low.includes('card') ||
    low.includes('pos') ||
    low.includes('transfer') ||
    low.includes('electronic') ||
    m.includes('زين') ||
    m.includes('بطاقة') ||
    m.includes('تحويل')
  );
}
