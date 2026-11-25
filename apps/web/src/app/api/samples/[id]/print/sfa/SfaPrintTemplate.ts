/**
 * Dedicated 2-Page Seminal Fluid Analysis (S.F.A) Print Renderer
 * Matches the structured 2-page clinical S.F.A layout (Collection, Macroscopic, Microscopic,
 * Sperm Vitality with reactive time-course curve + ovum/sperm graphic on Page 1;
 * Sperm Motility first-hour profile table + reactive bar chart, Dead forms, and Comment on Page 2),
 * harmonized with the laboratory's primary report header, patient box, colors, fonts, watermark, and footer.
 */

import {
  parseSemen,
  computeSemenDerivedMetrics,
  formatCleanDecimal,
  formatHpfDisplay,
  renderSemenVitalityCurveSvg,
  renderSemenVitalityOvumSvg,
  renderSemenMotilityBarChartSvg,
  calcMillionPerMl,
} from '../../../../../../lib/semenReportModel';
import {
  renderPrintHeader,
  renderPatientMetaBox,
  escapeHtml,
  toEnglishDigits,
  PrintHeaderParams,
  PatientMetaBoxParams,
} from '../PrintHeader';

export interface SfaPrintRenderParams {
  rawResultValue: string;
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
  headerParams: PrintHeaderParams;
  patientBoxParams: PatientMetaBoxParams;
  renderWatermark: () => string;
  renderFooter: (safeFooter: string, safeLabName: string) => string;
}

function isMonochromeTemplate(template: string): boolean {
  const t = String(template || '').toUpperCase();
  return t === 'BLACK_WHITE' || t === 'MONOCHROME_LASER' || t === 'MINIMAL_PURE_LINE';
}

function renderSectionHeading(title: string, accent: string, fontSizePx: number, isA5: boolean): string {
  const bulletSize = isA5 ? 6 : 7;
  return `
    <div style="margin-bottom: ${isA5 ? '5px' : '8px'}; display: flex; align-items: center;" dir="ltr">
      <div style="display: inline-flex; align-items: center; gap: ${isA5 ? '6px' : '7px'}; border-bottom: 1.5px solid ${accent}; padding-bottom: 2px; padding-right: ${isA5 ? '14px' : '22px'};">
        <span style="display: inline-block; width: ${bulletSize}px; height: ${bulletSize}px; background: ${accent}; flex-shrink: 0;"></span>
        <span style="font-size: ${fontSizePx}px; font-weight: 800; color: #0f172a; letter-spacing: 0.15px;">${escapeHtml(title)}</span>
      </div>
    </div>
  `;
}

function renderSubHeading(title: string, accent: string, fontSizePx: number, isA5: boolean): string {
  return `
    <div style="margin-top: ${isA5 ? '2px' : '4px'}; margin-bottom: ${isA5 ? '7px' : '10px'}; display: flex; align-items: center;" dir="ltr">
      <div style="display: inline-flex; align-items: center; gap: 6px; border-bottom: 1.2px solid ${accent}; padding-bottom: 1.5px; padding-right: ${isA5 ? '12px' : '18px'};">
        <span style="font-size: ${Math.max(10, fontSizePx - 1)}px; line-height: 1; color: ${accent};">&#9656;</span>
        <span style="font-size: ${fontSizePx}px; font-weight: 800; color: #0f172a;">${escapeHtml(title)}</span>
      </div>
    </div>
  `;
}

function formatValueHtml(text: string, abnormal: boolean, normalColor: string, isMono: boolean): string {
  const safe = escapeHtml(toEnglishDigits(text || '-'));
  if (!abnormal) {
    return `<span style="font-weight: 600; color: ${normalColor}; unicode-bidi: isolate;">${safe}</span>`;
  }
  const col = isMono ? '#000000' : '#b91c1c';
  return `<span style="font-weight: 800; font-style: italic; text-decoration: underline; color: ${col}; unicode-bidi: isolate;">${safe}</span>`;
}

/**
 * Generates the 2-page HTML array (`page 1 from 2`, `page 2 from 2`) for a Seminal Fluid Analysis test.
 */
export function renderSfaReportPages(params: SfaPrintRenderParams): string[] {
  const {
    rawResultValue,
    isA5,
    isFirstDocumentPage,
    containerClass,
    template,
    primaryCol,
    textColor,
    specialFormFontSize,
    safeFooter,
    safeLabName,
    headerParams,
    patientBoxParams,
    renderWatermark,
    renderFooter,
  } = params;

  const data = parseSemen(rawResultValue);
  const metrics = computeSemenDerivedMetrics(data);
  const isMono = isMonochromeTemplate(template);
  const accent = isMono ? '#0f172a' : (primaryCol || '#0f766e');
  const mainTextCol = textColor || '#0f172a';

  // Responsive typography & vertical rhythm tuned cleanly for A4 and A5
  const baseFont = isA5 ? Math.max(9.2, specialFormFontSize - 1.5) : Math.max(11.5, specialFormFontSize);
  const secFont = isA5 ? baseFont + 0.8 : baseFont + 1.5;
  const subFont = isA5 ? baseFont + 0.4 : baseFont + 1;
  const titleFont = isA5 ? baseFont + 2.5 : baseFont + 4.5;
  const rowPad = isA5 ? '1.5px 4px' : '3.5px 6px';
  const secGap = isA5 ? '6px' : '12px';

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

  // Additional vitality timepoints (shown cleanly only if user entered extra hours beyond 1st hour)
  const extraVitalityRows: Array<{ label: string; value: number }> = [];
  if (metrics.vitality30MinNum !== null) extraVitalityRows.push({ label: 'After 30 min', value: metrics.vitality30MinNum });
  if (metrics.vitality2ndNum !== null) extraVitalityRows.push({ label: 'After 2 hours', value: metrics.vitality2ndNum });
  if (metrics.vitality3rdNum !== null) extraVitalityRows.push({ label: 'After 3 hours', value: metrics.vitality3rdNum });
  if (metrics.vitality4thNum !== null) extraVitalityRows.push({ label: 'After 4 hours', value: metrics.vitality4thNum });

  // Reactive Vector SVGs (same engine as Live Preview)
  const vitalityCurveSvg = renderSemenVitalityCurveSvg(metrics, { accentColor: accent, compact: isA5 });
  const vitalityOvumSvg = renderSemenVitalityOvumSvg(metrics, { accentColor: accent, compact: isA5 });
  const motilityBarSvg = renderSemenMotilityBarChartSvg(metrics, { accentColor: accent, compact: isA5 });

  // Optional morphology defects breakdown (never display Nil%)
  const defectParts: string[] = [];
  const cleanDefect = (raw: string): string => {
    const t = String(raw || '').replace(/%$/, '').trim();
    if (!t || /^(nil|none|0|-)$/i.test(t)) return '';
    return /^\d+(\.\d+)?$/.test(t) ? `${t}%` : t;
  };
  const headStr = cleanDefect(data.headDefects);
  const neckStr = cleanDefect(data.neckDefects);
  const tailStr = cleanDefect(data.tailDefects);
  const ercRaw = String(data.cytoplasmicDroplets || '').trim();
  const ercClean = ercRaw.endsWith('%') && !/\d/.test(ercRaw.slice(0, -1))
    ? ercRaw.slice(0, -1).trim()
    : ercRaw;
  const showErc = Boolean(ercClean) && !/^(nil|none|0|0%|-)$/i.test(ercClean);
  if (headStr) defectParts.push(`Head: ${headStr}`);
  if (neckStr) defectParts.push(`Neck: ${neckStr}`);
  if (tailStr) defectParts.push(`Tail: ${tailStr}`);
  if (showErc) defectParts.push(`ERC: ${/^\d+(\.\d+)?$/.test(ercClean) ? `${ercClean}%` : ercClean}`);

  const customNotes = String(data.pathologistNotes || '').trim();

  // Helper for crisp aligned 2-column key-value rows
  const renderKvPairRow = (
    leftLabel: string,
    leftValHtml: string,
    rightLabel?: string,
    rightValHtml?: string
  ): string => `
    <tr>
      <td style="padding: ${rowPad}; width: 22%; font-weight: 700; color: #1e293b; font-size: ${baseFont}px; vertical-align: top;">${escapeHtml(leftLabel)}</td>
      <td style="padding: ${rowPad}; width: 2.5%; font-weight: 700; color: #475569; font-size: ${baseFont}px; text-align: center; vertical-align: top;">:</td>
      <td style="padding: ${rowPad}; width: 25.5%; font-size: ${baseFont}px; vertical-align: top;">${leftValHtml}</td>
      ${
        rightLabel
          ? `
            <td style="padding: ${rowPad}; width: 23%; font-weight: 700; color: #1e293b; font-size: ${baseFont}px; vertical-align: top;">${escapeHtml(rightLabel)}</td>
            <td style="padding: ${rowPad}; width: 2.5%; font-weight: 700; color: #475569; font-size: ${baseFont}px; text-align: center; vertical-align: top;">:</td>
            <td style="padding: ${rowPad}; width: 24.5%; font-size: ${baseFont}px; vertical-align: top;">${rightValHtml || ''}</td>
          `
          : `<td colspan="3" style="padding: ${rowPad};"></td>`
      }
    </tr>
  `;

  // =========================================================================
  // PAGE 1 OF 2: Collection, Macroscopic, Microscopic, Sperm Vitality + Curves
  // =========================================================================
  const page1Html = `
    <div class="${containerClass} ${!isFirstDocumentPage ? 'page-break' : ''}">
      ${renderWatermark()}
      <div class="report-main-content">
        ${renderPrintHeader(headerParams)}
        ${renderPatientMetaBox(patientBoxParams)}

        <!-- Centered Classic Double-Rule Title harmonized with Primary Report -->
        <div style="text-align: center; margin: ${isA5 ? '0 0 6px' : '2px 0 12px'};" dir="ltr">
          <div style="display: inline-block; min-width: ${isA5 ? '58%' : '46%'}; padding: ${isA5 ? '2px 16px' : '3.5px 28px'}; border-top: 1.5px solid ${accent}; border-bottom: 1.5px solid ${accent}; font-size: ${titleFont}px; font-weight: 800; color: #0f172a; letter-spacing: 0.3px;">
            Seminal Fluid Analysis
          </div>
        </div>

        <!-- 1. Collection -->
        <div style="margin-bottom: ${secGap};" dir="ltr">
          ${renderSectionHeading('Collection', accent, secFont, isA5)}
          <table style="width: 100%; border-collapse: collapse; table-layout: fixed;" dir="ltr">
            <tbody>
              ${renderKvPairRow(
                'Sample obtained by',
                formatValueHtml(data.sampleObtainedBy || 'Masturbation', false, mainTextCol, isMono),
                'Abstinence period',
                formatValueHtml(data.abstinenceDays || '3 days', false, mainTextCol, isMono)
              )}
            </tbody>
          </table>
        </div>

        <!-- 2. Macroscopic Examination -->
        <div style="margin-bottom: ${secGap};" dir="ltr">
          ${renderSectionHeading('Macroscopic Examination', accent, secFont, isA5)}
          <table style="width: 100%; border-collapse: collapse; table-layout: fixed;" dir="ltr">
            <tbody>
              ${renderKvPairRow(
                'Volume',
                formatValueHtml(volumeDisplay, metrics.abnormal.volume, mainTextCol, isMono),
                'Liquefaction time',
                formatValueHtml(liqDisplay, metrics.abnormal.liquefaction, mainTextCol, isMono)
              )}
              ${renderKvPairRow(
                'Color',
                formatValueHtml(data.color || 'Grayish white', metrics.abnormal.color, mainTextCol, isMono),
                'Reaction',
                formatValueHtml(data.reactionPh || 'Alkaline', metrics.abnormal.reaction, mainTextCol, isMono)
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
          <div style="padding: ${isA5 ? '3px 4px 5px' : '5px 6px 8px'}; font-size: ${baseFont}px; display: flex; flex-wrap: wrap; align-items: baseline; gap: ${isA5 ? '6px' : '10px'};" dir="ltr">
            <span style="font-weight: 700; color: #1e293b;">Total Sperm Count :</span>
            <span style="font-size: ${baseFont + 1}px;">${formatValueHtml(concDisplay, metrics.abnormal.concentration, mainTextCol, isMono)}</span>
            <span style="font-weight: 700; color: #334155;">million / mL</span>
            <span style="font-weight: 800; color: #475569;">=</span>
            <span style="font-size: ${baseFont + 1}px;">${formatValueHtml(metrics.totalCountDisplay, metrics.abnormal.totalCount, mainTextCol, isMono)}</span>
            <span style="font-weight: 700; color: #334155;">million / ejaculate</span>
          </div>

          <table style="width: 100%; border-collapse: collapse; table-layout: fixed;" dir="ltr">
            <tbody>
              ${renderKvPairRow(
                'Pus',
                formatValueHtml(pusDisplay, metrics.abnormal.pus, mainTextCol, isMono),
                'RBCs',
                formatValueHtml(rbcDisplay, metrics.abnormal.rbcs, mainTextCol, isMono)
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
                showMicroorganisms ? 'Microorganisms' : undefined,
                showMicroorganisms ? formatValueHtml(microRaw, true, mainTextCol, isMono) : undefined
              )}
            </tbody>
          </table>
        </div>

        <!-- 4. Sperm Vitality + Reactive Curve & Ovum Graphic -->
        <div style="margin-bottom: ${isA5 ? '2px' : '6px'};" dir="ltr">
          ${renderSectionHeading('Sperm Vitality', accent, secFont, isA5)}

          <table style="width: 100%; border-collapse: collapse; table-layout: fixed; margin-bottom: ${isA5 ? '4px' : '8px'};" dir="ltr">
            <tbody>
              <tr>
                <td style="padding: ${rowPad}; width: 22%; font-weight: 700; color: #1e293b; font-size: ${baseFont}px;">After 1 hour</td>
                <td style="padding: ${rowPad}; width: 2.5%; font-weight: 700; color: #475569; font-size: ${baseFont}px; text-align: center;">:</td>
                <td style="padding: ${rowPad}; width: 13.5%; font-size: ${baseFont}px;">${formatValueHtml(`${formatCleanDecimal(metrics.vitality1stNum, 1)} %`, metrics.abnormal.vitality, mainTextCol, isMono)}</td>
                <td style="padding: ${rowPad}; width: 62%; font-size: ${baseFont}px; color: #334155; font-weight: 600;">${escapeHtml(metrics.vitality1stMillion)}</td>
              </tr>
              ${
                extraVitalityRows.length > 0
                  ? `
                    <tr>
                      <td colspan="4" style="padding: ${isA5 ? '1px 4px 1px' : '1.5px 6px 2px'}; font-size: ${Math.max(8, baseFont - 2)}px; color: #475569; font-weight: 600; line-height: 1.3;">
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
        <div style="text-align: right; font-size: ${isA5 ? '8.5px' : '9.5px'}; font-weight: 600; color: #64748b; margin-top: 3px;" dir="ltr">
          page 1 from 2
        </div>
      </div>
    </div>
  `;

  // =========================================================================
  // PAGE 2 OF 2: Sperm Motility (First Hour Profile + Reactive Bar Chart) + Comment
  // =========================================================================
  const motilityCellPad = isA5 ? '3px 4px' : '4.5px 6px';
  const motilityFont = isA5 ? Math.max(8.8, baseFont - 0.5) : baseFont;

  const renderMotilityRow = (
    label: string,
    pct: number,
    millionStr: string,
    options?: { boldLabel?: boolean; underlineLabel?: boolean; abnormal?: boolean }
  ): string => `
    <tr>
      <td style="padding: ${motilityCellPad}; font-size: ${motilityFont}px; font-weight: ${options?.boldLabel ? 800 : 700}; color: #1e293b; ${options?.underlineLabel ? 'text-decoration: underline;' : ''} line-height: 1.3;">
        ${escapeHtml(label)}
      </td>
      <td style="padding: ${motilityCellPad}; width: 14px; text-align: center; font-weight: 700; color: #475569; font-size: ${motilityFont}px; vertical-align: middle;">:</td>
      <td style="padding: ${motilityCellPad}; width: ${isA5 ? '44px' : '54px'}; font-size: ${motilityFont}px; text-align: right; white-space: nowrap; vertical-align: middle;">
        ${formatValueHtml(`${formatCleanDecimal(pct, 1)} %`, Boolean(options?.abnormal), mainTextCol, isMono)}
      </td>
      <td style="padding: ${motilityCellPad}; width: ${isA5 ? '86px' : '114px'}; font-size: ${Math.max(8.5, motilityFont - 0.5)}px; color: #334155; font-weight: 600; text-align: left; padding-left: ${isA5 ? '6px' : '10px'}; white-space: nowrap; vertical-align: middle;">
        ${escapeHtml(millionStr)}
      </td>
    </tr>
  `;

  const page2Html = `
    <div class="${containerClass} page-break">
      ${renderWatermark()}
      <div class="report-main-content">
        ${renderPrintHeader(headerParams)}
        ${renderPatientMetaBox(patientBoxParams)}

        <!-- 5. Sperm Motility -->
        <div style="margin-top: ${isA5 ? '4px' : '8px'}; margin-bottom: ${isA5 ? '14px' : '24px'};" dir="ltr">
          ${renderSectionHeading('Sperm Motility', accent, secFont, isA5)}
          ${renderSubHeading('First hour profile', accent, subFont, isA5)}

          <!-- 2-Column Split: Motility Table (Left) + Reactive Bar Chart (Right) -->
          <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: ${isA5 ? '8px' : '16px'};" dir="ltr">
            <!-- Left Unified Data Table (exact column alignment for Grades A-D, A+B, Normal note & Dead forms) -->
            <div style="flex: 1.45; min-width: 0;">
              <table style="width: 100%; border-collapse: collapse;" dir="ltr">
                <tbody>
                  ${renderMotilityRow(
                    'Grade A (Rapid, straight line motility)',
                    metrics.gradeANum,
                    metrics.gradeAMillion,
                    { abnormal: metrics.abnormal.gradeA }
                  )}
                  ${renderMotilityRow(
                    'Grade B (Slower, lateral movement)',
                    metrics.gradeBNum,
                    metrics.gradeBMillion
                  )}
                  ${renderMotilityRow(
                    'Grade C (No forward progression)',
                    metrics.gradeCNum,
                    metrics.gradeCMillion
                  )}
                  ${renderMotilityRow(
                    'Grade D (No movement)',
                    metrics.gradeDNum,
                    metrics.gradeDMillion
                  )}
                  ${renderMotilityRow(
                    'Grade A+B',
                    metrics.gradeABNum,
                    metrics.gradeABMillion,
                    { boldLabel: true, abnormal: metrics.abnormal.gradeAB }
                  )}
                  <tr>
                    <td colspan="4" style="padding: ${isA5 ? '7px 4px 6px' : '11px 6px 9px'}; font-size: ${Math.max(8.8, motilityFont - 0.3)}px; font-weight: 800; font-style: italic; color: #1e293b;">
                      Normal: Grade A &gt; 25%, or Grade (A+B) &gt; 50%
                    </td>
                  </tr>
                  ${renderMotilityRow(
                    'Dead forms in first hour:',
                    metrics.deadFormsNum,
                    metrics.deadFormsMillion,
                    { boldLabel: true, underlineLabel: true, abnormal: metrics.abnormal.deadForms }
                  )}
                </tbody>
              </table>
            </div>

            <!-- Right Reactive Bar Chart -->
            <div style="flex: 0.95; min-width: 0; max-width: ${isA5 ? '40%' : '39%'}; padding-top: ${isA5 ? '2px' : '4px'};">
              ${motilityBarSvg}
            </div>
          </div>
        </div>

        <!-- 6. Comment / Morphology Summary Section -->
        <div style="margin-top: ${isA5 ? '10px' : '18px'};" dir="ltr">
          <div style="font-size: ${secFont}px; font-weight: 900; font-style: italic; text-decoration: underline; color: #0f172a; margin-bottom: ${isA5 ? '6px' : '10px'};">
            Comment:
          </div>
          <div style="padding-left: ${isA5 ? '18px' : '28px'}; font-size: ${baseFont}px; line-height: 1.75; color: ${mainTextCol};">
            <div>
              Normal sperm ${formatValueHtml(`${formatCleanDecimal(metrics.normalFormsNum, 1)} %`, metrics.abnormal.normalForms, mainTextCol, isMono)}
            </div>
            <div>
              Abnormal sperm <span style="font-weight: 600; color: ${mainTextCol};">${formatCleanDecimal(metrics.abnormalFormsNum, 1)} %</span>
            </div>
            ${
              defectParts.length > 0
                ? `<div style="margin-top: 4px; font-size: ${Math.max(9, baseFont - 1)}px; color: #475569; font-weight: 600;">Defects Breakdown: ${escapeHtml(defectParts.join('  |  '))}</div>`
                : ''
            }
            ${
              customNotes
                ? `<div style="margin-top: 6px; font-size: ${baseFont}px; color: #1e293b; white-space: pre-wrap;">${escapeHtml(customNotes)}</div>`
                : ''
            }
          </div>
        </div>
      </div>

      <div class="report-footer-pinned">
        ${renderFooter(safeFooter, safeLabName)}
        <div style="text-align: right; font-size: ${isA5 ? '8.5px' : '9.5px'}; font-weight: 600; color: #64748b; margin-top: 3px;" dir="ltr">
          page 2 from 2
        </div>
      </div>
    </div>
  `;

  return [page1Html, page2Html];
}
