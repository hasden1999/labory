/**
 * PrintHeader: Handles header banner, logo positioning, and patient demographics box
 * for the printable lab reports. Owned by Agent C.
 */

import { generateRealCode128Svg, generateRealQrSvg } from '../../../../../lib/barcodeQr';
import {
  isArchitecturalTemplate,
  renderAdaptiveEmblemSvg,
} from '@lab-manager/domain';
import {
  renderArchitecturalEdgeArt,
  renderArchitecturalHeader,
} from './ArchitecturalTemplates';
import {
  expandHexColor6,
  isFullRowFlexibleSupervisorsMode,
  renderFlexibleSupervisorsHtml,
  renderSideOrnamentHtml,
  resolveEffectiveA5AppearanceSettings,
  resolveImportedAppearanceSampleIdColor,
} from '../../../../../lib/appearanceThemePack';

export function escapeHtml(str: string): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const SAFE_CSS_COLOR_NAMES = new Set([
  'transparent', 'currentcolor', 'inherit',
  'black', 'white', 'red', 'green', 'blue', 'yellow', 'cyan', 'magenta',
  'gray', 'grey', 'silver', 'maroon', 'olive', 'lime', 'aqua', 'teal',
  'navy', 'fuchsia', 'purple', 'orange', 'pink', 'brown', 'gold', 'indigo',
  'violet', 'crimson', 'coral', 'salmon', 'tomato', 'khaki', 'plum', 'orchid',
  'turquoise', 'skyblue', 'steelblue', 'royalblue', 'midnightblue', 'darkblue',
  'darkgreen', 'darkred', 'darkgray', 'darkgrey', 'lightgray', 'lightgrey',
  'slategray', 'slategrey', 'darkslategray', 'darkslategrey', 'lightslategray',
  'lightslategrey', 'dodgerblue', 'deepskyblue', 'seagreen', 'forestgreen',
  'firebrick', 'goldenrod', 'rebeccapurple', 'whitesmoke', 'ivory', 'beige',
]);

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COLOR_RE =
  /^rgba?\(\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.\d+)?%?\s*,\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.\d+)?%?\s*,\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.\d+)?%?(?:\s*,\s*(?:0|1|0?\.\d+|100%|\d{1,2}%))?\s*\)$/i;
const HSL_COLOR_RE =
  /^hsla?\(\s*\d{1,3}(?:\.\d+)?(?:deg)?\s*,\s*(?:100|\d{1,2})(?:\.\d+)?%\s*,\s*(?:100|\d{1,2})(?:\.\d+)?%(?:\s*,\s*(?:0|1|0?\.\d+|100%|\d{1,2}%))?\s*\)$/i;

/**
 * Strictly validates CSS color values before interpolating into `<style>` blocks or `style="..."`
 * attributes to prevent CSS breakout / `</style><script>` XSS injection.
 */
export function sanitizeCssColor(val: unknown, fallback = '#0f172a'): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 64) return fallback;
  if (/[<>;{}"'\\`]/.test(trimmed)) return fallback;
  if (HEX_COLOR_RE.test(trimmed)) return trimmed;
  if (RGB_COLOR_RE.test(trimmed)) return trimmed;
  if (HSL_COLOR_RE.test(trimmed)) return trimmed;
  if (SAFE_CSS_COLOR_NAMES.has(trimmed.toLowerCase())) return trimmed.toLowerCase();
  return fallback;
}

function sanitizeOptionalCssColor(val: unknown): string | undefined {
  if (typeof val !== 'string' || !val.trim()) return undefined;
  const sentinel = '__INVALID_CSS_COLOR__';
  const cleaned = sanitizeCssColor(val, sentinel);
  return cleaned === sentinel ? undefined : cleaned;
}

export function toEnglishDigits(val: any): string {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/[٠-٩]/g, d => '0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)])
    .replace(/[۰-۹]/g, d => '0123456789'['۰۱۲۳۴۵۶۷۸۹'.indexOf(d)]);
}

export function formatEnglishDate(dateInput: any): string {
  if (!dateInput) return '-';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return String(dateInput);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}`;
}

export function generateQrSvg(url: string, size = 64, fgColor = '#0f172a'): string {
  return generateRealQrSvg(url, size, sanitizeCssColor(fgColor, '#0f172a'));
}

export function renderEmblemSvg(type: string, color = 'currentColor', size = 28): string {
  if (!type || type === 'none') return '';
  const safeColor = sanitizeCssColor(color, 'currentColor');
  if (type === 'tubes') {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${safeColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M14.5 2v17.5c0 1.4-1.1 2.5-2.5 2.5s-2.5-1.1-2.5-2.5V2"></path><path d="M8.5 2h7"></path><path d="M9.5 12h5"></path><path d="M6 8v10c0 1.1.9 2 2 2"></path>
      </svg>`;
  }
  if (type === 'dna') {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${safeColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="m2 15 5.5-5.5"></path><path d="M7.5 9.5 10 12l5.5-5.5"></path><path d="M10 22a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2"></path><path d="M14 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2"></path><path d="m14 14.5 5.5-5.5"></path>
      </svg>`;
  }
  if (type === 'badge') {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${safeColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"></path><path d="m9 12 2 2 4-4"></path>
      </svg>`;
  }
  if (type === 'blood') {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${safeColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"></path>
      </svg>`;
  }
  // Default: microscope
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${safeColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M6 18h8"></path><path d="M3 22h18"></path><path d="M14 22a7 7 0 1 0-14 0"></path><path d="M9 14h2"></path><path d="M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2Z"></path><path d="M12 6V3a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v3"></path>
    </svg>`;
}

export function generateBarcodePatternSvg(
  code = `LAB-${new Date().getFullYear()}-001`,
  options?: { compact?: boolean; maxWidth?: string; lightBg?: boolean }
): string {
  const safeCode = toEnglishDigits(code).trim() || `LAB-${new Date().getFullYear()}-001`;
  const compact = Boolean(options?.compact);
  const maxWidth = options?.maxWidth || (compact ? '115px' : '155px');
  const barHeight = compact ? 20 : 26;
  const barcodeSvg = generateRealCode128Svg(safeCode, barHeight, {
    moduleWidth: compact ? 1.0 : 1.15,
    fill: '#0f172a',
    maxWidth,
  });
  const containerStyle = options?.lightBg !== false
    ? 'background: #ffffff; padding: 3px 6px; border-radius: 5px; border: 1px solid #cbd5e1;'
    : '';
  return `
    <div class="barcode-1d-block" style="display:inline-flex; flex-direction:column; align-items:center; justify-content:center; min-width: ${compact ? '86px' : '116px'}; max-width: 100%; ${containerStyle} -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
      <div style="width: 100%; max-width: ${maxWidth};">${barcodeSvg}</div>
      <div style="font-size: ${compact ? '7.5px' : '8.5px'}; font-weight: 800; letter-spacing: 0.7px; color: #0f172a; margin-top: 2px; text-align: center; font-family: monospace; line-height: 1.1; white-space: nowrap;">${escapeHtml(safeCode)}</div>
    </div>
  `;
}

export interface PrintHeaderParams {
  settings: any;
  safeLabName: string;
  safeLabSubtitle: string;
  safeAddress: string;
  safePhone: string;
  safeDocName: string;
  safeDocTitle: string;
  supervisors?: Array<{ name: string; title: string }>;
  safeLicense: string;
  isPreprinted?: boolean;
  showLabName?: boolean;
  labNameFontSize?: number;
  labNameColor?: string;
  labNameAlignment?: string;
  labNameStyle?: string;
  showLabSubtitle?: boolean;
  showContactInfo?: boolean;
  showDoctorInfo?: boolean;
  qrEnabled?: boolean;
  qrPosition?: string;
  showBarcode?: boolean;
  barcodePosition?: string;
  sampleNumber?: string | number;
  template?: string;
  headerStyle?: string;
  primaryCol?: string;
  verifyUrl?: string;
  paperSize?: 'A4' | 'A5';
}

import { HEADER_STYLE_TO_TEMPLATE_MAP, TEMPLATE_TO_HEADER_STYLE_MAP, isModernCuratedTemplate } from '@lab/domain';
export { HEADER_STYLE_TO_TEMPLATE_MAP, TEMPLATE_TO_HEADER_STYLE_MAP, isModernCuratedTemplate };

export function getA5CompactHeaderCss(): string {
  return `
    .report-card.paper-a5 .modern-header-banner,
    .report-card.paper-a5 .executive-header-banner,
    .report-card.paper-a5 .cbc-header-banner,
    .report-card.paper-a5 .multi-section-header,
    .report-card.paper-a5 .royal-classic-header,
    .report-card.paper-a5 .mono-header-banner,
    .report-card.paper-a5 .baghdad-royal-dual-header,
    .report-card.paper-a5 .aurora-flow-header,
    .report-card.paper-a5 .pediatric-header-banner,
    .report-card.paper-a5 .dynamic-wave-banner {
      margin-bottom: 8px !important;
    }
    .report-card.paper-a5 .header-border,
    .report-card.paper-a5 .indian-dual-wing-header,
    .report-card.paper-a5 .academic-hospital-header,
    .report-card.paper-a5 .mayo-executive-header,
    .report-card.paper-a5 .regal-gold-header,
    .report-card.paper-a5 .minimal-pure-header,
    .report-card.paper-a5 .bilingual-wings-header,
    .report-card.paper-a5 .glass-capsule-header {
      margin-bottom: 8px !important;
    }
    .report-card.paper-a5 .patient-meta-box {
      margin-bottom: 8px !important;
    }
    .report-card.paper-a5 .patient-meta-box td {
      padding: 2.5px 6px !important;
      font-size: 9.5px !important;
    }
  `;
}

const PLACEHOLDER_REPORT_LICENSES = new Set(['MOH-IQ-2026-8842', 'MOH-2026']);

export function sanitizeReportLicense(raw: unknown, alreadyEscaped = false): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || PLACEHOLDER_REPORT_LICENSES.has(trimmed.toUpperCase())) {
    return '';
  }
  return alreadyEscaped ? trimmed : escapeHtml(trimmed);
}

export function resolveEffectiveWatermarkConfig(settings: any, paperSize: 'A4' | 'A5' = 'A4') {
  const s = settings || {};
  const enableWatermark = s.enableWatermark === true || s.watermarkEnabled === true;
  const rawType = String(s.watermarkType || '').toUpperCase().trim();
  const explicitImage = String(s.watermarkImage || '').trim();
  const fallbackLogo = String(s.logoUrl || '').trim();
  const isImageMode = rawType === 'IMAGE' || (!rawType && Boolean(explicitImage));
  const effectiveImage = isImageMode ? (explicitImage || fallbackLogo) : '';
  const rawText = String(s.watermarkText || s.labName || 'ORIGINAL REPORT').trim();
  const rawOpacity = Number(s.watermarkOpacity);
  const opacity = Number.isFinite(rawOpacity) ? Math.max(0.03, Math.min(0.6, rawOpacity)) : 0.12;
  const rawAngle = Number(s.watermarkAngle);
  const angle = Number.isFinite(rawAngle) ? Math.max(-180, Math.min(180, rawAngle)) : -30;
  const rawSize = Number(s.watermarkSize);
  const size = Number.isFinite(rawSize) ? Math.max(16, Math.min(140, rawSize)) : 46;
  const color = sanitizeCssColor(s.watermarkColor, '#0f172a');
  const isA5 = paperSize === 'A5';
  const imageWidthPx = Math.round(size * (isA5 ? 3.4 : 4.8));
  const textFontPx = isA5 ? Math.max(22, Math.round(size * 0.65)) : size;
  return {
    enableWatermark,
    isImageMode,
    effectiveImage,
    rawText,
    opacity,
    angle,
    size,
    color,
    imageWidthPx,
    textFontPx,
  };
}

export function renderReportWatermarkLayer(settings: any, paperSize: 'A4' | 'A5' = 'A4'): string {
  const s = settings || {};
  const edgeArt = renderArchitecturalEdgeArt(s, s.reportTemplate, paperSize);
  const sideOrnament = renderSideOrnamentHtml(s, paperSize);
  const combinedEdgeArt = `${edgeArt || ''}${sideOrnament}`;
  const edgeArtHtml = combinedEdgeArt
    ? `<div class="report-edge-art-layer" aria-hidden="true">${combinedEdgeArt}</div>`
    : '';

  const cfg = resolveEffectiveWatermarkConfig(s, paperSize);
  const wmTypeUpper = String(s.watermarkType || '').toUpperCase();

  let wmHtml = '';
  if (cfg.enableWatermark && wmTypeUpper === 'EMBLEM') {
    const pCol = sanitizeCssColor(s.primaryColor, '#1d4b8f');
    const sCol = sanitizeCssColor(s.secondaryColor, '#3b82f6');
    const emblemSvg = renderAdaptiveEmblemSvg({
      emblemId: s.emblemId || 'atomic_flask',
      primaryColor: pCol,
      secondaryColor: sCol,
      emblemColorMode: 'brand',
      contextDark: false,
      monogramText: s.monogramText || 'LB',
    });
    wmHtml = `
      <div class="watermark-layer" aria-hidden="true">
        <div style="width: ${cfg.imageWidthPx}px; height: ${cfg.imageWidthPx}px; max-width: 75%; max-height: 75%; transform: rotate(${cfg.angle}deg); opacity: ${cfg.opacity};">
          ${emblemSvg}
        </div>
      </div>
    `;
  } else if (cfg.enableWatermark && cfg.isImageMode) {
    if (cfg.effectiveImage) {
      wmHtml = `
        <div class="watermark-layer watermark-layer-image" aria-hidden="true">
          <img
            class="watermark-image"
            src="${escapeHtml(cfg.effectiveImage)}"
            alt=""
            style="width: ${cfg.imageWidthPx}px; max-width: 75%; max-height: 75%; object-fit: contain; display: block; transform: rotate(${cfg.angle}deg); opacity: ${cfg.opacity}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;"
          />
        </div>
      `;
    }
  } else if (
    s.labEmblem &&
    s.labEmblem !== 'none' &&
    !cfg.enableWatermark &&
    (s.emblemPlacement === 'watermark' || s.emblemPlacement === 'both')
  ) {
    wmHtml = `
      <div class="watermark-layer" aria-hidden="true" style="opacity: 0.035; transform: translate(-50%, -50%) rotate(-25deg); position: absolute; top: 50%; left: 50%; pointer-events: none; z-index: 1;">
        ${renderEmblemSvg(s.labEmblem, '#0f172a', 360)}
      </div>
    `;
  } else if (cfg.enableWatermark) {
    wmHtml = `
      <div class="watermark-layer" aria-hidden="true">
        <div class="watermark-inner">${escapeHtml(cfg.rawText)}</div>
      </div>
    `;
  }

  return `${edgeArtHtml}${wmHtml}`;
}

export function getReportWatermarkCss(settings: any, paperSize: 'A4' | 'A5' = 'A4'): string {
  const cfg = resolveEffectiveWatermarkConfig(settings, paperSize);
  return `
    .watermark-layer {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 10;
      overflow: hidden;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    .watermark-image {
      display: block;
      object-fit: contain;
      user-select: none;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    .watermark-inner {
      transform: rotate(${cfg.angle}deg);
      font-size: ${cfg.textFontPx}px;
      font-weight: 900;
      color: ${cfg.color};
      opacity: ${cfg.opacity};
      white-space: nowrap;
      user-select: none;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    .report-card.paper-a5 .watermark-inner {
      font-size: ${Math.max(22, Math.round(cfg.size * 0.65))}px !important;
    }
    @media print {
      .watermark-layer {
        display: flex !important;
        visibility: visible !important;
        position: absolute !important;
        top: 0 !important;
        left: 0 !important;
        right: 0 !important;
        bottom: 0 !important;
        z-index: 10 !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        color-adjust: exact !important;
      }
      .watermark-image,
      .watermark-inner {
        visibility: visible !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        color-adjust: exact !important;
      }
    }
  `;
}

function parseHexColorRgb(hex: string): [number, number, number] | null {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3,4}$/i.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

function computeContrastAndDistance(
  fgHex: string,
  bgHex: string
): { ratio: number; dist: number } | null {
  const fg = parseHexColorRgb(fgHex);
  const bg = parseHexColorRgb(bgHex);
  if (!fg || !bg) return null;
  const toLin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const lFg = 0.2126 * toLin(fg[0]) + 0.7152 * toLin(fg[1]) + 0.0722 * toLin(fg[2]);
  const lBg = 0.2126 * toLin(bg[0]) + 0.7152 * toLin(bg[1]) + 0.0722 * toLin(bg[2]);
  const ratio = (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
  const dist = Math.hypot(fg[0] - bg[0], fg[1] - bg[1], fg[2] - bg[2]);
  return { ratio, dist };
}

function sanitizeHeaderHtmlForBwArrows(html: string): string {
  return html.replace(/style="([^"]*)"/gi, (_full, styleBody: string) => {
    const cleaned = styleBody.replace(
      /(^|;)\s*(background(?:-color|-image)?|color|border(?:-(?:top|right|bottom|left))?(?:-color)?)\s*:([^;]*?)\s*!important/gi,
      '$1 $2:$3'
    );
    return `style="${cleaned.trim()}"`;
  });
}

function injectLegacyCornerEmblem(html: string, cornerSvgHtml: string): string {
  if (!cornerSvgHtml || !html.trim()) return html;
  let injected = false;
  return html.replace(/<div\b([^>]*)>/i, (fullTag, attrs: string) => {
    if (injected) return fullTag;
    injected = true;
    let nextAttrs = attrs;
    if (/style="/i.test(nextAttrs)) {
      if (!/position\s*:/i.test(nextAttrs)) {
        nextAttrs = nextAttrs.replace(/style="/i, 'style="position:relative; ');
      }
    } else {
      nextAttrs += ' style="position:relative;"';
    }
    return `<div${nextAttrs}>${cornerSvgHtml}`;
  });
}

export function renderPrintHeader(params: PrintHeaderParams): string {
  let html = renderPrintHeaderCore(params);
  const rawSettings = params.settings || {};
  const isPre = Boolean(
    params.isPreprinted ||
    (rawSettings.useLetterheadBackground && rawSettings.customLetterheadUrl)
  );
  const resolvedTpl =
    (params.headerStyle && HEADER_STYLE_TO_TEMPLATE_MAP[String(params.headerStyle).toLowerCase()]) ||
    params.template ||
    rawSettings.reportTemplate ||
    'CLASSIC';
  const isArch =
    isArchitecturalTemplate(resolvedTpl) ||
    isArchitecturalTemplate(params.headerStyle || rawSettings.headerStyle);

  if (
    !isPre &&
    !isArch &&
    rawSettings.labEmblem &&
    rawSettings.labEmblem !== 'none' &&
    (rawSettings.emblemPlacement === 'header_corner' || rawSettings.emblemPlacement === 'both')
  ) {
    const isA5 = (params.paperSize || rawSettings.paperSize) === 'A5';
    const isBw = rawSettings.printColorMode === 'BW_ARROWS';
    const cornerCol = isBw
      ? '#000000'
      : sanitizeCssColor(rawSettings.headerBgColor || params.primaryCol || rawSettings.primaryColor, '#0284c7');
    const cornerHtml = `<div class="legacy-emblem-corner" aria-hidden="true" style="position:absolute; top:4px; left:6px; opacity:0.15; pointer-events:none; z-index:0; line-height:0;">${renderEmblemSvg(String(rawSettings.labEmblem), cornerCol, isA5 ? 20 : 26)}</div>`;
    html = injectLegacyCornerEmblem(html, cornerHtml);
  }

  // Independent full-width horizontal supervisors row for legacy/curated templates ONLY when
  // an explicit horizontal flexible layout (`split_edges`, `side_by_side`, `two_columns`) is enabled.
  if (!isPre && !isArch && isFullRowFlexibleSupervisorsMode(rawSettings)) {
    const explicitOwnerPlacement =
      typeof rawSettings.ownerPlacement === 'string' ? rawSettings.ownerPlacement.trim().toLowerCase() : '';
    const showDoctorFlag =
      (params.showDoctorInfo ?? true) &&
      explicitOwnerPlacement !== 'footer' &&
      explicitOwnerPlacement !== 'none';
    if (showDoctorFlag) {
      const fullRowSups: Array<{ name: string; title: string }> =
        Array.isArray(params.supervisors) && params.supervisors.length > 0
          ? params.supervisors
              .map((s) => ({ name: String(s?.name || '').trim(), title: String(s?.title || '').trim() }))
              .filter((s) => s.name || s.title)
          : Array.isArray(rawSettings.supervisors) && rawSettings.supervisors.length > 0
            ? rawSettings.supervisors
                .map((s: any) => ({
                  name: escapeHtml(String(s?.name || '').trim()),
                  title: escapeHtml(String(s?.title || '').trim()),
                }))
                .filter((s: { name: string; title: string }) => s.name || s.title)
            : params.safeDocName || params.safeDocTitle
              ? [{ name: params.safeDocName, title: params.safeDocTitle }]
              : [];
      if (fullRowSups.length > 0) {
        const isA5 = (params.paperSize || rawSettings.paperSize) === 'A5';
        const isBw = rawSettings.printColorMode === 'BW_ARROWS';
        const pCol = sanitizeCssColor(params.primaryCol || rawSettings.primaryColor, '#1e3a8a');
        const pColHex = expandHexColor6(pCol, '#1e3a8a');
        const flexRow = renderFlexibleSupervisorsHtml(fullRowSups, rawSettings, {
          paperSize: isA5 ? 'A5' : 'A4',
          nameColor: isBw ? '#000000' : pCol,
          titleColor: '#334155',
          dividerColor: isBw ? '#475569' : `${pColHex}40`,
          fullWidthRow: true,
        });
        if (flexRow) {
          html += `<div data-supervisors-fullrow="1" dir="rtl" style="width:100%; box-sizing:border-box; margin-top:-4px; margin-bottom:${isA5 ? 8 : 11}px; padding:${isA5 ? '5px 8px' : '6px 10px'}; border-bottom:1px solid ${isBw ? '#cbd5e1' : `${pColHex}28`}; position:relative; z-index:2;">${flexRow}</div>`;
        }
      }
    }
  }

  if (rawSettings.printColorMode === 'BW_ARROWS') {
    html = sanitizeHeaderHtmlForBwArrows(html);
  }
  return html;
}

function renderPrintHeaderCore(params: PrintHeaderParams): string {
  const {
    settings: rawSettings,
    safeLabName,
    safeLabSubtitle,
    safeAddress,
    safePhone,
    safeDocName,
    safeDocTitle,
    safeLicense: rawSafeLicense,
    isPreprinted = false,
    showLabName = true,
    labNameFontSize = 20,
    labNameColor: rawLabNameColor = '#0284c7',
    labNameAlignment = 'RIGHT',
    labNameStyle = 'DEFAULT',
    showLabSubtitle = true,
    showContactInfo: rawShowContactInfo = true,
    showDoctorInfo: rawShowDoctorInfo = true,
    qrEnabled = true,
    qrPosition = 'HEADER',
    template: initialTemplate = 'CLASSIC',
    headerStyle: explicitHeaderStyle,
    primaryCol: rawPrimaryCol = '#0284c7',
    verifyUrl = '',
    paperSize,
  } = params;

  const primaryCol = sanitizeCssColor(rawPrimaryCol, '#0284c7');
  const labNameColor = sanitizeCssColor(rawLabNameColor, primaryCol);
  const settings = {
    ...(rawSettings || {}),
    primaryColor: sanitizeOptionalCssColor(rawSettings?.primaryColor),
    secondaryColor: sanitizeOptionalCssColor(rawSettings?.secondaryColor),
    headerBgColor: sanitizeOptionalCssColor(rawSettings?.headerBgColor),
    headerTextColor: sanitizeOptionalCssColor(rawSettings?.headerTextColor),
    borderColor: sanitizeOptionalCssColor(rawSettings?.borderColor),
    formBgColor: sanitizeOptionalCssColor(rawSettings?.formBgColor),
    textColor: sanitizeOptionalCssColor(rawSettings?.textColor),
    watermarkColor: sanitizeOptionalCssColor(rawSettings?.watermarkColor),
    labNameColor: sanitizeOptionalCssColor(rawSettings?.labNameColor),
  };

  const safeLicense = settings?.showLabLicense === false ? '' : sanitizeReportLicense(rawSafeLicense, true);

  const isA5 = (paperSize || settings?.paperSize) === 'A5';
  const a5Eff = resolveEffectiveA5AppearanceSettings(settings, isA5 ? 'A5' : 'A4');
  const effLabFontSize = isA5
    ? a5Eff.labNameFontSize !== undefined
      ? Math.max(12, Math.round(a5Eff.labNameFontSize))
      : Math.max(13, Math.min(18, Math.round(labNameFontSize * 0.72)))
    : labNameFontSize;

  const barcodeEnabled = params.showBarcode ?? (settings?.showBarcode !== false);
  const barcodePosition = String(params.barcodePosition || settings?.barcodePosition || 'HEADER').toUpperCase();
  const resolvedSampleCode = toEnglishDigits(
    String(params.sampleNumber ?? settings?.sampleNumber ?? `LAB-${new Date().getFullYear()}-001`)
  ).trim() || `LAB-${new Date().getFullYear()}-001`;

  const rawPadY = Number(settings?.headerPaddingY ?? 12);
  const padY = Number.isFinite(rawPadY) ? Math.max(4, Math.min(36, rawPadY)) : 12;
  const effPadY = isA5
    ? a5Eff.headerPaddingY !== undefined
      ? Math.max(0, Math.min(36, Math.round(a5Eff.headerPaddingY)))
      : Math.max(4, Math.round(padY * 0.72))
    : padY;

  const renderHeaderBarcodeBadge = (compact = isA5) =>
    barcodeEnabled && barcodePosition === 'HEADER'
      ? generateBarcodePatternSvg(resolvedSampleCode, {
          compact,
          maxWidth: compact ? '108px' : '138px',
          lightBg: true,
        })
      : '';

  const style = String(explicitHeaderStyle || (initialTemplate === 'CLASSIC' ? settings?.headerStyle : '') || '').toLowerCase().trim();
  let template = initialTemplate;
  const resolvedStyle = style || TEMPLATE_TO_HEADER_STYLE_MAP[initialTemplate];
  if (resolvedStyle && HEADER_STYLE_TO_TEMPLATE_MAP[resolvedStyle]) {
    template = HEADER_STYLE_TO_TEMPLATE_MAP[resolvedStyle];
  }

  if (isPreprinted || (settings.useLetterheadBackground && settings.customLetterheadUrl)) {
    const preprintedBarcode = barcodeEnabled && barcodePosition === 'HEADER';
    const preprintedQr = qrEnabled && qrPosition === 'HEADER';
    if (!preprintedBarcode && !preprintedQr) {
      return `<div style="height: 10px; margin-bottom: 10px;"></div>`;
    }
    return `
      <div class="preprinted-codes-strip" dir="ltr" style="display: flex; justify-content: flex-end; align-items: center; gap: 10px; margin-bottom: 8px; position: relative; z-index: 2;">
        ${preprintedBarcode ? generateBarcodePatternSvg(resolvedSampleCode, { compact: isA5, maxWidth: isA5 ? '115px' : '145px', lightBg: true }) : ''}
        ${preprintedQr ? `<div style="background: #ffffff; padding: 3px; border: 1px solid #cbd5e1; border-radius: 5px; display: inline-flex; flex-direction: column; align-items: center;">${generateQrSvg(verifyUrl, isA5 ? 34 : 40)}</div>` : ''}
      </div>
    `;
  }

  // Dispatch to the 12 new Architectural Print-House headers without modifying any of the 27 legacy headers
  if (isArchitecturalTemplate(template) || isArchitecturalTemplate(resolvedStyle)) {
    const archSupervisors: Array<{ name: string; title: string }> =
      Array.isArray(params.supervisors) && params.supervisors.length > 0
        ? params.supervisors.map((x) => ({
            name: String(x?.name || '').trim(),
            title: String(x?.title || '').trim(),
          }))
        : safeDocName || safeDocTitle
          ? [{ name: safeDocName, title: safeDocTitle }]
          : [];
    return renderArchitecturalHeader({
      settings,
      safeLabName,
      safeLabSubtitle,
      safeAddress,
      safePhone,
      safeDocName,
      safeDocTitle,
      supervisors: archSupervisors,
      safeLicense,
      showLabName,
      labNameFontSize: effLabFontSize,
      labNameColor,
      labNameAlignment,
      labNameStyle,
      showLabSubtitle,
      showContactInfo: rawShowContactInfo,
      showDoctorInfo: rawShowDoctorInfo,
      qrEnabled,
      qrPosition,
      showBarcode: barcodeEnabled,
      barcodePosition,
      sampleNumber: resolvedSampleCode,
      template,
      primaryCol,
      qrSvgHtml: qrEnabled ? generateQrSvg(verifyUrl, isA5 ? 34 : 42, primaryCol) : '',
      barcodeSvgHtml: renderHeaderBarcodeBadge(isA5),
      paperSize: isA5 ? 'A5' : 'A4',
    });
  }

  // For legacy/modern 27 templates: honor explicit footer-only / hidden placement choices without altering
  // existing labs whose contactPlacement/ownerPlacement are unset, and avoid dangling empty separators.
  const explicitContactPlacement =
    typeof settings?.contactPlacement === 'string' ? settings.contactPlacement.trim().toLowerCase() : '';
  const explicitOwnerPlacement =
    typeof settings?.ownerPlacement === 'string' ? settings.ownerPlacement.trim().toLowerCase() : '';
  const hasAnyContactText = Boolean(String(safeAddress || '').trim() || String(safePhone || '').trim());
  const showContactInfo =
    rawShowContactInfo &&
    hasAnyContactText &&
    explicitContactPlacement !== 'footer' &&
    explicitContactPlacement !== 'none';
  const rawShowDoctorInfoEffective =
    rawShowDoctorInfo &&
    explicitOwnerPlacement !== 'footer' &&
    explicitOwnerPlacement !== 'none';

  const hasHeaderContent =
    (showLabName && safeLabName) ||
    showLabSubtitle ||
    showContactInfo ||
    rawShowDoctorInfoEffective ||
    (qrEnabled && qrPosition === 'HEADER') ||
    (barcodeEnabled && barcodePosition === 'HEADER');
  if (!hasHeaderContent) {
    return '';
  }

  const resolvedSupervisors: Array<{ name: string; title: string }> = (() => {
    if (Array.isArray(params.supervisors) && params.supervisors.length > 0) {
      return params.supervisors
        .map((s) => ({
          name: String(s?.name || '').trim(),
          title: String(s?.title || '').trim(),
        }))
        .filter((s) => s.name || s.title);
    }
    if (Array.isArray(settings?.supervisors) && settings.supervisors.length > 0) {
      const fromSettings = settings.supervisors
        .map((s: any) => ({
          name: escapeHtml(String(s?.name || '').trim()),
          title: escapeHtml(String(s?.title || '').trim()),
        }))
        .filter((s: { name: string; title: string }) => s.name || s.title);
      if (fromSettings.length > 0) return fromSettings;
    }
    if (safeDocName || safeDocTitle) {
      return [{ name: safeDocName, title: safeDocTitle }];
    }
    return [];
  })();

  const useFullRowLegacySups =
    rawShowDoctorInfoEffective &&
    resolvedSupervisors.length > 0 &&
    isFullRowFlexibleSupervisorsMode(settings);
  const showDoctorInfo = useFullRowLegacySups ? false : rawShowDoctorInfoEffective;

  const isMultiSup = resolvedSupervisors.length > 1;
  const useTwoColSupGrid = resolvedSupervisors.length >= 4 && !isA5;
  const supBoxMaxWidth = isMultiSup
    ? `max-width: ${useTwoColSupGrid ? '340px' : (isA5 ? '185px' : '240px')};`
    : '';

  const renderSupervisorsItems = (opts: {
    fallbackName?: string;
    fallbackTitle?: string;
    nameTag?: 'h4' | 'div';
    nameStyle: string;
    titleStyle: string;
    dividerColor?: string;
    align?: 'left' | 'right';
  }): string => {
    const {
      fallbackName = '',
      fallbackTitle = '',
      nameTag = 'div',
      nameStyle,
      titleStyle,
      dividerColor = 'rgba(148, 163, 184, 0.35)',
      align,
    } = opts;

    const hasConfiguredList = resolvedSupervisors.length > 0;
    const list = hasConfiguredList
      ? resolvedSupervisors
      : fallbackName || fallbackTitle
        ? [{ name: fallbackName, title: fallbackTitle }]
        : [];

    if (list.length === 0) return '';

    const flexibleSupHtml = renderFlexibleSupervisorsHtml(list, settings, {
      paperSize: isA5 ? 'A5' : 'A4',
      nameColor: primaryCol,
      titleColor: '#334155',
      dividerColor,
    });
    if (flexibleSupHtml) {
      return flexibleSupHtml;
    }

    if (list.length === 1) {
      const sup = list[0];
      const dispName = hasConfiguredList ? sup.name : (sup.name || fallbackName);
      const dispTitle = hasConfiguredList ? sup.title : (sup.title || fallbackTitle);
      return `
        ${dispName ? `<${nameTag} style="${nameStyle}">${dispName}</${nameTag}>` : ''}
        ${dispTitle ? `<p style="${titleStyle}">${dispTitle}</p>` : ''}
      `;
    }

    const itemsHtml = list
      .map((sup, idx) => {
        const sepStyle =
          !useTwoColSupGrid && idx > 0
            ? `border-top: 1px solid ${dividerColor}; padding-top: 3px; margin-top: 3px;`
            : '';
        const alignCss = align ? `text-align: ${align};` : '';
        return `
          <div dir="auto" style="${sepStyle} ${alignCss}">
            ${sup.name ? `<${nameTag} style="${nameStyle}">${sup.name}</${nameTag}>` : ''}
            ${sup.title ? `<p style="${titleStyle}">${sup.title}</p>` : ''}
          </div>
        `;
      })
      .join('');

    if (useTwoColSupGrid) {
      return `<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 10px;">${itemsHtml}</div>`;
    }
    return `<div style="display: flex; flex-direction: column; gap: 1px;">${itemsHtml}</div>`;
  };

  const labNameAlignStyle = labNameAlignment === 'CENTER' ? 'text-align: center;' : labNameAlignment === 'LEFT' ? 'text-align: left;' : 'text-align: right;';

  const isLogoNone = settings.logoSource === 'none';
  const isLogoLibrary = settings.logoSource === 'library';
  const hasUploadedCustomLogo = Boolean(
    !isLogoNone &&
    !isLogoLibrary &&
    settings.logoUrl && (
      (settings.logoWidthMm !== null && settings.logoWidthMm !== undefined) ||
      (settings.logoAlign !== null && settings.logoAlign !== undefined) ||
      (settings.logoOffsetXMm !== null && settings.logoOffsetXMm !== undefined) ||
      (settings.logoOffsetYMm !== null && settings.logoOffsetYMm !== undefined)
    )
  );
  const hasCustomLogo = isLogoNone ? true : hasUploadedCustomLogo;

  const rawWidthMm = Math.max(8, Math.min(80, Number(settings.logoWidthMm) || 25));
  const customWidthMm = isA5 ? Math.max(8, Math.round(rawWidthMm * 0.72)) : rawWidthMm;
  const maxSafeLogoMm = isA5 ? 44 : 80;
  const effectiveCustomWidthMm = Math.min(customWidthMm, maxSafeLogoMm);
  const customAlign: 'left' | 'center' | 'right' =
    settings.logoAlign === 'left' || settings.logoAlign === 'center' || settings.logoAlign === 'right'
      ? settings.logoAlign
      : 'right';
  const customOffX = Math.max(-25, Math.min(25, Number(settings.logoOffsetXMm) || 0));
  const customOffY = Math.max(-25, Math.min(25, Number(settings.logoOffsetYMm) || 0));

  const isCustomRight = hasUploadedCustomLogo && customAlign === 'right';
  const isCustomCenter = hasUploadedCustomLogo && customAlign === 'center';
  const isCustomLeft = hasUploadedCustomLogo && customAlign === 'left';

  const isBwArrows = rawSettings?.printColorMode === 'BW_ARROWS';
  const withLogoEmblemInline =
    settings.emblemPlacement === 'with_logo' && settings.labEmblem && settings.labEmblem !== 'none'
      ? `<span class="legacy-emblem-with-logo" style="display:inline-flex; align-items:center; margin-inline-start:4px; flex-shrink:0;">${renderEmblemSvg(String(settings.labEmblem), isBwArrows ? '#000000' : (settings.headerBgColor || primaryCol || '#0284c7'), isA5 ? 16 : 20)}</span>`
      : '';

  const renderCustomLogoBlock = () => `
    <div class="custom-logo-wrapper" data-logo-align="${customAlign}" style="display: inline-flex; align-items: center; justify-content: center; overflow: visible; vertical-align: middle; flex-shrink: 0; position: relative; z-index: 3;">
      <img class="custom-logo-img" src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="width: ${effectiveCustomWidthMm}mm; max-width: ${maxSafeLogoMm}mm; height: auto; object-fit: contain; display: block; transform: translate(${customOffX}mm, ${customOffY}mm); -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;" />
      ${withLogoEmblemInline}
    </div>
  `;

  const customCenterInlineHtml = isCustomCenter
    ? `<div class="custom-logo-center-slot" style="display: flex; align-items: center; justify-content: center; flex-shrink: 0; padding: 0 ${isA5 ? '4px' : '8px'}; overflow: visible;">${renderCustomLogoBlock()}</div>`
    : '';
  const customRightInlineHtml = isCustomRight
    ? `<div class="custom-logo-right-slot" style="display: flex; align-items: center; justify-content: center; flex-shrink: 0; overflow: visible;">${renderCustomLogoBlock()}</div>`
    : '';
  const customLeftInlineHtml = isCustomLeft
    ? `<div class="custom-logo-left-slot" style="display: flex; align-items: center; justify-content: center; flex-shrink: 0; overflow: visible;">${renderCustomLogoBlock()}</div>`
    : '';

  const hasExplicitLabNameColor =
    typeof rawSettings?.labNameColor === 'string' && Boolean(settings.labNameColor);
  const hasCustomHeaderTextColor =
    Boolean(settings.headerTextColor && settings.headerTextColor.toLowerCase() !== '#ffffff');
  const darkBgGuess =
    template === 'NAVY_GOLD_PRESTIGE' ||
    template === 'REGAL_GOLD_FRAME' ||
    template === 'EXECUTIVE' ||
    template === 'EXECUTIVE_LUXURY' ||
    template === 'SMART_DIGITAL'
      ? sanitizeCssColor(settings.headerBgColor, '#0f172a')
      : template === 'BLACK_WHITE' || template === 'MONOCHROME_LASER' || template === 'ECO_MONOCHROME'
        ? '#000000'
        : sanitizeCssColor(settings.headerBgColor || primaryCol, '#0369a1');
  const lightPaperGuess = sanitizeCssColor(settings.formBgColor, '#ffffff');

  const getLabNameStyleCss = (isDarkBg = false, fallbackColor?: string) => {
    const safeFallback = sanitizeOptionalCssColor(fallbackColor);
    let effectiveColor: string;
    if (isBwArrows) {
      effectiveColor = '#000000';
    } else if (isDarkBg) {
      const darkFallback = hasCustomHeaderTextColor
        ? sanitizeCssColor(settings.headerTextColor, '#ffffff')
        : sanitizeCssColor(safeFallback || settings.headerTextColor, '#ffffff');
      if (hasExplicitLabNameColor && settings.labNameColor) {
        const cd = computeContrastAndDistance(settings.labNameColor, darkBgGuess);
        effectiveColor = cd && cd.ratio < 1.75 && cd.dist < 120 ? darkFallback : settings.labNameColor;
      } else {
        effectiveColor = darkFallback;
      }
    } else {
      const lightFallback = sanitizeCssColor(safeFallback || settings.headerBgColor || primaryCol, '#0284c7');
      const candidate = sanitizeCssColor(settings.labNameColor || labNameColor || lightFallback, '#0284c7');
      const cd = computeContrastAndDistance(candidate, lightPaperGuess);
      effectiveColor = cd && cd.ratio < 1.5 ? lightFallback : candidate;
    }
    const safeSecColor = sanitizeCssColor(settings.secondaryColor, effectiveColor);

    let css = `--lab-brand-heading: 1; font-size: ${effLabFontSize}px; color: ${effectiveColor} !important; line-height: 1.25;`;
    if (labNameStyle === 'BOLD') {
      css += ` font-weight: 950 !important; display: inline-block; letter-spacing: -0.3px; ${isDarkBg ? 'text-shadow: 0 2px 4px rgba(0,0,0,0.45); border-bottom: 2.5px solid rgba(255,255,255,0.85);' : `text-shadow: 0 1px 2px rgba(0,0,0,0.15); border-bottom: 2.5px solid ${safeSecColor};`} padding-bottom: 2px;`;
    } else if (labNameStyle === 'MODERN_BADGE') {
      css += ` font-weight: 900 !important; display: inline-block; background: ${isDarkBg ? 'rgba(255, 255, 255, 0.22)' : `${effectiveColor}18`} !important; border: ${isDarkBg ? '1.5px solid rgba(255, 255, 255, 0.45)' : `1.5px solid ${effectiveColor}45`} !important; padding: 3px 12px; border-radius: 8px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;`;
    } else if (labNameStyle === 'ELEGANT_BORDER') {
      css += ` font-weight: 900 !important; display: inline-block; border: ${isDarkBg ? '2px double #ffffff' : `2px solid ${effectiveColor}`} !important; outline: ${isDarkBg ? '1px solid rgba(255,255,255,0.5)' : `1px solid ${safeSecColor}`}; outline-offset: 2px; background: ${isDarkBg ? 'rgba(0, 0, 0, 0.18)' : `${effectiveColor}08`} !important; padding: 3px 12px; border-radius: 4px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;`;
    } else {
      css += ` font-weight: 800 !important;`;
    }
    return css;
  };

  // Shared helpers for the 8 modern curated designs (aligned 1:1 with PaperDesignerV2 preview)
  const pCol = settings.headerBgColor || primaryCol || '#0369a1';
  const sCol = settings.secondaryColor || '#06b6d4';
  const tCol = settings.headerTextColor || '#ffffff';
  const bCol = settings.borderColor || '#cbd5e1';
  const qrSzModern = isA5 ? 36 : 42;
  const logoSzModern = isA5 ? 32 : 40;
  const titleSzModern = `${isA5 ? 14.5 : Math.max(18, effLabFontSize)}px`;
  const subSzModern = `${isA5 ? 9 : 10.5}px`;
  const metaSzModern = `${isA5 ? 8.5 : 9.5}px`;

  const safeLabNameEn =
    settings?.showLabNameEn !== false ? escapeHtml(String(settings?.labNameEn || '').trim()) : '';
  const safeTagline =
    settings?.showTagline !== false ? escapeHtml(String(settings?.labTagline || '').trim()) : '';
  const safeAccreditation = escapeHtml(String(settings?.accreditationBadge || '').trim());

  const renderExtraIdentityLines = (isDark: boolean, accentCol = pCol) => {
    if (!safeLabNameEn && !safeTagline && !safeAccreditation) return '';
    const enHtml = safeLabNameEn
      ? `<div class="lab-name-en-line" dir="ltr" style="font-size:${isA5 ? '8.8px' : '10.2px'}; font-weight:800; letter-spacing:0.7px; color:${isDark ? 'rgba(255,255,255,0.92)' : accentCol}; margin-top:1px; font-family:Arial,sans-serif;">${safeLabNameEn}</div>`
      : '';
    const chips: string[] = [];
    if (safeTagline) {
      chips.push(
        `<span class="lab-tagline-chip" dir="auto" style="font-size:${isA5 ? '7.8px' : '8.8px'}; font-weight:700; color:${isDark ? 'rgba(255,255,255,0.9)' : '#475569'};">${safeTagline}</span>`
      );
    }
    if (safeAccreditation) {
      chips.push(
        `<span class="lab-accreditation-badge" dir="auto" style="display:inline-block; font-size:${isA5 ? '7.4px' : '8.2px'}; font-weight:800; letter-spacing:0.35px; color:${isDark ? '#ffffff' : accentCol}; background:${isDark ? 'rgba(255,255,255,0.2)' : `${accentCol}14`}; border:1px solid ${isDark ? 'rgba(255,255,255,0.42)' : `${accentCol}38`}; padding:1px 6px; border-radius:999px;">${safeAccreditation}</span>`
      );
    }
    const rowHtml =
      chips.length > 0
        ? `<div style="display:inline-flex; flex-wrap:wrap; align-items:center; gap:4px 8px; margin-top:2px;">${chips.join('')}</div>`
        : '';
    return `${enHtml}${rowHtml}`;
  };

  const renderModernLogo = (strokeColor: string, sz = logoSzModern, bgFill = 'rgba(255,255,255,0.16)') => {
    if (isLogoNone) return '';
    if (!isLogoLibrary && (hasUploadedCustomLogo || settings.logoUrl)) {
      return `<span style="display:inline-flex; align-items:center; gap:4px;"><img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height:${sz}px; max-width:${Math.round(sz * 2.2)}px; object-fit:contain; display:block;" />${withLogoEmblemInline}</span>`;
    }
    const withLogoBadge =
      settings.emblemPlacement === 'with_logo' && settings.labEmblem && settings.labEmblem !== 'none'
        ? `<span class="legacy-emblem-with-logo" style="display:inline-flex; align-items:center; margin-inline-start:3px;">${renderEmblemSvg(String(settings.labEmblem), isBwArrows ? '#000000' : strokeColor, Math.max(12, Math.round(sz * 0.45)))}</span>`
        : '';
    if (isLogoLibrary || settings.emblemId) {
      const isLightStroke = /^#f{3,6}$/i.test(String(strokeColor).trim()) || strokeColor.toLowerCase() === '#fbbf24';
      const frame = settings.logoFrame && settings.logoFrame !== 'auto' ? settings.logoFrame : 'none';
      const frameCss =
        frame === 'white_badge'
          ? `background:#ffffff; border:1px solid ${pCol}35; border-radius:8px; padding:2px;`
          : frame === 'circle'
            ? `background:#ffffff; border:1.5px solid ${pCol}; border-radius:50%; padding:2px;`
            : frame === 'frosted'
              ? `background:rgba(255,255,255,0.18); border:1px solid rgba(255,255,255,0.4); border-radius:8px; padding:2px;`
              : bgFill && bgFill !== 'transparent'
                ? `background:${bgFill}; border-radius:9px; padding:2px;`
                : '';
      const innerDark = frame === 'white_badge' || frame === 'circle' ? false : isLightStroke;
      return `<span style="display:inline-flex; align-items:center; justify-content:center;"><span style="width:${sz}px; height:${sz}px; display:inline-flex; align-items:center; justify-content:center; ${frameCss}">${renderAdaptiveEmblemSvg({
        emblemId: settings.emblemId || 'atomic_flask',
        primaryColor: isBwArrows ? '#000000' : pCol,
        secondaryColor: isBwArrows ? '#000000' : sCol,
        emblemColorMode: isBwArrows ? 'mono' : (settings.emblemColorMode || 'auto'),
        contextDark: innerDark,
        monogramText: settings.monogramText || 'LB',
      })}</span>${withLogoBadge}</span>`;
    }
    return `<span style="display:inline-flex; align-items:center;">
      <svg width="${sz}" height="${sz}" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="1" y="1" width="38" height="38" rx="9" fill="${bgFill}"/>
        <path d="M16 10.5h8M18 10.5v6.5l-5.5 9.2A2.2 2.2 0 0 0 14.4 29.5h11.2a2.2 2.2 0 0 0 1.9-3.3L22 17v-6.5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M14.8 24h10.4" stroke="${strokeColor}" stroke-width="1.6" stroke-linecap="round"/>
        <circle cx="19" cy="26.6" r="1.2" fill="${strokeColor}"/>
        <circle cx="22.6" cy="26.1" r="1" fill="${strokeColor}"/>
      </svg>${withLogoBadge}</span>`;
  };

  const renderModernSupervisorsBlock = (opts: { nameColor: string; titleColor: string; licenseColor: string; bgCss: string; borderCss: string }) => {
    if (!showDoctorInfo && !safeLicense) return '';
    return `
      <div style="background:${opts.bgCss}; border:${opts.borderCss}; border-radius:9px; padding:${isA5 ? '5px 9px' : '7px 12px'}; text-align:right; ${supBoxMaxWidth}" dir="rtl">
        ${showDoctorInfo ? renderSupervisorsItems({
          nameTag: 'div',
          nameStyle: `font-size:${isA5 ? '9.5px' : '11px'}; font-weight:800; color:${opts.nameColor}; margin:0; line-height:1.25;`,
          titleStyle: `font-size:${isA5 ? '8px' : '9px'}; color:${opts.titleColor}; margin:1px 0 0 0;`,
          dividerColor: 'rgba(148,163,184,0.3)',
          align: 'right',
        }) : ''}
        ${safeLicense ? `<div style="font-size:8px; color:${opts.licenseColor}; margin-top:2px;">${safeLicense}</div>` : ''}
      </div>
    `;
  };

  const leftGroupFlexCss = isCustomCenter && !isA5 ? 'flex:1; min-width:0; justify-content:flex-start;' : 'flex-shrink:0;';
  const ltrRightGroupFlexCss = isCustomCenter && !isA5 ? 'flex:1; min-width:0; justify-content:flex-end;' : 'flex-shrink:0;';

  // Design 1: Layered Modern Wave (prism_wave)
  if (template === 'PRISM_WAVE') {
    return `
      <div class="modern-header-banner" dir="rtl" style="position:relative; border-radius:10px; overflow:visible; background:linear-gradient(125deg, ${pCol} 0%, ${sCol} 55%, #06b6d4 100%) !important; color:${tCol}; padding:${effPadY}px ${isA5 ? 14 : 18}px ${effPadY + (isA5 ? 8 : 10)}px; margin-bottom:${isA5 ? '10px' : '14px'}; box-shadow:0 6px 14px -6px ${pCol}55; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="position:absolute; inset:0; border-radius:inherit; overflow:hidden; pointer-events:none; z-index:0;">
          <svg viewBox="0 0 1200 100" preserveAspectRatio="none" style="position:absolute; bottom:-1px; left:0; width:100%; height:${isA5 ? '16px' : '22px'}; pointer-events:none;">
            <path d="M0,40 C260,95 480,-5 820,55 C1010,88 1120,25 1200,45 L1200,100 L0,100 Z" fill="rgba(255,255,255,0.22)"/>
            <path d="M0,62 C310,18 650,95 1200,32 L1200,100 L0,100 Z" fill="#ffffff"/>
          </svg>
        </div>
        <div style="position:relative; z-index:2; display:flex; justify-content:space-between; align-items:center; gap:12px;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0; text-align:right;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern + 6}px; min-height:${logoSzModern + 6}px; border-radius:11px; background:rgba(255,255,255,0.22); border:1.5px solid rgba(255,255,255,0.45); display:flex; align-items:center; justify-content:center; padding:3px; flex-shrink:0;">${renderModernLogo('#ffffff', logoSzModern, 'transparent')}</div>` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(true, tCol)}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${tCol}; opacity:0.92; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(true)}
              ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:${tCol}; opacity:0.85; margin-top:2px;">${safeAddress} &nbsp;•&nbsp; <span dir="ltr" style="display:inline-block;">${safePhone}</span></div>` : ''}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
            ${renderHeaderBarcodeBadge()}
            ${qrEnabled && qrPosition === 'HEADER' ? `<div style="background:#ffffff; padding:3px; border-radius:6px; box-shadow:0 2px 6px rgba(0,0,0,0.16);">${generateQrSvg(verifyUrl, qrSzModern, pCol)}</div>` : ''}
            ${renderModernSupervisorsBlock({ nameColor: '#ffffff', titleColor: '#e0f2fe', licenseColor: '#e0f2fe', bgCss: 'rgba(15,23,42,0.26)', borderCss: '1px solid rgba(255,255,255,0.28)' })}
          </div>
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // Design 2: Diagonal Studio Banner (diagonal_studio)
  if (template === 'DIAGONAL_STUDIO') {
    return `
      <div class="modern-header-banner" dir="rtl" style="position:relative; border-radius:10px; overflow:visible; background:linear-gradient(135deg, ${pCol} 0%, ${sCol} 54%, #ffffff 54.3%, #f8fafc 100%) !important; border:1.5px solid ${sCol}44; padding:${effPadY}px ${isA5 ? 14 : 18}px; margin-bottom:${isA5 ? '10px' : '14px'}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="position:relative; z-index:2; display:flex; justify-content:space-between; align-items:center; gap:12px;">
          <div style="display:flex; align-items:center; gap:10px; flex:${isCustomCenter ? '1' : '1.15'}; min-width:0; text-align:right; color:${tCol};">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern + 4}px; min-height:${logoSzModern + 4}px; border-radius:10px; background:rgba(255,255,255,0.18); border:1.5px solid rgba(255,255,255,0.4); display:flex; align-items:center; justify-content:center; padding:3px; flex-shrink:0;">${renderModernLogo('#ffffff', logoSzModern, 'transparent')}</div>` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(true, tCol)}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:#e9d5ff; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(true)}
              ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:#ddd6fe; margin-top:2px;">${safeAddress} • <span dir="ltr" style="display:inline-block;">${safePhone}</span></div>` : ''}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
            ${renderHeaderBarcodeBadge()}
            ${qrEnabled && qrPosition === 'HEADER' ? `<div style="background:#ffffff; border:1.5px solid ${sCol}44; border-radius:6px; padding:2px;">${generateQrSvg(verifyUrl, qrSzModern, pCol)}</div>` : ''}
            ${(showDoctorInfo || safeLicense) ? `
              <div style="text-align:right; ${supBoxMaxWidth}" dir="rtl">
                ${showDoctorInfo ? renderSupervisorsItems({
                  nameTag: 'div',
                  nameStyle: `font-size:${isA5 ? '9.5px' : '11px'}; font-weight:800; color:${pCol}; margin:0;`,
                  titleStyle: `font-size:${isA5 ? '8px' : '9px'}; color:${sCol}; margin:1px 0 0 0;`,
                  dividerColor: '#e2e8f0',
                  align: 'right',
                }) : ''}
                ${safeLicense ? `<div style="font-size:8px; color:#64748b; margin-top:2px;">${safeLicense}</div>` : ''}
              </div>
            ` : ''}
          </div>
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // Design 3: Dual Bento Capsules (split_capsules)
  if (template === 'SPLIT_CAPSULES') {
    return `
      <div class="modern-header-banner" dir="rtl" style="display:flex; justify-content:space-between; align-items:stretch; gap:${isA5 ? '8px' : '10px'}; margin-bottom:${isA5 ? '10px' : '14px'}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="flex:${isCustomCenter ? '1' : '1.7'}; min-width:0; background:linear-gradient(125deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; border-radius:11px; padding:${effPadY}px ${isA5 ? 12 : 14}px; display:flex; align-items:center; gap:10px;">
          ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; border-radius:9px; background:rgba(255,255,255,0.2); border:1px solid rgba(255,255,255,0.38); display:flex; align-items:center; justify-content:center; padding:3px; flex-shrink:0;">${renderModernLogo('#ffffff', logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
          <div style="${labNameAlignStyle} flex:1; min-width:0;">
            ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(true, tCol)}">${safeLabName}</h1>` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${tCol}; opacity:0.92; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
            ${renderExtraIdentityLines(true)}
            ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:${tCol}; opacity:0.85; margin-top:2px;">${safeAddress} | <span dir="ltr" style="display:inline-block;">${safePhone}</span></div>` : ''}
          </div>
        </div>
        ${customCenterInlineHtml}
        <div style="flex:1; min-width:0; background:linear-gradient(135deg, ${sCol}12 0%, #ffffff 100%) !important; border:1.5px solid ${sCol}44; border-radius:11px; padding:${Math.max(4, effPadY - 2)}px ${isA5 ? 10 : 12}px; display:flex; justify-content:space-between; align-items:center; gap:8px;" dir="ltr">
          <div style="text-align:right; flex:1;" dir="rtl">
            ${showDoctorInfo ? renderSupervisorsItems({
              nameTag: 'div',
              nameStyle: `font-size:${isA5 ? '9.5px' : '10.5px'}; font-weight:800; color:${pCol}; margin:0;`,
              titleStyle: `font-size:${isA5 ? '8px' : '8.5px'}; color:#0f172a; margin:1px 0 0 0;`,
              dividerColor: '#cbd5e1',
              align: 'right',
            }) : ''}
            ${safeLicense ? `<div style="font-size:8px; color:#475569; margin-top:3px; font-weight:700;">${safeLicense}</div>` : ''}
          </div>
          ${renderHeaderBarcodeBadge(true)}
          ${qrEnabled && qrPosition === 'HEADER' ? `<div style="background:#ffffff; border:1px solid ${sCol}44; border-radius:6px; padding:2px; flex-shrink:0;">${generateQrSvg(verifyUrl, qrSzModern, pCol)}</div>` : ''}
        </div>
        ${customLeftInlineHtml}
      </div>
    `;
  }

  // Design 4: Prestige Navy & Gold (navy_gold_prestige)
  if (template === 'NAVY_GOLD_PRESTIGE') {
    const navyBg = settings.headerBgColor || '#0f172a';
    const goldAccent = settings.secondaryColor || '#d97706';
    return `
      <div class="modern-header-banner" dir="rtl" style="position:relative; border-radius:8px; overflow:visible; background:linear-gradient(135deg, ${navyBg} 0%, #1e293b 65%, ${navyBg} 100%) !important; color:#ffffff; padding:${effPadY}px ${isA5 ? 14 : 18}px; margin-bottom:${isA5 ? '10px' : '14px'}; border-top:3.5px solid ${goldAccent}; border-bottom:2px solid #f59e0b; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="position:relative; z-index:2; display:flex; justify-content:space-between; align-items:center; gap:12px;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0; text-align:right;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern + 2}px; min-height:${logoSzModern + 2}px; background:rgba(245,158,11,0.16); border:1.5px solid #fbbf24; border-radius:9px; padding:3px; display:flex; align-items:center; justify-content:center; flex-shrink:0;">${renderModernLogo('#fbbf24', logoSzModern, 'transparent')}</div>` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(true, '#fbbf24')}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:#e2e8f0; font-weight:600; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(true, '#fbbf24')}
              ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:#94a3b8; margin-top:2px;">${safeAddress} &nbsp;•&nbsp; <span dir="ltr" style="display:inline-block;">${safePhone}</span></div>` : ''}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
            ${renderHeaderBarcodeBadge()}
            ${qrEnabled && qrPosition === 'HEADER' ? `<div style="background:#ffffff; padding:2px; border-radius:6px; border:1.5px solid #fbbf24;">${generateQrSvg(verifyUrl, qrSzModern, navyBg)}</div>` : ''}
            ${renderModernSupervisorsBlock({ nameColor: '#fbbf24', titleColor: '#e2e8f0', licenseColor: '#cbd5e1', bgCss: 'rgba(217,119,6,0.16)', borderCss: '1px solid rgba(251,191,36,0.45)' })}
          </div>
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // Design 5: Ribbon Side Crest (ribbon_side_crest)
  if (template === 'RIBBON_SIDE_CREST') {
    return `
      <div class="modern-header-banner" dir="rtl" style="display:flex; border:1.5px solid #e2e8f0; border-radius:10px; overflow:visible; background:linear-gradient(90deg, ${sCol}0b 0%, #ffffff 42%, ${pCol}0f 100%) !important; margin-bottom:${isA5 ? '10px' : '14px'}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="width:9px; border-radius:0 8px 8px 0; background:linear-gradient(180deg, ${pCol} 0%, ${sCol} 100%) !important; flex-shrink:0;"></div>
        <div style="flex:1; display:flex; justify-content:space-between; align-items:center; gap:10px; padding:${effPadY}px ${isA5 ? 12 : 14}px;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0; text-align:right;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; background:linear-gradient(135deg, ${pCol} 0%, ${sCol} 100%) !important; border-radius:9px; padding:4px; display:flex; align-items:center; justify-content:center; flex-shrink:0;">${renderModernLogo('#ffffff', logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(false, '#0f172a')}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${pCol}; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(false)}
              ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:#64748b; margin-top:2px;">${safeAddress} &nbsp;•&nbsp; <span dir="ltr" style="display:inline-block;">${safePhone}</span></div>` : ''}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
            ${renderHeaderBarcodeBadge()}
            ${qrEnabled && qrPosition === 'HEADER' ? `<div style="border:1px solid ${sCol}44; border-radius:6px; padding:2px; background:#ffffff;">${generateQrSvg(verifyUrl, qrSzModern, sCol)}</div>` : ''}
            ${(showDoctorInfo || safeLicense) ? `
              <div style="border-left:2px solid ${sCol}33; padding-left:8px; text-align:right; ${supBoxMaxWidth}" dir="rtl">
                ${showDoctorInfo ? renderSupervisorsItems({
                  nameTag: 'div',
                  nameStyle: `font-size:${isA5 ? '9.5px' : '10.5px'}; font-weight:800; color:#0f172a; margin:0;`,
                  titleStyle: `font-size:${isA5 ? '8px' : '8.5px'}; color:#475569; margin:1px 0 0 0;`,
                  dividerColor: '#e2e8f0',
                  align: 'right',
                }) : ''}
                ${safeLicense ? `<div style="font-size:8px; color:${pCol}; font-weight:700; margin-top:2px;">${safeLicense}</div>` : ''}
              </div>
            ` : ''}
          </div>
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // Design 6: Bilingual Modern Banner (bilingual_modern_banner)
  if (template === 'BILINGUAL_MODERN_BANNER') {
    return `
      <div class="modern-header-banner" dir="rtl" style="border:1.5px solid ${sCol}44; border-radius:10px; overflow:visible; background:#ffffff; margin-bottom:${isA5 ? '10px' : '14px'}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="height:5px; border-radius:8px 8px 0 0; background:linear-gradient(90deg, ${pCol} 0%, #0284c7 50%, ${sCol} 100%) !important;"></div>
        <div style="padding:${effPadY}px ${isA5 ? 12 : 14}px; display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0; text-align:right;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; border-radius:9px; background:linear-gradient(135deg, ${pCol}, ${sCol}) !important; display:flex; align-items:center; justify-content:center; padding:4px; flex-shrink:0;">${renderModernLogo('#ffffff', logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(false, pCol)}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${sCol}; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(false)}
              ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:#64748b; margin-top:2px;">${safeAddress} &nbsp;•&nbsp; <span dir="ltr" style="display:inline-block;">${safePhone}</span></div>` : ''}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
            ${renderHeaderBarcodeBadge()}
            ${qrEnabled && qrPosition === 'HEADER' ? `<div style="border:1px solid ${sCol}55; border-radius:6px; padding:2px; background:#ffffff;">${generateQrSvg(verifyUrl, qrSzModern, pCol)}</div>` : ''}
            ${(showDoctorInfo || safeLicense) ? `
              <div style="background:${sCol}12; border:1px solid ${sCol}33; border-radius:7px; padding:${isA5 ? '4px 8px' : '6px 10px'}; text-align:right; ${supBoxMaxWidth}" dir="rtl">
                ${showDoctorInfo ? renderSupervisorsItems({
                  nameTag: 'div',
                  nameStyle: `font-size:${isA5 ? '9px' : '10.5px'}; font-weight:800; color:#0f172a; margin:0;`,
                  titleStyle: `font-size:${isA5 ? '7.5px' : '8.5px'}; color:${sCol}; margin:1px 0 0 0;`,
                  dividerColor: `${sCol}33`,
                  align: 'right',
                }) : ''}
                ${safeLicense ? `<div style="font-size:8px; color:#475569; margin-top:2px;">${safeLicense}</div>` : ''}
              </div>
            ` : ''}
          </div>
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // Design 7: Luminous Rings Mesh (luminous_rings)
  if (template === 'LUMINOUS_RINGS') {
    return `
      <div class="modern-header-banner" dir="rtl" style="position:relative; border-radius:11px; overflow:visible; background:radial-gradient(circle at 86% 24%, ${sCol}55 0%, transparent 48%), radial-gradient(circle at 12% 84%, #0ea5e955 0%, transparent 45%), linear-gradient(135deg, ${pCol} 0%, #312e81 60%, #1e293b 100%) !important; color:#ffffff; padding:${effPadY}px ${isA5 ? 14 : 18}px; margin-bottom:${isA5 ? '10px' : '14px'}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="position:relative; z-index:2; display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0; text-align:right;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern + 2}px; min-height:${logoSzModern + 2}px; border-radius:50%; background:rgba(255,255,255,0.16); border:1.5px solid rgba(255,255,255,0.4); display:flex; align-items:center; justify-content:center; padding:4px; flex-shrink:0;">${renderModernLogo('#ffffff', logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(true, '#ffffff')}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:#fbcfe8; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(true)}
              ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:#e2e8f0; margin-top:2px;">${safeAddress} • <span dir="ltr" style="display:inline-block;">${safePhone}</span></div>` : ''}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
            ${renderHeaderBarcodeBadge()}
            ${qrEnabled && qrPosition === 'HEADER' ? `<div style="background:#ffffff; border-radius:6px; padding:2px;">${generateQrSvg(verifyUrl, qrSzModern, pCol)}</div>` : ''}
            ${renderModernSupervisorsBlock({ nameColor: '#ffffff', titleColor: '#fde68a', licenseColor: '#e2e8f0', bgCss: 'rgba(255,255,255,0.14)', borderCss: '1px solid rgba(255,255,255,0.28)' })}
          </div>
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // Design 8: Sleek Colorful A5 Strip (compact_colorful_a5)
  if (template === 'COMPACT_COLORFUL_A5') {
    const compactFontSz = Math.max(13, Math.min(18, effLabFontSize - 2));
    return `
      <div class="modern-header-banner" dir="rtl" style="border-radius:8px; background:linear-gradient(90deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; padding:${Math.max(4, Math.round(effPadY * 0.6))}px 12px; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:8px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="display:flex; align-items:center; gap:8px; flex:1; min-width:0; text-align:right;">
          ${!hasCustomLogo ? `<div style="min-width:30px; min-height:30px; background:rgba(255,255,255,0.22); border:1px solid rgba(255,255,255,0.4); border-radius:7px; padding:2px; display:flex; align-items:center; justify-content:center; flex-shrink:0;">${renderModernLogo('#ffffff', 22, 'transparent')}</div>` : customRightInlineHtml}
          <div style="display:flex; flex-wrap:wrap; align-items:center; gap:2px 8px; flex:1; min-width:0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(true, tCol)} font-size:${compactFontSz}px !important;">${safeLabName}</h1>` : ''}
            ${renderExtraIdentityLines(true)}
            ${showContactInfo ? `<span style="font-size:8.5px; color:${tCol}; opacity:0.9;">${safeAddress} | <span dir="ltr" style="display:inline-block;">${safePhone}</span></span>` : ''}
          </div>
        </div>
        ${customCenterInlineHtml}
        <div style="display:flex; align-items:center; gap:6px; ${leftGroupFlexCss}" dir="ltr">
          ${renderHeaderBarcodeBadge(true)}
          ${(showDoctorInfo && resolvedSupervisors.length > 0) || safeLicense ? `
            <div style="background:rgba(255,255,255,0.16); border-radius:5px; padding:3px 7px; text-align:right; ${supBoxMaxWidth}" dir="rtl">
              ${showDoctorInfo ? renderSupervisorsItems({
                nameTag: 'div',
                nameStyle: 'font-size:8.5px; font-weight:800; color:#ffffff; margin:0; line-height:1.2;',
                titleStyle: 'font-size:7.5px; color:#dcfce7; margin:1px 0 0 0;',
                dividerColor: 'rgba(255,255,255,0.25)',
                align: 'right',
              }) : ''}
              ${safeLicense ? `<div style="font-size:7.5px; color:#dcfce7; margin-top:2px;">${safeLicense}</div>` : ''}
            </div>
          ` : ''}
          ${qrEnabled && qrPosition === 'HEADER' ? `<div style="background:#ffffff; border-radius:4px; padding:2px;">${generateQrSvg(verifyUrl, isA5 ? 26 : 32, pCol)}</div>` : ''}
        </div>
        ${customLeftInlineHtml}
      </div>
    `;
  }

  // Shared helpers for curated modern designs #11–#28
  const paperBg = settings?.formBgColor || '#ffffff';
  const hasSup = (showDoctorInfo && resolvedSupervisors.length > 0) || Boolean(safeLicense);
  const hasQrHeader = Boolean(qrEnabled && qrPosition === 'HEADER');
  const hasBarcodeHeader = Boolean(barcodeEnabled && barcodePosition === 'HEADER');
  const hasHeaderCodes = hasQrHeader || hasBarcodeHeader;

  const renderLogoSlot = (strokeCol: string, sz = logoSzModern, bgFill = 'transparent') =>
    hasUploadedCustomLogo ? renderCustomLogoBlock() : renderModernLogo(strokeCol, sz, bgFill);

  const renderQrCard = (qrColor = pCol, sz = qrSzModern, borderCss = `1px solid ${sCol}55`, radius = '6px') =>
    hasQrHeader
      ? `<div style="background:#ffffff; border:${borderCss}; border-radius:${radius}; padding:2px; flex-shrink:0; line-height:0;">${generateQrSvg(verifyUrl, sz, qrColor)}</div>`
      : '';

  const renderSupPlain = (opts: {
    nameColor: string;
    titleColor: string;
    licColor: string;
    dividerColor?: string;
    compact?: boolean;
  }) => {
    if (!hasSup) return '';
    return `
      <div style="text-align:right; ${supBoxMaxWidth}" dir="rtl">
        ${showDoctorInfo ? renderSupervisorsItems({
          nameTag: 'div',
          nameStyle: `font-size:${opts.compact ? (isA5 ? '8.5px' : '9.5px') : (isA5 ? '9.2px' : '10.8px')}; font-weight:800; color:${opts.nameColor}; margin:0; line-height:1.2;`,
          titleStyle: `font-size:${opts.compact ? (isA5 ? '7.5px' : '8.2px') : (isA5 ? '8px' : '8.8px')}; color:${opts.titleColor}; margin:1px 0 0 0; line-height:1.22;`,
          dividerColor: opts.dividerColor || 'rgba(148,163,184,0.32)',
          align: 'right',
        }) : ''}
        ${safeLicense ? `<div style="font-size:8px; color:${opts.licColor}; margin-top:2px; font-weight:700;">${safeLicense}</div>` : ''}
      </div>
    `;
  };

  const renderLabIdentity = (opts: {
    isDarkBg: boolean;
    titleFallback: string;
    subColor: string;
    metaColor: string;
    metaOpacity?: string;
  }) => `
    <div style="${labNameAlignStyle} flex:1; min-width:0;">
      ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(opts.isDarkBg, opts.titleFallback)}">${safeLabName}</h1>` : ''}
      ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${opts.subColor}; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
      ${renderExtraIdentityLines(opts.isDarkBg)}
      ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:${opts.metaColor}; ${opts.metaOpacity ? `opacity:${opts.metaOpacity};` : ''} margin-top:2px;">${safeAddress} &nbsp;•&nbsp; <span dir="ltr" style="display:inline-block;">${safePhone}</span></div>` : ''}
    </div>
  `;

  // 11. Vertical Hanging Bookmark (vertical_bookmark_tab)
  if (template === 'VERTICAL_BOOKMARK_TAB') {
    return `
      <div class="modern-header-banner" dir="rtl" style="border-top:4px solid ${pCol}; border-bottom:1.5px solid #e2e8f0; padding-bottom:${Math.max(6, Math.round(effPadY * 0.8))}px; margin-bottom:${isA5 ? '10px' : '14px'}; display:flex; align-items:stretch; gap:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="${isCustomRight ? `min-width:${isA5 ? 62 : 76}px;` : `width:${isA5 ? 56 : 70}px;`} background:linear-gradient(180deg, ${pCol} 0%, ${sCol} 100%) !important; border-radius:0 0 18px 18px; padding:${isA5 ? '7px 6px 9px' : '9px 8px 11px'}; display:flex; flex-direction:column; align-items:center; justify-content:space-between; gap:7px; flex-shrink:0; overflow:visible;">
          ${!hasCustomLogo ? `
            <div style="width:100%; max-width:${isA5 ? 48 : 58}px; background:rgba(255,255,255,0.2); border:1px solid rgba(255,255,255,0.42); border-radius:10px; padding:3px; display:flex; align-items:center; justify-content:center; overflow:hidden;">${renderLogoSlot('#ffffff', isA5 ? 26 : 32, 'transparent')}</div>
          ` : (isCustomRight ? `<div style="background:rgba(255,255,255,0.18); border:1px solid rgba(255,255,255,0.42); border-radius:10px; padding:3px; display:flex; align-items:center; justify-content:center; overflow:visible;">${renderCustomLogoBlock()}</div>` : '')}
          <div style="width:22px; height:2px; background:rgba(255,255,255,0.45); border-radius:2px;"></div>
          ${hasQrHeader ? renderQrCard(pCol, isA5 ? 30 : 36, 'none', '6px') : `<div style="font-size:8px; font-weight:900; color:#ffffff; letter-spacing:1px;">LAB</div>`}
        </div>
        <div style="flex:1; min-width:0; padding-top:${Math.max(6, Math.round(effPadY * 0.7))}px; display:flex; flex-direction:column; justify-content:space-between; gap:7px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(false, '#0f172a')}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${pCol}; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(false)}
            </div>
            ${customCenterInlineHtml}
            ${(hasBarcodeHeader || isCustomCenter) ? `<div style="display:flex; align-items:center; ${isCustomCenter ? 'flex:1; min-width:0; justify-content:flex-start;' : 'flex-shrink:0;'}" dir="ltr">${renderHeaderBarcodeBadge(isA5)}</div>` : ''}
          </div>
          ${(showContactInfo || hasSup) ? `
            <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-end; gap:8px; border-top:1px dashed #cbd5e1; padding-top:5px;">
              ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:#334155;"><span style="font-weight:700; color:${pCol};">${safeAddress}</span> &nbsp;•&nbsp; <span dir="ltr" style="display:inline-block; font-weight:800;">${safePhone}</span></div>` : '<span></span>'}
              ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol })}
            </div>
          ` : ''}
        </div>
        ${customLeftInlineHtml}
      </div>
    `;
  }

  // 12. Asymmetric Bauhaus Mosaic (bauhaus_mosaic_tiles)
  if (template === 'BAUHAUS_MOSAIC_TILES') {
    const showRow1Name = (showLabName && safeLabName) || (showLabSubtitle && safeLabSubtitle);
    const showRow2Contact = (showLabSubtitle && safeLabSubtitle) || showContactInfo;
    const bauhausLogoTile = isLogoNone
      ? ''
      : hasUploadedCustomLogo
        ? `<div style="background:${sCol}18 !important; border:1.5px solid ${sCol}44; border-radius:10px; padding:${isA5 ? '5px 8px' : '7px 11px'}; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:visible;">${renderCustomLogoBlock()}</div>`
        : `<div style="background:${sCol}18 !important; border:1.5px solid ${sCol}44; border-radius:10px; padding:${isA5 ? '5px 8px' : '7px 11px'}; display:flex; align-items:center; justify-content:center; flex-shrink:0; max-width:${isA5 ? '86px' : '115px'}; overflow:hidden;">${renderLogoSlot(pCol, logoSzModern - 4, 'transparent')}</div>`;
    const contactTileHtml = showRow2Contact
      ? `<div style="flex:1; min-width:${hasCustomLogo ? '0' : '130px'}; background:#f8fafc !important; border:1px solid #e2e8f0; border-radius:10px; padding:6px 10px; display:flex; flex-direction:column; justify-content:center;">
          ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:#334155; font-weight:700;">${safeAddress}</div><div style="font-size:${metaSzModern}; color:${pCol}; font-weight:800; margin-top:1px;" dir="ltr">${safePhone}</div>` : `<div style="font-size:${subSzModern}; font-weight:700; color:${pCol};">${safeLabSubtitle}</div>`}
        </div>`
      : (isCustomCenter ? '<div style="flex:1;"></div>' : '');
    const supTileHtml = hasSup
      ? `<div style="flex:1; min-width:${hasCustomLogo ? '0' : '135px'}; background:${pCol}0c !important; border:1px solid ${pCol}28; border-radius:10px; padding:6px 10px; display:flex; flex-direction:column; justify-content:center;">
          ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol, compact: isA5 })}
        </div>`
      : (isCustomCenter ? '<div style="flex:1;"></div>' : '');
    const row2Justify = !showRow2Contact && !hasSup
      ? (isCustomLeft ? 'justify-content:flex-end;' : isCustomCenter ? 'justify-content:center;' : 'justify-content:flex-start;')
      : '';
    return `
      <div class="modern-header-banner" dir="rtl" style="display:flex; flex-direction:column; gap:6px; margin-bottom:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        ${(showRow1Name || hasHeaderCodes) ? `
          <div style="display:flex; justify-content:space-between; align-items:stretch; gap:6px;">
            ${showRow1Name ? `
              <div style="flex:1.6; min-width:0; background:linear-gradient(125deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; border-radius:10px; padding:${effPadY}px ${isA5 ? 12 : 16}px; display:flex; flex-direction:column; justify-content:center; ${labNameAlignStyle}">
                ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(true, tCol)}">${safeLabName}</h1>` : ''}
                ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${tCol}; opacity:0.9; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
                ${renderExtraIdentityLines(true)}
              </div>
            ` : ''}
            ${hasHeaderCodes ? `
              <div style="background:#0f172a !important; border-radius:10px; padding:${isA5 ? '5px 8px' : '7px 11px'}; display:flex; align-items:center; justify-content:center; gap:6px; flex-shrink:0;" dir="ltr">
                ${renderHeaderBarcodeBadge(true)}
                ${renderQrCard('#0f172a', isA5 ? 30 : 38, 'none', '6px')}
              </div>
            ` : ''}
          </div>
        ` : ''}
        <div style="display:flex; flex-wrap:${hasCustomLogo ? 'nowrap' : 'wrap'}; align-items:stretch; gap:6px; ${row2Justify} overflow:visible;">
          ${(!hasCustomLogo || isCustomRight) ? bauhausLogoTile : ''}
          ${contactTileHtml}
          ${isCustomCenter ? bauhausLogoTile : ''}
          ${supTileHtml}
          ${isCustomLeft ? bauhausLogoTile : ''}
        </div>
      </div>
    `;
  }

  // 13. Diagnostic Pulse Waveform (pulse_wave_diagnostic)
  if (template === 'PULSE_WAVE_DIAGNOSTIC') {
    const pulseSvgFull = `
      <svg viewBox="0 0 600 28" preserveAspectRatio="none" style="flex:1; min-width:30px; height:${isA5 ? 18 : 22}px; display:block;">
        <path d="M0,16 L210,16 L222,16 L230,9 L238,22 L248,3 L258,25 L267,12 L275,16 L600,16" fill="none" stroke="${pCol}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="248" cy="3" r="2.8" fill="${sCol}"/>
      </svg>
    `;
    const pulseSvgHalfRight = `
      <svg viewBox="0 0 300 28" preserveAspectRatio="none" style="flex:1; min-width:24px; height:${isA5 ? 18 : 22}px; display:block;">
        <path d="M0,16 L90,16 L102,16 L110,9 L118,22 L128,3 L138,25 L147,12 L155,16 L300,16" fill="none" stroke="${pCol}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="128" cy="3" r="2.8" fill="${sCol}"/>
      </svg>
    `;
    const pulseSvgHalfLeft = `
      <svg viewBox="0 0 300 28" preserveAspectRatio="none" style="flex:1; min-width:24px; height:${isA5 ? 18 : 22}px; display:block;">
        <path d="M0,16 L120,16 L132,16 L140,9 L148,22 L158,3 L168,25 L177,12 L185,16 L300,16" fill="none" stroke="${pCol}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="158" cy="3" r="2.8" fill="${sCol}"/>
      </svg>
    `;
    return `
      <div class="modern-header-banner" dir="rtl" style="margin-bottom:${isA5 ? '10px' : '14px'}; padding-bottom:${isA5 ? 5 : Math.max(6, Math.round(effPadY * 0.7))}px; border-bottom:1.5px solid #e2e8f0; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        ${(showLabName && safeLabName) || (showLabSubtitle && safeLabSubtitle) ? `
          <div style="${labNameAlignStyle} margin-bottom:${isA5 ? 2 : 4}px;">
            ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(false, pCol)}">${safeLabName}</h1>` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; font-weight:700; color:#475569; margin-top:1px;">${safeLabSubtitle}</div>` : ''}
            ${renderExtraIdentityLines(false)}
          </div>
        ` : ''}
        <div style="display:flex; align-items:center; gap:8px; margin:${isA5 ? '2px 0' : '4px 0'}; overflow:visible;">
          ${!hasCustomLogo ? `
            <div style="min-width:${logoSzModern + 2}px; min-height:${logoSzModern + 2}px; max-width:${isA5 ? 64 : 84}px; border-radius:999px; background:${pCol} !important; border:2px solid ${sCol}; padding:3px; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;">${renderLogoSlot('#ffffff', logoSzModern - 6, 'transparent')}</div>
            ${pulseSvgFull}
            ${renderQrCard(pCol, isA5 ? 28 : 36, `1px solid ${pCol}44`, '6px')}
          ` : isCustomRight ? `
            ${customRightInlineHtml}
            ${pulseSvgFull}
            ${renderQrCard(pCol, isA5 ? 28 : 36, `1px solid ${pCol}44`, '6px')}
          ` : isCustomCenter ? `
            ${pulseSvgHalfRight}
            ${customCenterInlineHtml}
            ${pulseSvgHalfLeft}
            ${renderQrCard(pCol, isA5 ? 28 : 36, `1px solid ${pCol}44`, '6px')}
          ` : `
            ${pulseSvgFull}
            ${renderQrCard(pCol, isA5 ? 28 : 36, `1px solid ${pCol}44`, '6px')}
            ${customLeftInlineHtml}
          `}
        </div>
        ${(showContactInfo || hasBarcodeHeader || hasSup) ? `
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-top:${isA5 ? 2 : 4}px;">
            ${showContactInfo ? `
              <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
                <span style="font-size:${metaSzModern}; background:#f1f5f9 !important; color:#0f172a; padding:2px 7px; border-radius:4px; font-weight:700;">${safeAddress}</span>
                <span dir="ltr" style="font-size:${metaSzModern}; background:${pCol}14 !important; color:${pCol}; padding:2px 7px; border-radius:4px; font-weight:800;">${safePhone}</span>
              </div>
            ` : '<span></span>'}
            <div style="display:flex; align-items:center; gap:8px; flex-shrink:0;" dir="ltr">
              ${renderHeaderBarcodeBadge(true)}
              ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol, compact: true })}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  // 14. Smart Health Pass Ticket (smart_pass_ticket)
  if (template === 'SMART_PASS_TICKET') {
    return `
      <div class="modern-header-banner" dir="rtl" style="position:relative; border:1.5px solid ${pCol}44; border-radius:14px; overflow:visible; background:#f8fafc !important; margin-bottom:${isA5 ? '10px' : '14px'}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="background:linear-gradient(120deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; border-radius:12px 12px 0 0; padding:${isA5 ? '6px 11px' : `${effPadY}px 16px`}; display:flex; justify-content:space-between; align-items:center; gap:10px; overflow:visible;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; max-width:${isA5 ? 72 : 100}px; background:rgba(255,255,255,0.2); border:1px solid rgba(255,255,255,0.45); border-radius:10px; padding:3px; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;">${renderLogoSlot('#ffffff', logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(true, tCol)}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${tCol}; opacity:0.92; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(true)}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display:flex; align-items:center; ${isCustomCenter ? 'flex:1; min-width:0; justify-content:flex-start;' : 'flex-shrink:0;'}" dir="ltr">
            <div dir="ltr" style="background:rgba(15,23,42,0.28) !important; border:1px solid rgba(255,255,255,0.35); border-radius:999px; padding:3px 9px; font-size:8px; font-weight:800; letter-spacing:0.6px; color:#ffffff; white-space:nowrap; flex-shrink:0;">CLINICAL PASS</div>
          </div>
          ${customLeftInlineHtml}
        </div>
        <div style="position:relative; height:12px; display:flex; align-items:center; background:#f8fafc !important; overflow:hidden;">
          <div style="position:absolute; right:0; width:7px; height:12px; border-radius:12px 0 0 12px; background:${paperBg} !important; border:1.5px solid ${pCol}44; border-right:none;"></div>
          <div style="width:100%; border-top:1.5px dashed #cbd5e1; margin:0 11px;"></div>
          <div style="position:absolute; left:0; width:7px; height:12px; border-radius:0 12px 12px 0; background:${paperBg} !important; border:1.5px solid ${pCol}44; border-left:none;"></div>
        </div>
        <div style="padding:${isA5 ? '2px 11px 7px' : '4px 16px 9px'}; display:flex; justify-content:space-between; align-items:center; gap:8px;">
          ${showContactInfo ? `
            <div style="flex:1; min-width:0; font-size:${metaSzModern}; color:#334155;">
              <div>${safeAddress}</div>
              <div dir="ltr" style="text-align:right; font-weight:800; color:#0f172a; margin-top:1px;">${safePhone}</div>
            </div>
          ` : '<span></span>'}
          <div style="display:flex; align-items:center; gap:7px; flex-shrink:0;" dir="ltr">
            ${renderHeaderBarcodeBadge(true)}
            ${renderQrCard(pCol, isA5 ? 28 : 36, '1px solid #cbd5e1', '6px')}
            ${hasSup ? `<div style="border-left:2px solid ${sCol}; padding-left:7px;">${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol, compact: true })}</div>` : ''}
          </div>
        </div>
      </div>
    `;
  }

  // 15. Layered Cover & Floating Card (cover_overlap_stage)
  if (template === 'COVER_OVERLAP_STAGE') {
    return `
      <div class="modern-header-banner" dir="rtl" style="margin-bottom:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="background:linear-gradient(90deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; border-radius:10px; padding:7px 14px ${isA5 ? 24 : 28}px; display:flex; justify-content:space-between; align-items:center; font-size:${metaSzModern}; font-weight:700; min-height:${isA5 ? 34 : 40}px;">
          <span>${showLabSubtitle && safeLabSubtitle ? safeLabSubtitle : ''}</span>
          ${safeLicense ? `<span dir="ltr">${safeLicense}</span>` : ''}
        </div>
        <div style="position:relative; z-index:2; margin:-${isA5 ? 18 : 22}px ${isA5 ? 8 : 14}px 0; background:#ffffff !important; border:1px solid #e2e8f0; border-radius:10px; box-shadow:0 6px 16px rgba(15,23,42,0.09); padding:${Math.max(5, Math.round(effPadY * 0.75))}px ${isA5 ? 10 : 14}px; display:flex; justify-content:space-between; align-items:center; gap:10px; overflow:visible;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; max-width:${isA5 ? 76 : 100}px; background:${pCol}12 !important; border:1.5px solid ${pCol}35; border-radius:9px; padding:3px; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;">${renderLogoSlot(pCol, logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(false, '#0f172a')}">${safeLabName}</h1>` : ''}
              ${renderExtraIdentityLines(false)}
              ${showContactInfo ? `<div style="font-size:${metaSzModern}; color:#475569; margin-top:2px;">${safeAddress} &nbsp;•&nbsp; <span dir="ltr" style="display:inline-block; font-weight:800; color:${pCol};">${safePhone}</span></div>` : ''}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
            ${renderHeaderBarcodeBadge(true)}
            ${renderQrCard(pCol, isA5 ? 30 : 36, '1px solid #e2e8f0', '6px')}
            ${hasSup ? `<div style="border-left:2px solid ${sCol}; padding-left:8px;">${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol, compact: true })}</div>` : ''}
          </div>
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // 16. Corner Quadrant Cradle (corner_quadrant_arch)
  if (template === 'CORNER_QUADRANT_ARCH') {
    return `
      <div class="modern-header-banner" dir="rtl" style="position:relative; border:1.5px solid #e2e8f0; border-bottom:3px solid ${pCol}; border-radius:12px; overflow:visible; background:#ffffff !important; min-height:${isA5 ? 68 : 82}px; margin-bottom:${isA5 ? '10px' : '14px'}; display:flex; justify-content:space-between; align-items:center; gap:10px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="display:flex; align-items:center; gap:12px; flex:1; min-width:0;">
          ${!hasCustomLogo ? `
            <div style="width:${isA5 ? 74 : 94}px; align-self:stretch; background:linear-gradient(135deg, ${pCol} 0%, ${sCol} 100%) !important; border-top-right-radius:10px; border-bottom-left-radius:100%; display:flex; align-items:center; justify-content:center; padding:8px 8px 14px 16px; flex-shrink:0; overflow:hidden;">
              ${renderLogoSlot('#ffffff', logoSzModern, 'rgba(255,255,255,0.18)')}
            </div>
          ` : isCustomRight ? `
            <div style="min-width:${isA5 ? 74 : 94}px; align-self:stretch; background:linear-gradient(135deg, ${pCol} 0%, ${sCol} 100%) !important; border-top-right-radius:10px; border-bottom-left-radius:56px; display:flex; align-items:center; justify-content:center; padding:8px 10px 10px 16px; flex-shrink:0; overflow:visible;">
              ${renderCustomLogoBlock()}
            </div>
          ` : `
            <div style="width:${isA5 ? 20 : 28}px; align-self:stretch; background:linear-gradient(135deg, ${pCol} 0%, ${sCol} 100%) !important; border-top-right-radius:10px; border-bottom-left-radius:100%; flex-shrink:0;"></div>
          `}
          <div style="padding:${effPadY}px 0; flex:1; min-width:0;">
            ${renderLabIdentity({ isDarkBg: false, titleFallback: '#0f172a', subColor: pCol, metaColor: '#64748b' })}
          </div>
        </div>
        ${customCenterInlineHtml}
        <div style="padding-left:${isCustomLeft ? '0' : `${isA5 ? 10 : 14}px`}; display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
          ${renderHeaderBarcodeBadge(isA5)}
          ${renderQrCard(pCol, isA5 ? 32 : 38)}
          ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol })}
        </div>
        ${isCustomLeft ? `<div style="padding-left:${isA5 ? 10 : 14}px; display:flex; align-items:center; flex-shrink:0; overflow:visible;">${customLeftInlineHtml}</div>` : ''}
      </div>
    `;
  }

  // 17. Interlocking Stadium Pills (pill_stadium_banner)
  if (template === 'PILL_STADIUM_BANNER') {
    const showRightPill = (showLabName && safeLabName) || (showLabSubtitle && safeLabSubtitle) || showContactInfo;
    const showLeftPill = hasSup || hasHeaderCodes;
    return `
      <div class="modern-header-banner" dir="rtl" style="display:flex; align-items:center; ${isCustomCenter ? 'gap:8px;' : ''} margin-bottom:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        ${showRightPill ? `
          <div style="position:relative; z-index:2; flex:${isCustomCenter ? '1' : '1.3'}; min-width:0; background:linear-gradient(125deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; border-radius:38px; padding:${Math.max(6, Math.round(effPadY * 0.8))}px ${isA5 ? 12 : 16}px; display:flex; align-items:center; gap:10px; box-shadow:0 4px 14px ${pCol}35; overflow:visible;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; max-width:${isA5 ? 72 : 96}px; background:rgba(255,255,255,0.22); border:1.5px solid rgba(255,255,255,0.5); border-radius:999px; padding:4px; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;">${renderLogoSlot('#ffffff', logoSzModern - 4, 'transparent')}</div>` : customRightInlineHtml}
            ${renderLabIdentity({ isDarkBg: true, titleFallback: tCol, subColor: tCol, metaColor: tCol, metaOpacity: '0.9' })}
          </div>
        ` : (isCustomCenter ? '<div style="flex:1;"></div>' : '')}
        ${customCenterInlineHtml}
        ${showLeftPill ? `
          <div style="position:relative; z-index:1; flex:1; min-width:0; ${(showRightPill && !isCustomCenter) ? `margin-right:-22px; padding:${isA5 ? '6px 28px 6px 10px' : '8px 32px 8px 14px'}; border-radius:38px 0 0 38px; border-top-left-radius:38px; border-bottom-left-radius:38px;` : `padding:8px 14px; border-radius:38px;`} background:#f8fafc !important; border:1.5px solid ${pCol}44; display:flex; align-items:center; justify-content:${isCustomCenter ? 'flex-start' : 'flex-end'}; gap:7px; flex-wrap:wrap;" dir="ltr">
            ${renderQrCard(pCol, isA5 ? 28 : 34, `1px solid ${sCol}55`, '50%')}
            ${renderHeaderBarcodeBadge(true)}
            ${renderSupPlain({ nameColor: '#0f172a', titleColor: pCol, licColor: '#64748b', compact: true })}
          </div>
        ` : (isCustomCenter ? '<div style="flex:1;"></div>' : '')}
        ${isCustomLeft ? `<div style="margin-right:8px; display:flex; align-items:center; flex-shrink:0; overflow:visible;">${customLeftInlineHtml}</div>` : ''}
      </div>
    `;
  }

  // 18. Shield Crest & Bridged Dock (shield_bridge_dock)
  if (template === 'SHIELD_BRIDGE_DOCK') {
    const padBottom = showContactInfo ? (isA5 ? 13 : 16) : effPadY;
    return `
      <div class="modern-header-banner" dir="rtl" style="margin-bottom:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="border:1px solid #e2e8f0; border-bottom:2.5px solid ${pCol}; border-radius:10px; padding:${effPadY}px ${isA5 ? 11 : 16}px ${padBottom}px; background:#ffffff !important; display:flex; justify-content:space-between; align-items:center; gap:10px; overflow:visible;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
            ${!hasCustomLogo ? `
              <div style="position:relative; width:${logoSzModern + 12}px; height:${logoSzModern + 16}px; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                <svg viewBox="0 0 50 56" style="position:absolute; inset:0; width:100%; height:100%;">
                  <path d="M25 2 L47 10 V27 C47 40 36 49 25 54 C14 49 3 40 3 27 V10 Z" fill="${pCol}14" stroke="${pCol}" stroke-width="2.4"/>
                </svg>
                <div style="position:relative; z-index:2; margin-top:-3px; max-width:${logoSzModern + 2}px; overflow:hidden;">${renderLogoSlot(pCol, logoSzModern - 6, 'transparent')}</div>
              </div>
            ` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(false, '#0f172a')}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${pCol}; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(false)}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
            ${renderHeaderBarcodeBadge(isA5)}
            ${renderQrCard(pCol, isA5 ? 32 : 38, '1px solid #cbd5e1', '6px')}
            ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol })}
          </div>
          ${customLeftInlineHtml}
        </div>
        ${showContactInfo ? `
          <div style="position:relative; z-index:2; margin:-10px auto 0; width:92%; background:linear-gradient(90deg, ${pCol}, ${sCol}) !important; color:${tCol}; border-radius:999px; padding:3px 14px; display:flex; justify-content:space-between; align-items:center; font-size:${isA5 ? '8px' : '9px'}; font-weight:700; box-shadow:0 3px 8px ${pCol}35;">
            <span>${safeAddress}</span>
            <span dir="ltr">${safePhone}</span>
          </div>
        ` : ''}
      </div>
    `;
  }

  // 19. Top Wave & Floating Orb (suspended_wave_orb)
  if (template === 'SUSPENDED_WAVE_ORB') {
    return `
      <div class="modern-header-banner" dir="rtl" style="position:relative; border:1.5px solid #e2e8f0; border-radius:14px; overflow:visible; background:#ffffff !important; margin-bottom:${isA5 ? '10px' : '14px'}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="position:absolute; inset:0; border-radius:inherit; overflow:hidden; pointer-events:none; z-index:0;">
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" style="position:absolute; top:0; left:0; width:100%; height:${isA5 ? 40 : 50}px; pointer-events:none;">
            <path d="M0,0 L1000,0 L1000,66 C760,96 510,20 260,64 C110,90 40,58 0,48 Z" fill="${sCol}" opacity="0.28"/>
            <path d="M0,0 L1000,0 L1000,52 C740,86 490,10 240,52 C95,76 35,44 0,34 Z" fill="${pCol}"/>
          </svg>
        </div>
        <div style="position:relative; z-index:2; padding:${isA5 ? '10px 12px 9px' : '12px 16px 11px'}; display:flex; justify-content:space-between; align-items:flex-end; gap:10px; overflow:visible;">
          <div style="display:flex; align-items:center; gap:11px; flex:1; min-width:0;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern + 14}px; min-height:${logoSzModern + 14}px; max-width:${isA5 ? 76 : 96}px; border-radius:50%; background:linear-gradient(135deg, ${pCol}, ${sCol}) !important; border:3px solid #ffffff; box-shadow:0 4px 14px ${pCol}45; padding:4px; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;">${renderLogoSlot('#ffffff', logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
            <div style="padding-top:${isA5 ? 16 : 20}px; flex:1; min-width:0;">
              ${renderLabIdentity({ isDarkBg: false, titleFallback: '#0f172a', subColor: pCol, metaColor: '#475569' })}
            </div>
          </div>
          ${customCenterInlineHtml}
          ${(hasHeaderCodes || hasSup || isCustomCenter) ? `
            <div style="display:flex; align-items:center; ${leftGroupFlexCss}" dir="ltr">
              ${(hasHeaderCodes || hasSup) ? `
                <div style="background:#f8fafc !important; border:1px solid ${sCol}44; border-radius:12px; padding:${isA5 ? '5px 8px' : '7px 11px'}; display:flex; align-items:center; gap:8px; flex-shrink:0;">
                  ${renderHeaderBarcodeBadge(true)}
                  ${renderQrCard(pCol, isA5 ? 32 : 38, '1px solid #e2e8f0', '6px')}
                  ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol, compact: true })}
                </div>
              ` : ''}
            </div>
          ` : ''}
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // 20. Twin Leaf Petals (intertwined_s_ribbons)
  if (template === 'INTERTWINED_S_RIBBONS') {
    const showRightPetal = (showLabName && safeLabName) || (showLabSubtitle && safeLabSubtitle) || showContactInfo;
    const showLeftPetal = hasHeaderCodes || hasSup;
    return `
      <div class="modern-header-banner" dir="rtl" style="display:flex; align-items:stretch; gap:${isA5 ? '8px' : '10px'}; margin-bottom:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        ${showRightPetal ? `
          <div style="flex:${isCustomCenter ? '1' : '1.35'}; min-width:0; background:linear-gradient(135deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; border-radius:28px 4px 28px 4px; padding:${effPadY}px ${isA5 ? 12 : 16}px; display:flex; align-items:center; gap:10px; box-shadow:0 5px 14px -6px ${pCol}; overflow:visible;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; max-width:${isA5 ? 74 : 96}px; background:rgba(255,255,255,0.2); border:1.5px solid rgba(255,255,255,0.45); border-radius:16px 4px 16px 4px; padding:4px; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;">${renderLogoSlot('#ffffff', logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
            ${renderLabIdentity({ isDarkBg: true, titleFallback: tCol, subColor: tCol, metaColor: tCol, metaOpacity: '0.9' })}
          </div>
        ` : (isCustomCenter ? '<div style="flex:1;"></div>' : '')}
        ${customCenterInlineHtml}
        ${showLeftPetal ? `
          <div style="flex:1; min-width:0; background:#f8fafc !important; border:1.5px solid ${pCol}40; border-radius:4px 28px 4px 28px; padding:${Math.max(6, Math.round(effPadY * 0.8))}px ${isA5 ? 10 : 14}px; display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;" dir="ltr">
            <div style="display:flex; align-items:center; gap:6px;">
              ${renderQrCard(pCol, isA5 ? 32 : 38)}
              ${renderHeaderBarcodeBadge(true)}
            </div>
            ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: sCol, compact: true })}
          </div>
        ` : (isCustomCenter ? '<div style="flex:1;"></div>' : '')}
        ${customLeftInlineHtml}
      </div>
    `;
  }

  // 21. Orbital Rings & Piercing Bar (orbital_ring_capsule)
  if (template === 'ORBITAL_RING_CAPSULE') {
    const hasMidBarText = (showLabSubtitle && safeLabSubtitle) || showContactInfo;
    if (isCustomCenter) {
      return `
        <div class="modern-header-banner" dir="rtl" style="display:flex; flex-direction:column; gap:6px; margin-bottom:${isA5 ? '10px' : '14px'}; padding:4px 0; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; overflow:visible;">
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(false, '#0f172a')}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; color:${pCol}; font-weight:700; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
            </div>
            ${customCenterInlineHtml}
            <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
              ${renderHeaderBarcodeBadge(true)}
              ${renderQrCard(pCol, isA5 ? 28 : 34, `1px solid ${sCol}44`, '6px')}
              ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol, compact: true })}
            </div>
          </div>
          <div style="background:linear-gradient(90deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; border-radius:999px; ${showContactInfo ? 'padding:4px 16px;' : 'height:6px; padding:0;'} display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:4px 10px; font-size:${metaSzModern}; font-weight:700;">
            ${showContactInfo ? `<span>${safeAddress}</span><span dir="ltr" style="display:inline-block;">${safePhone}</span>` : ''}
          </div>
        </div>
      `;
    }
    return `
      <div class="modern-header-banner" dir="rtl" style="display:flex; align-items:center; ${hasCustomLogo ? 'gap:10px;' : ''} margin-bottom:${isA5 ? '10px' : '14px'}; padding:4px 0; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        ${!hasCustomLogo ? `
          <div style="position:relative; z-index:3; width:${logoSzModern + 26}px; height:${logoSzModern + 26}px; border-radius:50%; border:2.5px dashed ${sCol}; padding:4px; display:flex; align-items:center; justify-content:center; background:${paperBg} !important; flex-shrink:0;">
            <div style="width:100%; height:100%; border-radius:50%; background:linear-gradient(135deg, ${pCol}, ${sCol}) !important; display:flex; align-items:center; justify-content:center; padding:4px; overflow:hidden;">${renderLogoSlot('#ffffff', logoSzModern - 4, 'transparent')}</div>
            <span style="position:absolute; top:2px; left:6px; width:9px; height:9px; border-radius:50%; background:${pCol}; border:2px solid #ffffff;"></span>
          </div>
        ` : customRightInlineHtml}
        <div style="flex:1; min-width:0; ${!hasCustomLogo ? 'margin-right:-16px;' : ''} display:flex; flex-direction:column; gap:4px;">
          ${showLabName && safeLabName ? `
            <div style="${!hasCustomLogo ? 'padding-right:24px;' : ''} ${labNameAlignStyle}">
              <h1 style="margin:0; ${getLabNameStyleCss(false, '#0f172a')}">${safeLabName}</h1>
              ${renderExtraIdentityLines(false)}
            </div>
          ` : ''}
          <div style="background:linear-gradient(90deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; border-radius:999px; ${hasMidBarText ? (!hasCustomLogo ? 'padding:4px 26px 4px 14px;' : 'padding:4px 14px;') : 'height:6px; padding:0;'} display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:4px 10px; font-size:${metaSzModern}; font-weight:700;">
            ${showLabSubtitle && safeLabSubtitle ? `<span>${safeLabSubtitle}</span>` : ''}
            ${showContactInfo ? `<span>${safeAddress} &nbsp;•&nbsp; <span dir="ltr" style="display:inline-block;">${safePhone}</span></span>` : ''}
          </div>
          ${(hasSup || hasHeaderCodes) ? `
            <div style="${!hasCustomLogo ? 'padding-right:24px;' : ''} display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol, compact: true })}
              <div style="display:flex; align-items:center; gap:6px;" dir="ltr">
                ${renderHeaderBarcodeBadge(true)}
                ${renderQrCard(pCol, isA5 ? 28 : 34, `1px solid ${sCol}44`, '6px')}
              </div>
            </div>
          ` : ''}
        </div>
        ${customLeftInlineHtml}
      </div>
    `;
  }

  // 22. Sculpted Island Cutout (sculpted_notch_pocket)
  if (template === 'SCULPTED_NOTCH_POCKET') {
    const showIsland = hasHeaderCodes || hasSup;
    return `
      <div class="modern-header-banner" dir="rtl" style="background:linear-gradient(125deg, ${pCol} 0%, ${sCol} 100%) !important; border-radius:16px; padding:${effPadY}px ${isA5 ? 12 : 16}px ${showIsland ? '0' : `${effPadY}px`} ${isA5 ? 10 : 12}px; margin-bottom:${isA5 ? '10px' : '14px'}; display:flex; justify-content:space-between; align-items:flex-end; gap:12px; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="display:flex; align-items:center; gap:11px; flex:1; min-width:0; ${showIsland ? `padding-bottom:${effPadY}px;` : ''} color:${tCol};">
          ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; max-width:${isA5 ? 76 : 100}px; background:rgba(255,255,255,0.2); border:1.5px solid rgba(255,255,255,0.45); border-radius:12px; padding:4px; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;">${renderLogoSlot('#ffffff', logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
          ${renderLabIdentity({ isDarkBg: true, titleFallback: tCol, subColor: tCol, metaColor: tCol, metaOpacity: '0.9' })}
        </div>
        ${isCustomCenter ? `<div style="${showIsland ? `padding-bottom:${effPadY}px;` : ''} display:flex; align-items:center; align-self:center; flex-shrink:0; overflow:visible;">${customCenterInlineHtml}</div>` : ''}
        ${(showIsland || isCustomCenter) ? `
          <div style="display:flex; align-items:flex-end; ${leftGroupFlexCss}" dir="ltr">
            ${showIsland ? `
              <div style="background:${paperBg} !important; border-radius:14px 14px 0 0; padding:${isA5 ? '6px 9px' : '8px 13px'}; display:flex; align-items:center; gap:8px; box-shadow:0 -4px 12px rgba(15,23,42,0.12); flex-shrink:0;">
                ${renderHeaderBarcodeBadge(true)}
                ${renderQrCard(pCol, isA5 ? 30 : 36, `1px solid ${pCol}35`, '6px')}
                ${renderSupPlain({ nameColor: '#0f172a', titleColor: pCol, licColor: '#64748b', compact: true })}
              </div>
            ` : ''}
          </div>
        ` : ''}
        ${isCustomLeft ? `<div style="${showIsland ? `padding-bottom:${effPadY}px;` : ''} display:flex; align-items:center; align-self:center; flex-shrink:0; overflow:visible;">${customLeftInlineHtml}</div>` : ''}
      </div>
    `;
  }

  // 23. Fanned Layered Deck (layered_fan_cards)
  if (template === 'LAYERED_FAN_CARDS') {
    return `
      <div class="modern-header-banner" dir="rtl" style="position:relative; padding:7px 9px; margin-bottom:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="position:absolute; inset:4px 10px 10px 4px; background:${sCol} !important; opacity:0.32; border-radius:14px; transform:rotate(-1.1deg);"></div>
        <div style="position:absolute; inset:10px 4px 4px 10px; background:${pCol} !important; border-radius:14px; transform:rotate(0.85deg);"></div>
        <div style="position:relative; z-index:2; background:#ffffff !important; border:1.5px solid #cbd5e1; border-radius:14px; padding:${effPadY}px ${isA5 ? 11 : 16}px; display:flex; justify-content:space-between; align-items:center; gap:10px; overflow:visible;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; max-width:${isA5 ? 76 : 100}px; background:${pCol}12 !important; border:1.5px solid ${pCol}35; border-radius:11px; padding:4px; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;">${renderLogoSlot(pCol, logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
            ${renderLabIdentity({ isDarkBg: false, titleFallback: '#0f172a', subColor: pCol, metaColor: '#475569' })}
          </div>
          ${customCenterInlineHtml}
          ${(hasHeaderCodes || hasSup || isCustomCenter) ? `
            <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
              ${renderHeaderBarcodeBadge(isA5)}
              ${renderQrCard(pCol, isA5 ? 32 : 38)}
              ${hasSup ? `<div style="border-left:2px solid ${sCol}; padding-left:8px;">${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol })}</div>` : ''}
            </div>
          ` : ''}
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // 24. Concave L-Frame Sweep (wraparound_corner_pill)
  if (template === 'WRAPAROUND_CORNER_PILL') {
    const hasTopBarInfo = showContactInfo || Boolean(safeLicense);
    return `
      <div class="modern-header-banner" dir="rtl" style="background:linear-gradient(135deg, ${pCol} 0%, ${sCol} 100%) !important; border-radius:16px; padding:${hasTopBarInfo ? '6px' : '9px'} 10px 0 0; margin-bottom:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        ${hasTopBarInfo ? `
          <div style="display:flex; justify-content:space-between; align-items:center; color:${tCol}; padding:2px 8px 6px 14px; font-size:${metaSzModern}; font-weight:700;">
            <span>${showContactInfo ? `${safeAddress} &nbsp;•&nbsp; <span dir="ltr" style="display:inline-block;">${safePhone}</span>` : ''}</span>
            <span dir="ltr">${safeLicense || ''}</span>
          </div>
        ` : ''}
        <div style="background:#ffffff !important; border-radius:0 18px 0 15px; padding:${effPadY}px ${isA5 ? 11 : 15}px; display:flex; justify-content:space-between; align-items:center; gap:10px; border-bottom:1.5px solid #e2e8f0; border-left:1.5px solid #e2e8f0; overflow:visible;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
            ${!hasCustomLogo ? `<div style="min-width:${logoSzModern}px; min-height:${logoSzModern}px; max-width:${isA5 ? 76 : 100}px; background:linear-gradient(135deg, ${pCol}, ${sCol}) !important; border-radius:11px; padding:4px; display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;">${renderLogoSlot('#ffffff', logoSzModern - 2, 'transparent')}</div>` : customRightInlineHtml}
            <div style="${labNameAlignStyle} flex:1; min-width:0;">
              ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(false, '#0f172a')}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; font-weight:700; color:${pCol}; margin-top:2px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(false)}
            </div>
          </div>
          ${customCenterInlineHtml}
          ${(hasHeaderCodes || hasSup || isCustomCenter) ? `
            <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
              ${renderHeaderBarcodeBadge(isA5)}
              ${renderQrCard(pCol, isA5 ? 32 : 38)}
              ${hasSup ? `<div style="border-left:2px solid ${sCol}; padding-left:8px;">${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol })}</div>` : ''}
            </div>
          ` : ''}
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // 25. Bridged Wings & Center Shield (crown_bridge_medallion)
  if (template === 'CROWN_BRIDGE_MEDALLION') {
    const showLeftWing = hasHeaderCodes || hasSup;
    const shieldW = isA5 ? 48 : 60;
    const shieldH = isA5 ? 54 : 66;
    const wingOverlap = isA5 ? 14 : 20;
    const centerBridgeHtml = isCustomCenter
      ? customCenterInlineHtml
      : `<div style="position:relative; z-index:3; margin:0 -${wingOverlap}px; width:${shieldW}px; height:${shieldH}px; display:flex; align-items:center; justify-content:center; flex-shrink:0; filter:drop-shadow(0 4px 10px rgba(15,23,42,0.2));">
          <svg viewBox="0 0 60 68" style="position:absolute; inset:0; width:100%; height:100%;">
            <path d="M30 2 L57 12 V33 C57 49 44 60 30 66 C16 60 3 49 3 33 V12 Z" fill="#ffffff" stroke="${pCol}" stroke-width="3.2"/>
          </svg>
          <div style="position:relative; z-index:2; margin-top:-3px; max-width:${shieldW - 14}px; overflow:hidden; display:flex; align-items:center; justify-content:center;">${!hasCustomLogo ? renderLogoSlot(pCol, isA5 ? 24 : 30, `${pCol}12`) : (isLogoNone ? '' : renderEmblemSvg(settings.labEmblem || 'microscope', pCol, isA5 ? 20 : 24))}</div>
        </div>`;
    return `
      <div class="modern-header-banner" dir="rtl" style="display:flex; align-items:center; ${isCustomCenter ? 'gap:8px;' : ''} margin-bottom:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="flex:${isCustomCenter ? '1' : '1.15'}; min-width:0; background:linear-gradient(125deg, ${pCol} 0%, ${sCol} 100%) !important; color:${tCol}; border-radius:14px; padding:${effPadY}px ${isA5 ? 12 : 16}px ${effPadY}px ${isCustomCenter ? (isA5 ? 12 : 14) : wingOverlap + 8}px; min-height:${isA5 ? 64 : 76}px; display:flex; ${isCustomRight ? 'flex-direction:row; align-items:center; gap:10px;' : 'flex-direction:column; justify-content:center;'} overflow:visible;">
          ${customRightInlineHtml}
          ${renderLabIdentity({ isDarkBg: true, titleFallback: tCol, subColor: tCol, metaColor: tCol, metaOpacity: '0.9' })}
        </div>
        ${centerBridgeHtml}
        ${showLeftWing ? `
          <div style="flex:1; min-width:0; background:#f8fafc !important; border:1.5px solid ${sCol}55; border-radius:14px; padding:${Math.max(5, Math.round(effPadY * 0.75))}px ${isCustomCenter ? (isA5 ? 10 : 12) : wingOverlap + 8}px ${Math.max(5, Math.round(effPadY * 0.75))}px ${isA5 ? 8 : 12}px; min-height:${isA5 ? 64 : 76}px; display:flex; align-items:center; justify-content:${isCustomCenter ? 'flex-start' : 'flex-end'}; gap:6px; flex-wrap:wrap;" dir="ltr">
            <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
              ${renderQrCard(pCol, isA5 ? 26 : 34)}
              ${renderHeaderBarcodeBadge(true)}
            </div>
            ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: sCol, compact: true })}
          </div>
        ` : (isCustomCenter ? '<div style="flex:1;"></div>' : '')}
        ${isCustomLeft ? `<div style="margin-right:8px; display:flex; align-items:center; flex-shrink:0; overflow:visible;">${customLeftInlineHtml}</div>` : ''}
      </div>
    `;
  }

  // 26. Lab Drop & Curved Horizon (teardrop_flow_header)
  if (template === 'TEARDROP_FLOW_HEADER') {
    return `
      <div class="modern-header-banner" dir="rtl" style="position:relative; border:1px solid #e2e8f0; border-radius:12px; overflow:visible; background:#ffffff !important; padding:${effPadY}px ${isA5 ? 12 : 16}px; margin-bottom:${isA5 ? '10px' : '14px'}; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="position:absolute; inset:0; border-radius:inherit; overflow:hidden; pointer-events:none; z-index:0;">
          <svg viewBox="0 0 1000 120" preserveAspectRatio="none" style="position:absolute; inset:0; width:100%; height:100%; pointer-events:none;">
            <path d="M0,120 L0,78 C240,10 560,115 1000,32 L1000,120 Z" fill="${sCol}" opacity="0.1"/>
            <path d="M0,120 L0,96 C300,38 660,120 1000,62 L1000,120 Z" fill="${pCol}" opacity="0.08"/>
          </svg>
        </div>
        <div style="position:relative; z-index:2; display:flex; justify-content:space-between; align-items:center; gap:11px; overflow:visible;">
          <div style="display:flex; align-items:center; gap:11px; flex:1; min-width:0;">
            ${!hasCustomLogo ? `
              <div style="min-width:${logoSzModern + 8}px; min-height:${logoSzModern + 8}px; max-width:${isA5 ? 72 : 92}px; border-radius:50% 50% 50% 6px; background:linear-gradient(135deg, ${pCol}, ${sCol}) !important; transform:rotate(-10deg); display:flex; align-items:center; justify-content:center; padding:4px; flex-shrink:0; overflow:hidden;">
                <div style="transform:rotate(10deg); display:flex; align-items:center; justify-content:center;">${renderLogoSlot('#ffffff', logoSzModern - 4, 'transparent')}</div>
              </div>
            ` : customRightInlineHtml}
            ${renderLabIdentity({ isDarkBg: false, titleFallback: pCol, subColor: '#334155', metaColor: '#475569' })}
          </div>
          ${customCenterInlineHtml}
          ${(hasHeaderCodes || hasSup || isCustomCenter) ? `
            <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
              ${renderHeaderBarcodeBadge(isA5)}
              ${renderQrCard(pCol, isA5 ? 32 : 38)}
              ${hasSup ? `<div style="border-left:2px solid ${pCol}40; padding-left:8px;">${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol })}</div>` : ''}
            </div>
          ` : ''}
          ${customLeftInlineHtml}
        </div>
      </div>
    `;
  }

  // 28. Dual-Bridge Floating Stage (aurora_floating_dock_pro)
  if (template === 'AURORA_FLOATING_DOCK_PRO') {
    const showTopBridge = (showLabName && safeLabName) || !hasCustomLogo;
    return `
      <div class="modern-header-banner" dir="rtl" style="padding:${showTopBridge ? '10px' : '0'} 0 ${showContactInfo ? '10px' : '0'}; margin-bottom:${isA5 ? '10px' : '14px'}; overflow:visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="background:linear-gradient(135deg, ${pCol}0c 0%, ${sCol}14 100%) !important; border:1.5px solid ${pCol}40; border-radius:14px; padding:0 ${isA5 ? 11 : 16}px; display:flex; flex-direction:column; overflow:visible;">
          ${showTopBridge ? `
            <div style="${labNameAlignStyle} margin-top:-13px; margin-bottom:4px;">
              <div style="display:inline-flex; align-items:center; gap:8px; max-width:100%; background:linear-gradient(90deg, ${pCol}, ${sCol}) !important; color:${tCol}; border-radius:999px; padding:4px 14px; box-shadow:0 4px 10px ${pCol}35;">
                ${!hasCustomLogo ? `<span style="display:inline-flex; align-items:center; max-width:${isA5 ? 48 : 68}px; overflow:hidden; flex-shrink:0;">${renderLogoSlot('#ffffff', isA5 ? 20 : 24, 'transparent')}</span>` : ''}
                ${showLabName && safeLabName ? `<h1 style="margin:0; ${getLabNameStyleCss(true, tCol)}">${safeLabName}</h1>` : ''}
              </div>
            </div>
          ` : ''}
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:${isA5 ? '6px 0 8px' : '8px 0 10px'}; overflow:visible;">
            <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
              ${customRightInlineHtml}
              <div style="${labNameAlignStyle} flex:1; min-width:0;">
                ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size:${subSzModern}; font-weight:700; color:${pCol};">${safeLabSubtitle}</div>` : ''}
                ${renderExtraIdentityLines(false)}
              </div>
            </div>
            ${customCenterInlineHtml}
            ${(hasHeaderCodes || hasSup || isCustomCenter) ? `
              <div style="display:flex; align-items:center; gap:8px; ${leftGroupFlexCss}" dir="ltr">
                ${renderHeaderBarcodeBadge(isA5)}
                ${renderQrCard(pCol, isA5 ? 30 : 36)}
                ${renderSupPlain({ nameColor: '#0f172a', titleColor: '#475569', licColor: pCol })}
              </div>
            ` : ''}
            ${customLeftInlineHtml}
          </div>
          ${showContactInfo ? `
            <div style="display:flex; justify-content:flex-end; margin-bottom:-11px;">
              <div style="background:#0f172a !important; color:#ffffff; border-radius:999px; padding:2px 13px; display:inline-flex; align-items:center; gap:8px; font-size:${isA5 ? '7.8px' : '8.8px'}; font-weight:700; box-shadow:0 3px 8px rgba(15,23,42,0.2);">
                <span>${safeAddress}</span>
                <span style="color:${sCol};">•</span>
                <span dir="ltr">${safePhone}</span>
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  // 0. Baghdad Royal Dual / Regal Boxed Crest (regal_box)
  if (template === 'BAGHDAD_ROYAL_DUAL') {
    const emblemType = settings.labEmblem || 'microscope';
    const boxColor = settings.headerBgColor || primaryCol || '#1e3a8a';
    const accentGold = settings.secondaryColor || '#b45309';
    return `
      <div class="baghdad-royal-dual-header" style="border: 2px solid ${boxColor}; border-radius: 8px; padding: 12px 16px; margin-bottom: 14px; background: #ffffff !important; position: relative; z-index: 1;">
        <div style="display: flex; justify-content: space-between; align-items: center; width: 100%; border-bottom: 2px solid ${accentGold}; padding-bottom: 8px;">
          <div style="display: flex; align-items: center; gap: 10px; flex: 1;">
            <div style="width: 48px; height: 48px; border-radius: 8px; background: ${boxColor}; color: #fbbf24; display: flex; align-items: center; justify-content: center; flex-shrink: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
              ${renderEmblemSvg(emblemType, '#fbbf24', 28)}
            </div>
            <div style="flex: 1; ${labNameAlignStyle}">
              ${showLabName && safeLabName ? `<h1 style="margin: 0; ${getLabNameStyleCss(false, boxColor)}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10.5px; font-weight: 700; color: #475569; margin-top: 2px;">${safeLabSubtitle}</div>` : ''}
              ${showContactInfo ? `<div style="font-size: 9.5px; color: #64748b; margin-top: 2px;">${safeAddress} | Tel: ${safePhone}</div>` : ''}
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 10px; text-align: left;" dir="ltr">
            ${(safeLicense || (showDoctorInfo && resolvedSupervisors.length > 0)) ? `
              <div style="text-align: right; ${supBoxMaxWidth} ${qrEnabled && qrPosition === 'HEADER' ? 'border-right: 1.5px solid #cbd5e1; padding-right: 8px;' : ''}">
                ${showDoctorInfo && resolvedSupervisors.length > 0 ? renderSupervisorsItems({
                  nameTag: 'div',
                  nameStyle: `font-size: ${isMultiSup ? '10px' : '11px'}; font-weight: 900; color: ${boxColor}; margin: 0;`,
                  titleStyle: 'font-size: 8.5px; color: #475569; margin: 1px 0 0 0; font-weight: 600;',
                  dividerColor: '#e2e8f0',
                  align: 'right',
                }) : ''}
                ${safeLicense ? `<div style="font-size: 8.5px; color: #64748b; ${showDoctorInfo && resolvedSupervisors.length > 0 ? 'margin-top: 2px;' : ''}">${safeLicense}</div>` : ''}
              </div>` : ""}
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="border: 1px solid ${boxColor}; border-radius: 4px; padding: 2px; background: #fff;">
                ${generateQrSvg(verifyUrl, 42)}
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  }

  // 0.1 Academic Medical Center & Hospital
  if (template === 'ACADEMIC_HOSPITAL') {
    const emblemType = settings.labEmblem || 'microscope';
    const hdrCol = settings.headerBgColor || primaryCol || '#0f172a';
    return `
      <div class="academic-hospital-header" style="border-bottom: 3px double ${hdrCol}; padding-bottom: 10px; margin-bottom: 14px; position: relative; z-index: 1; overflow: visible;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; width: 100%;">
          <div style="display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0;">
            ${!hasCustomLogo ? `
              <div style="width: 44px; height: 44px; border: 2px solid ${hdrCol}; border-radius: 4px; display: flex; align-items: center; justify-content: center; color: ${hdrCol}; flex-shrink: 0;">
                ${renderEmblemSvg(emblemType, hdrCol, 26)}
              </div>
            ` : customLeftInlineHtml}
            <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
              ${showLabName && safeLabName ? `<h1 style="margin: 0; ${getLabNameStyleCss(false, hdrCol)}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10px; color: #475569; margin-top: 1px;">${safeLabSubtitle}</div>` : ''}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display: flex; align-items: center; gap: 8px; text-align: left; font-size: 9px; color: #334155; ${ltrRightGroupFlexCss}" dir="ltr">
            <div style="${supBoxMaxWidth}">
              ${showDoctorInfo ? renderSupervisorsItems({
                nameTag: 'div',
                nameStyle: `font-size: ${isMultiSup ? '9.5px' : '10.5px'}; font-weight: 900; color: #0f172a; margin: 0;`,
                titleStyle: 'font-size: 8.5px; color: #475569; margin: 1px 0 0 0;',
                dividerColor: '#cbd5e1',
              }) : ''}
              ${safeLicense ? `<div>${safeLicense}</div>` : ''}
            </div>
          </div>
          ${customRightInlineHtml}
        </div>
      </div>
    `;
  }

  // 0.2 Mayo Executive Clinical
  if (template === 'MAYO_EXECUTIVE') {
    const hdrCol = settings.headerBgColor || primaryCol || '#1e3a8a';
    return `
      <div class="mayo-executive-header" style="border-bottom: 2px solid ${hdrCol}; padding-bottom: 8px; margin-bottom: 12px; position: relative; z-index: 1; overflow: visible;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; width: 100%;">
          ${customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `<h1 style="margin: 0; ${getLabNameStyleCss(false, hdrCol)}">${safeLabName}</h1>` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10px; color: #64748b; margin-top: 1px;">${safeLabSubtitle}</div>` : ''}
            ${showContactInfo ? `<div style="font-size: 8.5px; color: #94a3b8; margin-top: 1px;">${safeAddress} | ${safePhone}</div>` : ''}
          </div>
          ${customCenterInlineHtml}
          <div style="display: flex; align-items: center; gap: 8px; ${ltrRightGroupFlexCss}" dir="ltr">
            ${qrEnabled && qrPosition === 'HEADER' ? generateQrSvg(verifyUrl, 38) : ''}
            ${(showDoctorInfo && resolvedSupervisors.length > 0) || safeLicense ? `
              <div style="text-align: left; font-size: 9px; color: #475569; border-left: 1px solid #cbd5e1; padding-left: 8px; ${supBoxMaxWidth}">
                ${showDoctorInfo && resolvedSupervisors.length > 0 ? renderSupervisorsItems({
                  nameTag: 'div',
                  nameStyle: `font-size: ${isMultiSup ? '9.5px' : '10.5px'}; font-weight: 800; color: #0f172a; margin: 0;`,
                  titleStyle: 'font-size: 8.5px; color: #64748b; margin: 1px 0 0 0;',
                  dividerColor: '#e2e8f0',
                }) : ''}
                ${safeLicense ? `<div><strong>${safeLicense}</strong></div>` : ''}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>
    `;
  }

  // 1. Authentic Indian Dual-Wing Clinical Header (Dr Lal PathLabs / Metropolis / NABL Aligned)
  if (template === 'INDIAN_DUAL_WING' || template === 'DR_LAL_CLINICAL') {
    const emblemType = settings.labEmblem || 'microscope';
    const hdrCol = settings.headerBgColor || primaryCol || '#0f172a';
    return `
      <div class="indian-dual-wing-header" style="border-bottom: 2.5px solid ${hdrCol}; padding-bottom: 12px; margin-bottom: 14px; position: relative; z-index: 1;">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; width: 100%;">
          <!-- Right Wing: Clinical Identity & Microscope Emblem -->
          <div style="display: flex; align-items: center; gap: 12px; flex: 1;">
            <div style="width: 52px; height: 52px; border-radius: 10px; background: ${hdrCol}; color: #fbbf24; display: flex; align-items: center; justify-content: center; flex-shrink: 0; box-shadow: 0 2px 6px rgba(0,0,0,0.15); border: 1px solid #334155; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
              ${renderEmblemSvg(emblemType, '#fbbf24', 32)}
            </div>
            <div style="flex: 1; ${labNameAlignStyle}">
              <div style="display: inline-flex; align-items: center; gap: 8px;">
                ${showLabName && safeLabName ? `<h1 style="margin: 0; ${getLabNameStyleCss(false, hdrCol)}">${safeLabName}</h1>` : ''}
                
              </div>
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10.5px; font-weight: 700; color: #475569; margin-top: 2px;">${safeLabSubtitle}</div>` : ''}
              ${showContactInfo ? `
                <div style="font-size: 9.5px; color: #64748b; margin-top: 2px; font-family: sans-serif;">
                  ${safeLicense ? `<span><strong style="color: #1e293b;">${safeLicense}</strong> • </span>` : ''}
                  <span>Address: ${safeAddress} | Tel: ${safePhone}</span>
                </div>
              ` : ''}
              ${showDoctorInfo && resolvedSupervisors.length > 0 ? `
                <div style="font-size: 9px; color: #334155; margin-top: 3px; display: flex; flex-wrap: wrap; gap: 2px 12px;">
                  ${resolvedSupervisors.map((s) => `<span dir="auto"><strong>${s.name}</strong>${s.title ? ` <span style="color: #64748b;">(${s.title})</span>` : ''}</span>`).join('')}
                </div>
              ` : ''}
            </div>
          </div>

          <!-- Left Wing: Barcode, SID & Verification QR -->
          <div style="display: flex; align-items: center; gap: 10px; text-align: left; flex-shrink: 0;" dir="ltr">
            ${barcodeEnabled && barcodePosition === 'HEADER' ? `
              <div>
                ${generateBarcodePatternSvg(resolvedSampleCode, { compact: isA5, maxWidth: '145px', lightBg: true })}
              </div>
            ` : ''}
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="text-align: center; border: 1px solid #cbd5e1; border-radius: 4px; padding: 2px; background: #ffffff;">
                ${generateQrSvg(verifyUrl, 44)}
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  }

  // 2. Regal Gold Frame (Executive Navy & Gold)
  if (template === 'REGAL_GOLD_FRAME') {
    const emblemType = settings.labEmblem || 'microscope';
    const regalBg = settings.headerBgColor || '#0f172a';
    const regalSec = settings.secondaryColor || '#1e293b';
    return `
      <div class="regal-gold-header" style="border: 2px solid ${regalBg}; border-top: 5px solid #d97706; border-radius: 8px; padding: 12px 16px; margin-bottom: 14px; background: linear-gradient(135deg, ${regalBg} 0%, ${regalSec} 100%) !important; color: #ffffff !important; position: relative; z-index: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="display: flex; justify-content: space-between; align-items: center; width: 100%;">
          <div style="display: flex; align-items: center; gap: 12px; flex: 1;">
            <div style="width: 48px; height: 48px; border-radius: 8px; background: rgba(217, 119, 6, 0.2); border: 1px solid #fbbf24; display: flex; align-items: center; justify-content: center; color: #fbbf24; flex-shrink: 0;">
              ${renderEmblemSvg(emblemType, '#fbbf24', 28)}
            </div>
            <div style="flex: 1; ${labNameAlignStyle}">
              <div style="display: inline-flex; align-items: center; gap: 8px;">
                ${showLabName && safeLabName ? `<h1 style="margin: 0; ${getLabNameStyleCss(true, '#fbbf24')}">${safeLabName}</h1>` : ''}
                <span style="font-size: 8px; font-weight: 900; padding: 2px 6px; background: #d97706; color: #000; border-radius: 4px;">EXECUTIVE</span>
              </div>
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10px; color: #e2e8f0; margin-top: 2px;">${safeLabSubtitle}</div>` : ''}
              ${showContactInfo ? `<div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">Address: ${safeAddress} | Tel: ${safePhone}</div>` : ''}
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 10px; text-align: left;" dir="ltr">
            ${(safeLicense || (showDoctorInfo && resolvedSupervisors.length > 0)) ? `
              <div style="color: #fbbf24; font-size: 10px; font-weight: 800; text-align: left; ${supBoxMaxWidth}">
                ${showDoctorInfo && resolvedSupervisors.length > 0 ? renderSupervisorsItems({
                  nameTag: 'div',
                  nameStyle: `font-size: ${isMultiSup ? '10px' : '11px'}; font-weight: 900; color: #fbbf24; margin: 0;`,
                  titleStyle: 'font-size: 8.5px; color: #e2e8f0; margin: 1px 0 0 0; font-weight: 600;',
                  dividerColor: 'rgba(251, 191, 36, 0.3)',
                }) : ''}
                ${safeLicense ? `<div style="font-size: 8px; color: #cbd5e1; margin-top: 2px;">${safeLicense}</div>` : ''}
              </div>` : ''}
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="background: #ffffff; padding: 3px; border-radius: 4px;">
                ${generateQrSvg(verifyUrl, 40)}
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  }

  // 3. Minimal Pure Line (100% Ink-Saver Clean)
  if (template === 'MINIMAL_PURE_LINE') {
    const emblemType = settings.labEmblem || 'microscope';
    const lineColor = '#0f172a';
    return `
      <div class="minimal-pure-header" style="border-bottom: 1.5px solid ${lineColor}; padding-top: ${Math.max(0, effPadY - 8)}px; padding-bottom: ${Math.max(4, Math.round(effPadY * 0.7))}px; margin-bottom: 10px; position: relative; z-index: 1; overflow: visible;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; width: 100%; overflow: visible;">
          <div style="display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0;">
            ${!hasCustomLogo ? `
              <div style="width: 36px; height: 36px; border: 1.5px solid ${lineColor}; border-radius: 4px; display: flex; align-items: center; justify-content: center; color: ${lineColor}; flex-shrink: 0;">
                ${renderEmblemSvg(emblemType, lineColor, 20)}
              </div>
            ` : customLeftInlineHtml}
            <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
              ${showLabName && safeLabName ? `<h1 style="margin: 0; ${getLabNameStyleCss(false, lineColor)}">${safeLabName}</h1>` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 9.5px; color: #475569; margin-top: 1px;">${safeLabSubtitle}</div>` : ''}
              ${renderExtraIdentityLines(false, lineColor)}
              ${showContactInfo ? `<div style="font-size: 8.5px; color: #64748b; margin-top: 1px;">${safeAddress} | ${safePhone}</div>` : ''}
            </div>
          </div>
          ${customCenterInlineHtml}
          <div style="display: flex; align-items: center; gap: 8px; text-align: left; ${ltrRightGroupFlexCss}" dir="ltr">
            ${showDoctorInfo && resolvedSupervisors.length > 0 ? `
              <div style="font-size: 9px; color: #0f172a; border-left: 1px solid ${lineColor}; padding-left: 8px; ${supBoxMaxWidth}">
                ${renderSupervisorsItems({
                  nameTag: 'div',
                  nameStyle: `font-size: ${isMultiSup ? '9px' : '10px'}; font-weight: 800; color: #0f172a; margin: 0;`,
                  titleStyle: 'font-size: 8px; color: #475569; margin: 1px 0 0 0;',
                  dividerColor: '#cbd5e1',
                })}
              </div>
            ` : ''}
            ${safeLicense ? `
              <div style="font-size: 8px; font-family: monospace; color: #334155; border-left: ${qrEnabled && qrPosition === 'HEADER' ? `1.5px solid ${lineColor}` : 'none'}; padding-left: ${qrEnabled && qrPosition === 'HEADER' ? '6px' : '0'};">
                <div>${safeLicense}</div>
              </div>
            ` : ''}
            ${renderHeaderBarcodeBadge()}
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="border: 1px solid ${lineColor}; padding: 2px; background: #fff; border-radius: 3px;">
                ${generateQrSvg(verifyUrl, 34, lineColor)}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>
    `;
  }

  // 4. Compact Micro Strip (Ultra-Dense Space Saver)
  if (template === 'COMPACT_MICRO_STRIP') {
    const emblemType = settings.labEmblem || 'microscope';
    const hdrCol = settings.headerBgColor || primaryCol || '#0f172a';
    return `
      <div class="compact-micro-header" style="background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 12px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; position: relative; z-index: 1;">
        <div style="display: flex; align-items: center; gap: 8px; flex: 1;">
          <div style="width: 28px; height: 28px; background: ${hdrCol}; color: #fbbf24; border-radius: 4px; display: flex; align-items: center; justify-content: center; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
            ${renderEmblemSvg(emblemType, '#fbbf24', 18)}
          </div>
          ${showLabName && safeLabName ? `<span style="${getLabNameStyleCss(false, hdrCol)} font-size: 14px !important;">${safeLabName}</span>` : ''}
          <span style="font-size: 9.5px; color: #64748b; margin-right: 8px;">${safeAddress} | ${safePhone}</span>
        </div>
        <div style="display: flex; align-items: center; gap: 8px; font-size: 9.5px; font-family: monospace;" dir="ltr">
          ${showDoctorInfo && resolvedSupervisors.length > 0 ? `
            <div style="font-family: inherit; display: flex; flex-wrap: wrap; gap: 2px 8px; align-items: center; color: #334155; font-size: 8.5px;">
              ${resolvedSupervisors.map((s) => `<span dir="auto"><strong>${s.name}</strong>${s.title ? ` (${s.title})` : ''}</span>`).join('<span style="color: #94a3b8;">|</span>')}
            </div>
          ` : ''}
          <span style="background: #e2e8f0; padding: 1px 6px; border-radius: 3px; font-weight: bold; color: #0f172a;">FINAL REPORT</span>
          <span style="color: #15803d; font-weight: bold;">✓ VERIFIED</span>
        </div>
      </div>
    `;
  }

  // Wave Templates (Azure, Emerald, Indigo)
  if (template === 'AZURE_WAVE' || template === 'EMERALD_WAVE' || template === 'INDIGO_WAVE') {
    const waveStart = settings.headerBgColor || '#0f172a';
    const waveEnd = settings.secondaryColor || '#0284c7';
    let waveBg = `linear-gradient(135deg, ${waveStart} 0%, #0369a1 50%, ${waveEnd} 100%)`;
    let wavePath = 'M0,25 C150,75 350,-20 500,35 C650,90 900,10 1200,40 L1200,120 L0,120 Z';

    if (template === 'EMERALD_WAVE') {
      const emStart = settings.headerBgColor || '#064e3b';
      const emEnd = settings.secondaryColor || '#10b981';
      waveBg = `linear-gradient(135deg, ${emStart} 0%, #047857 50%, ${emEnd} 100%)`;
      wavePath = 'M0,30 C300,95 600,-15 900,60 C1050,95 1150,15 1200,35 L1200,120 L0,120 Z';
    } else if (template === 'INDIGO_WAVE') {
      const inStart = settings.headerBgColor || '#1e1b4b';
      const inEnd = settings.secondaryColor || '#7c3aed';
      waveBg = `linear-gradient(135deg, ${inStart} 0%, #4338ca 50%, ${inEnd} 100%)`;
      wavePath = 'M0,50 C350,-15 700,90 1200,20 L1200,120 L0,120 Z';
    }

    return `
      <div class="dynamic-wave-banner" style="position: relative; background: ${waveBg} !important; color: #ffffff !important; padding: 14px 18px 22px 18px; border-radius: 10px; margin-bottom: 14px; overflow: visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important;">
        <!-- Wave Bottom Curve SVG -->
        <div style="position: absolute; inset: 0; border-radius: inherit; overflow: hidden; pointer-events: none; z-index: 0;">
          <svg style="position: absolute; bottom: 0; left: 0; width: 100%; height: 26px; pointer-events: none; opacity: 0.3;" viewBox="0 0 1200 120" preserveAspectRatio="none">
            <path d="${wavePath}" fill="#ffffff"></path>
          </svg>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; position: relative; z-index: 2; overflow: visible;">
          ${customLeftInlineHtml}

          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            <div style="font-size: 8.5px; color: #bae6fd; letter-spacing: 0.5px; font-weight: 800; margin-bottom: 2px;">AURORA DYNAMIC WAVE DIAGNOSTICS</div>
            ${showLabName && safeLabName ? `
              <div style="${getLabNameStyleCss(true)} margin-bottom: 3px; display: inline-flex; align-items: center; gap: 8px;">
                ${!hasCustomLogo && settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: ${Math.min(36, labNameFontSize + 8)}px; max-width: 60px; object-fit: contain;" />` : ''}
                <span>${safeLabName}</span>
              </div>
            ` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `
              <p style="margin: 2px 0 0 0; font-size: 10.5px; color: #e0f2fe !important; font-weight: 600;">${safeLabSubtitle}</p>
            ` : ''}
            ${showContactInfo ? `
              <p style="margin: 3px 0 0 0; font-size: 9.5px; color: #bae6fd !important;">${safeAddress} | ${safePhone}</p>
            ` : ''}
          </div>

          ${customCenterInlineHtml}

          <div style="display: flex; gap: 10px; align-items: center; ${ltrRightGroupFlexCss}">
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="background: #ffffff; padding: 4px; border-radius: 6px; display: flex; flex-direction: column; align-items: center; box-shadow: 0 2px 6px rgba(0,0,0,0.2); -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
                ${generateQrSvg(verifyUrl, 40)}
              </div>
            ` : ''}
            ${showDoctorInfo ? `
              <div style="background: rgba(255, 255, 255, 0.18) !important; border: 1px solid rgba(255, 255, 255, 0.3); padding: 6px 10px; border-radius: 6px; text-align: left; ${supBoxMaxWidth} -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;" dir="ltr">
                ${renderSupervisorsItems({
                  fallbackName: 'Dr. Laboratory Director',
                  fallbackTitle: 'Consultant Clinical Pathologist',
                  nameTag: 'h4',
                  nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 900; color: #ffffff !important; margin: 0;`,
                  titleStyle: 'font-size: 9px; color: #e0f2fe !important; margin: 2px 0 0 0; font-weight: 600;',
                  dividerColor: 'rgba(255, 255, 255, 0.25)',
                })}
                ${safeLicense ? `<p style="font-size: 8.5px; color: rgba(255, 255, 255, 0.85) !important; margin: 2px 0 0 0;">${safeLicense}</p>` : ''}
              </div>
            ` : ''}
          </div>

          ${customRightInlineHtml}
        </div>
      </div>
    `;
  }

  // Modern Colored Gradient Header (Identical to settings preview)
  if (template === 'MODERN' || template === 'CLINICAL_FRAME' || template === 'CLINICAL_TEAL') {
    const gradStart = settings.headerBgColor || primaryCol || '#0284c7';
    const gradEnd = settings.secondaryColor || '#06b6d4';
    const hdrTextCol = settings.headerTextColor || '#ffffff';
    if (!hasCustomLogo) {
      return `
      <div class="modern-header-banner" style="background: linear-gradient(135deg, ${gradStart} 0%, ${gradEnd} 100%) !important; color: ${hdrTextCol} !important; padding: 12px 16px; border-radius: 8px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; position: relative; z-index: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important;">
        <div style="flex: 1; ${labNameAlignStyle}">
          ${showLabName && safeLabName ? `
            <div style="${getLabNameStyleCss(true)} margin-bottom: 2px;">
              ${settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: ${Math.min(36, labNameFontSize + 8)}px; max-width: 60px; object-fit: contain; margin-left: 8px; vertical-align: middle;" />` : ''}
              <span style="vertical-align: middle;">${safeLabName}</span>
            </div>
          ` : ''}
          ${showLabSubtitle && safeLabSubtitle ? `
            <p style="margin: 2px 0 0 0; font-size: 10.5px; color: ${hdrTextCol} !important; opacity: 0.92; font-weight: 600;">${safeLabSubtitle}</p>
          ` : ''}
          ${showContactInfo ? `
            <p style="margin: 3px 0 0 0; font-size: 9.5px; color: ${hdrTextCol} !important; opacity: 0.85;">Address: ${safeAddress} | Tel: ${safePhone}</p>
          ` : ''}
        </div>

        <div style="display: flex; gap: 10px; align-items: center; margin-right: 14px;">
          ${qrEnabled && qrPosition === 'HEADER' ? `
            <div style="background: #ffffff; padding: 4px; border-radius: 6px; display: flex; flex-direction: column; align-items: center; box-shadow: 0 2px 6px rgba(0,0,0,0.15); -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
              ${generateQrSvg(verifyUrl, 40)}
            </div>
          ` : ''}
          ${showDoctorInfo ? `
            <div style="background: rgba(255, 255, 255, 0.18) !important; padding: 6px 10px; border-radius: 6px; text-align: right; ${supBoxMaxWidth} -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
              ${renderSupervisorsItems({
                fallbackName: 'Dr. Laboratory Director',
                fallbackTitle: 'Consultant Clinical Pathologist',
                nameTag: 'h4',
                nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 800; color: ${hdrTextCol} !important; margin: 0;`,
                titleStyle: `font-size: 9px; color: ${hdrTextCol} !important; opacity: 0.9; margin: 2px 0 0 0;`,
                dividerColor: 'rgba(255, 255, 255, 0.28)',
                align: 'right',
              })}
            </div>
          ` : ''}
        </div>
      </div>`;
    }

    // Custom Logo in Modern Template
    return `
      <div class="modern-header-banner" style="background: linear-gradient(135deg, ${gradStart} 0%, ${gradEnd} 100%) !important; color: #ffffff !important; padding: 14px 18px; border-radius: 8px; margin-bottom: 16px; position: relative; z-index: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; overflow: visible;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; overflow: visible;">
          ${customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `
              <div style="${getLabNameStyleCss(true)} margin-bottom: 2px;">
                <span style="vertical-align: middle;">${safeLabName}</span>
              </div>
            ` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `
              <p style="margin: 2px 0 0 0; font-size: 11px; color: rgba(255, 255, 255, 0.95) !important; font-weight: 600;">${safeLabSubtitle}</p>
            ` : ''}
            ${showContactInfo ? `
              <p style="margin: 4px 0 0 0; font-size: 10px; color: rgba(255, 255, 255, 0.85) !important;">Address: ${safeAddress} | Tel: ${safePhone} ${safeLicense ? ` | ${safeLicense}` : ''}</p>
            ` : ''}
          </div>

          ${customCenterInlineHtml}

          <div style="display: flex; gap: 10px; align-items: center; ${ltrRightGroupFlexCss}">
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="background: #ffffff; padding: 4px; border-radius: 6px; display: flex; flex-direction: column; align-items: center; box-shadow: 0 2px 6px rgba(0,0,0,0.15); -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
                ${generateQrSvg(verifyUrl, 44)}
                <div style="font-size: 8px; font-weight: 800; color: #0f172a; margin-top: 2px; letter-spacing: 0.5px;">VERIFY</div>
              </div>
            ` : ''}
            ${showDoctorInfo ? `
              <div style="background: rgba(255, 255, 255, 0.18) !important; border: 1px solid rgba(255, 255, 255, 0.3); padding: 8px 12px; border-radius: 6px; text-align: left; ${supBoxMaxWidth} -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;" dir="ltr">
                ${renderSupervisorsItems({
                  fallbackName: 'Dr. Laboratory Director',
                  fallbackTitle: 'Consultant Clinical Pathologist',
                  nameTag: 'h4',
                  nameStyle: `font-size: ${isMultiSup ? '11px' : '12px'}; font-weight: 900; color: #ffffff !important; margin: 0;`,
                  titleStyle: 'font-size: 9.5px; color: rgba(255, 255, 255, 0.92) !important; margin: 2px 0 0 0; font-weight: 600;',
                  dividerColor: 'rgba(255, 255, 255, 0.28)',
                })}
                ${safeLicense ? `<p style="font-size: 9px; color: rgba(255, 255, 255, 0.78) !important; margin: 2px 0 0 0;">${safeLicense}</p>` : ''}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>`;
  }

  // Bilingual Dual-Wing Template
  if (template === 'BILINGUAL_WINGS') {
    return `
      <div class="bilingual-wings-header" style="border-bottom: 2.5px solid ${settings.headerBgColor || primaryCol || '#0284c7'}; padding: 12px 14px; margin-bottom: 14px; background: #ffffff !important; position: relative; z-index: 1; overflow: visible;">
        <div style="display: grid; grid-template-columns: 1fr auto 1fr; gap: 12px; align-items: center; width: 100%;">
          <div style="display: flex; align-items: center; gap: 10px;">
            ${customLeftInlineHtml}
            <div style="text-align: right; flex: 1; min-width: 0;">
              ${showLabName && safeLabName ? `
                <div style="${getLabNameStyleCss(false, settings.headerBgColor || primaryCol || '#0284c7')} margin-bottom: 2px;">
                  ${safeLabName}
                </div>
              ` : ''}
              ${showLabSubtitle && safeLabSubtitle ? `<p style="margin: 0; font-size: 10px; color: #64748b; font-weight: 600;">${safeLabSubtitle}</p>` : ''}
              ${showDoctorInfo && resolvedSupervisors.length > 0 ? `
                <div style="margin: 2px 0 0 0; font-size: 9px; color: #475569;">${resolvedSupervisors.map((s) => `<div dir="auto" style="margin-top: 1px;"><strong>${s.name}</strong>${s.title ? ` - ${s.title}` : ''}</div>`).join('')}</div>
              ` : ''}
            </div>
          </div>
          <div style="text-align: center; border-left: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; padding: 0 12px; overflow: visible;">
            ${isCustomCenter ? renderCustomLogoBlock() : (!hasCustomLogo ? (settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: 38px; max-width: 65px; object-fit: contain;" />` : `
              <div style="width: 40px; height: 40px; border-radius: 50%; background: #f0f9ff; border: 2px solid ${settings.headerBgColor || primaryCol || '#0284c7'}; display: inline-flex; align-items: center; justify-content: center; font-size: 18px;">
                🔬
              </div>
            `) : '')}
            <div style="font-size: 8px; font-weight: 800; color: ${settings.headerBgColor || primaryCol || '#0284c7'}; margin-top: 2px; letter-spacing: 0.5px;">VERIFIED LAB</div>
          </div>
          <div style="display: flex; align-items: center; gap: 10px; justify-content: flex-end;">
            <div style="text-align: left; flex: 1; min-width: 0;" dir="ltr">
              <div style="font-size: ${Math.max(13, labNameFontSize - 4)}px; font-weight: 900; color: ${settings.headerBgColor || primaryCol || '#0284c7'} !important; margin-bottom: 2px;">
                ${escapeHtml(settings.labNameEn || 'CENTRAL CLINICAL LABORATORY')}
              </div>
              <p style="margin: 0; font-size: 10px; color: #64748b; font-weight: 600;">Diagnostic &amp; Reference Services</p>
              ${showContactInfo ? `<p style="margin: 2px 0 0 0; font-size: 9px; color: #64748b;">${safeAddress} | Tel: ${safePhone}</p>` : ''}
            </div>
            ${customRightInlineHtml}
          </div>
        </div>
      </div>`;
  }

  // Pediatric & Family Care
  if (template === 'PEDIATRIC_CARE') {
    const pedStart = settings.headerBgColor || primaryCol || '#f97316';
    const pedEnd = settings.secondaryColor || '#38bdf8';
    return `
      <div class="pediatric-header-banner" style="background: linear-gradient(135deg, ${pedStart} 0%, ${pedEnd} 100%) !important; color: #ffffff !important; padding: 12px 18px; border-radius: 12px; margin-bottom: 14px; position: relative; z-index: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; overflow: visible;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; overflow: visible;">
          ${customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `
              <div style="${getLabNameStyleCss(true)} margin-bottom: 2px;">
                ${safeLabName}
              </div>
            ` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `<p style="margin: 2px 0 0 0; font-size: 10.5px; color: #fff7ed !important; font-weight: 600;">${safeLabSubtitle}</p>` : ''}
            ${showContactInfo ? `<p style="margin: 3px 0 0 0; font-size: 9.5px; color: rgba(255,255,255,0.9) !important;">${safeAddress} | ${safePhone}</p>` : ''}
          </div>
          ${customCenterInlineHtml}
          <div style="display: flex; gap: 8px; align-items: center; ${ltrRightGroupFlexCss}">
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="background: #ffffff; padding: 4px; border-radius: 6px; display: flex; flex-direction: column; align-items: center;">
                ${generateQrSvg(verifyUrl, 40)}
                <div style="font-size: 7.5px; font-weight: 900; color: #0284c7; margin-top: 1px;">VERIFY</div>
              </div>
            ` : ''}
            ${showDoctorInfo ? `
              <div style="background: rgba(255,255,255,0.2) !important; padding: 6px 10px; border-radius: 8px; text-align: left; ${supBoxMaxWidth}" dir="ltr">
                ${renderSupervisorsItems({
                  nameTag: 'h4',
                  nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 900; color: #ffffff !important; margin: 0;`,
                  titleStyle: 'font-size: 9px; color: #fff7ed !important; margin: 1px 0 0 0;',
                  dividerColor: 'rgba(255, 255, 255, 0.25)',
                })}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>`;
  }

  // Smart Digital & QR Header
  if (template === 'SMART_DIGITAL') {
    const smartBg = settings.headerBgColor || '#0f172a';
    const smartBorder = settings.secondaryColor || primaryCol || '#38bdf8';
    return `
      <div class="smart-digital-header" style="background: ${smartBg} !important; color: #ffffff !important; border-bottom: 3px solid ${smartBorder} !important; padding: 12px 18px; border-radius: 8px; margin-bottom: 14px; position: relative; z-index: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; overflow: visible;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; overflow: visible;">
          ${customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `
              <div style="${getLabNameStyleCss(true)} margin-bottom: 2px;">
                ${safeLabName}
              </div>
            ` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `<p style="margin: 2px 0 0 0; font-size: 10.5px; color: #e2e8f0 !important;">${safeLabSubtitle}</p>` : ''}
            ${showContactInfo ? `<p style="margin: 3px 0 0 0; font-size: 9.5px; color: #cbd5e1 !important;">${safeAddress} | ${safePhone}</p>` : ''}
          </div>
          ${customCenterInlineHtml}
          <div style="display: flex; gap: 10px; align-items: center; ${ltrRightGroupFlexCss}">
            <div style="background: #ffffff; padding: 4px; border-radius: 6px; text-align: center;">
              ${generateQrSvg(verifyUrl, 42)}
            </div>
            ${showDoctorInfo ? `
              <div style="background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.2); padding: 6px 10px; border-radius: 6px; text-align: left; ${supBoxMaxWidth}" dir="ltr">
                ${renderSupervisorsItems({
                  nameTag: 'h4',
                  nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 900; color: #ffffff !important; margin: 0;`,
                  titleStyle: 'font-size: 9px; color: #e2e8f0 !important; margin: 1px 0 0 0;',
                  dividerColor: 'rgba(255, 255, 255, 0.2)',
                })}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>`;
  }

  // Compact Micro Bar Template
  if (template === 'COMPACT_MICRO' || template === 'COMPACT_GRID' || template === 'COMPACT') {
    return `
      <div class="compact-micro-header" style="border-bottom: 2.5px solid ${settings.headerBgColor || primaryCol || '#2563eb'}; padding: 6px 12px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; background: #ffffff !important; position: relative; z-index: 1; overflow: visible;">
        <div style="display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0;">
          ${!hasCustomLogo ? (settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: 26px; max-width: 50px; object-fit: contain;" />` : '') : customLeftInlineHtml}
          <div>
            ${showLabName && safeLabName ? `<span style="${getLabNameStyleCss(false, settings.headerBgColor || primaryCol || '#2563eb')} margin-right: 6px;">${safeLabName}</span>` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `<span style="font-size: 9.5px; color: #64748b;">| ${safeLabSubtitle}</span>` : ''}
          </div>
        </div>
        ${customCenterInlineHtml}
        <div style="display: flex; gap: 12px; align-items: center; font-size: 9.5px; color: #475569; ${ltrRightGroupFlexCss}">
          ${showContactInfo ? `<span>📞 ${safePhone}</span>` : ''}
          ${showDoctorInfo && resolvedSupervisors.length > 0 ? `
            <div style="display: flex; flex-direction: column; gap: 1px; line-height: 1.25;">${resolvedSupervisors.map((s) => `<span dir="auto"><strong>${s.name}</strong>${s.title ? ` <span style="color:#64748b;font-size:8.5px;">(${s.title})</span>` : ''}</span>`).join('')}</div>
          ` : ''}
          ${qrEnabled && qrPosition === 'HEADER' ? generateQrSvg(verifyUrl, 32) : ''}
        </div>
        ${customRightInlineHtml}
      </div>`;
  }

  // Swiss Minimalist Clean
  if (template === 'SWISS_MINIMAL' || template === 'MINIMAL_CLEAN') {
    const swissCol = settings.headerBgColor || '#0f172a';
    return `
      <div class="swiss-minimal-header" style="border-bottom: 2.5px solid ${swissCol}; padding: 12px 10px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-end; background: #ffffff !important; position: relative; z-index: 1;">
        <div style="flex: 1; ${labNameAlignStyle}">
          
          ${showLabName && safeLabName ? `
            <div style="${getLabNameStyleCss(false, swissCol)} margin: 0; letter-spacing: -0.5px;">
              ${safeLabName}
            </div>
          ` : ''}
          ${showLabSubtitle && safeLabSubtitle ? `<p style="margin: 2px 0 0 0; font-size: 10px; color: #64748b;">${safeLabSubtitle}</p>` : ''}
          ${showContactInfo ? `<p style="margin: 2px 0 0 0; font-size: 9px; color: #94a3b8;">${safeAddress} | ${safePhone}</p>` : ''}
        </div>
        <div style="display: flex; gap: 10px; align-items: center; text-align: left;" dir="ltr">
          ${qrEnabled && qrPosition === 'HEADER' ? generateQrSvg(verifyUrl, 40) : ''}
          ${showDoctorInfo ? `
            <div style="${supBoxMaxWidth}">
              ${renderSupervisorsItems({
                nameTag: 'div',
                nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 800; color: #0f172a; margin: 0;`,
                titleStyle: 'font-size: 9px; color: #64748b; margin: 1px 0 0 0;',
                dividerColor: '#e2e8f0',
              })}
            </div>
          ` : ''}
        </div>
      </div>`;
  }

  // Multi-Accredited Enterprise
  if (template === 'MULTI_ACCREDITED') {
    return `
      <div class="multi-accredited-header" style="border-radius: 8px; overflow: hidden; margin-bottom: 14px; border: 1px solid #cbd5e1; position: relative; z-index: 1;">
        <div style="background: ${settings.headerBgColor || primaryCol || '#0c4a6e'} !important; color: #ffffff !important; padding: 12px 18px; display: flex; justify-content: space-between; align-items: center; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
          <div style="flex: 1; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `<div style="${getLabNameStyleCss(true)} margin-bottom: 2px;">${safeLabName}</div>` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10.5px; opacity: 0.9; margin-top: 2px;">${safeLabSubtitle}</div>` : ''}
            ${showContactInfo ? `<div style="font-size: 9.5px; opacity: 0.8; margin-top: 2px;">${safeAddress} | ${safePhone}</div>` : ''}
          </div>
          <div style="display: flex; gap: 8px; align-items: center;">
            ${qrEnabled && qrPosition === 'HEADER' ? generateQrSvg(verifyUrl, 40) : ''}
            ${showDoctorInfo ? `
              <div style="background: rgba(255,255,255,0.18); padding: 6px 10px; border-radius: 6px; text-align: left; ${supBoxMaxWidth}" dir="ltr">
                ${renderSupervisorsItems({
                  nameTag: 'div',
                  nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 900; color: #ffffff; margin: 0;`,
                  titleStyle: 'font-size: 9px; opacity: 0.9; margin: 1px 0 0 0;',
                  dividerColor: 'rgba(255, 255, 255, 0.25)',
                })}
              </div>
            ` : ''}
          </div>
        </div>
        <div style="background: #f0fdf4 !important; border-top: 1px solid #bbf7d0; padding: 4px 14px; display: flex; justify-content: space-around; font-size: 9.5px; font-weight: 800; color: #166534;">
          <span>🛡️ ISO 15189 Certified</span>
          <span>🏆 JCI Accredited Lab</span>
          <span>⭐ CAP Quality Participant</span>
          <span>🔬 EQAS International Quality</span>
        </div>
      </div>`;
  }

  // Bauhaus Modular Grid
  if (template === 'BAUHAUS_GRID') {
    const bauCol = settings.headerBgColor || '#0f172a';
    return `
      <div class="bauhaus-grid-header" style="display: grid; grid-template-columns: 2fr 1fr 1fr; background: #f8fafc; border: 1.5px solid ${bauCol}; border-radius: 8px; overflow: hidden; margin-bottom: 14px; position: relative; z-index: 1;">
        <div style="padding: 12px 14px; border-left: 1px solid #cbd5e1;">
          <div style="font-size: 9px; color: #64748b; font-weight: 800;">CLINICAL DIAGNOSTIC INSTITUTION</div>
          ${showLabName && safeLabName ? `<div style="${getLabNameStyleCss(false, bauCol)} margin-bottom: 2px;">${safeLabName}</div>` : ''}
          ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10px; color: #475569; margin-top: 2px;">${safeLabSubtitle}</div>` : ''}
          ${showContactInfo ? `<div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">${safeAddress} | ${safePhone}</div>` : ''}
        </div>
        <div style="padding: 12px 12px; border-left: 1px solid #cbd5e1; background: #f1f5f9; text-align: left;" dir="ltr">
          ${showDoctorInfo ? renderSupervisorsItems({
            nameTag: 'div',
            nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 900; color: #0f172a; margin: 0;`,
            titleStyle: 'font-size: 9px; color: #64748b; margin: 1px 0 0 0;',
            dividerColor: '#cbd5e1',
          }) : ''}
          ${safeLicense ? `<div style="font-size: 8.5px; color: #94a3b8; margin-top: 2px;">${safeLicense}</div>` : ''}
        </div>
        <div style="padding: 12px 12px; background: #e2e8f0; text-align: center; display: flex; flex-direction: column; justify-content: center; align-items: center;">
          ${qrEnabled && qrPosition === 'HEADER' ? generateQrSvg(verifyUrl, 38) : `
            
          `}
        </div>
      </div>`;
  }

  // Vertical Spine Accent
  if (template === 'VERTICAL_SPINE') {
    const spineStart = settings.headerBgColor || primaryCol || '#7c3aed';
    const spineEnd = settings.secondaryColor || '#4f46e5';
    return `
      <div class="vertical-spine-header" style="border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; margin-bottom: 14px; display: flex; position: relative; z-index: 1;">
        <div style="width: 14px; background: linear-gradient(180deg, ${spineStart} 0%, ${spineEnd} 100%) !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;"></div>
        <div style="flex: 1; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center;">
          <div style="flex: 1; ${labNameAlignStyle}">
            
            ${showLabName && safeLabName ? `<div style="${getLabNameStyleCss(false, spineStart)} margin-bottom: 2px;">${safeLabName}</div>` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10px; color: #64748b; margin-top: 2px;">${safeLabSubtitle}</div>` : ''}
            ${showContactInfo ? `<div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">${safeAddress} | ${safePhone}</div>` : ''}
          </div>
          <div style="display: flex; gap: 8px; align-items: center;">
            ${qrEnabled && qrPosition === 'HEADER' ? generateQrSvg(verifyUrl, 42) : ''}
            ${showDoctorInfo ? `
              <div style="border-right: 2px solid #ede9fe; padding-right: 12px; text-align: left; ${supBoxMaxWidth}" dir="ltr">
                ${renderSupervisorsItems({
                  nameTag: 'div',
                  nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 800; color: #0f172a; margin: 0;`,
                  titleStyle: 'font-size: 9px; color: #64748b; margin: 1px 0 0 0;',
                  dividerColor: '#e2e8f0',
                })}
              </div>
            ` : ''}
          </div>
        </div>
      </div>`;
  }

  // Aurora Fluid Flow
  if (template === 'AURORA_FLOW') {
    const aurStart = settings.headerBgColor || primaryCol || '#4338ca';
    const aurEnd = settings.secondaryColor || '#06b6d4';
    return `
      <div class="aurora-flow-header" style="background: linear-gradient(135deg, ${aurStart} 0%, #6366f1 50%, ${aurEnd} 100%) !important; color: #ffffff !important; padding: 14px 18px; border-radius: 12px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; position: relative; z-index: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="flex: 1; ${labNameAlignStyle}">
          
          ${showLabName && safeLabName ? `<div style="${getLabNameStyleCss(true)} margin-bottom: 2px;">${safeLabName}</div>` : ''}
          ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10px; color: #e0e7ff; margin-top: 2px;">${safeLabSubtitle}</div>` : ''}
          ${showContactInfo ? `<div style="font-size: 9px; color: #c7d2fe; margin-top: 2px;">${safeAddress} | ${safePhone}</div>` : ''}
        </div>
        <div style="display: flex; gap: 8px; align-items: center;">
          ${qrEnabled && qrPosition === 'HEADER' ? generateQrSvg(verifyUrl, 42) : ''}
          ${showDoctorInfo ? `
            <div style="background: rgba(255,255,255,0.2); padding: 6px 10px; border-radius: 8px; text-align: left; ${supBoxMaxWidth}" dir="ltr">
              ${renderSupervisorsItems({
                nameTag: 'div',
                nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 800; color: #ffffff; margin: 0;`,
                titleStyle: 'font-size: 9px; color: #e0e7ff; margin: 1px 0 0 0;',
                dividerColor: 'rgba(255, 255, 255, 0.25)',
              })}
            </div>
          ` : ''}
        </div>
      </div>`;
  }

  // Glass Capsule Split (glass_capsule)
  if (template === 'GLASS_CAPSULE') {
    const capPrimary = settings.headerBgColor || primaryCol || '#0284c7';
    const capSecondary = settings.secondaryColor || '#0d9488';
    return `
      <div class="glass-capsule-header" style="display: flex; justify-content: space-between; align-items: stretch; gap: 10px; margin-bottom: 14px; position: relative; z-index: 1; overflow: visible;">
        <div style="flex: ${isCustomCenter ? '1' : '1.5'}; min-width: 0; background: linear-gradient(135deg, ${capPrimary}14 0%, ${capSecondary}0d 100%) !important; border: 1.5px solid ${capPrimary}45; border-right: 5px solid ${capPrimary}; border-radius: 14px; padding: 10px 16px; display: flex; align-items: center; gap: 12px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; overflow: visible;">
          ${!hasCustomLogo ? `
            <div style="width: 42px; height: 42px; border-radius: 12px; background: ${capPrimary}; color: #ffffff; display: flex; align-items: center; justify-content: center; flex-shrink: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
              ${renderEmblemSvg(settings.labEmblem || 'microscope', '#ffffff', 24)}
            </div>
          ` : customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `<div style="${getLabNameStyleCss(false, capPrimary)} margin-bottom: 2px;">${safeLabName}</div>` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `<div style="font-size: 10px; font-weight: 700; color: #334155;">${safeLabSubtitle}</div>` : ''}
            ${showContactInfo ? `<div style="font-size: 9px; color: #64748b; margin-top: 2px;">${safeAddress} | ${safePhone}</div>` : ''}
          </div>
        </div>
        ${customCenterInlineHtml}
        <div style="flex: 1; min-width: 0; background: #f8fafc !important; border: 1.5px solid #cbd5e1; border-radius: 14px; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center; gap: 10px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;" dir="ltr">
          ${showDoctorInfo ? `
            <div style="text-align: left; flex: 1;">
              ${renderSupervisorsItems({
                nameTag: 'div',
                nameStyle: `font-size: ${isMultiSup ? '10.5px' : '11px'}; font-weight: 900; color: #0f172a; margin: 1px 0 0 0;`,
                titleStyle: 'font-size: 9px; color: #475569; margin: 1px 0 0 0;',
                dividerColor: '#cbd5e1',
              })}
              ${safeLicense ? `<div style="font-size: 8px; color: #64748b; margin-top: 1px;">${safeLicense}</div>` : ''}
            </div>
          ` : '<div></div>'}
          ${qrEnabled && qrPosition === 'HEADER' ? `
            <div style="background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 3px; flex-shrink: 0;">
              ${generateQrSvg(verifyUrl, 38)}
            </div>
          ` : ''}
        </div>
        ${customRightInlineHtml}
      </div>`;
  }

  // Pre-printed stationery reserved space
  if (template === 'PREPRINTED_STATIONERY') {
    return `<div style="height: ${Math.max(25, (settings.topMarginMm || 35) * 2)}px; margin-bottom: 10px;"></div>`;
  }

  // Executive Luxury Template
  if (template === 'EXECUTIVE' || template === 'EXECUTIVE_LUXURY') {
    const execStart = settings.headerBgColor || '#0f172a';
    const execEnd = settings.secondaryColor || '#1e293b';
    return `
      <div class="executive-header-banner" style="background: linear-gradient(135deg, ${execStart} 0%, ${execEnd} 100%) !important; color: #f8fafc !important; border-bottom: 3.5px solid #b45309 !important; padding: 14px 18px; border-radius: 6px; margin-bottom: 16px; position: relative; z-index: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; overflow: visible;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; overflow: visible;">
          ${customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `
              <div style="${getLabNameStyleCss(true, '#fbbf24')} margin-bottom: 2px;">
                ${!hasCustomLogo && settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: ${Math.min(36, labNameFontSize + 8)}px; max-width: 60px; object-fit: contain; margin-left: 8px; vertical-align: middle;" />` : ''}
                <span style="vertical-align: middle;">${safeLabName}</span>
              </div>
            ` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `
              <p style="margin: 2px 0 0 0; font-size: 11px; color: #cbd5e1 !important; font-weight: 600;">${safeLabSubtitle}</p>
            ` : ''}
            ${showContactInfo ? `
              <p style="margin: 4px 0 0 0; font-size: 10px; color: #94a3b8 !important;">Address: ${safeAddress} | Tel: ${safePhone} ${safeLicense ? ` | ${safeLicense}` : ''}</p>
            ` : ''}
          </div>

          ${customCenterInlineHtml}

          <div style="display: flex; gap: 10px; align-items: center; ${ltrRightGroupFlexCss}">
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="background: #ffffff; padding: 4px; border-radius: 6px; display: flex; flex-direction: column; align-items: center; box-shadow: 0 2px 6px rgba(0,0,0,0.2); -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
                ${generateQrSvg(verifyUrl, 44)}
                <div style="font-size: 8px; font-weight: 800; color: #b45309; margin-top: 2px; letter-spacing: 0.5px;">VERIFY</div>
              </div>
            ` : ''}
            ${showDoctorInfo ? `
              <div style="background: rgba(180, 83, 9, 0.22) !important; border: 1px solid #b45309; padding: 8px 12px; border-radius: 6px; text-align: left; ${supBoxMaxWidth} -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;" dir="ltr">
                ${renderSupervisorsItems({
                  fallbackName: 'Dr. Laboratory Director',
                  fallbackTitle: 'Consultant Clinical Pathologist',
                  nameTag: 'h4',
                  nameStyle: `font-size: ${isMultiSup ? '11px' : '12px'}; font-weight: 900; color: #fbbf24 !important; margin: 0;`,
                  titleStyle: 'font-size: 9.5px; color: #cbd5e1 !important; margin: 2px 0 0 0; font-weight: 600;',
                  dividerColor: 'rgba(251, 191, 36, 0.35)',
                })}
                ${safeLicense ? `<p style="font-size: 9px; color: #fef3c7 !important; margin: 2px 0 0 0;">${safeLicense}</p>` : ''}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>`;
  }

  // CBC Diagnostic Template
  if (template === 'CBC_DIAGNOSTIC' || template === 'DIAGNOSTIC_ACCENT') {
    const cbcStart = settings.headerBgColor || '#7f1d1d';
    const cbcEnd = settings.secondaryColor || '#dc2626';
    return `
      <div class="cbc-header-banner" style="background: linear-gradient(135deg, ${cbcStart} 0%, ${cbcEnd} 100%) !important; color: #ffffff !important; border-bottom: 3px solid ${cbcStart} !important; padding: 14px 18px; border-radius: 8px; margin-bottom: 16px; position: relative; z-index: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; overflow: visible;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; overflow: visible;">
          ${customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `
              <div style="${getLabNameStyleCss(true)} margin-bottom: 2px;">
                ${!hasCustomLogo && settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: ${Math.min(36, labNameFontSize + 8)}px; max-width: 60px; object-fit: contain; margin-left: 8px; vertical-align: middle;" />` : ''}
                <span style="vertical-align: middle;">${safeLabName}</span>
              </div>
            ` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `
              <p style="margin: 2px 0 0 0; font-size: 11px; color: rgba(255,255,255,0.95) !important; font-weight: 600;">${safeLabSubtitle}</p>
            ` : ''}
            ${showContactInfo ? `
              <p style="margin: 4px 0 0 0; font-size: 10px; color: rgba(255,255,255,0.85) !important;">Address: ${safeAddress} | Tel: ${safePhone} ${safeLicense ? ` | ${safeLicense}` : ''}</p>
            ` : ''}
          </div>

          ${customCenterInlineHtml}

          <div style="display: flex; gap: 10px; align-items: center; ${ltrRightGroupFlexCss}">
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="background: #ffffff; padding: 4px; border-radius: 6px; display: flex; flex-direction: column; align-items: center; box-shadow: 0 2px 6px rgba(0,0,0,0.15); -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
                ${generateQrSvg(verifyUrl, 44)}
                <div style="font-size: 8px; font-weight: 800; color: #dc2626; margin-top: 2px; letter-spacing: 0.5px;">VERIFY</div>
              </div>
            ` : ''}
            ${showDoctorInfo ? `
              <div style="background: rgba(255, 255, 255, 0.18) !important; border: 1px solid rgba(255, 255, 255, 0.3); padding: 8px 12px; border-radius: 6px; text-align: left; ${supBoxMaxWidth} -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;" dir="ltr">
                ${renderSupervisorsItems({
                  fallbackName: 'Dr. Laboratory Director',
                  fallbackTitle: 'Consultant Hematologist',
                  nameTag: 'h4',
                  nameStyle: `font-size: ${isMultiSup ? '11px' : '12px'}; font-weight: 900; color: #ffffff !important; margin: 0;`,
                  titleStyle: 'font-size: 9.5px; color: rgba(255, 255, 255, 0.92) !important; margin: 2px 0 0 0; font-weight: 600;',
                  dividerColor: 'rgba(255, 255, 255, 0.25)',
                })}
                ${safeLicense ? `<p style="font-size: 9px; color: rgba(255, 255, 255, 0.8) !important; margin: 2px 0 0 0;">${safeLicense}</p>` : ''}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>`;
  }

  // Multi-Section Specialized Template
  if (template === 'SPECIALIZED' || template === 'MULTI_SECTION') {
    const specStart = settings.headerBgColor || '#881337';
    const specEnd = settings.secondaryColor || '#e11d48';
    return `
      <div class="multi-section-header" style="background: linear-gradient(135deg, ${specStart} 0%, ${specEnd} 100%) !important; color: #ffffff !important; border-bottom: 3px solid ${specStart} !important; padding: 14px 18px; border-radius: 8px; margin-bottom: 16px; position: relative; z-index: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; overflow: visible;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; overflow: visible;">
          ${customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `
              <div style="${getLabNameStyleCss(true)} margin-bottom: 2px;">
                ${!hasCustomLogo && settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: ${Math.min(36, labNameFontSize + 8)}px; max-width: 60px; object-fit: contain; margin-left: 8px; vertical-align: middle;" />` : ''}
                <span style="vertical-align: middle;">${safeLabName}</span>
              </div>
            ` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `
              <p style="margin: 2px 0 0 0; font-size: 11px; color: rgba(255,255,255,0.95) !important; font-weight: 600;">${safeLabSubtitle}</p>
            ` : ''}
            ${showContactInfo ? `
              <p style="margin: 4px 0 0 0; font-size: 10px; color: rgba(255,255,255,0.85) !important;">Address: ${safeAddress} | Tel: ${safePhone} ${safeLicense ? ` | ${safeLicense}` : ''}</p>
            ` : ''}
          </div>

          ${customCenterInlineHtml}

          <div style="display: flex; gap: 10px; align-items: center; ${ltrRightGroupFlexCss}">
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="background: #ffffff; padding: 4px; border-radius: 6px; display: flex; flex-direction: column; align-items: center; box-shadow: 0 2px 6px rgba(0,0,0,0.15); -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
                ${generateQrSvg(verifyUrl, 44)}
                <div style="font-size: 8px; font-weight: 800; color: #e11d48; margin-top: 2px; letter-spacing: 0.5px;">VERIFY</div>
              </div>
            ` : ''}
            ${showDoctorInfo ? `
              <div style="background: rgba(255, 255, 255, 0.18) !important; border: 1px solid rgba(255, 255, 255, 0.3); padding: 8px 12px; border-radius: 6px; text-align: left; ${supBoxMaxWidth} -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;" dir="ltr">
                ${renderSupervisorsItems({
                  fallbackName: 'Dr. Laboratory Director',
                  fallbackTitle: 'Consultant Pathologist',
                  nameTag: 'h4',
                  nameStyle: `font-size: ${isMultiSup ? '11px' : '12px'}; font-weight: 900; color: #ffffff !important; margin: 0;`,
                  titleStyle: 'font-size: 9.5px; color: rgba(255, 255, 255, 0.92) !important; margin: 2px 0 0 0; font-weight: 600;',
                  dividerColor: 'rgba(255, 255, 255, 0.25)',
                })}
                ${safeLicense ? `<p style="font-size: 9px; color: rgba(255, 255, 255, 0.8) !important; margin: 2px 0 0 0;">${safeLicense}</p>` : ''}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>`;
  }

  // Royal Classic Template
  if (template === 'ROYAL_CLASSIC') {
    const royalCol = settings.headerBgColor || primaryCol || '#1e3a8a';
    return `
      <div class="royal-classic-header" style="border: 2px solid ${royalCol}; border-radius: 8px; padding: 14px 18px; margin-bottom: 16px; background: #f8fafc !important; position: relative; z-index: 1; overflow: visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; overflow: visible;">
          ${customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `
              <div style="${getLabNameStyleCss(false, royalCol)} margin-bottom: 2px;">
                ${!hasCustomLogo && settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: ${Math.min(36, labNameFontSize + 8)}px; max-width: 60px; object-fit: contain; margin-left: 8px; vertical-align: middle;" />` : ''}
                <span style="vertical-align: middle;">${safeLabName}</span>
              </div>
            ` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `
              <p style="margin: 2px 0 0 0; font-size: 11px; color: #475569 !important; font-weight: 600;">${safeLabSubtitle}</p>
            ` : ''}
            ${showContactInfo ? `
              <p style="margin: 4px 0 0 0; font-size: 10px; color: #64748b !important;">Address: ${safeAddress} | Tel: ${safePhone} ${safeLicense ? ` | ${safeLicense}` : ''}</p>
            ` : ''}
          </div>

          ${customCenterInlineHtml}

          <div style="display: flex; gap: 10px; align-items: center; ${ltrRightGroupFlexCss}">
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="background: #ffffff; padding: 4px; border: 1px solid ${royalCol}; border-radius: 6px; display: flex; flex-direction: column; align-items: center;">
                ${generateQrSvg(verifyUrl, 44)}
                <div style="font-size: 8px; font-weight: 800; color: ${royalCol}; margin-top: 2px; letter-spacing: 0.5px;">VERIFY</div>
              </div>
            ` : ''}
            ${showDoctorInfo ? `
              <div style="background: #ffffff; border: 1.5px solid ${royalCol}; padding: 8px 12px; border-radius: 6px; text-align: left; ${supBoxMaxWidth}" dir="ltr">
                ${renderSupervisorsItems({
                  fallbackName: 'Dr. Laboratory Director',
                  fallbackTitle: 'Consultant Clinical Pathologist',
                  nameTag: 'h4',
                  nameStyle: `font-size: ${isMultiSup ? '11px' : '12px'}; font-weight: 900; color: ${royalCol} !important; margin: 0;`,
                  titleStyle: 'font-size: 9.5px; color: #475569 !important; margin: 2px 0 0 0; font-weight: 600;',
                  dividerColor: '#e2e8f0',
                })}
                ${safeLicense ? `<p style="font-size: 9px; color: #64748b !important; margin: 2px 0 0 0;">${safeLicense}</p>` : ''}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>`;
  }

  // Monochrome Laser Template
  if (template === 'BLACK_WHITE' || template === 'MONOCHROME_LASER' || template === 'ECO_MONOCHROME') {
    return `
      <div class="mono-header-banner" style="background: #000000 !important; color: #ffffff !important; border: 2px solid #000000; padding: 14px 18px; margin-bottom: 16px; position: relative; z-index: 1; overflow: visible; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; overflow: visible;">
          ${customLeftInlineHtml}
          <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
            ${showLabName && safeLabName ? `
              <div style="${getLabNameStyleCss(true, '#ffffff')} margin-bottom: 2px;">
                ${!hasCustomLogo && settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: ${Math.min(36, labNameFontSize + 8)}px; max-width: 60px; object-fit: contain; margin-left: 8px; vertical-align: middle; filter: grayscale(100%);" />` : ''}
                <span style="vertical-align: middle;">${safeLabName}</span>
              </div>
            ` : ''}
            ${showLabSubtitle && safeLabSubtitle ? `
              <p style="margin: 2px 0 0 0; font-size: 11px; color: #e2e8f0 !important; font-weight: 600;">${safeLabSubtitle}</p>
            ` : ''}
            ${showContactInfo ? `
              <p style="margin: 4px 0 0 0; font-size: 10px; color: #cbd5e1 !important;">Address: ${safeAddress} | Tel: ${safePhone} ${safeLicense ? ` | ${safeLicense}` : ''}</p>
            ` : ''}
          </div>

          ${customCenterInlineHtml}

          <div style="display: flex; gap: 10px; align-items: center; ${ltrRightGroupFlexCss}">
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="background: #ffffff; padding: 4px; border: 1px solid #000; border-radius: 4px; display: flex; flex-direction: column; align-items: center;">
                ${generateQrSvg(verifyUrl, 44)}
                <div style="font-size: 8px; font-weight: 900; color: #000000; margin-top: 2px; letter-spacing: 0.5px;">VERIFY</div>
              </div>
            ` : ''}
            ${showDoctorInfo ? `
              <div style="background: #000000; border: 1px solid #ffffff; padding: 8px 12px; border-radius: 4px; text-align: left; ${supBoxMaxWidth}" dir="ltr">
                ${renderSupervisorsItems({
                  fallbackName: 'Dr. Laboratory Director',
                  fallbackTitle: 'Consultant Clinical Pathologist',
                  nameTag: 'h4',
                  nameStyle: `font-size: ${isMultiSup ? '11px' : '12px'}; font-weight: 900; color: #ffffff !important; margin: 0;`,
                  titleStyle: 'font-size: 9.5px; color: #e2e8f0 !important; margin: 2px 0 0 0;',
                  dividerColor: 'rgba(255, 255, 255, 0.3)',
                })}
                ${safeLicense ? `<p style="font-size: 9px; color: #cbd5e1 !important; margin: 2px 0 0 0;">${safeLicense}</p>` : ''}
              </div>
            ` : ''}
          </div>
          ${customRightInlineHtml}
        </div>
      </div>`;
  }

  if (!hasCustomLogo) {
    return `
    <div class="header-border" style="display: flex; justify-content: space-between; align-items: flex-start; padding-top: ${Math.max(0, effPadY - 8)}px; padding-bottom: ${effPadY}px; margin-bottom: 16px; position: relative; z-index: 1;">
      <div style="flex: 1; ${labNameAlignStyle}">
        ${showLabName && safeLabName ? `
          <h1 style="margin: 0; ${getLabNameStyleCss(false)}">
            ${!isLogoNone && !isLogoLibrary && settings.logoUrl ? `<img src="${escapeHtml(settings.logoUrl)}" alt="Logo" style="height: ${Math.min(36, labNameFontSize + 8)}px; max-width: 60px; object-fit: contain; margin-left: 8px; vertical-align: middle;" />` : (isLogoLibrary ? `<span style="display:inline-flex; vertical-align:middle; margin-left:8px;">${renderModernLogo(pCol, Math.min(34, labNameFontSize + 8), 'transparent')}</span>` : '')}
            <span style="vertical-align: middle;">${safeLabName}</span>
          </h1>
        ` : ''}
        ${showLabSubtitle && safeLabSubtitle ? `
          <p style="margin: 3px 0 0 0; font-size: 11.5px; color: #64748b; font-weight: 600;">${safeLabSubtitle}</p>
        ` : ''}
        ${renderExtraIdentityLines(false)}
        ${showContactInfo ? `
          <p style="margin: 4px 0 0 0; font-size: 11px; color: #475569;">Address: ${safeAddress} | Tel: ${safePhone}</p>
        ` : ''}
      </div>

      ${(showDoctorInfo || (qrEnabled && qrPosition === 'HEADER') || (barcodeEnabled && barcodePosition === 'HEADER')) ? `
        <div style="display: flex; align-items: center; gap: 12px; margin-right: 16px;">
          ${renderHeaderBarcodeBadge()}
          ${qrEnabled && qrPosition === 'HEADER' ? `
            <div style="text-align: center;">
              ${generateQrSvg(verifyUrl, 44)}
              <div style="font-size: 9px; color: #64748b; margin-top: 2px;">Scan to Verify</div>
            </div>
          ` : ''}

          ${showDoctorInfo ? `
            <div style="text-align: left; ${supBoxMaxWidth}" dir="ltr">
              ${renderSupervisorsItems({
                fallbackName: 'Laboratory Director',
                fallbackTitle: 'Consultant Clinical Pathologist',
                nameTag: 'div',
                nameStyle: `font-size: ${isMultiSup ? '11.5px' : '13px'}; font-weight: 800; color: #0f172a; margin: 0;`,
                titleStyle: 'font-size: 10.5px; color: #64748b; margin: 1px 0 0 0;',
                dividerColor: '#cbd5e1',
              })}
              ${safeLicense ? `<div style="font-size: 10px; color: #94a3b8; margin-top: 2px;">${safeLicense}</div>` : ""}
            </div>
          ` : ''}
        </div>
      ` : ''}
    </div>`;
  }

  // Custom Logo in Classic / Other Templates (inline same-row left / center / right)
  return `
    <div class="header-border" style="padding-top: ${Math.max(0, effPadY - 8)}px; padding-bottom: ${effPadY}px; margin-bottom: 16px; position: relative; z-index: 1; overflow: visible;">
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; overflow: visible;">
        ${customLeftInlineHtml}
        <div style="flex: 1; min-width: 0; ${labNameAlignStyle}">
          ${showLabName && safeLabName ? `
            <h1 style="margin: 0; ${getLabNameStyleCss(false)}">
              <span style="vertical-align: middle;">${safeLabName}</span>
            </h1>
          ` : ''}
          ${showLabSubtitle && safeLabSubtitle ? `
            <p style="margin: 3px 0 0 0; font-size: 11.5px; color: #64748b; font-weight: 600;">${safeLabSubtitle}</p>
          ` : ''}
          ${renderExtraIdentityLines(false)}
          ${showContactInfo ? `
            <p style="margin: 4px 0 0 0; font-size: 11px; color: #475569;">Address: ${safeAddress} | Tel: ${safePhone}</p>
          ` : ''}
        </div>

        ${customCenterInlineHtml}

        ${(showDoctorInfo || (qrEnabled && qrPosition === 'HEADER') || (barcodeEnabled && barcodePosition === 'HEADER') || isCustomCenter) ? `
          <div style="display: flex; align-items: center; gap: 12px; ${ltrRightGroupFlexCss}">
            ${renderHeaderBarcodeBadge()}
            ${qrEnabled && qrPosition === 'HEADER' ? `
              <div style="text-align: center;">
                ${generateQrSvg(verifyUrl, 44)}
                <div style="font-size: 9px; color: #64748b; margin-top: 2px;">Scan to Verify</div>
              </div>
            ` : ''}

            ${showDoctorInfo ? `
              <div style="text-align: left; ${supBoxMaxWidth}" dir="ltr">
                ${renderSupervisorsItems({
                  fallbackName: 'Laboratory Director',
                  fallbackTitle: 'Consultant Clinical Pathologist',
                  nameTag: 'div',
                  nameStyle: `font-size: ${isMultiSup ? '11.5px' : '13px'}; font-weight: 800; color: #0f172a; margin: 0;`,
                  titleStyle: 'font-size: 10.5px; color: #64748b; margin: 1px 0 0 0;',
                  dividerColor: '#cbd5e1',
                })}
                ${safeLicense ? `<div style="font-size: 10px; color: #94a3b8; margin-top: 2px;">${safeLicense}</div>` : ""}
              </div>
            ` : ''}
          </div>
        ` : ''}
        ${customRightInlineHtml}
      </div>
    </div>`;
}

export interface PatientMetaBoxParams {
  showPatientBox: boolean;
  safePatientName: string;
  safeDoctorName: string;
  companyName?: string;
  clinicalAge: string;
  gender: string;
  sampleNumber: any;
  primaryCol: string;
  createdAt: string;
  settings?: any;
  paperSize?: 'A4' | 'A5';
  reportVersion?: number;
  lastAmendmentReason?: string | null;
  amendedAt?: string | null;
}

export function renderAmendedReportBanner(params: {
  reportVersion?: number;
  lastAmendmentReason?: string | null;
  amendedAt?: string | null;
  paperSize?: 'A4' | 'A5';
}): string {
  const ver = Number(params.reportVersion || 1);
  if (!Number.isFinite(ver) || ver <= 1) return '';
  const isA5 = params.paperSize === 'A5';
  const safeReason = escapeHtml(
    String(params.lastAmendmentReason || 'Clinical revision').trim()
  );
  const safeDate = params.amendedAt ? escapeHtml(formatEnglishDate(params.amendedAt)) : '';
  return `
    <div class="amended-report-banner" style="width: 100%; max-width: 100%; box-sizing: border-box; background: #fffbeb; border: 1.5px solid #d97706; border-left: 5px solid #b45309; border-radius: 5px; padding: ${isA5 ? '4px 8px' : '6px 10px'}; margin-bottom: ${isA5 ? '7px' : '10px'}; color: #78350f; font-size: ${isA5 ? '9.5px' : '10.5px'}; line-height: 1.35; position: relative; z-index: 2;" dir="ltr">
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
        <strong style="color: #92400e; letter-spacing: 0.3px;">&#9888; AMENDED / REVISED REPORT (Rev #${Math.trunc(ver)})</strong>
        ${safeDate ? `<span style="font-family: monospace; font-size: ${isA5 ? '8.5px' : '9.5px'}; color: #92400e;">Revised: ${safeDate}</span>` : ''}
      </div>
      <div style="margin-top: 2px; color: #78350f;"><strong>Reason:</strong> ${safeReason}</div>
    </div>
  `;
}

export function renderPatientMetaBox(params: PatientMetaBoxParams): string {
  const {
    showPatientBox,
    safePatientName,
    safeDoctorName,
    companyName,
    clinicalAge,
    gender,
    sampleNumber,
    primaryCol,
    createdAt,
    settings,
    paperSize,
    reportVersion,
    lastAmendmentReason,
    amendedAt,
  } = params;

  const amendedBannerHtml = renderAmendedReportBanner({
    reportVersion,
    lastAmendmentReason,
    amendedAt,
    paperSize: (paperSize || settings?.paperSize) === 'A5' ? 'A5' : 'A4',
  });

  if (!showPatientBox) return amendedBannerHtml;

  const isA5 = (paperSize || settings?.paperSize) === 'A5';
  const baseNameNum = Number(settings?.patientNameFontSize) || 12;
  const baseInfoNum = Number(settings?.patientInfoFontSize) || 11;
  const nameSize = `${isA5 ? Math.max(10, Math.round(baseNameNum - 1.5)) : baseNameNum}px`;
  const infoSize = `${isA5 ? Math.max(9.5, Math.round(baseInfoNum - 1.5)) : baseInfoNum}px`;

  const layout = settings?.patientLayout || (settings?.reportTemplate === 'INDIAN_DUAL_WING' || settings?.reportTemplate === 'DR_LAL_CLINICAL' ? 'grid' : 'grid');
  const safePrimaryCol = sanitizeCssColor(primaryCol, '#0284c7');
  const boxBorder = sanitizeCssColor(settings?.borderColor, '#cbd5e1');
  const classicBoxBorder = sanitizeCssColor(settings?.borderColor, '#0f172a');
  const importedPackSampleIdColor = resolveImportedAppearanceSampleIdColor(settings, safePrimaryCol);
  const sampleIdColor = importedPackSampleIdColor
    ? sanitizeCssColor(importedPackSampleIdColor, '#0f172a')
    : sanitizeCssColor(settings?.headerBgColor, safePrimaryCol);
  const barcodeEnabled = settings?.showBarcode !== false;
  const barcodePosition = String(settings?.barcodePosition || 'HEADER').toUpperCase();
  const showPatientBarcode = barcodeEnabled && barcodePosition === 'PATIENT_BOX';
  const resolvedBarcodeCode = toEnglishDigits(String(sampleNumber ?? settings?.sampleNumber ?? `LAB-${new Date().getFullYear()}-001`)).trim() || `LAB-${new Date().getFullYear()}-001`;
  const patientBarcodeHtml = showPatientBarcode
    ? generateBarcodePatternSvg(resolvedBarcodeCode, { compact: true, maxWidth: isA5 ? '88px' : '124px', lightBg: true })
    : '';

  // Layout 0: Single-Line Editorial Ribbon (Sana Albarq Print-House Style)
  if (layout === 'editorial_ribbon') {
    return `
      ${amendedBannerHtml}
      <div class="patient-meta-box" style="width: 100%; max-width: 100%; box-sizing: border-box; border-top: 1.5px solid ${safePrimaryCol}55; border-bottom: 1.5px solid ${safePrimaryCol}55; background: ${safePrimaryCol}07; padding: ${isA5 ? '5px 8px' : '7px 12px'}; margin-bottom: ${isA5 ? '8px' : '13px'}; display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: ${infoSize}; color: #0f172a; position: relative; z-index: 1;" dir="ltr">
        <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 14px; flex: 1;">
          <div><span style="font-size: 8.5px; color: #64748b; font-weight: 700; letter-spacing: 0.4px;">PATIENT NAME </span><strong style="font-size: ${nameSize}; color: #0f172a;">${safePatientName}</strong></div>
          <div><span style="font-size: 8.5px; color: #64748b; font-weight: 700;">VISIT NO. </span><strong style="color: ${sampleIdColor}; font-family: monospace;">#${toEnglishDigits(sampleNumber)}</strong></div>
          <div><span style="font-size: 8.5px; color: #64748b; font-weight: 700;">AGE / SEX </span><strong>${clinicalAge} / ${gender === 'FEMALE' ? 'Female' : 'Male'}</strong></div>
          <div><span style="font-size: 8.5px; color: #64748b; font-weight: 700;">VISIT DATE </span><strong style="font-family: monospace;">${formatEnglishDate(createdAt)}</strong></div>
          ${safeDoctorName ? `<div><span style="font-size: 8.5px; color: #64748b; font-weight: 700;">REF. BY </span><strong>${safeDoctorName}</strong></div>` : ''}
        </div>
        ${showPatientBarcode ? `<div style="flex-shrink: 0;">${patientBarcodeHtml}</div>` : ''}
      </div>
    `;
  }

  // Layout 1: 3-Row Comprehensive Grid (Default & Indian Standard)
  if (layout === 'grid') {
    return `
      ${amendedBannerHtml}
      <div class="patient-meta-box" style="width: 100%; max-width: 100%; box-sizing: border-box; border: 1px solid ${boxBorder}; border-radius: 6px; overflow: hidden; margin-bottom: ${isA5 ? '8px' : '14px'}; font-size: ${infoSize}; background: #f8fafc; position: relative; z-index: 1; ${showPatientBarcode ? 'display: flex; align-items: stretch;' : ''}" dir="ltr">
        <table style="width: 100%; min-width: 0; border-collapse: collapse; text-align: left; font-size: ${infoSize}; ${showPatientBarcode ? 'flex: 1;' : ''}">
          <tbody>
            <tr style="border-bottom: 1px solid ${boxBorder};">
              <td style="padding: 4px 8px; width: 22%; background: #f1f5f9; color: #475569; font-weight: 600;">Patient Name:</td>
              <td style="padding: 4px 8px; width: 28%; font-weight: 800; color: #0f172a; font-size: ${nameSize};">${safePatientName}</td>
              <td style="padding: 4px 8px; width: 22%; background: #f1f5f9; color: #475569; font-weight: 600;">Sample ID:</td>
              <td style="padding: 4px 8px; width: 28%; font-weight: 800; color: ${sampleIdColor}; font-family: monospace;">#${toEnglishDigits(sampleNumber)}</td>
            </tr>
            <tr style="border-bottom: 1px solid ${boxBorder};">
              <td style="padding: 4px 8px; background: #f1f5f9; color: #475569; font-weight: 600;">Age / Sex:</td>
              <td style="padding: 4px 8px; font-weight: 700; color: #1e293b;">${clinicalAge} / ${gender === 'FEMALE' ? 'Female' : 'Male'}</td>
              <td style="padding: 4px 8px; background: #f1f5f9; color: #475569; font-weight: 600;">Referred By:</td>
              <td style="padding: 4px 8px; font-weight: 700; color: #1e293b;">${safeDoctorName}${companyName ? ` <span style="color: #0369a1; font-size: 10px; font-weight: 700;">(${escapeHtml(companyName)})</span>` : ''}</td>
            </tr>
            <tr>
              <td style="padding: 4px 8px; background: #f1f5f9; color: #475569; font-weight: 600;">Collection Date:</td>
              <td style="padding: 4px 8px; color: #334155; font-family: monospace;">${formatEnglishDate(createdAt)}</td>
              <td style="padding: 4px 8px; background: #f1f5f9; color: #475569; font-weight: 600;">Report Status:</td>
              <td style="padding: 4px 8px; font-weight: 800; color: #16a34a;"><span style="background: #dcfce7; color: #15803d; padding: 1px 6px; border-radius: 4px; font-size: 10px;">Verified (Final)</span></td>
            </tr>
          </tbody>
        </table>
        ${showPatientBarcode ? `<div style="border-left: 1px solid ${boxBorder}; padding: 4px 8px; display: flex; align-items: center; justify-content: center; background: #ffffff; flex-shrink: 0;">${patientBarcodeHtml}</div>` : ''}
      </div>
    `;
  }

  // Layout 2: Modern 3 Floating Cards
  if (layout === 'cards') {
    return `
      ${amendedBannerHtml}
      <div class="patient-meta-box" style="width: 100%; max-width: 100%; box-sizing: border-box; display: grid; grid-template-columns: ${showPatientBarcode ? (isA5 ? 'minmax(0, 1.15fr) minmax(0, 1fr) minmax(0, 0.95fr) auto' : 'minmax(0, 1.35fr) minmax(0, 1.1fr) minmax(0, 1fr) auto') : 'minmax(0, 1.4fr) minmax(0, 1.2fr) minmax(0, 1.2fr)'}; gap: ${isA5 ? '5px' : '8px'}; margin-bottom: ${isA5 ? '8px' : '14px'}; font-size: ${infoSize}; position: relative; z-index: 1;" dir="ltr">
        <div style="min-width: 0; overflow-wrap: anywhere; background: #f8fafc; border: 1px solid ${boxBorder}; border-radius: 6px; padding: ${isA5 ? '5px 7px' : '6px 10px'};">
          <div style="color: #64748b; font-size: 9.5px; font-weight: 600;">Patient Name:</div>
          <div style="font-weight: 800; color: #0f172a; font-size: ${nameSize};">${safePatientName}</div>
          <div style="color: #475569; font-size: ${infoSize}; margin-top: 2px;">Age / Sex: <strong>${clinicalAge} / ${gender === 'FEMALE' ? 'Female' : 'Male'}</strong></div>
        </div>
        <div style="min-width: 0; overflow-wrap: anywhere; background: #f8fafc; border: 1px solid ${boxBorder}; border-radius: 6px; padding: ${isA5 ? '5px 7px' : '6px 10px'};">
          <div style="color: #64748b; font-size: 9.5px; font-weight: 600;">Referred By:</div>
          <div style="font-weight: 700; color: #0f172a; font-size: ${infoSize};">${safeDoctorName}</div>
          <div style="color: #64748b; font-size: 9.5px; margin-top: 2px;">Date: <span style="color: #334155;">${formatEnglishDate(createdAt)}</span></div>
          ${companyName ? `<div style="color: #0369a1; font-size: 9.5px; margin-top: 2px; font-weight: 700;">Company: ${escapeHtml(companyName)}</div>` : ''}
        </div>
        <div style="min-width: 0; overflow-wrap: anywhere; background: #f8fafc; border: 1px solid ${boxBorder}; border-radius: 6px; padding: ${isA5 ? '5px 7px' : '6px 10px'}; display: flex; flex-direction: column; justify-content: space-between;">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 4px; flex-wrap: wrap;">
            <span style="color: #64748b; font-size: 9.5px; font-weight: 600; white-space: nowrap;">Sample ID:</span>
            <strong style="color: ${sampleIdColor}; font-size: ${infoSize}; font-family: monospace;">#${toEnglishDigits(sampleNumber)}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 4px; flex-wrap: wrap; margin-top: 4px;">
            <span style="color: #64748b; font-size: 9.5px; white-space: nowrap;">Status:</span>
            <span style="color: #16a34a; font-weight: 800; font-size: ${isA5 ? '9.5px' : '10.5px'}; white-space: nowrap;">Verified (Final)</span>
          </div>
        </div>
        ${showPatientBarcode ? `<div style="background: #ffffff; border: 1px solid ${boxBorder}; border-radius: 6px; padding: 4px 5px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">${patientBarcodeHtml}</div>` : ''}
      </div>
    `;
  }

  // Layout 3: Compact 2-Line Ribbon
  if (layout === 'compact') {
    return `
      ${amendedBannerHtml}
      <div class="patient-meta-box" style="background: #f8fafc; border: 1px solid ${boxBorder}; border-radius: 6px; padding: ${isA5 ? '4px 8px' : '5px 10px'}; margin-bottom: ${isA5 ? '8px' : '12px'}; font-size: ${infoSize}; position: relative; z-index: 1; ${showPatientBarcode ? 'display: flex; align-items: center; gap: 10px;' : ''}" dir="ltr">
        <div style="${showPatientBarcode ? 'flex: 1; min-width: 0;' : ''}">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; border-bottom: 1px dashed ${boxBorder}; padding-bottom: 3px;">
            <div><span style="color: #64748b;">Patient Name: </span><strong style="color: #0f172a; font-size: ${nameSize};">${safePatientName}</strong> (${clinicalAge} / ${gender === 'FEMALE' ? 'Female' : 'Male'})</div>
            <div style="white-space: nowrap;"><span style="color: #64748b;">Sample ID: </span><strong style="color: ${sampleIdColor}; font-family: monospace;">#${toEnglishDigits(sampleNumber)}</strong></div>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 3px; font-size: ${infoSize};">
            <div><span style="color: #64748b;">Referred By: </span><strong style="color: #334155;">${safeDoctorName}</strong></div>
            <div><span style="color: #64748b;">Date: </span>${formatEnglishDate(createdAt)} | <strong style="color: #16a34a;">Verified (Final)</strong></div>
          </div>
        </div>
        ${showPatientBarcode ? `<div style="flex-shrink: 0;">${patientBarcodeHtml}</div>` : ''}
      </div>
    `;
  }

  // Layout 4: Classic Boxed Grid
  return `
    ${amendedBannerHtml}
    <div class="patient-meta-box" style="background: #ffffff; border: 1.5px solid ${classicBoxBorder}; border-radius: 4px; padding: ${isA5 ? '5px 8px' : '8px 12px'}; margin-bottom: ${isA5 ? '8px' : '14px'}; font-size: ${infoSize}; position: relative; z-index: 1; ${showPatientBarcode ? 'display: flex; align-items: center; gap: 10px;' : ''}" dir="ltr">
      <div style="${showPatientBarcode ? 'flex: 1;' : ''}">
        <div style="display: grid; grid-template-columns: 1.5fr 1fr 1fr; gap: 8px; border-bottom: 1px solid ${boxBorder}; padding-bottom: 4px;">
          <div><span style="color: #64748b;">Patient Name: </span><strong style="color: #0f172a; font-size: ${nameSize};">${safePatientName}</strong></div>
          <div><span style="color: #64748b;">Age / Sex: </span><strong style="color: #0f172a;">${clinicalAge} / ${gender === 'FEMALE' ? 'Female' : 'Male'}</strong></div>
          <div><span style="color: #64748b;">Sample ID: </span><strong style="color: ${sampleIdColor}; font-family: monospace;">#${toEnglishDigits(sampleNumber)}</strong></div>
        </div>
        <div style="display: grid; grid-template-columns: 1.5fr 1fr 1fr; gap: 8px; margin-top: 4px; font-size: ${infoSize}; color: #475569;">
          <div><span style="color: #64748b;">Referred By: </span><strong>${safeDoctorName}</strong></div>
          <div><span style="color: #64748b;">Date: </span><span>${formatEnglishDate(createdAt)}</span></div>
          <div><span style="color: #64748b;">Status: </span><strong style="color: #16a34a;">Verified (Final)</strong></div>
        </div>
      </div>
      ${showPatientBarcode ? `<div style="flex-shrink: 0;">${patientBarcodeHtml}</div>` : ''}
    </div>`;
}
