/**
 * Shared Seminal Fluid Analysis (S.F.A) domain model, serialization,
 * backward-compatible parser, live clinical calculations, and reactive SVG chart builders.
 * Used by both SemenFormModal (live preview) and SfaPrintTemplate (A4/A5 print, PDF, images).
 */

export {
  renderSemenMotilityPieChartSvg,
  renderSemenMorphologyBarChartSvg,
  renderSemenMorphologyDiagramSvg,
  type SemenIllustrationThemeOptions,
  type MorphologyDiagramCategory,
} from './semenSvgIllustrations';

export type SfaReportTemplateId = 'CLASSIC_2PAGE' | 'ADVANCED_3PAGE';

export function normalizeSfaReportTemplate(
  raw: unknown,
  fallback: SfaReportTemplateId = 'ADVANCED_3PAGE'
): SfaReportTemplateId {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'CLASSIC_2PAGE' || s === 'CLASSIC' || s === 'LEGACY_2PAGE') return 'CLASSIC_2PAGE';
  if (s === 'ADVANCED_3PAGE' || s === 'ADVANCED' || s === 'ILLUSTRATED_3PAGE') return 'ADVANCED_3PAGE';
  return fallback;
}

export interface SemenAnalysisData {
  // 1. Collection
  sampleObtainedBy: string;
  abstinenceDays: string;
  collectionTime?: string;

  // 2. Physical / Macroscopic Examination
  volume: string;
  color: string;
  appearance: string;
  liquefactionTime: string;
  viscosity: string;
  reactionPh: string;
  odor: string;

  // 3. Sperm Count & Microscopic Examination
  concentration: string;
  totalCount: string;
  agglutination: string;
  aggregation: string;
  pusCells: string;
  rbcs: string;
  epithelialCells: string;
  immatureGermCells: string; // Displayed as "Spermatogenic cells"
  microorganisms: string;
  fructose?: string;

  // 4. Sperm Vitality (Time-Course Profile)
  vitality30Min: string;
  vitalityViability: string; // After 1 hour % (primary)
  vitality2ndHour: string;
  vitality3rdHour: string;
  vitality4thHour: string;

  // 5. Sperm Motility Assessment (First Hour Profile)
  rapidProgressivePR: string; // Grade A %
  slowProgressivePR: string; // Grade B %
  nonProgressiveNP: string; // Grade C %
  immotileIM: string; // Grade D %
  totalProgressivePR: string; // Grade A + B %
  totalMotility: string; // Grade A + B + C %
  deadFormsFirstHour: string; // Dead forms in first hour %

  // 6. Morphology & Detailed Abnormalities
  normalForms: string; // Normal sperm %
  abnormalForms: string; // Abnormal sperm %
  headDefects: string;
  neckDefects: string;
  tailDefects: string;
  cytoplasmicDroplets: string;

  // 6b. Detailed Sub-Defects (Optional Page 3 Breakdown + Illustrations)
  headTapered?: string;
  headPyriform?: string;
  headRound?: string;
  headAmorphous?: string;
  headVacuolated?: string;
  headOthers?: string;
  neckBent?: string;
  neckAsymmetrical?: string;
  neckThickInsertion?: string;
  neckOthers?: string;
  tailShort?: string;
  tailBent?: string;
  tailCoiled?: string;
  microSpermia?: string;
  includeDetailedMorphologyPage?: boolean;

  // 7. Diagnostic Report (Toggleable Auto / Custom Preset — OFF by default)
  diagnosticReportEnabled?: boolean;
  diagnosticReportMode?: 'AUTO' | 'CUSTOM';
  diagnosticReportText?: string;

  clinicalImpression: string;
  pathologistNotes: string;
}

export const DEFAULT_SEMEN_DATA: SemenAnalysisData = {
  // 1. Collection
  sampleObtainedBy: 'Masturbation',
  abstinenceDays: '3 days',
  collectionTime: '',

  // 2. Macroscopic
  volume: '3.0',
  color: 'Grayish white',
  appearance: 'Homogeneous',
  liquefactionTime: '20 minutes',
  viscosity: 'Normal',
  reactionPh: 'Alkaline',
  odor: 'Characteristic',

  // 3. Microscopic
  concentration: '45',
  totalCount: '135',
  agglutination: '0 %',
  aggregation: 'Nil',
  pusCells: '0-2',
  rbcs: '0-1',
  epithelialCells: 'Nil',
  immatureGermCells: '0-1',
  microorganisms: 'Nil',
  fructose: '',

  // 4. Vitality
  vitality30Min: '',
  vitalityViability: '75',
  vitality2ndHour: '',
  vitality3rdHour: '',
  vitality4thHour: '',

  // 5. Motility (A + B + C + D = 100%)
  rapidProgressivePR: '35',
  slowProgressivePR: '25',
  nonProgressiveNP: '15',
  immotileIM: '25',
  totalProgressivePR: '60',
  totalMotility: '75',
  deadFormsFirstHour: '25',

  // 6. Morphology & Detailed Breakdown
  normalForms: '70',
  abnormalForms: '30',
  headDefects: '',
  neckDefects: '',
  tailDefects: '',
  cytoplasmicDroplets: 'Nil',
  headTapered: '',
  headPyriform: '',
  headRound: '',
  headAmorphous: '',
  headVacuolated: '',
  headOthers: '',
  neckBent: '',
  neckAsymmetrical: '',
  neckThickInsertion: '',
  neckOthers: '',
  tailShort: '',
  tailBent: '',
  tailCoiled: '',
  microSpermia: '',
  includeDetailedMorphologyPage: undefined,

  // 7. Diagnostic Report (inherits global default OFF unless toggled)
  diagnosticReportEnabled: undefined,
  diagnosticReportMode: 'AUTO',
  diagnosticReportText: '',

  clinicalImpression: 'Normozoospermia',
  pathologistNotes: '',
};

export interface SemenMorphologyBreakdown {
  headTotal: number;
  neckTotal: number;
  tailTotal: number;
  microTotal: number;
  headSub: {
    tapered: number;
    pyriform: number;
    round: number;
    amorphous: number;
    vacuolated: number;
    others: number;
  };
  neckSub: {
    bent: number;
    asymmetrical: number;
    thickInsertion: number;
    others: number;
  };
  tailSub: {
    short: number;
    bent: number;
    coiled: number;
  };
  hasDetailedData: boolean;
  shouldRenderMorphologyPage: boolean;
}

export interface SemenDerivedMetrics {
  isAzoospermia: boolean;
  volumeNum: number | null;
  concentrationNum: number | null;
  totalCountNum: number | null;
  totalCountDisplay: string;

  // Vitality
  vitality30MinNum: number | null;
  vitality1stNum: number;
  vitality2ndNum: number | null;
  vitality3rdNum: number | null;
  vitality4thNum: number | null;
  vitality1stMillion: string;
  vitalityCurvePoints: Array<{ label: string; value: number; entered: boolean }>;

  // Motility
  gradeANum: number;
  gradeBNum: number;
  gradeCNum: number;
  gradeDNum: number;
  gradeABNum: number;
  totalMotilityNum: number;
  motilitySum: number;
  deadFormsNum: number;

  gradeAMillion: string;
  gradeBMillion: string;
  gradeCMillion: string;
  gradeDMillion: string;
  gradeABMillion: string;
  totalMotilityMillion: string;
  deadFormsMillion: string;

  // Dynamic Total Number (million/ejaculate)
  gradeAEjac: string;
  gradeBEjac: string;
  gradeCEjac: string;
  gradeDEjac: string;
  gradeABEjac: string;
  totalMotilityEjac: string;
  deadFormsEjac: string;

  // Morphology
  normalFormsNum: number;
  abnormalFormsNum: number;
  morphologyBreakdown: SemenMorphologyBreakdown;

  // Clinical abnormal indicators
  abnormal: {
    volume: boolean;
    color: boolean;
    liquefaction: boolean;
    viscosity: boolean;
    reaction: boolean;
    concentration: boolean;
    totalCount: boolean;
    pus: boolean;
    rbcs: boolean;
    agglutination: boolean;
    spermatogenic: boolean;
    epithelial: boolean;
    vitality: boolean;
    gradeA: boolean;
    gradeAB: boolean;
    deadForms: boolean;
    normalForms: boolean;
  };
}

export function parseNumeric(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .trim();
  if (!s) return null;
  const m = s.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export function parseNonNegativeNumeric(raw: unknown): number | null {
  const n = parseNumeric(raw);
  if (n === null) return null;
  return n < 0 ? null : n;
}

export function formatCleanDecimal(val: number, maxDecimals = 2): string {
  if (!Number.isFinite(val)) return '0';
  const rounded = Number(val.toFixed(maxDecimals));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function clampPct(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

export function calcMillionPerMl(pct: number | null, conc: number | null, isAzoo: boolean): string {
  if (isAzoo) return '0 million/ml';
  if (pct === null || conc === null) return '-';
  const millions = (conc * pct) / 100;
  return `${formatCleanDecimal(millions, 2)} million/ml`;
}

export function calcMillionPerEjac(pct: number | null, totalCount: number | null, isAzoo: boolean): string {
  if (isAzoo) return '0 million/ejac';
  if (pct === null || totalCount === null) return '-';
  const millions = (totalCount * pct) / 100;
  return `${formatCleanDecimal(millions, 2)} million/ejac`;
}

/**
 * Formats HPF ranges consistently like `(2-4) /HPF` while keeping qualitative values like `Nil` clean.
 */
export function formatHpfDisplay(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return 'Nil';
  if (/^(nil|none|absent|not seen|negative|-)$/i.test(s)) return 'Nil';
  if (/\/hpf/i.test(s)) return s;
  if (/^\(.+\)$/.test(s)) return `${s} /HPF`;
  if (/^[\d\s\-–><+.]+$/.test(s)) {
    const clean = s.replace(/\s+/g, '');
    return clean.includes('-') ? `(${clean}) /HPF` : `${clean} /HPF`;
  }
  return s;
}

/**
 * Computes auto-balanced Grade D when Grade A, B, or C changes.
 * Returns updated motility fields cleanly without breaking Azoospermia (0% all) or exceeding 100%.
 */
export function applySemenFieldChange(
  prev: SemenAnalysisData,
  field: keyof SemenAnalysisData,
  value: string,
  options?: { autoBalanceD?: boolean }
): SemenAnalysisData {
  const autoBalanceD = options?.autoBalanceD !== false;
  const updated: SemenAnalysisData = { ...prev, [field]: value };

  const concStr = field === 'concentration' ? value : prev.concentration;
  const concNum = parseNumeric(concStr);
  const isAzoo =
    (concNum !== null && concNum === 0) ||
    /azoo|nil|absent/i.test(String(concStr || ''));

  // 1. Auto calculate Total Count = Concentration * Volume
  if (field === 'concentration' || field === 'volume') {
    const conc = parseNumeric(field === 'concentration' ? value : prev.concentration);
    const vol = parseNumeric(field === 'volume' ? value : prev.volume);
    if (conc !== null && vol !== null) {
      updated.totalCount = formatCleanDecimal(conc * vol, 2);
    } else if (conc === 0) {
      updated.totalCount = '0';
    }
  }

  // 2. Auto calculate Motility Sums + Auto-balance Grade D when A, B, or C changes (clamp A+B+C <= 100%)
  if (
    field === 'rapidProgressivePR' ||
    field === 'slowProgressivePR' ||
    field === 'nonProgressiveNP'
  ) {
    let a = clampPct(parseNonNegativeNumeric(field === 'rapidProgressivePR' ? value : prev.rapidProgressivePR) ?? 0);
    let b = clampPct(parseNonNegativeNumeric(field === 'slowProgressivePR' ? value : prev.slowProgressivePR) ?? 0);
    let c = clampPct(parseNonNegativeNumeric(field === 'nonProgressiveNP' ? value : prev.nonProgressiveNP) ?? 0);

    // Clamp the edited field so A + B + C never exceeds 100%
    if (a + b + c > 100) {
      if (field === 'rapidProgressivePR') {
        a = Math.max(0, Number((100 - b - c).toFixed(1)));
        updated.rapidProgressivePR = formatCleanDecimal(a, 1);
      } else if (field === 'slowProgressivePR') {
        b = Math.max(0, Number((100 - a - c).toFixed(1)));
        updated.slowProgressivePR = formatCleanDecimal(b, 1);
      } else if (field === 'nonProgressiveNP') {
        c = Math.max(0, Number((100 - a - b).toFixed(1)));
        updated.nonProgressiveNP = formatCleanDecimal(c, 1);
      }
    }

    const ab = a + b;
    updated.totalProgressivePR = formatCleanDecimal(ab, 1);
    updated.totalMotility = formatCleanDecimal(ab + c, 1);

    if (autoBalanceD && !isAzoo) {
      const remainingD = Math.max(0, 100 - (a + b + c));
      updated.immotileIM = formatCleanDecimal(remainingD, 1);
    }
  }

  // 3. Auto calculate Dead forms in first hour = 100 - Vitality (1st hour)
  if (field === 'vitalityViability') {
    const vit = parseNumeric(value);
    if (vit !== null && !isAzoo) {
      updated.deadFormsFirstHour = formatCleanDecimal(Math.max(0, 100 - vit), 1);
    } else if (isAzoo) {
      updated.deadFormsFirstHour = '0';
    }
  }

  // 4. Auto calculate Morphology Abnormal = 100 - Normal
  if (field === 'normalForms') {
    const norm = parseNumeric(value);
    if (norm !== null) {
      updated.abnormalForms = formatCleanDecimal(Math.max(0, 100 - norm), 1);
    }
  }

  // 5. Auto-sum Detailed Morphology Sub-Defects into parent Head / Neck / Tail totals
  const headSubFields: Array<keyof SemenAnalysisData> = [
    'headTapered',
    'headPyriform',
    'headRound',
    'headAmorphous',
    'headVacuolated',
    'headOthers',
  ];
  const neckSubFields: Array<keyof SemenAnalysisData> = [
    'neckBent',
    'neckAsymmetrical',
    'neckThickInsertion',
    'neckOthers',
  ];
  const tailSubFields: Array<keyof SemenAnalysisData> = [
    'tailShort',
    'tailBent',
    'tailCoiled',
  ];

  const sumSubFields = (fields: Array<keyof SemenAnalysisData>): string | null => {
    let anyEntered = false;
    let total = 0;
    for (const f of fields) {
      const n = parseNumeric(updated[f]);
      if (n !== null) {
        anyEntered = true;
        total += Math.max(0, n);
      }
    }
    return anyEntered ? formatCleanDecimal(total, 1) : null;
  };

  if (headSubFields.includes(field)) {
    const s = sumSubFields(headSubFields);
    if (s !== null) updated.headDefects = s;
  } else if (neckSubFields.includes(field)) {
    const s = sumSubFields(neckSubFields);
    if (s !== null) updated.neckDefects = s;
  } else if (tailSubFields.includes(field)) {
    const s = sumSubFields(tailSubFields);
    if (s !== null) updated.tailDefects = s;
  }

  return updated;
}

export interface SemenCustomThresholds {
  volumeMin?: number;
  liquefactionMax?: number;
  phMin?: number;
  concentrationMin?: number;
  totalCountMin?: number;
  pusMax?: number;
  rbcMax?: number;
  vitalityMin?: number;
  progressiveABMin?: number;
  totalMotilityMin?: number;
  normalMorphologyMin?: number;
}

export function computeSemenDerivedMetrics(
  data: SemenAnalysisData,
  customThresholds?: SemenCustomThresholds | null
): SemenDerivedMetrics {
  const volumeNum = parseNonNegativeNumeric(data.volume);
  const concentrationNum = parseNonNegativeNumeric(data.concentration);
  // Azoospermia must be tied strictly to measured sperm concentration === 0 (never sticky clinicalImpression text)
  const isAzoospermia =
    (concentrationNum !== null && concentrationNum === 0) ||
    (concentrationNum === null && /azoo|nil|absent/i.test(String(data.concentration || '')));

  const computedTotal =
    concentrationNum !== null && volumeNum !== null
      ? concentrationNum * volumeNum
      : parseNonNegativeNumeric(data.totalCount);
  const explicitTotal = parseNonNegativeNumeric(data.totalCount);
  const totalCountNum = isAzoospermia
    ? 0
    : explicitTotal !== null
      ? explicitTotal
      : computedTotal;
  const totalCountDisplay = isAzoospermia
    ? '0'
    : totalCountNum !== null
      ? formatCleanDecimal(totalCountNum, 2)
      : String(data.totalCount || '0');

  const vitality30MinNum = parseNumeric(data.vitality30Min);
  const vitality1stRaw = parseNumeric(data.vitalityViability);
  const vitality1stNum = isAzoospermia ? 0 : clampPct(vitality1stRaw ?? 0);
  const vitality2ndNum = parseNumeric(data.vitality2ndHour);
  const vitality3rdNum = parseNumeric(data.vitality3rdHour);
  const vitality4thNum = parseNumeric(data.vitality4thHour);

  const vitalityCurvePoints = [
    { label: '30min', value: isAzoospermia ? 0 : clampPct(vitality30MinNum ?? 0), entered: vitality30MinNum !== null },
    { label: '1st', value: vitality1stNum, entered: vitality1stRaw !== null },
    { label: '2nd', value: isAzoospermia ? 0 : clampPct(vitality2ndNum ?? 0), entered: vitality2ndNum !== null },
    { label: '3rd', value: isAzoospermia ? 0 : clampPct(vitality3rdNum ?? 0), entered: vitality3rdNum !== null },
    { label: '4th', value: isAzoospermia ? 0 : clampPct(vitality4thNum ?? 0), entered: vitality4thNum !== null },
  ];

  const gradeANum = isAzoospermia ? 0 : clampPct(parseNumeric(data.rapidProgressivePR) ?? 0);
  const gradeBNum = isAzoospermia ? 0 : clampPct(parseNumeric(data.slowProgressivePR) ?? 0);
  const gradeCNum = isAzoospermia ? 0 : clampPct(parseNumeric(data.nonProgressiveNP) ?? 0);
  const gradeDNum = isAzoospermia ? 0 : clampPct(parseNumeric(data.immotileIM) ?? 0);
  const gradeABNum = clampPct(Number((gradeANum + gradeBNum).toFixed(1)));
  const totalMotilityNum = clampPct(Number((gradeANum + gradeBNum + gradeCNum).toFixed(1)));
  const motilitySum = Number((gradeANum + gradeBNum + gradeCNum + gradeDNum).toFixed(1));

  const deadRaw = parseNumeric(data.deadFormsFirstHour);
  const deadFormsNum = isAzoospermia
    ? 0
    : clampPct(deadRaw !== null ? deadRaw : Math.max(0, 100 - vitality1stNum));

  const normalFormsNum = isAzoospermia ? 0 : clampPct(parseNumeric(data.normalForms) ?? 0);
  const abnormalRaw = parseNumeric(data.abnormalForms);
  const abnormalFormsNum = isAzoospermia
    ? 0
    : clampPct(abnormalRaw !== null ? abnormalRaw : Math.max(0, 100 - normalFormsNum));

  // Abnormal evaluations
  const maxInText = (txt: string): number | null => {
    const nums = String(txt || '').match(/\d+(?:\.\d+)?/g);
    return nums ? Math.max(...nums.map(Number)) : null;
  };
  const colorLower = String(data.color || '').toLowerCase();
  const liqLower = String(data.liquefactionTime || '').toLowerCase();
  const liqNum = parseNumeric(data.liquefactionTime);
  const viscLower = String(data.viscosity || '').toLowerCase();
  const reactLower = String(data.reactionPh || '').toLowerCase();
  const reactNum = parseNumeric(data.reactionPh);
  const pusMax = maxInText(data.pusCells);
  const rbcMax = maxInText(data.rbcs);
  const germMax = maxInText(data.immatureGermCells);
  const aggLower = String(data.agglutination || '').toLowerCase().trim();
  const aggNum = parseNumeric(data.agglutination);

  // WHO 6th Edition (2021) unified clinical cutoffs (overridable via lab-customized S.F.A ranges)
  const volMin = typeof customThresholds?.volumeMin === 'number' ? customThresholds.volumeMin : 1.4;
  const liqMax = typeof customThresholds?.liquefactionMax === 'number' ? customThresholds.liquefactionMax : 60;
  const phMin = typeof customThresholds?.phMin === 'number' ? customThresholds.phMin : 7.2;
  const concMin = typeof customThresholds?.concentrationMin === 'number' ? customThresholds.concentrationMin : 16;
  const totalMin = typeof customThresholds?.totalCountMin === 'number' ? customThresholds.totalCountMin : 39;
  const pusLimit = typeof customThresholds?.pusMax === 'number' ? customThresholds.pusMax : 5;
  const rbcLimit = typeof customThresholds?.rbcMax === 'number' ? customThresholds.rbcMax : 2;
  const vitMin = typeof customThresholds?.vitalityMin === 'number' ? customThresholds.vitalityMin : 54;
  const progABMin = typeof customThresholds?.progressiveABMin === 'number' ? customThresholds.progressiveABMin : 30;
  const totalMotMin = typeof customThresholds?.totalMotilityMin === 'number' ? customThresholds.totalMotilityMin : 42;
  const morphMin = typeof customThresholds?.normalMorphologyMin === 'number' ? customThresholds.normalMorphologyMin : 4;
  const deadMax = Math.max(0, 100 - vitMin);

  const abnormal = {
    volume: volumeNum !== null && (volumeNum < volMin || volumeNum > 6.0),
    color: Boolean(colorLower) && /red|blood|brown|yellow|green|amber/i.test(colorLower),
    liquefaction:
      /delay|incomp|unliq|none/i.test(liqLower) ||
      (liqNum !== null && !liqLower.includes('<') && liqNum > liqMax),
    viscosity:
      Boolean(viscLower) &&
      (/high|hyper|increas|heavy|3\+|4\+|grade\s*\(?[234]\)?/i.test(viscLower) ||
        (/\bviscous\b/i.test(viscLower) && !/slightly|normal/i.test(viscLower))),
    reaction:
      /acid/i.test(reactLower) ||
      (reactNum !== null && reactNum < phMin),
    concentration: isAzoospermia || (concentrationNum !== null && concentrationNum < concMin),
    totalCount: isAzoospermia || (totalCountNum !== null && totalCountNum < totalMin),
    pus: (pusMax !== null && pusMax >= pusLimit) || /many|numerous|packed|\+{2,}/i.test(data.pusCells),
    rbcs: (rbcMax !== null && rbcMax > rbcLimit) || /many|numerous|packed|\+{2,}/i.test(data.rbcs),
    agglutination:
      Boolean(aggLower) &&
      !(
        /^(nil|none|absent|neg|-|0|0\s*%)$/.test(aggLower) ||
        (aggNum !== null && aggNum === 0)
      ),
    spermatogenic: (germMax !== null && germMax > 5) || /many|numerous|packed/i.test(data.immatureGermCells),
    epithelial: /many|numerous|\+{3,}/i.test(data.epithelialCells),
    vitality: !isAzoospermia && vitality1stRaw !== null && vitality1stNum < vitMin,
    gradeA: !isAzoospermia && gradeABNum < progABMin,
    gradeAB: !isAzoospermia && (gradeABNum < progABMin || totalMotilityNum < totalMotMin),
    deadForms: !isAzoospermia && deadFormsNum > deadMax,
    normalForms: !isAzoospermia && normalFormsNum < morphMin,
  };

  const headSub = {
    tapered: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.headTapered) ?? 0),
    pyriform: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.headPyriform) ?? 0),
    round: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.headRound) ?? 0),
    amorphous: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.headAmorphous) ?? 0),
    vacuolated: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.headVacuolated) ?? 0),
    others: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.headOthers) ?? 0),
  };
  const neckSub = {
    bent: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.neckBent) ?? 0),
    asymmetrical: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.neckAsymmetrical) ?? 0),
    thickInsertion: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.neckThickInsertion) ?? 0),
    others: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.neckOthers) ?? 0),
  };
  const tailSub = {
    short: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.tailShort) ?? 0),
    bent: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.tailBent) ?? 0),
    coiled: isAzoospermia ? 0 : Math.max(0, parseNumeric(data.tailCoiled) ?? 0),
  };

  const headSubSum =
    headSub.tapered + headSub.pyriform + headSub.round + headSub.amorphous + headSub.vacuolated + headSub.others;
  const neckSubSum = neckSub.bent + neckSub.asymmetrical + neckSub.thickInsertion + neckSub.others;
  const tailSubSum = tailSub.short + tailSub.bent + tailSub.coiled;

  const headTotal = isAzoospermia
    ? 0
    : Math.max(0, parseNumeric(data.headDefects) ?? headSubSum);
  const neckTotal = isAzoospermia
    ? 0
    : Math.max(0, parseNumeric(data.neckDefects) ?? neckSubSum);
  const tailTotal = isAzoospermia
    ? 0
    : Math.max(0, parseNumeric(data.tailDefects) ?? tailSubSum);
  const microTotal = isAzoospermia ? 0 : Math.max(0, parseNumeric(data.microSpermia) ?? 0);

  const hasDetailedData =
    headTotal > 0 ||
    neckTotal > 0 ||
    tailTotal > 0 ||
    microTotal > 0 ||
    headSubSum > 0 ||
    neckSubSum > 0 ||
    tailSubSum > 0;

  const shouldRenderMorphologyPage =
    data.includeDetailedMorphologyPage === true ||
    (data.includeDetailedMorphologyPage !== false && hasDetailedData);

  const morphologyBreakdown: SemenMorphologyBreakdown = {
    headTotal: Number(headTotal.toFixed(1)),
    neckTotal: Number(neckTotal.toFixed(1)),
    tailTotal: Number(tailTotal.toFixed(1)),
    microTotal: Number(microTotal.toFixed(1)),
    headSub,
    neckSub,
    tailSub,
    hasDetailedData,
    shouldRenderMorphologyPage,
  };

  return {
    isAzoospermia,
    volumeNum,
    concentrationNum,
    totalCountNum,
    totalCountDisplay,
    vitality30MinNum,
    vitality1stNum,
    vitality2ndNum,
    vitality3rdNum,
    vitality4thNum,
    vitality1stMillion: calcMillionPerMl(vitality1stNum, concentrationNum, isAzoospermia),
    vitalityCurvePoints,
    gradeANum,
    gradeBNum,
    gradeCNum,
    gradeDNum,
    gradeABNum,
    totalMotilityNum,
    motilitySum,
    deadFormsNum,
    gradeAMillion: calcMillionPerMl(gradeANum, concentrationNum, isAzoospermia),
    gradeBMillion: calcMillionPerMl(gradeBNum, concentrationNum, isAzoospermia),
    gradeCMillion: calcMillionPerMl(gradeCNum, concentrationNum, isAzoospermia),
    gradeDMillion: calcMillionPerMl(gradeDNum, concentrationNum, isAzoospermia),
    gradeABMillion: calcMillionPerMl(gradeABNum, concentrationNum, isAzoospermia),
    totalMotilityMillion: calcMillionPerMl(totalMotilityNum, concentrationNum, isAzoospermia),
    deadFormsMillion: calcMillionPerMl(deadFormsNum, concentrationNum, isAzoospermia),
    gradeAEjac: calcMillionPerEjac(gradeANum, totalCountNum, isAzoospermia),
    gradeBEjac: calcMillionPerEjac(gradeBNum, totalCountNum, isAzoospermia),
    gradeCEjac: calcMillionPerEjac(gradeCNum, totalCountNum, isAzoospermia),
    gradeDEjac: calcMillionPerEjac(gradeDNum, totalCountNum, isAzoospermia),
    gradeABEjac: calcMillionPerEjac(gradeABNum, totalCountNum, isAzoospermia),
    totalMotilityEjac: calcMillionPerEjac(totalMotilityNum, totalCountNum, isAzoospermia),
    deadFormsEjac: calcMillionPerEjac(deadFormsNum, totalCountNum, isAzoospermia),
    normalFormsNum,
    abnormalFormsNum,
    morphologyBreakdown,
    abnormal,
  };
}

export function serializeSemen(data: SemenAnalysisData): string {
  const parts: string[] = ['[SEMINAL FLUID ANALYSIS - S.F.A (WHO GUIDELINES)]'];

  const collectionTimePart = String(data.collectionTime || '').trim()
    ? ` | Time: ${String(data.collectionTime).trim()}`
    : '';
  parts.push(
    `COLLECTION: Obtained By: ${data.sampleObtainedBy || 'Masturbation'} | Abstinence: ${data.abstinenceDays || '3 days'}${collectionTimePart}`
  );

  parts.push(
    `PHYSICAL: Abstinence: ${data.abstinenceDays || '3 days'} | Volume: ${data.volume} mL | Color: ${data.color} | Appearance: ${data.appearance} | Liquefaction: ${data.liquefactionTime} | Viscosity: ${data.viscosity} | Reaction: ${data.reactionPh} | Odor: ${data.odor}`
  );

  const fructosePart = String(data.fructose || '').trim()
    ? ` | Fructose: ${String(data.fructose).trim()}`
    : '';
  parts.push(
    `COUNT: Concentration: ${data.concentration} M/mL | Total Count: ${data.totalCount} M/ejac | Pus Cells: ${data.pusCells} /HPF | RBCs: ${data.rbcs} /HPF | Agglutination: ${data.agglutination} | Aggregation: ${data.aggregation} | Epith: ${data.epithelialCells} | Spermatogenic Cells: ${data.immatureGermCells} | Bacteria: ${data.microorganisms}${fructosePart}`
  );

  const vitTokens: string[] = [];
  if (String(data.vitality30Min || '').trim()) vitTokens.push(`30min: ${String(data.vitality30Min).trim()}%`);
  vitTokens.push(`1st Hour: ${data.vitalityViability}%`);
  if (String(data.vitality2ndHour || '').trim()) vitTokens.push(`2nd Hour: ${String(data.vitality2ndHour).trim()}%`);
  if (String(data.vitality3rdHour || '').trim()) vitTokens.push(`3rd Hour: ${String(data.vitality3rdHour).trim()}%`);
  if (String(data.vitality4thHour || '').trim()) vitTokens.push(`4th Hour: ${String(data.vitality4thHour).trim()}%`);
  if (String(data.deadFormsFirstHour || '').trim()) vitTokens.push(`Dead Forms: ${String(data.deadFormsFirstHour).trim()}%`);
  parts.push(`VITALITY: ${vitTokens.join(' | ')}`);

  parts.push(
    `MOTILITY: Rapid PR (A): ${data.rapidProgressivePR}% | Slow PR (B): ${data.slowProgressivePR}% | Non-Prog (C): ${data.nonProgressiveNP}% | Immotile (D): ${data.immotileIM}% | Total PR: ${data.totalProgressivePR}% | Total Motility: ${data.totalMotility}% | Vitality: ${data.vitalityViability}%${String(data.deadFormsFirstHour || '').trim() ? ` | Dead Forms: ${String(data.deadFormsFirstHour).trim()}%` : ''}`
  );

  const ercRaw = (data.cytoplasmicDroplets || 'Nil').trim();
  const ercClean = ercRaw.endsWith('%') && !/\d/.test(ercRaw.slice(0, -1))
    ? ercRaw.slice(0, -1).trim()
    : ercRaw;
  const ercFormatted = /^\d+(\.\d+)?$/.test(ercClean) ? `${ercClean}%` : ercClean;

  const morphParts = [
    `Normal Forms: ${data.normalForms}%`,
    `Abnormal Forms: ${data.abnormalForms}%`,
  ];
  if (String(data.headDefects || '').trim()) morphParts.push(`Head Defects: ${String(data.headDefects).replace(/%$/, '').trim()}%`);
  if (String(data.neckDefects || '').trim()) morphParts.push(`Neck Defects: ${String(data.neckDefects).replace(/%$/, '').trim()}%`);
  if (String(data.tailDefects || '').trim()) morphParts.push(`Tail Defects: ${String(data.tailDefects).replace(/%$/, '').trim()}%`);
  if (String(data.microSpermia || '').trim()) morphParts.push(`Micro Spermia: ${String(data.microSpermia).replace(/%$/, '').trim()}%`);
  morphParts.push(`ERC: ${ercFormatted}`);
  parts.push(`MORPHOLOGY: ${morphParts.join(' | ')}`);

  // Detailed sub-defects & Page 3 toggle (emitted cleanly only when configured or entered)
  const detailTokens: string[] = [];
  const pushDetail = (label: string, val?: string) => {
    const clean = String(val || '').replace(/%$/, '').trim();
    if (clean !== '') detailTokens.push(`${label}: ${clean}`);
  };
  pushDetail('HeadTapered', data.headTapered);
  pushDetail('HeadPyriform', data.headPyriform);
  pushDetail('HeadRound', data.headRound);
  pushDetail('HeadAmorphous', data.headAmorphous);
  pushDetail('HeadVacuolated', data.headVacuolated);
  pushDetail('HeadOthers', data.headOthers);
  pushDetail('NeckBent', data.neckBent);
  pushDetail('NeckAsymmetrical', data.neckAsymmetrical);
  pushDetail('NeckThickInsertion', data.neckThickInsertion);
  pushDetail('NeckOthers', data.neckOthers);
  pushDetail('TailShort', data.tailShort);
  pushDetail('TailBent', data.tailBent);
  pushDetail('TailCoiled', data.tailCoiled);
  if (typeof data.includeDetailedMorphologyPage === 'boolean') {
    detailTokens.push(`Page3: ${data.includeDetailedMorphologyPage ? 'ON' : 'OFF'}`);
  }
  if (detailTokens.length > 0) {
    parts.push(`MORPHOLOGY_DETAIL: ${detailTokens.join(' | ')}`);
  }

  if (data.clinicalImpression) {
    parts.push(`IMPRESSION: ${data.clinicalImpression}`);
  }

  if (data.pathologistNotes && data.pathologistNotes.trim()) {
    parts.push(`NOTES: ${data.pathologistNotes.trim()}`);
  }

  // Diagnostic Report metadata (emitted only when explicitly enabled/disabled or customized)
  const diagTextClean = String(data.diagnosticReportText || '').replace(/[\r\n]+/g, ' ').trim();
  if (typeof data.diagnosticReportEnabled === 'boolean' || diagTextClean) {
    const enabledTag =
      typeof data.diagnosticReportEnabled === 'boolean'
        ? (data.diagnosticReportEnabled ? 'ON' : 'OFF')
        : 'INHERIT';
    const modeTag = data.diagnosticReportMode === 'CUSTOM' ? 'CUSTOM' : 'AUTO';
    parts.push(`DIAGNOSTIC_REPORT: Enabled: ${enabledTag} | Mode: ${modeTag} | Text: ${diagTextClean}`);
  }

  return parts.join('\n');
}

export function parseSemen(raw: string): SemenAnalysisData {
  if (
    !raw ||
    (!raw.includes('SEMINAL') &&
      !raw.includes('S.F.A') &&
      !raw.includes('SFA') &&
      !raw.includes('PHYSICAL:') &&
      !raw.includes('MOTILITY:'))
  ) {
    return { ...DEFAULT_SEMEN_DATA };
  }

  const parsed: SemenAnalysisData = { ...DEFAULT_SEMEN_DATA };
  let explicitDeadForms = false;
  const lines = raw.split('\n');

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.toUpperCase().startsWith('COLLECTION:')) {
      const matchVal = (k: string) => {
        const m = trimmed.match(new RegExp(`${k}:\\s*([^|]+)`, 'i'));
        return m ? m[1].trim() : null;
      };
      parsed.sampleObtainedBy = matchVal('Obtained By') || matchVal('Sample obtained by') || parsed.sampleObtainedBy;
      parsed.abstinenceDays = matchVal('Abstinence') || parsed.abstinenceDays;
      const colTime = matchVal('Time');
      if (colTime !== null) parsed.collectionTime = colTime;
    } else if (trimmed.toUpperCase().startsWith('PHYSICAL:')) {
      const matchVal = (k: string) => {
        const m = trimmed.match(new RegExp(`${k}:\\s*([^|]+)`, 'i'));
        return m ? m[1].trim() : null;
      };
      parsed.abstinenceDays = matchVal('Abstinence') || parsed.abstinenceDays;
      parsed.volume = (matchVal('Volume') || parsed.volume).replace(/mL/i, '').trim();
      parsed.color = matchVal('Color') || parsed.color;
      parsed.appearance = matchVal('Appearance') || parsed.appearance;
      parsed.liquefactionTime = matchVal('Liquefaction') || parsed.liquefactionTime;
      parsed.viscosity = matchVal('Viscosity') || parsed.viscosity;
      parsed.reactionPh = matchVal('Reaction') || matchVal('pH') || parsed.reactionPh;
      parsed.odor = matchVal('Odor') || parsed.odor;
    } else if (trimmed.toUpperCase().startsWith('COUNT:')) {
      const matchVal = (k: string) => {
        const m = trimmed.match(new RegExp(`${k}:\\s*([^|]+)`, 'i'));
        return m ? m[1].trim() : null;
      };
      parsed.concentration = (matchVal('Concentration') || parsed.concentration).replace(/M\/mL|million\/ml/gi, '').trim();
      parsed.totalCount = (matchVal('Total Count') || parsed.totalCount).replace(/M\/ejac|million\/ejaculate/gi, '').trim();
      parsed.pusCells = (matchVal('Pus Cells') || matchVal('Pus') || parsed.pusCells).replace(/\/HPF/gi, '').trim();
      parsed.rbcs = (matchVal('RBCs') || parsed.rbcs).replace(/\/HPF/gi, '').trim();
      parsed.agglutination = matchVal('Agglutination') || parsed.agglutination;
      parsed.aggregation = matchVal('Aggregation') || parsed.aggregation;
      parsed.epithelialCells = matchVal('Epith(?:elial)?(?:\\s*Cells)?') || parsed.epithelialCells;
      parsed.immatureGermCells = (
        matchVal('Spermatogenic Cells') ||
        matchVal('Germ Cells') ||
        parsed.immatureGermCells
      )
        .replace(/\/HPF/gi, '')
        .trim();
      parsed.microorganisms = matchVal('Bacteria') || matchVal('Microorganisms') || parsed.microorganisms;
      const fruc = matchVal('Fructose');
      if (fruc !== null) parsed.fructose = fruc;
    } else if (trimmed.toUpperCase().startsWith('VITALITY:')) {
      const matchVal = (k: string) => {
        const m = trimmed.match(new RegExp(`${k}:\\s*([^%|]+)`, 'i'));
        return m ? m[1].trim() : null;
      };
      const v30 = matchVal('30min');
      const v1 = matchVal('1st Hour') || matchVal('After 1 hour');
      const v2 = matchVal('2nd Hour');
      const v3 = matchVal('3rd Hour');
      const v4 = matchVal('4th Hour');
      const dead = matchVal('Dead Forms(?:\\s*\\([^)]*\\))?');
      if (v30 !== null && v30 !== '-') parsed.vitality30Min = v30;
      if (v1 !== null && v1 !== '-') parsed.vitalityViability = v1;
      if (v2 !== null && v2 !== '-') parsed.vitality2ndHour = v2;
      if (v3 !== null && v3 !== '-') parsed.vitality3rdHour = v3;
      if (v4 !== null && v4 !== '-') parsed.vitality4thHour = v4;
      if (dead !== null && dead !== '-') {
        parsed.deadFormsFirstHour = dead;
        explicitDeadForms = true;
      }
    } else if (trimmed.toUpperCase().startsWith('MOTILITY:')) {
      const matchVal = (k: string) => {
        const m = trimmed.match(new RegExp(`${k}:\\s*([^%|]+)`, 'i'));
        return m ? m[1].trim() : null;
      };
      parsed.rapidProgressivePR = matchVal('Rapid PR \\(A\\)') || matchVal('Grade A') || parsed.rapidProgressivePR;
      parsed.slowProgressivePR = matchVal('Slow PR \\(B\\)') || matchVal('Grade B') || parsed.slowProgressivePR;
      parsed.nonProgressiveNP = matchVal('Non-Prog \\(C\\)') || matchVal('Grade C') || parsed.nonProgressiveNP;
      parsed.immotileIM = matchVal('Immotile \\(D\\)') || matchVal('Grade D') || parsed.immotileIM;
      parsed.totalProgressivePR = matchVal('Total PR') || matchVal('Grade A\\+B') || parsed.totalProgressivePR;
      parsed.totalMotility = matchVal('Total Motility') || parsed.totalMotility;
      const motVit = matchVal('Vitality');
      if (motVit !== null) parsed.vitalityViability = motVit;
      const motDead = matchVal('Dead Forms');
      if (motDead !== null) {
        parsed.deadFormsFirstHour = motDead;
        explicitDeadForms = true;
      }
    } else if (trimmed.toUpperCase().startsWith('MORPHOLOGY_DETAIL:')) {
      const matchVal = (k: string) => {
        const m = trimmed.match(new RegExp(`${k}:\\s*([^|]+)`, 'i'));
        return m ? m[1].trim() : null;
      };
      const assignSub = (key: keyof SemenAnalysisData, label: string) => {
        const v = matchVal(label);
        if (v !== null) (parsed as any)[key] = v.replace(/%$/, '').trim();
      };
      assignSub('headTapered', 'HeadTapered');
      assignSub('headPyriform', 'HeadPyriform');
      assignSub('headRound', 'HeadRound');
      assignSub('headAmorphous', 'HeadAmorphous');
      assignSub('headVacuolated', 'HeadVacuolated');
      assignSub('headOthers', 'HeadOthers');
      assignSub('neckBent', 'NeckBent');
      assignSub('neckAsymmetrical', 'NeckAsymmetrical');
      assignSub('neckThickInsertion', 'NeckThickInsertion');
      assignSub('neckOthers', 'NeckOthers');
      assignSub('tailShort', 'TailShort');
      assignSub('tailBent', 'TailBent');
      assignSub('tailCoiled', 'TailCoiled');
      const p3 = matchVal('Page3');
      if (p3) {
        parsed.includeDetailedMorphologyPage = p3.toUpperCase() === 'ON';
      }
    } else if (trimmed.toUpperCase().startsWith('MORPHOLOGY:')) {
      const matchVal = (k: string) => {
        const m = trimmed.match(new RegExp(`${k}:\\s*([^%|]+)`, 'i'));
        return m ? m[1].trim() : null;
      };
      parsed.normalForms = matchVal('Normal Forms') || parsed.normalForms;
      parsed.abnormalForms = matchVal('Abnormal Forms') || parsed.abnormalForms;
      parsed.headDefects = matchVal('Head Defects') ?? '';
      parsed.neckDefects = matchVal('Neck Defects') ?? '';
      parsed.tailDefects = matchVal('Tail Defects') ?? '';
      const microVal = matchVal('Micro Spermia');
      if (microVal !== null) parsed.microSpermia = microVal;
      const rawErc = matchVal('ERC');
      if (rawErc !== null) {
        parsed.cytoplasmicDroplets = rawErc.replace(/%$/, '').trim();
      }
    } else if (trimmed.toUpperCase().startsWith('IMPRESSION:')) {
      parsed.clinicalImpression = trimmed.replace(/^IMPRESSION:/i, '').trim();
    } else if (trimmed.toUpperCase().startsWith('NOTES:')) {
      parsed.pathologistNotes = trimmed.replace(/^NOTES?:/i, '').trim();
    } else if (trimmed.toUpperCase().startsWith('DIAGNOSTIC_REPORT:')) {
      const enabledM = trimmed.match(/Enabled:\s*(ON|OFF|INHERIT)/i);
      if (enabledM) {
        const tag = enabledM[1].toUpperCase();
        parsed.diagnosticReportEnabled = tag === 'ON' ? true : tag === 'OFF' ? false : undefined;
      }
      const modeM = trimmed.match(/Mode:\s*(AUTO|CUSTOM)/i);
      if (modeM) {
        parsed.diagnosticReportMode = modeM[1].toUpperCase() === 'CUSTOM' ? 'CUSTOM' : 'AUTO';
      }
      const textM = trimmed.match(/Text:\s*(.*)$/i);
      if (textM) {
        parsed.diagnosticReportText = textM[1].trim();
      }
    }
  }

  // Derive deadFormsFirstHour for legacy stored records that didn't save it explicitly
  if (!explicitDeadForms) {
    const concNum = parseNumeric(parsed.concentration);
    const isAzoo = (concNum !== null && concNum === 0) || /azoo|nil/i.test(parsed.concentration);
    if (isAzoo) {
      parsed.deadFormsFirstHour = '0';
    } else {
      const vit = parseNumeric(parsed.vitalityViability);
      parsed.deadFormsFirstHour = vit !== null ? formatCleanDecimal(Math.max(0, 100 - vit), 1) : '25';
    }
  }

  return parsed;
}

// =========================================================================
// REACTIVE VECTOR CHART & GRAPHIC GENERATORS (Shared by Print + Live Preview)
// =========================================================================

export interface SemenSvgThemeOptions {
  accentColor?: string;
  compact?: boolean;
  darkUi?: boolean;
}

/**
 * 1. Reactive Sperm Vitality Time-Course Curve (30min, 1st, 2nd, 3rd, 4th hour vs 0-100%)
 * Matches the reference report's Page 1 bottom-left Vitality chart with crisp typography and reactive curve.
 */
export function renderSemenVitalityCurveSvg(
  metrics: SemenDerivedMetrics,
  options?: SemenSvgThemeOptions
): string {
  const compact = Boolean(options?.compact);
  const darkUi = Boolean(options?.darkUi);
  const accent = options?.accentColor || '#0f172a';
  const axisCol = darkUi ? '#94a3b8' : '#334155';
  const textCol = darkUi ? '#e2e8f0' : '#0f172a';
  const mutedCol = darkUi ? '#94a3b8' : '#64748b';
  const gridCol = darkUi ? 'rgba(148,163,184,0.18)' : '#e2e8f0';
  const curveCol = metrics.abnormal.vitality ? '#dc2626' : accent;

  const w = 310;
  const h = 156;
  const maxH = compact ? 112 : 148;
  const padL = 34;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const pts = metrics.vitalityCurvePoints;
  const stepX = plotW / (pts.length - 1);
  const yForPct = (pct: number) => padT + plotH - (clampPct(pct) / 100) * plotH;

  const coords = pts.map((p, idx) => ({
    ...p,
    x: padL + idx * stepX,
    y: yForPct(p.value),
  }));

  const polylineStr = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const baselineY = (padT + plotH).toFixed(1);
  const areaPath =
    `M ${coords[0].x.toFixed(1)},${baselineY} ` +
    coords.map((c) => `L ${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ') +
    ` L ${coords[coords.length - 1].x.toFixed(1)},${baselineY} Z`;

  const yTicks = [0, 20, 40, 60, 80, 100];
  const y60 = yForPct(60).toFixed(1);

  return `
    <svg width="100%" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" style="display: block; width: 100%; height: auto; max-height: ${maxH}px; overflow: visible;" aria-label="Sperm Vitality Curve">
      <!-- Subtle horizontal gridlines -->
      ${yTicks
        .filter((t) => t > 0)
        .map((t) => {
          const y = yForPct(t).toFixed(1);
          return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="${gridCol}" stroke-width="0.7" stroke-dasharray="2,2" />`;
        })
        .join('')}

      <!-- Subtle Normal >60% threshold line -->
      <line x1="${padL}" y1="${y60}" x2="${w - padR}" y2="${y60}" stroke="${accent}" stroke-opacity="0.25" stroke-width="0.9" stroke-dasharray="3,3" />

      <!-- Y Axis & Ticks -->
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="${axisCol}" stroke-width="1.2" />
      ${yTicks
        .map((t) => {
          const y = yForPct(t);
          return `
            <line x1="${padL - 4}" y1="${y.toFixed(1)}" x2="${padL}" y2="${y.toFixed(1)}" stroke="${axisCol}" stroke-width="1" />
            <text x="${padL - 7}" y="${(y + 3.2).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="600" fill="${textCol}">${t}</text>
          `;
        })
        .join('')}

      <!-- X Axis & Ticks -->
      <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="${axisCol}" stroke-width="1.2" />
      ${coords
        .map(
          (c) => `
            <line x1="${c.x.toFixed(1)}" y1="${(padT + plotH).toFixed(1)}" x2="${c.x.toFixed(1)}" y2="${(padT + plotH + 4).toFixed(1)}" stroke="${axisCol}" stroke-width="1" />
            <text x="${c.x.toFixed(1)}" y="${(padT + plotH + 16).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="${textCol}">${c.label}</text>
          `
        )
        .join('')}

      <!-- Area fill under curve -->
      <path d="${areaPath}" fill="${curveCol}" fill-opacity="0.11" />

      <!-- Reactive Vitality Polyline -->
      <polyline points="${polylineStr}" fill="none" stroke="${curveCol}" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" />

      <!-- Data point markers for active entered values -->
      ${coords
        .filter((c) => c.value > 0)
        .map(
          (c) => `
            <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="2.8" fill="${curveCol}" stroke="${darkUi ? '#0f172a' : '#ffffff'}" stroke-width="1.2" />
          `
        )
        .join('')}

      <!-- Reference label (Top-Right inside plot, matching reference image) -->
      <text x="${w - padR - 4}" y="${padT + 14}" text-anchor="end" font-size="10.5" font-weight="700" fill="${textCol}">Vitality</text>
      <text x="${w - padR - 4}" y="${padT + 27}" text-anchor="end" font-size="9.5" font-weight="600" fill="${metrics.abnormal.vitality ? '#dc2626' : mutedCol}">Normal &gt;60%</text>
    </svg>
  `.trim();
}

/**
 * 2. Reactive Fertilization / Ovum & Spermatozoa Illustration + Live Vitality %
 * Matches Page 1 bottom-right graphic in the reference image and visually reacts to vitality %.
 */
export function renderSemenVitalityOvumSvg(
  metrics: SemenDerivedMetrics,
  options?: SemenSvgThemeOptions
): string {
  const compact = Boolean(options?.compact);
  const darkUi = Boolean(options?.darkUi);
  const accent = options?.accentColor || '#334155';
  const vit = metrics.vitality1stNum;
  const pctColor = metrics.isAzoospermia
    ? (darkUi ? '#94a3b8' : '#64748b')
    : metrics.abnormal.vitality
      ? '#dc2626'
      : (darkUi ? '#f8fafc' : '#0f172a');

  // Subtle reactive progress arc around ovum proportional to vitality %
  const outerR = 39;
  const circumference = 2 * Math.PI * outerR;
  const dashOffset = circumference * (1 - clampPct(vit) / 100);

  // Sperm activity reactivity based on vitality percentage
  const spermOpacities: [number, number, number] = metrics.isAzoospermia || vit <= 0
    ? [0.14, 0.14, 0.14]
    : vit >= 60
      ? [0.82, 0.92, 0.82]
      : vit >= 30
        ? [0.78, 0.82, 0.28]
        : [0.24, 0.72, 0.22];

  const baseTone = darkUi ? '#cbd5e1' : '#64748b';
  const softTone = darkUi ? 'rgba(203,213,225,0.22)' : '#e2e8f0';
  const midTone = darkUi ? 'rgba(203,213,225,0.36)' : '#cbd5e1';
  const nucleusTone = darkUi ? '#94a3b8' : '#475569';
  const w = 220;
  const h = 158;
  const maxH = compact ? 112 : 148;

  return `
    <svg width="100%" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" style="display: block; width: auto; max-width: 100%; height: auto; max-height: ${maxH}px; margin: 0 auto;" aria-label="Sperm Vitality Visual ${vit}%">
      <!-- Live Vitality Percentage Readout (Top-Right, matching reference image) -->
      <text x="${w - 8}" y="22" text-anchor="end" font-size="13.5" font-weight="800" fill="${pctColor}">${formatCleanDecimal(vit, 1)} %</text>

      <!-- Ovum Group -->
      <g transform="translate(106, 56)">
        <!-- Outer Corona Radiata Segmented Ring -->
        <circle cx="0" cy="0" r="${outerR}" fill="${softTone}" stroke="${midTone}" stroke-width="11" stroke-dasharray="10 4.5" opacity="0.88" />
        <!-- Reactive Vitality Progress Ring -->
        <circle
          cx="0"
          cy="0"
          r="${outerR}"
          fill="none"
          stroke="${metrics.abnormal.vitality ? '#dc2626' : accent}"
          stroke-opacity="${metrics.isAzoospermia ? 0.15 : 0.42}"
          stroke-width="2.6"
          stroke-dasharray="${circumference.toFixed(1)}"
          stroke-dashoffset="${dashOffset.toFixed(1)}"
          transform="rotate(-90)"
          stroke-linecap="round"
        />
        <!-- Zona Pellucida & Cytoplasm -->
        <circle cx="0" cy="0" r="27" fill="${midTone}" opacity="0.65" />
        <circle cx="0" cy="0" r="19" fill="${softTone}" opacity="0.92" />
        <!-- Central Nucleus -->
        <circle cx="0" cy="0" r="9.5" fill="${nucleusTone}" opacity="0.82" />
        <circle cx="-2.5" cy="-2.5" r="2.6" fill="${darkUi ? '#e2e8f0' : '#f8fafc'}" opacity="0.45" />
      </g>

      <!-- Swimming Spermatozoa approaching the Ovum (reacting to vitality %) -->
      <!-- Left Sperm -->
      <g opacity="${spermOpacities[0]}" fill="${baseTone}" stroke="${baseTone}">
        <ellipse cx="73" cy="112" rx="6.2" ry="9.5" transform="rotate(34 73 112)" stroke="none" />
        <path d="M 67 120 C 60 126, 65 134, 57 139 C 51 143, 52 148, 48 151" fill="none" stroke-width="2.7" stroke-linecap="round" />
      </g>

      <!-- Center Active Sperm -->
      <g opacity="${spermOpacities[1]}" fill="${metrics.abnormal.vitality ? '#dc2626' : accent}" stroke="${metrics.abnormal.vitality ? '#dc2626' : accent}">
        <ellipse cx="106" cy="96" rx="5.5" ry="9.2" stroke="none" />
        <path d="M 106 105 C 101 114, 112 121, 105 130 C 100 137, 108 143, 104 150" fill="none" stroke-width="2.7" stroke-linecap="round" />
      </g>

      <!-- Right Sperm -->
      <g opacity="${spermOpacities[2]}" fill="${baseTone}" stroke="${baseTone}">
        <ellipse cx="141" cy="114" rx="6.2" ry="9.5" transform="rotate(-32 141 114)" stroke="none" />
        <path d="M 146 122 C 153 128, 148 135, 156 140 C 161 144, 159 148, 163 151" fill="none" stroke-width="2.7" stroke-linecap="round" />
      </g>

      <!-- Subtle floating micro-dots matching original visual motif -->
      <circle cx="155" cy="94" r="3.4" fill="${midTone}" opacity="0.7" />
      <circle cx="164" cy="103" r="2.6" fill="${midTone}" opacity="0.55" />
      <circle cx="62" cy="98" r="2.6" fill="${midTone}" opacity="0.55" />
    </svg>
  `.trim();
}

/**
 * 3. Reactive First-Hour Sperm Motility Bar Chart (Grade A, B, C, D vs 0-100%)
 * Matches Page 2 upper-right chart in the reference image and dynamically reflects A/B/C/D %.
 */
export function renderSemenMotilityBarChartSvg(
  metrics: SemenDerivedMetrics,
  options?: SemenSvgThemeOptions
): string {
  const compact = Boolean(options?.compact);
  const darkUi = Boolean(options?.darkUi);
  const accent = options?.accentColor || '#0f172a';
  const axisCol = darkUi ? '#94a3b8' : '#334155';
  const textCol = darkUi ? '#e2e8f0' : '#0f172a';
  const mutedCol = darkUi ? '#94a3b8' : '#475569';
  const gridCol = darkUi ? 'rgba(148,163,184,0.18)' : '#e2e8f0';

  const w = 290;
  const h = 168;
  const maxH = compact ? 130 : 168;
  const padL = 34;
  const padR = 14;
  const padT = 18;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const bars = [
    { label: 'Grade A', value: metrics.gradeANum, fill: accent, fillOpacity: darkUi ? 0.45 : 0.22 },
    { label: 'Grade B', value: metrics.gradeBNum, fill: accent, fillOpacity: darkUi ? 0.36 : 0.18 },
    { label: 'Grade C', value: metrics.gradeCNum, fill: '#64748b', fillOpacity: darkUi ? 0.34 : 0.16 },
    { label: 'Grade D', value: metrics.gradeDNum, fill: '#475569', fillOpacity: darkUi ? 0.30 : 0.14 },
  ];

  const yForPct = (pct: number) => padT + plotH - (clampPct(pct) / 100) * plotH;
  const yTicks = [0, 20, 40, 60, 80, 100];
  const slotW = plotW / bars.length;
  const barW = Math.min(28, slotW * 0.46);

  return `
    <svg width="100%" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" style="display: block; width: 100%; height: auto; max-height: ${maxH}px; overflow: visible;" aria-label="Sperm Motility First Hour Bar Chart">
      <!-- Subtle horizontal gridlines -->
      ${yTicks
        .filter((t) => t > 0)
        .map((t) => {
          const y = yForPct(t).toFixed(1);
          return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="${gridCol}" stroke-width="0.7" stroke-dasharray="2,2" />`;
        })
        .join('')}

      <!-- Y Axis & Ticks -->
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="${axisCol}" stroke-width="1.2" />
      ${yTicks
        .map((t) => {
          const y = yForPct(t);
          return `
            <line x1="${padL - 4}" y1="${y.toFixed(1)}" x2="${padL}" y2="${y.toFixed(1)}" stroke="${axisCol}" stroke-width="1" />
            <text x="${padL - 7}" y="${(y + 3.2).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="600" fill="${textCol}">${t}</text>
          `;
        })
        .join('')}

      <!-- X Axis -->
      <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="${axisCol}" stroke-width="1.2" />

      <!-- Reactive Vertical Bars -->
      ${bars
        .map((bar, idx) => {
          const centerX = padL + slotW * idx + slotW / 2;
          const x = centerX - barW / 2;
          const topY = yForPct(bar.value);
          const barH = Math.max(0, padT + plotH - topY);
          return `
            <rect
              data-grade="${bar.label}"
              x="${x.toFixed(1)}"
              y="${topY.toFixed(1)}"
              width="${barW.toFixed(1)}"
              height="${barH.toFixed(1)}"
              fill="${bar.fill}"
              fill-opacity="${bar.fillOpacity}"
              stroke="${axisCol}"
              stroke-width="1.15"
              rx="1.5"
            />
            ${bar.value > 0 ? `<text x="${centerX.toFixed(1)}" y="${Math.max(padT + 9, topY - 4).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${textCol}">${formatCleanDecimal(bar.value, 1)}%</text>` : ''}
            <line x1="${centerX.toFixed(1)}" y1="${(padT + plotH).toFixed(1)}" x2="${centerX.toFixed(1)}" y2="${(padT + plotH + 4).toFixed(1)}" stroke="${axisCol}" stroke-width="1" />
            <text x="${centerX.toFixed(1)}" y="${(padT + plotH + 16).toFixed(1)}" text-anchor="middle" font-size="9.2" font-weight="600" fill="${textCol}">${bar.label}</text>
          `;
        })
        .join('')}

      <!-- Top-right "First hour" label matching reference image -->
      <text x="${w - padR - 4}" y="${padT + 14}" text-anchor="end" font-size="10" font-weight="700" fill="${mutedCol}">First hour</text>
    </svg>
  `.trim();
}
