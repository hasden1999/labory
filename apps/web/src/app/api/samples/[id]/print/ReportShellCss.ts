/**
 * ReportShellCss: Single-Source-of-Truth Millimeter CSS & Offline Font Builder
 * Consumed identically by Preview (/api/templates/preview), Real Sample Print (/api/samples/[id]/print),
 * PDF Export, WhatsApp PNG Images, and Blank/Letterhead Print (/api/templates/blank/print).
 */

import {
  buildReportFontFacesCss,
  isArchitecturalTemplate,
  isModernCuratedTemplate,
  resolveReportFontCss,
} from '@lab-manager/domain';
import { sanitizeCssColor } from './PrintHeader';

export interface UnifiedShellCssParams {
  settings: any;
  template: string;
  paperSize: 'A4' | 'A5';
  topMm: number;
  rightMm: number;
  bottomMm: number;
  leftMm: number;
  primaryCol: string;
  formBgColor: string;
  headerBgColor: string;
  headerTextColor: string;
  textColor: string;
  borderColor: string;
  showReportBorder: boolean;
  hasLetterheadBg: boolean;
  safeLetterheadUrl: string;
  bodyFontSize: string;
  tableFontSize: string;
  tableCellPadding: string;
}

export function buildUnifiedFontSystemCss(settings: any): {
  fontFacesCss: string;
  bodyFontCss: string;
  headerFontCss: string;
} {
  const bodyFontId = String(settings?.fontFamily || 'Tajawal');
  const rawHeaderFont = settings?.headerFontFamily ? String(settings.headerFontFamily).trim() : '';
  const headerFontId = rawHeaderFont && rawHeaderFont !== 'SAME' ? rawHeaderFont : bodyFontId;

  const fontFacesCss = buildReportFontFacesCss([bodyFontId, headerFontId], '/fonts');
  const bodyFontCss = resolveReportFontCss(bodyFontId);
  const headerFontCss = resolveReportFontCss(headerFontId);

  return { fontFacesCss, bodyFontCss, headerFontCss };
}

export function buildUnifiedTemplateThemeCss(params: UnifiedShellCssParams): string {
  const {
    settings,
    template,
    primaryCol,
    formBgColor,
    headerBgColor,
    headerTextColor,
    textColor,
    borderColor,
    showReportBorder,
    hasLetterheadBg,
  } = params;

  const p = sanitizeCssColor(primaryCol, '#0284c7');
  const secCol = sanitizeCssColor(settings?.secondaryColor, '#06b6d4');
  const hBg = sanitizeCssColor(headerBgColor, p);
  const hTxt = sanitizeCssColor(headerTextColor, '#ffffff');
  const bg = sanitizeCssColor(formBgColor, '#ffffff');
  const txt = sanitizeCssColor(textColor, '#0f172a');
  const bdr = sanitizeCssColor(borderColor, '#e2e8f0');

  const isArch = isArchitecturalTemplate(template) || isArchitecturalTemplate(settings?.headerStyle);
  const fullGrid = settings?.tableFullGrid === true || settings?.tableStyle === 'grid';
  const isBwArrows = settings?.printColorMode === 'BW_ARROWS';
  const rawSpecialFs = Number(settings?.specialFormFontSize ?? settings?.print_special_form_font_size ?? 14);
  const specialFormFontSizePx = Number.isFinite(rawSpecialFs) ? Math.min(18, Math.max(10, rawSpecialFs)) : 14;

  const rawBorderNorm = String(settings?.borderColor || borderColor || '').trim().toLowerCase();
  const hasCustomBorderColor = Boolean(
    rawBorderNorm && rawBorderNorm !== '#e2e8f0' && rawBorderNorm !== '#cbd5e1'
  );
  const explicitTableHead = typeof settings?.tableHeadStyle === 'string' ? settings.tableHeadStyle.trim() : '';

  const resolveTableHeadCss = (defaultMode: 'editorial_tint' | 'gradient' | 'solid_dark' | 'journal_rules' | 'classic_solid'): string => {
    const mode = explicitTableHead || defaultMode;
    if (mode === 'editorial_tint') {
      return `background: ${hBg}14 !important; color: ${hBg} !important; border-top: 1.5px solid ${hBg} !important; border-bottom: 1.5px solid ${hBg} !important;`;
    }
    if (mode === 'gradient') {
      return `background: linear-gradient(90deg, ${hBg}, ${secCol}) !important; color: ${hTxt} !important;`;
    }
    if (mode === 'journal_rules') {
      return `background: transparent !important; color: #0f172a !important; border-top: 2.2px solid ${hBg} !important; border-bottom: 1.5px solid ${hBg} !important;`;
    }
    if (mode === 'solid_dark') {
      if (template === 'NAVY_GOLD_PRESTIGE') {
        const navyHeadBg = settings?.headerBgColor ? hBg : '#0b132b';
        const goldHeadTxt =
          settings?.headerTextColor && String(settings.headerTextColor).trim().toLowerCase() !== '#ffffff'
            ? hTxt
            : '#fde68a';
        return `background: ${navyHeadBg} !important; color: ${goldHeadTxt} !important;`;
      }
      if (template === 'MINIMAL_PURE_LINE' || template === 'BLACK_WHITE' || template === 'MONOCHROME_LASER') {
        return `background: #000000 !important; color: #ffffff !important;`;
      }
      if (!isArch && template === 'CLASSIC') {
        return `background: ${hBg} !important; color: ${hTxt} !important;`;
      }
      return `background: #0f172a !important; color: #ffffff !important;`;
    }
    return `background: ${hBg} !important; color: ${hTxt} !important;`;
  };

  let cardBorderCss = 'border: none !important; border-radius: 0px !important;';
  let headerBorderCss = `border-bottom: 2.5px solid ${bdr} !important;`;
  let thStyle = '';
  let extraBaseCss = '';

  if (isArch) {
    if (showReportBorder && !hasLetterheadBg) {
      cardBorderCss = `border: 1.5px solid ${isBwArrows ? '#000000' : bdr} !important; border-radius: 0px;`;
    }
    thStyle = resolveTableHeadCss('editorial_tint');
  } else if (template === 'NAVY_GOLD_PRESTIGE') {
    const goldBorder = sanitizeCssColor(settings?.secondaryColor, '#d97706');
    if (showReportBorder && !hasLetterheadBg) {
      cardBorderCss = isBwArrows
        ? `border: 1.5px solid #000000 !important; border-radius: 0px;`
        : `border: 1.5px solid ${hasCustomBorderColor ? bdr : '#0b132b'} !important; border-top: 4px solid ${goldBorder} !important; border-radius: 8px;`;
    }
    headerBorderCss = `border-bottom: 2px solid ${isBwArrows ? '#000000' : goldBorder} !important;`;
    thStyle = resolveTableHeadCss('solid_dark');
  } else if (template === 'COMPACT_COLORFUL_A5') {
    if (showReportBorder && !hasLetterheadBg) {
      cardBorderCss = isBwArrows
        ? `border: 1.5px solid #000000 !important; border-radius: 0px;`
        : `border: 1px solid ${hasCustomBorderColor ? bdr : `${p}50`} !important; border-radius: 8px;`;
    }
    headerBorderCss = `border-bottom: 2px solid ${isBwArrows ? '#000000' : (hasCustomBorderColor ? bdr : p)} !important;`;
    thStyle = resolveTableHeadCss('gradient');
    extraBaseCss = `table td, table th { padding: 5px 7px !important; }`;
  } else if (
    template === 'MINIMAL_PURE_LINE' ||
    template === 'BLACK_WHITE' ||
    template === 'MONOCHROME_LASER'
  ) {
    if (showReportBorder && !hasLetterheadBg) {
      cardBorderCss = `border: 1.5px solid ${isBwArrows ? '#000000' : (hasCustomBorderColor ? bdr : '#000000')} !important; border-radius: 0px; box-shadow: none !important;`;
    }
    headerBorderCss = `border-bottom: 1.5px solid #000000 !important;`;
    thStyle = resolveTableHeadCss('solid_dark');
  } else if (isModernCuratedTemplate(template)) {
    if (showReportBorder && !hasLetterheadBg) {
      cardBorderCss = isBwArrows
        ? `border: 1.5px solid #000000 !important; border-radius: 0px;`
        : `border: 1.5px solid ${hasCustomBorderColor ? bdr : `${p}40`} !important; border-radius: 12px;`;
    }
    headerBorderCss = `border-bottom: 2px solid ${isBwArrows ? '#000000' : (hasCustomBorderColor ? bdr : p)} !important;`;
    thStyle = resolveTableHeadCss('gradient');
  } else {
    if (showReportBorder && !hasLetterheadBg) {
      cardBorderCss = isBwArrows
        ? `border: 1.5px solid #000000 !important; border-radius: 0px;`
        : `border: 2px solid ${hasCustomBorderColor ? bdr : p} !important; border-radius: 8px;`;
    }
    headerBorderCss = `border-bottom: 2.5px solid ${isBwArrows ? '#000000' : (hasCustomBorderColor ? bdr : p)} !important;`;
    thStyle = resolveTableHeadCss('classic_solid');
  }

  const baseCss = `
    .table-header, .table-header th { ${thStyle} }
    .header-border { ${headerBorderCss} }
    ${extraBaseCss}
  `;

  const bwArrowsCss = isBwArrows
    ? `
      /* Item 4: Pure Black-and-White with Arrows (independent of template/colors) */
      .report-card,
      .report-card * {
        color: #000000 !important;
        border-color: #000000 !important;
        box-shadow: none !important;
        text-shadow: none !important;
      }
      .report-card,
      .report-card table,
      .report-card thead,
      .report-card tbody,
      .report-card tr,
      .report-card td,
      .report-card div,
      .report-card section,
      .report-card header,
      .report-card footer {
        background-image: none !important;
      }
      .report-card {
        background-color: #ffffff !important;
      }
      .report-card .table-header,
      .report-card .table-header th,
      .report-card thead th {
        background-color: #ffffff !important;
        background: #ffffff !important;
        color: #000000 !important;
        border-top: 1.5px solid #000000 !important;
        border-bottom: 1.5px solid #000000 !important;
      }
      .report-card tr[style*="background"],
      .report-card td[style*="background"],
      .report-card div[style*="background"],
      .report-card span[style*="background"] {
        background-color: #ffffff !important;
        background: #ffffff !important;
      }
      .report-card .modern-header-banner {
        border-bottom: 1.5px solid #000000 !important;
      }
      .report-card .clinical-range-bar-marker {
        background-color: #000000 !important;
        background: #000000 !important;
      }
      .report-card img {
        filter: grayscale(100%) contrast(1.25) !important;
      }
      .report-card svg {
        filter: grayscale(100%) contrast(1.2) !important;
      }
      .report-card .report-edge-art-layer svg {
        filter: none !important;
      }
      .report-card svg [stroke]:not([stroke="none"]):not([stroke="transparent"]):not([stroke="#fff"]):not([stroke="#ffffff"]):not([stroke="white"]):not([stroke^="rgba(255"]) {
        stroke: #000000 !important;
      }
      .report-card svg [fill]:not([fill="none"]):not([fill="transparent"]):not([fill="#fff"]):not([fill="#ffffff"]):not([fill="white"]):not([fill^="rgba(255"]) {
        fill: #000000 !important;
      }
      .report-card svg text,
      .report-card svg tspan {
        fill: #000000 !important;
        stroke: none !important;
      }
      .report-card .bw-abnormal-emphasis {
        font-weight: 900 !important;
        text-decoration: underline !important;
        text-underline-offset: 2px !important;
        color: #000000 !important;
      }
    `
    : '';

  return `
    ${baseCss}
    :root, .report-card {
      --print-header-bg: ${isBwArrows ? '#000000' : hBg};
      --print-header-text: ${isBwArrows ? '#000000' : hTxt};
      --print-primary: ${isBwArrows ? '#000000' : p};
      --print-border: ${isBwArrows ? '#000000' : bdr};
      --special-form-font-size: ${specialFormFontSizePx}px;
    }
    .report-card {
      background-color: ${isBwArrows ? '#ffffff' : bg} !important;
      color: ${isBwArrows ? '#000000' : txt} !important;
      ${cardBorderCss}
    }
    ${fullGrid ? `table td, table th { border: 1px solid ${isBwArrows ? '#000000' : bdr} !important; }` : ''}
    .report-edge-art-layer {
      position: absolute;
      inset: 0;
      overflow: hidden;
      pointer-events: none;
      z-index: 0;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      ${isBwArrows ? 'opacity: 0.12 !important;' : ''}
    }
    ${bwArrowsCss}
  `;
}

export function buildHeaderBrandFontRuleCss(headerFontCss: string): string {
  return `.report-card .header-border h1, .report-card .header-border h2, .report-card .modern-header-banner h1, .report-card .lab-header-brand-font, .report-card [style*="--lab-brand-heading"] { font-family: ${headerFontCss} !important; }`;
}
