import { formatClinicalAge } from '@lab-manager/domain';
import {
  buildReportQrPayload,
  generateRealCode128Svg,
  generateRealQrSvg,
} from './barcodeQr';
import {
  formatEnglishDateTime,
  formatEnglishNumber,
  toEnglishDigits,
} from './formatters';
import { readPosReceiptConfig, type PosReceiptConfig } from './posReceiptConfig';
import { computeSampleVerifyToken } from './verifyToken';

export interface PosReceiptTestLine {
  name: string;
  price: number;
}

export interface RenderPosThermalReceiptParams {
  config: Partial<PosReceiptConfig> | PosReceiptConfig;
  settings?: Record<string, any> | null;
  sample: {
    id: string;
    sampleNumber: number | string;
    createdAt?: string | Date | null;
    tests?: any[];
    [key: string]: any;
  };
  patient?: {
    name?: string | null;
    age?: number | string | null;
    ageYears?: number | string | null;
    ageMonths?: number | string | null;
    ageDays?: number | string | null;
    birthDate?: string | Date | null;
    gender?: string | null;
    phone?: string | null;
    [key: string]: any;
  } | null;
  tests: PosReceiptTestLine[];
  doctorName?: string | null;
  cashierName?: string | null;
  totalGross: number;
  discount: number;
  netPayable: number;
  paidAmount: number;
  remainingAmount: number;
  baseUrl?: string;
  verifyToken?: string;
  dateTimeOverride?: Date | string | null;
  cspNonce: string;
  autoprint?: boolean;
  isEmbedded?: boolean;
  isPreviewFrame?: boolean;
  isTestPrint?: boolean;
}

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeMultilineHtml(value: unknown): string {
  return escapeHtml(value).replace(/\n/g, '<br>');
}

function toSafeNonNegative(val: unknown): number {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * Renders ultra-crisp, high-contrast monochrome (#000000 on #ffffff) Arabic RTL
 * thermal POS receipt HTML for 80mm and 58mm roll printers.
 *
 * Strictly contains NO lab logo (no <img>, no emblem SVG, no base64 logo).
 */
export function renderPosThermalReceiptHtml(params: RenderPosThermalReceiptParams): string {
  const cfg = readPosReceiptConfig(params.config);
  const settings = params.settings || {};
  const sample = params.sample;
  const patient = params.patient || {};
  const tests = Array.isArray(params.tests) ? params.tests : [];

  const paperWidth = cfg.posReceiptPaperWidth;
  const paperWidthMm = paperWidth === '58mm' ? 58 : 80;
  const printableWidthMm = cfg.posReceiptPrintableWidthMm;
  const offsetXMm = cfg.posReceiptOffsetXMm;
  const topMarginMm = cfg.posReceiptTopMarginMm;
  const sidePadMm = cfg.posReceiptSidePaddingMm;
  const alignment = cfg.posReceiptAlignment;
  const feedExtraMm = cfg.posReceiptFeedExtraMm;
  const fontScale = cfg.posReceiptFontScale;
  const density = cfg.posReceiptDensity;
  const boldMode = cfg.posReceiptBoldMode;
  const barcodeSize = cfg.posReceiptBarcodeSize;
  const qrSize = cfg.posReceiptQrSize;
  const isNarrow = paperWidth === '58mm' || printableWidthMm <= 56;

  const baseFontPx = Math.round((isNarrow ? 10.5 : 12) * (fontScale / 100) * 10) / 10;
  const lineHeightVal = density === 'COMPACT' ? 1.2 : density === 'RELAXED' ? 1.52 : 1.35;
  const tableCellPadY = density === 'COMPACT' ? '1.5px' : density === 'RELAXED' ? '5px' : '3px';
  const sectionGapPx = density === 'COMPACT' ? '3px' : density === 'RELAXED' ? '7px' : '5px';
  const dividerMarginCss = density === 'COMPACT' ? '3px 0' : density === 'RELAXED' ? '7px 0' : '5px 0';
  const baseFontWeight = boldMode ? 800 : 600;
  const itemFontWeight = boldMode ? 900 : 700;
  const dividerThickness = boldMode ? '2px' : '1.5px';
  const rowBorderCss = boldMode ? '1.2px dashed #000000' : '1px dotted #000000';

  const printMarginCss =
    alignment === 'CENTER'
      ? 'margin: 0 auto !important;'
      : offsetXMm > 0
        ? `margin: 0 0 0 ${offsetXMm}mm !important;`
        : 'margin: 0 !important;';
  const embedMarginCss =
    alignment === 'CENTER'
      ? 'margin: 0 auto;'
      : offsetXMm > 0
        ? `margin: 0 0 0 ${offsetXMm}mm;`
        : 'margin: 0;';
  const offsetTransformPrintCss =
    alignment === 'CENTER'
      ? offsetXMm !== 0
        ? `transform: translateX(${offsetXMm}mm) !important;`
        : ''
      : offsetXMm < 0
        ? `transform: translateX(${offsetXMm}mm) !important;`
        : '';
  const offsetTransformEmbedCss =
    alignment === 'CENTER'
      ? offsetXMm !== 0
        ? `transform: translateX(${offsetXMm}mm);`
        : ''
      : offsetXMm < 0
        ? `transform: translateX(${offsetXMm}mm);`
        : '';

  const barcodeSvgHeightPx =
    barcodeSize === 'COMPACT'
      ? isNarrow
        ? 24
        : 28
      : barcodeSize === 'TALL'
        ? isNarrow
          ? 46
          : 56
        : isNarrow
          ? 34
          : 42;
  const barcodeCssHeightMm =
    barcodeSize === 'COMPACT'
      ? isNarrow
        ? '6.5mm'
        : '7.5mm'
      : barcodeSize === 'TALL'
        ? isNarrow
          ? '13mm'
          : '15.5mm'
        : isNarrow
          ? '9.5mm'
          : '11.5mm';
  const qrSizePx =
    qrSize === 'SMALL'
      ? isNarrow
        ? 64
        : 74
      : qrSize === 'LARGE'
        ? isNarrow
          ? 116
          : 144
        : isNarrow
          ? 92
          : 112;

  const isEmbedded = Boolean(params.isEmbedded);
  const isPreviewFrame = Boolean(params.isPreviewFrame);
  const isTestPrint = Boolean(params.isTestPrint);
  const autoprint = Boolean(params.autoprint);
  const safeNonce = escapeHtml(params.cspNonce);

  const labName = String(settings.labName || 'المختبر الطبي').trim() || 'المختبر الطبي';
  const address = toEnglishDigits(String(settings.address || '').trim());
  const phone = toEnglishDigits(String(settings.phone || settings.whatsappNumber || '').trim());
  const currency = String(settings.currency || 'د.ع').trim() || 'د.ع';

  const sampleNumberText = toEnglishDigits(
    sample.sampleNumber !== undefined && sample.sampleNumber !== null && String(sample.sampleNumber).trim() !== ''
      ? sample.sampleNumber
      : String(sample.id || '').slice(-6) || '0000'
  );
  const effectiveDate = params.dateTimeOverride ?? sample.createdAt ?? new Date();
  const dateTimeText = formatEnglishDateTime(effectiveDate);

  const patientName = String(patient.name || 'مراجع غير مسجل').trim() || 'مراجع غير مسجل';

  const ageRaw = toEnglishDigits(formatClinicalAge(patient, effectiveDate || new Date()));
  const hasAge = Boolean(ageRaw && ageRaw !== '-');
  const rawGender = String(patient.gender || '').toUpperCase().trim();
  const genderLabel =
    rawGender === 'FEMALE' || rawGender === 'F'
      ? 'أنثى'
      : rawGender === 'MALE' || rawGender === 'M'
        ? 'ذكر'
        : '';
  const ageGenderText = [hasAge ? ageRaw : '', genderLabel].filter(Boolean).join(' / ');

  const doctorName = String(params.doctorName || '').trim();
  const cashierName = String(params.cashierName || '').trim();

  const totalGross = toSafeNonNegative(params.totalGross);
  const discount = toSafeNonNegative(params.discount);
  const netPayable = toSafeNonNegative(params.netPayable);
  const paidAmount = toSafeNonNegative(params.paidAmount);
  const remainingAmount = toSafeNonNegative(params.remainingAmount);

  const safeLabName = escapeHtml(labName);
  const safeAddress = escapeHtml(address);
  const safePhone = escapeHtml(phone);
  const safeCurrency = escapeHtml(currency);
  const safeSampleNumber = escapeHtml(sampleNumberText);
  const safeDateTime = escapeHtml(dateTimeText);
  const safePatientName = escapeHtml(patientName);
  const safePatientPhone = escapeHtml(toEnglishDigits(String(patient.phone || '').trim()));
  const safeAgeGender = escapeHtml(ageGenderText);
  const safeDoctorName = escapeHtml(doctorName);
  const safeCashierName = escapeHtml(cashierName);
  const receiptTitleText = cfg.posReceiptTitle
    ? toEnglishDigits(cfg.posReceiptTitle)
    : isNarrow
      ? 'فاتورة فحوصات'
      : 'وصل استلام وفاتورة فحوصات';
  const safeReceiptTitle = escapeHtml(receiptTitleText);
  const safeHeaderNote = cfg.posReceiptHeaderNote
    ? escapeMultilineHtml(toEnglishDigits(cfg.posReceiptHeaderNote))
    : '';
  const safeFooterText = cfg.posReceiptFooterText
    ? escapeMultilineHtml(toEnglishDigits(cfg.posReceiptFooterText))
    : '';

  const showLabContact = cfg.posReceiptShowLabContact;
  const showPatientPhone = cfg.posReceiptShowPatientPhone && safePatientPhone.length > 0;
  const showTestIndex = cfg.posReceiptShowTestIndex;
  const showSignatureLine = cfg.posReceiptShowSignatureLine;
  const showBarcode = cfg.posReceiptShowBarcode;
  const showQr = cfg.posReceiptShowQr;
  const showDoctor = cfg.posReceiptShowDoctor && doctorName.length > 0;
  const showAgeGender = cfg.posReceiptShowAgeGender && ageGenderText.length > 0;
  const showCashier = cfg.posReceiptShowCashier && cashierName.length > 0;
  const showPaymentDetails = cfg.posReceiptShowPaymentDetails;
  const isTotalOnly = cfg.posReceiptPriceMode === 'TOTAL_ONLY';

  const barcodeSvg = showBarcode
    ? generateRealCode128Svg(sampleNumberText, barcodeSvgHeightPx, {
        moduleWidth: isNarrow ? 1.12 : 1.35,
        quietZoneModules: 10,
        fill: '#000000',
        centered: true,
        maxWidth: '100%',
      })
    : '';

  let qrSvg = '';
  if (showQr) {
    const verifyToken =
      typeof params.verifyToken === 'string' && params.verifyToken.trim()
        ? params.verifyToken.trim()
        : sample?.id
          ? computeSampleVerifyToken(String(sample.id), sample.createdAt)
          : '';
    const qrPayload = buildReportQrPayload({
      mode: settings.qrCodeMode,
      sample,
      patient,
      tests: Array.isArray(sample?.tests) ? sample.tests : undefined,
      settings,
      baseUrl: params.baseUrl || settings.serverBaseUrl || 'http://127.0.0.1:8080',
      verifyToken,
    });
    qrSvg = generateRealQrSvg(qrPayload, qrSizePx, '#000000');
  }

  const testsCount = tests.length;
  const testsCountStr = toEnglishDigits(testsCount);
  const rulerLabel = escapeHtml(
    `|<--- ${toEnglishDigits(printableWidthMm)}mm (${paperWidth}) --->|`
  );

  const testsSectionHtml = isTotalOnly
    ? `
      <div class="total-only-row">
        <div class="total-only-label">فحوصات مختبرية (<span class="ltr-num" dir="ltr">${escapeHtml(testsCountStr)}</span> فحص)</div>
        <div class="total-only-amount ltr-num" dir="ltr">${escapeHtml(formatEnglishNumber(netPayable))} ${safeCurrency}</div>
      </div>
    `
    : `
      <table class="tests-table">
        <thead>
          <tr>
            <th class="col-test">الفحص (<span class="ltr-num" dir="ltr">${escapeHtml(testsCountStr)}</span>)</th>
            <th class="col-price">${isNarrow ? `السعر (${safeCurrency})` : 'السعر'}</th>
          </tr>
        </thead>
        <tbody>
          ${
            tests.length > 0
              ? tests
                  .map((t, idx) => {
                    const priceNum = toSafeNonNegative(t.price);
                    const priceText =
                      priceNum > 0
                        ? isNarrow
                          ? formatEnglishNumber(priceNum)
                          : `${formatEnglishNumber(priceNum)} ${currency}`
                        : '-';
                    return `
            <tr>
              <td class="col-test">
                ${showTestIndex ? `<span class="test-idx ltr-num" dir="ltr">${escapeHtml(toEnglishDigits(idx + 1))}.</span>` : ''}
                <span class="test-name" dir="auto">${escapeHtml(toEnglishDigits(t.name))}</span>
              </td>
              <td class="col-price ltr-num" dir="ltr">${escapeHtml(priceText)}</td>
            </tr>`;
                  })
                  .join('')
              : `
            <tr>
              <td colspan="2" class="empty-tests">لا توجد فحوصات مسجلة</td>
            </tr>`
          }
        </tbody>
      </table>
    `;

  const showGrossRow = discount > 0 || !isTotalOnly;
  const paymentSectionHtml = showPaymentDetails
    ? `
      <div class="divider-solid"></div>
      <div class="payment-box">
        ${
          showGrossRow
            ? `
        <div class="pay-row">
          <span class="pay-label">المجموع:</span>
          <span class="pay-val ltr-num" dir="ltr">${escapeHtml(formatEnglishNumber(totalGross))} ${safeCurrency}</span>
        </div>`
            : ''
        }
        ${
          discount > 0
            ? `
        <div class="pay-row">
          <span class="pay-label">الخصم:</span>
          <span class="pay-val ltr-num" dir="ltr">- ${escapeHtml(formatEnglishNumber(discount))} ${safeCurrency}</span>
        </div>`
            : ''
        }
        <div class="pay-row pay-row-net">
          <span class="pay-label">الصافي:</span>
          <span class="pay-val ltr-num" dir="ltr">${escapeHtml(formatEnglishNumber(netPayable))} ${safeCurrency}</span>
        </div>
        <div class="pay-row">
          <span class="pay-label">المدفوع:</span>
          <span class="pay-val ltr-num" dir="ltr">${escapeHtml(formatEnglishNumber(paidAmount))} ${safeCurrency}</span>
        </div>
        ${
          remainingAmount > 0
            ? `
        <div class="pay-debt-highlight">
          <span class="pay-debt-label">المتبقي (دين):</span>
          <span class="pay-debt-val ltr-num" dir="ltr">${escapeHtml(formatEnglishNumber(remainingAmount))} ${safeCurrency}</span>
        </div>`
            : `
        <div class="pay-settled-badge">✓ مدفوع بالكامل</div>`
        }
      </div>
    `
    : '';

  const bodyScreenCss =
    isEmbedded && !isPreviewFrame
      ? `
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      width: 100%;
      direction: ltr;
      text-align: left;
    }
    .receipt-stage {
      display: block;
      margin: 0;
      padding: 0;
      width: 100%;
      direction: ltr;
      text-align: left;
    }
    .thermal-receipt-root {
      ${embedMarginCss}
      ${offsetTransformEmbedCss}
      border: none;
      box-shadow: none;
    }`
      : isPreviewFrame
        ? `
    html, body {
      margin: 0;
      padding: 8px 4px 12px;
      background: #e2e8f0;
      direction: ltr;
      text-align: left;
    }
    .receipt-stage {
      display: flex;
      justify-content: center;
      direction: ltr;
    }
    .thermal-receipt-root {
      margin: 0 auto;
      border: 1px dashed #475569;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.14);
    }`
        : `
    html, body {
      margin: 0;
      padding: 0;
      background: #e2e8f0;
      direction: ltr;
      text-align: left;
    }
    .receipt-stage {
      display: flex;
      justify-content: center;
      padding: 14px 8px 24px;
      direction: ltr;
    }
    .thermal-receipt-root {
      margin: 0 auto;
      border: 1px solid #94a3b8;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.14);
    }`;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>فاتورة حرارية #${safeSampleNumber} - ${safePatientName}</title>
  <style>
    @page {
      size: auto;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    html, body {
      color: #000000;
      font-family: 'Segoe UI', Tahoma, Arial, 'Noto Sans Arabic', sans-serif;
    }
    ${bodyScreenCss}

    ${
      !isEmbedded
        ? `
    .print-actions-bar {
      position: sticky;
      top: 0;
      z-index: 100;
      direction: rtl;
      text-align: right;
      background: #0f172a;
      color: #ffffff;
      padding: 9px 14px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      box-shadow: 0 3px 10px rgba(0, 0, 0, 0.2);
    }
    .actions-group {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .action-btn {
      border: 1px solid rgba(255, 255, 255, 0.25);
      background: rgba(255, 255, 255, 0.12);
      color: #ffffff;
      padding: 5px 11px;
      border-radius: 6px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
    }
    .action-btn-active {
      background: #38bdf8;
      border-color: #38bdf8;
      color: #0f172a;
    }
    .action-btn-print {
      background: #0f766e;
      border-color: #0f766e;
      color: #ffffff;
    }`
        : ''
    }

    .thermal-receipt-root {
      width: ${printableWidthMm}mm;
      max-width: ${printableWidthMm}mm;
      margin: 0 auto;
      padding: ${topMarginMm}mm ${sidePadMm}mm ${feedExtraMm}mm ${sidePadMm}mm;
      background: #ffffff;
      color: #000000;
      font-size: ${baseFontPx}px;
      line-height: ${lineHeightVal};
      font-weight: ${baseFontWeight};
      direction: rtl;
      text-align: right;
      overflow-wrap: break-word;
      word-break: break-word;
    }

    .ltr-num {
      direction: ltr;
      unicode-bidi: isolate;
      font-variant-numeric: tabular-nums;
      font-family: 'Consolas', 'Courier New', 'Segoe UI', Tahoma, monospace;
    }

    ${
      isTestPrint
        ? `
    .calibration-ruler {
      direction: ltr;
      text-align: center;
      font-family: 'Consolas', 'Courier New', monospace;
      font-size: 0.78em;
      font-weight: 900;
      letter-spacing: 0.2px;
      color: #000000;
      border-left: 2px solid #000000;
      border-right: 2px solid #000000;
      border-bottom: 1.5px solid #000000;
      padding: 2px 0 3px;
      margin-bottom: 4px;
      white-space: nowrap;
      overflow: hidden;
    }
    .test-print-banner {
      background: #000000;
      color: #ffffff;
      text-align: center;
      font-size: 0.8em;
      font-weight: 900;
      padding: 2px 4px;
      margin-bottom: 5px;
      letter-spacing: 0.2px;
    }`
        : ''
    }

    .receipt-header {
      text-align: center;
      margin-bottom: 5px;
    }
    .lab-name {
      margin: 0;
      font-size: 1.32em;
      font-weight: 900;
      line-height: 1.25;
      color: #000000;
    }
    .lab-contact-line {
      margin-top: 2px;
      font-size: 0.86em;
      font-weight: 700;
      color: #000000;
      line-height: 1.3;
    }
    .header-note-box {
      margin-top: 4px;
      padding: 3px 5px;
      border: 1px dashed #000000;
      font-size: 0.84em;
      font-weight: 800;
      text-align: center;
      color: #000000;
      line-height: 1.3;
    }

    .divider-dashed {
      border: 0;
      border-top: ${dividerThickness} dashed #000000;
      margin: ${dividerMarginCss};
    }
    .divider-solid {
      border: 0;
      border-top: ${dividerThickness} solid #000000;
      margin: ${dividerMarginCss};
    }

    .receipt-id-strip {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 4px;
      margin: 3px 0;
    }
    .receipt-doc-title {
      font-size: 0.96em;
      font-weight: 900;
      color: #000000;
    }
    .sample-num-badge {
      background: #000000;
      color: #ffffff;
      padding: 1px 6px;
      font-size: 1.02em;
      font-weight: 900;
      border-radius: 2px;
      white-space: nowrap;
    }

    .meta-block {
      display: flex;
      flex-direction: column;
      gap: 2px;
      margin: 4px 0;
      font-size: 0.9em;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 6px;
    }
    .meta-label {
      font-weight: 800;
      color: #000000;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .meta-value {
      font-weight: 700;
      color: #000000;
      text-align: left;
      min-width: 0;
    }
    .meta-patient-name {
      font-size: 1.08em;
      font-weight: 900;
    }

    .tests-table {
      width: 100%;
      border-collapse: collapse;
      margin: 3px 0;
      font-size: 0.9em;
    }
    .tests-table th {
      padding: ${tableCellPadY} 2px;
      border-bottom: ${dividerThickness} solid #000000;
      font-weight: 900;
      color: #000000;
      font-size: 0.92em;
    }
    .tests-table td {
      padding: ${tableCellPadY} 2px;
      border-bottom: ${rowBorderCss};
      vertical-align: top;
      color: #000000;
    }
    .tests-table tbody tr:last-child td {
      border-bottom: none;
    }
    .col-test {
      text-align: right;
      font-weight: ${itemFontWeight};
      padding-left: 4px;
    }
    .col-price {
      text-align: left;
      font-weight: ${boldMode ? 900 : 800};
      white-space: nowrap;
      width: 1%;
    }
    .test-idx {
      font-weight: ${boldMode ? 900 : 800};
      margin-left: 2px;
    }
    .test-name {
      font-weight: ${itemFontWeight};
    }
    .empty-tests {
      text-align: center;
      padding: 6px 2px;
      font-weight: 700;
    }

    .total-only-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      padding: 6px 5px;
      margin: 4px 0;
      border: 1.5px solid #000000;
      font-weight: 900;
      font-size: 0.96em;
    }
    .total-only-amount {
      white-space: nowrap;
      font-size: 1.05em;
    }

    .payment-box {
      display: flex;
      flex-direction: column;
      gap: 3px;
      margin: 4px 0;
      font-size: 0.94em;
    }
    .pay-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 6px;
    }
    .pay-label {
      font-weight: 800;
    }
    .pay-val {
      font-weight: 800;
      white-space: nowrap;
    }
    .pay-row-net {
      font-size: 1.12em;
      font-weight: 900;
      padding-top: 3px;
      margin-top: 2px;
      border-top: 1px dashed #000000;
    }
    .pay-row-net .pay-label,
    .pay-row-net .pay-val {
      font-weight: 900;
    }
    .pay-debt-highlight {
      margin-top: 4px;
      padding: 4px 6px;
      background: #000000;
      color: #ffffff;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      font-size: 1.04em;
      font-weight: 900;
    }
    .pay-debt-val {
      white-space: nowrap;
      font-weight: 900;
    }
    .pay-settled-badge {
      margin-top: 4px;
      padding: 3px 6px;
      border: 1.5px solid #000000;
      text-align: center;
      font-size: 0.94em;
      font-weight: 900;
      color: #000000;
    }

    .barcode-section {
      margin-top: ${sectionGapPx};
      padding-top: ${sectionGapPx};
      border-top: 1px dashed #000000;
      text-align: center;
    }
    .barcode-svg-wrap {
      width: 100%;
      display: flex;
      justify-content: center;
      align-items: center;
    }
    .barcode-svg-wrap svg {
      width: 100% !important;
      max-width: ${isNarrow ? '44mm' : '64mm'} !important;
      height: ${barcodeCssHeightMm} !important;
      display: block;
      margin: 0 auto;
    }
    .barcode-caption {
      margin-top: 2px;
      font-size: 0.84em;
      font-weight: 900;
      letter-spacing: 0.8px;
      color: #000000;
    }

    .qr-section {
      margin-top: ${sectionGapPx};
      padding-top: ${sectionGapPx};
      border-top: 1px dashed #000000;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      text-align: center;
    }
    .qr-svg-wrap {
      display: inline-flex;
      padding: 2px;
      background: #ffffff;
      border: 1px solid #000000;
    }
    .qr-caption {
      font-size: 0.8em;
      font-weight: 800;
      color: #000000;
      line-height: 1.25;
    }

    .signature-section {
      margin-top: ${sectionGapPx};
      padding-top: ${sectionGapPx};
      border-top: 1px dashed #000000;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 8px;
      font-size: 0.82em;
      font-weight: 800;
      color: #000000;
    }
    .signature-box {
      flex: 1;
      text-align: center;
    }
    .signature-line {
      height: 14px;
      border-bottom: 1px dotted #000000;
      margin-bottom: 2px;
    }

    .receipt-footer {
      margin-top: ${sectionGapPx};
      padding-top: ${sectionGapPx};
      border-top: ${dividerThickness} dashed #000000;
      text-align: center;
      font-size: 0.84em;
      font-weight: ${boldMode ? 900 : 800};
      line-height: ${lineHeightVal};
      color: #000000;
    }

    @media print {
      @page {
        size: auto;
        margin: 0;
      }
      ${!isEmbedded ? '.print-actions-bar { display: none !important; }' : ''}
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        width: 100% !important;
        direction: ltr !important;
        text-align: left !important;
      }
      .receipt-stage {
        display: block !important;
        margin: 0 !important;
        padding: 0 !important;
        width: 100% !important;
        direction: ltr !important;
        text-align: left !important;
      }
      .thermal-receipt-root {
        width: ${printableWidthMm}mm !important;
        max-width: ${printableWidthMm}mm !important;
        ${printMarginCss}
        ${offsetTransformPrintCss}
        padding: ${topMarginMm}mm ${sidePadMm}mm ${feedExtraMm}mm ${sidePadMm}mm !important;
        direction: rtl !important;
        text-align: right !important;
        border: none !important;
        box-shadow: none !important;
        background: #ffffff !important;
      }
    }
  </style>
</head>
<body>
  ${
    !isEmbedded
      ? `
  <div class="print-actions-bar">
    <div class="actions-group">
      <strong>${isTestPrint ? 'معايرة الطابعة الحرارية' : 'معاينة الفاتورة الحرارية'}</strong>
      <span class="ltr-num" dir="ltr" style="opacity:0.85;">${escapeHtml(paperWidth)} · ${escapeHtml(toEnglishDigits(printableWidthMm))}mm</span>
    </div>
    <div class="actions-group">
      <button type="button" class="action-btn ${paperWidth === '80mm' ? 'action-btn-active' : ''}" data-pos-width="80mm">80mm</button>
      <button type="button" class="action-btn ${paperWidth === '58mm' ? 'action-btn-active' : ''}" data-pos-width="58mm">58mm</button>
      <button type="button" id="labryo-pos-print-btn" class="action-btn action-btn-print">🖨️ طباعة الفاتورة</button>
    </div>
  </div>`
      : ''
  }

  <div class="receipt-stage">
    <div id="labryo-thermal-receipt-root" class="thermal-receipt-root">
      ${
        isTestPrint
          ? `
      <div class="calibration-ruler">${rulerLabel}</div>
      <div class="test-print-banner">فاتورة تجريبية للمعايرة — TEST PRINT</div>`
          : ''
      }

      <div class="receipt-header">
        <h1 class="lab-name">${safeLabName}</h1>
        ${showLabContact && safeAddress ? `<div class="lab-contact-line">${safeAddress}</div>` : ''}
        ${showLabContact && safePhone ? `<div class="lab-contact-line">هاتف: <span class="ltr-num" dir="ltr">${safePhone}</span></div>` : ''}
        ${safeHeaderNote ? `<div class="header-note-box">${safeHeaderNote}</div>` : ''}
      </div>

      <div class="divider-dashed"></div>

      <div class="receipt-id-strip">
        <span class="receipt-doc-title">${safeReceiptTitle}</span>
        <span class="sample-num-badge ltr-num" dir="ltr">#${safeSampleNumber}</span>
      </div>

      <div class="meta-block">
        <div class="meta-row">
          <span class="meta-label">التاريخ:</span>
          <span class="meta-value ltr-num" dir="ltr">${safeDateTime}</span>
        </div>
        <div class="meta-row">
          <span class="meta-label">المريض:</span>
          <span class="meta-value meta-patient-name">${safePatientName}</span>
        </div>
        ${
          showPatientPhone
            ? `
        <div class="meta-row">
          <span class="meta-label">الهاتف:</span>
          <span class="meta-value ltr-num" dir="ltr">${safePatientPhone}</span>
        </div>`
            : ''
        }
        ${
          showAgeGender
            ? `
        <div class="meta-row">
          <span class="meta-label">العمر/الجنس:</span>
          <span class="meta-value">${safeAgeGender}</span>
        </div>`
            : ''
        }
        ${
          showDoctor
            ? `
        <div class="meta-row">
          <span class="meta-label">الطبيب:</span>
          <span class="meta-value">${safeDoctorName}</span>
        </div>`
            : ''
        }
        ${
          showCashier
            ? `
        <div class="meta-row">
          <span class="meta-label">الموظف:</span>
          <span class="meta-value">${safeCashierName}</span>
        </div>`
            : ''
        }
      </div>

      <div class="divider-solid"></div>

      ${testsSectionHtml}

      ${paymentSectionHtml}

      ${
        showBarcode
          ? `
      <div class="barcode-section">
        <div class="barcode-svg-wrap">${barcodeSvg}</div>
        <div class="barcode-caption ltr-num" dir="ltr">#${safeSampleNumber}</div>
      </div>`
          : ''
      }

      ${
        showQr
          ? `
      <div class="qr-section">
        <div class="qr-svg-wrap">${qrSvg}</div>
        <div class="qr-caption">امسح الرمز لاستلام/التحقق من النتيجة</div>
      </div>`
          : ''
      }

      ${
        showSignatureLine
          ? `
      <div class="signature-section">
        <div class="signature-box">
          <div class="signature-line"></div>
          <div>توقيع المستلم</div>
        </div>
        <div class="signature-box">
          <div class="signature-line"></div>
          <div>ختم / توقيع المختبر</div>
        </div>
      </div>`
          : ''
      }

      ${
        safeFooterText
          ? `
      <div class="receipt-footer">${safeFooterText}</div>`
          : ''
      }
    </div>
  </div>

  <script nonce="${safeNonce}">
    (function() {
      var printBtn = document.getElementById('labryo-pos-print-btn');
      if (printBtn) {
        printBtn.addEventListener('click', function() {
          window.print();
        });
      }
      var widthBtns = document.querySelectorAll('[data-pos-width]');
      for (var i = 0; i < widthBtns.length; i++) {
        widthBtns[i].addEventListener('click', function(ev) {
          var targetWidth = ev.currentTarget.getAttribute('data-pos-width');
          if (!targetWidth) return;
          try {
            var nextUrl = new URL(window.location.href);
            nextUrl.searchParams.set('width', targetWidth);
            nextUrl.searchParams.delete('printableWidthMm');
            window.location.href = nextUrl.toString();
          } catch (e) {}
        });
      }
      ${
        autoprint
          ? `
      window.addEventListener('load', function() {
        var trigger = function() {
          setTimeout(function() {
            window.print();
          }, 220);
        };
        if (document.fonts && document.fonts.ready) {
          document.fonts.ready.then(trigger).catch(trigger);
        } else {
          trigger();
        }
      });`
          : ''
      }
    })();
  </script>
</body>
</html>`;
}
