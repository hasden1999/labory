import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  findDoctorSql,
  getSettingsSql,
  listCatalogTestsSql,
  lookupSampleByIdOrNumber,
} from '../../../../../lib/repos';
import { getLocalIpAddress } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';
import { toEnglishDigits, formatEnglishDate, formatEnglishDateTime, toLocalDayString, parseReportDateOverride, toDateTimeLocalInputValue } from '../../../../../lib/formatters';
import { formatClinicalAge } from '@lab-manager/domain';
import { renderEmblemSvg, generateQrSvg, escapeHtml } from '../print/PrintHeader';
import { readReceiptDisplayMode } from '../../../../../lib/printDesignExtensions';

export const dynamic = 'force-dynamic';

function numberBelow1000ToArabic(n: number): string {
  const ones = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
  const teens = [
    'عشرة',
    'أحد عشر',
    'اثنا عشر',
    'ثلاثة عشر',
    'أربعة عشر',
    'خمسة عشر',
    'ستة عشر',
    'سبعة عشر',
    'ثمانية عشر',
    'تسعة عشر',
  ];
  const tens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const hundreds = [
    '',
    'مائة',
    'مائتان',
    'ثلاثمائة',
    'أربعمائة',
    'خمسمائة',
    'ستمائة',
    'سبعمائة',
    'ثمانمائة',
    'تسعمائة',
  ];

  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h > 0) parts.push(hundreds[h]);
  if (rem > 0) {
    if (rem < 10) {
      parts.push(ones[rem]);
    } else if (rem < 20) {
      parts.push(teens[rem - 10]);
    } else {
      const o = rem % 10;
      const t = Math.floor(rem / 10);
      if (o > 0) parts.push(`${ones[o]} و${tens[t]}`);
      else parts.push(tens[t]);
    }
  }
  return parts.join(' و');
}

function formatIraqiDinarTafqeet(rawAmount: number): string {
  const n = Math.max(0, Math.round(Number(rawAmount) || 0));
  if (n === 0) return 'فقط صفر دينار عراقي لا غير';

  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1_000);
  const rest = n % 1_000;
  const parts: string[] = [];

  if (millions > 0) {
    if (millions === 1) parts.push('مليون');
    else if (millions === 2) parts.push('مليونان');
    else if (millions >= 3 && millions <= 10) parts.push(`${numberBelow1000ToArabic(millions)} ملايين`);
    else parts.push(`${numberBelow1000ToArabic(millions)} مليوناً`);
  }

  if (thousands > 0) {
    if (thousands === 1) parts.push('ألف');
    else if (thousands === 2) parts.push('ألفان');
    else if (thousands >= 3 && thousands <= 10) parts.push(`${numberBelow1000ToArabic(thousands)} آلاف`);
    else parts.push(`${numberBelow1000ToArabic(thousands)} ألفاً`);
  }

  if (rest > 0) {
    parts.push(numberBelow1000ToArabic(rest));
  }

  return `فقط ${parts.join(' و')} دينار عراقي لا غير`;
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/receipt`,
      method: 'GET',
    });
    if (!guard.ok) return guard.response;

  const cspNonce = crypto.randomBytes(16).toString('base64');
  const rawSample = await lookupSampleByIdOrNumber(params.id);

  if (!rawSample) {
    return new Response('<h2>Sample Not Found</h2>', {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  const { searchParams } = new URL(request.url);
  const autoprint = searchParams.get('autoprint') === 'true' || searchParams.get('autoprint') === '1';
  const isEmbedded = searchParams.get('embed') === '1' || searchParams.get('preview') === '1';
  const paperSizeParam = searchParams.get('paperSize')?.toUpperCase();
  const [settingsRaw, catalogTests] = await Promise.all([
    getSettingsSql(),
    listCatalogTestsSql(),
  ]);
  const settings = settingsRaw || ({} as any);

  // Default to A5 for receipts unless specified or configured
  const paperSize: 'A4' | 'A5' = (paperSizeParam === 'A4' || paperSizeParam === 'A5')
    ? paperSizeParam
    : (settings.paperSize === 'A4' ? 'A4' : 'A5');
  const isA5 = paperSize === 'A5';

  const patient = rawSample.patient || { name: 'مراجع غير مسجل', age: '-', gender: 'MALE' };
  let referringDocName = '';
  const pRefDocId = rawSample.patient?.referringDoctorId;
  if (pRefDocId) {
    referringDocName = rawSample.patient?.referringDoctor?.name || (await findDoctorSql(pRefDocId))?.name || '';
  }
  if (!referringDocName && (rawSample as any).referringDoctorName) {
    referringDocName = (rawSample as any).referringDoctorName;
  } else if (!referringDocName && (patient as any).referringDoctorName) {
    referringDocName = (patient as any).referringDoctorName;
  } else if (!referringDocName && (rawSample as any).referringDoctor?.name) {
    referringDocName = (rawSample as any).referringDoctor.name;
  } else if (!referringDocName && rawSample.doctor?.name && !rawSample.doctor.name.includes('بدون تحويل')) {
    referringDocName = rawSample.doctor.name;
  } else if (!referringDocName && rawSample.doctorId) {
    const d = await findDoctorSql(rawSample.doctorId);
    if (d && !d.name.includes('بدون تحويل')) referringDocName = d.name;
  }
  const doctorName = referringDocName || 'Self / Direct';
  const companyName = (rawSample as any).companyName || (patient as any).companyName || '';

  const safePatientName = escapeHtml(patient.name || 'مراجع');
  const safeDoctorName = escapeHtml(doctorName);
  const safeLabName = escapeHtml(settings.labName || 'المختبر الطبي');
  const safeLabSubtitle = escapeHtml(settings.labSubtitle || 'سندات الفحوصات والضمان الصحي');
  const safeAddress = escapeHtml(toEnglishDigits(settings.address || 'العراق - البصرة'));
  const safePhone = escapeHtml(toEnglishDigits(settings.phone || '07701234567'));
  const currency = escapeHtml(settings.currency || 'IQD');
  const primaryCol = settings.primaryColor || '#0284c7';

  // Financial calculations
  const totalGross = Number(rawSample.priceTotal || (rawSample as any).finalAmount || 0);
  const discount = Number(rawSample.discount || 0);
  const netPayable = Math.max(0, totalGross - discount);
  const paidAmount = Number(rawSample.paidAmount ?? netPayable);
  const tafqeetText = escapeHtml(formatIraqiDinarTafqeet(netPayable));

  const receiptDisplayMode = readReceiptDisplayMode(settings);
  const isTotalOnlyReceipt = receiptDisplayMode === 'TOTAL_ONLY';

  // Map tests for receipt table (only needed in DETAILED mode)
  const testsList = isTotalOnlyReceipt ? [] : (rawSample.tests || []).map((st: any, idx: number) => {
    const tid = st.testId || st.test?.id;
    const tcode = String(st.test?.code || st.code || '').toUpperCase().trim();
    const tname = String(st.test?.name || st.name || '').toLowerCase().trim();
    const catMatch = catalogTests.find((ct: any) =>
      (tid && ct.id === tid) ||
      (tcode && String(ct.code || '').toUpperCase().trim() === tcode) ||
      (tname && String(ct.name || '').toLowerCase().trim() === tname)
    );
    const displayName = st.test?.name || catMatch?.name || st.name || st.test?.code || `فحص #${idx + 1}`;
    const price = Number(st.priceAtTime ?? st.test?.price ?? catMatch?.price ?? 0);
    return {
      index: idx + 1,
      name: displayName,
      price,
    };
  });

  const barcodeNumber = toEnglishDigits(rawSample.sampleNumber || rawSample.id.slice(-6));
  const receiptDateOverride = parseReportDateOverride(
    searchParams.get('reportDate'),
    rawSample.createdAt
  );
  const originalSampleDateLocal = toDateTimeLocalInputValue(rawSample.createdAt);
  const dateFormatted =
    receiptDateOverride?.localDate ||
    formatEnglishDate(rawSample.createdAt).split(' ')[0] ||
    toLocalDayString();

  const rawBase = settings.serverBaseUrl?.trim();
  const baseDomain = rawBase || `http://127.0.0.1:8080`;
  const cleanBase = baseDomain.replace(/\/+$/, '');
  const verifyUrl = `${cleanBase}/verify/${rawSample.id}`;
  const qrSvg = generateQrSvg(verifyUrl, isA5 ? 68 : 80);

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="labryo-original-sample-date" content="${escapeHtml(originalSampleDateLocal)}">
  <title>وصل استلام - ${safePatientName}</title>
  <style>
    @page {
      size: ${paperSize} portrait;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    body {
      margin: 0;
      padding: 0;
      background: #f1f5f9;
      font-family: 'Segoe UI', Tahoma, Arial, -apple-system, BlinkMacSystemFont, sans-serif;
      color: #0f172a;
      direction: rtl;
      text-align: right;
      font-size: ${isA5 ? '11px' : '12px'};
      line-height: 1.4;
    }
    .print-actions-bar {
      position: sticky;
      top: 0;
      z-index: 100;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    }
    .btn {
      padding: 6px 14px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      border: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      text-decoration: none;
    }
    .btn-print {
      background: #0284c7;
      color: #ffffff;
    }
    .btn-toggle {
      background: rgba(255, 255, 255, 0.12);
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.25);
    }
    .btn-active {
      background: #38bdf8 !important;
      color: #0f172a !important;
      font-weight: 900;
    }
    .receipt-sheet {
      width: ${isA5 ? '148mm' : '210mm'};
      max-width: 100%;
      min-height: ${isA5 ? '208mm' : '295mm'};
      margin: 16px auto;
      padding: ${isA5 ? '10mm 12mm' : '14mm 16mm'};
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      box-shadow: 0 4px 15px rgba(0, 0, 0, 0.05);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-sizing: border-box;
      position: relative;
    }

    /* UniLab Style Header */
    .top-header-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
    }
    .header-col-side {
      width: 30%;
    }
    .header-col-center {
      width: 40%;
      text-align: center;
    }
    .lab-title-text {
      font-size: ${isA5 ? '16px' : '20px'};
      font-weight: 900;
      color: #0f172a;
      margin: 0;
      letter-spacing: -0.2px;
    }
    .lab-system-sub {
      font-size: ${isA5 ? '10px' : '11px'};
      font-weight: 700;
      color: #64748b;
      margin-top: 2px;
    }
    .receipt-title-badge {
      font-size: ${isA5 ? '12px' : '13px'};
      font-weight: 900;
      color: #0f172a;
    }
    .receipt-sub-en {
      font-size: ${isA5 ? '9.5px' : '10.5px'};
      font-weight: 600;
      color: #64748b;
    }

    /* Meta Table (2x2 bordered grid matching unilab) */
    .meta-box-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      border: 1.5px solid #0f172a;
      font-size: ${isA5 ? '10.5px' : '11.5px'};
    }
    .meta-box-table td {
      border: 1px solid #0f172a;
      padding: 4px 8px;
      vertical-align: middle;
    }
    .meta-label-cell {
      background: #f8fafc;
      color: #334155;
      font-weight: 700;
      width: 18%;
      text-align: left;
    }
    .meta-val-cell {
      background: #ffffff;
      color: #0f172a;
      font-weight: 800;
      width: 32%;
      text-align: right;
    }

    /* Tests & Price Table */
    .analysis-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
    }
    .analysis-table th {
      background: #cbd5e1;
      color: #0f172a;
      padding: 6px 10px;
      font-size: ${isA5 ? '11px' : '12px'};
      font-weight: 900;
      letter-spacing: 0.3px;
      border: 1px solid #94a3b8;
    }
    .analysis-table td {
      padding: 6px 10px;
      border-bottom: 1px solid #e2e8f0;
      font-size: ${isA5 ? '11px' : '12px'};
      color: #0f172a;
    }
    .test-name-cell {
      text-align: left;
      font-weight: 700;
      direction: ltr;
    }
    .test-price-cell {
      text-align: right;
      font-weight: 800;
      direction: ltr;
      white-space: nowrap;
    }

    /* Company Callout Line */
    .company-callout-row {
      margin: 18px 0 12px 0;
      text-align: right;
      padding: 6px 10px;
      font-size: ${isA5 ? '13px' : '14px'};
      font-weight: 900;
      color: #0f172a;
    }

    /* Bottom Summary & QR Layout */
    .summary-section {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      margin-top: auto;
      padding-top: 14px;
      border-top: 1.5px solid #0f172a;
    }
    .summary-left-nums {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 170px;
    }
    .sum-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: ${isA5 ? '11px' : '12px'};
    }
    .sum-label {
      font-weight: 800;
      color: #334155;
    }
    .sum-val {
      font-weight: 900;
      color: #0f172a;
      direction: ltr;
      unicode-bidi: isolate;
      font-family: monospace;
    }
    .net-pill-badge {
      background: #e2e8f0;
      color: #0f172a;
      padding: 3px 12px;
      border-radius: 999px;
      font-weight: 900;
      font-size: ${isA5 ? '12px' : '13px'};
      display: inline-block;
      direction: ltr;
      unicode-bidi: isolate;
      border: 1px solid #cbd5e1;
    }

    .summary-right-qr {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
    }
    .qr-caption {
      font-size: ${isA5 ? '9px' : '10px'};
      font-weight: 700;
      color: #64748b;
    }

    /* Footer Address & Phone */
    .receipt-footer-bar {
      margin-top: 12px;
      padding-top: 8px;
      border-top: 1px solid #cbd5e1;
      text-align: center;
      font-size: ${isA5 ? '9.5px' : '10.5px'};
      color: #334155;
      font-weight: 700;
    }

    @media print {
      .print-actions-bar {
        display: none !important;
      }
      body {
        background: transparent !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .receipt-sheet {
        margin: 0 !important;
        border: none !important;
        box-shadow: none !important;
        width: 100% !important;
        max-width: 100% !important;
        min-height: ${isA5 ? '204mm' : '291mm'} !important;
        padding: ${isA5 ? '8mm 10mm' : '12mm 14mm'} !important;
      }
    }
    ${isEmbedded ? `
      .print-actions-bar {
        display: none !important;
      }
    ` : ''}
  </style>
</head>
<body>

  <!-- Top Action Bar (Hidden in Print and Preview Embed) -->
  ${!isEmbedded ? `
  <div class="print-actions-bar">
    <div style="display: flex; align-items: center; gap: 8px;">
      <span style="font-weight: 800; font-size: 13px;">معاينة الوصل الرسمي (UniLab Standard)</span>
      <span style="background: rgba(255,255,255,0.15); padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 700;">
        ${paperSize}
      </span>
    </div>
    <div style="display: flex; align-items: center; gap: 8px;">
      <a href="?force=true&paperSize=A5" class="btn btn-toggle ${isA5 ? 'btn-active' : ''}">قياس A5</a>
      <a href="?force=true&paperSize=A4" class="btn btn-toggle ${!isA5 ? 'btn-active' : ''}">قياس A4</a>
      <button type="button" id="labryo-receipt-print-btn" class="btn btn-print">
        🖨️ طباعة الوصل
      </button>
    </div>
  </div>
  ` : ''}

  <div class="receipt-sheet">
    <div>
      <!-- 1. Header (Right: Subtitle / Center: Lab Logo / Left: Return Receipt) -->
      <div class="top-header-row">
        <div class="header-col-side" style="text-align: right;">
          <div style="font-weight: 800; font-size: ${isA5 ? '10px' : '11px'}; color: #0f172a;">
            ${safeLabSubtitle}
          </div>
        </div>
        <div class="header-col-center">
          <h1 class="lab-title-text">${safeLabName}</h1>
          <div class="lab-system-sub">Medical Laboratory System</div>
        </div>
        <div class="header-col-side" style="text-align: left;">
          <div class="receipt-title-badge">وصل استلام</div>
          <div class="receipt-sub-en">Return Receipt</div>
        </div>
      </div>

      <!-- 2. Demographics Table (2x2 bordered grid) -->
      <table class="meta-box-table">
        <tbody>
          <tr>
            <td class="meta-label-cell" dir="ltr">Name:</td>
            <td class="meta-val-cell">${safePatientName}</td>
            <td class="meta-label-cell" dir="ltr">Barcode:</td>
            <td class="meta-val-cell" dir="ltr" style="font-family: monospace; text-align: left;">${barcodeNumber}</td>
          </tr>
          <tr>
            <td class="meta-label-cell" dir="ltr">Date:</td>
            <td class="meta-val-cell" dir="ltr" style="text-align: left; font-family: monospace;">${dateFormatted}</td>
            <td class="meta-label-cell" dir="ltr">Doctor:</td>
            <td class="meta-val-cell">${safeDoctorName}</td>
          </tr>
        </tbody>
      </table>

      ${isTotalOnlyReceipt ? `
      <!-- 3. Total-Only Summary Box (No test details rendered in HTML) -->
      <div class="total-only-box" style="margin: 18px 0 14px 0; padding: 14px 16px; border: 1.5px solid #0f172a; border-radius: 8px; background: #f8fafc; display: flex; justify-content: space-between; align-items: center; gap: 12px;">
        <div>
          <div style="font-size: ${isA5 ? '12px' : '13.5px'}; font-weight: 900; color: #0f172a;">أجور الفحوصات المختبرية (صافي الكلفة)</div>
          <div style="font-size: ${isA5 ? '10px' : '11px'}; font-weight: 600; color: #475569;">Laboratory Tests Net Total</div>
        </div>
        <div class="net-pill-badge" style="font-size: ${isA5 ? '14px' : '16px'}; padding: 5px 14px;">${netPayable.toLocaleString('en-US')} ${currency}</div>
      </div>
      ` : `
      <!-- 3. Tests & Price Table -->
      <table class="analysis-table">
        <thead>
          <tr>
            <th style="width: 75%; text-align: left;" dir="ltr">ANALYSIS TYPE</th>
            <th style="width: 25%; text-align: right;" dir="ltr">PRICE</th>
          </tr>
        </thead>
        <tbody>
          ${testsList.map(t => `
            <tr>
              <td class="test-name-cell">${escapeHtml(t.name)}</td>
              <td class="test-price-cell">${t.price > 0 ? `${t.price.toLocaleString('en-US')} ${currency}` : '-'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      `}

      <!-- 4. Addressed to Company (إلى / شركة ...) -->
      <div class="company-callout-row">
        إلى / ${companyName ? escapeHtml(companyName) : 'الجهة المعنية'}
      </div>
    </div>

    <!-- 5. Bottom Financial Summary, QR Code & Footer -->
    <div>
      <div class="summary-section">
        <!-- Summary Numbers -->
        <div class="summary-left-nums">
          ${!isTotalOnlyReceipt ? `
          <div class="sum-row">
            <span class="sum-label">المجموع الكلي:</span>
            <span class="sum-val">${totalGross.toLocaleString('en-US')} ${currency}</span>
          </div>
          <div class="sum-row">
            <span class="sum-label">الخصم:</span>
            <span class="sum-val">${discount.toLocaleString('en-US')} ${currency}</span>
          </div>
          ` : ''}
          <div class="sum-row" style="margin-top: 4px;">
            <span class="sum-label">${isTotalOnlyReceipt ? 'المجموع الصافي:' : 'المبلغ بعد الخصم:'}</span>
            <span class="net-pill-badge">${netPayable.toLocaleString('en-US')} ${currency}</span>
          </div>
          <div style="margin-top: 6px; padding: 5px 8px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; font-size: ${isA5 ? '9.5px' : '10.5px'}; font-weight: 800; color: #1e293b;">
            المبلغ كتابةً: ${tafqeetText}
          </div>
        </div>

        <!-- QR Code -->
        <div class="summary-right-qr">
          ${qrSvg}
          <span class="qr-caption">امسح الرمز لإظهار النتيجة</span>
        </div>
      </div>

      <!-- Footer Address & Phone -->
      <div class="receipt-footer-bar">
        📍 ${safeAddress} • 📞 ${safePhone}
      </div>
    </div>
  </div>

  <script nonce="${cspNonce}">
    (function() {
      var btn = document.getElementById('labryo-receipt-print-btn');
      if (btn) {
        btn.addEventListener('click', function() {
          window.print();
        });
      }
      ${autoprint ? `
      window.addEventListener('load', function() {
        setTimeout(function() {
          window.print();
        }, 350);
      });
      ` : ''}
    })();
  </script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'self'; script-src 'self' 'nonce-${cspNonce}'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; object-src 'none'; base-uri 'none';`
    },
  });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر إنشاء وصل العينة حالياً', { logTag: 'SampleReceiptAPI' });
  }
}
