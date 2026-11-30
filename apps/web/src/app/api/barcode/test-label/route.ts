import { formatTubeBarcode, resolveBarcodeLabelDimensions, type BarcodeFormatMode } from '@lab-manager/domain';
import { getSettingsSql } from '../../../../lib/repos';
import { generateRealCode128Svg } from '../../../../lib/barcodeQr';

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
  const format = (url.searchParams.get('format') || settings.barcodeFormat || 'SHORT_DASH') as BarcodeFormatMode;

  const sampleBarcode = formatTubeBarcode(1001, 1, format);
  const barcodeSvg = generateRealCode128Svg(sampleBarcode, 26, {
    moduleWidth: 1.3,
    quietZoneModules: 10,
    maxWidth: '100%',
  });
  const safeHeight = Math.max(14, Math.round((heightMm - 0.5) * 10) / 10);
  const safeLabName = escapeHtml(settings.labName || 'Labryo LIMS');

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
      font-family: "Segoe UI", Tahoma, Arial, sans-serif;
      overflow: hidden;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .frame {
      width: ${widthMm}mm;
      height: ${safeHeight}mm;
      direction: rtl;
      border: 0.35mm dashed #000000;
      padding: 0.8mm 1.3mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      transform: translate(${offsetXMm}mm, ${offsetYMm}mm);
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
      font-size: 5.5pt;
      font-weight: 900;
      border-bottom: 0.4px solid #000;
      padding-bottom: 0.2mm;
    }
    .mid {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 6.2pt;
      font-weight: 900;
    }
    .tag {
      background: #000;
      color: #fff;
      font-size: 5pt;
      padding: 0.15mm 0.8mm;
      border-radius: 0.5mm;
    }
    .bc {
      display: flex;
      flex-direction: column;
      align-items: center;
      width: 100%;
    }
    .bc svg { width: 100% !important; height: 7mm !important; shape-rendering: crispEdges !important; }
    .bc-txt { font-family: monospace; font-size: 5.2pt; font-weight: 900; letter-spacing: 0.8px; direction: ltr; }
    .bot {
      display: flex;
      justify-content: space-between;
      font-size: 4.8pt;
      font-weight: 800;
      border-top: 0.4px solid #000;
      padding-top: 0.15mm;
      direction: ltr;
    }
  </style>
</head>
<body>
  <div class="frame" dir="rtl">
    <div class="top">
      <span>${safeLabName}</span>
      <span dir="ltr">#1001 [1/2]</span>
    </div>
    <div class="mid">
      <span>أحمد علي حسن (TEST)</span>
      <span class="tag">أنبوب بنفسجي EDTA</span>
    </div>
    <div class="bc">
      ${barcodeSvg}
      <div class="bc-txt">${escapeHtml(sampleBarcode)}</div>
    </div>
    <div class="bot">
      <span>CBC, HbA1c</span>
      <span>${widthMm}x${heightMm}mm (X:${offsetXMm} Y:${offsetYMm})</span>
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
}
