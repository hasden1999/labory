import { formatTubeBarcode, resolveBarcodeLabelDimensions, type BarcodeFormatMode } from '@lab-manager/domain';
import { getSettingsSql } from '../../../../lib/repos';
import { generateRealCode128Svg } from '../../../../lib/barcodeQr';
import {
  applyBarcodeQueryOverrides,
  formatBarcodeTubeTag,
  formatScaledBarcodePt,
  readBarcodeAdvancedConfig,
  resolveBarcodePhysicalGeometry,
} from '../../../../lib/barcodeConfig';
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
    const adv = applyBarcodeQueryOverrides(readBarcodeAdvancedConfig(settings), url.searchParams);

    const widthMm = url.searchParams.has('widthMm')
      ? clamp(url.searchParams.get('widthMm'), 20, 110, dims.widthMm)
      : dims.widthMm;
    const heightMm = url.searchParams.has('heightMm')
      ? clamp(url.searchParams.get('heightMm'), 15, 110, dims.heightMm)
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

    const geom = resolveBarcodePhysicalGeometry(widthMm, heightMm, adv.barcodeRotationDeg);
    const pageW = geom.pageWidthMm;
    const pageH = geom.pageHeightMm;
    const contentW = geom.contentWidthMm;
    const contentH = geom.contentHeightMm;

    const isTinyHeight = contentH <= 21;
    const isCompactWidth = contentW <= 42;
    const isLarge = contentH >= 34 && contentW >= 55;
    const isMedium = !isLarge && contentH >= 28;
    const isAnalyzerFirst = adv.barcodeLayoutStyle === 'ANALYZER_FIRST';
    const isLargePatient = adv.barcodeLayoutStyle === 'LARGE_PATIENT';
    const highContrast = adv.barcodeHighContrast;
    const fontScale = adv.barcodeFontScale;
    const showHumanText = adv.barcodeShowHumanText;

    const baseBarcodeHeightPx = isLarge ? 36 : isTinyHeight ? 20 : isMedium ? 28 : 24;
    const baseBarcodeHeightMm = isLarge ? 10.2 : isTinyHeight ? 4.6 : isMedium ? 7.2 : 5.8;
    const barHeightMult =
      (adv.barcodeBarHeightMode === 'TALL' ? 1.25 : adv.barcodeBarHeightMode === 'COMPACT' ? 0.8 : 1) *
      (isAnalyzerFirst ? 1.12 : 1);
    const maxSafeBarMm = Math.max(4.2, Math.round(contentH * 0.44 * 10) / 10);
    const barcodeSvgHeightPx = Math.round(baseBarcodeHeightPx * barHeightMult);
    const barcodeSvgHeightMm = Math.min(
      maxSafeBarMm,
      Math.round(baseBarcodeHeightMm * barHeightMult * 10) / 10
    );
    const quietZoneModules = adv.barcodeQuietZoneMode === 'WIDE' ? 16 : 10;

    const sampleBarcode = formatTubeBarcode(1001, 1, format);
    const barcodeSvg = generateRealCode128Svg(sampleBarcode, barcodeSvgHeightPx, {
      moduleWidth: isCompactWidth ? 1.15 : 1.3,
      quietZoneModules,
      maxWidth: '100%',
    });

    const safePageHeight = Math.max(14, Math.round((pageH - 0.5) * 10) / 10);
    const safeContentWidth = geom.isQuarterTurn
      ? Math.max(14, Math.round((contentW - 0.5) * 10) / 10)
      : contentW;
    const safeContentHeight = Math.max(14, Math.round((contentH - 0.5) * 10) / 10);
    const safeLabName = escapeHtml(settings.labName || 'Labryo LIMS');
    const tubeTagLabel = escapeHtml(
      formatBarcodeTubeTag('بنفسجي EDTA', 'EDTA', 'بنفسجي EDTA', adv.barcodeTubeTagLang)
    );

    const basePadTop = isTinyHeight ? 0.6 : isLarge ? 1.3 : isMedium ? 1.0 : 0.85;
    const basePadBottom = isTinyHeight ? 1.8 : isLarge ? 2.8 : isMedium ? 2.4 : 2.3;
    const basePadSide = isTinyHeight ? 1.1 : isLarge ? 1.8 : isMedium ? 1.5 : 1.4;

    const maxVerticalCushion = Math.max(1.5, Math.round(contentH * 0.14 * 100) / 100);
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

    const topFontBase = isTinyHeight ? 4.4 : isLarge ? 6.6 : isMedium ? 5.4 : isCompactWidth ? 4.7 : 5;
    const midFontBase =
      (isTinyHeight ? 4.7 : isLarge ? 7.2 : isMedium ? 5.8 : isCompactWidth ? 5 : 5.4) *
      (isLargePatient ? 1.22 : isAnalyzerFirst ? 0.92 : 1);
    const tagFontBase = isTinyHeight ? 4 : isLarge ? 5.8 : isMedium ? 4.8 : 4.3;
    const bcTxtFontBase = isTinyHeight ? 4.2 : isLarge ? 6.2 : isMedium ? 5 : 4.6;
    const botFontBase = isTinyHeight ? 4 : isLarge ? 5.6 : isMedium ? 4.7 : 4.3;

    const topFont = formatScaledBarcodePt(Math.round(topFontBase * 10) / 10, fontScale);
    const midFont = formatScaledBarcodePt(Math.round(midFontBase * 10) / 10, fontScale);
    const tagFont = formatScaledBarcodePt(tagFontBase, fontScale);
    const bcTxtFont = formatScaledBarcodePt(bcTxtFontBase, fontScale);
    const botFont = formatScaledBarcodePt(botFontBase, fontScale);

    const pageCssRule =
      adv.barcodeDriverMode === 'USE_DRIVER_DEFAULTS'
        ? '@page { margin: 0; }'
        : `@page { size: ${pageW}mm ${pageH}mm; margin: 0; }`;

    const borderPx = highContrast ? '0.7px' : '0.4px';
    const contrastCss = highContrast
      ? '-webkit-font-smoothing: none; text-rendering: geometricPrecision;'
      : '';

    const rotationCss =
      adv.barcodeRotationDeg === 0
        ? ''
        : adv.barcodeRotationDeg === 180
          ? `
    .rot-shell {
      width: ${pageW}mm;
      height: ${safePageHeight}mm;
      position: relative;
      overflow: hidden;
    }
    .rot-box {
      width: 100%;
      height: 100%;
      transform: rotate(180deg);
      transform-origin: center center;
    }`
          : `
    .rot-shell {
      width: ${pageW}mm;
      height: ${safePageHeight}mm;
      position: relative;
      overflow: hidden;
    }
    .rot-box {
      position: absolute;
      top: 50%;
      left: 50%;
      width: ${safeContentWidth}mm;
      height: ${safeContentHeight}mm;
      transform: translate(-50%, -50%) rotate(${adv.barcodeRotationDeg}deg);
      transform-origin: center center;
    }`;

    const dimsFooterText =
      adv.barcodeRotationDeg !== 0
        ? `${widthMm}x${heightMm}mm · ${adv.barcodeRotationDeg}° · ${scalePct}%`
        : `${widthMm}x${heightMm}mm · ${scalePct}%`;

    const midHtml = `
      <div class="mid">
        <span class="mid-name">أحمد علي حسن (TEST)</span>
        <span class="tag">${tubeTagLabel}</span>
      </div>`;
    const bcHtml = `
      <div class="bc">
        ${barcodeSvg}
        ${showHumanText ? `<div class="bc-txt">${escapeHtml(sampleBarcode)}</div>` : ''}
      </div>`;

    const stageInnerHtml = `
  <div class="label-stage">
    <div class="frame" dir="rtl">
      <div class="top">
        <span class="top-lab">${safeLabName}</span>
        <span class="top-meta" dir="ltr">#1001 [1/2]</span>
      </div>
      ${isAnalyzerFirst ? `${bcHtml}${midHtml}` : `${midHtml}${bcHtml}`}
      <div class="bot">
        <span class="bot-tests">CBC, HbA1c</span>
        <span class="bot-dims">${dimsFooterText}</span>
      </div>
    </div>
  </div>`;

    const bodyContentHtml =
      adv.barcodeRotationDeg === 0
        ? stageInnerHtml
        : `<div class="rot-shell"><div class="rot-box">${stageInnerHtml}</div></div>`;

    const html = `<!DOCTYPE html>
<html lang="ar" dir="ltr">
<head>
  <meta charset="UTF-8">
  <title>ملصق معايرة الطابعة الحرارية (${widthMm}×${heightMm}mm)</title>
  <style>
    ${pageCssRule}
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${pageW}mm;
      height: ${safePageHeight}mm;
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
      ${contrastCss}
    }
    ${rotationCss}
    .label-stage {
      width: ${adv.barcodeRotationDeg === 0 ? `${pageW}mm` : '100%'};
      height: ${adv.barcodeRotationDeg === 0 ? `${safePageHeight}mm` : '100%'};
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
      border: ${highContrast ? '0.4mm' : '0.3mm'} dashed #000000;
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
      ${pageCssRule}
      html, body {
        width: ${pageW}mm !important;
        height: ${safePageHeight}mm !important;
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
      border-bottom: ${borderPx} solid #000;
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
      ${isAnalyzerFirst ? 'padding: 0.25mm 0;' : ''}
    }
    .bc svg { width: 100% !important; height: ${barcodeSvgHeightMm}mm !important; max-height: ${barcodeSvgHeightMm}mm !important; shape-rendering: crispEdges !important; display: block; }
    .bc-txt { font-family: monospace; font-size: ${bcTxtFont}; font-weight: 900; line-height: 1; letter-spacing: 0.6px; direction: ltr; margin-top: 0.1mm; white-space: nowrap; }
    .bot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.8mm;
      font-size: ${botFont};
      font-weight: ${highContrast ? '900' : '800'};
      line-height: 1.05;
      border-top: ${borderPx} solid #000;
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
${bodyContentHtml}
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
