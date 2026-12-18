/**
 * Doctor Commissions & Periodic Reports (Weekly / Monthly / Custom / All-Time)
 * Pure TypeScript module (zero Prisma / React / DOM imports) so it is safely
 * shared across server routes, client previews, and Node/tsx unit tests.
 */

import { escapeHtml } from './csvExport';
import { toEnglishDigits } from './formatters';

export type DoctorReportPeriodType = 'week' | 'month' | 'custom' | 'all';
export type DoctorReportDetailMode = 'detailed' | 'summary';

export interface DoctorPeriodInput {
  periodType?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  weekOffset?: number | string | null;
  year?: number | string | null;
  month?: number | string | null;
  /** Optional anchor timestamp for deterministic unit tests */
  referenceDate?: Date | string | number;
}

export interface DoctorCommissionPeriod {
  periodType: DoctorReportPeriodType;
  startDate: string | null; // YYYY-MM-DD
  endDate: string | null;   // YYYY-MM-DD
  startMs: number | null;
  endMs: number | null;
  labelAr: string;
  shortTitleAr: string;
  fileSlug: string;
  weekOffset?: number;
  year?: number;
  month?: number;
}

export interface DoctorCommissionIdentity {
  id: string;
  name: string;
  phone: string | null;
  clinic: string | null;
  specialty: string | null;
  commissionPercent: number;
  isActive: boolean;
  createdAt?: string | null;
}

export interface DoctorCommissionSampleItem {
  sampleId: string;
  sampleNumber: number;
  createdAt: string;
  patientName: string;
  patientPhone: string | null;
  testsSummary: string;
  testCount: number;
  priceTotal: number;
  discount: number;
  netTotal: number;
  paidAmount: number;
  remainingAmount: number;
  doctorCommission: number;
  effectiveCommissionPercent: number;
}

export interface DoctorCommissionPayoutItem {
  id: string;
  voucherNumber: number | null;
  amount: number;
  paymentMethod: string;
  description: string;
  notes: string | null;
  createdAt: string;
}

export interface DoctorCommissionPeriodTotals {
  sampleCount: number;
  grossTotal: number;
  discountTotal: number;
  netRevenue: number;
  paidRevenue: number;
  unpaidRevenue: number;
  commissionTotal: number;
  payoutTotal: number;
  periodNetDue: number;
}

export interface DoctorCommissionAllTimeTotals {
  sampleCount: number;
  netRevenue: number;
  commissionTotal: number;
  payoutTotal: number;
  remainingBalance: number;
  signedBalance: number;
}

export interface DoctorCommissionSummaryRow extends DoctorCommissionIdentity {
  periodSampleCount: number;
  periodGrossTotal: number;
  periodDiscountTotal: number;
  periodNetRevenue: number;
  periodPaidRevenue: number;
  periodCommission: number;
  periodPayoutTotal: number;
  periodNetDue: number;
  allTimeSampleCount: number;
  allTimeNetRevenue: number;
  allTimeCommission: number;
  allTimePayoutTotal: number;
  allTimeRemainingBalance: number;
  allTimeSignedBalance: number;
  lastReferralAt: string | null;
  lastPayoutAt: string | null;
}

export interface DoctorReportLabProfile {
  labName?: string | null;
  labSubtitle?: string | null;
  address?: string | null;
  phone?: string | null;
  currency?: string | null;
  doctorName?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
}

export interface DoctorCommissionReportData {
  doctor: DoctorCommissionIdentity;
  period: DoctorCommissionPeriod;
  detailMode: DoctorReportDetailMode;
  periodSummary: DoctorCommissionPeriodTotals;
  allTimeSummary: DoctorCommissionAllTimeTotals;
  samples: DoctorCommissionSampleItem[];
  payouts: DoctorCommissionPayoutItem[];
  labProfile: DoctorReportLabProfile;
  generatedAt: string;
}

export const ARABIC_MONTH_NAMES = [
  'كانون الثاني',
  'شباط',
  'آذار',
  'نيسان',
  'أيار',
  'حزيران',
  'تموز',
  'آب',
  'أيلول',
  'تشرين الأول',
  'تشرين الثاني',
  'كانون الأول',
] as const;

function pad2(n: number): string {
  return String(Math.trunc(n)).padStart(2, '0');
}

export function formatYmdLocal(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseYmdLocal(raw?: string | null): { year: number; month: number; day: number } | null {
  if (!raw) return null;
  const clean = toEnglishDigits(String(raw)).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(year, month - 1, day);
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) {
    return null;
  }
  return { year, month, day };
}

function formatDmy(ymd: string | null): string {
  if (!ymd) return '—';
  const parsed = parseYmdLocal(ymd);
  if (!parsed) return ymd;
  return `${pad2(parsed.day)}/${pad2(parsed.month)}/${parsed.year}`;
}

function formatDateTimeEnglish(dateVal: string | Date | null | undefined): string {
  if (!dateVal) return '—';
  const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
  if (Number.isNaN(d.getTime())) return '—';
  const day = pad2(d.getDate());
  const month = pad2(d.getMonth() + 1);
  const year = d.getFullYear();
  let hours = d.getHours();
  const minutes = pad2(d.getMinutes());
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${day}/${month}/${year} ${pad2(hours)}:${minutes} ${ampm}`;
}

function formatDateOnlyEnglish(dateVal: string | Date | null | undefined): string {
  if (!dateVal) return '—';
  const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function formatMoney(amount: number, currency: string): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${safe.toLocaleString('en-US')} ${currency}`;
}

function formatMoneyHtml(amount: number, currency: string): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `<span class="money-wrap"><span class="money-num" dir="ltr">${safe.toLocaleString('en-US')}</span> <span class="money-cur">${escapeHtml(currency)}</span></span>`;
}

export function formatDoctorDisplayName(name: string | null | undefined): string {
  const clean = String(name || '').trim();
  if (!clean) return 'د. غير محدد';
  if (/^(د\.|دكتور|دكتورة|Dr\.?\s)/i.test(clean)) return clean;
  return `د. ${clean}`;
}

/**
 * Normalizes an Iraqi or international phone number into pure WhatsApp digits (e.g. `9647701234567`).
 * Returns empty string if input has fewer than 8 digits or contains letters.
 */
export function normalizeDoctorWhatsAppPhone(raw: string | null | undefined): string {
  const latin = toEnglishDigits(String(raw || '')).trim();
  if (!latin) return '';
  if (/[a-zA-Z\u0600-\u06FF]/.test(latin)) return '';

  let digits = latin.replace(/[^0-9]/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('07') && digits.length === 11) {
    digits = '964' + digits.slice(1);
  } else if (digits.startsWith('7') && digits.length === 10) {
    digits = '964' + digits;
  }

  if (digits.length < 8 || digits.length > 15) return '';
  return digits;
}

/**
 * Resolves a weekly (Saturday-to-Friday Iraqi work week), monthly (calendar month),
 * custom date range, or all-time period into exact local wall-clock bounds and Arabic labels.
 */
export function resolveDoctorReportPeriod(input: DoctorPeriodInput = {}): DoctorCommissionPeriod {
  const rawType = String(input.periodType || 'month').trim().toLowerCase();
  const periodType: DoctorReportPeriodType =
    rawType === 'week' || rawType === 'weekly'
      ? 'week'
      : rawType === 'custom'
        ? 'custom'
        : rawType === 'all'
          ? 'all'
          : 'month';

  const refDate =
    input.referenceDate instanceof Date
      ? new Date(input.referenceDate.getTime())
      : input.referenceDate !== undefined
        ? new Date(input.referenceDate)
        : new Date();
  const now = Number.isFinite(refDate.getTime()) ? refDate : new Date();

  if (periodType === 'all') {
    return {
      periodType: 'all',
      startDate: null,
      endDate: null,
      startMs: null,
      endMs: null,
      labelAr: 'كافة الفترات (كشف تراكمي شامل)',
      shortTitleAr: 'كشف حساب نسبة الطبيب (شامل)',
      fileSlug: 'all_time',
    };
  }

  if (periodType === 'custom') {
    const parsedStart = parseYmdLocal(input.startDate);
    const parsedEnd = parseYmdLocal(input.endDate);
    const fallbackStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const fallbackEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    let startDt = parsedStart
      ? new Date(parsedStart.year, parsedStart.month - 1, parsedStart.day, 0, 0, 0, 0)
      : new Date(fallbackStart.getFullYear(), fallbackStart.getMonth(), fallbackStart.getDate(), 0, 0, 0, 0);
    let endDt = parsedEnd
      ? new Date(parsedEnd.year, parsedEnd.month - 1, parsedEnd.day, 23, 59, 59, 999)
      : new Date(fallbackEnd.getFullYear(), fallbackEnd.getMonth(), fallbackEnd.getDate(), 23, 59, 59, 999);

    if (startDt.getTime() > endDt.getTime()) {
      const tmp = startDt;
      startDt = new Date(endDt.getFullYear(), endDt.getMonth(), endDt.getDate(), 0, 0, 0, 0);
      endDt = new Date(tmp.getFullYear(), tmp.getMonth(), tmp.getDate(), 23, 59, 59, 999);
    }

    const startDate = formatYmdLocal(startDt);
    const endDate = formatYmdLocal(endDt);
    return {
      periodType: 'custom',
      startDate,
      endDate,
      startMs: startDt.getTime(),
      endMs: endDt.getTime(),
      labelAr: `فترة مخصصة: من ${formatDmy(startDate)} إلى ${formatDmy(endDate)}`,
      shortTitleAr: 'تقرير نسبة الطبيب (فترة مخصصة)',
      fileSlug: `${startDate}_to_${endDate}`,
    };
  }

  if (periodType === 'week') {
    const rawOffset = input.weekOffset !== undefined && input.weekOffset !== null && input.weekOffset !== ''
      ? Math.trunc(Number(toEnglishDigits(String(input.weekOffset))))
      : 0;
    const weekOffset = Number.isFinite(rawOffset) ? Math.max(-260, Math.min(52, rawOffset)) : 0;

    // Iraqi work week starts on Saturday (day=6) and ends on Friday (day=5)
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const daysSinceSaturday = (todayStart.getDay() + 1) % 7; // Sat=0, Sun=1, ..., Fri=6
    const weekStart = new Date(todayStart);
    weekStart.setDate(weekStart.getDate() - daysSinceSaturday + weekOffset * 7);
    weekStart.setHours(0, 0, 0, 0);

    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 6);
    weekEnd.setHours(23, 59, 59, 999);

    const startDate = formatYmdLocal(weekStart);
    const endDate = formatYmdLocal(weekEnd);
    const relativeLabel =
      weekOffset === 0
        ? 'الأسبوع الحالي'
        : weekOffset === -1
          ? 'الأسبوع السابق'
          : `أسبوع (${formatDmy(startDate)} - ${formatDmy(endDate)})`;

    return {
      periodType: 'week',
      startDate,
      endDate,
      startMs: weekStart.getTime(),
      endMs: weekEnd.getTime(),
      labelAr:
        weekOffset === 0 || weekOffset === -1
          ? `${relativeLabel} (${formatDmy(startDate)} إلى ${formatDmy(endDate)})`
          : `الأسبوع من ${formatDmy(startDate)} إلى ${formatDmy(endDate)}`,
      shortTitleAr: 'التقرير الأسبوعي لنسبة الطبيب',
      fileSlug: `week_${startDate}_to_${endDate}`,
      weekOffset,
    };
  }

  // Monthly (default)
  const rawYear =
    input.year !== undefined && input.year !== null && input.year !== ''
      ? Math.trunc(Number(toEnglishDigits(String(input.year))))
      : now.getFullYear();
  const rawMonth =
    input.month !== undefined && input.month !== null && input.month !== ''
      ? Math.trunc(Number(toEnglishDigits(String(input.month))))
      : now.getMonth() + 1;

  const year = Number.isFinite(rawYear) && rawYear >= 2000 && rawYear <= 2100 ? rawYear : now.getFullYear();
  const month = Number.isFinite(rawMonth) && rawMonth >= 1 && rawMonth <= 12 ? rawMonth : now.getMonth() + 1;

  const monthStart = new Date(year, month - 1, 1, 0, 0, 0, 0);
  const monthEnd = new Date(year, month, 0, 23, 59, 59, 999);
  const startDate = formatYmdLocal(monthStart);
  const endDate = formatYmdLocal(monthEnd);
  const monthNameAr = ARABIC_MONTH_NAMES[month - 1] || `شهر ${month}`;

  return {
    periodType: 'month',
    startDate,
    endDate,
    startMs: monthStart.getTime(),
    endMs: monthEnd.getTime(),
    labelAr: `شهر ${monthNameAr} ${year} (${formatDmy(startDate)} إلى ${formatDmy(endDate)})`,
    shortTitleAr: 'التقرير الشهري لنسبة الطبيب',
    fileSlug: `month_${year}-${pad2(month)}`,
    year,
    month,
  };
}

/**
 * Formats an executive Arabic WhatsApp summary message accompanying the HD report image(s).
 */
export function buildDoctorWhatsAppMessage(report: DoctorCommissionReportData): string {
  const currency = String(report.labProfile?.currency || 'د.ع').trim() || 'د.ع';
  const labName = String(report.labProfile?.labName || 'مختبر التحليلات الطبية').trim();
  const labPhone = String(report.labProfile?.phone || '').trim();
  const docDisplay = formatDoctorDisplayName(report.doctor.name);

  const lines: string[] = [
    `*${labName}*`,
    `📋 *${report.period.shortTitleAr}*`,
    '━━━━━━━━━━━━━━━━━━━━',
    `تحية طيبة ${docDisplay} المحترم،`,
    `فيما يلي ملخص كشف حساب إحالاتكم للفترة:`,
    `📅 *${report.period.labelAr}*`,
    '',
    `• *عدد الحالات المحالة:* ${report.periodSummary.sampleCount} حالة`,
    `• *إجمالي صافي التحاليل:* ${formatMoney(report.periodSummary.netRevenue, currency)}`,
    `• *نسبة الطبيب المعتمدة:* ${Number(report.doctor.commissionPercent || 0)}%`,
    `• *مستحق النسبة للفترة:* ${formatMoney(report.periodSummary.commissionTotal, currency)}`,
  ];

  if (report.periodSummary.payoutTotal > 0) {
    lines.push(`• *المدفوع خلال الفترة:* ${formatMoney(report.periodSummary.payoutTotal, currency)}`);
  }

  if (report.allTimeSummary.remainingBalance > 0) {
    lines.push(
      `• *إجمالي الرصيد المتبقي:* ${formatMoney(report.allTimeSummary.remainingBalance, currency)}`
    );
  } else if (report.allTimeSummary.commissionTotal > 0) {
    lines.push(`• *حالة الرصيد الكلي:* مسدّد بالكامل ✓`);
  }

  lines.push('');
  lines.push(
    report.detailMode === 'detailed'
      ? '📎 مرفق طياً صورة الكشف الرسمي المفصّل بأسماء المراجعين والتحاليل.'
      : '📎 مرفق طياً صورة ملخص كشف الحساب الرسمي.'
  );
  lines.push('مع خالص الشكر والتقدير لتعاونكم الدائم.');

  if (labPhone) {
    lines.push(`📞 للاستفسار: ${labPhone}`);
  }

  return lines.join('\n');
}

function sanitizeAccentColor(raw: string | null | undefined): string {
  const clean = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean) || /^#[0-9a-fA-F]{3}$/.test(clean)) {
    return clean;
  }
  return '#0f766e';
}

function sanitizeSafeLogoSrc(raw: string | null | undefined): string | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(clean)) {
    return clean;
  }
  if (/^\/api\/uploads\/[A-Za-z0-9._-]+$/i.test(clean) || /^\/[A-Za-z0-9/._-]+$/.test(clean)) {
    return clean;
  }
  return null;
}

/**
 * Generates a self-contained, strictly XSS-escaped Arabic RTL printable & HD-image-ready
 * Doctor Commission Report HTML document with paginated `.report-card` pages.
 * Each `.report-card` is captured as a separate crisp 2x Retina image when sent over WhatsApp.
 */
export function buildDoctorCommissionReportHtml(
  report: DoctorCommissionReportData,
  options?: { paperSize?: 'A4' | 'A5' | string }
): string {
  const paperSize: 'A4' | 'A5' =
    String(options?.paperSize || 'A4').toUpperCase().trim() === 'A5' ? 'A5' : 'A4';
  const isA5 = paperSize === 'A5';
  const currency = String(report.labProfile?.currency || 'د.ع').trim() || 'د.ع';
  const labName = String(report.labProfile?.labName || 'مختبر التحليلات الطبية').trim();
  const labSubtitle = String(report.labProfile?.labSubtitle || '').trim();
  const labAddress = String(report.labProfile?.address || '').trim();
  const labPhone = String(report.labProfile?.phone || '').trim();
  const ownerName = String(report.labProfile?.doctorName || '').trim();
  const accent = sanitizeAccentColor(report.labProfile?.primaryColor);
  const logoSrc = sanitizeSafeLogoSrc(report.labProfile?.logoUrl);

  const docDisplay = formatDoctorDisplayName(report.doctor.name);
  const contactParts = [labAddress, labPhone].filter(Boolean);
  const generatedAtStr = formatDateTimeEnglish(report.generatedAt);

  // Paginate detailed sample rows across `.report-card` pages so WhatsApp images stay ultra-sharp
  const FIRST_PAGE_ROWS = 16;
  const NEXT_PAGE_ROWS = 26;
  const sampleChunks: Array<{ startIndex: number; rows: DoctorCommissionSampleItem[] }> = [];

  if (report.detailMode === 'detailed' && report.samples.length > 0) {
    let cursor = 0;
    while (cursor < report.samples.length) {
      const cap = cursor === 0 ? FIRST_PAGE_ROWS : NEXT_PAGE_ROWS;
      sampleChunks.push({
        startIndex: cursor,
        rows: report.samples.slice(cursor, cursor + cap),
      });
      cursor += cap;
    }
  }

  const totalPages = Math.max(1, sampleChunks.length);

  const renderPageHeader = (pageIndex: number) => `
    <header class="header">
      <div class="header-main">
        ${
          logoSrc
            ? `<div class="logo-wrap"><img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(labName)}" class="lab-logo" /></div>`
            : ''
        }
        <div class="header-text">
          <h1 class="lab-name">${escapeHtml(labName)}</h1>
          ${labSubtitle ? `<p class="lab-sub">${escapeHtml(labSubtitle)}</p>` : ''}
          ${contactParts.length > 0 ? `<p class="lab-contact">${escapeHtml(contactParts.join(' • '))}</p>` : ''}
        </div>
      </div>
      <div class="header-badges">
        <div class="report-title">${escapeHtml(report.period.shortTitleAr)}</div>
        ${
          totalPages > 1
            ? `<div class="page-pill">صفحة ${pageIndex + 1} من ${totalPages}</div>`
            : ''
        }
      </div>
    </header>
  `;

  const renderDoctorInfoAndKpis = () => `
    <section class="meta-grid" aria-label="بيانات الطبيب والفترة">
      <div class="meta-item">
        <span class="meta-label">الطبيب المحيل:</span>
        <span class="meta-value strong">${escapeHtml(docDisplay)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">نسبة العمولة المعتمدة:</span>
        <span class="meta-value accent">${escapeHtml(`${Number(report.doctor.commissionPercent || 0)}%`)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">التخصص / العيادة:</span>
        <span class="meta-value">${escapeHtml([report.doctor.specialty, report.doctor.clinic].filter(Boolean).join(' • ') || '—')}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">رقم الهاتف:</span>
        <span class="meta-value" dir="ltr">${escapeHtml(report.doctor.phone || '—')}</span>
      </div>
      <div class="meta-item span-2">
        <span class="meta-label">فترة التقرير:</span>
        <span class="meta-value strong">${escapeHtml(report.period.labelAr)}</span>
      </div>
    </section>

    <section class="kpi-grid" aria-label="ملخص النسبة والحساب">
      <div class="kpi-card">
        <div class="kpi-label">الحالات المحالة (الفترة)</div>
        <div class="kpi-value">${report.periodSummary.sampleCount.toLocaleString('en-US')}</div>
        <div class="kpi-sub">الإجمالي الكلي: ${report.allTimeSummary.sampleCount.toLocaleString('en-US')} حالة</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">صافي التحاليل (بعد الخصم)</div>
        <div class="kpi-value">${formatMoneyHtml(report.periodSummary.netRevenue, currency)}</div>
        <div class="kpi-sub">إجمالي قبل الخصم: ${formatMoneyHtml(report.periodSummary.grossTotal, currency)}</div>
      </div>
      <div class="kpi-card highlight">
        <div class="kpi-label">مستحق النسبة للفترة</div>
        <div class="kpi-value accent">${formatMoneyHtml(report.periodSummary.commissionTotal, currency)}</div>
        <div class="kpi-sub">المدفوع بالفترة: ${formatMoneyHtml(report.periodSummary.payoutTotal, currency)}</div>
      </div>
      <div class="kpi-card ${report.allTimeSummary.remainingBalance > 0 ? 'warn' : 'ok'}">
        <div class="kpi-label">الرصيد المتبقي الكلي</div>
        <div class="kpi-value ${report.allTimeSummary.remainingBalance > 0 ? 'warn-text' : 'ok-text'}">
          ${formatMoneyHtml(report.allTimeSummary.remainingBalance, currency)}
        </div>
        <div class="kpi-sub">إجمالي المصروف: ${formatMoneyHtml(report.allTimeSummary.payoutTotal, currency)}</div>
      </div>
    </section>
  `;

  const renderSamplesTable = (chunk: { startIndex: number; rows: DoctorCommissionSampleItem[] }, isLastChunk: boolean) => `
    <section class="table-section">
      <div class="section-head">
        <h2 class="section-title">تفاصيل الحالات المحالة خلال الفترة (${report.samples.length})</h2>
        <span class="section-note">تُحتسب النسبة من صافي الفاتورة بعد الخصم</span>
      </div>
      <table class="data-table">
        <colgroup>
          <col style="width: 5%;" />
          <col style="width: 9%;" />
          <col style="width: 13%;" />
          <col style="width: 20%;" />
          <col style="width: 25%;" />
          <col style="width: 14%;" />
          <col style="width: 14%;" />
        </colgroup>
        <thead>
          <tr>
            <th class="center">#</th>
            <th class="center">العينة</th>
            <th class="center">التاريخ</th>
            <th>اسم المريض</th>
            <th>التحاليل المطلوبة</th>
            <th style="text-align: left;">صافي الفاتورة</th>
            <th style="text-align: left;">نسبة الطبيب</th>
          </tr>
        </thead>
        <tbody>
          ${chunk.rows
            .map(
              (s, idx) => `
            <tr>
              <td class="num center">${chunk.startIndex + idx + 1}</td>
              <td class="num center" dir="ltr">#${s.sampleNumber}</td>
              <td class="num center" dir="ltr">${escapeHtml(formatDateOnlyEnglish(s.createdAt))}</td>
              <td class="patient-cell">${escapeHtml(s.patientName)}</td>
              <td class="tests-cell" dir="auto">${escapeHtml(s.testsSummary || `${s.testCount} فحص`)}</td>
              <td class="money">${formatMoneyHtml(s.netTotal, currency)}</td>
              <td class="money commission">${formatMoneyHtml(s.doctorCommission, currency)}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
        ${
          isLastChunk
            ? `
        <tfoot>
          <tr class="totals-row">
            <td colspan="5" style="text-align: right;">المجموع الكلي لحالات الفترة (${report.periodSummary.sampleCount} حالة)</td>
            <td class="money">${formatMoneyHtml(report.periodSummary.netRevenue, currency)}</td>
            <td class="money commission">${formatMoneyHtml(report.periodSummary.commissionTotal, currency)}</td>
          </tr>
        </tfoot>
        `
            : ''
        }
      </table>
    </section>
  `;

  const renderPayoutsAndFooter = () => `
    ${
      report.detailMode === 'summary'
        ? `
      <section class="summary-ledger">
        <h2 class="section-title">ملخص الحركة المالية للطبيب</h2>
        <table class="summary-table">
          <tbody>
            <tr>
              <th>عدد الحالات المحالة خلال الفترة</th>
              <td class="money"><span dir="ltr">${report.periodSummary.sampleCount.toLocaleString('en-US')}</span> حالة</td>
            </tr>
            <tr>
              <th>إجمالي التحاليل قبل الخصم</th>
              <td class="money">${formatMoneyHtml(report.periodSummary.grossTotal, currency)}</td>
            </tr>
            <tr>
              <th>إجمالي التخفيضات الممنوحة للمرضى</th>
              <td class="money muted">${formatMoneyHtml(report.periodSummary.discountTotal, currency)}</td>
            </tr>
            <tr>
              <th>صافي قيمة التحاليل المعتمدة للنسبة</th>
              <td class="money">${formatMoneyHtml(report.periodSummary.netRevenue, currency)}</td>
            </tr>
            <tr class="accent-row">
              <th>مستحق نسبة الطبيب خلال الفترة (${Number(report.doctor.commissionPercent || 0)}%)</th>
              <td class="money commission">${formatMoneyHtml(report.periodSummary.commissionTotal, currency)}</td>
            </tr>
            <tr>
              <th>الدفعات المسددة خلال الفترة</th>
              <td class="money ok-text">${formatMoneyHtml(report.periodSummary.payoutTotal, currency)}</td>
            </tr>
            <tr class="accent-row">
              <th>الرصيد المتبقي الكلي بذمة المختبر</th>
              <td class="money ${report.allTimeSummary.remainingBalance > 0 ? 'warn-text' : 'ok-text'}">
                ${formatMoneyHtml(report.allTimeSummary.remainingBalance, currency)}
              </td>
            </tr>
          </tbody>
        </table>
      </section>
      `
        : report.samples.length === 0
          ? `<div class="empty-box">لا توجد حالات محالة مسجّلة لهذا الطبيب خلال الفترة المحددة.</div>`
          : ''
    }

    ${
      report.payouts.length > 0
        ? `
      <section class="table-section payouts-section">
        <h2 class="section-title">سندات صرف النسبة خلال الفترة (${report.payouts.length})</h2>
        <table class="data-table compact">
          <colgroup>
            <col style="width: 12%;" />
            <col style="width: 16%;" />
            <col style="width: 14%;" />
            <col style="width: 38%;" />
            <col style="width: 20%;" />
          </colgroup>
          <thead>
            <tr>
              <th class="center">رقم السند</th>
              <th class="center">التاريخ</th>
              <th class="center">طريقة الدفع</th>
              <th>البيان / الملاحظات</th>
              <th style="text-align: left;">المبلغ المصروف</th>
            </tr>
          </thead>
          <tbody>
            ${report.payouts
              .map(
                (p) => `
              <tr>
                <td class="num center" dir="ltr">${p.voucherNumber ? `#${p.voucherNumber}` : '—'}</td>
                <td class="num center" dir="ltr">${escapeHtml(formatDateOnlyEnglish(p.createdAt))}</td>
                <td class="center">${escapeHtml(p.paymentMethod)}</td>
                <td>${escapeHtml(p.notes || p.description)}</td>
                <td class="money ok-text">${formatMoneyHtml(p.amount, currency)}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </section>
      `
        : ''
    }

    <section class="signatures">
      <div class="sig-box">
        <div>إعداد وتدقيق الإدارة المالية</div>
        <div class="sig-line">${escapeHtml(ownerName || labName)}</div>
      </div>
      <div class="sig-box">
        <div>توقيع استلام الطبيب</div>
        <div class="sig-line">${escapeHtml(docDisplay)}</div>
      </div>
    </section>

    <footer class="footer-meta">
      تاريخ إصدار التقرير: <span dir="ltr">${escapeHtml(generatedAtStr)}</span> • نظام Labryo LIMS
    </footer>
  `;

  const pagesHtml: string[] = [];
  if (sampleChunks.length === 0) {
    pagesHtml.push(`
      <section class="report-card">
        ${renderPageHeader(0)}
        ${renderDoctorInfoAndKpis()}
        ${renderPayoutsAndFooter()}
      </section>
    `);
  } else {
    sampleChunks.forEach((chunk, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === sampleChunks.length - 1;
      pagesHtml.push(`
        <section class="report-card">
          ${renderPageHeader(idx)}
          ${
            isFirst
              ? renderDoctorInfoAndKpis()
              : `<div class="continuation-bar"><span>تابع كشف حساب: <strong>${escapeHtml(docDisplay)}</strong></span><span>${escapeHtml(report.period.labelAr)}</span></div>`
          }
          ${renderSamplesTable(chunk, isLast)}
          ${isLast ? renderPayoutsAndFooter() : `<footer class="footer-meta">يتبع في الصفحة التالية (${idx + 2}/${totalPages}) • ${escapeHtml(labName)}</footer>`}
        </section>
      `);
    });
  }

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(`${report.period.shortTitleAr} - ${docDisplay}`)}</title>
  <style>
    @font-face {
      font-family: 'Cairo';
      font-style: normal;
      font-weight: 400 500;
      font-display: swap;
      src: url('/fonts/cairo-arabic-400.woff2') format('woff2');
      unicode-range: U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC;
    }
    @font-face {
      font-family: 'Cairo';
      font-style: normal;
      font-weight: 400 500;
      font-display: swap;
      src: url('/fonts/cairo-latin-400.woff2') format('woff2');
      unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
    }
    @font-face {
      font-family: 'Cairo';
      font-style: normal;
      font-weight: 600 900;
      font-display: swap;
      src: url('/fonts/cairo-arabic-700.woff2') format('woff2');
      unicode-range: U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC;
    }
    @font-face {
      font-family: 'Cairo';
      font-style: normal;
      font-weight: 600 900;
      font-display: swap;
      src: url('/fonts/cairo-latin-700.woff2') format('woff2');
      unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
    }
    @font-face {
      font-family: 'Tajawal';
      font-style: normal;
      font-weight: 400 500;
      font-display: swap;
      src: url('/fonts/tajawal-arabic-400.woff2') format('woff2');
      unicode-range: U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC;
    }
    @font-face {
      font-family: 'Tajawal';
      font-style: normal;
      font-weight: 400 500;
      font-display: swap;
      src: url('/fonts/tajawal-latin-400.woff2') format('woff2');
      unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
    }
    @font-face {
      font-family: 'Tajawal';
      font-style: normal;
      font-weight: 600 900;
      font-display: swap;
      src: url('/fonts/tajawal-arabic-700.woff2') format('woff2');
      unicode-range: U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC;
    }
    @font-face {
      font-family: 'Tajawal';
      font-style: normal;
      font-weight: 600 900;
      font-display: swap;
      src: url('/fonts/tajawal-latin-700.woff2') format('woff2');
      unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
    }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body {
      margin: 0;
      padding: 0;
      background: #f1f5f9;
      color: #0f172a;
      font-family: 'Cairo', 'Tajawal', 'Segoe UI', Tahoma, Arial, sans-serif;
      direction: rtl;
      text-align: right;
      -webkit-font-smoothing: antialiased;
      text-rendering: optimizeLegibility;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .pages-container {
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 14px;
      align-items: center;
    }
    .report-card {
      display: flex;
      flex-direction: column;
      width: 100%;
      max-width: ${isA5 ? '560px' : '794px'};
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      padding: ${isA5 ? '14px 14px 12px 14px' : '20px 22px 16px 22px'};
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
      page-break-after: always;
      break-after: page;
    }
    .report-card:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      border-bottom: 2.5px solid ${accent};
      padding-bottom: 12px;
      margin-bottom: 14px;
    }
    .header-main {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .logo-wrap {
      width: 58px;
      height: 58px;
      border-radius: 10px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      flex-shrink: 0;
      padding: 3px;
    }
    .lab-logo {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }
    .header-text { min-width: 0; }
    .lab-name {
      margin: 0;
      font-size: 19px;
      font-weight: 900;
      color: #0f172a;
      line-height: 1.2;
    }
    .lab-sub {
      margin: 3px 0 0 0;
      font-size: 12px;
      color: #334155;
      font-weight: 700;
    }
    .lab-contact {
      margin: 2px 0 0 0;
      font-size: 11px;
      color: #475569;
      font-weight: 600;
    }
    .header-badges {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 5px;
      flex-shrink: 0;
    }
    .report-title {
      padding: 5px 14px;
      border-radius: 999px;
      background: ${accent};
      color: #ffffff;
      font-size: 12.5px;
      font-weight: 800;
      white-space: nowrap;
    }
    .page-pill {
      font-size: 10.5px;
      font-weight: 800;
      color: #475569;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 999px;
      padding: 2px 9px;
    }
    .continuation-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 7px 12px;
      margin-bottom: 12px;
      font-size: 12px;
      color: #334155;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 7px 16px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 9px;
      padding: 10px 14px;
      margin-bottom: 12px;
      font-size: 12.5px;
    }
    .meta-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      border-bottom: 1px dashed #cbd5e1;
      padding-bottom: 4px;
    }
    .meta-item.span-2 {
      grid-column: 1 / -1;
      border-bottom: none;
      padding-bottom: 0;
    }
    .meta-label { color: #475569; font-weight: 700; }
    .meta-value { color: #0f172a; font-weight: 700; }
    .meta-value.strong { font-weight: 900; font-size: 13px; }
    .meta-value.accent { color: ${accent}; font-weight: 900; font-size: 13.5px; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(${isA5 ? 2 : 4}, minmax(0, 1fr));
      gap: ${isA5 ? '6px' : '8px'};
      margin-bottom: ${isA5 ? '10px' : '14px'};
    }
    .kpi-card {
      border: 1px solid #e2e8f0;
      border-radius: 9px;
      padding: 9px 10px;
      background: #ffffff;
    }
    .kpi-card.highlight {
      border-color: ${accent};
      background: #f0fdfa;
    }
    .kpi-card.warn {
      border-color: #fdba74;
      background: #fff7ed;
    }
    .kpi-card.ok {
      border-color: #86efac;
      background: #f0fdf4;
    }
    .kpi-label {
      font-size: 11px;
      font-weight: 800;
      color: #334155;
      margin-bottom: 4px;
    }
    .kpi-value {
      font-size: 15.5px;
      font-weight: 900;
      color: #0f172a;
      line-height: 1.25;
    }
    .kpi-value.accent { color: ${accent}; }
    .kpi-value.warn-text { color: #c2410c; }
    .kpi-value.ok-text { color: #15803d; }
    .kpi-sub {
      margin-top: 3px;
      font-size: 10.5px;
      color: #475569;
      font-weight: 700;
    }
    .table-section { margin-bottom: 14px; }
    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 7px;
    }
    .section-title {
      margin: 0 0 7px 0;
      font-size: 13px;
      font-weight: 900;
      color: #0f172a;
    }
    .section-head .section-title { margin-bottom: 0; }
    .section-note {
      font-size: 10.5px;
      color: #64748b;
      font-weight: 700;
    }
    table.data-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-size: ${isA5 ? '10.2px' : '11.8px'};
      border: 1px solid #cbd5e1;
    }
    table.data-table thead {
      display: table-header-group;
    }
    table.data-table thead th {
      background: #f1f5f9;
      color: #1e293b;
      font-weight: 800;
      padding: ${isA5 ? '5.5px 4px' : '7.5px 6px'};
      text-align: right;
      border-bottom: 1.5px solid #cbd5e1;
      border-left: 1px solid #cbd5e1;
      overflow-wrap: break-word;
    }
    table.data-table tbody td {
      padding: ${isA5 ? '5px 4px' : '6.5px 6px'};
      border-bottom: 1px solid #e2e8f0;
      border-left: 1px solid #e2e8f0;
      vertical-align: middle;
      overflow-wrap: break-word;
      word-break: break-word;
    }
    table.data-table tbody tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    table.data-table tbody tr:nth-child(even) {
      background: #f8fafc;
    }
    table.data-table tfoot tr.totals-row td {
      background: #f0fdfa;
      border-top: 2px solid ${accent};
      font-weight: 900;
      padding: ${isA5 ? '6.5px 4px' : '8.5px 6px'};
      font-size: ${isA5 ? '10.6px' : '12px'};
    }
    .center { text-align: center !important; }
    .num { font-variant-numeric: tabular-nums; font-weight: 700; color: #1e293b; }
    .patient-cell { font-weight: 800; color: #0f172a; line-height: 1.35; }
    .tests-cell { color: #334155; font-size: ${isA5 ? '9.5px' : '11px'}; font-weight: 600; line-height: 1.4; overflow-wrap: break-word; word-break: break-word; }
    .money {
      text-align: left !important;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .money-wrap {
      display: inline-flex;
      align-items: baseline;
      gap: 3px;
      direction: rtl;
      unicode-bidi: isolate;
      white-space: nowrap;
    }
    .money-num {
      direction: ltr;
      unicode-bidi: isolate;
      font-variant-numeric: tabular-nums;
    }
    .money-cur {
      font-size: 0.9em;
      font-weight: 700;
    }
    .money.commission { color: ${accent}; }
    .ok-text { color: #15803d; }
    .warn-text { color: #c2410c; }
    .muted { color: #64748b; }
    .summary-ledger { margin-bottom: 14px; }
    table.summary-table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid #cbd5e1;
      font-size: 12.5px;
    }
    table.summary-table th, table.summary-table td {
      padding: 9px 12px;
      border-bottom: 1px solid #e2e8f0;
    }
    table.summary-table th {
      text-align: right;
      background: #f8fafc;
      color: #334155;
      font-weight: 700;
    }
    table.summary-table tr.accent-row th,
    table.summary-table tr.accent-row td {
      background: #f0fdfa;
      font-weight: 900;
      border-top: 1.5px solid ${accent};
      border-bottom: 1.5px solid ${accent};
    }
    .empty-box {
      padding: 18px;
      text-align: center;
      background: #f8fafc;
      border: 1px dashed #cbd5e1;
      border-radius: 9px;
      color: #64748b;
      font-size: 12.5px;
      font-weight: 700;
      margin-bottom: 14px;
    }
    .signatures {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 28px;
      margin-top: 16px;
      padding-top: 10px;
      border-top: 1px dashed #cbd5e1;
    }
    .sig-box {
      text-align: center;
      font-size: 12px;
      font-weight: 800;
      color: #334155;
    }
    .sig-line {
      margin-top: 26px;
      border-top: 1px solid #64748b;
      padding-top: 4px;
      font-size: 11px;
      color: #64748b;
      font-weight: 700;
    }
    .footer-meta {
      margin-top: 12px;
      text-align: center;
      font-size: 10.5px;
      color: #64748b;
      font-weight: 600;
    }
    @page { size: ${paperSize} portrait; margin: ${isA5 ? '6mm' : '9mm'}; }
    @media print {
      html, body {
        width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
      }
      /* Block layout is mandatory in @media print because flex containers break multi-page pagination in Chromium */
      .pages-container {
        display: block !important;
        width: 100% !important;
        padding: 0 !important;
        margin: 0 !important;
        gap: 0 !important;
      }
      .report-card {
        display: block !important;
        width: 100% !important;
        max-width: none !important;
        margin: 0 !important;
        border: none !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        padding: 0 !important;
        page-break-after: always;
        break-after: page;
      }
      .report-card:last-child {
        page-break-after: auto !important;
        break-after: auto !important;
      }
      .header, .meta-grid, .kpi-grid, .signatures, .footer-meta, .totals-row {
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
    }
  </style>
</head>
<body>
  <main class="pages-container">
    ${pagesHtml.join('\n')}
  </main>
</body>
</html>`;
}
