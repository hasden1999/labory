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
  } = params;

  const p = sanitizeCssColor(primaryCol, '#0284c7');
  const secCol = sanitizeCssColor(settings?.secondaryColor, '#06b6d4');
  const hBg = sanitizeCssColor(headerBgColor, p);
  const hTxt = sanitizeCssColor(headerTextColor, '#ffffff');
  const bg = sanitizeCssColor(formBgColor, '#ffffff');
  const txt = sanitizeCssColor(textColor, '#0f172a');
  const bdr = sanitizeCssColor(borderColor, '#e2e8f0');

  let baseCss = '';
  if (isArchitecturalTemplate(template) || isArchitecturalTemplate(settings?.headerStyle)) {
    const tHead = String(settings?.tableHeadStyle || 'editorial_tint');
    let thStyle = `background: ${hBg}14 !important; color: ${hBg} !important; border-top: 1.5px solid ${hBg} !important; border-bottom: 1.5px solid ${hBg} !important;`;
    if (tHead === 'gradient') {
      thStyle = `background: linear-gradient(90deg, ${hBg}, ${secCol}) !important; color: ${hTxt} !important;`;
    } else if (tHead === 'solid_dark') {
      thStyle = `background: #0f172a !important; color: #ffffff !important;`;
    } else if (tHead === 'journal_rules') {
      thStyle = `background: transparent !important; color: #0f172a !important; border-top: 2.2px solid ${hBg} !important; border-bottom: 1.5px solid ${hBg} !important;`;
    }
    baseCss = `
      .report-card { border-radius: 0px; }
      .table-header, .table-header th { ${thStyle} }
    `;
  } else if (template === 'NAVY_GOLD_PRESTIGE') {
    baseCss = `.report-card { border: 1.5px solid #0b132b; border-top: 4px solid #d97706; border-radius: 8px; } .header-border { border-bottom: 2px solid #d97706 !important; } .table-header { background: #0b132b !important; color: #fde68a !important; }`;
  } else if (template === 'COMPACT_COLORFUL_A5') {
    baseCss = `.report-card { border: 1px solid ${p}50; border-radius: 8px; } .table-header { background: linear-gradient(90deg, ${p}, ${secCol}) !important; color: #ffffff !important; } table td, table th { padding: 5px 7px !important; }`;
  } else if (
    template === 'MINIMAL_PURE_LINE' ||
    template === 'BLACK_WHITE' ||
    template === 'MONOCHROME_LASER'
  ) {
    baseCss = `.report-card { border: 1.5px solid #000000; border-radius: 0px; box-shadow: none !important; } .header-border { border-bottom: 1.5px solid #000000 !important; } .table-header { background: #000000 !important; color: #ffffff !important; }`;
  } else if (isModernCuratedTemplate(template)) {
    baseCss = `.report-card { border: 1.5px solid ${p}40; border-radius: 12px; } .header-border { border-bottom: 2px solid ${p} !important; } .table-header { background: linear-gradient(90deg, ${p}, ${secCol}) !important; color: #ffffff !important; }`;
  } else {
    baseCss = `.report-card { border: 2px solid #1e3a8a; border-radius: 8px; } .header-border { border-bottom: 3px solid #1e3a8a !important; } .table-header { background: #1e3a8a !important; }`;
  }

  const isArch = isArchitecturalTemplate(template) || isArchitecturalTemplate(settings?.headerStyle);
  const fullGrid = settings?.tableFullGrid === true || settings?.tableStyle === 'grid';
  const isBwArrows = settings?.printColorMode === 'BW_ARROWS';
  const rawSpecialFs = Number(settings?.specialFormFontSize ?? settings?.print_special_form_font_size ?? 14);
  const specialFormFontSizePx = Number.isFinite(rawSpecialFs) ? Math.min(18, Math.max(10, rawSpecialFs)) : 14;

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
      .report-card img {
        filter: grayscale(100%) contrast(1.25) !important;
      }
      .report-card svg path,
      .report-card svg rect,
      .report-card svg circle,
      .report-card svg line,
      .report-card svg polyline,
      .report-card svg polygon {
        stroke: #000000 !important;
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
      ${showReportBorder ? `border: 1.5px solid ${isBwArrows ? '#000000' : bdr} !important;` : 'border: none !important;'}
    }
    ${!isArch ? `
      .table-header {
        background: ${isBwArrows ? '#ffffff' : hBg} !important;
        color: ${isBwArrows ? '#000000' : hTxt} !important;
      }
      .header-border {
        border-bottom: 2.5px solid ${isBwArrows ? '#000000' : bdr} !important;
      }
    ` : ''}
    ${fullGrid ? `table td, table th { border: 1px solid ${isBwArrows ? '#000000' : bdr} !important; }` : ''}
    .report-edge-art-layer {
      position: absolute;
      inset: 0;
      overflow: hidden;
      pointer-events: none;
      z-index: 0;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      ${isBwArrows ? 'opacity: 0.12 !important; filter: grayscale(100%) !important;' : ''}
    }
    ${bwArrowsCss}
  `;
}

export function buildHeaderBrandFontRuleCss(headerFontCss: string): string {
  return `.header-border h1, .header-border h2, .lab-header-brand-font { font-family: ${headerFontCss} !important; }`;
}
