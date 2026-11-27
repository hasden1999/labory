import { NextRequest, NextResponse } from 'next/server';
import { getSettingsSql } from '../../../../lib/repos';
import {
  renderPrintHeader,
  renderPatientMetaBox,
  getA5CompactHeaderCss,
  generateBarcodePatternSvg,
  HEADER_STYLE_TO_TEMPLATE_MAP,
  TEMPLATE_TO_HEADER_STYLE_MAP,
  isModernCuratedTemplate,
  sanitizeReportLicense,
  renderReportWatermarkLayer,
  getReportWatermarkCss,
} from '../../samples/[id]/print/PrintHeader';
import { renderPrintBodyPages } from '../../samples/[id]/print/PrintBody';
import { resolveLabSupervisors } from '../../../../lib/supervisors';
import { buildReportQrPayload, generateRealQrSvg } from '../../../../lib/barcodeQr';

export const dynamic = 'force-dynamic';

type PreviewSimulationMode = 'normal' | 'dense' | 'blank' | 'unlined' | 'letterhead' | 'cbc';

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
    sampleNumber: '2026-1001',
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

  if (mode === 'cbc') {
    return {
      ...baseSample,
      tests: [
        { id: 'pt-wbc', testId: 't-wbc', resultValue: '7.4', isAbnormal: false, test: { id: 't-wbc', code: 'WBC', name: 'White Blood Cells (WBC)', unit: '10^3/uL', refRangeText: '4.0 - 11.0', refRangeLow: 4, refRangeHigh: 11, category: 'Hematology' } },
        { id: 'pt-rbc', testId: 't-rbc', resultValue: '4.92', isAbnormal: false, test: { id: 't-rbc', code: 'RBC', name: 'Red Blood Cells (RBC)', unit: '10^6/uL', refRangeText: '4.5 - 5.9', refRangeLow: 4.5, refRangeHigh: 5.9, category: 'Hematology' } },
        { id: 'pt-hgb', testId: 't-hgb', resultValue: '14.6', isAbnormal: false, test: { id: 't-hgb', code: 'HGB', name: 'Hemoglobin (HGB)', unit: 'g/dL', refRangeText: '13.0 - 17.5', refRangeLow: 13, refRangeHigh: 17.5, category: 'Hematology' } },
        { id: 'pt-hct', testId: 't-hct', resultValue: '43.8', isAbnormal: false, test: { id: 't-hct', code: 'HCT', name: 'Hematocrit (HCT)', unit: '%', refRangeText: '40.0 - 52.0', refRangeLow: 40, refRangeHigh: 52, category: 'Hematology' } },
        { id: 'pt-plt', testId: 't-plt', resultValue: '268', isAbnormal: false, test: { id: 't-plt', code: 'PLT', name: 'Platelets Count (PLT)', unit: '10^3/uL', refRangeText: '150 - 450', refRangeLow: 150, refRangeHigh: 450, category: 'Hematology' } },
        { id: 'pt-neu', testId: 't-neu', resultValue: '58.2', isAbnormal: false, test: { id: 't-neu', code: 'NEU%', name: 'Neutrophils %', unit: '%', refRangeText: '40.0 - 70.0', refRangeLow: 40, refRangeHigh: 70, category: 'Hematology' } },
        { id: 'pt-lym', testId: 't-lym', resultValue: '32.4', isAbnormal: false, test: { id: 't-lym', code: 'LYM%', name: 'Lymphocytes %', unit: '%', refRangeText: '20.0 - 45.0', refRangeLow: 20, refRangeHigh: 45, category: 'Hematology' } },
        { id: 'pt-mon', testId: 't-mon', resultValue: '6.8', isAbnormal: false, test: { id: 't-mon', code: 'MON%', name: 'Monocytes %', unit: '%', refRangeText: '2.0 - 10.0', refRangeLow: 2, refRangeHigh: 10, category: 'Hematology' } },
      ],
    };
  }

  const normalTests = [
    { id: 'pt-fbs', testId: 't-fbs', resultValue: '96', isAbnormal: false, test: { id: 't-fbs', code: 'FBS', name: 'Fasting Blood Glucose (FBS)', unit: 'mg/dL', refRangeText: '70 - 110', refRangeLow: 70, refRangeHigh: 110, category: 'Clinical Chemistry' } },
    { id: 'pt-hba1c', testId: 't-hba1c', resultValue: '5.6', isAbnormal: false, test: { id: 't-hba1c', code: 'HBA1C', name: 'Glycated Hemoglobin (HbA1c)', unit: '%', refRangeText: '4.5 - 5.7', refRangeLow: 4.5, refRangeHigh: 5.7, category: 'Clinical Chemistry' } },
    { id: 'pt-creat', testId: 't-creat', resultValue: '0.92', isAbnormal: false, test: { id: 't-creat', code: 'CREAT', name: 'Serum Creatinine', unit: 'mg/dL', refRangeText: '0.6 - 1.2', refRangeLow: 0.6, refRangeHigh: 1.2, category: 'Renal Function Tests' } },
    { id: 'pt-chol', testId: 't-chol', resultValue: '178', isAbnormal: false, test: { id: 't-chol', code: 'CHOL', name: 'Total Cholesterol', unit: 'mg/dL', refRangeText: '< 200', refRangeHigh: 200, category: 'Lipid Profile' } },
    { id: 'pt-tg', testId: 't-tg', resultValue: '132', isAbnormal: false, test: { id: 't-tg', code: 'TG', name: 'Triglycerides (TG)', unit: 'mg/dL', refRangeText: '< 150', refRangeHigh: 150, category: 'Lipid Profile' } },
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

function buildPreviewHtmlDocument(mergedSettings: any, simulationMode: PreviewSimulationMode) {
  const settings = mergedSettings || {};
  const paperSize: 'A4' | 'A5' = settings.paperSize === 'A5' ? 'A5' : 'A4';
  const isA5 = paperSize === 'A5';

  const activeHeaderStyle = settings.headerStyle;
  const rawTemplate =
    (activeHeaderStyle ? HEADER_STYLE_TO_TEMPLATE_MAP[activeHeaderStyle] : null) ||
    settings.reportTemplate ||
    'CLASSIC';
  const remappedStyle = TEMPLATE_TO_HEADER_STYLE_MAP[rawTemplate];
  const template =
    (activeHeaderStyle && HEADER_STYLE_TO_TEMPLATE_MAP[activeHeaderStyle]) ||
    (remappedStyle && HEADER_STYLE_TO_TEMPLATE_MAP[remappedStyle]) ||
    rawTemplate;

  const hasLetterheadBg = Boolean(
    settings.useLetterheadBackground &&
    settings.customLetterheadUrl
  );
  const isPreprinted = Boolean(
    !hasLetterheadBg && (
      settings.headerMode === 'PREPRINTED' ||
      (!settings.headerMode && settings.letterheadMode === 'PREPRINTED') ||
      template === 'PREPRINTED_STATIONERY'
    )
  );

  const defaultTop = isPreprinted || hasLetterheadBg ? 35 : 15;
  const defaultBottom = isPreprinted || hasLetterheadBg ? 25 : 15;
  const topMm = clampMargin(settings.topMarginMm, 0, 100, defaultTop);
  const bottomMm = clampMargin(settings.bottomMarginMm, 0, 100, defaultBottom);
  const leftMm = clampMargin(settings.leftMarginMm, 0, 50, 12);
  const rightMm = clampMargin(settings.rightMarginMm, 0, 50, 12);

  const primaryCol = settings.primaryColor || '#0284c7';
  const formBgColor = settings.formBgColor || '#ffffff';
  const headerBgColor = settings.headerBgColor || primaryCol;
  const headerTextColor = settings.headerTextColor || '#ffffff';
  const textColor = settings.textColor || '#0f172a';
  const borderColor = settings.borderColor || (template === 'BLACK_WHITE' ? '#000000' : '#e2e8f0');

  const showLabName = settings.showLabName !== false;
  const labNameFontSize = Number(settings.labNameFontSize) || 20;
  const labNameColor = settings.labNameColor || primaryCol;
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

  const fontFamily = settings.fontFamily || 'Tajawal';
  const fontSize = settings.fontSize || 'MEDIUM';
  let fontFamilyCss = `'Tajawal', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`;
  if (fontFamily === 'Cairo') {
    fontFamilyCss = `'Cairo', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`;
  } else if (fontFamily === 'IBM Plex Sans Arabic') {
    fontFamilyCss = `'IBM Plex Sans Arabic', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`;
  } else if (fontFamily === 'Almarai') {
    fontFamilyCss = `'Almarai', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`;
  } else if (fontFamily === 'System') {
    fontFamilyCss = `system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`;
  }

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
  const tableRowSpacing = settings.tableRowSpacing || (settings.tableStyle === 'compact' ? 'COMPACT' : 'COMFORTABLE');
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
  const qrSvg = generateRealQrSvg(verifyUrl, 64, primaryCol);

  const safeLabName = escapeHtml(settings.labName || 'مختبر الشفاء التخصصي للتحليلات المرضية');
  const safeLabSubtitle = escapeHtml(settings.labSubtitle || 'فحوصات مرضية وتطبيقية دقيقة');
  const safeAddress = escapeHtml(settings.address || 'بغداد - شارع الكندي');
  const safePhone = escapeHtml(settings.phone || '07700000000');
  const resolvedSupervisors = resolveLabSupervisors(settings);
  const safeSupervisors = resolvedSupervisors.map((s) => ({
    name: escapeHtml(s.name),
    title: escapeHtml(s.title),
  }));
  const hasConfiguredSupervisors = resolvedSupervisors.length > 0;
  const safeDocTitle = hasConfiguredSupervisors ? escapeHtml(resolvedSupervisors[0].title) : escapeHtml(settings.doctorTitle ?? '');
  const safeDocName = hasConfiguredSupervisors ? escapeHtml(resolvedSupervisors[0].name) : escapeHtml(settings.doctorName ?? '');
  const safeLicense = sanitizeReportLicense(settings.labLicense || settings.doctorLicense);
  const safeFooter = escapeHtml(settings.reportFooter || 'This report has been electronically verified and clinically validated.');

  const renderWatermark = () => renderReportWatermarkLayer(settings, paperSize);

  const renderFooter = (fText: string, lName: string) => {
    const showFooterQr = qrEnabled && qrPosition === 'FOOTER';
    const showFooterBarcode = showBarcode && barcodePosition === 'FOOTER';
    const footerBarcodeHtml = showFooterBarcode
      ? generateBarcodePatternSvg(String(sample.sampleNumber || '2026-1001'), {
          compact: isA5,
          maxWidth: isA5 ? '115px' : '145px',
          lightBg: true,
        })
      : '';
    if (!showFooter) {
      if (!showFooterQr && !showFooterBarcode) return '';
      return `
        <div style="margin-top: 8px; padding-top: 6px; display: flex; justify-content: flex-end; align-items: center; gap: 12px; position: relative; z-index: 1;" dir="ltr">
          ${footerBarcodeHtml}
          ${showFooterQr ? `<div style="text-align: center;">${qrSvg}</div>` : ''}
        </div>
      `;
    }
    return `
      <div style="margin-top: 10px; border-top: 1px dashed ${borderColor}; padding-top: 8px; display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 10px; color: #64748b; position: relative; z-index: 1;" dir="ltr">
        <div>
          <div>${fText}</div>
          ${isPreprinted || !showLabName ? '' : `<div style="margin-top: 2px; color: #94a3b8;">${lName} • Accredited Clinical Diagnostics</div>`}
        </div>
        <div style="display: flex; align-items: center; gap: 12px; flex-shrink: 0;">
          ${footerBarcodeHtml}
          ${showFooterQr ? `<div style="text-align: center;">${qrSvg}<div style="font-size: 9px; color: #64748b; margin-top: 2px;">Scan to Verify</div></div>` : ''}
          ${showFooterSignature ? `
            <div style="font-weight: 700; color: #0f172a; text-align: left;" dir="ltr">
              <div>Approved by Clinical Pathologist</div>
              <div style="font-size: 9px; color: #64748b;">Clinically Validated &amp; Approved</div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  };

  let templateCss = '';
  const secCol = settings.secondaryColor || '#06b6d4';
  if (template === 'NAVY_GOLD_PRESTIGE') {
    templateCss = `.report-card { border: 1.5px solid #0b132b; border-top: 4px solid #d97706; border-radius: 8px; } .header-border { border-bottom: 2px solid #d97706 !important; } .table-header { background: #0b132b !important; color: #fde68a !important; }`;
  } else if (template === 'COMPACT_COLORFUL_A5') {
    templateCss = `.report-card { border: 1px solid ${primaryCol}50; border-radius: 8px; } .table-header { background: linear-gradient(90deg, ${primaryCol}, ${secCol}) !important; color: #ffffff !important; } table td, table th { padding: 5px 7px !important; }`;
  } else if (template === 'MINIMAL_PURE_LINE' || template === 'BLACK_WHITE' || template === 'MONOCHROME_LASER') {
    templateCss = `.report-card { border: 1.5px solid #000000; border-radius: 0px; box-shadow: none !important; } .header-border { border-bottom: 1.5px solid #000000 !important; } .table-header { background: #000000 !important; color: #ffffff !important; }`;
  } else if (isModernCuratedTemplate(template)) {
    templateCss = `.report-card { border: 1.5px solid ${primaryCol}40; border-radius: 12px; } .header-border { border-bottom: 2px solid ${primaryCol} !important; } .table-header { background: linear-gradient(90deg, ${primaryCol}, ${secCol}) !important; color: #ffffff !important; }`;
  } else {
    templateCss = `.report-card { border: 2px solid #1e3a8a; border-radius: 8px; } .header-border { border-bottom: 3px solid #1e3a8a !important; } .table-header { background: #1e3a8a !important; }`;
  }

  templateCss += `
    :root, .report-card {
      --print-header-bg: ${headerBgColor};
      --print-header-text: ${headerTextColor};
      --print-primary: ${primaryCol};
      --print-border: ${borderColor};
    }
    .report-card {
      background-color: ${formBgColor} !important;
      color: ${textColor} !important;
      ${showReportBorder ? `border: 1.5px solid ${borderColor} !important;` : 'border: none !important;'}
    }
    .table-header {
      background: ${headerBgColor} !important;
      color: ${headerTextColor} !important;
    }
    .header-border {
      border-bottom: 2.5px solid ${borderColor} !important;
    }
    ${settings.tableStyle === 'grid' ? `table td, table th { border: 1px solid ${borderColor} !important; }` : ''}
  `;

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
    renderedPages = renderPrintBodyPages({
      sample,
      store: { samples: [], specialties: [], testGroups: [] },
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
  <style>
    @font-face { font-family: 'Tajawal'; font-style: normal; font-weight: 400; font-display: swap; src: local('Tajawal Regular'), local('Tajawal'), url('/fonts/Tajawal-Regular.ttf') format('truetype'); }
    @font-face { font-family: 'Tajawal'; font-style: normal; font-weight: 700; font-display: swap; src: local('Tajawal Bold'), local('Tajawal-Bold'), url('/fonts/Tajawal-Bold.ttf') format('truetype'); }
    @font-face { font-family: 'Cairo'; font-style: normal; font-weight: 400; font-display: swap; src: local('Cairo Regular'), local('Cairo'), url('/fonts/Cairo-Regular.ttf') format('truetype'); }
    @font-face { font-family: 'Cairo'; font-style: normal; font-weight: 700; font-display: swap; src: local('Cairo Bold'), local('Cairo-Bold'), url('/fonts/Cairo-Bold.ttf') format('truetype'); }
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
    .report-card {
      width: ${isA5 ? '148mm' : '210mm'};
      min-height: ${isA5 ? '208mm' : '296mm'};
      margin: 0 auto;
      padding: ${topMm}mm ${rightMm}mm ${bottomMm}mm ${leftMm}mm !important;
      position: relative;
      background: ${formBgColor};
      ${hasLetterheadBg ? `background-image: url('${escapeHtml(settings.customLetterheadUrl)}') !important; background-size: 100% 100% !important; background-repeat: no-repeat !important; background-position: center top !important;` : ''}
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
  try {
    const body = await request.json().catch(() => ({}));
    const saved = (await getSettingsSql()) || {};
    const incomingSettings = body?.settings && typeof body.settings === 'object' ? body.settings : body || {};
    const merged = { ...saved, ...incomingSettings };
    const modeRaw = String(body?.simulationMode || 'normal').toLowerCase();
    const simulationMode: PreviewSimulationMode =
      modeRaw === 'dense' || modeRaw === 'blank' || modeRaw === 'unlined' || modeRaw === 'letterhead' || modeRaw === 'cbc'
        ? (modeRaw as PreviewSimulationMode)
        : 'normal';

    const result = buildPreviewHtmlDocument(merged, simulationMode);
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل توليد معاينة الفورمة' },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const saved = (await getSettingsSql()) || {};
    const modeRaw = String(searchParams.get('simulationMode') || 'normal').toLowerCase();
    const simulationMode: PreviewSimulationMode =
      modeRaw === 'dense' || modeRaw === 'blank' || modeRaw === 'unlined' || modeRaw === 'letterhead' || modeRaw === 'cbc'
        ? (modeRaw as PreviewSimulationMode)
        : 'normal';
    const result = buildPreviewHtmlDocument(saved, simulationMode);
    return new Response(result.html, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل توليد معاينة الفورمة' },
      { status: 500 }
    );
  }
}
