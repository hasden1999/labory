import { NextRequest, NextResponse } from 'next/server';
import { getSettingsSql } from '../../../../lib/repos';
import {
  renderPrintHeader,
  renderPatientMetaBox,
  sanitizeCssColor,
  getA5CompactHeaderCss,
  generateBarcodePatternSvg,
  HEADER_STYLE_TO_TEMPLATE_MAP,
  TEMPLATE_TO_HEADER_STYLE_MAP,
  isModernCuratedTemplate,
  sanitizeReportLicense,
  renderReportWatermarkLayer,
  getReportWatermarkCss,
} from '../../samples/[id]/print/PrintHeader';
import { sanitizeSafeImageUrl } from '../../../../lib/imageUploadValidator';
import { renderPrintBodyPages } from '../../samples/[id]/print/PrintBody';
import {
  buildUnifiedFontSystemCss,
  buildUnifiedTemplateThemeCss,
  buildHeaderBrandFontRuleCss,
} from '../../samples/[id]/print/ReportShellCss';
import { renderUnifiedReportFooter } from '../../samples/[id]/print/ReportFooterBuilder';
import { resolveLabSupervisors } from '../../../../lib/supervisors';
import { buildReportQrPayload, generateRealQrSvg } from '../../../../lib/barcodeQr';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';
import { resolveEffectiveA5AppearanceSettings } from '../../../../lib/appearanceThemePack';

export const dynamic = 'force-dynamic';

type PreviewSimulationMode = 'normal' | 'dense' | 'blank' | 'unlined' | 'letterhead' | 'cbc' | 'urinalysis';

function clampMargin(val: any, min = 0, max = 100, defaultVal = 15): number {
  if (val === null || val === undefined) return defaultVal;
  const num = typeof val === 'number' ? val : parseFloat(String(val));
  if (isNaN(num) || !isFinite(num)) return defaultVal;
  return Math.min(max, Math.max(min, num));
}

function escapeHtml(str: any): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function buildSampleFixture(mode: PreviewSimulationMode) {
  const nowIso = new Date().toISOString();
  const baseSample = {
    id: 'preview-sample',
    sampleNumber: `${new Date().getFullYear()}-1001`,
    createdAt: nowIso,
    patientId: 'preview-patient',
    patient: {
      id: 'preview-patient',
      name: 'Ahmed Ali Hassan',
      age: 34,
      gender: 'MALE',
      phone: '07701234567',
    },
    doctor: { name: 'Dr. Firas Al-Nuaimi' },
    referringDoctorName: 'Dr. Firas Al-Nuaimi',
  };

  if (mode === 'urinalysis') {
    const sampleGueValue = [
      '[G.U.E - GENERAL URINE EXAMINATION]',
      'PHYSICAL: Color: Yellow | Appearance: Slightly Turbid | Specific Gravity: 1.020 | Volume: 20 mL',
      'CHEMICAL: pH: 6.0 | Protein: Trace | Glucose: Nil | Ketones: Nil | Bilirubin: Nil | Urobilinogen: Normal | Nitrite: Negative | Leukocytes: +',
      'MICROSCOPIC: Pus Cells: 8-10 /HPF | RBCs: 2-4 /HPF | Epithelial Cells: + | Crystals: Few Calcium Oxalate | Bacteria: Few',
      'NOTES: Clinical correlation advised.',
    ].join('\n');
    return {
      ...baseSample,
      tests: [
        {
          id: 'pt-gue',
          testId: 't-gue',
          resultValue: sampleGueValue,
          isAbnormal: true,
          status: 'VERIFIED',
          test: {
            id: 't-gue',
            code: 'GUE',
            name: 'General Urine Examination (G.U.E)',
            unit: '',
            category: 'Urine & Body Fluids',
          },
        },
      ],
    };
  }

  if (mode === 'cbc') {
    const sampleCbcValue = [
      '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
      'ERYTHROID: RBC: 4.92 10^6/uL | HGB: 14.6 g/dL | HCT: 43.8 % | MCV: 89.0 fL | MCH: 29.7 pg | MCHC: 33.3 g/dL | RDW: 13.1 % | RDW-SD: 41.5 fL',
      'PLATELETS: PLT: 268 10^3/uL | MPV: 9.1 fL | PDW: 12.8 % | PCT: 0.24 % | P-LCR: 24.5 % | P-LCC: 66 10^9/L',
      'LEUKOCYTES: Total WBC: 7.4 10^3/uL',
      'DIFFERENTIAL_3PART: GRA%: 60.8 % | GRA#: 4.50 10^3/uL | LYM%: 32.4 % | LYM#: 2.40 10^3/uL | MID%: 6.8 % | MID#: 0.50 10^3/uL',
      'DIFFERENTIAL: Neut: 58.2% | Lymph: 32.4% | Mono: 6.8% | Eos: 2.1% | Baso: 0.5% (Sum: 100%)',
      'DIFFERENTIAL_ABS: Neut#: 4.31 | Lymph#: 2.40 | Mono#: 0.50 | Eos#: 0.16 | Baso#: 0.04',
    ].join('\n');
    return {
      ...baseSample,
      tests: [
        {
          id: 'pt-cbc',
          testId: 't-cbc',
          resultValue: sampleCbcValue,
          isAbnormal: false,
          status: 'VERIFIED',
          test: {
            id: 't-cbc',
            code: 'CBC',
            name: 'Complete Blood Count (CBC)',
            unit: '',
            category: 'Hematology & Coagulation',
          },
        },
      ],
    };
  }

  const normalTests = [
    { id: 'pt-fbs', testId: 't-fbs', resultValue: '96', isAbnormal: false, method: 'Enzymatic (GOD-PAP)', test: { id: 't-fbs', code: 'FBS', name: 'Fasting Blood Glucose (FBS)', unit: 'mg/dL', refRangeText: '70 - 110', refRangeLow: 70, refRangeHigh: 110, category: 'Clinical Chemistry', method: 'Enzymatic (GOD-PAP)' } },
    { id: 'pt-hba1c', testId: 't-hba1c', resultValue: '5.6', isAbnormal: false, method: 'HPLC', test: { id: 't-hba1c', code: 'HBA1C', name: 'Glycated Hemoglobin (HbA1c)', unit: '%', refRangeText: '4.5 - 5.7', refRangeLow: 4.5, refRangeHigh: 5.7, category: 'Clinical Chemistry', method: 'HPLC' } },
    { id: 'pt-creat', testId: 't-creat', resultValue: '0.92', isAbnormal: false, method: 'Jaffe Kinetic', test: { id: 't-creat', code: 'CREAT', name: 'Serum Creatinine', unit: 'mg/dL', refRangeText: '0.6 - 1.2', refRangeLow: 0.6, refRangeHigh: 1.2, category: 'Renal Function Tests', method: 'Jaffe Kinetic' } },
    { id: 'pt-chol', testId: 't-chol', resultValue: '178', isAbnormal: false, method: 'Photometric', test: { id: 't-chol', code: 'CHOL', name: 'Total Cholesterol', unit: 'mg/dL', refRangeText: '< 200', refRangeHigh: 200, category: 'Lipid Profile', method: 'Photometric' } },
    { id: 'pt-tg', testId: 't-tg', resultValue: '132', isAbnormal: false, method: 'GPO-PAP', test: { id: 't-tg', code: 'TG', name: 'Triglycerides (TG)', unit: 'mg/dL', refRangeText: '< 150', refRangeHigh: 150, category: 'Lipid Profile', method: 'GPO-PAP' } },
  ];

  if (mode !== 'dense') {
    return { ...baseSample, tests: normalTests };
  }

  const extraDenseTests = [
    { id: 'pt-urea', testId: 't-urea', resultValue: '31', isAbnormal: false, test: { id: 't-urea', code: 'UREA', name: 'Blood Urea', unit: 'mg/dL', refRangeText: '15 - 45', refRangeLow: 15, refRangeHigh: 45, category: 'Renal Function Tests' } },
    { id: 'pt-ua', testId: 't-ua', resultValue: '5.4', isAbnormal: false, test: { id: 't-ua', code: 'URIC', name: 'Serum Uric Acid', unit: 'mg/dL', refRangeText: '3.5 - 7.2', refRangeLow: 3.5, refRangeHigh: 7.2, category: 'Renal Function Tests' } },
    { id: 'pt-na', testId: 't-na', resultValue: '141', isAbnormal: false, test: { id: 't-na', code: 'NA', name: 'Serum Sodium (Na+)', unit: 'mmol/L', refRangeText: '136 - 145', refRangeLow: 136, refRangeHigh: 145, category: 'Renal Function Tests' } },
    { id: 'pt-k', testId: 't-k', resultValue: '4.2', isAbnormal: false, test: { id: 't-k', code: 'K', name: 'Serum Potassium (K+)', unit: 'mmol/L', refRangeText: '3.5 - 5.1', refRangeLow: 3.5, refRangeHigh: 5.1, category: 'Renal Function Tests' } },
    { id: 'pt-alt', testId: 't-alt', resultValue: '24', isAbnormal: false, test: { id: 't-alt', code: 'ALT', name: 'SGPT / ALT', unit: 'U/L', refRangeText: '5 - 41', refRangeLow: 5, refRangeHigh: 41, category: 'Liver Function Tests' } },
    { id: 'pt-ast', testId: 't-ast', resultValue: '22', isAbnormal: false, test: { id: 't-ast', code: 'AST', name: 'SGOT / AST', unit: 'U/L', refRangeText: '5 - 40', refRangeLow: 5, refRangeHigh: 40, category: 'Liver Function Tests' } },
    { id: 'pt-alp', testId: 't-alp', resultValue: '82', isAbnormal: false, test: { id: 't-alp', code: 'ALP', name: 'Alkaline Phosphatase (ALP)', unit: 'U/L', refRangeText: '40 - 130', refRangeLow: 40, refRangeHigh: 130, category: 'Liver Function Tests' } },
    { id: 'pt-tbil', testId: 't-tbil', resultValue: '0.8', isAbnormal: false, test: { id: 't-tbil', code: 'TBIL', name: 'Total Bilirubin', unit: 'mg/dL', refRangeText: '0.2 - 1.2', refRangeLow: 0.2, refRangeHigh: 1.2, category: 'Liver Function Tests' } },
    { id: 'pt-dbil', testId: 't-dbil', resultValue: '0.2', isAbnormal: false, test: { id: 't-dbil', code: 'DBIL', name: 'Direct Bilirubin', unit: 'mg/dL', refRangeText: '0.0 - 0.3', refRangeLow: 0, refRangeHigh: 0.3, category: 'Liver Function Tests' } },
    { id: 'pt-tp', testId: 't-tp', resultValue: '7.1', isAbnormal: false, test: { id: 't-tp', code: 'TP', name: 'Total Serum Protein', unit: 'g/dL', refRangeText: '6.4 - 8.3', refRangeLow: 6.4, refRangeHigh: 8.3, category: 'Liver Function Tests' } },
    { id: 'pt-alb', testId: 't-alb', resultValue: '4.3', isAbnormal: false, test: { id: 't-alb', code: 'ALB', name: 'Serum Albumin', unit: 'g/dL', refRangeText: '3.5 - 5.2', refRangeLow: 3.5, refRangeHigh: 5.2, category: 'Liver Function Tests' } },
    { id: 'pt-hdl', testId: 't-hdl', resultValue: '48', isAbnormal: false, test: { id: 't-hdl', code: 'HDL', name: 'HDL Cholesterol', unit: 'mg/dL', refRangeText: '> 40', refRangeLow: 40, category: 'Lipid Profile' } },
    { id: 'pt-ldl', testId: 't-ldl', resultValue: '104', isAbnormal: false, test: { id: 't-ldl', code: 'LDL', name: 'LDL Cholesterol', unit: 'mg/dL', refRangeText: '< 130', refRangeHigh: 130, category: 'Lipid Profile' } },
    { id: 'pt-tsh', testId: 't-tsh', resultValue: '2.15', isAbnormal: false, test: { id: 't-tsh', code: 'TSH', name: 'Thyroid Stimulating Hormone (TSH)', unit: 'uIU/mL', refRangeText: '0.4 - 4.2', refRangeLow: 0.4, refRangeHigh: 4.2, category: 'Thyroid Profile' } },
    { id: 'pt-ft4', testId: 't-ft4', resultValue: '1.25', isAbnormal: false, test: { id: 't-ft4', code: 'FT4', name: 'Free T4 (FT4)', unit: 'ng/dL', refRangeText: '0.8 - 1.8', refRangeLow: 0.8, refRangeHigh: 1.8, category: 'Thyroid Profile' } },
    { id: 'pt-ca', testId: 't-ca', resultValue: '9.4', isAbnormal: false, test: { id: 't-ca', code: 'CA', name: 'Serum Calcium (Total)', unit: 'mg/dL', refRangeText: '8.5 - 10.5', refRangeLow: 8.5, refRangeHigh: 10.5, category: 'Minerals & Vitamins' } },
    { id: 'pt-vitd', testId: 't-vitd', resultValue: '36.5', isAbnormal: false, test: { id: 't-vitd', code: 'VITD', name: 'Vitamin D (25-OH)', unit: 'ng/mL', refRangeText: '30 - 100', refRangeLow: 30, refRangeHigh: 100, category: 'Minerals & Vitamins' } },
    { id: 'pt-fer', testId: 't-fer', resultValue: '98', isAbnormal: false, test: { id: 't-fer', code: 'FER', name: 'Serum Ferritin', unit: 'ng/mL', refRangeText: '30 - 300', refRangeLow: 30, refRangeHigh: 300, category: 'Minerals & Vitamins' } },
  ];

  return { ...baseSample, tests: [...normalTests, ...extraDenseTests] };
}

const ALLOWED_PREVIEW_TEMPLATES = new Set<string>([
  ...Object.keys(TEMPLATE_TO_HEADER_STYLE_MAP),
  ...Object.values(HEADER_STYLE_TO_TEMPLATE_MAP),
  'CLASSIC',
  'PREPRINTED_STATIONERY',
  'BLACK_WHITE',
]);

const ALLOWED_PREVIEW_HEADER_STYLES = new Set<string>([
  ...Object.keys(HEADER_STYLE_TO_TEMPLATE_MAP),
  ...Object.values(TEMPLATE_TO_HEADER_STYLE_MAP),
]);

const PREVIEW_CSP_HEADER =
  "default-src 'self'; script-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'";

function buildPreviewHtmlDocument(mergedSettings: any, simulationMode: PreviewSimulationMode) {
  const settings = mergedSettings || {};
  const paperSize: 'A4' | 'A5' = settings.paperSize === 'A5' ? 'A5' : 'A4';
  const isA5 = paperSize === 'A5';

  const rawHeaderStyle = typeof settings.headerStyle === 'string' ? settings.headerStyle.trim().toLowerCase() : '';
  const activeHeaderStyle = ALLOWED_PREVIEW_HEADER_STYLES.has(rawHeaderStyle) ? rawHeaderStyle : undefined;
  const rawStoredTemplate = typeof settings.reportTemplate === 'string' ? settings.reportTemplate.trim().toUpperCase() : '';
  const safeStoredTemplate = ALLOWED_PREVIEW_TEMPLATES.has(rawStoredTemplate) ? rawStoredTemplate : 'CLASSIC';
  const rawTemplate =
    (activeHeaderStyle ? HEADER_STYLE_TO_TEMPLATE_MAP[activeHeaderStyle] : null) ||
    safeStoredTemplate ||
    'CLASSIC';
  const remappedStyle = TEMPLATE_TO_HEADER_STYLE_MAP[rawTemplate];
  const candidateTemplate =
    (activeHeaderStyle && HEADER_STYLE_TO_TEMPLATE_MAP[activeHeaderStyle]) ||
    (remappedStyle && HEADER_STYLE_TO_TEMPLATE_MAP[remappedStyle]) ||
    rawTemplate;
  const template = ALLOWED_PREVIEW_TEMPLATES.has(String(candidateTemplate).toUpperCase())
    ? String(candidateTemplate).toUpperCase()
    : 'CLASSIC';

  const safeLetterheadUrl = sanitizeSafeImageUrl(settings.customLetterheadUrl);
  const hasLetterheadBg = Boolean(
    settings.useLetterheadBackground &&
    safeLetterheadUrl
  );
  const isPreprinted = Boolean(
    !hasLetterheadBg && (
      settings.headerMode === 'PREPRINTED' ||
      (!settings.headerMode && settings.letterheadMode === 'PREPRINTED') ||
      template === 'PREPRINTED_STATIONERY'
    )
  );

  const a5Eff = resolveEffectiveA5AppearanceSettings(settings, paperSize);
  const defaultTop = isPreprinted || hasLetterheadBg ? 35 : 15;
  const defaultBottom = isPreprinted || hasLetterheadBg ? 25 : 15;
  const topMm = clampMargin(a5Eff.topMarginMm ?? settings.topMarginMm, 0, 100, defaultTop);
  const bottomMm = clampMargin(a5Eff.bottomMarginMm ?? settings.bottomMarginMm, 0, 100, defaultBottom);
  const leftMm = clampMargin(a5Eff.leftMarginMm ?? settings.leftMarginMm, 0, 50, 12);
  const rightMm = clampMargin(a5Eff.rightMarginMm ?? settings.rightMarginMm, 0, 50, 12);

  const primaryCol = sanitizeCssColor(settings.primaryColor, '#0284c7');
  const formBgColor = sanitizeCssColor(settings.formBgColor, '#ffffff');
  const headerBgColor = sanitizeCssColor(settings.headerBgColor || settings.primaryColor, primaryCol);
  const headerTextColor = sanitizeCssColor(settings.headerTextColor, '#ffffff');
  const textColor = sanitizeCssColor(settings.textColor, '#0f172a');
  const borderColor = sanitizeCssColor(settings.borderColor, template === 'BLACK_WHITE' ? '#000000' : '#e2e8f0');

  const showLabName = settings.showLabName !== false;
  const labNameFontSize = Number(a5Eff.labNameFontSize ?? settings.labNameFontSize) || 20;
  const labNameColor = sanitizeCssColor(settings.labNameColor, primaryCol);
  const labNameAlignment = settings.labNameAlignment || 'RIGHT';
  const labNameStyle = settings.labNameStyle || 'DEFAULT';
  const showLabSubtitle = settings.showLabSubtitle !== false;
  const showContactInfo = settings.showContactInfo !== false;
  const showDoctorInfo = settings.showDoctorInfo !== false;
  const showPatientBox = settings.showPatientBox !== false;
  const showReportBorder = settings.showReportBorder !== false;
  const showFooter = settings.showFooter !== false;
  const showFooterSignature = settings.showFooterSignature !== false;
  const qrEnabled = settings.enableQrCode !== false;
  const qrPosition = settings.qrCodePosition || 'HEADER';
  const showBarcode = settings.showBarcode !== false;
  const barcodePosition = String(settings.barcodePosition || 'HEADER').toUpperCase();

  // Watermark settings resolved via unified renderReportWatermarkLayer / getReportWatermarkCss helpers

  const fontSize = settings.fontSize || 'MEDIUM';
  const { fontFacesCss, bodyFontCss: fontFamilyCss, headerFontCss } = buildUnifiedFontSystemCss(settings);

  let bodyFontSize = '12.5px';
  let tableFontSize = '12px';
  let tableCellPadding = '7px 10px';
  if (fontSize === 'SMALL') {
    bodyFontSize = '11px';
    tableFontSize = '10.5px';
    tableCellPadding = '5px 8px';
  } else if (fontSize === 'LARGE') {
    bodyFontSize = '14px';
    tableFontSize = '13.5px';
    tableCellPadding = '9px 12px';
  }

  const testNameFontSize = settings.testNameFontSize || (fontSize === 'SMALL' ? 10.5 : fontSize === 'LARGE' ? 13.5 : 12);
  const resultValueFontSize = settings.resultValueFontSize || (fontSize === 'SMALL' ? 10.5 : fontSize === 'LARGE' ? 13.5 : 12);
  const unitFontSize = settings.unitFontSize || (fontSize === 'SMALL' ? 9.5 : fontSize === 'LARGE' ? 12 : 11);
  const refRangeFontSize = settings.refRangeFontSize || (fontSize === 'SMALL' ? 9.5 : fontSize === 'LARGE' ? 12 : 11);
  const specialFormFontSize = Number(settings.specialFormFontSize) || 13;
  const testNameFontWeight = settings.testNameFontWeight || 'bold';
  const resultValueFontWeight = settings.resultValueFontWeight || 'normal';

  const rawTableColumns =
    settings.tableColumns && Array.isArray(settings.tableColumns) && settings.tableColumns.length > 0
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
      label:
        String(c.label || '')
          .replace(/\s*\([^)]*[\u0600-\u06FF][^)]*\)/g, '')
          .trim() || String(c.id || '').toUpperCase(),
    }));
  const groupByCategory = settings.groupByCategory !== false;
  const tableRowBorders = settings.tableRowBorders !== false;
  const tableZebraStriping = settings.tableZebraStriping === true || settings.tableStyle === 'zebra';
  const tableRowSpacing =
    settings.tableStyle === 'compact'
      ? 'COMPACT'
      : (settings.tableRowSpacing || 'COMFORTABLE');
  let customCellPadding = tableCellPadding;
  if (tableRowSpacing === 'COMPACT') customCellPadding = '4px 8px';
  else if (tableRowSpacing === 'RELAXED') customCellPadding = '11px 14px';

  const sample = buildSampleFixture(simulationMode);
  const cleanBase = String(settings.serverBaseUrl || 'http://127.0.0.1:8080').trim().replace(/\/+$/, '');
  const verifyUrl = buildReportQrPayload({
    mode: settings.qrCodeMode,
    sample,
    patient: sample.patient,
    tests: sample.tests,
    settings,
    baseUrl: cleanBase,
    isBlank: simulationMode === 'blank' || simulationMode === 'unlined' || simulationMode === 'letterhead',
  });
  const qrSvg = generateRealQrSvg(verifyUrl, 64, settings.printColorMode === 'BW_ARROWS' ? '#000000' : primaryCol);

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
  const safeDocTitle = hasConfiguredSupervisors ? escapeHtml(resolvedSupervisors[0].title) : escapeHtml(settings.doctorTitle ?? '');
  const safeDocName = hasConfiguredSupervisors ? escapeHtml(resolvedSupervisors[0].name) : escapeHtml(settings.doctorName ?? '');
  const safeLicense = sanitizeReportLicense(settings.labLicense || settings.doctorLicense);
  const safeFooter = escapeHtml(settings.reportFooter ?? '');

  const renderWatermark = () => renderReportWatermarkLayer({ ...settings, reportTemplate: template, headerStyle: activeHeaderStyle || settings.headerStyle }, paperSize);

  const renderFooter = (fText: string, lName: string) =>
    renderUnifiedReportFooter({
      settings,
      template,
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
      sampleNumber: String(sample.sampleNumber || `${new Date().getFullYear()}-1001`),
      qrSvgHtml: qrSvg,
      primaryCol,
      borderColor,
      safeFooter: fText,
      safeLabName: lName,
      safeAddress,
      safePhone,
      supervisors: safeSupervisors,
      safeDocName,
      safeDocTitle,
    });

  const templateCss = buildUnifiedTemplateThemeCss({
    settings,
    template,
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
    safeLetterheadUrl,
    bodyFontSize,
    tableFontSize,
    tableCellPadding,
  });

  const headerParams = {
    settings: { ...settings, sampleNumber: sample.sampleNumber, topMarginMm: topMm, bottomMarginMm: bottomMm },
    safeLabName,
    safeLabSubtitle,
    safeAddress,
    safePhone,
    safeDocName,
    safeDocTitle,
    supervisors: safeSupervisors,
    safeLicense,
    isPreprinted,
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
    sampleNumber: sample.sampleNumber,
    template,
    headerStyle: activeHeaderStyle,
    primaryCol,
    verifyUrl,
    paperSize,
  };

  const patientBoxParams = {
    showPatientBox,
    safePatientName: simulationMode === 'blank' || simulationMode === 'unlined'
      ? '<span style="display:inline-block; width:100%; max-width:145px; border-bottom:1px dotted #94a3b8;">&nbsp;</span>'
      : escapeHtml(sample.patient.name),
    safeDoctorName: simulationMode === 'blank' || simulationMode === 'unlined'
      ? '<span style="display:inline-block; width:100%; max-width:125px; border-bottom:1px dotted #94a3b8;">&nbsp;</span>'
      : escapeHtml(sample.doctor.name),
    companyName: '',
    clinicalAge: simulationMode === 'blank' || simulationMode === 'unlined' ? '____' : '34 Years',
    gender: simulationMode === 'blank' || simulationMode === 'unlined' ? '[ ] M  [ ] F' : 'MALE',
    sampleNumber: sample.sampleNumber,
    primaryCol,
    createdAt: simulationMode === 'blank' || simulationMode === 'unlined' ? '____-__-__' : sample.createdAt,
    settings: { ...settings, showBarcode, barcodePosition },
    paperSize,
  };

  const containerClass = isA5 ? 'report-card paper-a5' : 'report-card';
  let renderedPages: string[] = [];

  if (simulationMode === 'letterhead') {
    renderedPages = [`
      <div class="${containerClass}">
        ${renderWatermark()}
        <div class="report-main-content">
          ${renderPrintHeader(headerParams)}
          <div class="blank-unlined-canvas blank-letterhead-canvas" style="flex: 1; min-height: ${isA5 ? '75mm' : '120mm'}; width: 100%; background: transparent;"></div>
        </div>
        <div class="report-footer-pinned">
          ${renderFooter(safeFooter, safeLabName)}
        </div>
      </div>
    `];
  } else if (simulationMode === 'blank' || simulationMode === 'unlined') {
    const showRuledLines = simulationMode === 'blank';
    const thHtml = visibleColumns
      .map((col: any) => `<th style="text-align: ${col.align || 'left'}; padding: ${customCellPadding}; font-weight: 800; font-size: ${isA5 ? '9.5px' : '11px'};">${escapeHtml(col.label)}</th>`)
      .join('');
    const blankRowLines = Array.from({ length: isA5 ? 10 : 14 }, (_, i) => i);
    const blankTableHtml = showRuledLines
      ? `
        <table class="blank-table" style="width: 100%; border-collapse: collapse; margin-bottom: ${isA5 ? '8px' : '16px'};" dir="ltr">
          <thead><tr class="table-header">${thHtml}</tr></thead>
          <tbody>
            ${blankRowLines.map((idx) => `
              <tr style="height: ${isA5 ? '24px' : '30px'}; background: ${tableZebraStriping && idx % 2 === 1 ? 'rgba(248, 250, 252, 0.5)' : 'transparent'}; ${tableRowBorders ? `border-bottom: 1px dashed ${borderColor};` : ''}">
                ${visibleColumns.map(() => `<td style="padding: ${customCellPadding};">&nbsp;</td>`).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>`
      : `
        <table class="blank-table" style="width: 100%; border-collapse: collapse; margin-bottom: ${isA5 ? '8px' : '12px'};" dir="ltr">
          <thead><tr class="table-header">${thHtml}</tr></thead>
        </table>
        <div class="blank-unlined-canvas" style="flex: 1; min-height: ${isA5 ? '70mm' : '110mm'}; width: 100%; background: transparent;"></div>`;

    renderedPages = [`
      <div class="${containerClass}">
        ${renderWatermark()}
        <div class="report-main-content">
          ${renderPrintHeader(headerParams)}
          ${renderPatientMetaBox(patientBoxParams)}
          ${blankTableHtml}
        </div>
        <div class="report-footer-pinned">
          ${renderFooter(safeFooter, safeLabName)}
        </div>
      </div>
    `];
  } else {
    const previewPriorSamples =
      settings.showPreviousResults !== false && simulationMode === 'cbc'
        ? [
            {
              id: 'preview-prior-cbc-1',
              sampleNumber: 1982,
              patientId: sample.patientId,
              createdAt: '2026-10-26T10:15:00.000Z',
              tests: [
                {
                  id: 'pt-cbc-prior-1',
                  testId: 't-cbc',
                  resultValue: [
                    '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
                    'ERYTHROID: RBC: 4.78 10^6/uL | HGB: 14.1 g/dL | HCT: 42.4 % | MCV: 88.7 fL | MCH: 29.5 pg | MCHC: 33.2 g/dL | RDW: 13.3 %',
                    'PLATELETS: PLT: 254 10^3/uL | MPV: 9.0 fL | PDW: 12.6 % | PCT: 0.23 %',
                    'LEUKOCYTES: Total WBC: 6.9 10^3/uL',
                    'DIFFERENTIAL_3PART: GRA%: 59.5 % | GRA#: 4.11 10^3/uL | LYM%: 33.8 % | LYM#: 2.33 10^3/uL | MID%: 6.7 % | MID#: 0.46 10^3/uL',
                    'DIFFERENTIAL: Neut: 59.5% | Lymph: 33.8% | Mono: 4.4% | Eos: 1.8% | Baso: 0.5% (Sum: 100%)',
                  ].join('\n'),
                  test: { id: 't-cbc', code: 'CBC', name: 'Complete Blood Count (CBC)' },
                },
              ],
            },
            {
              id: 'preview-prior-cbc-2',
              sampleNumber: 1715,
              patientId: sample.patientId,
              createdAt: '2026-06-08T09:05:00.000Z',
              tests: [
                {
                  id: 'pt-cbc-prior-2',
                  testId: 't-cbc',
                  resultValue: [
                    '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
                    'ERYTHROID: RBC: 4.65 10^6/uL | HGB: 13.8 g/dL | HCT: 41.2 % | MCV: 88.6 fL | MCH: 29.7 pg | MCHC: 33.5 g/dL | RDW: 13.5 %',
                    'PLATELETS: PLT: 242 10^3/uL | MPV: 8.9 fL | PDW: 12.9 % | PCT: 0.22 %',
                    'LEUKOCYTES: Total WBC: 7.1 10^3/uL',
                    'DIFFERENTIAL_3PART: GRA%: 57.2 % | GRA#: 4.06 10^3/uL | LYM%: 35.1 % | LYM#: 2.49 10^3/uL | MID%: 7.7 % | MID#: 0.55 10^3/uL',
                    'DIFFERENTIAL: Neut: 57.2% | Lymph: 35.1% | Mono: 5.1% | Eos: 2.1% | Baso: 0.5% (Sum: 100%)',
                  ].join('\n'),
                  test: { id: 't-cbc', code: 'CBC', name: 'Complete Blood Count (CBC)' },
                },
              ],
            },
          ]
        : settings.showPreviousResults !== false && simulationMode === 'urinalysis'
          ? [
              {
                id: 'preview-prior-gue-1',
                sampleNumber: 1945,
                patientId: sample.patientId,
                createdAt: '2026-09-12T09:30:00.000Z',
                tests: [
                  {
                    id: 'pt-gue-prior-1',
                    testId: 't-gue',
                    resultValue: [
                      '[GENERAL URINE EXAMINATION (G.U.E)]',
                      'PHYSICAL: Color: Yellow | Clarity: Clear | Sp.Gr: 1.020 | pH: 6.0 | Volume: Random | Odor: Normal',
                      'CHEMICAL: Protein: Nil | Sugar: Nil | Ketones: Negative | Bilirubin: Negative | Urob: Normal | Blood: Negative | Nitrite: Negative | Leukocytes: Negative',
                      'MICROSCOPIC: Pus: 2-4 /HPF | RBCs: 0-1 /HPF | Epith: Few | Crystals: Nil | Casts: Nil | Bacteria: Nil',
                    ].join('\n'),
                    test: { id: 't-gue', code: 'GUE', name: 'General Urine Examination (G.U.E)' },
                  },
                ],
              },
            ]
          : [];
    renderedPages = renderPrintBodyPages({
      sample,
      store: { samples: previewPriorSamples, specialties: [], testGroups: [] },
      settings: { ...settings, topMarginMm: topMm, bottomMarginMm: bottomMm, leftMarginMm: leftMm, rightMarginMm: rightMm },
      paperSize,
      sectionParam: simulationMode === 'cbc' ? 'cbc' : 'all',
      cbcLayout: settings.cbcLayoutTemplate || 'CLASSIC_5PART',
      template,
      primaryCol,
      textColor,
      borderColor,
      headerBgColor,
      headerTextColor,
      testNameFontSize,
      resultValueFontSize,
      unitFontSize,
      refRangeFontSize,
      reportTitleFontSize: Number(settings.reportTitleFontSize) || undefined,
      specialFormFontSize,
      testNameFontWeight,
      resultValueFontWeight,
      customCellPadding,
      tableRowBorders,
      tableZebraStriping,
      visibleColumns,
      groupByCategory,
      isSingleMode: false,
      containerClass,
      renderWatermark,
      renderFooter,
      safePatientName: escapeHtml(sample.patient.name),
      safeDoctorName: escapeHtml(sample.doctor.name),
      safeLabName,
      safeFooter,
      clinicalAge: '34 Years',
      patient: sample.patient,
      doctor: sample.doctor,
      headerParams,
      patientBoxParams,
    });
  }

  const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8" />
  <base href="/" />
  <style>
    ${fontFacesCss}
    @page { size: ${paperSize} portrait; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body {
      margin: 0;
      padding: 0;
      background: transparent;
      font-family: ${fontFamilyCss};
      font-size: ${bodyFontSize};
      color: #0f172a;
      line-height: 1.4;
      direction: ltr;
      text-align: left;
    }
    .preview-pages-stack {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
      padding: 6px 0 12px 0;
    }
    table td, table th { font-size: ${tableFontSize}; padding: ${tableCellPadding}; }
    .report-card, .report-card * { font-family: ${fontFamilyCss} !important; }
    ${buildHeaderBrandFontRuleCss(headerFontCss)}
    .report-card {
      width: ${isA5 ? '148mm' : '210mm'};
      min-height: ${isA5 ? '208mm' : '296mm'};
      margin: 0 auto;
      padding: ${topMm}mm ${rightMm}mm ${bottomMm}mm ${leftMm}mm !important;
      position: relative;
      background: ${formBgColor};
      ${hasLetterheadBg ? `background-image: url('${safeLetterheadUrl}') !important; background-size: 100% 100% !important; background-repeat: no-repeat !important; background-position: center top !important;` : ''}
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.22);
      border-radius: ${showReportBorder && !hasLetterheadBg ? '8px' : '0'};
      overflow: visible;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-sizing: border-box;
      ${!showReportBorder || hasLetterheadBg ? 'border: none !important;' : ''}
    }
    .report-main-content { flex: 1 0 auto; display: flex; flex-direction: column; position: relative; z-index: 1; }
    .report-footer-pinned { margin-top: auto; flex-shrink: 0; position: relative; z-index: 1; }
    ${getReportWatermarkCss(settings, paperSize)}
    table, .header-border { position: relative; z-index: 1; }
    ${templateCss}
    ${getA5CompactHeaderCss()}
  </style>
</head>
<body>
  <div class="preview-pages-stack">
    ${renderedPages.join('\n')}
  </div>
</body>
</html>`;

  return { html, pageCount: renderedPages.length, paperSize };
}

export async function POST(request: NextRequest) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/templates/preview', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json().catch(() => ({}));
    const saved = (await getSettingsSql()) || {};
    const incomingSettings = body?.settings && typeof body.settings === 'object' ? body.settings : body || {};
    const merged = { ...saved, ...incomingSettings };
    if (
      typeof incomingSettings.logoUrl === 'string' &&
      incomingSettings.logoUrl.trim().length > 0 &&
      !Object.prototype.hasOwnProperty.call(incomingSettings, 'logoSource')
    ) {
      merged.logoSource = 'upload';
    }
    const modeRaw = String(body?.simulationMode || 'normal').toLowerCase();
    const simulationMode: PreviewSimulationMode =
      modeRaw === 'dense' || modeRaw === 'blank' || modeRaw === 'unlined' || modeRaw === 'letterhead' || modeRaw === 'cbc' || modeRaw === 'urinalysis'
        ? (modeRaw as PreviewSimulationMode)
        : 'normal';

    const result = buildPreviewHtmlDocument(merged, simulationMode);
    return NextResponse.json(result, {
      headers: {
        'Content-Security-Policy': PREVIEW_CSP_HEADER,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل توليد معاينة الفورمة', { logTag: 'templates_preview' });
  }
}

export async function GET(request: NextRequest) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/templates/preview', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const saved = (await getSettingsSql()) || {};
    const cbcLayoutOverride = searchParams.get('cbcLayout')?.trim();
    const mergedGet = cbcLayoutOverride ? { ...saved, cbcLayoutTemplate: cbcLayoutOverride } : saved;
    const modeRaw = String(searchParams.get('simulationMode') || 'normal').toLowerCase();
    const simulationMode: PreviewSimulationMode =
      modeRaw === 'dense' || modeRaw === 'blank' || modeRaw === 'unlined' || modeRaw === 'letterhead' || modeRaw === 'cbc' || modeRaw === 'urinalysis'
        ? (modeRaw as PreviewSimulationMode)
        : 'normal';
    const result = buildPreviewHtmlDocument(mergedGet, simulationMode);
    return new Response(result.html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': PREVIEW_CSP_HEADER,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل توليد معاينة الفورمة', { logTag: 'templates_preview' });
  }
}
