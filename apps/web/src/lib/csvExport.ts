/**
 * Arabic Excel-Ready CSV Exporter (UTF-8 BOM + CSV Formula-Injection Protection)
 * & Self-Contained Printable Arabic RTL Shift Z-Report HTML Generator.
 *
 * Pure module with zero DOM requirements at import time — safe in Node/tsx tests,
 * Electron desktop windows, and LAN browsers.
 */

export type CsvCellValue = string | number | boolean | Date | null | undefined;

export interface ShiftZReportInput {
  id: string;
  shiftNumber?: number | null;
  openedById?: string | null;
  closedById?: string | null;
  cashierName?: string | null;
  openedAt?: string | Date | null;
  closedAt?: string | Date | null;
  startingCash?: number | null;
  cashSales?: number | null;
  electronicSales?: number | null;
  expenses?: number | null;
  refunds?: number | null;
  expectedCash?: number | null;
  actualCash?: number | null;
  discrepancy?: number | null;
  status?: string | null;
  notes?: string | null;
}

export interface ShiftZReportLabProfile {
  labName?: string | null;
  labSubtitle?: string | null;
  address?: string | null;
  phone?: string | null;
  currency?: string | null;
  doctorName?: string | null;
}

export interface ShiftVarianceClassification {
  status: 'MATCHED' | 'SHORTAGE' | 'SURPLUS';
  label: 'مطابق' | 'عجز' | 'زيادة';
  amount: number;
  formattedSigned: string;
  badgeBg: string;
  badgeColor: string;
  badgeBorder: string;
}

export const UTF8_BOM = '\uFEFF';

const PURE_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;
const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r]|^\s+[=+\-@]/;

/**
 * Strict HTML entity escaper to prevent XSS in printable HTML reports.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Neutralizes spreadsheet CSV formula injection (OWASP CSV Injection)
 * while preserving genuine numeric values and full Arabic UTF-8 text.
 */
export function sanitizeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) return '';

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  if (typeof value === 'boolean') {
    return value ? 'نعم' : 'لا';
  }

  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : '';
  }

  let text = String(value);
  if (text.length === 0) return '';

  // Keep pure negative/unsigned decimal numeric strings (e.g. "-25000", "12.5") numeric in Excel,
  // while neutralizing any formula-like trigger (`=`, `+`, `-`, `@`, `\t`, `\r`) in non-numeric strings.
  const isPureNumericString = PURE_DECIMAL_RE.test(text);
  if (!isPureNumericString && CSV_FORMULA_PREFIX_RE.test(text)) {
    text = `'${text}`;
  }

  return text;
}

function encodeCsvField(value: CsvCellValue): string {
  const safe = sanitizeCsvCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Builds an RFC 4180 CSV string with a leading UTF-8 BOM (`\uFEFF`) so Microsoft Excel
 * opens Arabic headers and rows cleanly without mojibake, with CRLF line endings
 * and CSV formula-injection neutralization.
 */
export function buildArabicCsv(
  headers: readonly CsvCellValue[],
  rows: ReadonlyArray<ReadonlyArray<CsvCellValue>>
): string {
  const lines: string[] = [];
  lines.push(headers.map((h) => encodeCsvField(h)).join(','));
  for (const row of rows) {
    lines.push(row.map((cell) => encodeCsvField(cell)).join(','));
  }
  return `${UTF8_BOM}${lines.join('\r\n')}`;
}

/**
 * Triggers a clean browser CSV download (safe in Electron desktop & LAN browsers).
 */
export function downloadArabicCsv(
  filename: string,
  headers: readonly CsvCellValue[],
  rows: ReadonlyArray<ReadonlyArray<CsvCellValue>>
): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  const csvContent = buildArabicCsv(headers, rows);
  const cleanedName = String(filename || 'export')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
    .replace(/\.+$/, '');
  const finalFilename = cleanedName.toLowerCase().endsWith('.csv')
    ? cleanedName
    : `${cleanedName || 'export'}.csv`;

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = finalFilename;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } finally {
    // Delay revoke slightly so Electron / Safari download manager finishes reading the Blob URL
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }, 1500);
  }
}

function toFiniteNumber(value: number | null | undefined, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function formatAmount(value: number, currency: string): string {
  const rounded = Math.round(value * 100) / 100;
  return `${rounded.toLocaleString('en-US')} ${currency}`;
}

function formatTimestampEnglish(dateVal: string | Date | null | undefined): string {
  if (!dateVal) return '—';
  const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
  if (Number.isNaN(d.getTime())) return '—';

  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const hoursStr = String(hours).padStart(2, '0');
  return `${day}/${month}/${year} ${hoursStr}:${minutes} ${ampm}`;
}

export function formatCashierLabel(cashierId?: string | null): string {
  const raw = String(cashierId || '').trim();
  if (!raw || raw.toLowerCase() === 'single_operator') {
    return 'المشغّل الافتراضي';
  }
  return raw;
}

export function formatShiftDurationArabic(
  openedAt?: string | Date | null,
  closedAt?: string | Date | null
): string {
  if (!openedAt) return '—';
  const start = openedAt instanceof Date ? openedAt : new Date(openedAt);
  const end = closedAt ? (closedAt instanceof Date ? closedAt : new Date(closedAt)) : new Date();
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '—';

  const totalMinutes = Math.max(0, Math.floor((end.getTime() - start.getTime()) / 60000));
  if (totalMinutes < 1) return 'أقل من دقيقة';
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} دقيقة`;
  if (minutes === 0) return `${hours} ساعة`;
  return `${hours} ساعة و ${minutes} دقيقة`;
}

/**
 * Classifies shift cash variance into `مطابق` (0), `عجز` (< 0), or `زيادة` (> 0).
 */
export function classifyShiftVariance(
  discrepancy: number | null | undefined,
  currency = 'د.ع'
): ShiftVarianceClassification {
  const raw = toFiniteNumber(discrepancy, 0);
  const normalized = Math.abs(raw) < 0.005 ? 0 : Math.round(raw * 100) / 100;

  if (normalized === 0) {
    return {
      status: 'MATCHED',
      label: 'مطابق',
      amount: 0,
      formattedSigned: `0 ${currency}`,
      badgeBg: '#dcfce7',
      badgeColor: '#15803d',
      badgeBorder: '#86efac',
    };
  }

  if (normalized < 0) {
    return {
      status: 'SHORTAGE',
      label: 'عجز',
      amount: normalized,
      formattedSigned: `-${Math.abs(normalized).toLocaleString('en-US')} ${currency}`,
      badgeBg: '#fee2e2',
      badgeColor: '#b91c1c',
      badgeBorder: '#fca5a5',
    };
  }

  return {
    status: 'SURPLUS',
    label: 'زيادة',
    amount: normalized,
    formattedSigned: `+${normalized.toLocaleString('en-US')} ${currency}`,
    badgeBg: '#fef3c7',
    badgeColor: '#b45309',
    badgeBorder: '#fcd34d',
  };
}

/**
 * Generates a self-contained, strictly XSS-escaped Arabic RTL printable Shift Z-Report HTML document
 * designed for both A4 printers and 80mm thermal receipt printers via `@media print`.
 */
export function buildShiftZReportHtml(
  shift: ShiftZReportInput,
  labProfile?: ShiftZReportLabProfile | null
): string {
  const currency = String(labProfile?.currency || 'د.ع').trim() || 'د.ع';
  const labName = String(labProfile?.labName || 'مختبر التحاليل الطبية').trim() || 'مختبر التحاليل الطبية';
  const labSubtitle = String(labProfile?.labSubtitle || '').trim();
  const labAddress = String(labProfile?.address || '').trim();
  const labPhone = String(labProfile?.phone || '').trim();
  const ownerName = String(labProfile?.doctorName || '').trim();

  const shiftNumDisplay =
    shift.shiftNumber !== null && shift.shiftNumber !== undefined && Number.isFinite(Number(shift.shiftNumber))
      ? `#${Number(shift.shiftNumber)}`
      : '—';
  const shiftIdDisplay = String(shift.id || '—');
  const cashierDisplay = formatCashierLabel(shift.cashierName || shift.openedById);
  const closedByDisplay = shift.closedById ? formatCashierLabel(shift.closedById) : null;
  const isClosed = String(shift.status || '').toUpperCase() === 'CLOSED' || Boolean(shift.closedAt);

  const startingCash = toFiniteNumber(shift.startingCash, 0);
  const hasCashSales = shift.cashSales !== null && shift.cashSales !== undefined && Number.isFinite(Number(shift.cashSales));
  const hasExpenses =
    (shift.expenses !== null && shift.expenses !== undefined && Number.isFinite(Number(shift.expenses))) ||
    (shift.refunds !== null && shift.refunds !== undefined && Number.isFinite(Number(shift.refunds)));
  const cashSales = hasCashSales ? toFiniteNumber(shift.cashSales, 0) : null;
  const electronicSales =
    shift.electronicSales !== null && shift.electronicSales !== undefined && Number.isFinite(Number(shift.electronicSales))
      ? toFiniteNumber(shift.electronicSales, 0)
      : null;
  const expensesAndRefunds = hasExpenses
    ? toFiniteNumber(shift.expenses, 0) + toFiniteNumber(shift.refunds, 0)
    : null;

  const expectedCash =
    shift.expectedCash !== null && shift.expectedCash !== undefined && Number.isFinite(Number(shift.expectedCash))
      ? toFiniteNumber(shift.expectedCash, 0)
      : startingCash + (cashSales ?? 0) - (expensesAndRefunds ?? 0);

  const hasActualCash =
    shift.actualCash !== null && shift.actualCash !== undefined && Number.isFinite(Number(shift.actualCash));
  const actualCash = hasActualCash ? toFiniteNumber(shift.actualCash, 0) : null;

  const rawVariance =
    shift.discrepancy !== null && shift.discrepancy !== undefined && Number.isFinite(Number(shift.discrepancy))
      ? toFiniteNumber(shift.discrepancy, 0)
      : actualCash !== null
        ? actualCash - expectedCash
        : 0;
  const variance = classifyShiftVariance(rawVariance, currency);
  const netShiftMovement = expectedCash - startingCash;

  const openedAtStr = formatTimestampEnglish(shift.openedAt);
  const closedAtStr = shift.closedAt ? formatTimestampEnglish(shift.closedAt) : 'لم يُغلق بعد';
  const durationStr = formatShiftDurationArabic(shift.openedAt, shift.closedAt);
  const printedAtStr = formatTimestampEnglish(new Date());
  const notesText = String(shift.notes || '').trim();

  const contactParts = [labAddress, labPhone].filter(Boolean);

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(`تقرير إغلاق الشفت ${shiftNumDisplay} - ${labName}`)}</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #f8fafc;
      color: #0f172a;
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      direction: rtl;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      width: 100%;
      max-width: 190mm;
      margin: 12px auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 18px 20px;
    }
    .header {
      text-align: center;
      border-bottom: 2px solid #0f766e;
      padding-bottom: 12px;
      margin-bottom: 14px;
    }
    .lab-name {
      font-size: 20px;
      font-weight: 900;
      color: #0f172a;
      margin: 0;
    }
    .lab-sub {
      font-size: 12px;
      color: #475569;
      margin: 4px 0 0 0;
    }
    .report-title {
      display: inline-block;
      margin-top: 10px;
      padding: 4px 14px;
      border-radius: 999px;
      background: #f0fdfa;
      border: 1px solid #99f6e4;
      color: #0f766e;
      font-size: 13px;
      font-weight: 800;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px 14px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 14px;
      font-size: 12.5px;
    }
    .meta-item {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 1px dashed #e2e8f0;
      padding-bottom: 4px;
    }
    .meta-item:nth-last-child(-n+2) {
      border-bottom: none;
      padding-bottom: 0;
    }
    .meta-label { color: #64748b; font-weight: 700; }
    .meta-value { color: #0f172a; font-weight: 800; text-align: left; word-break: break-word; }
    .section-title {
      font-size: 13px;
      font-weight: 900;
      color: #0f172a;
      margin: 0 0 8px 0;
    }
    table.summary {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 13px;
    }
    table.summary th, table.summary td {
      padding: 8px 10px;
      border-bottom: 1px solid #e2e8f0;
    }
    table.summary th {
      text-align: right;
      color: #475569;
      font-weight: 700;
      background: #f8fafc;
    }
    table.summary td.amount {
      text-align: left;
      font-weight: 800;
      direction: ltr;
      white-space: nowrap;
    }
    table.summary tr.highlight-row td,
    table.summary tr.highlight-row th {
      background: #f0fdfa;
      border-top: 1.5px solid #0f766e;
      border-bottom: 1.5px solid #0f766e;
      font-weight: 900;
      color: #0f172a;
      font-size: 13.5px;
    }
    .pos { color: #15803d; }
    .neg { color: #b91c1c; }
    .muted { color: #64748b; }
    .variance-box {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 14px;
      border-radius: 8px;
      border: 1.5px solid ${variance.badgeBorder};
      background: ${variance.badgeBg};
      color: ${variance.badgeColor};
      margin-bottom: 14px;
    }
    .variance-label {
      font-size: 13.5px;
      font-weight: 900;
    }
    .variance-badge {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      background: #ffffff;
      border: 1px solid ${variance.badgeBorder};
      color: ${variance.badgeColor};
      font-size: 12.5px;
      font-weight: 900;
      margin-right: 6px;
    }
    .variance-amount {
      font-size: 16px;
      font-weight: 900;
      direction: ltr;
      white-space: nowrap;
    }
    .notes-box {
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 16px;
      font-size: 12.5px;
    }
    .notes-title {
      font-weight: 800;
      color: #92400e;
      margin-bottom: 4px;
    }
    .notes-body {
      color: #1e293b;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .signatures {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 24px;
      margin-top: 22px;
      padding-top: 12px;
      border-top: 1px dashed #cbd5e1;
    }
    .sig-box {
      text-align: center;
      font-size: 12.5px;
      font-weight: 800;
      color: #334155;
    }
    .sig-line {
      margin-top: 34px;
      border-top: 1px solid #475569;
      padding-top: 5px;
      font-size: 11.5px;
      color: #64748b;
      font-weight: 700;
    }
    .footer-meta {
      margin-top: 14px;
      text-align: center;
      font-size: 10.5px;
      color: #64748b;
    }
    @page {
      margin: 8mm;
    }
    @media print {
      html, body { background: #ffffff; }
      .sheet {
        margin: 0;
        border: none;
        border-radius: 0;
        padding: 4px;
        max-width: 100%;
      }
    }
    @media print and (max-width: 95mm), screen and (max-width: 420px) {
      .sheet { padding: 8px; }
      .lab-name { font-size: 15px; }
      .meta-grid { grid-template-columns: 1fr; gap: 5px; font-size: 11px; padding: 8px; }
      table.summary { font-size: 11.5px; }
      table.summary th, table.summary td { padding: 5px 6px; }
      .variance-box { flex-direction: column; align-items: flex-start; padding: 8px 10px; }
      .signatures { grid-template-columns: 1fr; gap: 16px; }
    }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <h1 class="lab-name">${escapeHtml(labName)}</h1>
      ${labSubtitle ? `<p class="lab-sub">${escapeHtml(labSubtitle)}</p>` : ''}
      ${contactParts.length > 0 ? `<p class="lab-sub">${escapeHtml(contactParts.join(' • '))}</p>` : ''}
      <div class="report-title">تقرير إغلاق الشفت ومطابقة الصندوق (Z-Report)</div>
    </header>

    <section class="meta-grid" aria-label="بيانات الشفت">
      <div class="meta-item">
        <span class="meta-label">رقم الشفت:</span>
        <span class="meta-value">${escapeHtml(shiftNumDisplay)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">معرّف الشفت:</span>
        <span class="meta-value" dir="ltr">${escapeHtml(shiftIdDisplay)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">الكاشير (فتح الشفت):</span>
        <span class="meta-value">${escapeHtml(cashierDisplay)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">حالة الشفت:</span>
        <span class="meta-value">${isClosed ? 'مغلق (CLOSED)' : 'مفتوح (OPEN)'}</span>
      </div>
      ${
        closedByDisplay
          ? `<div class="meta-item">
        <span class="meta-label">مُغلق الشفت:</span>
        <span class="meta-value">${escapeHtml(closedByDisplay)}</span>
      </div>`
          : ''
      }
      <div class="meta-item">
        <span class="meta-label">مدة الشفت:</span>
        <span class="meta-value">${escapeHtml(durationStr)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">وقت الفتح:</span>
        <span class="meta-value" dir="ltr">${escapeHtml(openedAtStr)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">وقت الإغلاق:</span>
        <span class="meta-value" dir="ltr">${escapeHtml(closedAtStr)}</span>
      </div>
    </section>

    <h2 class="section-title">ملخص مطابقة درج الصندوق</h2>
    <table class="summary">
      <tbody>
        <tr>
          <th>الرصيد الافتتاحي (عهدة فتح الشفت)</th>
          <td class="amount">${escapeHtml(formatAmount(startingCash, currency))}</td>
        </tr>
        <tr>
          <th>المقبوضات النقدية خلال الشفت</th>
          <td class="amount ${cashSales !== null ? 'pos' : 'muted'}">
            ${cashSales !== null ? escapeHtml(`+ ${formatAmount(cashSales, currency)}`) : 'غير مفصّل في السجل'}
          </td>
        </tr>
        <tr>
          <th>المصاريف والمرتجعات النقدية</th>
          <td class="amount ${expensesAndRefunds !== null ? 'neg' : 'muted'}">
            ${expensesAndRefunds !== null ? escapeHtml(`- ${formatAmount(expensesAndRefunds, currency)}`) : 'غير مفصّل في السجل'}
          </td>
        </tr>
        ${
          cashSales === null && expensesAndRefunds === null
            ? `<tr>
          <th>صافي الحركة النقدية للشفت (المتوقع − الافتتاحي)</th>
          <td class="amount ${netShiftMovement >= 0 ? 'pos' : 'neg'}">
            ${escapeHtml(`${netShiftMovement >= 0 ? '+' : '-'}${formatAmount(Math.abs(netShiftMovement), currency)}`)}
          </td>
        </tr>`
            : ''
        }
        ${
          electronicSales !== null && electronicSales > 0
            ? `<tr>
          <th>المقبوضات الإلكترونية / البطاقات (للمعلومية - خارج الدرج)</th>
          <td class="amount muted">${escapeHtml(formatAmount(electronicSales, currency))}</td>
        </tr>`
            : ''
        }
        <tr class="highlight-row">
          <th>الرصيد المتوقع في درج الصندوق</th>
          <td class="amount">${escapeHtml(formatAmount(expectedCash, currency))}</td>
        </tr>
        <tr class="highlight-row">
          <th>الجرد النقدي الفعلي المعدود</th>
          <td class="amount">
            ${actualCash !== null ? escapeHtml(formatAmount(actualCash, currency)) : 'لم يتم الجرد بعد'}
          </td>
        </tr>
      </tbody>
    </table>

    <section class="variance-box" aria-label="نتيجة المطابقة">
      <div class="variance-label">
        نتيجة مطابقة الدرج (الفارق):
        <span class="variance-badge">${escapeHtml(variance.label)}</span>
      </div>
      <div class="variance-amount">${escapeHtml(variance.formattedSigned)}</div>
    </section>

    ${
      notesText
        ? `<section class="notes-box">
      <div class="notes-title">ملاحظات الشفت:</div>
      <div class="notes-body">${escapeHtml(notesText)}</div>
    </section>`
        : ''
    }

    <section class="signatures" aria-label="التواقيع">
      <div class="sig-box">
        <div>توقيع الكاشير / المستلم</div>
        <div class="sig-line">${escapeHtml(closedByDisplay || cashierDisplay)}</div>
      </div>
      <div class="sig-box">
        <div>توقيع مدير / صاحب المختبر</div>
        <div class="sig-line">${escapeHtml(ownerName || 'الإدارة المالية')}</div>
      </div>
    </section>

    <footer class="footer-meta">
      تاريخ طباعة التقرير: <span dir="ltr">${escapeHtml(printedAtStr)}</span> • نظام Labryo LIMS
    </footer>
  </main>
</body>
</html>`;
}
