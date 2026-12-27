/**
 * Dedicated 2-Page / Adaptive 3-Page Seminal Fluid Analysis (S.F.A) Print Renderer
 * - Page 1: Collection (+ optional Collection Time), Macroscopic Examination (+ Ref hints),
 *   Microscopic Examination (+ optional Fructose), Sperm Vitality with reactive curve & ovum SVG.
 * - Page 2: Sperm Motility dynamic table (%, million/mL, million/ejac), reactive Bar Chart,
 *   reactive PR/NP/IM Pie Chart + accurate WHO grade definitions, Dead Forms (plus Comment &
 *   toggle-gated Diagnostic Interpretation when rendered as a 2-page report).
 * - Page 3 (Adaptive — rendered when detailed morphology sub-defects are entered or Page 3 is toggled ON):
 *   Detailed Sperm Morphology Breakdown Table (Head / Neck / Tail / Micro), Abnormal Forms Bar Chart SVG,
 *   4 high-resolution Anatomical Vector Illustration Panels SVG, followed at the end of the report by
 *   Comment and toggle-gated English Diagnostic Interpretation (strictly hidden when OFF).
 */

import { evaluateSemenDiagnosticReport } from '@lab-manager/domain';
import {
  readRefRangeFontWeight,
  readSpecialFormLineSpacingPct,
  readUnitFontWeight,
} from '../../../../../../lib/printDesignExtensions';
import {
  parseSemen,
  computeSemenDerivedMetrics,
  formatCleanDecimal,
  formatHpfDisplay,
  renderSemenVitalityCurveSvg,
  renderSemenVitalityOvumSvg,
  renderSemenMotilityBarChartSvg,
  renderSemenMotilityPieChartSvg,
  renderSemenMorphologyBarChartSvg,
  renderSemenMorphologyDiagramSvg,
  calcMillionPerMl,
  type SfaReportTemplateId,
} from '../../../../../../lib/semenReportModel';
import {
  renderPrintHeader,
  renderPatientMetaBox,
  escapeHtml,
  toEnglishDigits,
  PrintHeaderParams,
  PatientMetaBoxParams,
} from '../PrintHeader';
import { resolveSfaEffectiveRanges } from '../../../../../../lib/specializedFormRanges';

export interface PriorSfaVisit {
  rawResultValue: string;
  date: string;
  sampleId?: string;
}

export interface SfaPrintRenderParams {
  rawResultValue: string;
  priorSfaHistory?: PriorSfaVisit[];
  isA5: boolean;
  isFirstDocumentPage: boolean;
  containerClass: string;
  template: string;
  primaryCol: string;
  textColor: string;
  borderColor: string;
  specialFormFontSize: number;
  safeFooter: string;
  safeLabName: string;
  settings?: any;
  headerParams: PrintHeaderParams;
  patientBoxParams: PatientMetaBoxParams;
  renderWatermark: () => string;
  renderFooter: (safeFooter: string, safeLabName: string) => string;
}

function formatCompactSfaHistoryDate(rawDate: string): string {
  const trimmed = String(rawDate || '').trim();
  if (!trimmed) return '-';
  const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoPrefix) return toEnglishDigits(isoPrefix[1]);
  return toEnglishDigits(trimmed);
}

export function buildSfaPatientHistoryHtml(
  history: PriorSfaVisit[] | undefined,
  opts: {
    settings?: any;
    accent?: string;
    isA5?: boolean;
    isMono?: boolean;
  } = {}
): string {
  if (!Array.isArray(history) || history.length === 0) return '';

  const isA5 = Boolean(opts.isA5);
  const isMono = Boolean(opts.isMono || opts.settings?.printColorMode === 'BW_ARROWS');
  const accent = isMono ? '#000000' : (opts.accent || '#0f766e');
  const sfaRef = resolveSfaEffectiveRanges(opts.settings);
  const maxRows = isA5 ? 1 : 2;
  const visibleVisits = history
    .filter((v) => v && typeof v.rawResultValue === 'string' && v.rawResultValue.trim() !== '')
    .slice(0, maxRows)
    .map((visit) => {
      const parsed = parseSemen(visit.rawResultValue);
      const m = computeSemenDerivedMetrics(parsed, sfaRef);
      const volClean = toEnglishDigits(String(parsed.volume || '').replace(/\s*mL\b/i, '').trim()) || '-';
      const concClean = m.isAzoospermia
        ? '0 (Azoo)'
        : toEnglishDigits(String(parsed.concentration || '').trim()) || '-';
      const totalClean = m.isAzoospermia ? '0' : toEnglishDigits(String(m.totalCountDisplay || '-'));
      const pusClean = toEnglishDigits(
        String(parsed.pusCells || '')
          .replace(/\s*(?:\/\s*hpf|per\s+hpf|hpf)\b/gi, '')
          .trim()
      ) || '-';
      return {
        date: formatCompactSfaHistoryDate(visit.date),
        vol: volClean,
        conc: concClean,
        total: totalClean,
        pr: m.isAzoospermia ? '0%' : `${formatCleanDecimal(m.gradeABNum, 0)}%`,
        motility: m.isAzoospermia ? '0%' : `${formatCleanDecimal(m.totalMotilityNum, 0)}%`,
        vitality: m.isAzoospermia ? '0%' : `${formatCleanDecimal(m.vitality1stNum, 0)}%`,
        normal: m.isAzoospermia ? '0%' : `${formatCleanDecimal(m.normalFormsNum, 0)}%`,
        pus: pusClean,
      };
    });

  if (visibleVisits.length === 0) return '';

  const borderCol = isMono ? '#000000' : '#94a3b8';
  const headBg = isMono ? '#ffffff' : `${accent}14`;
  const titleColor = isMono ? '#000000' : accent;
  const zebraBg = isMono ? '#ffffff' : '#f8fafc';
  const printExact = '-webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;';

  const tableFontPx = isA5 ? '8px' : '10px';
  const headerFontPx = isA5 ? '7.5px' : '9.5px';
  const cellPad = isA5 ? '2px 2px' : '3px 4px';
  const dateColWidth = isA5 ? '18%' : '20%';
  const headerLabel = isA5 ? 'History' : 'Patient History In Our Lab';

  const cols: Array<{ label: string; key: keyof (typeof visibleVisits)[0] }> = [
    { label: 'Vol (mL)', key: 'vol' },
    { label: 'Conc', key: 'conc' },
    { label: 'Total', key: 'total' },
    { label: 'PR (A+B)', key: 'pr' },
    { label: 'Motility', key: 'motility' },
    { label: 'Vitality', key: 'vitality' },
    { label: 'Normal', key: 'normal' },
    { label: 'Pus /HPF', key: 'pus' },
  ];

  return `
    <div data-sfa-patient-history="true" style="margin-top: ${isA5 ? '4px' : '10px'}; padding-top: ${isA5 ? '3px' : '5px'}; border-top: 1.5px solid ${titleColor}; page-break-inside: avoid; break-inside: avoid;" dir="ltr">
      <table style="width: 100%; border-collapse: collapse; table-layout: fixed; font-size: ${tableFontPx}; font-variant-numeric: tabular-nums; text-align: center; border: 1px solid ${borderCol};">
        <thead>
          <tr style="background: ${headBg}; ${printExact} color: #0f172a; font-weight: 800;">
            <th style="width: ${dateColWidth}; padding: ${cellPad}; border: 1px solid ${borderCol}; text-align: center; color: ${titleColor}; font-size: ${headerFontPx}; white-space: nowrap; overflow: hidden;">${headerLabel}</th>
            ${cols.map((c) => `<th style="padding: ${cellPad}; border: 1px solid ${borderCol}; font-weight: 800; font-size: ${headerFontPx}; color: ${isMono ? '#000000' : '#0f172a'};">${c.label}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${visibleVisits
            .map(
              (v, idx) => `
            <tr style="background: ${idx % 2 === 1 ? zebraBg : '#ffffff'}; ${printExact} font-weight: 700; color: ${isMono ? '#000000' : '#0f172a'};">
              <td style="padding: ${cellPad}; border: 1px solid ${borderCol}; font-weight: 800; color: ${isMono ? '#000000' : '#0f172a'}; background: ${isMono ? '#ffffff' : '#f8fafc'}; ${printExact} white-space: nowrap;">${escapeHtml(v.date)}</td>
              ${cols.map((c) => `<td style="padding: ${cellPad}; border: 1px solid ${borderCol}; font-weight: 700; overflow-wrap: break-word;">${escapeHtml(v[c.key])}</td>`).join('')}
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function isMonochromeTemplate(template: string): boolean {
  const t = String(template || '').toUpperCase();
  return t === 'BLACK_WHITE' || t === 'MONOCHROME_LASER' || t === 'MINIMAL_PURE_LINE';
}

function renderSectionHeading(title: string, accent: string, fontSizePx: number, isA5: boolean): string {
  const bulletSize = isA5 ? 6 : 7;
  return `
    <div style="margin-bottom: ${isA5 ? '2px' : '8px'}; display: flex; align-items: center;" dir="ltr">
      <div style="display: inline-flex; align-items: center; gap: ${isA5 ? '5px' : '7px'}; border-bottom: 1.5px solid ${accent}; padding-bottom: ${isA5 ? '1px' : '2px'}; padding-right: ${isA5 ? '12px' : '22px'};">
        <span style="display: inline-block; width: ${bulletSize}px; height: ${bulletSize}px; background: ${accent}; flex-shrink: 0;"></span>
        <span style="font-size: ${fontSizePx}px; font-weight: 800; color: #0f172a; letter-spacing: 0.15px;">${escapeHtml(title)}</span>
      </div>
    </div>
  `;
}

function renderSubHeading(title: string, accent: string, fontSizePx: number, isA5: boolean): string {
  return `
    <div style="margin-top: ${isA5 ? '1px' : '4px'}; margin-bottom: ${isA5 ? '3px' : '8px'}; display: flex; align-items: center;" dir="ltr">
      <div style="display: inline-flex; align-items: center; gap: 6px; border-bottom: 1.2px solid ${accent}; padding-bottom: ${isA5 ? '1px' : '1.5px'}; padding-right: ${isA5 ? '10px' : '18px'};">
        <span style="font-size: ${Math.max(10, fontSizePx - 1)}px; line-height: 1; color: ${accent};">&#9656;</span>
        <span style="font-size: ${fontSizePx}px; font-weight: 800; color: #0f172a;">${escapeHtml(title)}</span>
      </div>
    </div>
  `;
}

function withSvgMaxHeight(svgHtml: string, maxHeightPx: number): string {
  return svgHtml.replace(/max-height:\s*\d+(?:\.\d+)?px/i, `max-height: ${maxHeightPx}px`);
}

function formatValueHtml(text: string, abnormal: boolean, normalColor: string, isMono: boolean): string {
  const safe = escapeHtml(toEnglishDigits(text || '-'));
  if (!abnormal) {
    return `<span style="font-weight: 700; color: ${normalColor}; unicode-bidi: isolate;">${safe}</span>`;
  }
  const col = isMono ? '#000000' : '#b91c1c';
  return `<span style="font-weight: 800; font-style: italic; text-decoration: underline; color: ${col}; unicode-bidi: isolate;">${safe}</span>`;
}

/**
 * Generates 2 or 3 HTML pages (`page 1..N from N`) for a Seminal Fluid Analysis test.
 */
export function renderSfaReportPages(params: SfaPrintRenderParams): string[] {
  const {
    rawResultValue,
    priorSfaHistory,
    isA5,
    isFirstDocumentPage,
    containerClass,
    template,
    primaryCol,
    textColor,
    specialFormFontSize,
    safeFooter,
    safeLabName,
    settings,
    headerParams,
    patientBoxParams,
    renderWatermark,
    renderFooter,
  } = params;

  const sfaRef = resolveSfaEffectiveRanges(settings);
  const data = parseSemen(rawResultValue);
  const metrics = computeSemenDerivedMetrics(data, sfaRef);
  const isMono = isMonochromeTemplate(template) || settings?.printColorMode === 'BW_ARROWS';
  const accent = isMono ? '#000000' : (primaryCol || '#0f766e');
  const mainTextCol = isMono ? '#000000' : (textColor || '#0f172a');
  const sfaUnitWt = readUnitFontWeight(settings) === 'bold' ? 800 : 700;
  const sfaRefWt = readRefRangeFontWeight(settings) === 'bold' ? 800 : 700;

  // Resolve active S.F.A Report Template:
  // - Explicit 'CLASSIC_2PAGE': Original classic 2-page report (no Page 3, no Pie Chart / Total No. col)
  // - Explicit 'ADVANCED_3PAGE': Full upgraded 3-page illustrated report (unless Page 3 explicitly disabled on this sample)
  // - Omitted (legacy callers): Adaptive fallback based on whether detailed morphology data was entered
  const explicitSettingTemplate: SfaReportTemplateId | undefined =
    settings?.sfaReportTemplate === 'CLASSIC_2PAGE' || settings?.sfaReportTemplate === 'ADVANCED_3PAGE'
      ? settings.sfaReportTemplate
      : undefined;
  const effectiveSfaTemplate: SfaReportTemplateId =
    explicitSettingTemplate ??
    (metrics.morphologyBreakdown.shouldRenderMorphologyPage ? 'ADVANCED_3PAGE' : 'CLASSIC_2PAGE');
  const isClassicMode = effectiveSfaTemplate === 'CLASSIC_2PAGE';
  const includePage3 =
    !isClassicMode &&
    (explicitSettingTemplate === 'ADVANCED_3PAGE'
      ? data.includeDetailedMorphologyPage !== false
      : metrics.morphologyBreakdown.shouldRenderMorphologyPage);
  const totalPages = includePage3 ? 3 : 2;

  // Item 6: Respect user's specialFormFontSize & specialFormLineSpacingPct directly on A4 and A5
  const baseFont = Math.min(18, Math.max(10, Number(specialFormFontSize) || 14));
  const secFont = isA5 ? baseFont + 0.8 : baseFont + 1.5;
  const subFont = isA5 ? baseFont + 0.4 : baseFont + 1;
  const titleFont = isA5 ? baseFont + 2.5 : baseFont + 4.5;
  const sfaLineSpacingPct = readSpecialFormLineSpacingPct(settings);
  const sfaLineScale = Number((sfaLineSpacingPct / 100).toFixed(2));
  const scaleSfaPad = (vPx: number, hPx: number): string =>
    `${Number((vPx * sfaLineScale).toFixed(1))}px ${hPx}px`;
  const rowPad = scaleSfaPad(isA5 ? 1.5 : 3.5, isA5 ? 4 : 6);
  const secGap = `${Number(((isA5 ? 2.5 : 11) * sfaLineScale).toFixed(1))}px`;
  const p1TableLhCss = isA5 ? ' line-height: 1.15;' : '';

  // Normalize display values
  const volumeDisplay = data.volume
    ? (/mL/i.test(data.volume) ? data.volume : `${data.volume} mL`)
    : '-';
  const liqDisplay = data.liquefactionTime
    ? (/min/i.test(data.liquefactionTime) ? data.liquefactionTime : `${data.liquefactionTime} minutes`)
    : '-';
  const concDisplay = metrics.isAzoospermia
    ? (String(data.concentration || '').toLowerCase().includes('azoo') ? data.concentration : '0')
    : (data.concentration || '0');
  const pusDisplay = formatHpfDisplay(data.pusCells);
  const rbcDisplay = formatHpfDisplay(data.rbcs);
  const spermatogenicDisplay = formatHpfDisplay(data.immatureGermCells);
  const epithDisplay = String(data.epithelialCells || 'Nil').trim() || 'Nil';
  const agglutDisplay = String(data.agglutination || '0 %').trim() || '0 %';
  const microRaw = String(data.microorganisms || '').trim();
  const showMicroorganisms = Boolean(microRaw) && !/^(nil|none|absent|not seen|-)$/i.test(microRaw);
  const collectionTimeRaw = String(data.collectionTime || '').trim();
  const fructoseRaw = String(data.fructose || '').trim();
  const showFructose = Boolean(fructoseRaw) && !/^(not tested|-)$/i.test(fructoseRaw);
  const isFructoseAbnormal = /^(neg|negative|absent|low)$/i.test(fructoseRaw);

  // Additional vitality timepoints (shown cleanly only if user entered extra hours beyond 1st hour)
  const extraVitalityRows: Array<{ label: string; value: number }> = [];
  if (metrics.vitality30MinNum !== null) extraVitalityRows.push({ label: 'After 30 min', value: metrics.vitality30MinNum });
  if (metrics.vitality2ndNum !== null) extraVitalityRows.push({ label: 'After 2 hours', value: metrics.vitality2ndNum });
  if (metrics.vitality3rdNum !== null) extraVitalityRows.push({ label: 'After 3 hours', value: metrics.vitality3rdNum });
  if (metrics.vitality4thNum !== null) extraVitalityRows.push({ label: 'After 4 hours', value: metrics.vitality4thNum });

  // Reactive Vector SVGs (same engine as Live Preview)
  const rawVitalityCurveSvg = renderSemenVitalityCurveSvg(metrics, { accentColor: accent, compact: isA5 });
  const rawVitalityOvumSvg = renderSemenVitalityOvumSvg(metrics, { accentColor: accent, compact: isA5 });
  const rawMotilityBarSvg = renderSemenMotilityBarChartSvg(metrics, { accentColor: accent, compact: isA5 });
  const rawMotilityPieSvg = renderSemenMotilityPieChartSvg(metrics, {
    accentColor: accent,
    compact: isA5,
    monochrome: isMono,
  });
  const sfaHistoryHtml = buildSfaPatientHistoryHtml(priorSfaHistory, {
    settings,
    accent,
    isA5,
    isMono,
  });
  const hasPriorSfaHistory = sfaHistoryHtml.length > 0;
  const a5VitMaxH = sfaLineSpacingPct > 120 ? 74 : 84;
  const a5MotChartMaxH = isClassicMode
    ? (hasPriorSfaHistory ? 76 : 96)
    : (sfaLineSpacingPct > 120 ? (hasPriorSfaHistory ? 64 : 78) : (hasPriorSfaHistory ? 68 : 90));
  const a4DensePage2 = !isA5 && !isClassicMode && hasPriorSfaHistory && (baseFont >= 15 || sfaLineSpacingPct >= 115);
  const vitalityCurveSvg = isA5 ? withSvgMaxHeight(rawVitalityCurveSvg, a5VitMaxH) : rawVitalityCurveSvg;
  const vitalityOvumSvg = isA5 ? withSvgMaxHeight(rawVitalityOvumSvg, a5VitMaxH) : rawVitalityOvumSvg;
  const motilityBarSvg = isA5 ? withSvgMaxHeight(rawMotilityBarSvg, a5MotChartMaxH) : rawMotilityBarSvg;
  const motilityPieSvg = isA5
    ? withSvgMaxHeight(rawMotilityPieSvg, a5MotChartMaxH)
    : a4DensePage2
      ? withSvgMaxHeight(rawMotilityPieSvg, 124)
      : rawMotilityPieSvg;

  // Optional morphology defects breakdown summary (never display Nil%)
  const defectParts: string[] = [];
  const cleanDefect = (raw: string): string => {
    const t = String(raw || '').replace(/%$/, '').trim();
    if (!t || /^(nil|none|0|-)$/i.test(t)) return '';
    return /^\d+(\.\d+)?$/.test(t) ? `${t}%` : t;
  };
  const headStr = cleanDefect(data.headDefects);
  const neckStr = cleanDefect(data.neckDefects);
  const tailStr = cleanDefect(data.tailDefects);
  const microSpermiaStr = cleanDefect(data.microSpermia || '');
  const ercRaw = String(data.cytoplasmicDroplets || '').trim();
  const ercClean = ercRaw.endsWith('%') && !/\d/.test(ercRaw.slice(0, -1))
    ? ercRaw.slice(0, -1).trim()
    : ercRaw;
  const showErc = Boolean(ercClean) && !/^(nil|none|0|0%|-)$/i.test(ercClean);
  if (headStr) defectParts.push(`Head: ${headStr}`);
  if (neckStr) defectParts.push(`Neck/Mid: ${neckStr}`);
  if (tailStr) defectParts.push(`Tail: ${tailStr}`);
  if (microSpermiaStr) defectParts.push(`Micro: ${microSpermiaStr}`);
  if (showErc) defectParts.push(`ERC: ${/^\d+(\.\d+)?$/.test(ercClean) ? `${ercClean}%` : ercClean}`);

  const customNotes = String(data.pathologistNotes || '').trim();

  // Strictly Toggle-Gated Diagnostic Report (OFF by default unless explicitly enabled per-result or globally)
  const isSfaDiagEnabled =
    typeof data.diagnosticReportEnabled === 'boolean'
      ? data.diagnosticReportEnabled
      : settings?.enableSfaDiagnosticReport === true;

  let resolvedDiagnosticText = '';
  if (isSfaDiagEnabled) {
    if (data.diagnosticReportMode === 'CUSTOM') {
      resolvedDiagnosticText = String(data.diagnosticReportText || '').trim();
    } else {
      const savedText = String(data.diagnosticReportText || '').trim();
      resolvedDiagnosticText =
        savedText ||
        evaluateSemenDiagnosticReport({
          ...data,
          seminalPh: data.reactionPh,
        }).reportText;
    }
  }

  const refBadge = (txt: string): string =>
    isClassicMode
      ? ''
      : `<span style="font-size: ${Math.max(9.5, baseFont - 1.2)}px; color: ${mainTextCol}; font-weight: ${sfaRefWt}; margin-left: 4px;">(${escapeHtml(txt)})</span>`;

  // Helper for crisp aligned 2-column key-value rows
  const renderKvPairRow = (
    leftLabel: string,
    leftValHtml: string,
    rightLabel?: string,
    rightValHtml?: string
  ): string => `
    <tr>
      <td style="padding: ${rowPad}; width: 22%; font-weight: 700; color: #0f172a; font-size: ${baseFont}px; vertical-align: top;">${escapeHtml(leftLabel)}</td>
      <td style="padding: ${rowPad}; width: 2.5%; font-weight: 800; color: #1e293b; font-size: ${baseFont}px; text-align: center; vertical-align: top;">:</td>
      <td style="padding: ${rowPad}; width: 25.5%; font-size: ${baseFont}px; vertical-align: top;">${leftValHtml}</td>
      ${
        rightLabel
          ? `
            <td style="padding: ${rowPad}; width: 23%; font-weight: 700; color: #0f172a; font-size: ${baseFont}px; vertical-align: top;">${escapeHtml(rightLabel)}</td>
            <td style="padding: ${rowPad}; width: 2.5%; font-weight: 800; color: #1e293b; font-size: ${baseFont}px; text-align: center; vertical-align: top;">:</td>
            <td style="padding: ${rowPad}; width: 24.5%; font-size: ${baseFont}px; vertical-align: top;">${rightValHtml || ''}</td>
          `
          : `<td colspan="3" style="padding: ${rowPad};"></td>`
      }
    </tr>
  `;

  // =========================================================================
  // PAGE 1 OF N: Collection, Macroscopic, Microscopic, Sperm Vitality + Curves
  // =========================================================================
  const page1Html = `
    <div class="${containerClass} ${!isFirstDocumentPage ? 'page-break' : ''}">
      ${renderWatermark()}
      <div class="report-main-content">
        ${renderPrintHeader(headerParams)}
        ${renderPatientMetaBox(patientBoxParams)}

        <!-- Centered Classic Double-Rule Title harmonized with Primary Report -->
        <div style="text-align: center; margin: ${isA5 ? '0 0 3px' : '2px 0 12px'};" dir="ltr">
          <div style="display: inline-block; min-width: ${isA5 ? '58%' : '46%'}; padding: ${isA5 ? '1px 12px' : '3.5px 28px'}; border-top: 1.5px solid ${accent}; border-bottom: 1.5px solid ${accent}; font-size: ${titleFont}px; font-weight: 800; color: #0f172a; letter-spacing: 0.3px;">
            Seminal Fluid Analysis
          </div>
        </div>

        <!-- 1. Collection -->
        <div style="margin-bottom: ${secGap};" dir="ltr">
          ${renderSectionHeading('Collection', accent, secFont, isA5)}
          <table style="width: 100%; border-collapse: collapse; table-layout: fixed;${p1TableLhCss}" dir="ltr">
            <tbody>
              ${renderKvPairRow(
                'Sample obtained by',
                formatValueHtml(data.sampleObtainedBy || 'Masturbation', false, mainTextCol, isMono),
                'Abstinence period',
                `${formatValueHtml(data.abstinenceDays || '3 days', false, mainTextCol, isMono)}${refBadge(sfaRef.abstinenceText)}`
              )}
              ${
                collectionTimeRaw
                  ? renderKvPairRow(
                      'Collection time',
                      formatValueHtml(collectionTimeRaw, false, mainTextCol, isMono)
                    )
                  : ''
              }
            </tbody>
          </table>
        </div>

        <!-- 2. Macroscopic Examination -->
        <div style="margin-bottom: ${secGap};" dir="ltr">
          ${renderSectionHeading('Macroscopic Examination', accent, secFont, isA5)}
          <table style="width: 100%; border-collapse: collapse; table-layout: fixed;${p1TableLhCss}" dir="ltr">
            <tbody>
              ${renderKvPairRow(
                'Volume',
                `${formatValueHtml(volumeDisplay, metrics.abnormal.volume, mainTextCol, isMono)}${refBadge(`>=${sfaRef.volumeMin} mL`)}`,
                'Liquefaction time',
                `${formatValueHtml(liqDisplay, metrics.abnormal.liquefaction, mainTextCol, isMono)}${refBadge(`<=${sfaRef.liquefactionMax} min`)}`
              )}
              ${renderKvPairRow(
                'Color',
                formatValueHtml(data.color || 'Grayish white', metrics.abnormal.color, mainTextCol, isMono),
                'Reaction',
                `${formatValueHtml(data.reactionPh || 'Alkaline', metrics.abnormal.reaction, mainTextCol, isMono)}${refBadge(`pH >=${sfaRef.phMin}`)}`
              )}
              ${renderKvPairRow(
                'Viscosity',
                formatValueHtml(data.viscosity || 'Normal', metrics.abnormal.viscosity, mainTextCol, isMono)
              )}
            </tbody>
          </table>
        </div>

        <!-- 3. Microscopic Examination -->
        <div style="margin-bottom: ${secGap};" dir="ltr">
          ${renderSectionHeading('Microscopic Examination', accent, secFont, isA5)}

          <!-- Prominent Full-Width Total Sperm Count Equation Row -->
          <div style="padding: ${isA5 ? '1px 2px 2px' : '5px 6px 8px'}; font-size: ${baseFont}px;${p1TableLhCss} display: flex; flex-wrap: wrap; align-items: baseline; gap: ${isA5 ? '3px' : '9px'};" dir="ltr">
            <span style="font-weight: 700; color: #0f172a;">Total Sperm Count :</span>
            <span style="font-size: ${baseFont + 1}px;">${formatValueHtml(concDisplay, metrics.abnormal.concentration, mainTextCol, isMono)}</span>
            <span style="font-weight: ${sfaUnitWt}; color: ${mainTextCol};">million / mL</span>
            <span style="font-weight: 800; color: #0f172a;">=</span>
            <span style="font-size: ${baseFont + 1}px;">${formatValueHtml(metrics.totalCountDisplay, metrics.abnormal.totalCount, mainTextCol, isMono)}</span>
            <span style="font-weight: ${sfaUnitWt}; color: ${mainTextCol};">million / ejaculate</span>
            ${
              !isClassicMode
                ? `<span style="font-size: ${Math.max(9.5, baseFont - 1.2)}px; color: ${mainTextCol}; font-weight: ${sfaRefWt};">(Ref: &ge;${sfaRef.concentrationMin} M/mL | &ge;${sfaRef.totalCountMin} M/ejac)</span>`
                : ''
            }
          </div>

          <table style="width: 100%; border-collapse: collapse; table-layout: fixed;${p1TableLhCss}" dir="ltr">
            <tbody>
              ${renderKvPairRow(
                'Pus',
                `${formatValueHtml(pusDisplay, metrics.abnormal.pus, mainTextCol, isMono)}${refBadge(`<${sfaRef.pusMax} /HPF`)}`,
                'RBCs',
                `${formatValueHtml(rbcDisplay, metrics.abnormal.rbcs, mainTextCol, isMono)}${refBadge(`0-${sfaRef.rbcMax} /HPF`)}`
              )}
              ${renderKvPairRow(
                'Agglutination',
                formatValueHtml(agglutDisplay, metrics.abnormal.agglutination, mainTextCol, isMono),
                'Spermatogenic cells',
                formatValueHtml(spermatogenicDisplay, metrics.abnormal.spermatogenic, mainTextCol, isMono)
              )}
              ${renderKvPairRow(
                'Epithelial cells',
                formatValueHtml(epithDisplay, metrics.abnormal.epithelial, mainTextCol, isMono),
                showMicroorganisms ? 'Microorganisms' : showFructose ? 'Fructose' : undefined,
                showMicroorganisms
                  ? formatValueHtml(microRaw, true, mainTextCol, isMono)
                  : showFructose
                    ? formatValueHtml(fructoseRaw, isFructoseAbnormal, mainTextCol, isMono)
                    : undefined
              )}
              ${
                showMicroorganisms && showFructose
                  ? renderKvPairRow(
                      'Fructose',
                      formatValueHtml(fructoseRaw, isFructoseAbnormal, mainTextCol, isMono)
                    )
                  : ''
              }
            </tbody>
          </table>
        </div>

        <!-- 4. Sperm Vitality + Reactive Curve & Ovum Graphic -->
        <div style="margin-bottom: ${isA5 ? '1px' : '6px'};" dir="ltr">
          ${renderSectionHeading('Sperm Vitality', accent, secFont, isA5)}

          <table style="width: 100%; border-collapse: collapse; table-layout: fixed;${p1TableLhCss} margin-bottom: ${isA5 ? '2px' : '8px'};" dir="ltr">
            <tbody>
              <tr>
                <td style="padding: ${rowPad}; width: 22%; font-weight: 700; color: #0f172a; font-size: ${baseFont}px;">After 1 hour</td>
                <td style="padding: ${rowPad}; width: 2.5%; font-weight: 800; color: #1e293b; font-size: ${baseFont}px; text-align: center;">:</td>
                <td style="padding: ${rowPad}; width: 13.5%; font-size: ${baseFont}px;">${formatValueHtml(`${formatCleanDecimal(metrics.vitality1stNum, 1)} %`, metrics.abnormal.vitality, mainTextCol, isMono)}</td>
                <td style="padding: ${rowPad}; width: 62%; font-size: ${baseFont}px; color: ${mainTextCol}; font-weight: ${sfaUnitWt};">${escapeHtml(metrics.vitality1stMillion)}</td>
              </tr>
              ${
                extraVitalityRows.length > 0
                  ? `
                    <tr>
                      <td colspan="4" style="padding: ${isA5 ? '1px 4px 1px' : '1.5px 6px 2px'}; font-size: ${Math.max(9, baseFont - 1.5)}px; color: ${mainTextCol}; font-weight: ${sfaUnitWt}; line-height: 1.3;">
                        ${extraVitalityRows
                          .map(
                            (r) =>
                              `${escapeHtml(r.label)}: <strong>${formatCleanDecimal(r.value, 1)}%</strong> (${escapeHtml(calcMillionPerMl(r.value, metrics.concentrationNum, metrics.isAzoospermia))})`
                          )
                          .join(' &nbsp;|&nbsp; ')}
                      </td>
                    </tr>
                  `
                  : ''
              }
            </tbody>
          </table>

          <!-- Side-by-side Reactive Visuals: Vitality Curve (Left) + Ovum/Sperm Graphic (Right) -->
          <div style="display: flex; align-items: center; justify-content: space-between; gap: ${isA5 ? '10px' : '18px'}; padding-top: ${isA5 ? '1px' : '4px'};" dir="ltr">
            <div style="flex: 1.25; min-width: 0; max-width: ${isA5 ? '58%' : '56%'};">
              ${vitalityCurveSvg}
            </div>
            <div style="flex: 0.95; min-width: 0; max-width: ${isA5 ? '42%' : '42%'}; display: flex; justify-content: center;">
              ${vitalityOvumSvg}
            </div>
          </div>
        </div>
      </div>

      <div class="report-footer-pinned">
        ${renderFooter(safeFooter, safeLabName)}
        <div style="text-align: right; font-size: ${isA5 ? '9.5px' : '10.5px'}; font-weight: 700; color: #0f172a; margin-top: 3px;" dir="ltr">
          page 1 from ${totalPages}
        </div>
      </div>
    </div>
  `;

  // =========================================================================
  // PAGE 2 OF N: Sperm Motility (Classic 2-Page vs Advanced Dynamic + Pie Chart) + Comment + Optional Diagnostic Report
  // =========================================================================
  const motilityCellPad = isClassicMode
    ? scaleSfaPad(isA5 ? 3 : 4.5, isA5 ? 4 : 6)
    : scaleSfaPad(isA5 ? 2.5 : 4, isA5 ? 3 : 5);
  const motilityLineHeight =
    sfaLineSpacingPct === 100 ? 1.28 : Math.max(1.06, Number((1.28 * sfaLineScale).toFixed(2)));
  const motilityFont = isClassicMode
    ? (isA5 ? Math.max(8.8, baseFont - 0.5) : baseFont)
    : (isA5 ? Math.max(8.5, baseFont - 0.6) : Math.max(10.4, baseFont - 0.5));

  const renderMotilityRow = (
    label: string,
    pct: number,
    millionStr: string,
    ejacStr: string,
    options?: { boldLabel?: boolean; underlineLabel?: boolean; abnormal?: boolean }
  ): string => `
    <tr>
      <td style="padding: ${motilityCellPad}; font-size: ${motilityFont}px; font-weight: ${options?.boldLabel ? 800 : 700}; color: #0f172a; ${options?.underlineLabel ? 'text-decoration: underline;' : ''} line-height: ${motilityLineHeight};">
        ${escapeHtml(label)}
      </td>
      <td style="padding: ${motilityCellPad}; width: ${isClassicMode ? '14px' : '10px'}; text-align: center; font-weight: 800; color: #1e293b; font-size: ${motilityFont}px; vertical-align: middle;">:</td>
      <td style="padding: ${motilityCellPad}; width: ${isClassicMode ? (isA5 ? '44px' : '54px') : (isA5 ? '40px' : '48px')}; font-size: ${motilityFont}px; text-align: right; white-space: nowrap; vertical-align: middle;">
        ${formatValueHtml(`${formatCleanDecimal(pct, 1)} %`, Boolean(options?.abnormal), mainTextCol, isMono)}
      </td>
      <td style="padding: ${motilityCellPad}; width: ${isClassicMode ? (isA5 ? '86px' : '114px') : (isA5 ? '76px' : '98px')}; font-size: ${Math.max(9, motilityFont - 0.5)}px; color: ${mainTextCol}; font-weight: ${sfaUnitWt}; text-align: left; padding-left: ${isA5 ? '5px' : '8px'}; white-space: nowrap; vertical-align: middle;">
        ${escapeHtml(millionStr)}
      </td>
      ${
        !isClassicMode
          ? `<td style="padding: ${motilityCellPad}; width: ${isA5 ? '76px' : '98px'}; font-size: ${Math.max(9, motilityFont - 0.6)}px; color: ${mainTextCol}; font-weight: ${sfaUnitWt}; text-align: left; white-space: nowrap; vertical-align: middle;">
              ${escapeHtml(ejacStr)}
            </td>`
          : ''
      }
    </tr>
  `;

  const hasDiagnosticBox = Boolean(isSfaDiagEnabled && resolvedDiagnosticText);

  const renderCommentSectionHtml = (compactOnPage3: boolean): string => {
    const commentFont = compactOnPage3
      ? (isA5 ? Math.max(8.0, baseFont - 1.2) : Math.max(9.8, baseFont - 0.8))
      : baseFont;
    const headingFont = compactOnPage3
      ? (isA5 ? Math.max(8.8, secFont - 1.0) : Math.max(10.8, secFont - 0.8))
      : secFont;
    const summaryLineHtml = compactOnPage3
      ? `<div style="display: flex; flex-wrap: wrap; align-items: baseline; gap: ${isA5 ? '8px' : '14px'};">
          <span>Normal sperm ${formatValueHtml(`${formatCleanDecimal(metrics.normalFormsNum, 1)} %`, metrics.abnormal.normalForms, mainTextCol, isMono)}${refBadge(`WHO Strict >=${sfaRef.normalMorphologyMin}%`)}</span>
          <span style="color: #94a3b8;">|</span>
          <span>Abnormal sperm <span style="font-weight: 600; color: ${mainTextCol};">${formatCleanDecimal(metrics.abnormalFormsNum, 1)} %</span></span>
        </div>`
      : `<div>
          Normal sperm ${formatValueHtml(`${formatCleanDecimal(metrics.normalFormsNum, 1)} %`, metrics.abnormal.normalForms, mainTextCol, isMono)}
          ${refBadge(`WHO Strict >=${sfaRef.normalMorphologyMin}%`)}
        </div>
        <div>
          Abnormal sperm <span style="font-weight: 600; color: ${mainTextCol};">${formatCleanDecimal(metrics.abnormalFormsNum, 1)} %</span>
        </div>`;

    return `
      <!-- 6. Comment / Morphology Summary Section -->
      <div style="margin-top: ${
        compactOnPage3
          ? (isA5 ? '5px' : '8px')
          : isClassicMode
            ? (isA5 ? '10px' : '18px')
            : (isA5 ? '6px' : '12px')
      };" dir="ltr">
        <div style="font-size: ${headingFont}px; font-weight: 900; font-style: italic; text-decoration: underline; color: #0f172a; margin-bottom: ${compactOnPage3 ? (isA5 ? '2px' : '4px') : (isA5 ? '4px' : '7px')};">
          Comment:
        </div>
        <div style="padding-left: ${compactOnPage3 ? (isA5 ? '8px' : '14px') : (isA5 ? '14px' : '22px')}; font-size: ${commentFont}px; line-height: ${compactOnPage3 ? '1.42' : '1.65'}; color: ${mainTextCol};">
          ${summaryLineHtml}
          ${
            defectParts.length > 0
              ? `<div style="margin-top: ${compactOnPage3 ? '1.5px' : '3px'}; font-size: ${Math.max(8.8, commentFont - 0.6)}px; color: #0f172a; font-weight: 700;">Defects Breakdown: ${escapeHtml(defectParts.join('  |  '))}</div>`
              : ''
          }
          ${
            customNotes
              ? `<div style="margin-top: ${compactOnPage3 ? '2.5px' : '5px'}; font-size: ${commentFont}px; color: #1e293b; white-space: pre-wrap;">${escapeHtml(customNotes)}</div>`
              : ''
          }
        </div>
      </div>
    `;
  };

  const renderDiagnosticReportBoxHtml = (compactOnPage3: boolean): string =>
    hasDiagnosticBox
      ? `
        <div style="margin-top: ${compactOnPage3 ? (isA5 ? '5px' : '8px') : (isA5 ? '8px' : '12px')}; padding: ${compactOnPage3 ? (isA5 ? '4px 7px' : '6.5px 10px') : (isA5 ? '6px 9px' : '8px 12px')}; border: 1px solid ${isMono ? '#334155' : accent}; border-left: 3.5px solid ${accent}; border-radius: 5px; background: ${isMono ? '#ffffff' : '#f8fafc'};" dir="ltr">
          <div style="font-size: ${Math.max(7.8, baseFont - (compactOnPage3 && isA5 ? 1.6 : 1.2))}px; font-weight: 900; color: ${accent}; text-transform: uppercase; letter-spacing: 0.35px; margin-bottom: ${compactOnPage3 ? '2px' : '3px'};">
            Diagnostic Interpretation (WHO 6th Ed. 2021):
          </div>
          <div style="font-size: ${Math.max(8.0, baseFont - (compactOnPage3 ? (isA5 ? 1.2 : 0.8) : 0.5))}px; font-weight: 600; color: #0f172a; line-height: ${compactOnPage3 ? (isA5 ? '1.34' : '1.4') : '1.48'}; white-space: pre-wrap;">
            ${escapeHtml(toEnglishDigits(resolvedDiagnosticText))}
          </div>
        </div>
      `
      : '';

  const page2Html = `
    <div class="${containerClass} page-break">
      ${renderWatermark()}
      <div class="report-main-content">
        ${renderPrintHeader(headerParams)}
        ${renderPatientMetaBox(patientBoxParams)}

        <!-- 5. Sperm Motility -->
        <div style="margin-top: ${isA5 ? '2px' : '6px'}; margin-bottom: ${isClassicMode ? (isA5 ? '8px' : '22px') : (isA5 ? '4px' : '14px')};" dir="ltr">
          ${renderSectionHeading('Sperm Motility', accent, secFont, isA5)}
          ${renderSubHeading('First hour profile', accent, subFont, isA5)}

          ${
            isA5
              ? `
                <!-- A5 Full-Width Motility Table (prevents narrow 4-line label wrapping) + Side-by-Side Charts Below -->
                <table style="width: 100%; border-collapse: collapse;" dir="ltr">
                  ${
                    !isClassicMode
                      ? `<thead>
                          <tr style="border-bottom: 1px solid #cbd5e1; color: #0f172a; font-size: ${Math.max(8.5, motilityFont - 1)}px;">
                            <th style="text-align: left; padding: 2px 3px; font-weight: 800;">Classification</th>
                            <th></th>
                            <th style="text-align: right; padding: 2px 3px; font-weight: 800;">%</th>
                            <th style="text-align: left; padding: 2px 3px 2px 5px; font-weight: 800;">Conc.</th>
                            <th style="text-align: left; padding: 2px 3px; font-weight: 800;">Total No.</th>
                          </tr>
                        </thead>`
                      : ''
                  }
                  <tbody>
                    ${renderMotilityRow(
                      'Grade A (Rapid, straight line motility)',
                      metrics.gradeANum,
                      metrics.gradeAMillion,
                      metrics.gradeAEjac,
                      { abnormal: metrics.abnormal.gradeA }
                    )}
                    ${renderMotilityRow(
                      'Grade B (Slower, lateral movement)',
                      metrics.gradeBNum,
                      metrics.gradeBMillion,
                      metrics.gradeBEjac
                    )}
                    ${renderMotilityRow(
                      'Grade C (No forward progression)',
                      metrics.gradeCNum,
                      metrics.gradeCMillion,
                      metrics.gradeCEjac
                    )}
                    ${renderMotilityRow(
                      'Grade D (No movement)',
                      metrics.gradeDNum,
                      metrics.gradeDMillion,
                      metrics.gradeDEjac
                    )}
                    ${renderMotilityRow(
                      'Grade A+B',
                      metrics.gradeABNum,
                      metrics.gradeABMillion,
                      metrics.gradeABEjac,
                      { boldLabel: true, abnormal: metrics.abnormal.gradeAB }
                    )}
                    <tr>
                      <td colspan="${isClassicMode ? '4' : '5'}" style="padding: 3px 3px 2px; font-size: ${Math.max(8.2, motilityFont - 0.6)}px; font-weight: 800; font-style: italic; color: #1e293b; line-height: 1.2;">
                        Normal: Progressive Motility (Grade A+B) &ge; ${sfaRef.progressiveABMin}%, Total Motility (A+B+C) &ge; ${sfaRef.totalMotilityMin}% (WHO 6th Ed. 2021)
                      </td>
                    </tr>
                    ${renderMotilityRow(
                      'Dead forms in first hour:',
                      metrics.deadFormsNum,
                      metrics.deadFormsMillion,
                      metrics.deadFormsEjac,
                      { boldLabel: true, underlineLabel: true, abnormal: metrics.abnormal.deadForms }
                    )}
                  </tbody>
                </table>

                ${
                  !isClassicMode
                    ? `
                      <div style="margin-top: 5px; padding-top: 4px; border-top: 1px dashed #cbd5e1; display: flex; align-items: center; justify-content: space-between; gap: 8px;" dir="ltr">
                        <div style="flex: 1.05; min-width: 0; max-width: 52%;">
                          ${motilityBarSvg}
                        </div>
                        <div style="flex: 0.95; min-width: 0; max-width: 48%;">
                          ${motilityPieSvg}
                        </div>
                      </div>
                      <div style="margin-top: 4px; font-size: ${Math.max(8.2, baseFont - 2.2)}px; color: #0f172a; font-weight: 600; line-height: 1.25; background: ${isMono ? '#ffffff' : '#f8fafc'}; border: 1px solid #cbd5e1; border-radius: 5px; padding: 4px 7px;" dir="ltr">
                        <div style="font-weight: 800; color: #0f172a; margin-bottom: 1px;">WHO Motility Reference Definitions:</div>
                        <div><strong style="color: ${accent};">PR (Grade A+B — Progressive):</strong> Spermatozoa moving actively, linearly or in a large circle (WHO 6th cutoff &ge; ${sfaRef.progressiveABMin}%).</div>
                        <div><strong>NP (Grade C — Non-Progressive):</strong> All other patterns of motility with absence of progression (total motility PR+NP &ge; ${sfaRef.totalMotilityMin}%).</div>
                        <div><strong>IM (Grade D — Immotile):</strong> No flagellar movement observed.</div>
                      </div>
                    `
                    : `
                      <div style="margin-top: 5px; max-width: 68%; margin-left: auto; margin-right: auto;" dir="ltr">
                        ${motilityBarSvg}
                      </div>
                    `
                }
              `
              : `
                <!-- A4 2-Column Split: Motility Table (Left) + Reactive Bar Chart (Right) -->
                <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 14px;" dir="ltr">
                  <div style="flex: ${isClassicMode ? '1.45' : '1.62'}; min-width: 0;">
                    <table style="width: 100%; border-collapse: collapse;" dir="ltr">
                      ${
                        !isClassicMode
                          ? `<thead>
                              <tr style="border-bottom: 1px solid #cbd5e1; color: #0f172a; font-size: ${Math.max(8.5, motilityFont - 1)}px;">
                                <th style="text-align: left; padding: 2px 4px; font-weight: 800;">Classification</th>
                                <th></th>
                                <th style="text-align: right; padding: 2px 4px; font-weight: 800;">%</th>
                                <th style="text-align: left; padding: 2px 4px 2px 7px; font-weight: 800;">Conc.</th>
                                <th style="text-align: left; padding: 2px 4px; font-weight: 800;">Total No.</th>
                              </tr>
                            </thead>`
                          : ''
                      }
                      <tbody>
                        ${renderMotilityRow(
                          'Grade A (Rapid, straight line motility)',
                          metrics.gradeANum,
                          metrics.gradeAMillion,
                          metrics.gradeAEjac,
                          { abnormal: metrics.abnormal.gradeA }
                        )}
                        ${renderMotilityRow(
                          'Grade B (Slower, lateral movement)',
                          metrics.gradeBNum,
                          metrics.gradeBMillion,
                          metrics.gradeBEjac
                        )}
                        ${renderMotilityRow(
                          'Grade C (No forward progression)',
                          metrics.gradeCNum,
                          metrics.gradeCMillion,
                          metrics.gradeCEjac
                        )}
                        ${renderMotilityRow(
                          'Grade D (No movement)',
                          metrics.gradeDNum,
                          metrics.gradeDMillion,
                          metrics.gradeDEjac
                        )}
                        ${renderMotilityRow(
                          'Grade A+B',
                          metrics.gradeABNum,
                          metrics.gradeABMillion,
                          metrics.gradeABEjac,
                          { boldLabel: true, abnormal: metrics.abnormal.gradeAB }
                        )}
                        <tr>
                          <td colspan="${isClassicMode ? '4' : '5'}" style="padding: 9px 5px 7px; font-size: ${Math.max(8.2, motilityFont - 0.4)}px; font-weight: 800; font-style: italic; color: #1e293b;">
                            Normal: Progressive Motility (Grade A+B) &ge; ${sfaRef.progressiveABMin}%, Total Motility (A+B+C) &ge; ${sfaRef.totalMotilityMin}% (WHO 6th Ed. 2021)
                          </td>
                        </tr>
                        ${renderMotilityRow(
                          'Dead forms in first hour:',
                          metrics.deadFormsNum,
                          metrics.deadFormsMillion,
                          metrics.deadFormsEjac,
                          { boldLabel: true, underlineLabel: true, abnormal: metrics.abnormal.deadForms }
                        )}
                      </tbody>
                    </table>
                  </div>

                  <!-- Right Reactive Bar Chart -->
                  <div style="flex: ${isClassicMode ? '0.95' : '0.85'}; min-width: 0; max-width: ${isClassicMode ? '39%' : '35%'}; padding-top: 2px;">
                    ${motilityBarSvg}
                  </div>
                </div>

                ${
                  !isClassicMode
                    ? `<!-- Secondary Row (Advanced Mode): Reactive PR/NP/IM Pie Chart + Accurate WHO Motility Definitions -->
                      <div style="margin-top: ${a4DensePage2 ? 6 : 10}px; padding-top: ${a4DensePage2 ? 5 : 8}px; border-top: 1px dashed #cbd5e1; display: flex; align-items: center; justify-content: space-between; gap: 14px;" dir="ltr">
                        <div style="flex: 1.15; min-width: 0; font-size: ${Math.max(8.5, baseFont - (a4DensePage2 ? 2.4 : 1.8))}px; color: #0f172a; font-weight: 600; line-height: ${a4DensePage2 ? 1.32 : 1.48}; background: ${isMono ? '#ffffff' : '#f8fafc'}; border: 1px solid #cbd5e1; border-radius: 5px; padding: ${a4DensePage2 ? '5px 8px' : '7px 10px'};">
                          <div style="font-weight: 800; color: #0f172a; margin-bottom: 2px;">WHO Motility Reference Definitions:</div>
                          <div><strong style="color: ${accent};">PR (Grade A+B — Progressive):</strong> Spermatozoa moving actively, linearly or in a large circle (WHO 6th cutoff &ge; ${sfaRef.progressiveABMin}%).</div>
                          <div><strong>NP (Grade C — Non-Progressive):</strong> All other patterns of motility with absence of progression (total motility PR+NP &ge; ${sfaRef.totalMotilityMin}%).</div>
                          <div><strong>IM (Grade D — Immotile):</strong> No flagellar movement observed.</div>
                        </div>
                        <div style="flex: 0.9; min-width: 0; max-width: 42%;">
                          ${motilityPieSvg}
                        </div>
                      </div>`
                    : ''
                }
              `
          }
        </div>

        ${!includePage3 ? renderCommentSectionHtml(false) : ''}

        ${!includePage3 ? renderDiagnosticReportBoxHtml(false) : ''}

        ${sfaHistoryHtml}
      </div>

      <div class="report-footer-pinned">
        ${renderFooter(safeFooter, safeLabName)}
        <div style="text-align: right; font-size: ${isA5 ? '9.5px' : '10.5px'}; font-weight: 700; color: #0f172a; margin-top: 3px;" dir="ltr">
          page 2 from ${totalPages}
        </div>
      </div>
    </div>
  `;

  const pages: string[] = [page1Html, page2Html];

  // =========================================================================
  // PAGE 3 OF 3 (ADVANCED MODE): Detailed Sperm Morphology Breakdown + Bar Chart + 4 Anatomical Vector Panels + Comment + Diagnostic Report
  // =========================================================================
  if (includePage3) {
    const mb = metrics.morphologyBreakdown;
    const isDensePage3 = hasDiagnosticBox || Boolean(customNotes);
    const barMaxHeight = isA5 ? (isDensePage3 ? 86 : 94) : (isDensePage3 ? 132 : 144);
    const diagramMaxHeight = isA5 ? (isDensePage3 ? 54 : 62) : (isDensePage3 ? 88 : 98);

    const morphBarSvg = renderSemenMorphologyBarChartSvg(mb, {
      accentColor: accent,
      compact: isA5,
      monochrome: isMono,
      maxHeight: barMaxHeight,
    });
    const headDiagramSvg = renderSemenMorphologyDiagramSvg('HEAD', mb.headTotal, {
      compact: isA5,
      monochrome: isMono,
      maxHeight: diagramMaxHeight,
    });
    const neckDiagramSvg = renderSemenMorphologyDiagramSvg('NECK', mb.neckTotal, {
      compact: isA5,
      monochrome: isMono,
      maxHeight: diagramMaxHeight,
    });
    const tailDiagramSvg = renderSemenMorphologyDiagramSvg('TAIL', mb.tailTotal, {
      compact: isA5,
      monochrome: isMono,
      maxHeight: diagramMaxHeight,
    });
    const microDiagramSvg = renderSemenMorphologyDiagramSvg('MICRO', mb.microTotal, {
      compact: isA5,
      monochrome: isMono,
      maxHeight: diagramMaxHeight,
    });

    const mFont = isA5
      ? (isDensePage3 ? Math.max(7.0, baseFont - 2.0) : Math.max(7.6, baseFont - 1.5))
      : (isDensePage3 ? Math.max(9.0, baseFont - 1.8) : Math.max(9.4, baseFont - 1.4));
    const mPad = isA5
      ? scaleSfaPad(isDensePage3 ? 1 : 1.5, isDensePage3 ? 3 : 4)
      : scaleSfaPad(isDensePage3 ? 1.8 : 2.2, isDensePage3 ? 5 : 6);

    const renderSubRows = (rows: Array<[string, number]>): string =>
      rows
        .map(
          ([lbl, val]) => `
            <tr>
              <td style="padding: ${mPad}; border: 1px solid #cbd5e1; font-size: ${mFont}px; color: #0f172a; font-weight: 700; white-space: nowrap;">${escapeHtml(lbl)}</td>
              <td style="padding: ${mPad}; border: 1px solid #cbd5e1; font-size: ${mFont}px; text-align: center; font-weight: 800; width: ${isA5 ? '32px' : '38px'}; white-space: nowrap; color: ${val > 0 && !isMono ? '#b91c1c' : '#0f172a'};">${formatCleanDecimal(val, 1)}%</td>
            </tr>
          `
        )
        .join('');

    const renderDiagramTile = (
      title: string,
      svgHtml: string
    ): string => `
      <div style="border: 1px solid #cbd5e1; border-radius: 6px; padding: ${isA5 ? '3px 4px' : '5px 6px'}; background: #ffffff; display: flex; flex-direction: column; justify-content: space-between; min-width: 0;">
        <div style="font-size: ${Math.max(7.2, mFont - 0.5)}px; font-weight: 800; color: #0f172a; margin-bottom: ${isA5 ? '2px' : '3px'}; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(title)}</div>
        ${svgHtml}
      </div>
    `;

    const page3Html = `
      <div class="${containerClass} page-break">
        ${renderWatermark()}
        <div class="report-main-content">
          ${renderPrintHeader(headerParams)}
          ${renderPatientMetaBox(patientBoxParams)}

          <div style="margin-top: ${isA5 ? '1px' : '3px'}; margin-bottom: ${isA5 ? '3px' : '6px'};" dir="ltr">
            ${renderSectionHeading('Detailed Sperm Morphology & Illustrations', accent, secFont, isA5)}

            <!-- Compact Single-Row Normal vs Terato Summary Bar -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: ${isA5 ? '4px' : '7px'};" dir="ltr">
              <tbody>
                <tr>
                  <td style="padding: ${isA5 ? '2.5px 5px' : '4px 8px'}; border: 1px solid #94a3b8; background: ${isMono ? '#f1f5f9' : '#e0f2fe'}; font-weight: 800; font-size: ${isA5 ? Math.max(7.6, baseFont - 1.4) : Math.max(9.6, baseFont - 1.0)}px; color: #0f172a; width: 32%;">
                    Normal Sperms: ${formatValueHtml(`${formatCleanDecimal(metrics.normalFormsNum, 1)} %`, metrics.abnormal.normalForms, mainTextCol, isMono)}
                  </td>
                  <td style="padding: ${isA5 ? '2.5px 5px' : '4px 8px'}; border: 1px solid #94a3b8; background: ${isMono ? '#f1f5f9' : '#fee2e2'}; font-weight: 800; font-size: ${isA5 ? Math.max(7.6, baseFont - 1.4) : Math.max(9.6, baseFont - 1.0)}px; color: #0f172a; width: 34%;">
                    Terato / Abnormal Sperms: <span style="font-weight: 800;">${formatCleanDecimal(metrics.abnormalFormsNum, 1)} %</span>
                  </td>
                  <td style="padding: ${isA5 ? '2.5px 5px' : '4px 8px'}; border: 1px solid #94a3b8; background: #f8fafc; text-align: center; font-weight: 800; font-size: ${isA5 ? Math.max(7.6, baseFont - 1.4) : Math.max(9.2, baseFont - 1.2)}px; color: #0f172a; width: 34%;">
                    WHO Strict Criteria: &ge; ${sfaRef.normalMorphologyMin}% Normal
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Balanced 4-Column Breakdown Tables (max 7 rows high) + Abnormal Forms Bar Chart -->
            <div style="display: flex; align-items: stretch; gap: ${isA5 ? '4px' : '7px'}; margin-bottom: ${isA5 ? '5px' : '8px'};" dir="ltr">
              <!-- Col 1: Head Table (7 rows) -->
              <div style="flex: 1.05; min-width: 0;">
                <table style="width: 100%; border-collapse: collapse;" dir="ltr">
                  <thead>
                    <tr style="background: ${isMono ? '#e2e8f0' : '#dcfce7'};">
                      <th style="padding: ${mPad}; border: 1px solid #94a3b8; text-align: left; font-size: ${mFont}px; font-weight: 800; color: #0f172a;">Head Abnormality</th>
                      <th style="padding: ${mPad}; border: 1px solid #94a3b8; text-align: center; font-size: ${mFont}px; font-weight: 900; width: ${isA5 ? '32px' : '38px'}; color: #0f172a;">${formatCleanDecimal(mb.headTotal, 1)}%</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${renderSubRows([
                      ['Tapered', mb.headSub.tapered],
                      ['Pyriform', mb.headSub.pyriform],
                      ['Round', mb.headSub.round],
                      ['Amorphous', mb.headSub.amorphous],
                      ['Vacuolated', mb.headSub.vacuolated],
                      ['Others', mb.headSub.others],
                    ])}
                  </tbody>
                </table>
              </div>

              <!-- Col 2: Neck + Micro Tables (7 rows combined) -->
              <div style="flex: 1.05; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; gap: ${isA5 ? '3px' : '5px'};">
                <table style="width: 100%; border-collapse: collapse;" dir="ltr">
                  <thead>
                    <tr style="background: ${isMono ? '#e2e8f0' : '#fef9c3'};">
                      <th style="padding: ${mPad}; border: 1px solid #94a3b8; text-align: left; font-size: ${mFont}px; font-weight: 800; color: #0f172a;">Neck / Midpiece</th>
                      <th style="padding: ${mPad}; border: 1px solid #94a3b8; text-align: center; font-size: ${mFont}px; font-weight: 900; width: ${isA5 ? '32px' : '38px'}; color: #0f172a;">${formatCleanDecimal(mb.neckTotal, 1)}%</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${renderSubRows([
                      ['Bent neck', mb.neckSub.bent],
                      ['Asymmetrical', mb.neckSub.asymmetrical],
                      ['Thick insertion', mb.neckSub.thickInsertion],
                      ['Others', mb.neckSub.others],
                    ])}
                  </tbody>
                </table>

                <table style="width: 100%; border-collapse: collapse;" dir="ltr">
                  <thead>
                    <tr style="background: ${isMono ? '#e2e8f0' : '#fee2e2'};">
                      <th style="padding: ${mPad}; border: 1px solid #94a3b8; text-align: left; font-size: ${mFont}px; font-weight: 800; color: #0f172a;">Micro Spermia</th>
                      <th style="padding: ${mPad}; border: 1px solid #94a3b8; text-align: center; font-size: ${mFont}px; font-weight: 900; width: ${isA5 ? '32px' : '38px'}; color: #0f172a;">${formatCleanDecimal(mb.microTotal, 1)}%</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${renderSubRows([['Micro Spermia', mb.microTotal]])}
                  </tbody>
                </table>
              </div>

              <!-- Col 3: Tail Table -->
              <div style="flex: 0.85; min-width: 0;">
                <table style="width: 100%; border-collapse: collapse;" dir="ltr">
                  <thead>
                    <tr style="background: ${isMono ? '#e2e8f0' : '#dbeafe'};">
                      <th style="padding: ${mPad}; border: 1px solid #94a3b8; text-align: left; font-size: ${mFont}px; font-weight: 800; color: #0f172a;">Tail Abnormality</th>
                      <th style="padding: ${mPad}; border: 1px solid #94a3b8; text-align: center; font-size: ${mFont}px; font-weight: 900; width: ${isA5 ? '32px' : '38px'}; color: #0f172a;">${formatCleanDecimal(mb.tailTotal, 1)}%</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${renderSubRows([
                      ['Short', mb.tailSub.short],
                      ['Bent', mb.tailSub.bent],
                      ['Coiled', mb.tailSub.coiled],
                    ])}
                  </tbody>
                </table>
              </div>

              <!-- Col 4: Abnormal Forms Bar Chart -->
              <div style="flex: 1.15; min-width: 0; border: 1px solid #cbd5e1; border-radius: 6px; padding: ${isA5 ? '3px' : '5px'}; background: #ffffff; display: flex; align-items: center;">
                ${morphBarSvg}
              </div>
            </div>

            <!-- 4 High-Resolution Anatomical Vector Illustration Panels (Compact 4-Column Strip) -->
            <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: ${isA5 ? '4px' : '6px'};" dir="ltr">
              ${renderDiagramTile('Head Abnormality', headDiagramSvg)}
              ${renderDiagramTile('Neck / Midpiece', neckDiagramSvg)}
              ${renderDiagramTile('Tail Abnormality', tailDiagramSvg)}
              ${renderDiagramTile('Micro Spermia', microDiagramSvg)}
            </div>
          </div>

          ${renderCommentSectionHtml(true)}

          ${renderDiagnosticReportBoxHtml(true)}
        </div>

        <div class="report-footer-pinned">
          ${renderFooter(safeFooter, safeLabName)}
          <div style="text-align: right; font-size: ${isA5 ? '9.5px' : '10.5px'}; font-weight: 700; color: #0f172a; margin-top: 3px;" dir="ltr">
            page 3 from 3
          </div>
        </div>
      </div>
    `;

    pages.push(page3Html);
  }

  return pages;
}
