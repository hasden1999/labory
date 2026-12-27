import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSettingsSql } from '../../../../../lib/repos';
import { renderPrintHeader, renderPatientMetaBox, generateQrSvg, generateBarcodePatternSvg, escapeHtml, sanitizeCssColor, getA5CompactHeaderCss, HEADER_STYLE_TO_TEMPLATE_MAP, TEMPLATE_TO_HEADER_STYLE_MAP, isModernCuratedTemplate, sanitizeReportLicense, renderReportWatermarkLayer, getReportWatermarkCss } from '../../../samples/[id]/print/PrintHeader';
import { sanitizeSafeImageUrl } from '../../../../../lib/imageUploadValidator';
import {
  buildUnifiedFontSystemCss,
  buildUnifiedTemplateThemeCss,
  buildHeaderBrandFontRuleCss,
} from '../../../samples/[id]/print/ReportShellCss';
import {
  hasModernBottomFooterEnabled,
  renderUnifiedReportFooter,
} from '../../../samples/[id]/print/ReportFooterBuilder';
import { resolveLabSupervisors } from '../../../../../lib/supervisors';
import { buildReportQrPayload } from '../../../../../lib/barcodeQr';
import { renderHtmlToPdfBuffer } from '../../../../../lib/puppeteerPdfGenerator';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';

export const dynamic = 'force-dynamic';

const ALLOWED_TEMPLATE_IDS = new Set<string>([
  ...Object.keys(TEMPLATE_TO_HEADER_STYLE_MAP),
  ...Object.values(HEADER_STYLE_TO_TEMPLATE_MAP),
  'CLASSIC',
  'PREPRINTED_STATIONERY',
  'BLACK_WHITE',
]);

const ALLOWED_HEADER_STYLE_IDS = new Set<string>([
  ...Object.keys(HEADER_STYLE_TO_TEMPLATE_MAP),
  ...Object.values(TEMPLATE_TO_HEADER_STYLE_MAP),
]);

function buildBlankPrintCsp(nonce: string): string {
  return `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'`;
}

function clampMargin(val: any, min = 0, max = 100, defaultVal = 10): number {
  if (val === null || val === undefined) return defaultVal;
  const num = typeof val === 'number' ? val : parseFloat(String(val));
  if (isNaN(num) || !isFinite(num)) return defaultVal;
  return Math.min(max, Math.max(min, num));
}

export async function GET(request: NextRequest) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/templates/blank/print', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  const cspNonce = crypto.randomBytes(16).toString('base64');
  const cspHeader = buildBlankPrintCsp(cspNonce);

  try {
    const { searchParams } = new URL(request.url);
    const rawTemplateParam = searchParams.get('template');
    const rawHeaderStyleParam = searchParams.get('headerStyle');

    // AUD-05: Strict whitelist validation on ?template= and ?headerStyle= to prevent reflected XSS
    let templateParam: string | null = null;
    if (rawTemplateParam !== null && rawTemplateParam.trim() !== '') {
      const trimmed = rawTemplateParam.trim();
      const upper = trimmed.toUpperCase();
      const lower = trimmed.toLowerCase();
      if (ALLOWED_TEMPLATE_IDS.has(upper)) {
        templateParam = upper;
      } else if (ALLOWED_HEADER_STYLE_IDS.has(lower) && HEADER_STYLE_TO_TEMPLATE_MAP[lower]) {
        templateParam = HEADER_STYLE_TO_TEMPLATE_MAP[lower];
      } else {
        return NextResponse.json(
          { success: false, error: 'INVALID_TEMPLATE', message: 'معرّف القالب المطلوب غير صالح.' },
          {
            status: 400,
            headers: {
              'Content-Security-Policy': cspHeader,
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
            },
          }
        );
      }
    }

    let headerStyleParam: string | null = null;
    if (rawHeaderStyleParam !== null && rawHeaderStyleParam.trim() !== '') {
      const lower = rawHeaderStyleParam.trim().toLowerCase();
      if (ALLOWED_HEADER_STYLE_IDS.has(lower)) {
        headerStyleParam = lower;
      } else {
        return NextResponse.json(
          { success: false, error: 'INVALID_HEADER_STYLE', message: 'نمط الترويسة المطلوب غير صالح.' },
          {
            status: 400,
            headers: {
              'Content-Security-Policy': cspHeader,
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
            },
          }
        );
      }
    }

    const paperSizeParam = searchParams.get('paperSize')?.toUpperCase();
    const modeParam = (searchParams.get('mode') || searchParams.get('type') || 'blank').toLowerCase();
    const isSampleMode = modeParam === 'sample';
    const isLetterheadMode =
      modeParam === 'letterhead' ||
      searchParams.get('letterhead') === '1' ||
      searchParams.get('noTableHeader') === '1' ||
      searchParams.get('hideTableHeader') === '1';
    const hidePatientBox = isLetterheadMode || searchParams.get('hidePatientBox') === '1';
    const isPdfFormat = searchParams.get('format')?.toLowerCase() === 'pdf';
    const isDownload = searchParams.get('download') === '1' || searchParams.get('download') === 'true';
    const isEmbedded = isPdfFormat || searchParams.get('embed') === '1' || searchParams.get('preview') === '1';
    const showRuledLines =
      !isLetterheadMode && searchParams.get('lines') !== '0' && searchParams.get('unlined') !== '1';

    const settings = (await getSettingsSql()) || ({} as any);
    const paperSize: 'A4' | 'A5' = (paperSizeParam === 'A5' || paperSizeParam === 'A4')
      ? paperSizeParam
      : (settings.paperSize === 'A5' ? 'A5' : 'A4');
    const isA5 = paperSize === 'A5';
    const storedHeaderStyle =
      typeof settings.headerStyle === 'string' && ALLOWED_HEADER_STYLE_IDS.has(settings.headerStyle.trim().toLowerCase())
        ? settings.headerStyle.trim().toLowerCase()
        : undefined;
    const storedTemplate =
      typeof settings.reportTemplate === 'string' && ALLOWED_TEMPLATE_IDS.has(settings.reportTemplate.trim().toUpperCase())
        ? settings.reportTemplate.trim().toUpperCase()
        : 'CLASSIC';
    const activeHeaderStyle = headerStyleParam || storedHeaderStyle;
    const rawBlankTemplate = templateParam || (activeHeaderStyle ? HEADER_STYLE_TO_TEMPLATE_MAP[activeHeaderStyle] : null) || storedTemplate || 'CLASSIC';
    const remappedBlankStyle = TEMPLATE_TO_HEADER_STYLE_MAP[rawBlankTemplate];
    const candidateEffectiveTemplate = templateParam
      ? (remappedBlankStyle && HEADER_STYLE_TO_TEMPLATE_MAP[remappedBlankStyle] ? HEADER_STYLE_TO_TEMPLATE_MAP[remappedBlankStyle] : rawBlankTemplate)
      : (activeHeaderStyle && HEADER_STYLE_TO_TEMPLATE_MAP[activeHeaderStyle]) || (remappedBlankStyle && HEADER_STYLE_TO_TEMPLATE_MAP[remappedBlankStyle]) || rawBlankTemplate;
    const effectiveTemplate = ALLOWED_TEMPLATE_IDS.has(String(candidateEffectiveTemplate).toUpperCase())
      ? String(candidateEffectiveTemplate).toUpperCase()
      : 'CLASSIC';

    const safeLabName = escapeHtml(settings.labName ?? '');
    const safeLabSubtitle = escapeHtml(settings.labSubtitle ?? '');
    const safeAddress = escapeHtml(settings.address ?? '');
    const safePhone = escapeHtml(settings.phone ?? '');
    const resolvedSupervisors = resolveLabSupervisors(settings);
    const safeSupervisors = resolvedSupervisors.map((s) => ({
      name: escapeHtml(s.name),
      title: escapeHtml(s.title),
    }));
    const hasConfiguredSupervisors = resolvedSupervisors.length > 0;
    const safeDocName = hasConfiguredSupervisors ? escapeHtml(resolvedSupervisors[0].name) : escapeHtml(settings.doctorName ?? '');
    const safeDocTitle = hasConfiguredSupervisors ? escapeHtml(resolvedSupervisors[0].title) : escapeHtml(settings.doctorTitle ?? '');
    const safeLicense = sanitizeReportLicense(settings.labLicense || settings.doctorLicense);
    const safeFooter = escapeHtml(settings.reportFooter ?? '');

    const safeLetterheadUrl = sanitizeSafeImageUrl(settings.customLetterheadUrl);
    const hasLetterheadBg = Boolean(
      settings.useLetterheadBackground &&
      safeLetterheadUrl
    );

    const isPreprinted = Boolean(
      !hasLetterheadBg && (
        settings.headerMode === 'PREPRINTED' ||
        (!settings.headerMode && settings.letterheadMode === 'PREPRINTED') ||
        effectiveTemplate === 'PREPRINTED_STATIONERY'
      )
    );

    const defaultTop = (isPreprinted || hasLetterheadBg) ? 35 : 15;
    const defaultBottom = (isPreprinted || hasLetterheadBg) ? 25 : 15;
    const topMm = clampMargin(settings.topMarginMm, 0, 100, defaultTop);
    const bottomMm = clampMargin(settings.bottomMarginMm, 0, 100, defaultBottom);
    const leftMm = clampMargin(settings.leftMarginMm, 0, 50, 12);
    const rightMm = clampMargin(settings.rightMarginMm, 0, 50, 12);

    const formBgColor = sanitizeCssColor(settings.formBgColor, '#ffffff');
    const primaryCol = sanitizeCssColor(settings.primaryColor || settings.headerBgColor, '#0284c7');
    const headerBgColor = sanitizeCssColor(settings.headerBgColor || settings.primaryColor, primaryCol);
    const headerTextColor = sanitizeCssColor(settings.headerTextColor, '#ffffff');
    const textColor = sanitizeCssColor(settings.textColor, '#0f172a');
    const borderColor = sanitizeCssColor(settings.borderColor, '#cbd5e1');
    const showReportBorder = settings.showReportBorder !== false;
    const showPatientBox = settings.showPatientBox !== false;
    const showFooter = settings.showFooter !== false;
    const showFooterSignature = settings.showFooterSignature !== false;
    const showLabName = settings.showLabName ?? true;
    const showLabSubtitle = settings.showLabSubtitle ?? true;
    const showContactInfo = settings.showContactInfo ?? true;
    const showDoctorInfo = settings.showDoctorInfo ?? true;
    const labNameFontSize = Number(settings.labNameFontSize) || 22;
    const labNameColor = sanitizeCssColor(settings.labNameColor, primaryCol);
    const labNameAlignment = settings.labNameAlignment || 'RIGHT';
    const labNameStyle = settings.labNameStyle || 'DEFAULT';
    const showBarcode = settings.showBarcode !== false;
    const barcodePosition = String(settings.barcodePosition || 'HEADER').toUpperCase();
    const blankSampleNumber = isSampleMode ? '10024' : `LAB-${new Date().getFullYear()}-001`;

    const fontSize = settings.fontSize || 'MEDIUM';
    const testNameFontSize = Number(settings.testNameFontSize) || (fontSize === 'SMALL' ? 10.5 : fontSize === 'LARGE' ? 13.5 : 12);
    const resultValueFontSize = Number(settings.resultValueFontSize) || (fontSize === 'SMALL' ? 10.5 : fontSize === 'LARGE' ? 13.5 : 12);
    const unitFontSize = Number(settings.unitFontSize) || (fontSize === 'SMALL' ? 9.5 : fontSize === 'LARGE' ? 12 : 11);
    const refRangeFontSize = Number(settings.refRangeFontSize) || (fontSize === 'SMALL' ? 9.5 : fontSize === 'LARGE' ? 12 : 11);
    const testNameFontWeight = settings.testNameFontWeight || 'bold';
    const resultValueFontWeight = settings.resultValueFontWeight || 'normal';
    const unitFontWeight = (settings as any).unitFontWeight === 'bold' ? 'bold' : 'normal';
    const refRangeFontWeight = (settings as any).refRangeFontWeight === 'bold' ? 'bold' : 'normal';
    const bodyFontSizeCss = fontSize === 'SMALL' ? '11px' : fontSize === 'LARGE' ? '14px' : '12.5px';
    const tableFontSizeCss = fontSize === 'SMALL' ? '10.5px' : fontSize === 'LARGE' ? '13.5px' : '12px';
    const rawTableColumns = (settings.tableColumns && Array.isArray(settings.tableColumns) && settings.tableColumns.length > 0)
      ? settings.tableColumns
      : [
          { id: 'testName', label: 'INVESTIGATION', visible: true, align: 'left' },
          { id: 'result', label: 'RESULT', visible: true, align: 'left' },
          { id: 'unit', label: 'UNIT', visible: true, align: 'left' },
          { id: 'refRange', label: 'REFERENCE RANGE', visible: true, align: 'left' },
          { id: 'notes', label: 'NOTES', visible: false, align: 'left' },
        ];
    const visibleColumns = rawTableColumns
      .filter((c: any) => c.visible !== false)
      .map((c: any) => ({
        ...c,
        label: String(c.label || '')
          .replace(/\s*\([^)]*[\u0600-\u06FF][^)]*\)/g, '')
          .trim() || String(c.id || '').toUpperCase(),
      }));
    const tableRowBorders = settings.tableRowBorders !== false;
    const tableZebraStriping = settings.tableZebraStriping === true || (settings as any).tableStyle === 'zebra';
    const tableRowSpacing =
      (settings as any).tableStyle === 'compact'
        ? 'COMPACT'
        : (settings.tableRowSpacing || 'COMFORTABLE');
    let customCellPadding = isA5 ? '4px 6px' : (fontSize === 'SMALL' ? '5px 8px' : fontSize === 'LARGE' ? '9px 12px' : '7px 10px');
    if (!isA5 && tableRowSpacing === 'COMPACT') {
      customCellPadding = '4px 8px';
    } else if (!isA5 && tableRowSpacing === 'RELAXED') {
      customCellPadding = '11px 14px';
    }

    const { fontFacesCss, bodyFontCss: fontFamilyCss, headerFontCss } = buildUnifiedFontSystemCss(settings);

    const rawBase = settings.serverBaseUrl?.trim();
    const baseDomain = rawBase || `http://127.0.0.1:8080`;
    const cleanBase = baseDomain.replace(/\/+$/, '');
    const verifyUrl = buildReportQrPayload({
      mode: settings.qrCodeMode,
      settings,
      baseUrl: cleanBase,
      isBlank: !isSampleMode,
      sample: isSampleMode ? { id: 'sample-10024', sampleNumber: '10024', createdAt: new Date().toISOString() } : undefined,
      patient: isSampleMode ? { name: 'Ahmed Ali', age: 34, gender: 'MALE' } : undefined,
      tests: isSampleMode
        ? [
            { test: { code: 'FBS', name: 'Fasting Blood Glucose', unit: 'mg/dL' }, resultValue: '96', isAbnormal: false },
            { test: { code: 'HbA1c', name: 'HbA1c', unit: '%' }, resultValue: '6.8', isAbnormal: true },
          ]
        : [],
    });
    const qrSvg = generateQrSvg(verifyUrl, 56, (settings as any).printColorMode === 'BW_ARROWS' ? '#000000' : primaryCol);
    const qrEnabled = settings.enableQrCode ?? true;
    const qrPosition = settings.qrCodePosition || 'HEADER';

    // Unified watermark + architectural edge art layer (shared with preview and sample print)
    const renderWatermark = () =>
      renderReportWatermarkLayer(
        { ...settings, reportTemplate: effectiveTemplate, headerStyle: activeHeaderStyle || settings.headerStyle },
        paperSize
      );

    // Header HTML rendered using the lab's adopted template
    const headerHtml = renderPrintHeader({
      settings: { ...settings, headerStyle: activeHeaderStyle || settings.headerStyle, sampleNumber: blankSampleNumber },
      safeLabName,
      safeLabSubtitle,
      safeAddress,
      safePhone,
      safeDocName,
      safeDocTitle,
      supervisors: safeSupervisors,
      safeLicense,
      isPreprinted: isPreprinted || hasLetterheadBg,
      showLabName,
      labNameFontSize,
      labNameColor,
      labNameAlignment,
      labNameStyle,
      showLabSubtitle,
      showContactInfo,
      showDoctorInfo,
      qrEnabled,
      qrPosition,
      showBarcode,
      barcodePosition,
      sampleNumber: blankSampleNumber,
      template: effectiveTemplate,
      headerStyle: activeHeaderStyle,
      primaryCol,
      verifyUrl,
      paperSize,
    });

    // Patient Demographics Box rendered with the adopted template and patientLayout
    // Omitted in pure letterhead mode (pre-printed stationery for CBC / external analyzers)
    const patientBoxHtml = hidePatientBox
      ? ''
      : renderPatientMetaBox({
          showPatientBox,
          safePatientName: isSampleMode
            ? 'أحمد علي حسن (Ahmed Ali)'
            : '<span style="display:inline-block; width:100%; max-width:155px; border-bottom:1px dotted #94a3b8;">&nbsp;</span>',
          safeDoctorName: isSampleMode
            ? 'د. فراس النعيمي (استشاري باطنية)'
            : '<span style="display:inline-block; width:100%; max-width:135px; border-bottom:1px dotted #94a3b8;">&nbsp;</span>',
          clinicalAge: isSampleMode ? '34 Years' : '<span style="display:inline-block; width:48px; border-bottom:1px dotted #94a3b8;">&nbsp;</span>',
          gender: isSampleMode ? 'MALE' : '[ &nbsp; ] M &nbsp; [ &nbsp; ] F',
          sampleNumber: blankSampleNumber,
          primaryCol,
          createdAt: isSampleMode ? new Date().toISOString() : '____-__-__',
          settings: { ...settings, showBarcode, barcodePosition },
          paperSize,
        });

    // Template-specific CSS
    let templateCss = '';
    if (effectiveTemplate === 'INDIAN_DUAL_WING' || effectiveTemplate === 'DR_LAL_CLINICAL') {
      templateCss = `
        .report-card { border: 1px solid #cbd5e1; border-top: 5px solid #005691; border-radius: 4px; }
        .header-border { border-bottom: 2.5px solid #0f172a !important; }
        .table-header { background: #005691 !important; color: #ffffff !important; font-weight: 700; }
      `;
    } else if (effectiveTemplate === 'BAGHDAD_ROYAL_DUAL') {
      templateCss = `
        .report-card { border: 2px solid #1e3a8a; border-top: 6px solid #b45309; border-radius: 8px; box-shadow: 0 4px 15px rgba(30,58,138,0.08); }
        .header-border { border-bottom: 2px solid #b45309 !important; }
        .table-header { background: #1e3a8a !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'ACADEMIC_HOSPITAL') {
      templateCss = `
        .report-card { border: 2px solid #0f172a; border-radius: 4px; box-shadow: none !important; }
        .header-border { border-bottom: 3px double #0f172a !important; }
        .table-header { background: #0f172a !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'MAYO_EXECUTIVE') {
      templateCss = `
        .report-card { border: 1px solid #cbd5e1; border-top: 4px solid #0284c7; border-radius: 6px; }
        .header-border { border-bottom: 2px solid #1e3a8a !important; }
        .table-header { background: #0284c7 !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'METROPOLIS_TEAL') {
      templateCss = `
        .report-card { border: 1px solid #14b8a6; border-radius: 12px; }
        .header-border { border-bottom: 3px solid #0f766e !important; }
        .table-header { background: linear-gradient(90deg, #0f766e, #14b8a6) !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'REGAL_GOLD_FRAME') {
      templateCss = `
        .report-card { border: 2px solid #0f172a; border-top: 6px solid #d97706; border-radius: 6px; box-shadow: 0 4px 15px rgba(0,0,0,0.06); }
        .header-border { border-bottom: 2px solid #d97706 !important; }
        .table-header { background: #0f172a !important; color: #fbbf24 !important; }
      `;
    } else if (effectiveTemplate === 'MINIMAL_PURE_LINE') {
      templateCss = `
        .report-card { border: 1.5px solid #000000; border-radius: 0px; box-shadow: none !important; }
        .header-border { border-bottom: 1.5px solid #000000 !important; }
        .table-header { background: #000000 !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'CLASSIC' || effectiveTemplate === 'ROYAL_CLASSIC') {
      templateCss = `
        .report-card { border: 2px solid #1e3a8a; border-radius: 8px; }
        .header-border { border-bottom: 3px solid #1e3a8a !important; }
        .table-header { background: #1e3a8a !important; }
      `;
    } else if (effectiveTemplate === 'MODERN' || effectiveTemplate === 'CLINICAL_FRAME') {
      templateCss = `
        .report-card { border: 1px solid #38bdf8; border-radius: 16px; background: linear-gradient(180deg, #f0f9ff 0%, #ffffff 15%); }
        .header-border { border-bottom: 3px solid #0284c7 !important; }
        .table-header { background: linear-gradient(90deg, #0284c7, #0ea5e9) !important; }
      `;
    } else if (effectiveTemplate === 'EXECUTIVE' || effectiveTemplate === 'EXECUTIVE_LUXURY') {
      templateCss = `
        .report-card { border: 1px solid #d97706; border-top: 5px solid #b45309; border-radius: 4px; box-shadow: 0 4px 15px rgba(180,83,9,0.06); }
        .header-border { border-bottom: 2px solid #b45309 !important; }
        .table-header { background: #78350f !important; }
      `;
    } else if (effectiveTemplate === 'BLACK_WHITE' || effectiveTemplate === 'MONOCHROME_LASER') {
      templateCss = `
        .report-card { border: 2px solid #000000; border-radius: 0px; background: #ffffff !important; box-shadow: none !important; }
        .header-border { border-bottom: 2px solid #000000 !important; }
        .table-header { background: #000000 !important; color: #ffffff !important; }
        .modern-header-banner { background: #000000 !important; color: #ffffff !important; border-radius: 0px !important; }
        table th { background: #000000 !important; color: #ffffff !important; border: 1px solid #000000 !important; }
        table td { border-bottom: 1px solid #000000 !important; color: #000000 !important; }
      `;
    } else if (effectiveTemplate === 'AZURE_WAVE') {
      templateCss = `
        .report-card { border: 1.5px solid #0284c7; border-radius: 12px; }
        .header-border { border-bottom: 2.5px solid #0284c7 !important; }
        .table-header { background: linear-gradient(90deg, #0f172a, #0284c7) !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'EMERALD_WAVE') {
      templateCss = `
        .report-card { border: 1.5px solid #10b981; border-radius: 12px; }
        .header-border { border-bottom: 2.5px solid #10b981 !important; }
        .table-header { background: linear-gradient(90deg, #064e3b, #059669) !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'INDIGO_WAVE') {
      templateCss = `
        .report-card { border: 1.5px solid #7c3aed; border-radius: 12px; }
        .header-border { border-bottom: 2.5px solid #7c3aed !important; }
        .table-header { background: linear-gradient(90deg, #1e1b4b, #7c3aed) !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'GLASS_CAPSULE') {
      templateCss = `
        .report-card { border: 2px solid #0284c7; border-radius: 14px; box-shadow: 0 4px 20px rgba(2,132,199,0.08); background: #ffffff !important; }
        .header-border { border-bottom: 2px solid #0284c7 !important; }
        .table-header { background: linear-gradient(90deg, #0284c7, #06b6d4) !important; color: #ffffff !important; border-radius: 6px; }
      `;
    } else if (effectiveTemplate === 'SMART_DIGITAL') {
      templateCss = `
        .report-card { border: 2px solid #0284c7; border-top: 6px solid #06b6d4; border-radius: 10px; }
        .header-border { border-bottom: 2px solid #06b6d4 !important; }
        .table-header { background: #0f172a !important; color: #06b6d4 !important; }
      `;
    } else if (effectiveTemplate === 'MULTI_ACCREDITED') {
      templateCss = `
        .report-card { border: 2px solid #1e3a8a; border-top: 6px solid #0284c7; border-radius: 8px; }
        .header-border { border-bottom: 2px solid #0284c7 !important; }
        .table-header { background: #1e3a8a !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'BAUHAUS_GRID') {
      templateCss = `
        .report-card { border: 2.5px solid #0f172a; border-radius: 0px; box-shadow: none !important; }
        .header-border { border-bottom: 2.5px solid #0f172a !important; }
        .table-header { background: #0f172a !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'VERTICAL_SPINE') {
      templateCss = `
        .report-card { border: 1.5px solid #cbd5e1; border-left: 8px solid #0284c7 !important; border-radius: 4px; }
        .header-border { border-bottom: 2px solid #0284c7 !important; }
        .table-header { background: #0f172a !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'COMPACT_MICRO_STRIP') {
      templateCss = `
        .report-card { border: 1px solid #94a3b8; font-size: 11px !important; }
        .header-border { border-bottom: 2px solid #475569 !important; }
        .table-header { background: #334155 !important; color: #ffffff !important; }
      `;
    } else if (effectiveTemplate === 'NAVY_GOLD_PRESTIGE') {
      templateCss = `
        .report-card { border: 1.5px solid #0b132b; border-top: 4px solid #d97706; border-radius: 8px; }
        .header-border { border-bottom: 2px solid #d97706 !important; }
        .table-header { background: #0b132b !important; color: #fde68a !important; }
      `;
    } else if (effectiveTemplate === 'COMPACT_COLORFUL_A5') {
      const secCol = settings.secondaryColor || '#06b6d4';
      templateCss = `
        .report-card { border: 1px solid ${primaryCol}50; border-radius: 8px; }
        .table-header { background: linear-gradient(90deg, ${primaryCol}, ${secCol}) !important; color: #ffffff !important; }
        table td, table th { padding: 5px 7px !important; }
      `;
    } else if (isModernCuratedTemplate(effectiveTemplate)) {
      const secCol = settings.secondaryColor || '#06b6d4';
      templateCss = `
        .report-card { border: 1.5px solid ${primaryCol}40; border-radius: 12px; }
        .header-border { border-bottom: 2px solid ${primaryCol} !important; }
        .table-header { background: linear-gradient(90deg, ${primaryCol}, ${secCol}) !important; color: #ffffff !important; }
      `;
    }

    // Apply Unified Form Design System Overrides (exact parity with Preview & Sample Print)
    templateCss += buildUnifiedTemplateThemeCss({
      settings: { ...settings, headerStyle: activeHeaderStyle || settings.headerStyle },
      template: effectiveTemplate,
      paperSize,
      topMm,
      rightMm,
      bottomMm,
      leftMm,
      primaryCol,
      formBgColor,
      headerBgColor,
      headerTextColor,
      textColor,
      borderColor,
      showReportBorder,
      hasLetterheadBg,
      safeLetterheadUrl: String(settings.customLetterheadUrl || ''),
      bodyFontSize: bodyFontSizeCss,
      tableFontSize: tableFontSizeCss,
      tableCellPadding: customCellPadding,
    });

    // Table Investigation Area
    const effTestNameSz = isA5 ? Math.max(9.5, Math.round(testNameFontSize * 0.85)) : testNameFontSize;
    const effResultSz = isA5 ? Math.max(9.5, Math.round(resultValueFontSize * 0.85)) : resultValueFontSize;
    const effUnitSz = isA5 ? Math.max(8.5, Math.round(unitFontSize * 0.85)) : unitFontSize;
    const effRefSz = isA5 ? Math.max(8.5, Math.round(refRangeFontSize * 0.85)) : refRangeFontSize;
    const thHtml = visibleColumns
      .map((col: any) => `<th style="text-align: ${col.align || 'left'}; padding: ${customCellPadding}; font-weight: 800; font-size: ${isA5 ? '9.5px' : '11px'};">${escapeHtml(col.label)}</th>`)
      .join('');

    let tableContentHtml = '';
    if (isSampleMode) {
      const sampleTests = [
        { name: 'Fasting Blood Glucose (FBG)', result: '94.0', unit: 'mg / dL', ref: '70.0 - 110.0', method: 'Enzymatic (GOD-PAP)', notes: '' },
        { name: 'Blood Urea', result: '28.5', unit: 'mg / dL', ref: '15.0 - 45.0', method: 'Urease-GLDH', notes: '' },
        { name: 'Serum Creatinine', result: '0.85', unit: 'mg / dL', ref: '0.60 - 1.20', method: 'Jaffe Kinetic', notes: '' },
        { name: 'Uric Acid', result: '5.2', unit: 'mg / dL', ref: '3.5 - 7.2', method: 'Uricase-PAP', notes: '' },
        { name: 'Serum Cholesterol (Total)', result: '178.0', unit: 'mg / dL', ref: '130.0 - 200.0', method: 'CHOD-PAP', notes: '' },
        { name: 'Triglycerides (TG)', result: '132.0', unit: 'mg / dL', ref: '40.0 - 160.0', method: 'GPO-PAP', notes: '' },
        { name: 'HDL Cholesterol', result: '48.0', unit: 'mg / dL', ref: '35.0 - 65.0', method: 'Direct Homogeneous', notes: '' },
        { name: 'LDL Cholesterol (Calculated)', result: '103.6', unit: 'mg / dL', ref: '70.0 - 130.0', method: 'Calculated Formula', notes: '' },
        { name: 'SGOT / AST', result: '22.0', unit: 'U / L', ref: '5.0 - 40.0', method: 'IFCC Kinetic', notes: '' },
        { name: 'SGPT / ALT', result: '24.0', unit: 'U / L', ref: '5.0 - 41.0', method: 'IFCC Kinetic', notes: '' },
        { name: 'Alkaline Phosphatase (ALP)', result: '78.0', unit: 'U / L', ref: '40.0 - 130.0', method: 'DGKC Kinetic', notes: '' },
        { name: 'Hemoglobin (Hb)', result: '14.6', unit: 'g / dL', ref: '13.0 - 17.5', method: 'Colorimetric', notes: '' },
      ];

      tableContentHtml = `
        <table class="blank-table" style="width: 100%; border-collapse: collapse; margin-bottom: 16px;" dir="ltr">
          <thead>
            <tr class="table-header">
              ${thHtml}
            </tr>
          </thead>
          <tbody>
            ${sampleTests.map((test, idx) => {
              const rowBg = tableZebraStriping && idx % 2 === 1 ? '#f8fafc' : 'transparent';
              const rowBorder = tableRowBorders ? `border-bottom: 1px solid ${borderColor};` : '';
              return `
                <tr style="background: ${rowBg}; ${rowBorder}">
                  ${visibleColumns.map((col: any) => {
                    const align = col.align || 'left';
                    if (col.id === 'testName') {
                      return `<td style="text-align: ${align}; padding: ${customCellPadding}; font-weight: ${testNameFontWeight}; font-size: ${effTestNameSz}px; color: ${textColor};">${test.name}</td>`;
                    }
                    if (col.id === 'result') {
                      return `<td style="text-align: ${align}; padding: ${customCellPadding}; font-weight: ${resultValueFontWeight}; font-size: ${effResultSz}px; color: ${textColor};">${test.result}</td>`;
                    }
                    if (col.id === 'unit') {
                      return `<td style="text-align: ${align}; padding: ${customCellPadding}; font-weight: ${unitFontWeight}; font-size: ${effUnitSz}px; color: #475569;">${test.unit}</td>`;
                    }
                    if (col.id === 'refRange') {
                      return `<td style="text-align: ${align}; padding: ${customCellPadding}; font-weight: ${refRangeFontWeight}; font-size: ${effRefSz}px; color: #475569;">${test.ref}</td>`;
                    }
                    if (col.id === 'method') {
                      return `<td class="method-col-cell" style="text-align: ${align}; padding: ${customCellPadding}; font-size: ${effUnitSz}px; color: #475569;">${test.method || '—'}</td>`;
                    }
                    return `<td style="text-align: ${align}; padding: ${customCellPadding}; font-size: ${effUnitSz}px; color: #64748b;">${test.notes || '—'}</td>`;
                  }).join('')}
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      `;
    } else if (showRuledLines) {
      // Official Laboratory Blank Diagnostic Form with Standard Investigation Table Header and Elegant Ruled Lines
      const blankRowLines = Array.from({ length: isA5 ? 10 : 14 }, (_, i) => i);
      tableContentHtml = `
        <table class="blank-table" style="width: 100%; border-collapse: collapse; margin-bottom: ${isA5 ? '8px' : '16px'};" dir="ltr">
          <thead>
            <tr class="table-header">
              ${thHtml}
            </tr>
          </thead>
          <tbody>
            ${blankRowLines.map((idx) => {
              const rowBg = tableZebraStriping && idx % 2 === 1 ? 'rgba(248, 250, 252, 0.5)' : 'transparent';
              const rowBorder = tableRowBorders ? `border-bottom: 1px dashed ${borderColor};` : '';
              return `
                <tr style="height: ${isA5 ? '24px' : '30px'}; background: ${rowBg}; ${rowBorder}">
                  ${visibleColumns.map(() => `<td style="padding: ${customCellPadding};">&nbsp;</td>`).join('')}
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      `;
    } else if (isLetterheadMode) {
      // 100% Pure Pre-Printed Stationery / CBC Letterhead (Header + Empty Canvas only — NO table header bar)
      tableContentHtml = `
        <div class="blank-unlined-canvas blank-letterhead-canvas" style="flex: 1; min-height: ${isA5 ? '75mm' : '120mm'}; width: 100%; background: transparent; border: none; padding: 0; margin: 0;"></div>
      `;
    } else {
      // 100% Pure Unlined Blank Canvas with Table Header
      tableContentHtml = `
        <table class="blank-table" style="width: 100%; border-collapse: collapse; margin-bottom: ${isA5 ? '8px' : '12px'};" dir="ltr">
          <thead>
            <tr class="table-header">
              ${thHtml}
            </tr>
          </thead>
        </table>
        <div class="blank-unlined-canvas" style="flex: 1; min-height: ${isA5 ? '70mm' : '110mm'}; width: 100%; background: transparent; border: none; padding: 0; margin: 0;"></div>
      `;
    }

    // Official Footer HTML
    const showFooterQr = qrEnabled && qrPosition === 'FOOTER';
    const showFooterBarcode = showBarcode && barcodePosition === 'FOOTER';
    const footerBarcodeHtml = showFooterBarcode
      ? generateBarcodePatternSvg(blankSampleNumber, {
          compact: isA5,
          maxWidth: isA5 ? '115px' : '145px',
          lightBg: true,
        })
      : '';
    const useModernFooter = hasModernBottomFooterEnabled(
      { ...settings, headerStyle: activeHeaderStyle || settings.headerStyle },
      effectiveTemplate
    );
    const footerHtml = useModernFooter
      ? `<div class="report-footer-pinned">${renderUnifiedReportFooter({
          settings: { ...settings, headerStyle: activeHeaderStyle || settings.headerStyle },
          template: effectiveTemplate,
          paperSize,
          isPreprinted,
          showFooter,
          showFooterSignature,
          showLabName,
          showContactInfo,
          showDoctorInfo,
          qrEnabled,
          qrPosition,
          showBarcode,
          barcodePosition,
          sampleNumber: blankSampleNumber,
          qrSvgHtml: qrSvg,
          primaryCol,
          borderColor,
          safeFooter,
          safeLabName,
          safeAddress,
          safePhone,
          supervisors: safeSupervisors,
          safeDocName,
          safeDocTitle,
        })}</div>`
      : showFooter ? `
      <div class="report-footer-pinned" style="margin-top: auto; border-top: 1.5px solid ${['#e2e8f0', '#cbd5e1', '#f1f5f9'].includes(borderColor.toLowerCase()) ? '#475569' : borderColor}; padding-top: 10px; display: flex; justify-content: space-between; align-items: flex-end; gap: 10px; font-size: ${isA5 ? '10.5px' : '12px'}; line-height: 1.4; font-weight: 700; color: #0f172a; position: relative; z-index: 1;" dir="ltr">
        <div>
          <div dir="auto" style="font-weight: 700; color: #0f172a;">${safeFooter}</div>
          <div style="margin-top: 3px; font-size: ${isA5 ? '9.5px' : '11px'}; font-weight: 700; color: #1e293b;">${safeLabName} • ${safeAddress} | Tel: ${safePhone}</div>
          <div style="font-size: ${isA5 ? '9px' : '10px'}; font-weight: 700; color: #334155; margin-top: 2px;">Official Laboratory Report Form • Quality Management System</div>
        </div>

        <div style="display: flex; align-items: center; gap: 12px; flex-shrink: 0;">
          ${footerBarcodeHtml}
          ${showFooterQr ? `
            <div style="text-align: center;">
              ${qrSvg}
              <div style="font-size: ${isA5 ? '9px' : '10px'}; font-weight: 700; color: #0f172a; margin-top: 2px;">Scan to Verify</div>
            </div>
          ` : ''}

          ${showFooterSignature ? (
            safeSupervisors.length > 1
              ? `<div style="display: flex; gap: 16px; flex-wrap: wrap; justify-content: flex-end; align-items: flex-end;">
                  ${safeSupervisors.map((sup) => `
                    <div style="text-align: right; min-width: 110px;" dir="auto">
                      <div style="font-weight: 800; color: #0f172a; font-size: ${isA5 ? '10.5px' : '11.5px'};">${sup.name || 'Laboratory Supervisor'}</div>
                      ${sup.title ? `<div style="font-size: ${isA5 ? '9.5px' : '10.5px'}; font-weight: 700; color: #1e293b;">${sup.title}</div>` : ''}
                      <div style="height: 24px; border-bottom: 1.5px dotted #334155; width: 110px; margin-left: auto; margin-top: 3px;"></div>
                      <div style="font-size: ${isA5 ? '8.8px' : '9.5px'}; font-weight: 700; color: #1e293b; margin-top: 2px;">Signature / Stamp</div>
                    </div>
                  `).join('')}
                </div>`
              : `<div style="text-align: right;" dir="auto">
                  ${safeDocName ? `<div style="font-weight: 800; color: #0f172a; font-size: ${isA5 ? '11px' : '12px'};">${safeDocName}</div>` : ''}
                  ${safeDocTitle ? `<div style="font-size: ${isA5 ? '10px' : '11px'}; font-weight: 700; color: #1e293b;">${safeDocTitle}</div>` : ''}
                  <div style="height: 30px; border-bottom: 1.5px dotted #334155; width: 140px; margin-left: auto; margin-top: 4px;"></div>
                  <div style="font-size: ${isA5 ? '9px' : '10px'}; font-weight: 700; color: #1e293b; margin-top: 2px;">Signature / Official Stamp</div>
                </div>`
          ) : ''}
        </div>
      </div>
    ` : (showFooterQr || showFooterBarcode ? `
      <div class="report-footer-pinned" style="margin-top: auto; padding-top: 6px; display: flex; justify-content: flex-end; align-items: center; gap: 12px; position: relative; z-index: 1;" dir="ltr">
        ${footerBarcodeHtml}
        ${showFooterQr ? `<div style="text-align: center;">${qrSvg}</div>` : ''}
      </div>
    ` : '');

    const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8" />
  <title>Blank Laboratory Report Form - ${safeLabName}</title>
  <style>
    /* Offline Bundled Local Fonts (14 families served from /fonts/*.woff2) */
    ${fontFacesCss}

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
      font-family: ${fontFamilyCss};
      color: #0f172a;
      font-size: 12px;
      line-height: 1.4;
      direction: ltr;
      text-align: left;
    }
    .report-card, .report-card * {
      font-family: ${fontFamilyCss} !important;
    }
    ${buildHeaderBrandFontRuleCss(headerFontCss)}
    .action-bar {
      position: sticky;
      top: 0;
      z-index: 100;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 20px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      box-shadow: 0 2px 10px rgba(0,0,0,0.3);
    }
    .btn {
      padding: 7px 16px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      border: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      text-decoration: none;
    }
    .btn-print {
      background: #06b6d4;
      color: #000;
    }
    .btn-secondary {
      background: rgba(255,255,255,0.15);
      color: #ffffff;
      border: 1px solid rgba(255,255,255,0.25);
    }
    .report-card {
      max-width: 100%;
      width: ${isA5 ? '148mm' : '210mm'};
      min-height: ${isA5 ? '208mm' : '296mm'};
      margin: 16px auto;
      padding: ${topMm}mm ${rightMm}mm ${bottomMm}mm ${leftMm}mm !important;
      background: ${formBgColor};
      box-shadow: 0 4px 20px rgba(0,0,0,0.12);
      position: relative;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-sizing: border-box;
      border-radius: 8px;
      overflow: visible;
      ${hasLetterheadBg ? `background-image: url('${safeLetterheadUrl}'); background-size: 100% 100%; background-repeat: no-repeat;` : ''}
    }
    .report-main-content {
      flex: 1 0 auto;
      display: flex;
      flex-direction: column;
      position: relative;
      z-index: 1;
    }
    .report-footer-pinned {
      margin-top: auto;
      flex-shrink: 0;
      position: relative;
      z-index: 1;
    }
    ${getReportWatermarkCss(settings, paperSize)}
    table, .header-border {
      position: relative;
      z-index: 1;
    }
    ${templateCss}
    ${getA5CompactHeaderCss()}
    @media print {
      body {
        background: transparent !important;
      }
      .action-bar {
        display: none !important;
      }
      .report-card {
        margin: 0 !important;
        box-shadow: none !important;
        width: ${isA5 ? '148mm' : '210mm'} !important;
        max-width: 100% !important;
        min-height: ${isA5 ? '207mm' : '295mm'} !important;
        height: auto !important;
        overflow: visible !important;
        padding: ${topMm}mm ${rightMm}mm ${bottomMm}mm ${leftMm}mm !important;
        ${!showReportBorder || hasLetterheadBg ? 'border: none !important; border-radius: 0 !important;' : ((settings as any).printColorMode === 'BW_ARROWS' ? 'border: 1.5px solid #000000 !important; border-radius: 0 !important;' : '')}
      }
      .report-footer-pinned {
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
    }
    ${isEmbedded ? `
      .action-bar {
        display: none !important;
      }
    ` : ''}
  </style>
</head>
<body>
  <!-- Print Control Bar (Screen only) -->
  ${!isEmbedded ? `
  <div class="action-bar no-print">
    <div style="display: flex; align-items: center; gap: 12px;">
      <strong style="font-size: 14px; color: #38bdf8;">🖨️ طباعة فورمة المختبر الفارغة (Print Blank Form)</strong>
      <span style="font-size: 11px; opacity: 0.85;">نموذج المختبر المعتمد: <strong>${escapeHtml(effectiveTemplate)}</strong> (${paperSize})</span>
    </div>
    <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
      <a href="?mode=blank&template=${effectiveTemplate}&paperSize=${paperSize}&lines=1" class="btn btn-secondary" style="${!isSampleMode && !isLetterheadMode && showRuledLines ? 'background: #0284c7; border-color: #0284c7; font-weight: 800;' : ''}">
        📄 فورمة مسطرة للكتابة
      </a>
      <a href="?mode=blank&template=${effectiveTemplate}&paperSize=${paperSize}&unlined=1" class="btn btn-secondary" style="${!isSampleMode && !isLetterheadMode && !showRuledLines ? 'background: #0284c7; border-color: #0284c7; font-weight: 800;' : ''}">
        📑 فورمة بيضاء نقية
      </a>
      <a href="?mode=letterhead&template=${effectiveTemplate}&paperSize=${paperSize}" class="btn btn-secondary" style="${isLetterheadMode ? 'background: #0284c7; border-color: #0284c7; font-weight: 800;' : ''}">
        🧾 فورمة جاهزة (CBC / ترويسة فقط)
      </a>
      <a href="?mode=sample&template=${effectiveTemplate}&paperSize=${paperSize}" class="btn btn-secondary" style="${isSampleMode ? 'background: #0284c7; border-color: #0284c7; font-weight: 800;' : ''}">
        👤 نموذج مع فحص تجريبي
      </a>
      <a href="?mode=${isSampleMode ? 'sample' : isLetterheadMode ? 'letterhead' : 'blank'}${!isSampleMode && !isLetterheadMode && !showRuledLines ? '&unlined=1' : ''}&template=${effectiveTemplate}&paperSize=${paperSize}&format=pdf&download=1" class="btn btn-secondary" style="background: #0f766e; border-color: #0f766e;">
        ⬇️ تصدير PDF
      </a>
      <button type="button" id="labryo-btn-print" class="btn btn-print">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
        <span>طباعة فورية (Print ${paperSize})</span>
      </button>
      <button type="button" id="labryo-btn-close" class="btn btn-secondary">إغلاق</button>
    </div>
  </div>
  ` : ''}

  <div class="report-card ${isA5 ? 'paper-a5' : ''} template-${effectiveTemplate.toLowerCase()}">
    ${renderWatermark()}
    <div class="report-main-content">
      <!-- Full Adopted Lab Header -->
      ${headerHtml}

      <!-- Patient Demographics Box in Lab's chosen Layout -->
      ${patientBoxHtml}

      <!-- Investigation Content Area -->
      ${tableContentHtml}
    </div>

    <!-- Official Lab Footer -->
    ${footerHtml}
  </div>

  <script nonce="${cspNonce}">
    (function() {
      var printBtn = document.getElementById('labryo-btn-print');
      if (printBtn) printBtn.addEventListener('click', function() { window.print(); });
      var closeBtn = document.getElementById('labryo-btn-close');
      if (closeBtn) closeBtn.addEventListener('click', function() { window.close(); });
      if (new URLSearchParams(window.location.search).get('autoprint') === '1') {
        window.onload = function() {
          setTimeout(function() { window.print(); }, 300);
        };
      }
    })();
  </script>
</body>
</html>`;

    if (isPdfFormat) {
      const pdfBuffer = await renderHtmlToPdfBuffer(html, {
        paperSize,
        requestUrl: request.url,
      });
      const safeFileLab = String(settings.labName || 'Labryo')
        .replace(/[\\/:*?"<>|\s]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48) || 'Labryo';
      const modePrefix = isLetterheadMode
        ? 'فورمة_جاهزة_CBC'
        : isSampleMode
          ? 'نموذج_تقرير'
          : showRuledLines
            ? 'فورمة_مسطرة'
            : 'فورمة_بدون_خطوط';
      const fileName = `${modePrefix}_${safeFileLab}_${paperSize}.pdf`;
      const disposition = isDownload ? 'attachment' : 'inline';

      return new NextResponse(new Uint8Array(pdfBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Content-Security-Policy': cspHeader,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store, must-revalidate',
        },
      });
    }

    return new NextResponse(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': cspHeader,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store, must-revalidate',
      },
    });
  } catch (error: any) {
    console.error('[BlankTemplatePrint] Error:', error?.message || error);
    return new NextResponse('تعذر توليد القالب الفارغ للطباعة', {
      status: 500,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Security-Policy': cspHeader,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
}
