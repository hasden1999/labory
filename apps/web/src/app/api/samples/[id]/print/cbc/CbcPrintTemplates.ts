import {
  classifyResultRange,
  getPatientCbcDemographicRanges,
  evaluateCbcDiagnosticReport,
  parseClinicalNumericValue,
  type CbcParamRangeOverride,
} from '@lab-manager/domain';
import { escapeHtml, sanitizeCssColor, toEnglishDigits } from '../PrintHeader';
import { readSpecialFormLineSpacingPct } from '../../../../../../lib/printDesignExtensions';
import {
  renderCbcHistogramsSvg,
  sanitizeHistograms,
  type CbcHistogramData,
  type RenderCbcHistogramsSvgOptions,
} from '../../../../../../lib/deviceEngine';

export {
  renderCbcHistogramsSvg,
  sanitizeHistograms,
  type CbcHistogramData,
  type RenderCbcHistogramsSvgOptions,
};

export type CbcLayoutTemplateId =
  | 'SWELAB_3PART'
  | 'MINDRAY_3PART'
  | 'MINDRAY_5PART'
  | 'SYSMEX_3PART'
  | 'CLASSIC_5PART'
  | 'ANALYZER_3PART_HISTOGRAM'
  | 'WITH_HISTOGRAMS'
  | 'COMPACT_GRID'
  | 'DUAL_COLUMN'
  | 'PEDIATRIC_CARDS'
  | 'CLINICAL_MINIMAL'
  | 'REFERENCE_BANDS'
  | 'FLAG_FOCUS'
  | 'FULL_DIFFERENTIAL';

export interface CbcLayoutTemplateMeta {
  id: CbcLayoutTemplateId;
  nameAr: string;
  nameEn: string;
  badge: string;
  descriptionAr: string;
  accentColor: string;
}

export const CBC_LAYOUT_TEMPLATES: CbcLayoutTemplateMeta[] = [
  {
    id: 'SWELAB_3PART',
    nameAr: '1. تصميم جهاز سوي لاب (Swelab / Boule 3-Part)',
    nameEn: 'Swelab Alfa / Lumi Analyzer Report',
    badge: 'مطابق لجهاز سوي لاب 100%',
    descriptionAr: 'مطابق تماماً لورقة جهاز سوي لاب مع ترويسة التشغيل (Seq/Asp/Prof) والتفريق الثلاثي ومنحنيات 450/250/30 fL والأسهم ▼/▲.',
    accentColor: '#0284c7',
  },
  {
    id: 'MINDRAY_3PART',
    nameAr: '2. تصميم جهاز ميندراي ثلاثي الفئات (Mindray BC 3-Part)',
    nameEn: 'Mindray BC-Series 3-Part Analyzer Report',
    badge: 'مطابق لميندراي 3-Part',
    descriptionAr: 'تصميم أجهزة ميندراي BC-3000 Plus / BC-20s مع عمود التنبيه Flag (H/L) والمنحنيات البيانية.',
    accentColor: '#0f766e',
  },
  {
    id: 'MINDRAY_5PART',
    nameAr: '3. تصميم جهاز ميندراي خماسي الفئات (Mindray BC 5-Part & Scattergram)',
    nameEn: 'Mindray 5-Part Laser Scattergram Report',
    badge: 'خماسي الفئات + ليزر',
    descriptionAr: 'تفريق خماسي كامل مع مخطط التشتت الليزري DIFF Scattergram ومنحنيات التوزيع.',
    accentColor: '#7c3aed',
  },
  {
    id: 'SYSMEX_3PART',
    nameAr: '4. تصميم جهاز سيسمكس (Sysmex XP-300 / 3-Part)',
    nameEn: 'Sysmex Automated Hematology Report',
    badge: 'مطابق لسيسمكس',
    descriptionAr: 'مطابق لتسلسل معاملات ورسوم أجهزة Sysmex XP-300 / KX-21N.',
    accentColor: '#1e3a8a',
  },
  {
    id: 'CLASSIC_5PART',
    nameAr: '5. التصميم الكلاسيكي المعتمد (Classic 5-Part)',
    nameEn: 'Classic 5-Part Clinical Grid',
    badge: 'الافتراضي المعتمد',
    descriptionAr: 'تخطيط ثنائي الأعمدة مع التفريق الخماسي ومنحنيات التوزيع ومؤشرات الدم المعتمدة.',
    accentColor: '#be123c',
  },
];

export interface ParsedCbc {
  // Erythroid
  rbc: string;
  hgb: string;
  hct: string;
  mcv: string;
  mch: string;
  mchc: string;
  rdw: string;
  rdwSd: string;

  // Platelets
  plt: string;
  mpv: string;
  pdw: string;
  pdwSd: string;
  pct: string;
  plcr: string;
  plcc: string;

  // Leukocytes (Total + 3-Part + 5-Part)
  wbc: string;
  graPct: string;
  graAbs: string;
  lymPct: string;
  lymAbs: string;
  midPct: string;
  midAbs: string;

  neutrophils: string;
  neutrophilsAbs: string;
  lymphocytes: string;
  lymphocytesAbs: string;
  monocytes: string;
  monocytesAbs: string;
  eosinophils: string;
  eosinophilsAbs: string;
  basophils: string;
  basophilsAbs: string;

  morphology: string;
  comments: string;

  // Toggleable Evidence-Based Diagnostic Report (OFF by default)
  diagnosticReportEnabled?: boolean;
  diagnosticReportMode?: 'AUTO' | 'CUSTOM';
  diagnosticReportText?: string;
}

export function parseCbcData(rawVal: string): ParsedCbc {
  const res: ParsedCbc = {
    rbc: '-',
    hgb: '-',
    hct: '-',
    mcv: '-',
    mch: '-',
    mchc: '-',
    rdw: '-',
    rdwSd: '-',
    plt: '-',
    mpv: '-',
    pdw: '-',
    pdwSd: '-',
    pct: '-',
    plcr: '-',
    plcc: '-',
    wbc: '-',
    graPct: '-',
    graAbs: '-',
    lymPct: '-',
    lymAbs: '-',
    midPct: '-',
    midAbs: '-',
    neutrophils: '-',
    neutrophilsAbs: '-',
    lymphocytes: '-',
    lymphocytesAbs: '-',
    monocytes: '-',
    monocytesAbs: '-',
    eosinophils: '-',
    eosinophilsAbs: '-',
    basophils: '-',
    basophilsAbs: '-',
    morphology: '',
    comments: '',
    diagnosticReportEnabled: undefined,
    diagnosticReportMode: 'AUTO',
    diagnosticReportText: '',
  };
  if (!rawVal) return res;

  const cleanVal = toEnglishDigits(rawVal);
  const lines = cleanVal.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    const upper = trimmed.toUpperCase();
    if (upper.startsWith('ERYTHROID:')) {
      const rbcM = trimmed.match(/RBC:\s*([^\s|]+)/i);
      if (rbcM) res.rbc = rbcM[1];
      const hgbM = trimmed.match(/HGB:\s*([^\s|]+)/i);
      if (hgbM) res.hgb = hgbM[1];
      const hctM = trimmed.match(/HCT:\s*([^\s|]+)/i);
      if (hctM) res.hct = hctM[1];
      const mcvM = trimmed.match(/MCV:\s*([^\s|]+)/i);
      if (mcvM) res.mcv = mcvM[1];
      const mchM = trimmed.match(/MCH:\s*([^\s|]+)/i);
      if (mchM) res.mch = mchM[1];
      const mchcM = trimmed.match(/MCHC:\s*([^\s|]+)/i);
      if (mchcM) res.mchc = mchcM[1];
      const rdwM = trimmed.match(/RDW(?:%|_CV|-CV)?:\s*([^\s|]+)/i);
      if (rdwM) res.rdw = rdwM[1];
      const rdwSdM = trimmed.match(/(?:RDWa|RDW-SD|RDW_SD):\s*([^\s|]+)/i);
      if (rdwSdM) res.rdwSd = rdwSdM[1];
    } else if (upper.startsWith('PLATELETS:')) {
      const pltM = trimmed.match(/PLT:\s*([^\s|]+)/i);
      if (pltM) res.plt = pltM[1];
      const mpvM = trimmed.match(/MPV:\s*([^\s|]+)/i);
      if (mpvM) res.mpv = mpvM[1];
      const pdwM = trimmed.match(/PDW(?:%|_CV|-CV)?:\s*([^\s|]+)/i);
      if (pdwM) res.pdw = pdwM[1];
      const pdwSdM = trimmed.match(/(?:PDWa|PDW-SD|PDW_SD):\s*([^\s|]+)/i);
      if (pdwSdM) res.pdwSd = pdwSdM[1];
      const pctM = trimmed.match(/PCT:\s*([^\s|]+)/i);
      if (pctM) res.pct = pctM[1];
      const plcrM = trimmed.match(/(?:P-LCR|PLCR):\s*([^\s|]+)/i);
      if (plcrM) res.plcr = plcrM[1];
      const plccM = trimmed.match(/(?:P-LCC|PLCC):\s*([^\s|]+)/i);
      if (plccM) res.plcc = plccM[1];
    } else if (upper.startsWith('LEUKOCYTES:')) {
      const wbcM = trimmed.match(/WBC:\s*([^\s|]+)/i);
      if (wbcM) res.wbc = wbcM[1];
    } else if (upper.startsWith('DIFFERENTIAL_3PART:') || upper.startsWith('3PART:')) {
      const graPctM = trimmed.match(/(?:GRA|GRAN|NEU)%:\s*([^\s%|]+)/i);
      if (graPctM) res.graPct = graPctM[1];
      const graAbsM = trimmed.match(/(?:GRA|GRAN|NEU)#?:\s*([^\s|]+)/i);
      if (graAbsM) res.graAbs = graAbsM[1];
      const lymPctM = trimmed.match(/(?:LYM|LYMPH)%:\s*([^\s%|]+)/i);
      if (lymPctM) res.lymPct = lymPctM[1];
      const lymAbsM = trimmed.match(/(?:LYM|LYMPH)#?:\s*([^\s|]+)/i);
      if (lymAbsM) res.lymAbs = lymAbsM[1];
      const midPctM = trimmed.match(/(?:MID|MON)%:\s*([^\s%|]+)/i);
      if (midPctM) res.midPct = midPctM[1];
      const midAbsM = trimmed.match(/(?:MID|MON)#?:\s*([^\s|]+)/i);
      if (midAbsM) res.midAbs = midAbsM[1];
    } else if (upper.startsWith('DIFFERENTIAL_ABS:')) {
      const nAbsM = trimmed.match(/Neut#?:\s*([^\s|]+)/i);
      if (nAbsM) res.neutrophilsAbs = nAbsM[1];
      const lAbsM = trimmed.match(/Lymph#?:\s*([^\s|]+)/i);
      if (lAbsM) res.lymphocytesAbs = lAbsM[1];
      const mAbsM = trimmed.match(/Mono#?:\s*([^\s|]+)/i);
      if (mAbsM) res.monocytesAbs = mAbsM[1];
      const eAbsM = trimmed.match(/Eos#?:\s*([^\s|]+)/i);
      if (eAbsM) res.eosinophilsAbs = eAbsM[1];
      const bAbsM = trimmed.match(/Baso#?:\s*([^\s|]+)/i);
      if (bAbsM) res.basophilsAbs = bAbsM[1];
    } else if (upper.startsWith('DIFFERENTIAL:')) {
      const neutM = trimmed.match(/Neut:\s*([^\s%|]+)/i);
      if (neutM) res.neutrophils = neutM[1];
      const lymphM = trimmed.match(/Lymph:\s*([^\s%|]+)/i);
      if (lymphM) res.lymphocytes = lymphM[1];
      const monoM = trimmed.match(/Mono:\s*([^\s%|]+)/i);
      if (monoM) res.monocytes = monoM[1];
      const eosM = trimmed.match(/Eos:\s*([^\s%|]+)/i);
      if (eosM) res.eosinophils = eosM[1];
      const basoM = trimmed.match(/Baso:\s*([^\s%|]+)/i);
      if (basoM) res.basophils = basoM[1];
    } else if (upper.startsWith('MORPHOLOGY:')) {
      res.morphology = trimmed.replace(/MORPHOLOGY:/i, '').trim();
    } else if (upper.startsWith('COMMENTS:') || upper.startsWith('COMMENT:')) {
      res.comments = trimmed.replace(/COMMENTS?:/i, '').trim();
    } else if (upper.startsWith('DIAGNOSTIC_REPORT:')) {
      const enabledM = trimmed.match(/Enabled:\s*(ON|OFF|INHERIT)/i);
      if (enabledM) {
        const tag = enabledM[1].toUpperCase();
        res.diagnosticReportEnabled = tag === 'ON' ? true : tag === 'OFF' ? false : undefined;
      }
      const modeM = trimmed.match(/Mode:\s*(AUTO|CUSTOM)/i);
      if (modeM) {
        res.diagnosticReportMode = modeM[1].toUpperCase() === 'CUSTOM' ? 'CUSTOM' : 'AUTO';
      }
      const textM = trimmed.match(/Text:\s*(.*)$/i);
      if (textM) {
        res.diagnosticReportText = textM[1].trim();
      }
    } else {
      const rbcM = trimmed.match(/\bRBC\b[:\s=]+([0-9.]+)/i);
      if (rbcM && res.rbc === '-') res.rbc = rbcM[1];
      const hgbM = trimmed.match(/\b(HGB|HB)\b[:\s=]+([0-9.]+)/i);
      if (hgbM && res.hgb === '-') res.hgb = hgbM[2];
      const hctM = trimmed.match(/\b(HCT|PCV)\b[:\s=]+([0-9.]+)/i);
      if (hctM && res.hct === '-') res.hct = hctM[2];
      const mcvM = trimmed.match(/\bMCV\b[:\s=]+([0-9.]+)/i);
      if (mcvM && res.mcv === '-') res.mcv = mcvM[1];
      const mchM = trimmed.match(/\bMCH\b[:\s=]+([0-9.]+)/i);
      if (mchM && res.mch === '-') res.mch = mchM[1];
      const mchcM = trimmed.match(/\bMCHC\b[:\s=]+([0-9.]+)/i);
      if (mchcM && res.mchc === '-') res.mchc = mchcM[1];
      const rdwM = trimmed.match(/\bRDW%?\b[:\s=]+([0-9.]+)/i);
      if (rdwM && res.rdw === '-') res.rdw = rdwM[1];
      const rdwSdM = trimmed.match(/\b(RDWa|RDW-SD)\b[:\s=]+([0-9.]+)/i);
      if (rdwSdM && res.rdwSd === '-') res.rdwSd = rdwSdM[2];
      const pltM = trimmed.match(/\bPLT\b[:\s=]+([0-9.]+)/i);
      if (pltM && res.plt === '-') res.plt = pltM[1];
      const mpvM = trimmed.match(/\bMPV\b[:\s=]+([0-9.]+)/i);
      if (mpvM && res.mpv === '-') res.mpv = mpvM[1];
      const pdwM = trimmed.match(/\bPDW%?\b[:\s=]+([0-9.]+)/i);
      if (pdwM && res.pdw === '-') res.pdw = pdwM[1];
      const pdwSdM = trimmed.match(/\b(PDWa|PDW-SD)\b[:\s=]+([0-9.]+)/i);
      if (pdwSdM && res.pdwSd === '-') res.pdwSd = pdwSdM[2];
      const pctM = trimmed.match(/\bPCT\b[:\s=]+([0-9.]+)/i);
      if (pctM && res.pct === '-') res.pct = pctM[1];
      const plcrM = trimmed.match(/\b(P-LCR|PLCR)\b[:\s=]+([0-9.]+)/i);
      if (plcrM && res.plcr === '-') res.plcr = plcrM[2];
      const plccM = trimmed.match(/\b(P-LCC|PLCC)\b[:\s=]+([0-9.]+)/i);
      if (plccM && res.plcc === '-') res.plcc = plccM[2];
      const wbcM = trimmed.match(/\bWBC\b[:\s=]+([0-9.]+)/i);
      if (wbcM && res.wbc === '-') res.wbc = wbcM[1];
      const graPctM = trimmed.match(/\bGRA%\b[:\s=]+([0-9.]+)/i);
      if (graPctM && res.graPct === '-') res.graPct = graPctM[1];
      const graAbsM = trimmed.match(/\bGRA#?\b[:\s=]+([0-9.]+)/i);
      if (graAbsM && res.graAbs === '-') res.graAbs = graAbsM[1];
      const lymPctM = trimmed.match(/\bLYM%\b[:\s=]+([0-9.]+)/i);
      if (lymPctM && res.lymPct === '-') res.lymPct = lymPctM[1];
      const lymAbsM = trimmed.match(/\bLYM#?\b[:\s=]+([0-9.]+)/i);
      if (lymAbsM && res.lymAbs === '-') res.lymAbs = lymAbsM[1];
      const midPctM = trimmed.match(/\bMID%\b[:\s=]+([0-9.]+)/i);
      if (midPctM && res.midPct === '-') res.midPct = midPctM[1];
      const midAbsM = trimmed.match(/\bMID#?\b[:\s=]+([0-9.]+)/i);
      if (midAbsM && res.midAbs === '-') res.midAbs = midAbsM[1];
    }
  }

  // Auto-derive 3-part / 5-part & absolute counts when one is available so all 10 templates have complete clinical numbers
  const wbcN = parseFloat(res.wbc);
  const hasWbc = !isNaN(wbcN) && wbcN > 0;

  const neutN = parseFloat(res.neutrophils);
  const lymphN = parseFloat(res.lymphocytes);
  const monoN = parseFloat(res.monocytes);
  const eosN = parseFloat(res.eosinophils);
  const basoN = parseFloat(res.basophils);

  if (res.graPct === '-' && !isNaN(neutN)) {
    const g = neutN + (isNaN(eosN) ? 0 : eosN) + (isNaN(basoN) ? 0 : basoN);
    res.graPct = g.toFixed(1);
  }
  if (res.lymPct === '-' && !isNaN(lymphN)) {
    res.lymPct = lymphN.toFixed(1);
  }
  if (res.midPct === '-' && !isNaN(monoN)) {
    res.midPct = monoN.toFixed(1);
  }

  if (res.neutrophils === '-' && res.graPct !== '-') {
    res.neutrophils = res.graPct;
  }
  if (res.lymphocytes === '-' && res.lymPct !== '-') {
    res.lymphocytes = res.lymPct;
  }
  if (res.monocytes === '-' && res.midPct !== '-') {
    res.monocytes = res.midPct;
  }

  const computeAbs = (pctStr: string, existingAbs: string): string => {
    if (existingAbs && existingAbs !== '-') return existingAbs;
    const p = parseFloat(pctStr);
    if (hasWbc && !isNaN(p)) return ((wbcN * p) / 100).toFixed(2);
    return '-';
  };

  res.graAbs = computeAbs(res.graPct, res.graAbs);
  res.lymAbs = computeAbs(res.lymPct, res.lymAbs);
  res.midAbs = computeAbs(res.midPct, res.midAbs);

  res.neutrophilsAbs = computeAbs(res.neutrophils, res.neutrophilsAbs);
  res.lymphocytesAbs = computeAbs(res.lymphocytes, res.lymphocytesAbs);
  res.monocytesAbs = computeAbs(res.monocytes, res.monocytesAbs);
  res.eosinophilsAbs = computeAbs(res.eosinophils, res.eosinophilsAbs);
  res.basophilsAbs = computeAbs(res.basophils, res.basophilsAbs);

  return res;
}

export interface RenderCbcTemplateContext {
  layout: CbcLayoutTemplateId | string;
  cbc: any;
  parsed: ParsedCbc;
  priorCbcParsed: ParsedCbc | null;
  priorCbcDate: string;
  isFemale: boolean;
  specialFormFontSize: number;
  customCellPadding: string;
  textColor: string;
  headerBgColor: string;
  borderColor: string;
  settings: any;
  generateHistogramSvg: (type: 'WBC' | 'RBC' | 'PLT', points?: number[], width?: number, height?: number) => string;
  sample?: any;
  patient?: any;
  paperSize?: 'A4' | 'A5';
  histograms?: CbcHistogramData | null;
  displayReportDate?: string;
}

function evalFlag(val: string, low: number, high: number) {
  const hasVal = Boolean(val && val !== '-');
  if (!hasVal) {
    return { hasVal: false, isAbnormal: false, isHigh: false, isLow: false, arrow: '', analyzerArrow: '', color: '#0f172a' };
  }
  const ev = classifyResultRange(val, { low, high });
  const isHigh = ev.flag === 'HIGH';
  const isLow = ev.flag === 'LOW';
  const analyzerArrow = isHigh ? '▲' : isLow ? '▼' : '';
  return {
    hasVal: true,
    isAbnormal: ev.isAbnormal,
    isHigh,
    isLow,
    arrow: ev.isAbnormal ? ev.arrow : '',
    analyzerArrow,
    color: ev.isAbnormal ? ev.color : '#0f172a',
  };
}

function buildRangeBarHtml(val: string, low: number, high: number, widthPx = 90): string {
  const parsedVal = parseClinicalNumericValue(val).value;
  if (parsedVal === null || high <= low) {
    return `<div style="width:${widthPx}px;height:6px;background:#e2e8f0;border-radius:3px;"></div>`;
  }
  const num = parsedVal;
  const span = high - low;
  const minBound = low - span * 0.35;
  const maxBound = high + span * 0.35;
  const pct = Math.max(4, Math.min(96, ((num - minBound) / (maxBound - minBound)) * 100));
  const normalStartPct = ((low - minBound) / (maxBound - minBound)) * 100;
  const normalWidthPct = ((high - low) / (maxBound - minBound)) * 100;
  const isAbn = num < low || num > high;
  const dotCol = num > high ? '#dc2626' : num < low ? '#2563eb' : '#16a34a';

  return `
    <div style="position:relative;width:${widthPx}px;height:8px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px;overflow:hidden;display:inline-block;vertical-align:middle;">
      <div style="position:absolute;left:${normalStartPct.toFixed(1)}%;width:${normalWidthPct.toFixed(1)}%;top:0;bottom:0;background:#dcfce7;"></div>
      <div style="position:absolute;left:calc(${pct.toFixed(1)}% - 3.5px);top:0.5px;width:6px;height:6px;border-radius:50%;background:${dotCol};box-shadow:0 0 2px rgba(0,0,0,0.4);"></div>
    </div>
  `;
}

function buildMentzerHtml(_parsed: ParsedCbc, _specialFormFontSize: number): string {
  // Removed per user requirement to omit bottom interpretive commentary boxes below CBC results
  return '';
}

function resolveDeviceConfigKey(layout: string | undefined, settings: any): string {
  if (layout === 'ANALYZER_3PART_HISTOGRAM') return 'SWELAB_3PART';
  if (
    layout === 'SWELAB_3PART' ||
    layout === 'MINDRAY_3PART' ||
    layout === 'MINDRAY_5PART' ||
    layout === 'SYSMEX_3PART' ||
    layout === 'CUSTOM_CBC'
  ) {
    return layout;
  }
  const configured = settings?.cbcConfig?.lastDevice;
  return typeof configured === 'string' && configured.trim() ? configured.trim() : 'SWELAB_3PART';
}

function buildCustomDeviceRefOverrides(
  settings: any,
  deviceKey: string
): Record<string, CbcParamRangeOverride> | undefined {
  const customDeviceMap = settings?.cbcConfig?.customProfilesByDevice?.[deviceKey];
  if (!customDeviceMap || typeof customDeviceMap !== 'object') return undefined;
  const overrides: Record<string, CbcParamRangeOverride> = {};
  for (const [k, v] of Object.entries(customDeviceMap as Record<string, any>)) {
    if (!v || typeof v !== 'object') continue;
    const min = typeof v.refMin === 'number' && Number.isFinite(v.refMin) ? v.refMin : undefined;
    const max = typeof v.refMax === 'number' && Number.isFinite(v.refMax) ? v.refMax : undefined;
    if (min !== undefined || max !== undefined) {
      overrides[k] = { min, max };
    }
  }
  return Object.keys(overrides).length > 0 ? overrides : undefined;
}

function buildMorphologyAndCommentsHtml(
  parsed: ParsedCbc,
  settings: any,
  specialFormFontSize: number,
  patient?: any,
  isA5?: boolean,
  sample?: any,
  layout?: string
): string {
  // Strictly OFF by default: render ONLY when explicitly enabled per-result or globally via settings.enableCbcDiagnosticReport
  const isEnabled =
    typeof parsed.diagnosticReportEnabled === 'boolean'
      ? parsed.diagnosticReportEnabled
      : settings?.enableCbcDiagnosticReport === true;

  if (!isEnabled) {
    return '';
  }

  let reportText = '';
  if (parsed.diagnosticReportMode === 'CUSTOM') {
    reportText = String(parsed.diagnosticReportText || '').trim();
  } else {
    const savedText = String(parsed.diagnosticReportText || '').trim();
    if (savedText) {
      reportText = savedText;
    } else {
      const effectivePatient = patient || sample?.patient;
      const deviceKey = resolveDeviceConfigKey(layout, settings);
      const customRefRanges = buildCustomDeviceRefOverrides(settings, deviceKey);
      const cbcRangeMode = settings?.cbcRangeMode === 'GENERAL' ? 'GENERAL' : 'DEMOGRAPHIC';
      const evaluated = evaluateCbcDiagnosticReport({
        rbc: parsed.rbc,
        hgb: parsed.hgb,
        hct: parsed.hct,
        mcv: parsed.mcv,
        mch: parsed.mch,
        mchc: parsed.mchc,
        rdw: parsed.rdw,
        plt: parsed.plt,
        mpv: parsed.mpv,
        wbc: parsed.wbc,
        neutrophils: parsed.neutrophils,
        lymphocytes: parsed.lymphocytes,
        monocytes: parsed.monocytes,
        eosinophils: parsed.eosinophils,
        basophils: parsed.basophils,
        graPct: parsed.graPct,
        lymPct: parsed.lymPct,
        midPct: parsed.midPct,
        gender: effectivePatient?.gender,
        ageYears: effectivePatient?.ageYears ?? effectivePatient?.age,
        ageMonths: effectivePatient?.ageMonths,
        ageDays: effectivePatient?.ageDays,
        birthDate: effectivePatient?.birthDate,
        referenceDate: sample?.createdAt,
        rangeMode: cbcRangeMode,
        customDemographicMatrix: settings?.cbcDemographicMatrix,
        refRanges: customRefRanges,
      });
      reportText = evaluated.reportText;
    }
  }

  if (!reportText) {
    return '';
  }

  const tmplUpper = String(settings?.reportTemplate || '').toUpperCase();
  const isMono =
    tmplUpper === 'BLACK_WHITE' ||
    tmplUpper === 'MONOCHROME_LASER' ||
    tmplUpper === 'MINIMAL_PURE_LINE';
  const accent = isMono ? '#0f172a' : sanitizeCssColor(settings?.primaryColor, '#b91c1c');
  const titleSize = isA5 ? Math.max(7.6, specialFormFontSize - 2.2) : Math.max(8.8, specialFormFontSize - 2.6);
  const bodySize = isA5 ? Math.max(7.8, specialFormFontSize - 2.0) : Math.max(9.2, specialFormFontSize - 2.2);

  return `
    <div style="margin-top: ${isA5 ? '5px' : '8px'}; padding: ${isA5 ? '4px 7px' : '6px 10px'}; border: 1px solid ${isMono ? '#334155' : '#cbd5e1'}; border-left: 3.5px solid ${accent}; border-radius: 4px; background: ${isMono ? '#ffffff' : '#f8fafc'}; page-break-inside: avoid;" dir="ltr">
      <div style="font-size: ${titleSize}px; font-weight: 900; color: ${accent}; text-transform: uppercase; letter-spacing: 0.35px; margin-bottom: 2px;">
        Diagnostic Interpretation:
      </div>
      <div style="font-size: ${bodySize}px; font-weight: 600; color: #0f172a; line-height: 1.42; white-space: pre-wrap;">
        ${escapeHtml(toEnglishDigits(reportText))}
      </div>
    </div>
  `;
}

export function renderCbcTemplate(ctx: RenderCbcTemplateContext): string {
  const isA5 = (ctx.paperSize || ctx.settings?.paperSize) === 'A5';
  const resolvedFontSize = isA5
    ? Math.max(8.5, ctx.specialFormFontSize - 2.5)
    : ctx.specialFormFontSize;
  const layoutHtml = renderCbcLayoutBody(ctx);
  const diagHtml = buildMorphologyAndCommentsHtml(
    ctx.parsed,
    ctx.settings,
    resolvedFontSize,
    ctx.patient,
    isA5,
    ctx.sample,
    ctx.layout
  );
  return `${layoutHtml}${diagHtml}`;
}

export function buildIllustrativeCbcHistograms(parsed: ParsedCbc): CbcHistogramData | null {
  const parsePos = (raw: string | undefined): number | null => {
    if (!raw || raw === '-') return null;
    const n = parseClinicalNumericValue(raw).value;
    return n !== null && Number.isFinite(n) && n > 0 ? n : null;
  };
  const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
  const N = 48;

  const hasWbcData = Boolean(
    parsePos(parsed.wbc) !== null ||
      parsePos(parsed.graPct) !== null ||
      parsePos(parsed.lymPct) !== null ||
      parsePos(parsed.midPct) !== null ||
      parsePos(parsed.neutrophils) !== null ||
      parsePos(parsed.lymphocytes) !== null
  );
  const hasRbcData = Boolean(
    parsePos(parsed.rbc) !== null ||
      parsePos(parsed.hgb) !== null ||
      parsePos(parsed.hct) !== null ||
      parsePos(parsed.mcv) !== null
  );
  const hasPltData = Boolean(
    parsePos(parsed.plt) !== null || parsePos(parsed.mpv) !== null
  );

  const out: CbcHistogramData = {};

  if (hasWbcData) {
    const lym = parsePos(parsed.lymPct) ?? parsePos(parsed.lymphocytes) ?? 30;
    const mid = parsePos(parsed.midPct) ?? parsePos(parsed.monocytes) ?? 8;
    const gra = parsePos(parsed.graPct) ?? parsePos(parsed.neutrophils) ?? 62;
    const sum = Math.max(1, lym + mid + gra);
    const wLym = lym / sum;
    const wMid = mid / sum;
    const wGra = gra / sum;

    const raw: number[] = [];
    for (let i = 0; i < N; i++) {
      if (i === 0 || i === N - 1) {
        raw.push(0);
        continue;
      }
      const fl = 30 + (i / (N - 1)) * 420;
      const gLym = wLym * 1.45 * Math.exp(-0.5 * Math.pow((fl - 68) / 16, 2));
      const gMid = wMid * 1.2 * Math.exp(-0.5 * Math.pow((fl - 128) / 22, 2));
      const gGra = wGra * 1.05 * Math.exp(-0.5 * Math.pow((fl - 235) / 48, 2));
      raw.push(gLym + gMid + gGra);
    }
    const maxW = Math.max(...raw, 0.0001);
    out.wbc = raw.map((v) => Math.round((v / maxW) * 1000) / 10);
  }

  if (hasRbcData) {
    const mcv = clamp(parsePos(parsed.mcv) ?? 88, 52, 135);
    const rdw = clamp(parsePos(parsed.rdw) ?? 13.2, 10, 28);
    const sigma = Math.max(8, (rdw / 13.0) * 14.5);

    const raw: number[] = [];
    for (let i = 0; i < N; i++) {
      if (i === 0 || i === N - 1) {
        raw.push(0);
        continue;
      }
      const fl = 25 + (i / (N - 1)) * 225;
      const val = Math.exp(-0.5 * Math.pow((fl - mcv) / sigma, 2));
      raw.push(val);
    }
    const maxR = Math.max(...raw, 0.0001);
    out.rbc = raw.map((v) => Math.round((v / maxR) * 1000) / 10);
  }

  if (hasPltData) {
    const mpv = clamp(parsePos(parsed.mpv) ?? 9.2, 5.5, 16);
    const pdw = clamp(parsePos(parsed.pdw) ?? 13, 8, 25);
    const sigma = clamp(0.42 + (pdw - 13) * 0.015, 0.34, 0.62);
    const mu = Math.log(Math.max(4, mpv * 0.88)) + sigma * sigma;

    const raw: number[] = [];
    for (let i = 0; i < N; i++) {
      if (i === 0 || i === N - 1) {
        raw.push(0);
        continue;
      }
      const fl = 2 + (i / (N - 1)) * 28;
      const val = Math.exp(-0.5 * Math.pow((Math.log(fl) - mu) / sigma, 2)) / fl;
      raw.push(val);
    }
    const maxP = Math.max(...raw, 0.0001);
    out.plt = raw.map((v) => Math.round((v / maxP) * 1000) / 10);
  }

  return sanitizeHistograms(out);
}

function renderCbcLayoutBody(ctx: RenderCbcTemplateContext): string {
  const {
    layout,
    cbc,
    parsed,
    priorCbcParsed,
    priorCbcDate,
    isFemale,
    specialFormFontSize: rawSpecialFormFontSize,
    customCellPadding: rawCustomCellPadding,
    textColor: rawTextColor,
    headerBgColor: rawHeaderBgColor,
    settings,
    generateHistogramSvg: rawGenerateHistogramSvg,
    sample,
    patient,
    paperSize,
    histograms: ctxHistograms,
    displayReportDate,
  } = ctx;

  const textColor = sanitizeCssColor(rawTextColor, '#0f172a');
  const headerBgColor = sanitizeCssColor(rawHeaderBgColor, '#0f172a');
  const safePriorCbcDate = escapeHtml(priorCbcDate);

  const isA5 = (paperSize || settings?.paperSize) === 'A5';
  const cbcLineSpacingPct = readSpecialFormLineSpacingPct(settings);
  const cbcLineScale = Number((cbcLineSpacingPct / 100).toFixed(2));
  const scaleCbcPx = (vPx: number): string => `${Number((vPx * cbcLineScale).toFixed(1))}px`;
  const scaleCbcPad = (vPx: number, hPx: number): string => `${scaleCbcPx(vPx)} ${hPx}px`;
  const cbcRowLhCss = cbcLineSpacingPct === 100 ? '' : ` line-height: ${Number((1.35 * cbcLineScale).toFixed(2))};`;
  // Item 6: Respect user's specialFormFontSize directly without silently shrinking on A5
  const specialFormFontSize = Math.min(18, Math.max(10, Number(rawSpecialFormFontSize) || 14));
  const cbcPadV = Number(((isA5 ? 2 : 4) * cbcLineScale).toFixed(1));
  const customCellPadding = `${cbcPadV}px ${isA5 ? 5 : 8}px`;
  const realAttachedHistograms = sanitizeHistograms(
    ctxHistograms ??
      (cbc as any)?.histograms ??
      (sample as any)?.cbcHistograms ??
      (sample as any)?.histograms ??
      null
  );
  // AUD-38 preserved by default: illustrative histograms ONLY render when lab owner explicitly enables settings.showManualCbcHistograms
  const attachedHistograms =
    realAttachedHistograms ??
    (settings?.showManualCbcHistograms === true ? buildIllustrativeCbcHistograms(parsed) : null);
  const compactAttachedHistogramStrip = attachedHistograms
    ? renderCbcHistogramsSvg(attachedHistograms, { compact: true, isA5 })
    : '';
  const generateHistogramSvg = (
    type: 'WBC' | 'RBC' | 'PLT',
    points?: number[],
    width?: number,
    height?: number
  ) => {
    const channelKey = type.toLowerCase() as 'wbc' | 'rbc' | 'plt';
    const attachedCurve = attachedHistograms?.[channelKey];
    if (attachedCurve && attachedCurve.length >= 4) {
      return renderCbcHistogramsSvg(
        { [channelKey]: attachedCurve } as CbcHistogramData,
        {
          width: isA5 ? (width ?? 160) : width,
          height: isA5 ? (height ?? 42) : height,
          compact: true,
          isA5,
        }
      );
    }
    return rawGenerateHistogramSvg(type, points, isA5 ? (width ?? 160) : width, isA5 ? (height ?? 42) : height);
  };

  const isZebra = Boolean(settings?.tableZebraStriping || settings?.tableStyle === 'zebra');
  const zebraColor = '#edf2f7';
  const printExactCss = '-webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;';
  let cbcRowCounter = 0;
  let diffRowCounter = 0;

  const effectivePatient = patient || sample?.patient;
  const cbcRangeMode = settings?.cbcRangeMode === 'GENERAL' ? 'GENERAL' : 'DEMOGRAPHIC';
  const patientRanges = getPatientCbcDemographicRanges(
    effectivePatient,
    settings?.cbcDemographicMatrix,
    cbcRangeMode,
    sample?.createdAt
  );
  const demographicBracket = patientRanges.bracket;
  const deviceConfigKey = resolveDeviceConfigKey(layout, settings);
  const customDeviceMap: Record<
    string,
    { name?: string; label?: string; unit?: string; refMin?: number; refMax?: number }
  > =
    (settings?.cbcConfig?.customProfilesByDevice?.[deviceConfigKey] &&
      typeof settings.cbcConfig.customProfilesByDevice[deviceConfigKey] === 'object'
      ? settings.cbcConfig.customProfilesByDevice[deviceConfigKey]
      : {}) as Record<string, { name?: string; label?: string; unit?: string; refMin?: number; refMax?: number }>;
  const activeFieldKeysRaw = settings?.cbcConfig?.activeFieldsByDevice?.[deviceConfigKey];
  const activeFieldSet: Set<string> | null =
    Array.isArray(activeFieldKeysRaw) && activeFieldKeysRaw.length > 0
      ? new Set(activeFieldKeysRaw.map((k: any) => String(k)))
      : null;

  const isFieldVisible = (key: string): boolean => !activeFieldSet || activeFieldSet.has(key);
  const fieldLabel = (key: string, defaultLabel: string): string => {
    const ov = customDeviceMap[key];
    const custom = ov?.name || ov?.label;
    return typeof custom === 'string' && custom.trim() ? custom.trim() : defaultLabel;
  };
  const fieldUnit = (key: string, defaultUnit: string): string => {
    const ov = customDeviceMap[key];
    return typeof ov?.unit === 'string' && ov.unit.trim() ? ov.unit.trim() : defaultUnit;
  };
  const formatBoundCompact = (val: number): string =>
    val % 1 === 0 ? String(Math.round(val)) : String(Number(val.toFixed(3)));
  const getEffectiveParamRange = (
    key: string,
    defMin: number,
    defMax: number,
    defFmt?: string
  ): { min: number; max: number; formatted: string } => {
    const customBracketEntry = settings?.cbcDemographicMatrix?.[patientRanges.bracketId]?.[key];
    const hasMatrixCustom =
      customBracketEntry &&
      (typeof customBracketEntry.min === 'number' || typeof customBracketEntry.max === 'number');
    const devOv = customDeviceMap[key];
    const hasDevMin = typeof devOv?.refMin === 'number' && Number.isFinite(devOv.refMin);
    const hasDevMax = typeof devOv?.refMax === 'number' && Number.isFinite(devOv.refMax);
    const dem = patientRanges.getRange(key);
    const demValid = !(dem.min === 0 && dem.max === 0 && (defMin > 0 || defMax > 0));
    const useDeviceOverride =
      (hasDevMin || hasDevMax) && (!hasMatrixCustom && (cbcRangeMode === 'GENERAL' || !demValid));
    const min = useDeviceOverride && hasDevMin ? devOv!.refMin! : demValid && dem.min != null ? dem.min : defMin;
    const max = useDeviceOverride && hasDevMax ? devOv!.refMax! : demValid && dem.max != null ? dem.max : defMax;
    const formatted =
      useDeviceOverride
        ? `${formatBoundCompact(min)} - ${formatBoundCompact(max)}`
        : demValid && dem.formatted
          ? dem.formatted
          : defFmt || `${formatBoundCompact(min)} - ${formatBoundCompact(max)}`;
    return { min, max, formatted };
  };

  const rbcR = getEffectiveParamRange('rbc', isFemale ? 4.0 : 4.5, isFemale ? 5.2 : 5.9, isFemale ? '4.00 - 5.20' : '4.50 - 5.90');
  const rbcRef = rbcR.formatted;
  const rbcLow = rbcR.min;
  const rbcHigh = rbcR.max;

  const hgbR = getEffectiveParamRange('hgb', isFemale ? 12.0 : 13.0, isFemale ? 15.5 : 17.5, isFemale ? '12.0 - 15.5' : '13.0 - 17.5');
  const hgbRef = hgbR.formatted;
  const hgbLow = hgbR.min;
  const hgbHigh = hgbR.max;

  const hctR = getEffectiveParamRange('hct', isFemale ? 36.0 : 40.0, isFemale ? 48.0 : 52.0, isFemale ? '36.0 - 48.0' : '40.0 - 52.0');
  const hctRef = hctR.formatted;
  const hctLow = hctR.min;
  const hctHigh = hctR.max;

  const wbcR = getEffectiveParamRange('wbc', 4.0, 11.0, '4.0 - 11.0');
  const wbcRef = wbcR.formatted;
  const wbcLow = wbcR.min;
  const wbcHigh = wbcR.max;

  const mcvR = getEffectiveParamRange('mcv', 80.0, 100.0, '80.0 - 100.0');
  const mcvRef = mcvR.formatted;
  const mcvLow = mcvR.min;
  const mcvHigh = mcvR.max;

  const mchR = getEffectiveParamRange('mch', 27.0, 34.0, '27.0 - 34.0');
  const mchRef = mchR.formatted;
  const mchLow = mchR.min;
  const mchHigh = mchR.max;

  const mchcR = getEffectiveParamRange('mchc', 32.0, 36.0, '32.0 - 36.0');
  const mchcRef = mchcR.formatted;
  const mchcLow = mchcR.min;
  const mchcHigh = mchcR.max;

  const rdwR = getEffectiveParamRange('rdw', 11.5, 15.0, '11.5 - 15.0');
  const rdwRef = rdwR.formatted;
  const rdwLow = rdwR.min;
  const rdwHigh = rdwR.max;

  const pltR = getEffectiveParamRange('plt', 150.0, 450.0, '150 - 450');
  const pltRef = pltR.formatted;
  const pltLow = pltR.min;
  const pltHigh = pltR.max;

  const mpvR = getEffectiveParamRange('mpv', 7.0, 11.5, '7.0 - 11.5');
  const mpvRef = mpvR.formatted;
  const mpvLow = mpvR.min;
  const mpvHigh = mpvR.max;

  const pdwR = getEffectiveParamRange('pdw', 9.0, 17.0, '9.0 - 17.0');
  const pdwRef = pdwR.formatted;
  const pdwLow = pdwR.min;
  const pdwHigh = pdwR.max;

  const pctR = getEffectiveParamRange('pct', 0.15, 0.40, '0.15 - 0.40');
  const pctRef = pctR.formatted;
  const pctLow = pctR.min;
  const pctHigh = pctR.max;

  const resolveExtRange = (keys: string[], defMin: number, defMax: number, defFmt: string) => {
    for (const k of keys) {
      const devOv = customDeviceMap[k];
      if (devOv && (typeof devOv.refMin === 'number' || typeof devOv.refMax === 'number')) {
        const low = typeof devOv.refMin === 'number' && Number.isFinite(devOv.refMin) ? devOv.refMin : defMin;
        const high = typeof devOv.refMax === 'number' && Number.isFinite(devOv.refMax) ? devOv.refMax : defMax;
        return { min: low, max: high, formatted: `${formatBoundCompact(low)} - ${formatBoundCompact(high)}` };
      }
      const r = patientRanges?.getRange ? patientRanges.getRange(k as any) : null;
      if (r && (r.min != null || r.max != null)) {
        if (r.min === 0 && r.max === 0 && (defMin > 0 || defMax > 0)) {
          // Uninitialized 0-0 range, continue to next key or fallback
        } else {
          const low = r.min ?? defMin;
          const high = r.max ?? defMax;
          return { min: low, max: high, formatted: r.formatted || `${low} - ${high}` };
        }
      }
      const direct = (patientRanges as any)?.[k];
      if (direct && (direct.min != null || direct.max != null || direct.low != null || direct.high != null)) {
        const low = direct.min ?? direct.low ?? defMin;
        const high = direct.max ?? direct.high ?? defMax;
        if (!(low === 0 && high === 0 && (defMin > 0 || defMax > 0))) {
          return { min: low, max: high, formatted: direct.formatted || `${low} - ${high}` };
        }
      }
    }
    return { min: defMin, max: defMax, formatted: defFmt };
  };

  const rdwSdR = resolveExtRange(['rdwSd', 'RDW-SD', 'rdwa', 'RDWa'], 35.0, 56.0, '35.0 - 56.0');
  const pdwSdR = resolveExtRange(['pdwSd', 'PDW-SD', 'pdwa', 'PDWa'], 9.0, 17.0, '9.0 - 17.0');
  const plcrR = resolveExtRange(['plcr', 'P-LCR', 'PLCR'], 13.0, 43.0, '13.0 - 43.0');
  const plcrMindrayR = resolveExtRange(['plcr', 'P-LCR', 'PLCR'], 11.0, 45.0, '11.0 - 45.0');
  const plccR = resolveExtRange(['plcc', 'P-LCC', 'PLCC'], 30, 90, '30 - 90');
  const swelabRdwSdR = resolveExtRange(['rdwSd', 'RDW-SD', 'rdwa', 'RDWa'], 35.0, 56.0, '35.0 - 56.0');
  const swelabPctR = { min: pctLow, max: pctHigh, formatted: pctRef };
  const swelabPdwSdR = resolveExtRange(['pdwSd', 'PDW-SD', 'pdwa', 'PDWa'], 9.0, 17.0, '9.0 - 17.0');
  const swelabPlcrR = resolveExtRange(['plcr', 'P-LCR', 'PLCR'], 11.0, 45.0, '11.0 - 45.0');
  const swelabPlccR = resolveExtRange(['plcc', 'P-LCC', 'PLCC'], 30, 90, '30 - 90');

  const graPctR = patientRanges.getRange('graPct');
  const graAbsR = patientRanges.getRange('graAbs');
  const lymPctR = patientRanges.getRange('lymPct');
  const lymAbsR = patientRanges.getRange('lymAbs');
  const midPctR = patientRanges.getRange('midPct');
  const midAbsR = patientRanges.getRange('midAbs');

  const neutR = patientRanges.getRange('neutrophils');
  const neutAbsR = patientRanges.getRange('neutrophilsAbs');
  const lymphR = patientRanges.getRange('lymphocytes');
  const lymphAbsR = patientRanges.getRange('lymphocytesAbs');
  const monoR = patientRanges.getRange('monocytes');
  const monoAbsR = patientRanges.getRange('monocytesAbs');
  const eosR = patientRanges.getRange('eosinophils');
  const eosAbsR = patientRanges.getRange('eosinophilsAbs');
  const basoR = patientRanges.getRange('basophils');
  const basoAbsR = patientRanges.getRange('basophilsAbs');

  const wbcNum = parseFloat(parsed.wbc) || 0;
  const mentzerHtml = buildMentzerHtml(parsed, specialFormFontSize);

  // Determine if sections contain active entered data
  const hasWbc = Boolean(
    (parsed.wbc && parsed.wbc !== '-') ||
    (parsed.graPct && parsed.graPct !== '-') ||
    (parsed.lymPct && parsed.lymPct !== '-') ||
    (parsed.midPct && parsed.midPct !== '-') ||
    (parsed.neutrophils && parsed.neutrophils !== '-')
  );
  const hasRbc = Boolean(
    (parsed.rbc && parsed.rbc !== '-') ||
    (parsed.hgb && parsed.hgb !== '-') ||
    (parsed.hct && parsed.hct !== '-') ||
    (parsed.mcv && parsed.mcv !== '-') ||
    (parsed.mch && parsed.mch !== '-') ||
    (parsed.mchc && parsed.mchc !== '-') ||
    (parsed.rdw && parsed.rdw !== '-')
  );
  const hasPlt = Boolean(
    (parsed.plt && parsed.plt !== '-') ||
    (parsed.mpv && parsed.mpv !== '-') ||
    (parsed.pdw && parsed.pdw !== '-') ||
    (parsed.pct && parsed.pct !== '-')
  );

  const renderCbcRow = (name: string, val: string, unit: string, ref: string, _low: number, _high: number, priorVal?: string) => {
    const idx = cbcRowCounter++;
    const rowBg = isZebra && idx % 2 === 1 ? zebraColor : 'transparent';
    const hasVal = val && val !== '-';
    const hasPrior = priorVal && priorVal !== '-';
    const evalResult = hasVal ? classifyResultRange(val, { low: _low, high: _high }) : null;
    const isAbnormal = evalResult?.isAbnormal || false;
    const rowColor = isAbnormal ? evalResult!.color : textColor;
    const arrowHtml = isAbnormal
      ? ` <strong style="color: ${evalResult!.color}; font-weight: 900; margin-left: 4px; font-family: Arial, sans-serif;">${evalResult!.arrow}</strong>`
      : '';

    let priorHtml = '-';
    if (hasPrior) {
      const priorEval = classifyResultRange(priorVal!, { low: _low, high: _high });
      const priorColor = priorEval.isAbnormal ? priorEval.color : '#475569';
      const priorArrow = priorEval.isAbnormal
        ? ` <strong style="color: ${priorEval.color}; font-weight: 900; margin-left: 2px; font-family: Arial, sans-serif;">${priorEval.arrow}</strong>`
        : '';
      priorHtml = `<span style="color: ${priorColor}; font-weight: ${priorEval.isAbnormal ? 800 : 600};">${escapeHtml(priorVal!)}${priorArrow}</span>`;
    }

    return `
      <tr style="background-color: ${rowBg}; ${printExactCss} border-bottom: 1px solid #f1f5f9; page-break-inside: avoid; font-size: ${specialFormFontSize}px;">
        <td style="padding: ${customCellPadding}; font-weight: 700; color: #1e293b; text-align: left;">${escapeHtml(name)}</td>
        <td style="padding: ${customCellPadding}; font-weight: ${isAbnormal ? 900 : 800}; color: ${rowColor}; text-align: left;">
          ${hasVal ? `${escapeHtml(val)}${arrowHtml}` : '<span style="color:#94a3b8;">Pending</span>'}
        </td>
        ${priorCbcParsed ? `
          <td style="padding: ${customCellPadding}; font-weight: 700; color: #475569; text-align: left;">
            ${priorHtml}
          </td>
        ` : ''}
        <td style="padding: ${customCellPadding}; color: #64748b; font-weight: 600; text-align: left;">${escapeHtml(unit)}</td>
        <td style="padding: ${customCellPadding}; color: #334155; font-weight: 600; text-align: left;"><span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">${escapeHtml(ref)}</span></td>
      </tr>`;
  };

  const renderDiffRow = (name: string, pctStr: string, refPct: string, _low: number, _high: number, wbcVal: number, priorPct?: string, explicitAbs?: string) => {
    const idx = diffRowCounter++;
    const rowBg = isZebra && idx % 2 === 1 ? zebraColor : 'transparent';
    const num = parseFloat(pctStr);
    const hasVal = pctStr && pctStr !== '-';
    const evalResult = hasVal ? classifyResultRange(pctStr, { low: _low, high: _high }) : null;
    const isAbnormal = evalResult?.isAbnormal || false;
    const diffColor = isAbnormal ? evalResult!.color : textColor;
    const arrowHtml = isAbnormal
      ? ` <strong style="color: ${evalResult!.color}; font-weight: 900; margin-left: 4px; font-family: Arial, sans-serif;">${evalResult!.arrow}</strong>`
      : '';

    const absVal = explicitAbs && explicitAbs !== '-'
      ? explicitAbs
      : hasVal && !isNaN(num) && wbcVal > 0
        ? ((wbcVal * num) / 100).toFixed(2)
        : '-';
    const hasPrior = priorPct && priorPct !== '-';
    let priorHtml = '-';
    if (hasPrior) {
      const priorEval = classifyResultRange(priorPct!, { low: _low, high: _high });
      const priorColor = priorEval.isAbnormal ? priorEval.color : '#475569';
      const priorArrow = priorEval.isAbnormal
        ? ` <strong style="color: ${priorEval.color}; font-weight: 900; margin-left: 2px; font-family: Arial, sans-serif;">${priorEval.arrow}</strong>`
        : '';
      priorHtml = `<span style="color: ${priorColor}; font-weight: ${priorEval.isAbnormal ? 800 : 600};">${escapeHtml(priorPct!)} %${priorArrow}</span>`;
    }

    return `
      <tr style="background-color: ${rowBg}; ${printExactCss} border-bottom: 1px solid #f1f5f9; page-break-inside: avoid; font-size: ${specialFormFontSize}px;">
        <td style="padding: ${customCellPadding}; font-weight: 700; color: #1e293b; text-align: left;">${escapeHtml(name)}</td>
        <td style="padding: ${customCellPadding}; font-weight: ${isAbnormal ? 900 : 800}; color: ${diffColor}; text-align: left;">
          ${hasVal ? `${escapeHtml(pctStr)} %${arrowHtml}` : '<span style="color:#94a3b8;">Pending</span>'}
        </td>
        ${priorCbcParsed ? `
          <td style="padding: ${customCellPadding}; font-weight: 700; color: #475569; text-align: left;">
            ${priorHtml}
          </td>
        ` : ''}
        <td style="padding: ${customCellPadding}; font-weight: 700; color: ${headerBgColor}; text-align: left;">
          ${absVal !== '-' ? `${escapeHtml(absVal)} <span style="font-size: ${Math.max(9, specialFormFontSize - 2.5)}px; color: #64748b; font-weight: 600;">10^3/uL</span>` : '-'}
        </td>
        <td style="padding: ${customCellPadding}; color: #334155; font-weight: 600; text-align: left;"><span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;">${escapeHtml(refPct)}</span></td>
      </tr>`;
  };

  // =========================================================================
  // 1. SWELAB_3PART / ANALYZER_3PART_HISTOGRAM (Exact Match to Swelab Paper)
  // =========================================================================
  if (layout === 'SWELAB_3PART' || layout === 'ANALYZER_3PART_HISTOGRAM') {
    let swelabRowIdx = 0;
    const renderSwelabRow = (name: string, val: string, unit: string, low: number, high: number, isResearch = false, explicitRef?: string) => {
      const idx = swelabRowIdx++;
      const rowBg = isZebra && idx % 2 === 1 ? zebraColor : 'transparent';
      const f = evalFlag(val, low, high);
      const arrow = f.isHigh
        ? '<span style="color:#dc2626; font-weight:900; margin-left:3px;">&#9650;</span>'
        : f.isLow
        ? '<span style="color:#2563eb; font-weight:900; margin-left:3px;">&#9660;</span>'
        : '';
      const nameDisplay = isResearch ? `${name}*` : name;
      const rangeText = explicitRef || `${low.toFixed(low % 1 === 0 ? 0 : 1)} : ${high.toFixed(high % 1 === 0 ? 0 : 1)}`;
      const swelabCellPad = scaleCbcPad(2, 6);
      return `
        <tr style="background-color: ${rowBg}; ${printExactCss} border-bottom: 1px dashed #e2e8f0; font-size: ${specialFormFontSize}px;${cbcRowLhCss} font-family: 'Consolas', 'Courier New', monospace;">
          <td style="padding: ${swelabCellPad}; font-weight: 800; color: #0f172a; width: 25%;">${escapeHtml(nameDisplay)}</td>
          <td style="padding: ${swelabCellPad}; font-weight: 900; color: #0f172a; width: 25%;">
            ${f.hasVal ? `${escapeHtml(val)} ${arrow}` : '<span style="color:#94a3b8;">-</span>'}
          </td>
          <td style="padding: ${swelabCellPad}; color: #475569; font-weight: 600; font-size: ${Math.max(9.5, specialFormFontSize - 1.5)}px; width: 22%;">${escapeHtml(unit)}</td>
          <td style="padding: ${swelabCellPad}; color: #334155; font-weight: 700; text-align: right; width: 28%;"><span dir="ltr" style="unicode-bidi:isolate;">${escapeHtml(rangeText)}</span></td>
        </tr>
      `;
    };

    const renderSwelabCurveSvg = (type: 'WBC' | 'RBC' | 'PLT', width = 260, height = 88): string => {
      const channelKey = type.toLowerCase() as 'wbc' | 'rbc' | 'plt';
      const attachedCurve = attachedHistograms?.[channelKey];
      if (attachedCurve && attachedCurve.length >= 4) {
        return renderCbcHistogramsSvg(
          { [channelKey]: attachedCurve } as CbcHistogramData,
          { width, height, compact: true, isA5 }
        );
      }
      // AUD-38: Never fabricate synthetic normal curves when no real analyzer histogram exists
      return '';
    };

    const seqVal = (cbc as any).deviceSeq || sample?.sampleNumber || '238';
    const effectiveSwelabDateInput = displayReportDate || sample?.createdAt;
    const sampleDate = effectiveSwelabDateInput ? new Date(effectiveSwelabDateInput) : new Date();
    const isValidDate = !isNaN(sampleDate.getTime());
    const dateFormatted = isValidDate
      ? `${sampleDate.getFullYear()}-${String(sampleDate.getMonth() + 1).padStart(2, '0')}-${String(sampleDate.getDate()).padStart(2, '0')}`
      : '-';
    const timeFormatted = isValidDate
      ? sampleDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      : '-';

    const swelabWbcSvg = hasWbc ? renderSwelabCurveSvg('WBC', 250, 86) : '';
    const swelabRbcSvg = hasRbc ? renderSwelabCurveSvg('RBC', 250, 86) : '';
    const swelabPltSvg = hasPlt ? renderSwelabCurveSvg('PLT', 250, 86) : '';

    return `
      <div style="border: 2px solid #0f172a; border-radius: 8px; overflow: hidden; margin-bottom: 4px; background: #ffffff; font-family: 'Consolas', 'Courier New', monospace;" dir="ltr">
        <div style="background: ${headerBgColor || '#0f172a'}; color: #ffffff; padding: 6px 12px; display: flex; justify-content: space-between; align-items: center; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
          <span style="font-weight: 900; font-size: ${specialFormFontSize + 0.5}px; letter-spacing: 0.4px;">SWELAB ALFA / LUMI 3-PART HEMATOLOGY ANALYZER REPORT</span>
          <span style="font-size: 9.5px; background: rgba(255,255,255,0.18); padding: 2px 8px; border-radius: 4px; font-family: monospace;">Boule Diagnostics Format</span>
        </div>

        <!-- Analyzer Header Metadata (Matching Swelab Slip) -->
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px 12px; padding: 6px 12px; background: #f8fafc; border-bottom: 1.5px solid #cbd5e1; font-size: 11px;">
          <div><strong style="color:#64748b;">ID 1:</strong> <span style="color:#0f172a; font-weight:800;">${escapeHtml(sample?.barcode || sample?.sampleNumber || '1')}</span></div>
          <div><strong style="color:#64748b;">Seq:</strong> <span style="color:#0f172a; font-weight:800;">${escapeHtml(String(seqVal))}</span></div>
          <div><strong style="color:#64748b;">Date:</strong> <span style="color:#0f172a; font-weight:800;">${dateFormatted}</span></div>
          <div><strong style="color:#64748b;">Time:</strong> <span style="color:#0f172a; font-weight:800;">${timeFormatted}</span></div>
          <div><strong style="color:#64748b;">Prof:</strong> <span style="color:#0f172a; font-weight:800;">Blood</span></div>
          <div><strong style="color:#64748b;">Asp.:</strong> <span style="color:#0f172a; font-weight:800;">Micropipette</span></div>
          <div><strong style="color:#64748b;">Oper.:</strong> <span style="color:#0f172a; font-weight:800;">${escapeHtml(settings?.labTechnicianName || 'Tech')}</span></div>
          <div><strong style="color:#64748b;">Notes:</strong> <span style="color:#0f172a; font-weight:800;">-</span></div>
        </div>

        <div style="padding: 8px 12px; display: flex; flex-direction: column; gap: 8px;" dir="ltr">
          ${hasWbc ? `
          <!-- 1. WBC Section with Horizontal Alignment to Histogram -->
          <div style="display: grid; grid-template-columns: ${swelabWbcSvg ? '1.35fr 1fr' : '1fr'}; gap: 12px; align-items: center; ${hasRbc || hasPlt ? 'border-bottom: 1px dashed #cbd5e1; padding-bottom: 6px;' : ''}">
            <div>
              <table style="width: 100%; border-collapse: collapse;">
                <thead>
                  <tr style="border-bottom: 1.5px solid #0f172a; font-size: 10px; color: #64748b; font-weight: 800;">
                    <th style="text-align:left; padding: 2px 6px;">Test</th>
                    <th style="text-align:left; padding: 2px 6px;">Result</th>
                    <th style="text-align:left; padding: 2px 6px;">Unit</th>
                    <th style="text-align:right; padding: 2px 6px;">Ranges</th>
                  </tr>
                </thead>
                <tbody>
                  ${isFieldVisible('wbc') ? renderSwelabRow(fieldLabel('wbc', 'WBC'), parsed.wbc, fieldUnit('wbc', '10^9/l'), wbcLow, wbcHigh, false, wbcRef) : ''}
                  ${isFieldVisible('graPct') ? renderSwelabRow(fieldLabel('graPct', 'GRA%'), parsed.graPct, fieldUnit('graPct', '%'), graPctR.min ?? 35.0, graPctR.max ?? 80.0, false, graPctR.formatted) : ''}
                  ${isFieldVisible('graAbs') ? renderSwelabRow(fieldLabel('graAbs', 'GRA'), parsed.graAbs, fieldUnit('graAbs', '10^9/l'), graAbsR.min ?? 1.2, graAbsR.max ?? 8.0, false, graAbsR.formatted) : ''}
                  ${isFieldVisible('lymPct') ? renderSwelabRow(fieldLabel('lymPct', 'LYM%'), parsed.lymPct, fieldUnit('lymPct', '%'), lymPctR.min ?? 15.0, lymPctR.max ?? 50.0, false, lymPctR.formatted) : ''}
                  ${isFieldVisible('lymAbs') ? renderSwelabRow(fieldLabel('lymAbs', 'LYM'), parsed.lymAbs, fieldUnit('lymAbs', '10^9/l'), lymAbsR.min ?? 0.9, lymAbsR.max ?? 5.0, false, lymAbsR.formatted) : ''}
                  ${isFieldVisible('midPct') ? renderSwelabRow(fieldLabel('midPct', 'MID%'), parsed.midPct, fieldUnit('midPct', '%'), midPctR.min ?? 2.0, midPctR.max ?? 15.0, false, midPctR.formatted) : ''}
                  ${isFieldVisible('midAbs') ? renderSwelabRow(fieldLabel('midAbs', 'MID'), parsed.midAbs, fieldUnit('midAbs', '10^9/l'), midAbsR.min ?? 0.1, midAbsR.max ?? 1.5, false, midAbsR.formatted) : ''}
                </tbody>
              </table>
            </div>
            ${swelabWbcSvg ? `<div style="display: flex; justify-content: center;">${swelabWbcSvg}</div>` : ''}
          </div>
          ` : ''}

          ${hasRbc ? `
          <!-- 2. RBC Section with Horizontal Alignment to Histogram -->
          <div style="display: grid; grid-template-columns: ${swelabRbcSvg ? '1.35fr 1fr' : '1fr'}; gap: 12px; align-items: center; ${hasPlt ? 'border-bottom: 1px dashed #cbd5e1; padding-bottom: 6px;' : ''}">
            <div>
              <table style="width: 100%; border-collapse: collapse;">
                <thead>
                  <tr style="border-bottom: 1.5px solid #0f172a; font-size: 10px; color: #64748b; font-weight: 800;">
                    <th style="text-align:left; padding: 2px 6px;">Test</th>
                    <th style="text-align:left; padding: 2px 6px;">Result</th>
                    <th style="text-align:left; padding: 2px 6px;">Unit</th>
                    <th style="text-align:right; padding: 2px 6px;">Ranges</th>
                  </tr>
                </thead>
                <tbody>
                  ${isFieldVisible('rbc') ? renderSwelabRow(fieldLabel('rbc', 'RBC'), parsed.rbc, fieldUnit('rbc', '10^12/l'), rbcLow, rbcHigh, false, rbcRef) : ''}
                  ${isFieldVisible('hgb') ? renderSwelabRow(fieldLabel('hgb', 'HGB'), parsed.hgb, fieldUnit('hgb', 'g/dl'), hgbLow, hgbHigh, false, hgbRef) : ''}
                  ${isFieldVisible('hct') ? renderSwelabRow(fieldLabel('hct', 'HCT'), parsed.hct, fieldUnit('hct', '%'), hctLow, hctHigh, false, hctRef) : ''}
                  ${isFieldVisible('mcv') ? renderSwelabRow(fieldLabel('mcv', 'MCV'), parsed.mcv, fieldUnit('mcv', 'fl'), mcvLow, mcvHigh, false, mcvRef) : ''}
                  ${isFieldVisible('mch') ? renderSwelabRow(fieldLabel('mch', 'MCH'), parsed.mch, fieldUnit('mch', 'pg'), mchLow, mchHigh, false, mchRef) : ''}
                  ${isFieldVisible('mchc') ? renderSwelabRow(fieldLabel('mchc', 'MCHC'), parsed.mchc, fieldUnit('mchc', 'g/dl'), mchcLow, mchcHigh, false, mchcRef) : ''}
                  ${isFieldVisible('rdw') ? renderSwelabRow(fieldLabel('rdw', 'RDW%'), parsed.rdw, fieldUnit('rdw', '%'), rdwLow, rdwHigh, false, rdwRef) : ''}
                  ${isFieldVisible('rdwSd') && parsed.rdwSd && parsed.rdwSd !== '-' ? renderSwelabRow(fieldLabel('rdwSd', 'RDWa'), parsed.rdwSd, fieldUnit('rdwSd', 'fl'), swelabRdwSdR.min, swelabRdwSdR.max, true, swelabRdwSdR.formatted) : ''}
                </tbody>
              </table>
            </div>
            ${swelabRbcSvg ? `<div style="display: flex; justify-content: center;">${swelabRbcSvg}</div>` : ''}
          </div>
          ` : ''}

          ${hasPlt ? `
          <!-- 3. PLT Section with Horizontal Alignment to Histogram -->
          <div style="display: grid; grid-template-columns: ${swelabPltSvg ? '1.35fr 1fr' : '1fr'}; gap: 12px; align-items: center;">
            <div>
              <table style="width: 100%; border-collapse: collapse;">
                <thead>
                  <tr style="border-bottom: 1.5px solid #0f172a; font-size: 10px; color: #64748b; font-weight: 800;">
                    <th style="text-align:left; padding: 2px 6px;">Test</th>
                    <th style="text-align:left; padding: 2px 6px;">Result</th>
                    <th style="text-align:left; padding: 2px 6px;">Unit</th>
                    <th style="text-align:right; padding: 2px 6px;">Ranges</th>
                  </tr>
                </thead>
                <tbody>
                  ${isFieldVisible('plt') ? renderSwelabRow(fieldLabel('plt', 'PLT'), parsed.plt, fieldUnit('plt', '10^9/l'), pltLow, pltHigh, false, pltRef) : ''}
                  ${isFieldVisible('mpv') ? renderSwelabRow(fieldLabel('mpv', 'MPV'), parsed.mpv, fieldUnit('mpv', 'fl'), mpvLow, mpvHigh, false, mpvRef) : ''}
                  ${isFieldVisible('pct') && parsed.pct && parsed.pct !== '-' ? renderSwelabRow(fieldLabel('pct', 'PCT'), parsed.pct, fieldUnit('pct', '%'), swelabPctR.min, swelabPctR.max, true, swelabPctR.formatted) : ''}
                  ${isFieldVisible('pdw') && parsed.pdw && parsed.pdw !== '-' ? renderSwelabRow(fieldLabel('pdw', 'PDW%'), parsed.pdw, fieldUnit('pdw', '%'), pdwLow, pdwHigh, true, pdwRef) : ''}
                  ${isFieldVisible('pdwSd') && parsed.pdwSd && parsed.pdwSd !== '-' ? renderSwelabRow(fieldLabel('pdwSd', 'PDWa'), parsed.pdwSd, fieldUnit('pdwSd', 'fl'), swelabPdwSdR.min, swelabPdwSdR.max, true, swelabPdwSdR.formatted) : ''}
                  ${isFieldVisible('plcr') && parsed.plcr && parsed.plcr !== '-' ? renderSwelabRow(fieldLabel('plcr', 'P-LCR'), parsed.plcr, fieldUnit('plcr', '%'), swelabPlcrR.min, swelabPlcrR.max, true, swelabPlcrR.formatted) : ''}
                  ${isFieldVisible('plcc') && parsed.plcc && parsed.plcc !== '-' ? renderSwelabRow(fieldLabel('plcc', 'P-LCC'), parsed.plcc, fieldUnit('plcc', '10^9/l'), swelabPlccR.min, swelabPlccR.max, true, swelabPlccR.formatted) : ''}
                </tbody>
              </table>
            </div>
            ${swelabPltSvg ? `<div style="display: flex; justify-content: center;">${swelabPltSvg}</div>` : ''}
          </div>
          ` : ''}
        </div>

        <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 5px 12px; font-size: 10px; color: #475569; display: flex; justify-content: space-between;">
          <span><strong>Flags:</strong> <strong style="color:#dc2626;">▲ High</strong> &bull; <strong style="color:#2563eb;">▼ Low</strong> &bull; <strong>*</strong> Research parameter</span>
          <span><strong>Swelab / Boule Diagnostics Compatible</strong></span>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 2. MINDRAY_3PART (Standard Mindray BC-3000 Plus / BC-20s / BC-30s)
  // =========================================================================
  if (layout === 'MINDRAY_3PART') {
    let mindrayRowIdx = 0;
    const renderMindrayRow = (param: string, val: string, unit: string, low: number, high: number, sectionBg = 'transparent') => {
      const idx = mindrayRowIdx++;
      const rowBg = isZebra ? (idx % 2 === 1 ? zebraColor : 'transparent') : sectionBg;
      const f = evalFlag(val, low, high);
      const flagStr = f.isHigh ? '<span style="color:#dc2626; font-weight:900;">H</span>' : f.isLow ? '<span style="color:#2563eb; font-weight:900;">L</span>' : '';
      const m3Pad = scaleCbcPad(1.8, 6);
      const m3FlagPad = scaleCbcPad(1.8, 4);
      return `
        <tr style="background-color: ${rowBg}; ${printExactCss} border-bottom: 1px solid #f1f5f9; font-size: ${specialFormFontSize}px;${cbcRowLhCss} font-family: 'Consolas', 'Segoe UI', monospace;">
          <td style="padding: ${m3Pad}; font-weight: 700; color: #0f172a;">${escapeHtml(param)}</td>
          <td style="padding: ${m3Pad}; text-align: right; font-weight: 800; color: #0f172a;">${f.hasVal ? escapeHtml(val) : '-'}</td>
          <td style="padding: ${m3FlagPad}; text-align: center; width: 28px;">${flagStr}</td>
          <td style="padding: ${m3Pad}; color: #64748b; font-size: 10.5px;">${escapeHtml(unit)}</td>
          <td style="padding: ${m3Pad}; text-align: right; color: #334155; font-size: 10.5px;"><span dir="ltr" style="unicode-bidi:isolate;">${escapeHtml(`${low} - ${high}`)}</span></td>
        </tr>
      `;
    };

    const m3HistHtml = [
      hasWbc ? generateHistogramSvg('WBC', (cbc as any).wbcCurve, 250, 80) : '',
      hasRbc ? generateHistogramSvg('RBC', (cbc as any).rbcCurve, 250, 80) : '',
      hasPlt ? generateHistogramSvg('PLT', (cbc as any).pltCurve, 250, 80) : '',
      mentzerHtml,
    ]
      .filter(Boolean)
      .join('');

    return `
      <div style="border: 2px solid #0284c7; border-radius: 8px; overflow: hidden; margin-bottom: 4px; background: #ffffff;" dir="ltr">
        <div style="background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%); color: #ffffff; padding: 6px 12px; display: flex; justify-content: space-between; align-items: center;">
          <span style="font-weight: 900; font-size: ${specialFormFontSize + 0.5}px;">MINDRAY AUTO HEMATOLOGY ANALYZER REPORT (BC-30 / BC-30S / BC-20S)</span>
          <span style="font-size: 9.5px; background: rgba(0,0,0,0.2); padding: 2px 8px; border-radius: 4px; font-family: monospace;">Mindray 3-Part (21 Params)</span>
        </div>

        <div style="display: grid; grid-template-columns: ${m3HistHtml ? '1.4fr 1fr' : '1fr'}; gap: 12px; padding: 8px 12px;">
          <div>
            <table style="width: 100%; border-collapse: collapse;">
              <thead>
                <tr style="background: #e0f2fe; color: #0369a1; font-size: 10px; font-weight: 800; border-bottom: 1px solid #bae6fd;">
                  <th style="padding: 3px 6px; text-align: left;">Parameter</th>
                  <th style="padding: 3px 6px; text-align: right;">Result</th>
                  <th style="padding: 3px 4px; text-align: center;">Flag</th>
                  <th style="padding: 3px 6px; text-align: left;">Unit</th>
                  <th style="padding: 3px 6px; text-align: right;">Ref. Range</th>
                </tr>
              </thead>
              <tbody>
                ${hasWbc ? `
                ${isFieldVisible('wbc') ? renderMindrayRow(fieldLabel('wbc', 'WBC'), parsed.wbc, fieldUnit('wbc', '10^9/L'), wbcLow, wbcHigh) : ''}
                ${isFieldVisible('lymAbs') ? renderMindrayRow(fieldLabel('lymAbs', 'Lymph#'), parsed.lymAbs, fieldUnit('lymAbs', '10^9/L'), lymAbsR.min ?? 0.8, lymAbsR.max ?? 4.0) : ''}
                ${isFieldVisible('midAbs') ? renderMindrayRow(fieldLabel('midAbs', 'Mid#'), parsed.midAbs, fieldUnit('midAbs', '10^9/L'), midAbsR.min ?? 0.1, midAbsR.max ?? 1.5) : ''}
                ${isFieldVisible('graAbs') ? renderMindrayRow(fieldLabel('graAbs', 'Gran#'), parsed.graAbs, fieldUnit('graAbs', '10^9/L'), graAbsR.min ?? 2.0, graAbsR.max ?? 7.0) : ''}
                ${isFieldVisible('lymPct') ? renderMindrayRow(fieldLabel('lymPct', 'Lymph%'), parsed.lymPct, fieldUnit('lymPct', '%'), lymPctR.min ?? 20.0, lymPctR.max ?? 40.0) : ''}
                ${isFieldVisible('midPct') ? renderMindrayRow(fieldLabel('midPct', 'Mid%'), parsed.midPct, fieldUnit('midPct', '%'), midPctR.min ?? 3.0, midPctR.max ?? 15.0) : ''}
                ${isFieldVisible('graPct') ? renderMindrayRow(fieldLabel('graPct', 'Gran%'), parsed.graPct, fieldUnit('graPct', '%'), graPctR.min ?? 50.0, graPctR.max ?? 70.0) : ''}
                ` : ''}
                ${hasRbc ? `
                ${isFieldVisible('rbc') ? renderMindrayRow(fieldLabel('rbc', 'RBC'), parsed.rbc, fieldUnit('rbc', '10^12/L'), rbcLow, rbcHigh, '#f8fafc') : ''}
                ${isFieldVisible('hgb') ? renderMindrayRow(fieldLabel('hgb', 'HGB'), parsed.hgb, fieldUnit('hgb', 'g/dL'), hgbLow, hgbHigh, '#f8fafc') : ''}
                ${isFieldVisible('hct') ? renderMindrayRow(fieldLabel('hct', 'HCT'), parsed.hct, fieldUnit('hct', '%'), hctLow, hctHigh, '#f8fafc') : ''}
                ${isFieldVisible('mcv') ? renderMindrayRow(fieldLabel('mcv', 'MCV'), parsed.mcv, fieldUnit('mcv', 'fL'), mcvLow, mcvHigh, '#f8fafc') : ''}
                ${isFieldVisible('mch') ? renderMindrayRow(fieldLabel('mch', 'MCH'), parsed.mch, fieldUnit('mch', 'pg'), mchLow, mchHigh, '#f8fafc') : ''}
                ${isFieldVisible('mchc') ? renderMindrayRow(fieldLabel('mchc', 'MCHC'), parsed.mchc, fieldUnit('mchc', 'g/dL'), mchcLow, mchcHigh, '#f8fafc') : ''}
                ${isFieldVisible('rdw') ? renderMindrayRow(fieldLabel('rdw', 'RDW-CV'), parsed.rdw, fieldUnit('rdw', '%'), rdwLow, rdwHigh, '#f8fafc') : ''}
                ${isFieldVisible('rdwSd') ? renderMindrayRow(fieldLabel('rdwSd', 'RDW-SD'), parsed.rdwSd, fieldUnit('rdwSd', 'fL'), rdwSdR.min, rdwSdR.max, '#f8fafc') : ''}
                ` : ''}
                ${hasPlt ? `
                ${isFieldVisible('plt') ? renderMindrayRow(fieldLabel('plt', 'PLT'), parsed.plt, fieldUnit('plt', '10^9/L'), pltLow, pltHigh) : ''}
                ${isFieldVisible('mpv') ? renderMindrayRow(fieldLabel('mpv', 'MPV'), parsed.mpv, fieldUnit('mpv', 'fL'), mpvLow, mpvHigh) : ''}
                ${isFieldVisible('pdw') ? renderMindrayRow(fieldLabel('pdw', 'PDW'), parsed.pdwSd !== '-' ? parsed.pdwSd : parsed.pdw, fieldUnit('pdw', 'fL'), pdwLow, pdwHigh) : ''}
                ${isFieldVisible('pct') ? renderMindrayRow(fieldLabel('pct', 'PCT'), parsed.pct, fieldUnit('pct', '%'), pctLow, pctHigh) : ''}
                ${isFieldVisible('plcr') ? renderMindrayRow(fieldLabel('plcr', 'P-LCR'), parsed.plcr || '-', fieldUnit('plcr', '%'), plcrMindrayR.min, plcrMindrayR.max) : ''}
                ${isFieldVisible('plcc') ? renderMindrayRow(fieldLabel('plcc', 'P-LCC'), parsed.plcc || '-', fieldUnit('plcc', '10^9/L'), plccR.min, plccR.max) : ''}
                ` : ''}
              </tbody>
            </table>
          </div>

          ${m3HistHtml ? `<div style="display: flex; flex-direction: column; gap: 6px;">${m3HistHtml}</div>` : ''}
        </div>
        <div style="padding: 4px 12px; background: #f8fafc; border-top: 1px solid #e2e8f0; font-size: 10px; color: #64748b; display: flex; justify-content: space-between;">
          <span><strong>Flags:</strong> <strong style="color:#dc2626;">H</strong> = High &bull; <strong style="color:#2563eb;">L</strong> = Low</span>
          <span><strong>Mindray Biomedical Standard Protocol</strong></span>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 3. MINDRAY_5PART (Mindray BC-5000 / BC-5150 with Laser Scattergram)
  // =========================================================================
  if (layout === 'MINDRAY_5PART') {
    let mindray5RowIdx = 0;
    const renderMindray5Row = (param: string, val: string, unit: string, low: number, high: number, sectionBg = 'transparent') => {
      const idx = mindray5RowIdx++;
      const rowBg = isZebra ? (idx % 2 === 1 ? zebraColor : 'transparent') : sectionBg;
      const f = evalFlag(val, low, high);
      const flagStr = f.isHigh ? '<span style="color:#dc2626; font-weight:900;">H</span>' : f.isLow ? '<span style="color:#2563eb; font-weight:900;">L</span>' : '';
      const m5Pad = scaleCbcPad(1.5, 6);
      const m5FlagPad = scaleCbcPad(1.5, 2);
      const m5UnitPad = scaleCbcPad(1.5, 4);
      return `
        <tr style="background-color: ${rowBg}; ${printExactCss} border-bottom: 1px solid #f1f5f9; font-size: ${Math.max(9.5, specialFormFontSize - 0.5)}px;${cbcRowLhCss} font-family: 'Consolas', monospace;">
          <td style="padding: ${m5Pad}; font-weight: 700; color: #0f172a;">${escapeHtml(param)}</td>
          <td style="padding: ${m5Pad}; text-align: right; font-weight: 800; color: #0f172a;">${f.hasVal ? escapeHtml(val) : '-'}</td>
          <td style="padding: ${m5FlagPad}; text-align: center; width: 22px;">${flagStr}</td>
          <td style="padding: ${m5UnitPad}; color: #64748b; font-size: 9.5px;">${escapeHtml(unit)}</td>
          <td style="padding: ${m5Pad}; text-align: right; color: #334155; font-size: 9.5px;"><span dir="ltr" style="unicode-bidi:isolate;">${escapeHtml(`${low} - ${high}`)}</span></td>
        </tr>
      `;
    };

    const m5HistHtml = [
      hasWbc ? generateHistogramSvg('WBC', (cbc as any).wbcCurve, 250, 72) : '',
      hasRbc ? generateHistogramSvg('RBC', (cbc as any).rbcCurve, 250, 72) : '',
      hasPlt ? generateHistogramSvg('PLT', (cbc as any).pltCurve, 250, 72) : '',
      mentzerHtml,
    ]
      .filter(Boolean)
      .join('');

    return `
      <div style="border: 2px solid #7c3aed; border-radius: 8px; overflow: hidden; margin-bottom: 4px; background: #ffffff;" dir="ltr">
        <div style="background: linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%); color: #ffffff; padding: 6px 12px; display: flex; justify-content: space-between; align-items: center;">
          <span style="font-weight: 900; font-size: ${specialFormFontSize + 0.5}px;">MINDRAY 5-PART AUTO HEMATOLOGY ANALYZER REPORT (BC-5000 / BC-5150)</span>
          <span style="font-size: 9.5px; background: rgba(0,0,0,0.2); padding: 2px 8px; border-radius: 4px; font-family: monospace;">5-Part Differential</span>
        </div>

        <div style="display: grid; grid-template-columns: ${m5HistHtml ? '1.4fr 1fr' : '1fr'}; gap: 12px; padding: 8px 12px;">
          <div>
            <table style="width: 100%; border-collapse: collapse;">
              <thead>
                <tr style="background: #f5f3ff; color: #6d28d9; font-size: 9.5px; font-weight: 800; border-bottom: 1px solid #ddd6fe;">
                  <th style="padding: 2.5px 6px; text-align: left;">Parameter</th>
                  <th style="padding: 2.5px 6px; text-align: right;">Result</th>
                  <th style="padding: 2.5px 2px; text-align: center;">Flag</th>
                  <th style="padding: 2.5px 4px; text-align: left;">Unit</th>
                  <th style="padding: 2.5px 6px; text-align: right;">Ref. Range</th>
                </tr>
              </thead>
              <tbody>
                ${hasWbc ? `
                ${isFieldVisible('wbc') ? renderMindray5Row(fieldLabel('wbc', 'WBC'), parsed.wbc, fieldUnit('wbc', '10^9/L'), wbcLow, wbcHigh) : ''}
                ${isFieldVisible('neutrophilsAbs') ? renderMindray5Row(fieldLabel('neutrophilsAbs', 'Neu#'), parsed.neutrophilsAbs, fieldUnit('neutrophilsAbs', '10^9/L'), neutAbsR.min ?? 2.0, neutAbsR.max ?? 7.0) : ''}
                ${isFieldVisible('lymphocytesAbs') ? renderMindray5Row(fieldLabel('lymphocytesAbs', 'Lym#'), parsed.lymphocytesAbs, fieldUnit('lymphocytesAbs', '10^9/L'), lymphAbsR.min ?? 0.8, lymphAbsR.max ?? 4.0) : ''}
                ${isFieldVisible('monocytesAbs') ? renderMindray5Row(fieldLabel('monocytesAbs', 'Mon#'), parsed.monocytesAbs, fieldUnit('monocytesAbs', '10^9/L'), monoAbsR.min ?? 0.12, monoAbsR.max ?? 1.2) : ''}
                ${isFieldVisible('eosinophilsAbs') ? renderMindray5Row(fieldLabel('eosinophilsAbs', 'Eos#'), parsed.eosinophilsAbs, fieldUnit('eosinophilsAbs', '10^9/L'), eosAbsR.min ?? 0.02, eosAbsR.max ?? 0.5) : ''}
                ${isFieldVisible('basophilsAbs') ? renderMindray5Row(fieldLabel('basophilsAbs', 'Bas#'), parsed.basophilsAbs, fieldUnit('basophilsAbs', '10^9/L'), basoAbsR.min ?? 0.0, basoAbsR.max ?? 0.1) : ''}
                ${isFieldVisible('neutrophils') ? renderMindray5Row(fieldLabel('neutrophils', 'Neu%'), parsed.neutrophils, fieldUnit('neutrophils', '%'), neutR.min ?? 40.0, neutR.max ?? 75.0) : ''}
                ${isFieldVisible('lymphocytes') ? renderMindray5Row(fieldLabel('lymphocytes', 'Lym%'), parsed.lymphocytes, fieldUnit('lymphocytes', '%'), lymphR.min ?? 20.0, lymphR.max ?? 45.0) : ''}
                ${isFieldVisible('monocytes') ? renderMindray5Row(fieldLabel('monocytes', 'Mon%'), parsed.monocytes, fieldUnit('monocytes', '%'), monoR.min ?? 2.0, monoR.max ?? 10.0) : ''}
                ${isFieldVisible('eosinophils') ? renderMindray5Row(fieldLabel('eosinophils', 'Eos%'), parsed.eosinophils, fieldUnit('eosinophils', '%'), eosR.min ?? 0.5, eosR.max ?? 6.0) : ''}
                ${isFieldVisible('basophils') ? renderMindray5Row(fieldLabel('basophils', 'Bas%'), parsed.basophils, fieldUnit('basophils', '%'), basoR.min ?? 0.0, basoR.max ?? 1.0) : ''}
                ` : ''}
                ${hasRbc ? `
                ${isFieldVisible('rbc') ? renderMindray5Row(fieldLabel('rbc', 'RBC'), parsed.rbc, fieldUnit('rbc', '10^12/L'), rbcLow, rbcHigh, '#f8fafc') : ''}
                ${isFieldVisible('hgb') ? renderMindray5Row(fieldLabel('hgb', 'HGB'), parsed.hgb, fieldUnit('hgb', 'g/dL'), hgbLow, hgbHigh, '#f8fafc') : ''}
                ${isFieldVisible('hct') ? renderMindray5Row(fieldLabel('hct', 'HCT'), parsed.hct, fieldUnit('hct', '%'), hctLow, hctHigh, '#f8fafc') : ''}
                ${isFieldVisible('mcv') ? renderMindray5Row(fieldLabel('mcv', 'MCV'), parsed.mcv, fieldUnit('mcv', 'fL'), mcvLow, mcvHigh, '#f8fafc') : ''}
                ${isFieldVisible('mch') ? renderMindray5Row(fieldLabel('mch', 'MCH'), parsed.mch, fieldUnit('mch', 'pg'), mchLow, mchHigh, '#f8fafc') : ''}
                ${isFieldVisible('mchc') ? renderMindray5Row(fieldLabel('mchc', 'MCHC'), parsed.mchc, fieldUnit('mchc', 'g/dL'), mchcLow, mchcHigh, '#f8fafc') : ''}
                ${isFieldVisible('rdw') ? renderMindray5Row(fieldLabel('rdw', 'RDW-CV'), parsed.rdw, fieldUnit('rdw', '%'), rdwLow, rdwHigh, '#f8fafc') : ''}
                ${isFieldVisible('rdwSd') ? renderMindray5Row(fieldLabel('rdwSd', 'RDW-SD'), parsed.rdwSd, fieldUnit('rdwSd', 'fL'), rdwSdR.min, rdwSdR.max, '#f8fafc') : ''}
                ` : ''}
                ${hasPlt ? `
                ${isFieldVisible('plt') ? renderMindray5Row(fieldLabel('plt', 'PLT'), parsed.plt, fieldUnit('plt', '10^9/L'), pltLow, pltHigh) : ''}
                ${isFieldVisible('mpv') ? renderMindray5Row(fieldLabel('mpv', 'MPV'), parsed.mpv, fieldUnit('mpv', 'fL'), mpvLow, mpvHigh) : ''}
                ${isFieldVisible('pdw') ? renderMindray5Row(fieldLabel('pdw', 'PDW'), parsed.pdwSd !== '-' ? parsed.pdwSd : parsed.pdw, fieldUnit('pdw', 'fL'), pdwLow, pdwHigh) : ''}
                ${isFieldVisible('pct') ? renderMindray5Row(fieldLabel('pct', 'PCT'), parsed.pct, fieldUnit('pct', '%'), pctLow, pctHigh) : ''}
                ` : ''}
              </tbody>
            </table>
          </div>

          ${m5HistHtml ? `<div style="display: flex; flex-direction: column; gap: 6px;">${m5HistHtml}</div>` : ''}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 4. SYSMEX_3PART (Sysmex XP-300 / KX-21N Standard)
  // =========================================================================
  if (layout === 'SYSMEX_3PART') {
    let sysmexRowIdx = 0;
    const renderSysmexRow = (param: string, val: string, unit: string, low: number, high: number) => {
      const idx = sysmexRowIdx++;
      const rowBg = isZebra && idx % 2 === 1 ? zebraColor : 'transparent';
      const f = evalFlag(val, low, high);
      const flagStr = f.isHigh ? '<span style="color:#dc2626; font-weight:900;">+</span>' : f.isLow ? '<span style="color:#2563eb; font-weight:900;">-</span>' : '';
      const sysPad = scaleCbcPad(1.8, 6);
      const sysFlagPad = scaleCbcPad(1.8, 4);
      return `
        <tr style="background-color: ${rowBg}; ${printExactCss} border-bottom: 1px solid #f1f5f9; font-size: ${specialFormFontSize}px;${cbcRowLhCss} font-family: 'Consolas', monospace;">
          <td style="padding: ${sysPad}; font-weight: 700; color: #0f172a;">${escapeHtml(param)}</td>
          <td style="padding: ${sysPad}; text-align: right; font-weight: 800; color: #0f172a;">${f.hasVal ? escapeHtml(val) : '-'}</td>
          <td style="padding: ${sysFlagPad}; text-align: center; width: 22px;">${flagStr}</td>
          <td style="padding: ${sysPad}; color: #64748b; font-size: 10.5px;">${escapeHtml(unit)}</td>
          <td style="padding: ${sysPad}; text-align: right; color: #334155; font-size: 10.5px;"><span dir="ltr" style="unicode-bidi:isolate;">${escapeHtml(`[ ${low} - ${high} ]`)}</span></td>
        </tr>
      `;
    };

    const sysmexHistHtml = [
      hasWbc ? generateHistogramSvg('WBC', (cbc as any).wbcCurve, 250, 80) : '',
      hasRbc ? generateHistogramSvg('RBC', (cbc as any).rbcCurve, 250, 80) : '',
      hasPlt ? generateHistogramSvg('PLT', (cbc as any).pltCurve, 250, 80) : '',
    ]
      .filter(Boolean)
      .join('');

    return `
      <div style="border: 2px solid #1e3a8a; border-radius: 8px; overflow: hidden; margin-bottom: 4px; background: #ffffff;" dir="ltr">
        <div style="background: linear-gradient(135deg, #1e3a8a 0%, #172554 100%); color: #ffffff; padding: 6px 12px; display: flex; justify-content: space-between; align-items: center;">
          <span style="font-weight: 900; font-size: ${specialFormFontSize + 0.5}px;">SYSMEX AUTOMATED HEMATOLOGY ANALYZER REPORT (XP-300 / KX-21N)</span>
          <span style="font-size: 9.5px; background: rgba(255,255,255,0.18); padding: 2px 8px; border-radius: 4px; font-family: monospace;">Sysmex Corporation</span>
        </div>

        <div style="display: grid; grid-template-columns: ${sysmexHistHtml ? '1.4fr 1fr' : '1fr'}; gap: 12px; padding: 8px 12px;">
          <div>
            <table style="width: 100%; border-collapse: collapse;">
              <thead>
                <tr style="background: #eff6ff; color: #1e3a8a; font-size: 10px; font-weight: 800; border-bottom: 1px solid #bfdbfe;">
                  <th style="padding: 3px 6px; text-align: left;">Item</th>
                  <th style="padding: 3px 6px; text-align: right;">Result</th>
                  <th style="padding: 3px 4px; text-align: center;">Flag</th>
                  <th style="padding: 3px 6px; text-align: left;">Unit</th>
                  <th style="padding: 3px 6px; text-align: right;">Normal Range</th>
                </tr>
              </thead>
              <tbody>
                ${hasWbc ? `
                ${isFieldVisible('wbc') ? renderSysmexRow(fieldLabel('wbc', 'WBC'), parsed.wbc, fieldUnit('wbc', '10^3/uL'), wbcLow, wbcHigh) : ''}
                ${isFieldVisible('lymPct') ? renderSysmexRow(fieldLabel('lymPct', 'LYM%'), parsed.lymPct, fieldUnit('lymPct', '%'), lymPctR.min ?? 15.0, lymPctR.max ?? 45.0) : ''}
                ${isFieldVisible('midPct') ? renderSysmexRow(fieldLabel('midPct', 'MXD%'), parsed.midPct, fieldUnit('midPct', '%'), midPctR.min ?? 2.0, midPctR.max ?? 15.0) : ''}
                ${isFieldVisible('graPct') ? renderSysmexRow(fieldLabel('graPct', 'NEUT%'), parsed.graPct, fieldUnit('graPct', '%'), graPctR.min ?? 40.0, graPctR.max ?? 75.0) : ''}
                ${isFieldVisible('lymAbs') ? renderSysmexRow(fieldLabel('lymAbs', 'LYM#'), parsed.lymAbs, fieldUnit('lymAbs', '10^3/uL'), lymAbsR.min ?? 0.8, lymAbsR.max ?? 4.0) : ''}
                ${isFieldVisible('midAbs') ? renderSysmexRow(fieldLabel('midAbs', 'MXD#'), parsed.midAbs, fieldUnit('midAbs', '10^3/uL'), midAbsR.min ?? 0.1, midAbsR.max ?? 1.5) : ''}
                ${isFieldVisible('graAbs') ? renderSysmexRow(fieldLabel('graAbs', 'NEUT#'), parsed.graAbs, fieldUnit('graAbs', '10^3/uL'), graAbsR.min ?? 2.0, graAbsR.max ?? 7.0) : ''}
                ` : ''}
                ${hasRbc ? `
                ${isFieldVisible('rbc') ? renderSysmexRow(fieldLabel('rbc', 'RBC'), parsed.rbc, fieldUnit('rbc', '10^6/uL'), rbcLow, rbcHigh) : ''}
                ${isFieldVisible('hgb') ? renderSysmexRow(fieldLabel('hgb', 'HGB'), parsed.hgb, fieldUnit('hgb', 'g/dL'), hgbLow, hgbHigh) : ''}
                ${isFieldVisible('hct') ? renderSysmexRow(fieldLabel('hct', 'HCT'), parsed.hct, fieldUnit('hct', '%'), hctLow, hctHigh) : ''}
                ${isFieldVisible('mcv') ? renderSysmexRow(fieldLabel('mcv', 'MCV'), parsed.mcv, fieldUnit('mcv', 'fL'), mcvLow, mcvHigh) : ''}
                ${isFieldVisible('mch') ? renderSysmexRow(fieldLabel('mch', 'MCH'), parsed.mch, fieldUnit('mch', 'pg'), mchLow, mchHigh) : ''}
                ${isFieldVisible('mchc') ? renderSysmexRow(fieldLabel('mchc', 'MCHC'), parsed.mchc, fieldUnit('mchc', 'g/dL'), mchcLow, mchcHigh) : ''}
                ${isFieldVisible('rdwSd') ? renderSysmexRow(fieldLabel('rdwSd', 'RDW-SD'), parsed.rdwSd, fieldUnit('rdwSd', 'fL'), rdwSdR.min, rdwSdR.max) : ''}
                ${isFieldVisible('rdw') ? renderSysmexRow(fieldLabel('rdw', 'RDW-CV'), parsed.rdw, fieldUnit('rdw', '%'), rdwLow, rdwHigh) : ''}
                ` : ''}
                ${hasPlt ? `
                ${isFieldVisible('plt') ? renderSysmexRow(fieldLabel('plt', 'PLT'), parsed.plt, fieldUnit('plt', '10^3/uL'), pltLow, pltHigh) : ''}
                ${isFieldVisible('pdw') ? renderSysmexRow(fieldLabel('pdw', 'PDW'), parsed.pdwSd !== '-' ? parsed.pdwSd : parsed.pdw, fieldUnit('pdw', 'fL'), pdwLow, pdwHigh) : ''}
                ${isFieldVisible('mpv') ? renderSysmexRow(fieldLabel('mpv', 'MPV'), parsed.mpv, fieldUnit('mpv', 'fL'), mpvLow, mpvHigh) : ''}
                ${isFieldVisible('plcr') ? renderSysmexRow(fieldLabel('plcr', 'P-LCR'), parsed.plcr, fieldUnit('plcr', '%'), plcrMindrayR.min, plcrMindrayR.max) : ''}
                ${isFieldVisible('pct') ? renderSysmexRow(fieldLabel('pct', 'PCT'), parsed.pct, fieldUnit('pct', '%'), pctLow, pctHigh) : ''}
                ` : ''}
              </tbody>
            </table>
          </div>

          ${sysmexHistHtml ? `<div style="display: flex; flex-direction: column; gap: 6px;">${sysmexHistHtml}</div>` : ''}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 3. WITH_HISTOGRAMS (Visual Range Bars + Side-by-Side Histograms)
  // =========================================================================
  if (layout === 'WITH_HISTOGRAMS') {
    const renderBarRow = (label: string, val: string, unit: string, low: number, high: number, refStr: string) => {
      const f = evalFlag(val, low, high);
      const barPad = scaleCbcPad(4, 8);
      const barUnitPad = scaleCbcPad(4, 6);
      return `
        <tr style="border-bottom: 1px solid #f1f5f9; font-size: ${specialFormFontSize}px;${cbcRowLhCss}">
          <td style="padding: ${barPad}; font-weight: 700; color: #1e293b;">${escapeHtml(label)}</td>
          <td style="padding: ${barPad}; font-weight: 900; color: ${f.color};">${f.hasVal ? `${escapeHtml(val)} ${f.arrow}` : '-'}</td>
          <td style="padding: ${barUnitPad}; color: #64748b; font-size: 11px;">${escapeHtml(unit)}</td>
          <td style="padding: ${barPad}; font-family: monospace; font-size: 11px; color: #334155;">${escapeHtml(refStr)}</td>
          <td style="padding: ${barPad}; text-align: center;">${buildRangeBarHtml(val, low, high, 85)}</td>
        </tr>
      `;
    };

    const withHistRightHtml = [
      generateHistogramSvg('WBC', (cbc as any).wbcCurve, 230, 82),
      generateHistogramSvg('RBC', (cbc as any).rbcCurve, 230, 82),
      generateHistogramSvg('PLT', (cbc as any).pltCurve, 230, 82),
      mentzerHtml,
    ]
      .filter(Boolean)
      .join('');

    return `
      <div style="background: linear-gradient(90deg, ${headerBgColor || '#0d9488'} 0%, #0284c7 100%); color: #ffffff; padding: 8px 14px; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
        <span>COMPLETE BLOOD COUNT (VISUAL SPECTRUM &amp; HISTOGRAMS)</span>
        <span style="font-size: 10px; opacity: 0.9;">GRAPHIC HEMATOLOGY PANEL</span>
      </div>

      <div style="display: grid; grid-template-columns: ${withHistRightHtml ? '1.55fr 0.95fr' : '1fr'}; gap: 12px; margin-bottom: 12px;" dir="ltr">
        <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
          <table style="width: 100%; border-collapse: collapse; text-align: left;">
            <thead>
              <tr style="background: #f1f5f9; color: #334155; font-size: 10.5px; border-bottom: 1px solid #cbd5e1;">
                <th style="padding: 5px 8px;">PARAMETER</th>
                <th style="padding: 5px 8px;">RESULT</th>
                <th style="padding: 5px 6px;">UNIT</th>
                <th style="padding: 5px 8px;">REF. RANGE</th>
                <th style="padding: 5px 8px; text-align: center;">SPECTRUM</th>
              </tr>
            </thead>
            <tbody>
              ${renderBarRow('WBC (Leukocytes)', parsed.wbc, '10^9/L', wbcLow, wbcHigh, wbcRef)}
              ${renderBarRow('RBC (Erythrocytes)', parsed.rbc, '10^12/L', rbcLow, rbcHigh, rbcRef)}
              ${renderBarRow('HGB (Hemoglobin)', parsed.hgb, 'g/dL', hgbLow, hgbHigh, hgbRef)}
              ${renderBarRow('HCT (Hematocrit)', parsed.hct, '%', hctLow, hctHigh, hctRef)}
              ${renderBarRow('MCV', parsed.mcv, 'fL', mcvLow, mcvHigh, mcvRef)}
              ${renderBarRow('MCH', parsed.mch, 'pg', mchLow, mchHigh, mchRef)}
              ${renderBarRow('MCHC', parsed.mchc, 'g/dL', mchcLow, mchcHigh, mchcRef)}
              ${renderBarRow('RDW-CV', parsed.rdw, '%', rdwLow, rdwHigh, rdwRef)}
              ${renderBarRow('PLT (Platelets)', parsed.plt, '10^9/L', pltLow, pltHigh, pltRef)}
              ${renderBarRow('MPV', parsed.mpv, 'fL', mpvLow, mpvHigh, mpvRef)}
              ${renderBarRow('Neutrophils / GRA%', parsed.neutrophils !== '-' ? parsed.neutrophils : parsed.graPct, '%', neutR.min ?? 40.0, neutR.max ?? 75.0, neutR.formatted || '40.0 - 75.0')}
              ${renderBarRow('Lymphocytes / LYM%', parsed.lymphocytes !== '-' ? parsed.lymphocytes : parsed.lymPct, '%', lymphR.min ?? 20.0, lymphR.max ?? 45.0, lymphR.formatted || '20.0 - 45.0')}
              ${renderBarRow('Monocytes / MID%', parsed.monocytes !== '-' ? parsed.monocytes : parsed.midPct, '%', monoR.min ?? 2.0, monoR.max ?? 10.0, monoR.formatted || '2.0 - 10.0')}
              ${renderBarRow('Eosinophils', parsed.eosinophils, '%', eosR.min ?? 1.0, eosR.max ?? 6.0, eosR.formatted || '1.0 - 6.0')}
              ${renderBarRow('Basophils', parsed.basophils, '%', basoR.min ?? 0.0, basoR.max ?? 1.0, basoR.formatted || '0.0 - 1.0')}
            </tbody>
          </table>
        </div>

        ${withHistRightHtml ? `<div style="display: flex; flex-direction: column; gap: 10px;">${withHistRightHtml}</div>` : ''}
      </div>
      
    `;
  }

  // =========================================================================
  // 4. COMPACT_GRID (Ultra-Compact 2-Column Space-Saver for Shared Pages)
  // =========================================================================
  if (layout === 'COMPACT_GRID') {
    const renderCompactRow = (label: string, val: string, unit: string, low: number, high: number, refStr: string) => {
      const f = evalFlag(val, low, high);
      const cmpPad = scaleCbcPad(3, 6);
      const cmpUnitPad = scaleCbcPad(3, 4);
      return `
        <tr style="border-bottom: 1px solid #e2e8f0; font-size: ${Math.max(10, specialFormFontSize - 1)}px;${cbcRowLhCss}">
          <td style="padding: ${cmpPad}; font-weight: 700; color: #0f172a;">${escapeHtml(label)}</td>
          <td style="padding: ${cmpPad}; font-weight: 900; color: ${f.color};">${f.hasVal ? `${escapeHtml(val)} ${f.analyzerArrow}` : '-'}</td>
          <td style="padding: ${cmpUnitPad}; color: #64748b; font-size: 9.5px;">${escapeHtml(unit)}</td>
          <td style="padding: ${cmpPad}; color: #475569; font-size: 9.5px; font-family: monospace;">${escapeHtml(refStr)}</td>
        </tr>
      `;
    };

    return `
      <div style="border: 1.5px solid #334155; border-radius: 6px; overflow: hidden; margin-bottom: 10px;" dir="ltr">
        <div style="background: ${headerBgColor || '#334155'}; color: #ffffff; padding: 5px 12px; font-weight: 800; font-size: ${specialFormFontSize}px; display: flex; justify-content: space-between; align-items: center;">
          <span>COMPLETE BLOOD COUNT (COMPACT CLINICAL SUMMARY)</span>
          <span style="font-size: 9.5px; opacity: 0.9;">CBC / FBC</span>
        </div>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0; background: #ffffff;">
          <table style="width: 100%; border-collapse: collapse; border-right: 1px solid #cbd5e1;">
            <thead>
              <tr style="background: #f8fafc; font-size: 9.5px; color: #475569; border-bottom: 1px solid #cbd5e1;">
                <th style="padding: 3px 6px; text-align: left;">RBC &amp; PLATELETS</th>
                <th style="padding: 3px 6px; text-align: left;">RESULT</th>
                <th style="padding: 3px 4px; text-align: left;">UNIT</th>
                <th style="padding: 3px 6px; text-align: left;">REF</th>
              </tr>
            </thead>
            <tbody>
              ${renderCompactRow('RBC', parsed.rbc, '10^12/L', rbcLow, rbcHigh, rbcRef)}
              ${renderCompactRow('HGB', parsed.hgb, 'g/dL', hgbLow, hgbHigh, hgbRef)}
              ${renderCompactRow('HCT', parsed.hct, '%', hctLow, hctHigh, hctRef)}
              ${renderCompactRow('MCV', parsed.mcv, 'fL', mcvLow, mcvHigh, mcvRef)}
              ${renderCompactRow('MCH', parsed.mch, 'pg', mchLow, mchHigh, mchRef)}
              ${renderCompactRow('MCHC', parsed.mchc, 'g/dL', mchcLow, mchcHigh, mchcRef)}
              ${renderCompactRow('RDW%', parsed.rdw, '%', rdwLow, rdwHigh, rdwRef)}
              ${renderCompactRow('PLT', parsed.plt, '10^9/L', pltLow, pltHigh, pltRef)}
              ${renderCompactRow('MPV / PCT', `${parsed.mpv} / ${parsed.pct}`, 'fL / %', mpvLow, mpvHigh, mpvRef)}
            </tbody>
          </table>

          <table style="width: 100%; border-collapse: collapse;">
            <thead>
              <tr style="background: #f8fafc; font-size: 9.5px; color: #475569; border-bottom: 1px solid #cbd5e1;">
                <th style="padding: 3px 6px; text-align: left;">WBC &amp; DIFFERENTIAL</th>
                <th style="padding: 3px 6px; text-align: left;">RESULT</th>
                <th style="padding: 3px 4px; text-align: left;">UNIT</th>
                <th style="padding: 3px 6px; text-align: left;">REF</th>
              </tr>
            </thead>
            <tbody>
              ${renderCompactRow('Total WBC', parsed.wbc, '10^9/L', wbcLow, wbcHigh, wbcRef)}
              ${renderCompactRow('GRA% / Neut%', parsed.graPct !== '-' ? parsed.graPct : parsed.neutrophils, '%', graPctR.min ?? 35.0, graPctR.max ?? 80.0, graPctR.formatted || '35-80')}
              ${renderCompactRow('GRA# / Neut#', parsed.graAbs !== '-' ? parsed.graAbs : parsed.neutrophilsAbs, '10^9/L', graAbsR.min ?? 1.2, graAbsR.max ?? 8.0, graAbsR.formatted || '1.2-8.0')}
              ${renderCompactRow('LYM% / Lymph%', parsed.lymPct !== '-' ? parsed.lymPct : parsed.lymphocytes, '%', lymPctR.min ?? 15.0, lymPctR.max ?? 50.0, lymPctR.formatted || '15-50')}
              ${renderCompactRow('LYM# / Lymph#', parsed.lymAbs !== '-' ? parsed.lymAbs : parsed.lymphocytesAbs, '10^9/L', lymAbsR.min ?? 0.9, lymAbsR.max ?? 5.0, lymAbsR.formatted || '0.9-5.0')}
              ${renderCompactRow('MID% / Mono%', parsed.midPct !== '-' ? parsed.midPct : parsed.monocytes, '%', midPctR.min ?? 2.0, midPctR.max ?? 15.0, midPctR.formatted || '2-15')}
              ${renderCompactRow('MID# / Mono#', parsed.midAbs !== '-' ? parsed.midAbs : parsed.monocytesAbs, '10^9/L', midAbsR.min ?? 0.1, midAbsR.max ?? 1.5, midAbsR.formatted || '0.1-1.5')}
              ${renderCompactRow('Eosinophils', parsed.eosinophils, '%', eosR.min ?? 1.0, eosR.max ?? 6.0, eosR.formatted || '1-6')}
              ${renderCompactRow('Basophils', parsed.basophils, '%', basoR.min ?? 0.0, basoR.max ?? 1.0, basoR.formatted || '0-1')}
            </tbody>
          </table>
        </div>
      </div>${compactAttachedHistogramStrip}
    `;
  }

  // =========================================================================
  // 5. DUAL_COLUMN (Balanced Dual-Column Clinical Table with 3-Part & 5-Part)
  // =========================================================================
  if (layout === 'DUAL_COLUMN') {
    return `
      <div style="background: ${headerBgColor || '#1e3a8a'}; color: #ffffff; padding: 8px 14px; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
        <span>HEMATOLOGY PANEL — DUAL-COLUMN COMPLETE BLOOD COUNT</span>
        <span style="font-size: 10px; opacity: 0.9;">3-PART &amp; 5-PART DIFFERENTIAL</span>
      </div>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 12px;" dir="ltr">
        <div style="border: 1.5px solid #cbd5e1; border-top: 4px solid #be123c; border-radius: 6px; overflow: hidden;">
          <div style="background: #fff1f2; padding: 6px 10px; font-weight: 800; color: #9f1239; font-size: ${specialFormFontSize}px; border-bottom: 1px solid #fecdd3;">
            RED BLOOD CELLS &amp; THROMBOCYTES
          </div>
          <table style="width: 100%; border-collapse: collapse;">
            <tbody>
              ${renderCbcRow('RBC Count', parsed.rbc, '10^12/L', rbcRef, rbcLow, rbcHigh, priorCbcParsed?.rbc)}
              ${renderCbcRow('Hemoglobin (HGB)', parsed.hgb, 'g/dL', hgbRef, hgbLow, hgbHigh, priorCbcParsed?.hgb)}
              ${renderCbcRow('Hematocrit (HCT)', parsed.hct, '%', hctRef, hctLow, hctHigh, priorCbcParsed?.hct)}
              ${renderCbcRow('MCV', parsed.mcv, 'fL', mcvRef, mcvLow, mcvHigh, priorCbcParsed?.mcv)}
              ${renderCbcRow('MCH', parsed.mch, 'pg', mchRef, mchLow, mchHigh, priorCbcParsed?.mch)}
              ${renderCbcRow('MCHC', parsed.mchc, 'g/dL', mchcRef, mchcLow, mchcHigh, priorCbcParsed?.mchc)}
              ${renderCbcRow('RDW-CV (RDW%)', parsed.rdw, '%', rdwRef, rdwLow, rdwHigh, priorCbcParsed?.rdw)}
              ${parsed.rdwSd !== '-' ? renderCbcRow('RDW-SD (RDWa)', parsed.rdwSd, 'fL', rdwSdR.formatted, rdwSdR.min, rdwSdR.max) : ''}
              ${renderCbcRow('Platelets (PLT)', parsed.plt, '10^9/L', pltRef, pltLow, pltHigh, priorCbcParsed?.plt)}
              ${renderCbcRow('MPV', parsed.mpv, 'fL', mpvRef, mpvLow, mpvHigh, priorCbcParsed?.mpv)}
              ${renderCbcRow('PCT', parsed.pct, '%', pctRef, pctLow, pctHigh, priorCbcParsed?.pct)}
              ${renderCbcRow('PDW%', parsed.pdw, '%', pdwRef, pdwLow, pdwHigh, priorCbcParsed?.pdw)}
            </tbody>
          </table>
        </div>

        <div style="border: 1.5px solid #cbd5e1; border-top: 4px solid #1e3a8a; border-radius: 6px; overflow: hidden;">
          <div style="background: #eff6ff; padding: 6px 10px; font-weight: 800; color: #1e3a8a; font-size: ${specialFormFontSize}px; border-bottom: 1px solid #bfdbfe;">
            LEUKOCYTES (WBC) &amp; DIFFERENTIAL
          </div>
          <table style="width: 100%; border-collapse: collapse;">
            <tbody>
              ${renderCbcRow('Total WBC', parsed.wbc, '10^9/L', wbcRef, wbcLow, wbcHigh, priorCbcParsed?.wbc)}
              ${renderDiffRow('GRA% (Granulocytes)', parsed.graPct, graPctR.formatted ? `${graPctR.formatted} %` : '35.0 - 80.0 %', graPctR.min ?? 35.0, graPctR.max ?? 80.0, wbcNum, undefined, parsed.graAbs)}
              ${renderDiffRow('LYM% (Lymphocytes)', parsed.lymPct, lymPctR.formatted ? `${lymPctR.formatted} %` : '15.0 - 50.0 %', lymPctR.min ?? 15.0, lymPctR.max ?? 50.0, wbcNum, undefined, parsed.lymAbs)}
              ${renderDiffRow('MID% (Mid-Size Cells)', parsed.midPct, midPctR.formatted ? `${midPctR.formatted} %` : '2.0 - 15.0 %', midPctR.min ?? 2.0, midPctR.max ?? 15.0, wbcNum, undefined, parsed.midAbs)}
              ${renderDiffRow('Neutrophils', parsed.neutrophils, neutR.formatted ? `${neutR.formatted} %` : '40.0 - 75.0 %', neutR.min ?? 40.0, neutR.max ?? 75.0, wbcNum, priorCbcParsed?.neutrophils, parsed.neutrophilsAbs)}
              ${renderDiffRow('Eosinophils', parsed.eosinophils, eosR.formatted ? `${eosR.formatted} %` : '1.0 - 6.0 %', eosR.min ?? 1.0, eosR.max ?? 6.0, wbcNum, priorCbcParsed?.eosinophils, parsed.eosinophilsAbs)}
              ${renderDiffRow('Basophils', parsed.basophils, basoR.formatted ? `${basoR.formatted} %` : '0.0 - 1.0 %', basoR.min ?? 0.0, basoR.max ?? 1.0, wbcNum, priorCbcParsed?.basophils, parsed.basophilsAbs)}
            </tbody>
          </table>
          ${mentzerHtml ? `<div style="padding: 8px;">${mentzerHtml}</div>` : ''}
        </div>
      </div>
      ${compactAttachedHistogramStrip}
    `;
  }

  // =========================================================================
  // 6. PEDIATRIC_CARDS (Soft Rounded Cards for Pediatric & Family Care)
  // =========================================================================
  if (layout === 'PEDIATRIC_CARDS') {
    const renderCardItem = (label: string, val: string, unit: string, low: number, high: number, refStr: string) => {
      const f = evalFlag(val, low, high);
      return `
        <div style="display: flex; justify-content: space-between; align-items: center; padding: ${scaleCbcPad(5, 10)};${cbcRowLhCss} background: #ffffff; border-radius: 8px; border: 1px solid ${f.isAbnormal ? '#fca5a5' : '#e2e8f0'}; margin-bottom: ${scaleCbcPx(5)};">
          <div>
            <strong style="font-size: ${specialFormFontSize}px; color: #1e293b;">${escapeHtml(label)}</strong>
            <span style="display: block; font-size: 9.5px; color: #64748b;">Normal: ${escapeHtml(refStr)} ${escapeHtml(unit)}</span>
          </div>
          <div style="text-align: right;">
            <span style="font-size: ${specialFormFontSize + 1}px; font-weight: 900; color: ${f.color};">${f.hasVal ? `${escapeHtml(val)} ${f.analyzerArrow}` : '-'}</span>
            <span style="font-size: 10px; color: #64748b; display: block;">${escapeHtml(unit)}</span>
          </div>
        </div>
      `;
    };

    return `
      <div style="background: linear-gradient(135deg, ${headerBgColor || '#ea580c'} 0%, #0284c7 100%); color: #ffffff; padding: 10px 16px; border-radius: 12px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
        <span>PEDIATRIC &amp; FAMILY COMPLETE BLOOD COUNT (CBC)</span>
        <span style="font-size: 10.5px; background: rgba(255,255,255,0.2); padding: 2px 10px; border-radius: 999px;">GENTLE CARE REPORT</span>
      </div>
      <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 12px;" dir="ltr">
        <div style="background: #fff1f2; border: 1.5px solid #fecdd3; border-radius: 12px; padding: 10px;">
          <div style="font-weight: 900; color: #be123c; font-size: ${specialFormFontSize}px; margin-bottom: 8px;">🔴 RED CELLS &amp; HEMOGLOBIN</div>
          ${renderCardItem('RBC Count', parsed.rbc, '10^12/L', rbcLow, rbcHigh, rbcRef)}
          ${renderCardItem('Hemoglobin (HGB)', parsed.hgb, 'g/dL', hgbLow, hgbHigh, hgbRef)}
          ${renderCardItem('Hematocrit (HCT)', parsed.hct, '%', hctLow, hctHigh, hctRef)}
          ${renderCardItem('MCV', parsed.mcv, 'fL', mcvLow, mcvHigh, mcvRef)}
          ${renderCardItem('MCH', parsed.mch, 'pg', mchLow, mchHigh, mchRef)}
          ${renderCardItem('MCHC', parsed.mchc, 'g/dL', mchcLow, mchcHigh, mchcRef)}
          ${renderCardItem('RDW%', parsed.rdw, '%', rdwLow, rdwHigh, rdwRef)}
        </div>

        <div style="background: #f0f9ff; border: 1.5px solid #bae6fd; border-radius: 12px; padding: 10px;">
          <div style="font-weight: 900; color: #0369a1; font-size: ${specialFormFontSize}px; margin-bottom: 8px;">🛡️ IMMUNE &amp; WHITE CELLS</div>
          ${renderCardItem('Total WBC', parsed.wbc, '10^9/L', wbcLow, wbcHigh, wbcRef)}
          ${renderCardItem('GRA% (Granulocytes)', parsed.graPct, '%', graPctR.min ?? 35, graPctR.max ?? 80, graPctR.formatted || '35 - 80')}
          ${renderCardItem('LYM% (Lymphocytes)', parsed.lymPct, '%', lymPctR.min ?? 15, lymPctR.max ?? 50, lymPctR.formatted || '15 - 50')}
          ${renderCardItem('MID% (Monocytes)', parsed.midPct, '%', midPctR.min ?? 2, midPctR.max ?? 15, midPctR.formatted || '2 - 15')}
          ${renderCardItem('GRA# (Absolute)', parsed.graAbs, '10^9/L', graAbsR.min ?? 1.2, graAbsR.max ?? 8.0, graAbsR.formatted || '1.2 - 8.0')}
          ${renderCardItem('LYM# (Absolute)', parsed.lymAbs, '10^9/L', lymAbsR.min ?? 0.9, lymAbsR.max ?? 5.0, lymAbsR.formatted || '0.9 - 5.0')}
          ${renderCardItem('MID# (Absolute)', parsed.midAbs, '10^9/L', midAbsR.min ?? 0.1, midAbsR.max ?? 1.5, midAbsR.formatted || '0.1 - 1.5')}
        </div>

        <div style="background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 12px; padding: 10px;">
          <div style="font-weight: 900; color: #b45309; font-size: ${specialFormFontSize}px; margin-bottom: 8px;">🟡 PLATELETS &amp; CLOTTING</div>
          ${renderCardItem('Platelets (PLT)', parsed.plt, '10^9/L', pltLow, pltHigh, pltRef)}
          ${renderCardItem('MPV', parsed.mpv, 'fL', mpvLow, mpvHigh, mpvRef)}
          ${renderCardItem('PCT', parsed.pct, '%', pctLow, pctHigh, pctRef)}
          ${renderCardItem('PDW%', parsed.pdw, '%', pdwLow, pdwHigh, pdwRef)}
          ${parsed.plcr !== '-' ? renderCardItem('P-LCR', parsed.plcr, '%', plcrR.min, plcrR.max, plcrR.formatted) : ''}
          ${parsed.plcc !== '-' ? renderCardItem('P-LCC', parsed.plcc, '10^9/L', plccR.min, plccR.max, plccR.formatted) : ''}
          ${mentzerHtml}
        </div>
      </div>
      ${compactAttachedHistogramStrip}
    `;
  }

  // =========================================================================
  // 7. CLINICAL_MINIMAL (Pure Laser B&W Ink-Saver Executive Table)
  // =========================================================================
  if (layout === 'CLINICAL_MINIMAL') {
    const renderMinRow = (label: string, val: string, unit: string, low: number, high: number, refStr: string) => {
      const f = evalFlag(val, low, high);
      const minPad = scaleCbcPad(4, 8);
      const minUnitPad = scaleCbcPad(4, 6);
      return `
        <tr style="border-bottom: 1px solid #cbd5e1; font-size: ${specialFormFontSize}px;${cbcRowLhCss}">
          <td style="padding: ${minPad}; font-weight: ${f.isAbnormal ? 900 : 600}; color: #000000;">${escapeHtml(label)}</td>
          <td style="padding: ${minPad}; font-weight: ${f.isAbnormal ? 900 : 700}; color: #000000; text-decoration: ${f.isAbnormal ? 'underline' : 'none'};">
            ${f.hasVal ? `${escapeHtml(val)} ${f.analyzerArrow}` : '-'}
          </td>
          <td style="padding: ${minUnitPad}; color: #000000; font-size: 11px;">${escapeHtml(unit)}</td>
          <td style="padding: ${minPad}; color: #000000; font-family: monospace; font-size: 11px;">${escapeHtml(refStr)}</td>
        </tr>
      `;
    };

    return `
      <div style="border-top: 2.5px solid #000000; border-bottom: 2.5px solid #000000; padding: 6px 4px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; font-weight: 900; font-size: ${specialFormFontSize + 1}px; color: #000000;" dir="ltr">
        <span>COMPLETE BLOOD COUNT (EXECUTIVE CLINICAL REPORT)</span>
        <span style="font-size: 10.5px; font-family: monospace;">LASER MONOCHROME STANDARD</span>
      </div>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 12px;" dir="ltr">
        <table style="width: 100%; border-collapse: collapse; border: 1px solid #000000;">
          <thead>
            <tr style="border-bottom: 1.5px solid #000000; font-size: 10.5px; color: #000000;">
              <th style="padding: 5px 8px; text-align: left;">ERYTHROID &amp; PLATELETS</th>
              <th style="padding: 5px 8px; text-align: left;">RESULT</th>
              <th style="padding: 5px 6px; text-align: left;">UNIT</th>
              <th style="padding: 5px 8px; text-align: left;">REF. RANGE</th>
            </tr>
          </thead>
          <tbody>
            ${renderMinRow('RBC', parsed.rbc, '10^12/L', rbcLow, rbcHigh, rbcRef)}
            ${renderMinRow('HGB', parsed.hgb, 'g/dL', hgbLow, hgbHigh, hgbRef)}
            ${renderMinRow('HCT', parsed.hct, '%', hctLow, hctHigh, hctRef)}
            ${renderMinRow('MCV', parsed.mcv, 'fL', mcvLow, mcvHigh, mcvRef)}
            ${renderMinRow('MCH', parsed.mch, 'pg', mchLow, mchHigh, mchRef)}
            ${renderMinRow('MCHC', parsed.mchc, 'g/dL', mchcLow, mchcHigh, mchcRef)}
            ${renderMinRow('RDW%', parsed.rdw, '%', rdwLow, rdwHigh, rdwRef)}
            ${renderMinRow('RDWa', parsed.rdwSd, 'fL', rdwSdR.min, rdwSdR.max, rdwSdR.formatted)}
            ${renderMinRow('PLT', parsed.plt, '10^9/L', pltLow, pltHigh, pltRef)}
            ${renderMinRow('MPV', parsed.mpv, 'fL', mpvLow, mpvHigh, mpvRef)}
            ${renderMinRow('PCT', parsed.pct, '%', pctLow, pctHigh, pctRef)}
          </tbody>
        </table>

        <table style="width: 100%; border-collapse: collapse; border: 1px solid #000000;">
          <thead>
            <tr style="border-bottom: 1.5px solid #000000; font-size: 10.5px; color: #000000;">
              <th style="padding: 5px 8px; text-align: left;">LEUKOCYTES &amp; DIFFERENTIAL</th>
              <th style="padding: 5px 8px; text-align: left;">RESULT</th>
              <th style="padding: 5px 6px; text-align: left;">UNIT</th>
              <th style="padding: 5px 8px; text-align: left;">REF. RANGE</th>
            </tr>
          </thead>
          <tbody>
            ${renderMinRow('WBC', parsed.wbc, '10^9/L', wbcLow, wbcHigh, wbcRef)}
            ${renderMinRow('GRA%', parsed.graPct, '%', graPctR.min ?? 35.0, graPctR.max ?? 80.0, graPctR.formatted || '35.0 - 80.0')}
            ${renderMinRow('GRA#', parsed.graAbs, '10^9/L', graAbsR.min ?? 1.2, graAbsR.max ?? 8.0, graAbsR.formatted || '1.2 - 8.0')}
            ${renderMinRow('LYM%', parsed.lymPct, '%', lymPctR.min ?? 15.0, lymPctR.max ?? 50.0, lymPctR.formatted || '15.0 - 50.0')}
            ${renderMinRow('LYM#', parsed.lymAbs, '10^9/L', lymAbsR.min ?? 0.9, lymAbsR.max ?? 5.0, lymAbsR.formatted || '0.9 - 5.0')}
            ${renderMinRow('MID%', parsed.midPct, '%', midPctR.min ?? 2.0, midPctR.max ?? 15.0, midPctR.formatted || '2.0 - 15.0')}
            ${renderMinRow('MID#', parsed.midAbs, '10^9/L', midAbsR.min ?? 0.1, midAbsR.max ?? 1.5, midAbsR.formatted || '0.1 - 1.5')}
            ${renderMinRow('PDW%', parsed.pdw, '%', pdwLow, pdwHigh, pdwRef)}
            ${renderMinRow('PDWa', parsed.pdwSd, 'fL', pdwSdR.min, pdwSdR.max, pdwSdR.formatted)}
            ${renderMinRow('P-LCR', parsed.plcr, '%', plcrR.min, plcrR.max, plcrR.formatted)}
            ${renderMinRow('P-LCC', parsed.plcc, '10^9/L', plccR.min, plccR.max, plccR.formatted)}
          </tbody>
        </table>
      </div>
      ${compactAttachedHistogramStrip}
    `;
  }

  // =========================================================================
  // 8. REFERENCE_BANDS (Full-Width Linear Spectrum Track Per Parameter)
  // =========================================================================
  if (layout === 'REFERENCE_BANDS') {
    const renderBandRow = (label: string, val: string, unit: string, low: number, high: number, refStr: string) => {
      const f = evalFlag(val, low, high);
      const bandPad = scaleCbcPad(5, 10);
      const bandUnitPad = scaleCbcPad(5, 8);
      const bandTrackPad = scaleCbcPad(5, 12);
      return `
        <tr style="border-bottom: 1px solid #e2e8f0; font-size: ${specialFormFontSize}px;${cbcRowLhCss}">
          <td style="padding: ${bandPad}; font-weight: 700; color: #0f172a;">${escapeHtml(label)}</td>
          <td style="padding: ${bandPad}; font-weight: 900; color: ${f.color};">${f.hasVal ? `${escapeHtml(val)} ${f.analyzerArrow}` : '-'}</td>
          <td style="padding: ${bandUnitPad}; color: #64748b;">${escapeHtml(unit)}</td>
          <td style="padding: ${bandPad}; font-family: monospace; color: #334155;">${escapeHtml(refStr)}</td>
          <td style="padding: ${bandTrackPad}; width: 170px;">${buildRangeBarHtml(val, low, high, 145)}</td>
        </tr>
      `;
    };

    return `
      <div style="background: ${headerBgColor || '#4338ca'}; color: #ffffff; padding: 8px 14px; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
        <span>COMPLETE BLOOD COUNT — VISUAL REFERENCE BANDS</span>
        <span style="font-size: 10px; opacity: 0.9;">LINEAR SPECTRUM TRACKING</span>
      </div>
      <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: 12px;" dir="ltr">
        <table style="width: 100%; border-collapse: collapse; text-align: left;">
          <thead>
            <tr style="background: #f1f5f9; color: #334155; font-size: 10.5px; border-bottom: 1px solid #cbd5e1;">
              <th style="padding: 6px 10px;">INVESTIGATION</th>
              <th style="padding: 6px 10px;">RESULT</th>
              <th style="padding: 6px 8px;">UNIT</th>
              <th style="padding: 6px 10px;">REFERENCE INTERVAL</th>
              <th style="padding: 6px 12px;">VISUAL RANGE POSITION</th>
            </tr>
          </thead>
          <tbody>
            ${renderBandRow('WBC (Leukocytes)', parsed.wbc, '10^9/L', wbcLow, wbcHigh, wbcRef)}
            ${renderBandRow('GRA% (Granulocytes %)', parsed.graPct, '%', graPctR.min ?? 35.0, graPctR.max ?? 80.0, graPctR.formatted || '35.0 - 80.0')}
            ${renderBandRow('LYM% (Lymphocytes %)', parsed.lymPct, '%', lymPctR.min ?? 15.0, lymPctR.max ?? 50.0, lymPctR.formatted || '15.0 - 50.0')}
            ${renderBandRow('MID% (Monocytes %)', parsed.midPct, '%', midPctR.min ?? 2.0, midPctR.max ?? 15.0, midPctR.formatted || '2.0 - 15.0')}
            ${renderBandRow('RBC (Erythrocytes)', parsed.rbc, '10^12/L', rbcLow, rbcHigh, rbcRef)}
            ${renderBandRow('HGB (Hemoglobin)', parsed.hgb, 'g/dL', hgbLow, hgbHigh, hgbRef)}
            ${renderBandRow('HCT (Hematocrit)', parsed.hct, '%', hctLow, hctHigh, hctRef)}
            ${renderBandRow('MCV', parsed.mcv, 'fL', mcvLow, mcvHigh, mcvRef)}
            ${renderBandRow('MCH', parsed.mch, 'pg', mchLow, mchHigh, mchRef)}
            ${renderBandRow('MCHC', parsed.mchc, 'g/dL', mchcLow, mchcHigh, mchcRef)}
            ${renderBandRow('RDW%', parsed.rdw, '%', rdwLow, rdwHigh, rdwRef)}
            ${renderBandRow('PLT (Platelets)', parsed.plt, '10^9/L', pltLow, pltHigh, pltRef)}
            ${renderBandRow('MPV', parsed.mpv, 'fL', mpvLow, mpvHigh, mpvRef)}
            ${renderBandRow('PCT', parsed.pct, '%', pctLow, pctHigh, pctRef)}
          </tbody>
        </table>
      </div>
      ${compactAttachedHistogramStrip}
    `;
  }

  // =========================================================================
  // 9. FLAG_FOCUS (Highlights Abnormal H/L Findings + Top Flag Summary)
  // =========================================================================
  if (layout === 'FLAG_FOCUS') {
    const items = [
      { label: 'WBC', val: parsed.wbc, unit: '10^9/L', low: wbcLow, high: wbcHigh, ref: wbcRef },
      { label: 'GRA%', val: parsed.graPct, unit: '%', low: graPctR.min ?? 35.0, high: graPctR.max ?? 80.0, ref: graPctR.formatted || '35.0 - 80.0' },
      { label: 'GRA#', val: parsed.graAbs, unit: '10^9/L', low: graAbsR.min ?? 1.2, high: graAbsR.max ?? 8.0, ref: graAbsR.formatted || '1.2 - 8.0' },
      { label: 'LYM%', val: parsed.lymPct, unit: '%', low: lymPctR.min ?? 15.0, high: lymPctR.max ?? 50.0, ref: lymPctR.formatted || '15.0 - 50.0' },
      { label: 'LYM#', val: parsed.lymAbs, unit: '10^9/L', low: lymAbsR.min ?? 0.9, high: lymAbsR.max ?? 5.0, ref: lymAbsR.formatted || '0.9 - 5.0' },
      { label: 'MID%', val: parsed.midPct, unit: '%', low: midPctR.min ?? 2.0, high: midPctR.max ?? 15.0, ref: midPctR.formatted || '2.0 - 15.0' },
      { label: 'MID#', val: parsed.midAbs, unit: '10^9/L', low: midAbsR.min ?? 0.1, high: midAbsR.max ?? 1.5, ref: midAbsR.formatted || '0.1 - 1.5' },
      { label: 'RBC', val: parsed.rbc, unit: '10^12/L', low: rbcLow, high: rbcHigh, ref: rbcRef },
      { label: 'HGB', val: parsed.hgb, unit: 'g/dL', low: hgbLow, high: hgbHigh, ref: hgbRef },
      { label: 'HCT', val: parsed.hct, unit: '%', low: hctLow, high: hctHigh, ref: hctRef },
      { label: 'MCV', val: parsed.mcv, unit: 'fL', low: mcvLow, high: mcvHigh, ref: mcvRef },
      { label: 'MCH', val: parsed.mch, unit: 'pg', low: mchLow, high: mchHigh, ref: mchRef },
      { label: 'MCHC', val: parsed.mchc, unit: 'g/dL', low: mchcLow, high: mchcHigh, ref: mchcRef },
      { label: 'RDW%', val: parsed.rdw, unit: '%', low: rdwLow, high: rdwHigh, ref: rdwRef },
      { label: 'PLT', val: parsed.plt, unit: '10^9/L', low: pltLow, high: pltHigh, ref: pltRef },
      { label: 'MPV', val: parsed.mpv, unit: 'fL', low: mpvLow, high: mpvHigh, ref: mpvRef },
      { label: 'PCT', val: parsed.pct, unit: '%', low: pctLow, high: pctHigh, ref: pctRef },
      { label: 'PDW%', val: parsed.pdw, unit: '%', low: pdwLow, high: pdwHigh, ref: pdwRef },
    ];

    const flagged = items.filter((it) => evalFlag(it.val, it.low, it.high).isAbnormal);

    const renderFlagRow = (it: typeof items[0]) => {
      const f = evalFlag(it.val, it.low, it.high);
      const rowBg = f.isHigh ? '#fef2f2' : f.isLow ? '#eff6ff' : '#ffffff';
      const statusBadge = f.isHigh
        ? `<span style="background:#dc2626;color:#fff;padding:1px 6px;border-radius:4px;font-size:9.5px;font-weight:900;">HIGH ▲</span>`
        : f.isLow
          ? `<span style="background:#2563eb;color:#fff;padding:1px 6px;border-radius:4px;font-size:9.5px;font-weight:900;">LOW ▼</span>`
          : `<span style="color:#16a34a;font-size:9.5px;font-weight:700;">NORMAL</span>`;
      const flagPad = scaleCbcPad(4, 8);
      const flagUnitPad = scaleCbcPad(4, 6);
      return `
        <tr style="background: ${rowBg}; border-bottom: 1px solid #e2e8f0; font-size: ${specialFormFontSize}px;${cbcRowLhCss}">
          <td style="padding: ${flagPad}; font-weight: 800; color: #0f172a;">${escapeHtml(it.label)}</td>
          <td style="padding: ${flagPad}; font-weight: 900; color: ${f.color};">${f.hasVal ? escapeHtml(it.val) : '-'}</td>
          <td style="padding: ${flagUnitPad};">${statusBadge}</td>
          <td style="padding: ${flagUnitPad}; color: #64748b; font-size: 10.5px;">${escapeHtml(it.unit)}</td>
          <td style="padding: ${flagPad}; color: #334155; font-family: monospace; font-size: 10.5px;">${escapeHtml(it.ref)}</td>
        </tr>
      `;
    };

    return `
      <div style="background: #dc2626; color: #ffffff; padding: 8px 14px; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
        <span>CBC DIAGNOSTIC FLAG SPOTLIGHT REPORT</span>
        <span style="font-size: 10px; background: rgba(255,255,255,0.2); padding: 2px 8px; border-radius: 4px;">${flagged.length} ABNORMAL FLAG(S)</span>
      </div>

      ${flagged.length > 0 ? `
        <div style="background: #fff1f2; border: 1.5px solid #fda4af; border-radius: 6px; padding: 8px 12px; margin-bottom: 10px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center;" dir="ltr">
          <strong style="font-size: 11px; color: #be123c; margin-right: 4px;">⚠️ FLAGGED PARAMETERS:</strong>
          ${flagged.map((fl) => {
            const f = evalFlag(fl.val, fl.low, fl.high);
            return `<span style="background:#ffffff;border:1px solid ${f.color};color:${f.color};padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:800;">${escapeHtml(fl.label)}: ${escapeHtml(fl.val)} ${f.analyzerArrow}</span>`;
          }).join('')}
        </div>
      ` : ''}

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;" dir="ltr">
        <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
          <table style="width: 100%; border-collapse: collapse;">
            <tbody>${items.slice(0, 9).map(renderFlagRow).join('')}</tbody>
          </table>
        </div>
        <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
          <table style="width: 100%; border-collapse: collapse;">
            <tbody>${items.slice(9).map(renderFlagRow).join('')}</tbody>
          </table>
        </div>
      </div>
      ${compactAttachedHistogramStrip}
    `;
  }

  // =========================================================================
  // 10. FULL_DIFFERENTIAL (All 25+ Parameters + 3-Part & 5-Part + NLR/PLR/Mentzer)
  // =========================================================================
  if (layout === 'FULL_DIFFERENTIAL') {
    const neutAbsN = parseFloat(parsed.neutrophilsAbs !== '-' ? parsed.neutrophilsAbs : parsed.graAbs);
    const lymAbsN = parseFloat(parsed.lymphocytesAbs !== '-' ? parsed.lymphocytesAbs : parsed.lymAbs);
    const pltN = parseFloat(parsed.plt);
    const nlr = !isNaN(neutAbsN) && !isNaN(lymAbsN) && lymAbsN > 0 ? (neutAbsN / lymAbsN).toFixed(2) : '-';
    const plr = !isNaN(pltN) && !isNaN(lymAbsN) && lymAbsN > 0 ? (pltN / lymAbsN).toFixed(1) : '-';
    const rbcN = parseFloat(parsed.rbc);
    const mcvN = parseFloat(parsed.mcv);
    const mentzerVal = !isNaN(rbcN) && !isNaN(mcvN) && rbcN > 0 ? (mcvN / rbcN).toFixed(1) : '-';

    return `
      <div style="background: linear-gradient(90deg, ${headerBgColor || '#7c3aed'} 0%, #1e3a8a 100%); color: #ffffff; padding: 8px 14px; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 1}px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
        <span>COMPREHENSIVE HEMATOLOGY REPORT (25+ PARAMETERS &amp; DERIVED INDICES)</span>
        <span style="font-size: 10px; opacity: 0.9;">3-PART + 5-PART + NLR/PLR</span>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 10px;" dir="ltr">
        <!-- Left: Erythroid (8) + Platelets (7) -->
        <div>
          <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: 10px;">
            <div style="background: #f8fafc; padding: 4px 10px; font-weight: 800; font-size: 11px; color: #be123c; border-bottom: 1px solid #cbd5e1;">
              1. ERYTHROCYTE PANEL (8 PARAMETERS)
            </div>
            <table style="width: 100%; border-collapse: collapse;">
              <tbody>
                ${renderCbcRow('RBC', parsed.rbc, '10^12/L', rbcRef, rbcLow, rbcHigh)}
                ${renderCbcRow('HGB', parsed.hgb, 'g/dL', hgbRef, hgbLow, hgbHigh)}
                ${renderCbcRow('HCT', parsed.hct, '%', hctRef, hctLow, hctHigh)}
                ${renderCbcRow('MCV', parsed.mcv, 'fL', mcvRef, mcvLow, mcvHigh)}
                ${renderCbcRow('MCH', parsed.mch, 'pg', mchRef, mchLow, mchHigh)}
                ${renderCbcRow('MCHC', parsed.mchc, 'g/dL', mchcRef, mchcLow, mchcHigh)}
                ${renderCbcRow('RDW% (RDW-CV)', parsed.rdw, '%', rdwRef, rdwLow, rdwHigh)}
                ${renderCbcRow('RDWa (RDW-SD)', parsed.rdwSd, 'fL', rdwSdR.formatted, rdwSdR.min, rdwSdR.max)}
              </tbody>
            </table>
          </div>

          <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
            <div style="background: #f8fafc; padding: 4px 10px; font-weight: 800; font-size: 11px; color: #b45309; border-bottom: 1px solid #cbd5e1;">
              2. EXTENDED PLATELET PANEL (7 PARAMETERS)
            </div>
            <table style="width: 100%; border-collapse: collapse;">
              <tbody>
                ${renderCbcRow('PLT', parsed.plt, '10^9/L', pltRef, pltLow, pltHigh)}
                ${renderCbcRow('MPV', parsed.mpv, 'fL', mpvRef, mpvLow, mpvHigh)}
                ${renderCbcRow('PCT', parsed.pct, '%', pctRef, pctLow, pctHigh)}
                ${renderCbcRow('PDW% (PDW-CV)', parsed.pdw, '%', pdwRef, pdwLow, pdwHigh)}
                ${renderCbcRow('PDWa (PDW-SD)', parsed.pdwSd, 'fL', pdwSdR.formatted, pdwSdR.min, pdwSdR.max)}
                ${renderCbcRow('P-LCR', parsed.plcr, '%', plcrR.formatted, plcrR.min, plcrR.max)}
                ${renderCbcRow('P-LCC', parsed.plcc, '10^9/L', plccR.formatted, plccR.min, plccR.max)}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Right: Leukocytes (WBC + 3-Part + 5-Part + Derived Ratios) -->
        <div>
          <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: 10px;">
            <div style="background: #f8fafc; padding: 4px 10px; font-weight: 800; font-size: 11px; color: #166534; border-bottom: 1px solid #cbd5e1;">
              3. LEUKOCYTES (3-PART &amp; 5-PART DIFFERENTIAL)
            </div>
            <table style="width: 100%; border-collapse: collapse;">
              <tbody>
                ${renderCbcRow('Total WBC', parsed.wbc, '10^9/L', wbcRef, wbcLow, wbcHigh)}
                ${renderDiffRow('GRA% / GRA#', parsed.graPct, graPctR.formatted ? `${graPctR.formatted} %` : '35.0 - 80.0 %', graPctR.min ?? 35.0, graPctR.max ?? 80.0, wbcNum, undefined, parsed.graAbs)}
                ${renderDiffRow('LYM% / LYM#', parsed.lymPct, lymPctR.formatted ? `${lymPctR.formatted} %` : '15.0 - 50.0 %', lymPctR.min ?? 15.0, lymPctR.max ?? 50.0, wbcNum, undefined, parsed.lymAbs)}
                ${renderDiffRow('MID% / MID#', parsed.midPct, midPctR.formatted ? `${midPctR.formatted} %` : '2.0 - 15.0 %', midPctR.min ?? 2.0, midPctR.max ?? 15.0, wbcNum, undefined, parsed.midAbs)}
                ${renderDiffRow('Neutrophils', parsed.neutrophils, neutR.formatted ? `${neutR.formatted} %` : '40.0 - 75.0 %', neutR.min ?? 40.0, neutR.max ?? 75.0, wbcNum, undefined, parsed.neutrophilsAbs)}
                ${renderDiffRow('Lymphocytes', parsed.lymphocytes, lymphR.formatted ? `${lymphR.formatted} %` : '20.0 - 45.0 %', lymphR.min ?? 20.0, lymphR.max ?? 45.0, wbcNum, undefined, parsed.lymphocytesAbs)}
                ${renderDiffRow('Monocytes', parsed.monocytes, monoR.formatted ? `${monoR.formatted} %` : '2.0 - 10.0 %', monoR.min ?? 2.0, monoR.max ?? 10.0, wbcNum, undefined, parsed.monocytesAbs)}
                ${renderDiffRow('Eosinophils', parsed.eosinophils, eosR.formatted ? `${eosR.formatted} %` : '1.0 - 6.0 %', eosR.min ?? 1.0, eosR.max ?? 6.0, wbcNum, undefined, parsed.eosinophilsAbs)}
                ${renderDiffRow('Basophils', parsed.basophils, basoR.formatted ? `${basoR.formatted} %` : '0.0 - 1.0 %', basoR.min ?? 0.0, basoR.max ?? 1.0, wbcNum, undefined, parsed.basophilsAbs)}
              </tbody>
            </table>
          </div>

          <div style="border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 12px; background: #faf5ff;">
            <div style="font-weight: 800; font-size: 11px; color: #6d28d9; margin-bottom: 6px;">
              4. DERIVED CLINICAL HEMATOLOGY INDICES
            </div>
            <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; font-size: 11px;">
              <div style="background: #ffffff; border: 1px solid #e9d5ff; border-radius: 6px; padding: 6px 8px;">
                <span style="color: #64748b; font-size: 9.5px; display: block;">NLR (Neut/Lymph)</span>
                <strong style="color: #0f172a; font-size: 13px;">${nlr}</strong>
                <span style="color: #94a3b8; font-size: 9px; display: block;">Ref: 1.0 - 3.0</span>
              </div>
              <div style="background: #ffffff; border: 1px solid #e9d5ff; border-radius: 6px; padding: 6px 8px;">
                <span style="color: #64748b; font-size: 9.5px; display: block;">PLR (Plt/Lymph)</span>
                <strong style="color: #0f172a; font-size: 13px;">${plr}</strong>
                <span style="color: #94a3b8; font-size: 9px; display: block;">Ref: 50 - 150</span>
              </div>
              <div style="background: #ffffff; border: 1px solid #e9d5ff; border-radius: 6px; padding: 6px 8px;">
                <span style="color: #64748b; font-size: 9.5px; display: block;">Mentzer (MCV/RBC)</span>
                <strong style="color: #0f172a; font-size: 13px;">${mentzerVal}</strong>
                <span style="color: #94a3b8; font-size: 9px; display: block;">&lt;13 Thal / &ge;13 IDA</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      ${
        compactAttachedHistogramStrip ||
        (() => {
          const histStrip = [
            generateHistogramSvg('WBC', (cbc as any).wbcCurve),
            generateHistogramSvg('RBC', (cbc as any).rbcCurve),
            generateHistogramSvg('PLT', (cbc as any).pltCurve),
          ]
            .filter(Boolean)
            .join('');
          return histStrip
            ? `<div style="margin-bottom: 10px; display: flex; gap: 10px;" dir="ltr">${histStrip}</div>`
            : '';
        })()
      }
      
    `;
  }

  // =========================================================================
  // 1. DEFAULT: CLASSIC_5PART (100% Backwards-Compatible with Golden Tests on A4;
  //    Single-Column Unified Table on A5 so 14px + 80%/100%/150% fits cleanly on 1 A5 page without wrapping or shrinking font)
  // =========================================================================
  const nVal = parseFloat(parsed.neutrophils) || 0;
  const lVal = parseFloat(parsed.lymphocytes) || 0;
  const mVal = parseFloat(parsed.monocytes) || 0;
  const eVal = parseFloat(parsed.eosinophils) || 0;
  const bVal = parseFloat(parsed.basophils) || 0;
  const hasDiffData = parsed.neutrophils !== '-' || parsed.lymphocytes !== '-';
  const diffSum = Math.round((nVal + lVal + mVal + eVal + bVal) * 10) / 10;

  if (isA5) {
    const a5CbcLineHeight =
      cbcLineSpacingPct < 100
        ? 1.04
        : cbcLineSpacingPct > 100
          ? 1.2
          : 1.14;
    const a5ColSpan = priorCbcParsed ? 5 : 4;
    const a5SecBarStyle = `padding: 1px 5px; font-weight: 800; font-size: ${Math.max(10, specialFormFontSize - 3)}px; background: #f8fafc; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; text-align: left; line-height: 1.1;`;
    const a5HeadPad = '1.5px 5px';
    const a5HistStrip =
      compactAttachedHistogramStrip ||
      (() => {
        const histStrip = [
          generateHistogramSvg('WBC', (cbc as any).wbcCurve),
          generateHistogramSvg('RBC', (cbc as any).rbcCurve),
          generateHistogramSvg('PLT', (cbc as any).pltCurve),
        ]
          .filter(Boolean)
          .join('');
        return histStrip
          ? `<div style="margin-top: 3px; display: flex; gap: 6px;" dir="ltr">${histStrip}</div>`
          : '';
      })();

    return `
      <!-- CBC Header Banner (A5 Single-Column Layout) -->
      <div style="background: linear-gradient(90deg, #be123c 0%, #e11d48 100%); color: #ffffff; padding: 2px 6px; border-radius: 5px; font-weight: 800; font-size: ${Math.max(10.5, specialFormFontSize - 2.5)}px; margin-bottom: 2px; display: flex; justify-content: space-between; align-items: center; gap: 4px; line-height: 1.15;" dir="ltr">
        <span style="min-width: 0;">COMPLETE BLOOD COUNT (CBC) &amp; 5-PART DIFFERENTIAL</span>
        <span style="font-size: ${Math.max(8.5, specialFormFontSize - 4.5)}px; font-weight: 700; letter-spacing: 0.1px; opacity: 0.95; background: rgba(0,0,0,0.2); padding: 1px 5px; border-radius: 3px; white-space: nowrap; flex-shrink: 0;">REF: ${escapeHtml(demographicBracket.labelEn.toUpperCase())}</span>
      </div>

      <!-- Unified Full-Width A5 CBC Table (zero column-squeeze line-wrapping, preserves exact chosen font size) -->
      <div style="border: 1px solid #cbd5e1; border-radius: 5px; overflow: hidden;" dir="ltr">
        <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px; line-height: ${a5CbcLineHeight}; text-align: left;">
          <thead>
            <tr style="background: #f1f5f9; color: #475569; font-size: ${Math.max(9, specialFormFontSize - 3.5)}px; border-bottom: 1px solid #cbd5e1;">
              <th style="padding: ${a5HeadPad}; text-align: left; width: ${priorCbcParsed ? '42%' : '51%'};">INVESTIGATION</th>
              <th style="padding: ${a5HeadPad}; text-align: left; width: ${priorCbcParsed ? '12%' : '12%'};">RESULT</th>
              ${priorCbcParsed ? `<th style="padding: ${a5HeadPad}; text-align: left; width: 13%;">PREV (${safePriorCbcDate})</th>` : ''}
              <th style="padding: ${a5HeadPad}; text-align: left; width: ${priorCbcParsed ? '13%' : '14%'};">UNIT</th>
              <th style="padding: ${a5HeadPad}; text-align: left; width: ${priorCbcParsed ? '20%' : '23%'};">REFERENCE RANGE</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td colspan="${a5ColSpan}" style="${a5SecBarStyle} color: #be123c; border-top: none;">1. ERYTHROID SERIES &amp; RED CELL INDICES</td>
            </tr>
            ${renderCbcRow('R.B.C (Red Blood Cells)', parsed.rbc, '10^6/uL', rbcRef, rbcLow, rbcHigh, priorCbcParsed?.rbc)}
            ${renderCbcRow('HGB (Hemoglobin)', parsed.hgb, 'g/dL', hgbRef, hgbLow, hgbHigh, priorCbcParsed?.hgb)}
            ${renderCbcRow('HCT / PCV (Hematocrit)', parsed.hct, '%', hctRef, hctLow, hctHigh, priorCbcParsed?.hct)}
            ${renderCbcRow('MCV (Mean Corpuscular Vol)', parsed.mcv, 'fL', mcvRef, mcvLow, mcvHigh, priorCbcParsed?.mcv)}
            ${renderCbcRow('MCH (Mean Corpuscular Hb)', parsed.mch, 'pg', mchRef, mchLow, mchHigh, priorCbcParsed?.mch)}
            ${renderCbcRow('MCHC (Mean Corpuscular Conc)', parsed.mchc, 'g/dL', mchcRef, mchcLow, mchcHigh, priorCbcParsed?.mchc)}
            ${renderCbcRow('RDW-CV (Red Cell Distribution)', parsed.rdw, '%', rdwRef, rdwLow, rdwHigh, priorCbcParsed?.rdw)}
            ${parsed.rdwSd !== '-' ? renderCbcRow('RDWa / RDW-SD', parsed.rdwSd, 'fL', rdwSdR.formatted, rdwSdR.min, rdwSdR.max, priorCbcParsed?.rdwSd) : ''}
            ${mentzerHtml ? `<tr><td colspan="${a5ColSpan}" style="padding: 2px 6px;">${mentzerHtml}</td></tr>` : ''}

            <tr>
              <td colspan="${a5ColSpan}" style="${a5SecBarStyle} color: #b45309;">2. PLATELET INDICES (THROMBOCYTES)</td>
            </tr>
            ${renderCbcRow('PLT (Platelet Count)', parsed.plt, '10^3/uL', pltRef, pltLow, pltHigh, priorCbcParsed?.plt)}
            ${renderCbcRow('MPV (Mean Platelet Volume)', parsed.mpv, 'fL', mpvRef, mpvLow, mpvHigh, priorCbcParsed?.mpv)}
            ${renderCbcRow('PDW (Platelet Dist. Width)', parsed.pdw, '%', pdwRef, pdwLow, pdwHigh, priorCbcParsed?.pdw)}
            ${renderCbcRow('PCT (Plateletcrit)', parsed.pct, '%', pctRef, pctLow, pctHigh, priorCbcParsed?.pct)}
            ${parsed.pdwSd !== '-' ? renderCbcRow('PDWa (PDW-SD)', parsed.pdwSd, 'fL', pdwSdR.formatted, pdwSdR.min, pdwSdR.max, priorCbcParsed?.pdwSd) : ''}
            ${parsed.plcr !== '-' ? renderCbcRow('P-LCR (Large Platelet Ratio)', parsed.plcr, '%', plcrR.formatted, plcrR.min, plcrR.max, priorCbcParsed?.plcr) : ''}
            ${parsed.plcc !== '-' ? renderCbcRow('P-LCC (Large Platelet Count)', parsed.plcc, '10^9/L', plccR.formatted, plccR.min, plccR.max, priorCbcParsed?.plcc) : ''}

            <tr>
              <td colspan="${a5ColSpan}" style="${a5SecBarStyle} color: #166534;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <span>3. TOTAL LEUKOCYTES &amp; 5-PART DIFFERENTIAL</span>
                  ${hasDiffData ? `<span style="font-size: ${Math.max(9.5, specialFormFontSize - 3.5)}px; color: ${Math.abs(diffSum - 100) < 1 ? '#166534' : '#b91c1c'}; font-weight: 800;">5-Part Diff Sum: ${diffSum}%</span>` : ''}
                </div>
              </td>
            </tr>
            ${renderCbcRow('W.B.C (Total Leukocytes)', parsed.wbc, '10^3/uL', wbcRef, wbcLow, wbcHigh, priorCbcParsed?.wbc)}
            <tr style="background: #f8fafc; color: #64748b; font-size: ${Math.max(9, specialFormFontSize - 3.5)}px; border-top: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0;">
              <th style="padding: 1.5px 5px; text-align: left;">DIFFERENTIAL PARAMETER</th>
              <th style="padding: 1.5px 5px; text-align: left;">RELATIVE (%)</th>
              ${priorCbcParsed ? `<th style="padding: 1.5px 5px; text-align: left;">PREV (%)</th>` : ''}
              <th style="padding: 1.5px 5px; text-align: left;">ABSOLUTE</th>
              <th style="padding: 1.5px 5px; text-align: left;">REF. RANGE (%)</th>
            </tr>
            ${renderDiffRow('Neutrophils', parsed.neutrophils, neutR.formatted || '40.0 - 75.0 %', neutR.min ?? 40.0, neutR.max ?? 75.0, wbcNum, priorCbcParsed?.neutrophils, parsed.neutrophilsAbs)}
            ${renderDiffRow('Lymphocytes', parsed.lymphocytes, lymphR.formatted || '20.0 - 45.0 %', lymphR.min ?? 20.0, lymphR.max ?? 45.0, wbcNum, priorCbcParsed?.lymphocytes, parsed.lymphocytesAbs)}
            ${renderDiffRow('Monocytes', parsed.monocytes, monoR.formatted || '2.0 - 10.0 %', monoR.min ?? 2.0, monoR.max ?? 10.0, wbcNum, priorCbcParsed?.monocytes, parsed.monocytesAbs)}
            ${renderDiffRow('Eosinophils', parsed.eosinophils, eosR.formatted || '1.0 - 6.0 %', eosR.min ?? 1.0, eosR.max ?? 6.0, wbcNum, priorCbcParsed?.eosinophils, parsed.eosinophilsAbs)}
            ${renderDiffRow('Basophils', parsed.basophils, basoR.formatted || '0.0 - 1.0 %', basoR.min ?? 0.0, basoR.max ?? 1.0, wbcNum, priorCbcParsed?.basophils, parsed.basophilsAbs)}
          </tbody>
        </table>
      </div>

      ${a5HistStrip}
    `;
  }

  return `
    <!-- CBC Header Banner -->
    <div style="background: linear-gradient(90deg, #be123c 0%, #e11d48 100%); color: #ffffff; padding: 6px 12px; border-radius: 6px; font-weight: 800; font-size: ${specialFormFontSize + 0.5}px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;" dir="ltr">
      <span>COMPLETE BLOOD COUNT (CBC) &amp; 5-PART DIFFERENTIAL</span>
      <span style="font-size: ${Math.max(9.5, specialFormFontSize - 1.5)}px; font-weight: 700; letter-spacing: 0.3px; opacity: 0.95; background: rgba(0,0,0,0.2); padding: 2px 8px; border-radius: 4px;">REF: ${escapeHtml(demographicBracket.labelEn.toUpperCase())}</span>
    </div>

    <!-- 2-Column Clinical Grid -->
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 8px;" dir="ltr">
      <!-- Column 1: Erythroid Series & Platelet Indices -->
      <div>
        <!-- Erythroid Series -->
        <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: 8px;">
          <div style="background: #f8fafc; padding: 5px 10px; font-weight: 800; font-size: ${specialFormFontSize}px; color: #be123c; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;">
            <span>1. ERYTHROID SERIES &amp; RED CELL INDICES</span>
          </div>
          <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px; text-align: left;">
            <thead>
              <tr style="background: #f1f5f9; color: #475569; font-size: ${Math.max(9.5, specialFormFontSize - 1.5)}px; border-bottom: 1px solid #cbd5e1;">
                <th style="padding: 4px 8px; text-align: left;">INVESTIGATION</th>
                <th style="padding: 4px 8px; text-align: left;">RESULT</th>
                ${priorCbcParsed ? `<th style="padding: 4px 8px; text-align: left;">PREVIOUS (${safePriorCbcDate})</th>` : ''}
                <th style="padding: 4px 8px; text-align: left;">UNIT</th>
                <th style="padding: 4px 8px; text-align: left;">REFERENCE RANGE</th>
              </tr>
            </thead>
            <tbody>
              ${renderCbcRow('R.B.C (Red Blood Cells)', parsed.rbc, '10^6/uL', rbcRef, rbcLow, rbcHigh, priorCbcParsed?.rbc)}
              ${renderCbcRow('HGB (Hemoglobin)', parsed.hgb, 'g/dL', hgbRef, hgbLow, hgbHigh, priorCbcParsed?.hgb)}
              ${renderCbcRow('HCT / PCV (Hematocrit)', parsed.hct, '%', hctRef, hctLow, hctHigh, priorCbcParsed?.hct)}
              ${renderCbcRow('MCV (Mean Corpuscular Vol)', parsed.mcv, 'fL', mcvRef, mcvLow, mcvHigh, priorCbcParsed?.mcv)}
              ${renderCbcRow('MCH (Mean Corpuscular Hb)', parsed.mch, 'pg', mchRef, mchLow, mchHigh, priorCbcParsed?.mch)}
              ${renderCbcRow('MCHC (Mean Corpuscular Conc)', parsed.mchc, 'g/dL', mchcRef, mchcLow, mchcHigh, priorCbcParsed?.mchc)}
              ${renderCbcRow('RDW-CV (Red Cell Distribution)', parsed.rdw, '%', rdwRef, rdwLow, rdwHigh, priorCbcParsed?.rdw)}
              ${parsed.rdwSd !== '-' ? renderCbcRow('RDWa / RDW-SD', parsed.rdwSd, 'fL', rdwSdR.formatted, rdwSdR.min, rdwSdR.max, priorCbcParsed?.rdwSd) : ''}
            </tbody>
          </table>
          ${mentzerHtml ? `<div style="padding: 0 8px 6px 8px;">${mentzerHtml}</div>` : ''}
        </div>

        <!-- Platelet Indices -->
        <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
          <div style="background: #f8fafc; padding: 5px 10px; font-weight: 800; font-size: ${specialFormFontSize}px; color: #b45309; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;">
            <span>2. PLATELET INDICES (THROMBOCYTES)</span>
          </div>
          <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px; text-align: left;">
            <thead>
              <tr style="background: #f1f5f9; color: #475569; font-size: ${Math.max(9.5, specialFormFontSize - 1.5)}px; border-bottom: 1px solid #cbd5e1;">
                <th style="padding: 4px 8px; text-align: left;">INVESTIGATION</th>
                <th style="padding: 4px 8px; text-align: left;">RESULT</th>
                ${priorCbcParsed ? `<th style="padding: 4px 8px; text-align: left;">PREVIOUS (${safePriorCbcDate})</th>` : ''}
                <th style="padding: 4px 8px; text-align: left;">UNIT</th>
                <th style="padding: 4px 8px; text-align: left;">REFERENCE RANGE</th>
              </tr>
            </thead>
            <tbody>
              ${renderCbcRow('PLT (Platelet Count)', parsed.plt, '10^3/uL', pltRef, pltLow, pltHigh, priorCbcParsed?.plt)}
              ${renderCbcRow('MPV (Mean Platelet Volume)', parsed.mpv, 'fL', mpvRef, mpvLow, mpvHigh, priorCbcParsed?.mpv)}
              ${renderCbcRow('PDW (Platelet Dist. Width)', parsed.pdw, '%', pdwRef, pdwLow, pdwHigh, priorCbcParsed?.pdw)}
              ${renderCbcRow('PCT (Plateletcrit)', parsed.pct, '%', pctRef, pctLow, pctHigh, priorCbcParsed?.pct)}
              ${parsed.pdwSd !== '-' ? renderCbcRow('PDWa (PDW-SD)', parsed.pdwSd, 'fL', pdwSdR.formatted, pdwSdR.min, pdwSdR.max, priorCbcParsed?.pdwSd) : ''}
              ${parsed.plcr !== '-' ? renderCbcRow('P-LCR (Large Platelet Ratio)', parsed.plcr, '%', plcrR.formatted, plcrR.min, plcrR.max, priorCbcParsed?.plcr) : ''}
              ${parsed.plcc !== '-' ? renderCbcRow('P-LCC (Large Platelet Count)', parsed.plcc, '10^9/L', plccR.formatted, plccR.min, plccR.max, priorCbcParsed?.plcc) : ''}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Column 2: Total Leukocytes & 5-Part Differential -->
      <div>
        <!-- Total WBC & Differential -->
        <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
          <div style="background: #f8fafc; padding: 5px 10px; font-weight: 800; font-size: ${specialFormFontSize}px; color: #166534; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center;">
            <span>3. TOTAL LEUKOCYTES &amp; 5-PART DIFFERENTIAL</span>
          </div>
          <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px; text-align: left;">
            <thead>
              <tr style="background: #f1f5f9; color: #475569; font-size: ${Math.max(9.5, specialFormFontSize - 1.5)}px; border-bottom: 1px solid #cbd5e1;">
                <th style="padding: 4px 8px; text-align: left;">INVESTIGATION</th>
                <th style="padding: 4px 8px; text-align: left;">RESULT</th>
                ${priorCbcParsed ? `<th style="padding: 4px 8px; text-align: left;">PREVIOUS (${safePriorCbcDate})</th>` : ''}
                <th style="padding: 4px 8px; text-align: left;">UNIT</th>
                <th style="padding: 4px 8px; text-align: left;">REFERENCE RANGE</th>
              </tr>
            </thead>
            <tbody>
              ${renderCbcRow('W.B.C (Total Leukocytes)', parsed.wbc, '10^3/uL', wbcRef, wbcLow, wbcHigh, priorCbcParsed?.wbc)}
            </tbody>
          </table>

          <!-- Differential Sub-table -->
          <div style="background: #f8fafc; padding: 4px 10px; font-weight: 700; font-size: ${Math.max(9.5, specialFormFontSize - 1.5)}px; color: #475569; border-top: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between;">
            <span>5-PART DIFFERENTIAL COUNT</span>
            ${hasDiffData ? `<span style="font-size: ${Math.max(9, specialFormFontSize - 2)}px; color: ${Math.abs(diffSum - 100) < 1 ? '#166534' : '#b91c1c'}; font-weight: 800;">Sum: ${diffSum}%</span>` : ''}
          </div>
          <table style="width: 100%; border-collapse: collapse; font-size: ${specialFormFontSize}px; text-align: left;">
            <thead>
              <tr style="background: #ffffff; color: #64748b; font-size: ${Math.max(9, specialFormFontSize - 2)}px; border-bottom: 1px solid #f1f5f9;">
                <th style="padding: 4px 8px; text-align: left;">PARAMETER</th>
                <th style="padding: 4px 8px; text-align: left;">RELATIVE (%)</th>
                ${priorCbcParsed ? `<th style="padding: 4px 8px; text-align: left;">PREV (%)</th>` : ''}
                <th style="padding: 4px 8px; text-align: left;">ABSOLUTE</th>
                <th style="padding: 4px 8px; text-align: left;">REF. RANGE (%)</th>
              </tr>
            </thead>
            <tbody>
              ${renderDiffRow('Neutrophils', parsed.neutrophils, neutR.formatted || '40.0 - 75.0 %', neutR.min ?? 40.0, neutR.max ?? 75.0, wbcNum, priorCbcParsed?.neutrophils, parsed.neutrophilsAbs)}
              ${renderDiffRow('Lymphocytes', parsed.lymphocytes, lymphR.formatted || '20.0 - 45.0 %', lymphR.min ?? 20.0, lymphR.max ?? 45.0, wbcNum, priorCbcParsed?.lymphocytes, parsed.lymphocytesAbs)}
              ${renderDiffRow('Monocytes', parsed.monocytes, monoR.formatted || '2.0 - 10.0 %', monoR.min ?? 2.0, monoR.max ?? 10.0, wbcNum, priorCbcParsed?.monocytes, parsed.monocytesAbs)}
              ${renderDiffRow('Eosinophils', parsed.eosinophils, eosR.formatted || '1.0 - 6.0 %', eosR.min ?? 1.0, eosR.max ?? 6.0, wbcNum, priorCbcParsed?.eosinophils, parsed.eosinophilsAbs)}
              ${renderDiffRow('Basophils', parsed.basophils, basoR.formatted || '0.0 - 1.0 %', basoR.min ?? 0.0, basoR.max ?? 1.0, wbcNum, priorCbcParsed?.basophils, parsed.basophilsAbs)}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- Graphical RBC, PLT & WBC Histograms -->
    ${
      compactAttachedHistogramStrip ||
      (() => {
        const histStrip = [
          generateHistogramSvg('WBC', (cbc as any).wbcCurve),
          generateHistogramSvg('RBC', (cbc as any).rbcCurve),
          generateHistogramSvg('PLT', (cbc as any).pltCurve),
        ]
          .filter(Boolean)
          .join('');
        return histStrip
          ? `<div style="margin-bottom: 4px; display: flex; gap: 10px;" dir="ltr">${histStrip}</div>`
          : '';
      })()
    }
  `;
}
