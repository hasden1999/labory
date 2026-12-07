import { formatTubeBarcode, resolveBarcodeLabelDimensions, type BarcodeFormatMode } from '@lab-manager/domain';
import { getSettingsSql } from '../../../../lib/repos';
import { generateRealCode128Svg } from '../../../../lib/barcodeQr';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export async function GET(request: Request) {
  try {
    const rbacGuard = await enforceApiRbac(request, { routePath: '/api/barcode/test-label', method: 'GET' });
    if (!rbacGuard.ok) return rbacGuard.response;
    const url = new URL(request.url);
  const settings = await getSettingsSql();
  const dims = resolveBarcodeLabelDimensions(settings);

  const widthMm = url.searchParams.has('widthMm')
    ? clamp(url.searchParams.get('widthMm'), 25, 110, dims.widthMm)
    : dims.widthMm;
  const heightMm = url.searchParams.has('heightMm')
    ? clamp(url.searchParams.get('heightMm'), 15, 80, dims.heightMm)
    : dims.heightMm;
  const offsetXMm = url.searchParams.has('offsetXMm')
    ? clamp(url.searchParams.get('offsetXMm'), -10, 10, Number(settings.barcodeOffsetXMm || 0))
    : clamp(settings.barcodeOffsetXMm ?? 0, -10, 10, 0);
  const offsetYMm = url.searchParams.has('offsetYMm')
    ? clamp(url.searchParams.get('offsetYMm'), -10, 10, Number(settings.barcodeOffsetYMm || 0))
    : clamp(settings.barcodeOffsetYMm ?? 0, -10, 10, 0);
  const scalePct = Math.round(
    url.searchParams.has('scale')
      ? clamp(url.searchParams.get('scale'), 65, 115, Number(settings.barcodePrintScale ?? 100))
      : clamp(settings.barcodePrintScale ?? 100, 65, 115, 100)
  );
  const scaleRatio = Math.round(scalePct) / 100;
  const format = (url.searchParams.get('format') || settings.barcodeFormat || 'SHORT_DASH') as BarcodeFormatMode;

  const isTinyHeight = heightMm <= 21;
  const isCompactWidth = widthMm <= 42;
  const isLarge = heightMm >= 34 && widthMm >= 55;
  const isMedium = !isLarge && heightMm >= 28;

  const barcodeSvgHeightPx = isLarge ? 36 : isTinyHeight ? 20 : isMedium ? 28 : 24;
  const barcodeSvgHeightMm = isLarge ? 10.2 : isTinyHeight ? 4.6 : isMedium ? 7.2 : 5.8;

  const sampleBarcode = formatTubeBarcode(1001, 1, format);
  const barcodeSvg = generateRealCode128Svg(sampleBarcode, barcodeSvgHeightPx, {
    moduleWidth: isCompactWidth ? 1.15 : 1.3,
    quietZoneModules: 10,
    maxWidth: '100%',
  });
  const safeHeight = Math.max(14, Math.round((heightMm - 0.5) * 10) / 10);
  const safeLabName = escapeHtml(settings.labName || 'Labryo LIMS');

  const basePadTop = isTinyHeight ? 0.6 : isLarge ? 1.3 : isMedium ? 1.0 : 0.85;
  const basePadBottom = isTinyHeight ? 1.8 : isLarge ? 2.8 : isMedium ? 2.4 : 2.3;
  const basePadSide = isTinyHeight ? 1.1 : isLarge ? 1.8 : isMedium ? 1.5 : 1.4;

  const maxVerticalCushion = Math.max(1.5, Math.round(heightMm * 0.14 * 100) / 100);
  const maxHorizontalCushion = Math.round((basePadSide + 2.5) * 100) / 100;

  const clampedPadY = Math.max(-maxVerticalCushion, Math.min(maxVerticalCushion, offsetYMm));
  const residualY = Math.round((offsetYMm - clampedPadY) * 100) / 100;
  const effPadTop = Math.max(0.2, Math.round((basePadTop + clampedPadY) * 100) / 100);
  const effPadBottom = Math.max(0.3, Math.round((basePadBottom - clampedPadY) * 100) / 100);

  const clampedPadX = Math.max(-maxHorizontalCushion, Math.min(maxHorizontalCushion, offsetXMm));
  const residualX = Math.round((offsetXMm - clampedPadX) * 100) / 100;
  const effPadLeft = Math.max(0.3, Math.round((basePadSide + clampedPadX) * 100) / 100);
  const effPadRight = Math.max(0.3, Math.round((basePadSide - clampedPadX) * 100) / 100);

  const stagePadding = `${effPadTop}mm ${effPadRight}mm ${effPadBottom}mm ${effPadLeft}mm`;
  const framePadding = isTinyHeight ? '0.45mm 0.8mm' : isLarge ? '1.1mm 1.5mm' : '0.55mm 1.0mm';

  const topFont = isTinyHeight ? '4.4pt' : isLarge ? '6.6pt' : isMedium ? '5.4pt' : isCompactWidth ? '4.7pt' : '5pt';
  const midFont = isTinyHeight ? '4.7pt' : isLarge ? '7.2pt' : isMedium ? '5.8pt' : isCompactWidth ? '5pt' : '5.4pt';
  const tagFont = isTinyHeight ? '4pt' : isLarge ? '5.8pt' : isMedium ? '4.8pt' : '4.3pt';
  const bcTxtFont = isTinyHeight ? '4.2pt' : isLarge ? '6.2pt' : isMedium ? '5pt' : '4.6pt';
  const botFont = isTinyHeight ? '4pt' : isLarge ? '5.6pt' : isMedium ? '4.7pt' : '4.3pt';

  const html = `<!DOCTYPE html>
<html lang="ar" dir="ltr">
<head>
  <meta charset="UTF-8">
  <title>ملصق معايرة الطابعة الحرارية (${widthMm}×${heightMm}mm)</title>
  <style>
    @page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${widthMm}mm;
      height: ${safeHeight}mm;
      min-height: 0;
      margin: 0;
      padding: 0;
      direction: ltr;
      background: #ffffff;
      color: #000000;
      font-family: Tahoma, Arial, "Segoe UI", sans-serif;
      overflow: hidden;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .label-stage {
      width: ${widthMm}mm;
      height: ${safeHeight}mm;
      padding: ${stagePadding};
      overflow: hidden;
      direction: ltr;
      page-break-inside: avoid;
      break-inside: avoid;
      page-break-after: avoid;
      break-after: avoid;
    }
    .frame {
      width: 100%;
      height: 100%;
      direction: rtl;
      border: 0.3mm dashed #000000;
      padding: ${framePadding};
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      transform: translate(${residualX}mm, ${residualY}mm) scale(${scaleRatio});
      transform-origin: top center;
      page-break-inside: avoid;
      break-inside: avoid;
      page-break-after: avoid;
      break-after: avoid;
    }
    @media print {
      @page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
      html, body {
        width: ${widthMm}mm !important;
        height: ${safeHeight}mm !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        direction: ltr !important;
        overflow: hidden !important;
      }
    }
    .top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.8mm;
      font-size: ${topFont};
      font-weight: 900;
      line-height: 1.05;
      border-bottom: 0.4px solid #000;
      padding-bottom: 0.15mm;
      min-height: 0;
      overflow: hidden;
    }
    .top-lab {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .top-meta {
      white-space: nowrap;
      flex-shrink: 0;
    }
    .mid {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.8mm;
      font-size: ${midFont};
      font-weight: 900;
      line-height: 1.05;
      min-height: 0;
      overflow: hidden;
    }
    .mid-name {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .tag {
      background: #000;
      color: #fff;
      font-size: ${tagFont};
      line-height: 1;
      padding: 0.15mm 0.7mm;
      border-radius: 0.4mm;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .bc {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      width: 100%;
      min-height: 0;
      overflow: hidden;
    }
    .bc svg { width: 100% !important; height: ${barcodeSvgHeightMm}mm !important; max-height: ${barcodeSvgHeightMm}mm !important; shape-rendering: crispEdges !important; display: block; }
    .bc-txt { font-family: monospace; font-size: ${bcTxtFont}; font-weight: 900; line-height: 1; letter-spacing: 0.6px; direction: ltr; margin-top: 0.1mm; white-space: nowrap; }
    .bot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.8mm;
      font-size: ${botFont};
      font-weight: 800;
      line-height: 1.05;
      border-top: 0.4px solid #000;
      padding-top: 0.12mm;
      direction: ltr;
      white-space: nowrap;
      min-height: 0;
      overflow: hidden;
    }
    .bot-tests {
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .bot-dims {
      flex-shrink: 0;
    }
  </style>
</head>
<body>
  <div class="label-stage">
    <div class="frame" dir="rtl">
      <div class="top">
        <span class="top-lab">${safeLabName}</span>
        <span class="top-meta" dir="ltr">#1001 [1/2]</span>
      </div>
      <div class="mid">
        <span class="mid-name">أحمد علي حسن (TEST)</span>
        <span class="tag">بنفسجي EDTA</span>
      </div>
      <div class="bc">
        ${barcodeSvg}
        <div class="bc-txt">${escapeHtml(sampleBarcode)}</div>
      </div>
      <div class="bot">
        <span class="bot-tests">CBC, HbA1c</span>
        <span class="bot-dims">${widthMm}x${heightMm}mm · ${scalePct}%</span>
      </div>
    </div>
  </div>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
    },
  });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر توليد ملصق الباركود التجريبي', { logTag: 'BarcodeTestLabelAPI' });
  }
}
