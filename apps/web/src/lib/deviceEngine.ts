import { formatEnglishTime } from './formatters';

export interface ParsedItem {
  testCode: string;
  testName?: string;
  value: string;
  unit?: string;
  flags?: string; // H, L, N, A, HH, LL, CRIT
  isAbnormal?: boolean;
  isCritical?: boolean;
  timestamp?: string;
}

export interface CbcHistogramData {
  wbc?: number[];
  rbc?: number[];
  plt?: number[];
}

export interface ParsedAnalyzerMessage {
  protocol: 'ASTM_1394' | 'HL7_V2' | 'CSV_DELIMITED' | 'CUSTOM_TEXT';
  sampleNumber?: number;
  sampleBarcode?: string;
  alternateSampleBarcodes?: string[];
  patientName?: string;
  patientId?: string;
  messageType?: string;
  isControlOrCalibration?: boolean;
  timestamp?: Date;
  items: ParsedItem[];
  histograms?: CbcHistogramData;
  rawMessage: string;
}

export const MAX_CBC_HISTOGRAM_POINTS = 256;

/**
 * Sanitizes and bounds a single histogram curve to finite non-negative numbers
 * with at most `maxPoints` (default 256) buckets via bucket averaging.
 */
export function sanitizeHistogramCurve(
  rawPoints: unknown,
  maxPoints = MAX_CBC_HISTOGRAM_POINTS
): number[] | undefined {
  if (!rawPoints) return undefined;
  let source: number[];
  if (rawPoints instanceof Uint8Array) {
    source = Array.from(rawPoints);
  } else if (Array.isArray(rawPoints)) {
    source = rawPoints.map((v) => Number(v));
  } else {
    return undefined;
  }

  const cleaned: number[] = [];
  for (const n of source) {
    if (Number.isFinite(n) && n >= 0) {
      cleaned.push(Math.min(1_000_000, Math.round(n * 100) / 100));
    }
  }

  if (cleaned.length < 4 || !cleaned.some((n) => n > 0)) {
    return undefined;
  }

  const cap = Math.max(8, Math.min(MAX_CBC_HISTOGRAM_POINTS, Math.trunc(maxPoints || MAX_CBC_HISTOGRAM_POINTS)));
  if (cleaned.length <= cap) {
    return cleaned;
  }

  const downsampled: number[] = [];
  const step = cleaned.length / cap;
  for (let i = 0; i < cap; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end && j < cleaned.length; j++) {
      sum += cleaned[j];
      count++;
    }
    downsampled.push(count > 0 ? Math.round((sum / count) * 100) / 100 : 0);
  }
  return downsampled;
}

/**
 * Sanitizes a full WBC/RBC/PLT histogram object, returning null if no valid curves exist.
 */
export function sanitizeHistograms(
  histograms?: CbcHistogramData | null,
  maxPoints = MAX_CBC_HISTOGRAM_POINTS
): CbcHistogramData | null {
  if (!histograms || typeof histograms !== 'object') return null;
  const wbc = sanitizeHistogramCurve((histograms as any).wbc, maxPoints);
  const rbc = sanitizeHistogramCurve((histograms as any).rbc, maxPoints);
  const plt = sanitizeHistogramCurve((histograms as any).plt, maxPoints);
  if (!wbc && !rbc && !plt) return null;
  return {
    ...(wbc ? { wbc } : {}),
    ...(rbc ? { rbc } : {}),
    ...(plt ? { plt } : {}),
  };
}

function decodeBase64ToBytes(b64: string): number[] | null {
  const compact = String(b64 || '').replace(/\s+/g, '');
  if (compact.length < 4 || !/^[A-Za-z0-9+/]+=*$/.test(compact)) {
    return null;
  }
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(compact, 'base64');
      if (buf.length < 4) return null;
      return Array.from(buf);
    }
    if (typeof atob === 'function') {
      const bin = atob(compact);
      if (bin.length < 4) return null;
      const out: number[] = [];
      for (let i = 0; i < bin.length; i++) {
        out.push(bin.charCodeAt(i) & 0xff);
      }
      return out;
    }
    return null;
  } catch {
    return null;
  }
}

function parseHl7HistogramObx(params: {
  rawCodePart: string;
  testCode: string;
  testName: string;
  testIdentifier: string;
  valueType: string;
  value: string;
}): { channel: 'wbc' | 'rbc' | 'plt'; points: number[] } | null {
  const { rawCodePart, testCode, testName, testIdentifier, valueType, value } = params;
  const rawVal = String(value || '').trim();
  if (!rawVal) return null;

  const label = `${rawCodePart} ${testCode} ${testName} ${testIdentifier}`.toUpperCase();
  const isHistogramLike =
    label.includes('HISTOGRAM') ||
    label.includes('CURVE') ||
    valueType === 'ED' ||
    /^(15000|15050|15100|15008|15056|15116)$/.test(rawCodePart);

  if (!isHistogramLike) return null;

  // Exclude scalar histogram metadata & raster bitmap images (BMP/PNG)
  if (
    /\b(LEFT\s*LINE|RIGHT\s*LINE|MID(?:DLE)?\s*LINE|META\s*LENGTH|TOTAL|DISCRIMINATOR|BMP|PNG|JPEG|JPG|BITMAP|THRESHOLD|LINE)\b/i.test(
      label
    ) ||
    /IMAGE\^(BMP|PNG|JPEG|JPG)/i.test(rawVal)
  ) {
    return null;
  }

  let channel: 'wbc' | 'rbc' | 'plt' | null = null;
  if (/\bWBC\b/.test(label) || /^(15000|15008)$/.test(rawCodePart)) {
    channel = 'wbc';
  } else if (/\bRBC\b/.test(label) || /^(15050|15056)$/.test(rawCodePart)) {
    channel = 'rbc';
  } else if (/\bPLT\b/.test(label) || /^(15100|15116)$/.test(rawCodePart)) {
    channel = 'plt';
  }
  if (!channel) return null;

  // 1. Caret-separated HL7 ED (`^Application^Octet-stream^Base64^<data>`) or HL7 NA (`0^4^15^...`)
  if (rawVal.includes('^')) {
    const parts = rawVal.split('^').map((p) => p.trim());
    const nonEmpty = parts.filter(Boolean);
    if (nonEmpty.length >= 4 && nonEmpty.every((p) => /^\d+(?:\.\d+)?$/.test(p))) {
      const pts = sanitizeHistogramCurve(nonEmpty.map(Number));
      return pts ? { channel, points: pts } : null;
    }

    const base64Idx = parts.findIndex((p) => p.toUpperCase() === 'BASE64');
    const encoded =
      base64Idx >= 0 && parts[base64Idx + 1]
        ? parts[base64Idx + 1]
        : nonEmpty[nonEmpty.length - 1] || '';
    const bytes = decodeBase64ToBytes(encoded);
    const pts = bytes ? sanitizeHistogramCurve(bytes) : undefined;
    return pts ? { channel, points: pts } : null;
  }

  // 2. Comma / space / semicolon separated numeric curve arrays
  const numericTokens = rawVal.split(/[\s,;]+/).filter(Boolean);
  if (numericTokens.length >= 4 && numericTokens.every((t) => /^\d+(?:\.\d+)?$/.test(t))) {
    const pts = sanitizeHistogramCurve(numericTokens.map(Number));
    return pts ? { channel, points: pts } : null;
  }

  // 3. Raw Base64 byte array (Mindray/Dymind `HISTOGRAM.BINARY` or `OBX-2=ED`)
  if (valueType === 'ED' || label.includes('BINARY') || label.includes('HISTOGRAM')) {
    const bytes = decodeBase64ToBytes(rawVal);
    const pts = bytes ? sanitizeHistogramCurve(bytes) : undefined;
    return pts ? { channel, points: pts } : null;
  }

  return null;
}

function escapeSvgText(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Computes smooth quadratic Bezier SVG path & closed area fill path for a histogram curve.
 */
export function buildSmoothHistogramSvgPath(
  points: number[],
  width = 210,
  height = 68,
  padX = 8,
  padTop = 8,
  padBottom = 16
): { strokePath: string; areaPath: string; baseY: number } {
  const safePts = sanitizeHistogramCurve(points) || [];
  const baseY = Math.max(padTop + 4, height - padBottom);
  if (safePts.length < 2) {
    return { strokePath: '', areaPath: '', baseY };
  }

  const plotW = Math.max(10, width - padX * 2);
  const plotH = Math.max(10, baseY - padTop);
  const maxVal = Math.max(...safePts, 1);

  const coords = safePts.map((val, idx) => {
    const x = padX + (idx / (safePts.length - 1)) * plotW;
    const y = baseY - (val / maxVal) * plotH;
    return { x, y };
  });

  const parts: string[] = [`M ${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`];
  for (let i = 1; i < coords.length - 1; i++) {
    const midX = ((coords[i].x + coords[i + 1].x) / 2).toFixed(1);
    const midY = ((coords[i].y + coords[i + 1].y) / 2).toFixed(1);
    parts.push(`Q ${coords[i].x.toFixed(1)},${coords[i].y.toFixed(1)} ${midX},${midY}`);
  }
  const last = coords[coords.length - 1];
  parts.push(`L ${last.x.toFixed(1)},${last.y.toFixed(1)}`);

  const strokePath = parts.join(' ');
  const areaPath = `${strokePath} L ${last.x.toFixed(1)},${baseY.toFixed(1)} L ${coords[0].x.toFixed(1)},${baseY.toFixed(1)} Z`;

  return { strokePath, areaPath, baseY };
}

export interface RenderCbcHistogramsSvgOptions {
  title?: string;
  width?: number;
  height?: number;
  compact?: boolean;
  isA5?: boolean;
}

const CBC_HISTOGRAM_CHANNEL_META: Record<
  'wbc' | 'rbc' | 'plt',
  {
    label: string;
    color: string;
    rangeLabel: string;
    minTick: string;
    midTick: string;
    maxTick: string;
    discriminators: number[];
  }
> = {
  wbc: {
    label: 'WBC Histogram',
    color: '#16a34a',
    rangeLabel: '30 - 300 fL',
    minTick: '30',
    midTick: '150',
    maxTick: '300 fL',
    discriminators: [0.3, 0.56],
  },
  rbc: {
    label: 'RBC Histogram',
    color: '#dc2626',
    rangeLabel: '25 - 250 fL',
    minTick: '25',
    midTick: '125',
    maxTick: '250 fL',
    discriminators: [0.22, 0.72],
  },
  plt: {
    label: 'PLT Histogram',
    color: '#d97706',
    rangeLabel: '2 - 30 fL',
    minTick: '2',
    midTick: '15',
    maxTick: '30 fL',
    discriminators: [0.58],
  },
};

/**
 * Pure, XSS-safe inline HTML+SVG strip renderer for stored analyzer CBC histograms (WBC, RBC, PLT).
 * Returns empty string when no valid histogram curves are present.
 */
export function renderCbcHistogramsSvg(
  histograms?: CbcHistogramData | null,
  options: RenderCbcHistogramsSvgOptions = {}
): string {
  const clean = sanitizeHistograms(histograms);
  if (!clean) return '';

  const isCompact = Boolean(options.compact || options.isA5);
  const width = Math.max(120, Math.min(480, Math.trunc(options.width ?? (isCompact ? 175 : 210))));
  const height = Math.max(42, Math.min(180, Math.trunc(options.height ?? (isCompact ? 54 : 68))));
  const padX = 8;
  const padTop = 7;
  const padBottom = 15;
  const plotW = width - padX * 2;

  const channels: Array<'wbc' | 'rbc' | 'plt'> = (['wbc', 'rbc', 'plt'] as const).filter(
    (ch) => Array.isArray(clean[ch]) && (clean[ch]?.length ?? 0) >= 4
  );
  if (channels.length === 0) return '';

  const cardsHtml = channels
    .map((ch) => {
      const meta = CBC_HISTOGRAM_CHANNEL_META[ch];
      const pts = clean[ch]!;
      const { strokePath, areaPath, baseY } = buildSmoothHistogramSvgPath(
        pts,
        width,
        height,
        padX,
        padTop,
        padBottom
      );
      if (!strokePath) return '';

      const discHtml = meta.discriminators
        .map((ratio) => {
          const dx = (padX + plotW * ratio).toFixed(1);
          return `<line x1="${dx}" y1="${padTop}" x2="${dx}" y2="${baseY}" stroke="#94a3b8" stroke-width="0.9" stroke-dasharray="2.5,2.5" />`;
        })
        .join('');

      const gridY1 = (padTop + (baseY - padTop) * 0.33).toFixed(1);
      const gridY2 = (padTop + (baseY - padTop) * 0.66).toFixed(1);
      const tickY = (height - 3).toFixed(1);

      return `<div data-histogram-channel="${ch}" style="flex:1;min-width:0;border:1px solid #cbd5e1;border-radius:6px;padding:${isCompact ? '3px 6px' : '4px 8px'};background:#ffffff;box-sizing:border-box;">
  <div style="display:flex;justify-content:space-between;align-items:center;font-size:${isCompact ? '8.5px' : '9.5px'};font-weight:800;color:#0f172a;margin-bottom:2px;" dir="ltr">
    <span>${meta.label}</span>
    <span style="color:#1e293b;font-size:${isCompact ? '8px' : '9px'};font-weight:800;">${meta.rangeLabel}</span>
  </div>
  <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${meta.label}" style="display:block;width:100%;height:auto;max-height:${height}px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:4px;">
    <line x1="${padX}" y1="${gridY1}" x2="${width - padX}" y2="${gridY1}" stroke="#e2e8f0" stroke-dasharray="2,2" />
    <line x1="${padX}" y1="${gridY2}" x2="${width - padX}" y2="${gridY2}" stroke="#e2e8f0" stroke-dasharray="2,2" />
    <line x1="${padX}" y1="${baseY}" x2="${width - padX}" y2="${baseY}" stroke="#475569" stroke-width="1.1" />
    <line x1="${padX}" y1="${padTop}" x2="${padX}" y2="${baseY}" stroke="#475569" stroke-width="1.1" />
    ${discHtml}
    <path d="${areaPath}" fill="${meta.color}" fill-opacity="0.16" />
    <path d="${strokePath}" fill="none" stroke="${meta.color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    <text x="${padX}" y="${tickY}" font-size="8.5" font-weight="800" fill="#0f172a" font-family="Arial, sans-serif">${meta.minTick}</text>
    <text x="${(width / 2).toFixed(1)}" y="${tickY}" font-size="8.5" font-weight="800" fill="#0f172a" text-anchor="middle" font-family="Arial, sans-serif">${meta.midTick}</text>
    <text x="${width - padX}" y="${tickY}" font-size="8.5" font-weight="800" fill="#0f172a" text-anchor="end" font-family="Arial, sans-serif">${meta.maxTick}</text>
  </svg>
</div>`;
    })
    .filter(Boolean)
    .join('');

  if (!cardsHtml) return '';

  const safeTitle = options.title ? escapeSvgText(options.title) : '';
  const titleHtml = safeTitle
    ? `<div style="font-size:${isCompact ? '9px' : '10px'};font-weight:800;color:#475569;margin-bottom:4px;letter-spacing:0.2px;" dir="ltr">${safeTitle}</div>`
    : '';

  return `<div data-cbc-histograms="true" style="margin:${isCompact ? '4px 0 2px 0' : '6px 0 4px 0'};-webkit-print-color-adjust:exact;print-color-adjust:exact;" dir="ltr">${titleHtml}<div style="display:flex;gap:${isCompact ? '6px' : '10px'};align-items:stretch;">${cardsHtml}</div></div>`;
}

export type ClinicalProfileKey = 
  | 'NORMAL_ADULT' 
  | 'ANEMIA_THROMBOCYTOPENIA' 
  | 'SEVERE_INFECTION_LEUKOCYTOSIS' 
  | 'DIABETIC_KETO_RENAL';

export interface ClinicalProfile {
  key: ClinicalProfileKey;
  labelAr: string;
  labelEn: string;
  badgeColor: string;
  descriptionAr: string;
  results: Record<string, { value: string; unit?: string; flag?: string }>;
}

export const CLINICAL_PROFILES: Record<ClinicalProfileKey, ClinicalProfile> = {
  NORMAL_ADULT: {
    key: 'NORMAL_ADULT',
    labelAr: 'عينة بالغة طبيعية (Normal Reference)',
    labelEn: 'Normal Adult Profile',
    badgeColor: '#10b981',
    descriptionAr: 'كافة المؤشرات الدموية والكيميائية ضمن المستويات المرجعية الطبيعية للبالغين.',
    results: {
      // CBC
      'WBC': { value: '7.2', unit: '10^3/uL', flag: 'N' },
      'RBC': { value: '4.85', unit: '10^6/uL', flag: 'N' },
      'HGB': { value: '14.6', unit: 'g/dL', flag: 'N' },
      'HCT': { value: '43.8', unit: '%', flag: 'N' },
      'MCV': { value: '90.3', unit: 'fL', flag: 'N' },
      'MCH': { value: '30.1', unit: 'pg', flag: 'N' },
      'MCHC': { value: '33.3', unit: 'g/dL', flag: 'N' },
      'PLT': { value: '245', unit: '10^3/uL', flag: 'N' },
      'NEU%': { value: '58.5', unit: '%', flag: 'N' },
      'LYM%': { value: '31.2', unit: '%', flag: 'N' },
      'MON%': { value: '6.2', unit: '%', flag: 'N' },
      'EOS%': { value: '3.1', unit: '%', flag: 'N' },
      'BAS%': { value: '1.0', unit: '%', flag: 'N' },
      'RDW-CV': { value: '12.4', unit: '%', flag: 'N' },
      // Chemistry
      'GLU': { value: '92', unit: 'mg/dL', flag: 'N' },
      'GLUC': { value: '92', unit: 'mg/dL', flag: 'N' },
      'UREA': { value: '28', unit: 'mg/dL', flag: 'N' },
      'CREA': { value: '0.9', unit: 'mg/dL', flag: 'N' },
      'CREJ': { value: '0.9', unit: 'mg/dL', flag: 'N' },
      'UA': { value: '5.1', unit: 'mg/dL', flag: 'N' },
      'ALT': { value: '24', unit: 'U/L', flag: 'N' },
      'ALTL': { value: '24', unit: 'U/L', flag: 'N' },
      'AST': { value: '22', unit: 'U/L', flag: 'N' },
      'ASTL': { value: '22', unit: 'U/L', flag: 'N' },
      'ALP': { value: '75', unit: 'U/L', flag: 'N' },
      'TBIL': { value: '0.7', unit: 'mg/dL', flag: 'N' },
      'DBIL': { value: '0.2', unit: 'mg/dL', flag: 'N' },
      'CHOL': { value: '175', unit: 'mg/dL', flag: 'N' },
      'TRIG': { value: '120', unit: 'mg/dL', flag: 'N' },
      'HDL': { value: '52', unit: 'mg/dL', flag: 'N' },
      'LDL': { value: '99', unit: 'mg/dL', flag: 'N' },
      // Electrolytes
      'Na': { value: '140', unit: 'mmol/L', flag: 'N' },
      'K': { value: '4.2', unit: 'mmol/L', flag: 'N' },
      'Cl': { value: '102', unit: 'mmol/L', flag: 'N' },
      // Hormones
      'TSH': { value: '2.4', unit: 'uIU/mL', flag: 'N' },
      'FT4': { value: '1.25', unit: 'ng/dL', flag: 'N' },
      'VITD': { value: '38.5', unit: 'ng/mL', flag: 'N' },
      'VIT-D': { value: '38.5', unit: 'ng/mL', flag: 'N' },
    },
  },

  ANEMIA_THROMBOCYTOPENIA: {
    key: 'ANEMIA_THROMBOCYTOPENIA',
    labelAr: 'فقر دم دقيق الخلايا ونقص صفائح (Microcytic Anemia & Low PLT)',
    labelEn: 'Severe Anemia & Thrombocytopenia',
    badgeColor: '#f59e0b',
    descriptionAr: 'هبوط حاد في الهيموغلوبين (Hb 7.8) مع صغر حجم الكريات (MCV 68) وهبوط الصفائح (PLT 65).',
    results: {
      // CBC
      'WBC': { value: '5.8', unit: '10^3/uL', flag: 'N' },
      'RBC': { value: '3.12', unit: '10^6/uL', flag: 'L' },
      'HGB': { value: '7.8', unit: 'g/dL', flag: 'L' },
      'HCT': { value: '24.5', unit: '%', flag: 'L' },
      'MCV': { value: '68.2', unit: 'fL', flag: 'L' },
      'MCH': { value: '22.1', unit: 'pg', flag: 'L' },
      'MCHC': { value: '28.5', unit: 'g/dL', flag: 'L' },
      'PLT': { value: '65', unit: '10^3/uL', flag: 'LL' },
      'NEU%': { value: '62.0', unit: '%', flag: 'N' },
      'LYM%': { value: '28.0', unit: '%', flag: 'N' },
      'MON%': { value: '7.0', unit: '%', flag: 'N' },
      'EOS%': { value: '2.0', unit: '%', flag: 'N' },
      'BAS%': { value: '1.0', unit: '%', flag: 'N' },
      'RDW-CV': { value: '18.4', unit: '%', flag: 'H' },
      // Chemistry
      'GLU': { value: '105', unit: 'mg/dL', flag: 'N' },
      'GLUC': { value: '105', unit: 'mg/dL', flag: 'N' },
      'UREA': { value: '36', unit: 'mg/dL', flag: 'N' },
      'CREA': { value: '1.0', unit: 'mg/dL', flag: 'N' },
      'CREJ': { value: '1.0', unit: 'mg/dL', flag: 'N' },
      'UA': { value: '4.8', unit: 'mg/dL', flag: 'N' },
      'ALT': { value: '19', unit: 'U/L', flag: 'N' },
      'ALTL': { value: '19', unit: 'U/L', flag: 'N' },
      'AST': { value: '21', unit: 'U/L', flag: 'N' },
      'ASTL': { value: '21', unit: 'U/L', flag: 'N' },
      'ALP': { value: '68', unit: 'U/L', flag: 'N' },
      'TBIL': { value: '1.1', unit: 'mg/dL', flag: 'N' },
      'DBIL': { value: '0.3', unit: 'mg/dL', flag: 'N' },
      'CHOL': { value: '142', unit: 'mg/dL', flag: 'N' },
      'TRIG': { value: '95', unit: 'mg/dL', flag: 'N' },
      // Electrolytes
      'Na': { value: '138', unit: 'mmol/L', flag: 'N' },
      'K': { value: '4.0', unit: 'mmol/L', flag: 'N' },
      'Cl': { value: '101', unit: 'mmol/L', flag: 'N' },
      // Hormones / Vitamins
      'FERR': { value: '6.4', unit: 'ng/mL', flag: 'L' },
      'VITD': { value: '14.2', unit: 'ng/mL', flag: 'L' },
      'VIT-D': { value: '14.2', unit: 'ng/mL', flag: 'L' },
    },
  },

  SEVERE_INFECTION_LEUKOCYTOSIS: {
    key: 'SEVERE_INFECTION_LEUKOCYTOSIS',
    labelAr: 'عدوى حادة والتهاب دموي (Severe Leukocytosis / Infection)',
    labelEn: 'Acute Infection & Left Shift',
    badgeColor: '#ef4444',
    descriptionAr: 'ارتفاع حاد بالكريات البيض (WBC 26.4) مع انزياح يساري للعدلات (Neutrophils 88.5%) وتفاعل التهابي حاد.',
    results: {
      // CBC
      'WBC': { value: '26.4', unit: '10^3/uL', flag: 'HH' },
      'RBC': { value: '4.20', unit: '10^6/uL', flag: 'N' },
      'HGB': { value: '12.8', unit: 'g/dL', flag: 'N' },
      'HCT': { value: '38.4', unit: '%', flag: 'N' },
      'MCV': { value: '88.0', unit: 'fL', flag: 'N' },
      'MCH': { value: '29.5', unit: 'pg', flag: 'N' },
      'MCHC': { value: '33.1', unit: 'g/dL', flag: 'N' },
      'PLT': { value: '380', unit: '10^3/uL', flag: 'N' },
      'NEU%': { value: '88.5', unit: '%', flag: 'H' },
      'LYM%': { value: '6.2', unit: '%', flag: 'L' },
      'MON%': { value: '4.1', unit: '%', flag: 'N' },
      'EOS%': { value: '0.8', unit: '%', flag: 'L' },
      'BAS%': { value: '0.4', unit: '%', flag: 'N' },
      'RDW-CV': { value: '13.9', unit: '%', flag: 'N' },
      // Chemistry
      'GLU': { value: '145', unit: 'mg/dL', flag: 'H' },
      'GLUC': { value: '145', unit: 'mg/dL', flag: 'H' },
      'UREA': { value: '54', unit: 'mg/dL', flag: 'H' },
      'CREA': { value: '1.4', unit: 'mg/dL', flag: 'H' },
      'CREJ': { value: '1.4', unit: 'mg/dL', flag: 'H' },
      'UA': { value: '6.8', unit: 'mg/dL', flag: 'N' },
      'ALT': { value: '38', unit: 'U/L', flag: 'N' },
      'ALTL': { value: '38', unit: 'U/L', flag: 'N' },
      'AST': { value: '35', unit: 'U/L', flag: 'N' },
      'ASTL': { value: '35', unit: 'U/L', flag: 'N' },
      'ALP': { value: '115', unit: 'U/L', flag: 'N' },
      'TBIL': { value: '1.2', unit: 'mg/dL', flag: 'N' },
      'DBIL': { value: '0.4', unit: 'mg/dL', flag: 'N' },
      // Electrolytes
      'Na': { value: '134', unit: 'mmol/L', flag: 'L' },
      'K': { value: '4.9', unit: 'mmol/L', flag: 'N' },
      'Cl': { value: '97', unit: 'mmol/L', flag: 'L' },
      // Inflammatory
      'CRP': { value: '84.0', unit: 'mg/L', flag: 'HH' },
    },
  },

  DIABETIC_KETO_RENAL: {
    key: 'DIABETIC_KETO_RENAL',
    labelAr: 'قصور كلوي وسكر غير منضبط (Diabetic Nephropathy & Renal)',
    labelEn: 'Severe Hyperglycemia & Renal Impairment',
    badgeColor: '#8b5cf6',
    descriptionAr: 'سكر مرتفع جداً (385 mg/dL) مع فشل كلوي حاد (Urea 98, Creatinine 3.8) واضطراب الشوارد (K+ 5.9).',
    results: {
      // CBC
      'WBC': { value: '11.2', unit: '10^3/uL', flag: 'H' },
      'RBC': { value: '3.80', unit: '10^6/uL', flag: 'L' },
      'HGB': { value: '11.0', unit: 'g/dL', flag: 'L' },
      'HCT': { value: '33.0', unit: '%', flag: 'L' },
      'MCV': { value: '86.8', unit: 'fL', flag: 'N' },
      'MCH': { value: '28.9', unit: 'pg', flag: 'N' },
      'MCHC': { value: '33.3', unit: 'g/dL', flag: 'N' },
      'PLT': { value: '190', unit: '10^3/uL', flag: 'N' },
      'NEU%': { value: '70.0', unit: '%', flag: 'N' },
      'LYM%': { value: '22.0', unit: '%', flag: 'N' },
      'MON%': { value: '6.0', unit: '%', flag: 'N' },
      'EOS%': { value: '1.5', unit: '%', flag: 'N' },
      'BAS%': { value: '0.5', unit: '%', flag: 'N' },
      'RDW-CV': { value: '14.2', unit: '%', flag: 'N' },
      // Chemistry
      'GLU': { value: '385', unit: 'mg/dL', flag: 'HH' },
      'GLUC': { value: '385', unit: 'mg/dL', flag: 'HH' },
      'UREA': { value: '98', unit: 'mg/dL', flag: 'HH' },
      'CREA': { value: '3.8', unit: 'mg/dL', flag: 'HH' },
      'CREJ': { value: '3.8', unit: 'mg/dL', flag: 'HH' },
      'UA': { value: '9.4', unit: 'mg/dL', flag: 'H' },
      'ALT': { value: '54', unit: 'U/L', flag: 'H' },
      'ALTL': { value: '54', unit: 'U/L', flag: 'H' },
      'AST': { value: '48', unit: 'U/L', flag: 'H' },
      'ASTL': { value: '48', unit: 'U/L', flag: 'H' },
      'ALP': { value: '145', unit: 'U/L', flag: 'H' },
      'TBIL': { value: '1.0', unit: 'mg/dL', flag: 'N' },
      'CHOL': { value: '265', unit: 'mg/dL', flag: 'H' },
      'TRIG': { value: '320', unit: 'mg/dL', flag: 'HH' },
      // Electrolytes
      'Na': { value: '131', unit: 'mmol/L', flag: 'L' },
      'K': { value: '5.9', unit: 'mmol/L', flag: 'HH' },
      'Cl': { value: '94', unit: 'mmol/L', flag: 'L' },
    },
  },
};

/**
 * Clean control characters & ASTM E1381 frame checksums
 */
export function cleanAstmControlChars(raw: string): string {
  return raw
    .replace(/[\x03\x17][0-9A-Fa-f]{2}/g, '')
    .replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

const COBAS_NUMERIC_ACN_DILUTION_RE =
  /^(\d{1,5})\/(?:|\d+|NOT|INC|DEC|PRE-?DIL(?:UTED)?)(?:\/(?:|\d+|NOT|INC|DEC|PRE-?DIL(?:UTED)?))?$/i;

const COBAS_NAMED_ASSAY_DILUTION_RE =
  /^([A-Z0-9][A-Z0-9_-]{1,15})\/(?:|\d+|NOT|INC|DEC|PRE-?DIL(?:UTED)?)(?:\/(?:|\d+|NOT|INC|DEC|PRE-?DIL(?:UTED)?))?$/i;

/**
 * Safely strips Roche cobas 6000 / c501 ASTM dilution suffixes (e.g. `717/1`, `114/`, `21/not`,
 * `690/Inc`, `690/1/not`, or cobas-headed `GLUC3/1`) WITHOUT altering legitimate slash-containing
 * clinical test codes such as `A/G`, `ALB/CR`, `PT/INR`, or `S/CO`.
 */
export function normalizeAstmTestCode(rawCode: string, isCobasHeader = false): string {
  const trimmed = String(rawCode || '').trim();
  if (!trimmed || !trimmed.includes('/')) {
    return trimmed;
  }

  const numericMatch = trimmed.match(COBAS_NUMERIC_ACN_DILUTION_RE);
  if (numericMatch) {
    return numericMatch[1];
  }

  if (isCobasHeader) {
    const namedMatch = trimmed.match(COBAS_NAMED_ASSAY_DILUTION_RE);
    if (namedMatch) {
      return namedMatch[1];
    }
  }

  return trimmed;
}

/**
 * Parses ASTM E1381 / E1394 transmissions into isolated per-patient / per-order messages
 * so multi-patient batch transmissions NEVER cross-contaminate results between patients.
 */
export function parseAstm1394Messages(raw: string): ParsedAnalyzerMessage[] {
  const cleaned = cleanAstmControlChars(raw);
  const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);

  interface AstmBlock {
    sampleNumber?: number;
    sampleBarcode?: string;
    patientName?: string;
    patientId?: string;
    items: ParsedItem[];
    lines: string[];
    hasOrder: boolean;
    hasPatient: boolean;
  }

  let headerLine = '';
  let isCobasHeader = false;
  let currentPatient: { patientId?: string; patientName?: string } = {};
  let currentBlock: AstmBlock | null = null;
  const blocks: AstmBlock[] = [];

  const extractAstmSampleToken = (field?: string): string => {
    const rawField = String(field || '').trim();
    if (!rawField) return '';
    if (!rawField.includes('^')) return rawField;
    const parts = rawField.split('^').map((p) => p.trim());
    return parts[0] || parts.find(Boolean) || '';
  };

  const hasBlockContent = (b: AstmBlock | null): boolean =>
    Boolean(
      b &&
        (b.items.length > 0 ||
          b.hasOrder ||
          b.sampleNumber !== undefined ||
          b.sampleBarcode ||
          b.hasPatient)
    );

  const flushCurrentBlock = () => {
    if (currentBlock && (currentBlock.items.length > 0 || currentBlock.hasOrder || currentBlock.sampleNumber !== undefined || currentBlock.sampleBarcode)) {
      blocks.push(currentBlock);
    }
    currentBlock = null;
  };

  for (const line of lines) {
    const matchFrame = line.match(/^(\d*)([HPORCL])\|(.*)$/i);
    if (!matchFrame) continue;

    const recordType = matchFrame[2].toUpperCase();
    const rest = matchFrame[3];
    const fields = rest.split('|');

    switch (recordType) {
      case 'H': {
        if (hasBlockContent(currentBlock)) {
          flushCurrentBlock();
        }
        currentPatient = {};
        headerLine = line;
        isCobasHeader = /(?:ROCHE|COBAS|C501)/i.test(line);
        break;
      }
      case 'P': {
        if (hasBlockContent(currentBlock)) {
          flushCurrentBlock();
        }
        let patientId: string | undefined = undefined;
        let patientName: string | undefined = undefined;
        if (fields.length > 2 && fields[2]) patientId = fields[2].trim();
        if (fields.length > 3 && fields[3] && !patientId) patientId = fields[3].trim();
        if (fields.length > 4 && fields[4]) {
          const nameParts = fields[4].split('^').filter(Boolean);
          patientName = nameParts.join(' ').trim();
        }
        currentPatient = { patientId, patientName };
        currentBlock = {
          patientId,
          patientName,
          items: [],
          lines: [line],
          hasOrder: false,
          hasPatient: true,
        };
        break;
      }
      case 'O': {
        const rawSampleId = extractAstmSampleToken(fields[1]) || extractAstmSampleToken(fields[2]);
        const numericMatch = rawSampleId ? rawSampleId.match(/\d+/) : null;
        const parsedSampleNumber = numericMatch ? parseInt(numericMatch[0], 10) : undefined;

        if (currentBlock && currentBlock.hasOrder) {
          const isDifferentSample =
            Boolean(rawSampleId && currentBlock.sampleBarcode && rawSampleId !== currentBlock.sampleBarcode) ||
            Boolean(
              parsedSampleNumber !== undefined &&
                currentBlock.sampleNumber !== undefined &&
                parsedSampleNumber !== currentBlock.sampleNumber
            ) ||
            Boolean(rawSampleId && !currentBlock.sampleBarcode && currentBlock.items.length > 0);

          if (isDifferentSample) {
            flushCurrentBlock();
          }
        }

        if (!currentBlock) {
          currentBlock = {
            patientId: currentPatient.patientId,
            patientName: currentPatient.patientName,
            items: [],
            lines: [],
            hasOrder: false,
            hasPatient: Boolean(currentPatient.patientId || currentPatient.patientName),
          };
        }

        if (rawSampleId) {
          currentBlock.sampleBarcode = rawSampleId;
          if (parsedSampleNumber !== undefined) {
            currentBlock.sampleNumber = parsedSampleNumber;
          }
        }
        currentBlock.hasOrder = true;
        currentBlock.lines.push(line);
        break;
      }
      case 'R': {
        const rawTestId = fields[1]?.trim() || '';
        let testCode = '';
        let testName: string | undefined = undefined;

        if (rawTestId.includes('^')) {
          const parts = rawTestId.split('^');
          if (parts.length >= 4 && parts[3]) {
            testCode = parts[3].trim();
            testName = parts[4]?.trim() || undefined;
          } else {
            const nonEmpties = parts.map((p) => p.trim()).filter(Boolean);
            testCode = nonEmpties[0] || rawTestId;
            testName = nonEmpties[1] || undefined;
          }
        } else {
          testCode = rawTestId;
        }

        testCode = normalizeAstmTestCode(testCode, isCobasHeader);

        const value = fields[2]?.trim() || '';
        const unit = fields[3]?.trim() || '';
        let flag = fields[5]?.trim() || '';
        flag = flag.replace(/^[0-9A-Fa-f]{2}$/, '');

        if (!currentBlock) {
          currentBlock = {
            patientId: currentPatient.patientId,
            patientName: currentPatient.patientName,
            items: [],
            lines: [],
            hasOrder: false,
            hasPatient: Boolean(currentPatient.patientId || currentPatient.patientName),
          };
        }

        if (testCode && value) {
          const cleanFlag = flag.toUpperCase();
          const isAbnormal = ['H', 'L', 'A', 'AA', 'HH', 'LL', '+', '-', 'POS', 'POSITIVE'].includes(cleanFlag);
          const isCritical = ['HH', 'LL', 'CRIT', 'PANIC', 'C'].includes(cleanFlag);

          currentBlock.items.push({
            testCode: testCode.toUpperCase(),
            testName,
            value,
            unit,
            flags: flag || undefined,
            isAbnormal,
            isCritical,
          });
        }
        currentBlock.lines.push(line);
        break;
      }
      case 'L': {
        if (hasBlockContent(currentBlock)) {
          flushCurrentBlock();
        }
        currentPatient = {};
        break;
      }
    }
  }

  flushCurrentBlock();

  if (blocks.length === 0) {
    return [
      {
        protocol: 'ASTM_1394',
        sampleNumber: undefined,
        sampleBarcode: undefined,
        patientName: currentPatient.patientName,
        patientId: currentPatient.patientId,
        timestamp: new Date(),
        items: [],
        rawMessage: raw,
      },
    ];
  }

  const now = new Date();
  if (blocks.length === 1) {
    const b = blocks[0];
    return [
      {
        protocol: 'ASTM_1394',
        sampleNumber: b.sampleNumber,
        sampleBarcode: b.sampleBarcode,
        patientName: b.patientName,
        patientId: b.patientId,
        timestamp: now,
        items: b.items,
        rawMessage: raw,
      },
    ];
  }

  return blocks.map((b) => ({
    protocol: 'ASTM_1394' as const,
    sampleNumber: b.sampleNumber,
    sampleBarcode: b.sampleBarcode,
    patientName: b.patientName,
    patientId: b.patientId,
    timestamp: now,
    items: b.items,
    rawMessage: [headerLine, ...b.lines, 'L|1|N'].filter(Boolean).join('\n'),
  }));
}

/**
 * Parses ASTM E1381 / E1394 records (backward-compatible single-message entrypoint).
 * For multi-patient batches, returns ONLY the first patient/order block without mixing subsequent patients.
 */
export function parseAstm1394(raw: string): ParsedAnalyzerMessage {
  return parseAstm1394Messages(raw)[0];
}

/**
 * Parses HL7 v2.x (ORU^R01) transmissions into isolated per-patient / per-order messages
 * so transmissions containing multiple PID or OBR blocks NEVER mix results across patients.
 */
export function parseHl7V2Messages(raw: string): ParsedAnalyzerMessage[] {
  const cleaned = raw
    .replace(/^[\x0B\x00-\x09]+/, '')
    .replace(/[\x1C\x0D\x0B]+$/, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');

  const lines = cleaned
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  interface Hl7Block {
    sampleNumber?: number;
    sampleBarcode?: string;
    alternateSampleBarcodes: string[];
    pidSampleCandidate?: string;
    patientName?: string;
    patientId?: string;
    messageType: string;
    isControlOrCalibration?: boolean;
    items: ParsedItem[];
    histograms: CbcHistogramData;
    lines: string[];
    hasObr: boolean;
    hasPid: boolean;
  }

  let mshLine = '';
  let mshSendingApp = '';
  let messageType = 'ORU^R01';
  let mshIsControlOrCalibration = false;
  let currentPatient: { patientId?: string; patientName?: string; pidSampleCandidate?: string } = {};
  let currentBlock: Hl7Block | null = null;
  const blocks: Hl7Block[] = [];

  const stripHl7Quotes = (val?: string): string =>
    String(val || '')
      .trim()
      .replace(/^"+|"+$/g, '')
      .trim();

  const HL7_VALUE_TYPES = new Set(['NM', 'ST', 'CE', 'CWE', 'IS', 'ED', 'TX', 'NA', 'SN', 'FT', 'RP']);
  const isNumericOrLoincToken = (s: string): boolean => s === '' || /^\d+(?:-\d+)?$/.test(s);
  const isNonSampleObrToken = (val: string): boolean =>
    !val || /^(P|N|Q|C|E|S|W|PB|Y|ROUTINE|STAT)$/i.test(val);
  const isLikelyLabSampleToken = (val: string): boolean =>
    Boolean(val && /^(?:(?:S|SMP|LAB|SID)[-_]?)?\d+(?:[-_]\d+)?$/i.test(val));

  const hasBlockHistograms = (b: Hl7Block | null): boolean =>
    Boolean(
      b &&
        ((b.histograms.wbc && b.histograms.wbc.length > 0) ||
          (b.histograms.rbc && b.histograms.rbc.length > 0) ||
          (b.histograms.plt && b.histograms.plt.length > 0))
    );

  const hasBlockContent = (b: Hl7Block | null): boolean =>
    Boolean(
      b &&
        (b.items.length > 0 ||
          hasBlockHistograms(b) ||
          b.hasObr ||
          b.hasPid ||
          b.sampleNumber !== undefined ||
          b.sampleBarcode)
    );

  const flushCurrentBlock = () => {
    if (
      currentBlock &&
      (currentBlock.items.length > 0 ||
        hasBlockHistograms(currentBlock) ||
        currentBlock.hasObr ||
        currentBlock.sampleNumber !== undefined ||
        currentBlock.sampleBarcode ||
        currentBlock.pidSampleCandidate)
    ) {
      blocks.push(currentBlock);
    }
    currentBlock = null;
  };

  const CODE_ALIAS_MAP: Record<string, string> = {
    'LYMPH#': 'LYM#',
    'LYMPH%': 'LYM%',
    'GRAN#': 'GRAN#',
    'GRAN%': 'GRAN%',
    'MID#': 'MID#',
    'MID%': 'MID%',
    'NEUT#': 'NEU#',
    'NEUT%': 'NEU%',
    'MONO#': 'MON#',
    'MONO%': 'MON%',
    'BASO#': 'BAS#',
    'BASO%': 'BAS%',
  };
  const CLINICAL_NUMERIC_CBC_IS_RE =
    /^(WBC|RBC|HGB|HB|HCT|PCV|MCV|MCH|MCHC|PLT|LYM%|LYM#|MID%|MID#|GRAN%|GRAN#|GRA%|GRA#|MXD%|MXD#|NEU%|NEU#|MON%|MON#|EOS%|EOS#|BAS%|BAS#|RDW-CV|RDW-SD|RDW|MPV|PDW|PDW-CV|PDW-SD|PCT|P-LCR|P-LCC)$/;

  for (const line of lines) {
    if (!line.includes('|')) continue;
    const segment = line.substring(0, 3).toUpperCase();
    const fields = line.split('|');

    switch (segment) {
      case 'MSH': {
        if (hasBlockContent(currentBlock)) {
          flushCurrentBlock();
        }
        currentPatient = {};
        mshLine = line;
        mshSendingApp = `${stripHl7Quotes(fields[2])} ${stripHl7Quotes(fields[3])}`.trim();
        if (fields.length > 8 && fields[8]) {
          messageType = fields[8].trim();
        }
        // Acculab ABA / CIA3000 / FAC200 use MSH-16 (fields[15]): 0=patient, 1=calibration, 2=QC
        const msh16 = stripHl7Quotes(fields[15]);
        mshIsControlOrCalibration = msh16 === '1' || msh16 === '2';
        break;
      }
      case 'PID': {
        if (hasBlockContent(currentBlock)) {
          flushCurrentBlock();
        }
        let patientId: string | undefined = undefined;
        let pidSampleCandidate: string | undefined = undefined;
        let patientName: string | undefined = undefined;
        const pid3Clean = stripHl7Quotes(fields[3]?.split('^')[0]);
        const pid2Clean = stripHl7Quotes(fields[2]?.split('^')[0]);
        if (pid3Clean) patientId = pid3Clean;
        else if (pid2Clean) patientId = pid2Clean;
        const rawPidSample = pid3Clean || pid2Clean || '';
        if (rawPidSample) {
          pidSampleCandidate = rawPidSample;
        }
        if (fields.length > 5 && fields[5]) {
          const parts = fields[5].split('^').map((p) => stripHl7Quotes(p)).filter(Boolean);
          patientName = parts.join(' ').trim() || undefined;
        }
        currentPatient = { patientId, patientName, pidSampleCandidate };
        currentBlock = {
          patientId,
          patientName,
          pidSampleCandidate,
          alternateSampleBarcodes: [],
          messageType,
          isControlOrCalibration: mshIsControlOrCalibration,
          items: [],
          histograms: {},
          lines: [line],
          hasObr: false,
          hasPid: true,
        };
        break;
      }
      case 'SPM': {
        // HL7 v2.5 OUL^R22 specimen segment (e.g. Snibe MAGLUMI X3):
        // SPM|1|1234567^^^A006^2||0|||||||P|||||||| (SPM-2 = specimen/sample ID, SPM-11 = role: P=Patient, Q=QC, C=Calibrator)
        const extractSpmToken = (rawField?: string): string => {
          const cleanedField = stripHl7Quotes(rawField);
          if (!cleanedField) return '';
          if (!cleanedField.includes('^')) return cleanedField;
          const parts = cleanedField.split('^').map((p) => stripHl7Quotes(p));
          return parts[0] || parts.find(Boolean) || '';
        };
        const spm2 = extractSpmToken(fields[2]);
        const spm3 = extractSpmToken(fields[3]);
        const rawSpmSample =
          (spm2 && !isNonSampleObrToken(spm2) ? spm2 : '') ||
          (spm3 && !isNonSampleObrToken(spm3) ? spm3 : '');
        const spmRole = stripHl7Quotes(fields[11]?.split('^')[0]).toUpperCase();
        const spmIsQc = spmRole === 'Q' || spmRole === 'C';
        const spmNumMatch = rawSpmSample ? rawSpmSample.match(/\d+/) : null;
        const parsedSpmNumber = spmNumMatch ? parseInt(spmNumMatch[0], 10) : undefined;

        if (currentBlock && (currentBlock.hasObr || currentBlock.items.length > 0 || currentBlock.sampleBarcode)) {
          const isDifferentSpecimen =
            Boolean(rawSpmSample && currentBlock.sampleBarcode && rawSpmSample !== currentBlock.sampleBarcode) ||
            Boolean(
              parsedSpmNumber !== undefined &&
                currentBlock.sampleNumber !== undefined &&
                parsedSpmNumber !== currentBlock.sampleNumber
            ) ||
            Boolean(currentBlock.items.length > 0 && rawSpmSample);

          if (isDifferentSpecimen) {
            flushCurrentBlock();
          }
        }

        if (!currentBlock) {
          currentBlock = {
            patientId: currentPatient.patientId,
            patientName: currentPatient.patientName,
            pidSampleCandidate: currentPatient.pidSampleCandidate,
            alternateSampleBarcodes: [],
            messageType,
            isControlOrCalibration: mshIsControlOrCalibration || spmIsQc,
            items: [],
            histograms: {},
            lines: [],
            hasObr: false,
            hasPid: Boolean(currentPatient.patientId || currentPatient.patientName),
          };
        } else if (mshIsControlOrCalibration || spmIsQc) {
          currentBlock.isControlOrCalibration = true;
        }

        if (rawSpmSample && !currentBlock.sampleBarcode) {
          currentBlock.sampleBarcode = rawSpmSample;
          if (parsedSpmNumber !== undefined) {
            currentBlock.sampleNumber = parsedSpmNumber;
          }
        }
        currentBlock.lines.push(line);
        break;
      }
      case 'OBR': {
        // Prefer Placer Order Number (OBR-2, e.g. barcode/LIS sample ID in Acculab ABA & CIA3000)
        // UNLESS the analyzer is Wondfo (SmarLumi FC-2100 sends reagent/card barcode like FY1825901F
        // in OBR-2 and actual Labryo Sample ID like 1099 in OBR-3), OBR-1 explicitly embeds _<OBR-3>_,
        // or OBR-3 is a clean Labryo sample/tube token while OBR-2 is an alphanumeric non-sample code.
        // Ignore non-sample type flags like FAC200 P/N/Q.
        const obr1 = stripHl7Quotes(fields[1]?.split('^')[0]);
        const obr2 = stripHl7Quotes(fields[2]?.split('^')[0]);
        const obr3 = stripHl7Quotes(fields[3]?.split('^')[0]);
        const obr4 = stripHl7Quotes(fields[4]);
        const obr2Valid = Boolean(obr2 && !isNonSampleObrToken(obr2) && /\d/.test(obr2));
        const obr3Valid = Boolean(obr3 && !isNonSampleObrToken(obr3) && /\d/.test(obr3));
        const isWondfoMessage =
          /wondfo/i.test(mshSendingApp) ||
          /wondfo|smarlumi|fc2000|fc2100/i.test(obr4);
        const obr1EmbedsObr3 = Boolean(
          obr1 && obr3Valid && (obr1.includes(`_${obr3}_`) || obr1.endsWith(`_${obr3}`))
        );
        const obr2LooksLikeSample = isLikelyLabSampleToken(obr2);
        const obr3LooksLikeSample = isLikelyLabSampleToken(obr3);
        const preferObr3OverObr2 =
          obr3Valid &&
          (isWondfoMessage || obr1EmbedsObr3 || (obr3LooksLikeSample && !obr2LooksLikeSample));

        const rawOrder = preferObr3OverObr2
          ? obr3
          : (obr2Valid ? obr2 : '') ||
            (obr3Valid ? obr3 : '') ||
            (!isNonSampleObrToken(obr3) ? obr3 : '') ||
            (!isNonSampleObrToken(obr2) ? obr2 : '');
        const altObrCandidate = preferObr3OverObr2
          ? (obr2Valid && obr2 !== rawOrder ? obr2 : '')
          : (obr3Valid && obr3 !== rawOrder ? obr3 : '');
        const obrIsQc = obr3.toUpperCase() === 'Q' && Boolean(stripHl7Quotes(fields[20]));
        const orderNumMatch = rawOrder ? rawOrder.match(/\d+/) : null;
        const parsedOrderNumber = orderNumMatch ? parseInt(orderNumMatch[0], 10) : undefined;

        if (currentBlock && currentBlock.hasObr) {
          const existingSample = currentBlock.sampleBarcode || currentBlock.pidSampleCandidate;
          const isDifferentOrder =
            Boolean(rawOrder && existingSample && rawOrder !== existingSample) ||
            Boolean(
              parsedOrderNumber !== undefined &&
                currentBlock.sampleNumber !== undefined &&
                parsedOrderNumber !== currentBlock.sampleNumber
            ) ||
            Boolean(rawOrder && !currentBlock.sampleBarcode && currentBlock.items.length > 0);

          if (isDifferentOrder) {
            flushCurrentBlock();
          }
        }

        if (!currentBlock) {
          currentBlock = {
            patientId: currentPatient.patientId,
            patientName: currentPatient.patientName,
            pidSampleCandidate: currentPatient.pidSampleCandidate,
            alternateSampleBarcodes: [],
            messageType,
            isControlOrCalibration: mshIsControlOrCalibration || obrIsQc,
            items: [],
            histograms: {},
            lines: [],
            hasObr: false,
            hasPid: Boolean(currentPatient.patientId || currentPatient.patientName),
          };
        } else if (mshIsControlOrCalibration || obrIsQc) {
          currentBlock.isControlOrCalibration = true;
        }

        if (rawOrder && !currentBlock.sampleBarcode) {
          currentBlock.sampleBarcode = rawOrder;
          if (parsedOrderNumber !== undefined) {
            currentBlock.sampleNumber = parsedOrderNumber;
          }
        }
        if (altObrCandidate && !currentBlock.alternateSampleBarcodes.includes(altObrCandidate)) {
          currentBlock.alternateSampleBarcodes.push(altObrCandidate);
        }
        currentBlock.hasObr = true;
        currentBlock.lines.push(line);
        break;
      }
      case 'OBX': {
        // Acculab CIA3000 / CLIA shifts OBX columns: OBX|NM|1|ALT^1|2.3|U/L|0-40|N||F|...
        // (Value Type in OBX-1, Set ID in OBX-2, Value in OBX-4, Unit in OBX-5, Flag in OBX-7, Status in OBX-9)
        const f1Upper = (fields[1] || '').trim().toUpperCase();
        const f2Upper = (fields[2] || '').trim().toUpperCase();
        const isCia3000ShiftedObx =
          HL7_VALUE_TYPES.has(f1Upper) &&
          !HL7_VALUE_TYPES.has(f2Upper) &&
          (/^\d+$/.test(f2Upper) || f2Upper === '');

        const resultStatus = (isCia3000ShiftedObx ? fields[9] : fields[11])?.trim()?.toUpperCase() || '';
        if (resultStatus === 'X' || resultStatus === 'D') continue;

        const valueType = isCia3000ShiftedObx ? f1Upper : f2Upper;
        const testIdentifier = fields[3]?.trim() || '';
        const obxSubId = isCia3000ShiftedObx ? '' : fields[4]?.trim() || '';
        const testParts = testIdentifier.split('^').map((p) => p.trim());
        const rawCodePart = testParts[0] || '';

        // Mindray/Dymind HL7 sends LOINC / 99MRC numeric codes in OBX-3.1 and symbol in OBX-3.2 (e.g. 6690-2^WBC^LN, 10027^Mid#^99MRC)
        // FAC200 sends ^PT or 1^FIB; preserve alphanumeric assay codes starting with digits like 25-OH-VD^1 or 17-OHP^1
        let testCode = rawCodePart;
        if (testParts.length >= 2 && isNumericOrLoincToken(rawCodePart)) {
          const alphaCandidate =
            (testParts[3] && /[A-Za-z]/.test(testParts[3]) ? testParts[3] : '') ||
            (testParts[1] && /[A-Za-z]/.test(testParts[1]) ? testParts[1] : '');
          testCode = alphaCandidate || testParts[3] || testParts[1] || rawCodePart;
        }
        // Acculab ABA SERIES (120T/300T) sends numeric channel ID in OBX-3 (e.g. "2","5","6") and test name/code in OBX-4 (e.g. "TBil","ALT","AST")
        if (isNumericOrLoincToken(testCode) && obxSubId && /[A-Za-z]/.test(obxSubId)) {
          const subCode = obxSubId.split('^')[0]?.trim() || obxSubId;
          if (subCode) {
            testCode = subCode;
          }
        }

        const testName =
          (testParts[1] && /[A-Za-z]/.test(testParts[1]) ? testParts[1] : '') ||
          (testParts[3] && /[A-Za-z]/.test(testParts[3]) ? testParts[3] : '') ||
          (obxSubId && /[A-Za-z]/.test(obxSubId) ? obxSubId : '') ||
          testCode;
        const value = (isCia3000ShiftedObx ? fields[4] : fields[5])?.trim() || '';
        const rawUnitField = isCia3000ShiftedObx ? fields[5] : fields[6];
        const unitParts = String(rawUnitField || '')
          .split('^')
          .map((p) => p.trim())
          .filter(Boolean);
        const unit = (unitParts[0] || '').replace(/^10\*(\d+)/, '10^$1');
        const flag = (isCia3000ShiftedObx ? fields[7] : fields[8])?.trim() || '';

        const upperCode = testCode.toUpperCase().trim();
        const normalizedCode = CODE_ALIAS_MAP[upperCode] || upperCode;

        // Extract Mindray/Dymind HL7 CBC histogram curves (HISTOGRAM.BINARY base64 or numeric arrays)
        // WITHOUT polluting `items` (preserving 100% compatibility with scalar item parsers)
        const parsedHistogram = parseHl7HistogramObx({
          rawCodePart,
          testCode,
          testName,
          testIdentifier,
          valueType,
          value,
        });
        if (parsedHistogram) {
          if (!currentBlock) {
            currentBlock = {
              patientId: currentPatient.patientId,
              patientName: currentPatient.patientName,
              pidSampleCandidate: currentPatient.pidSampleCandidate,
              alternateSampleBarcodes: [],
              messageType,
              items: [],
              histograms: {},
              lines: [],
              hasObr: false,
              hasPid: Boolean(currentPatient.patientId || currentPatient.patientName),
            };
          }
          currentBlock.histograms[parsedHistogram.channel] = parsedHistogram.points;
          currentBlock.lines.push(line);
          continue;
        }

        // Dymind DH33/DH36 occasionally emits numeric clinical CBC values with OBX-2 = IS instead of NM
        const isDymindNumericIsResult =
          valueType === 'IS' &&
          /^[<>]?\s*\d+(?:\.\d+)?$/.test(value) &&
          CLINICAL_NUMERIC_CBC_IS_RE.test(normalizedCode) &&
          !/^(0800|0100|120|150|151)/.test(rawCodePart);

        // Skip analyzer system metadata OBX segments (Take Mode, Blood Mode, Test Mode, Ref Group, Age, Remark, Histogram lines, Alarm flags)
        if (
          (valueType === 'IS' && !isDymindNumericIsResult) ||
          valueType === 'ED' ||
          upperCode.includes('HISTOGRAM') ||
          upperCode.includes('SCATTERGRAM') ||
          upperCode.includes('CURVE') ||
          [
            'TAKE MODE',
            'BLOOD MODE',
            'TEST MODE',
            'REF GROUP',
            'AGE',
            'REMARK',
            'GRANULARITY',
            'PROJECT NAME',
          ].includes(upperCode) ||
          /^(0800|0100|120|150|151)/.test(rawCodePart)
        ) {
          continue;
        }

        if (!currentBlock) {
          currentBlock = {
            patientId: currentPatient.patientId,
            patientName: currentPatient.patientName,
            pidSampleCandidate: currentPatient.pidSampleCandidate,
            alternateSampleBarcodes: [],
            messageType,
            items: [],
            histograms: {},
            lines: [],
            hasObr: false,
            hasPid: Boolean(currentPatient.patientId || currentPatient.patientName),
          };
        }

        if (normalizedCode && value) {
          const cleanFlag = flag.toUpperCase();
          const isAbnormal = ['H', 'L', 'A', 'AA', 'HH', 'LL', 'POS', 'POSITIVE', '+', '-'].includes(cleanFlag);
          const isCritical = ['HH', 'LL', 'CRIT', 'PANIC', 'C'].includes(cleanFlag);

          currentBlock.items.push({
            testCode: normalizedCode,
            testName,
            value,
            unit,
            flags: flag || undefined,
            isAbnormal,
            isCritical,
          });
        }
        currentBlock.lines.push(line);
        break;
      }
      default: {
        if (currentBlock) {
          currentBlock.lines.push(line);
        }
        break;
      }
    }
  }

  flushCurrentBlock();

  const now = new Date();
  if (blocks.length === 0) {
    return [
      {
        protocol: 'HL7_V2',
        sampleNumber: undefined,
        sampleBarcode: undefined,
        patientName: currentPatient.patientName,
        patientId: currentPatient.patientId,
        messageType,
        ...(mshIsControlOrCalibration ? { isControlOrCalibration: true } : {}),
        timestamp: now,
        items: [],
        rawMessage: raw,
      },
    ];
  }

  const finalizeBlock = (b: Hl7Block, useOriginalRaw: boolean): ParsedAnalyzerMessage => {
    let sampleBarcode = b.sampleBarcode;
    let sampleNumber = b.sampleNumber;
    // Fallback for analyzers (like Dymind DH33 or FAC200) that send Sample ID in PID-3/PID-2 with empty OBR-2/OBR-3
    if (!sampleBarcode && b.pidSampleCandidate) {
      sampleBarcode = b.pidSampleCandidate;
      const num = b.pidSampleCandidate.match(/\d+/);
      if (num) sampleNumber = parseInt(num[0], 10);
    }
    const cleanHistograms = sanitizeHistograms(b.histograms);
    const alternateSampleBarcodes = b.alternateSampleBarcodes.filter(
      (c) => c && c !== sampleBarcode
    );
    return {
      protocol: 'HL7_V2',
      sampleNumber,
      sampleBarcode,
      ...(alternateSampleBarcodes.length > 0 ? { alternateSampleBarcodes } : {}),
      patientName: b.patientName,
      patientId: b.patientId,
      messageType: b.messageType,
      ...(b.isControlOrCalibration || mshIsControlOrCalibration ? { isControlOrCalibration: true } : {}),
      timestamp: now,
      items: b.items,
      ...(cleanHistograms ? { histograms: cleanHistograms } : {}),
      rawMessage: useOriginalRaw ? raw : [mshLine, ...b.lines].filter(Boolean).join('\r'),
    };
  };

  if (blocks.length === 1) {
    return [finalizeBlock(blocks[0], true)];
  }

  return blocks.map((b) => finalizeBlock(b, false));
}

/**
 * Parses HL7 v2.x (ORU^R01) (backward-compatible single-message entrypoint).
 */
export function parseHl7V2(raw: string): ParsedAnalyzerMessage {
  return parseHl7V2Messages(raw)[0];
}

/**
 * Universal multi-patient / multi-order dispatcher
 */
export function parseDeviceMessages(protocol: string, raw: string): ParsedAnalyzerMessage[] {
  if (protocol === 'HL7_V2' || raw.includes('MSH|^~\\&') || raw.startsWith('\x0BMSH')) {
    return parseHl7V2Messages(raw);
  }
  return parseAstm1394Messages(raw);
}

/**
 * Universal dispatcher (backward-compatible single-message entrypoint)
 */
export function parseDeviceMessage(protocol: string, raw: string): ParsedAnalyzerMessage {
  return parseDeviceMessages(protocol, raw)[0];
}

/**
 * Helper to compute ASTM E1381 checksum (sum of ASCII mod 256, hex 2-digit uppercase)
 */
export function calculateAstmChecksum(frameContent: string): string {
  let sum = 0;
  for (let i = 0; i < frameContent.length; i++) {
    sum = (sum + frameContent.charCodeAt(i)) % 256;
  }
  return sum.toString(16).toUpperCase().padStart(2, '0');
}

export interface SimulationFrame {
  id: string;
  timeOffsetMs: number;
  timestamp: string;
  direction: 'TX' | 'RX';
  type: 'ENQ' | 'ACK' | 'STX' | 'DATA' | 'EOT' | 'MLLP';
  content: string;
  hexDisplay: string;
  description: string;
}

export interface GeneratedSimulation {
  rawMessage: string;
  protocol: 'ASTM_1394' | 'HL7_V2';
  profileKey: ClinicalProfileKey;
  profileName: string;
  sampleNumber: number;
  sampleBarcode: string;
  patientName: string;
  frames: SimulationFrame[];
  parsed: ParsedAnalyzerMessage;
}

/**
 * Generates realistic quasi-real simulation frames and raw packets
 */
export function generateAnalyzerSimulation(params: {
  device: {
    name: string;
    brand: string;
    model: string;
    category: string;
    protocol: 'ASTM_1394' | 'HL7_V2' | string;
    mappings?: Array<{ deviceTestCode: string; deviceTestName: string; unit?: string }>;
  };
  sampleNumber: number;
  sampleBarcode?: string;
  patientName?: string;
  profileKey?: ClinicalProfileKey;
}): GeneratedSimulation {
  const profileKey = params.profileKey || 'NORMAL_ADULT';
  const profile = CLINICAL_PROFILES[profileKey] || CLINICAL_PROFILES.NORMAL_ADULT;
  const sampleNum = params.sampleNumber || 1001;
  const sampleBarcode = params.sampleBarcode || `SMP-${sampleNum}`;
  const patName = params.patientName || 'عينة فحص تجريبية';
  const protocol = (params.device.protocol === 'HL7_V2' ? 'HL7_V2' : 'ASTM_1394') as 'ASTM_1394' | 'HL7_V2';

  const dateNow = new Date();
  const dateStrAstm = dateNow.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const dateStrHl7 = dateNow.toISOString().replace(/[-:T]/g, '').slice(0, 14);

  // Extract items from profile relevant to device category/mappings
  const targetItems: ParsedItem[] = [];
  const mappings = params.device.mappings && params.device.mappings.length > 0 
    ? params.device.mappings 
    : Object.keys(profile.results).map(k => ({ deviceTestCode: k, deviceTestName: k, unit: profile.results[k].unit }));

  for (const map of mappings) {
    const code = map.deviceTestCode.toUpperCase();
    const found = profile.results[code] || profile.results[map.deviceTestCode];
    if (found) {
      const cleanFlag = (found.flag || 'N').toUpperCase();
      const isAbnormal = ['H', 'L', 'A', 'AA', 'HH', 'LL'].includes(cleanFlag);
      const isCritical = ['HH', 'LL', 'CRIT'].includes(cleanFlag);
      targetItems.push({
        testCode: code,
        testName: map.deviceTestName || code,
        value: found.value,
        unit: map.unit || found.unit || '',
        flags: found.flag !== 'N' ? found.flag : undefined,
        isAbnormal,
        isCritical,
      });
    }
  }

  // If no mapped items found, fallback to top 6 profile results
  if (targetItems.length === 0) {
    const keys = Object.keys(profile.results).slice(0, 6);
    for (const k of keys) {
      const found = profile.results[k];
      targetItems.push({
        testCode: k,
        testName: k,
        value: found.value,
        unit: found.unit || '',
        flags: found.flag !== 'N' ? found.flag : undefined,
        isAbnormal: found.flag !== 'N',
        isCritical: ['HH', 'LL'].includes(found.flag || ''),
      });
    }
  }

  const frames: SimulationFrame[] = [];
  let rawAccumulator = '';
  let timeMs = 0;

  if (protocol === 'ASTM_1394') {
    // 1. Handshake ENQ -> ACK
    frames.push({
      id: `f-${Date.now()}-1`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'TX',
      type: 'ENQ',
      content: '<ENQ>',
      hexDisplay: '05',
      description: `طلب فتح جلسة إرسال من جهاز ${params.device.brand} ${params.device.model} (Enquiry)`,
    });
    timeMs += 120;

    frames.push({
      id: `f-${Date.now()}-2`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'RX',
      type: 'ACK',
      content: '<ACK>',
      hexDisplay: '06',
      description: 'نظام LIS يؤكد استعداده لاستقبال البيانات (Acknowledge)',
    });
    timeMs += 180;

    // 2. Header frame
    const headerPayload = `1H|\\^&|||${params.device.brand}^${params.device.model}^1.0|||||||P|1394-97|${dateStrAstm}\r\x03`;
    const csH = calculateAstmChecksum(headerPayload);
    const fullHeader = `\x02${headerPayload}${csH}\r\n`;
    rawAccumulator += `H|\\^&|||${params.device.brand}^${params.device.model}|||||||P|1394-97|${dateStrAstm}\n`;

    frames.push({
      id: `f-${Date.now()}-3`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'TX',
      type: 'STX',
      content: `<STX>1H|\\^&|||${params.device.brand}^${params.device.model}|||||||P|1394-97|${dateStrAstm}<CR><ETX>${csH}<CR><LF>`,
      hexDisplay: Buffer.from(fullHeader).toString('hex').toUpperCase().slice(0, 48) + '...',
      description: 'إرسال سجل ترويسة الجهاز ASTM Header Frame (H)',
    });
    timeMs += 90;

    frames.push({
      id: `f-${Date.now()}-4`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'RX',
      type: 'ACK',
      content: '<ACK>',
      hexDisplay: '06',
      description: 'تأكيد استلام ترويسة الجهاز من قبل LIS',
    });
    timeMs += 110;

    // 3. Patient frame
    const patPayload = `2P|1|||pat-${sampleNum}|${patName}^^|||U||||||||||||||||||||||||\r\x03`;
    const csP = calculateAstmChecksum(patPayload);
    const fullPat = `\x02${patPayload}${csP}\r\n`;
    rawAccumulator += `P|1|||pat-${sampleNum}|${patName}^^|\n`;

    frames.push({
      id: `f-${Date.now()}-5`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'TX',
      type: 'DATA',
      content: `<STX>2P|1|||pat-${sampleNum}|${patName}^^<CR><ETX>${csP}<CR><LF>`,
      hexDisplay: Buffer.from(fullPat).toString('hex').toUpperCase().slice(0, 48) + '...',
      description: `إرسال بيانات المريض ASTM Patient Frame (P: ${patName})`,
    });
    timeMs += 80;

    frames.push({
      id: `f-${Date.now()}-6`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'RX',
      type: 'ACK',
      content: '<ACK>',
      hexDisplay: '06',
      description: 'تأكيد استلام سجل المريض',
    });
    timeMs += 100;

    // 4. Order frame
    const orderPayload = `3O|1|${sampleBarcode}||^^^Routine|||${dateStrAstm}||||N||||Serum||||||||||O\r\x03`;
    const csO = calculateAstmChecksum(orderPayload);
    const fullOrder = `\x02${orderPayload}${csO}\r\n`;
    rawAccumulator += `O|1|${sampleBarcode}||^^^Routine|||${dateStrAstm}\n`;

    frames.push({
      id: `f-${Date.now()}-7`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'TX',
      type: 'DATA',
      content: `<STX>3O|1|${sampleBarcode}||^^^Routine<CR><ETX>${csO}<CR><LF>`,
      hexDisplay: Buffer.from(fullOrder).toString('hex').toUpperCase().slice(0, 48) + '...',
      description: `إرسال أمر الفحص ورقم العينة ASTM Order Frame (O: #${sampleNum} / ${sampleBarcode})`,
    });
    timeMs += 80;

    frames.push({
      id: `f-${Date.now()}-8`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'RX',
      type: 'ACK',
      content: '<ACK>',
      hexDisplay: '06',
      description: 'تأكيد استلام رقم العينة',
    });
    timeMs += 110;

    // 5. Result frames
    let seq = 4;
    targetItems.forEach((item, idx) => {
      const frameNum = (seq % 8);
      const flagStr = item.flags || 'N';
      const rPayload = `${frameNum}R|${idx + 1}|^^^${item.testCode}^${item.testName}|${item.value}|${item.unit}||${flagStr}||F||||${dateStrAstm}\r\x03`;
      const csR = calculateAstmChecksum(rPayload);
      const fullR = `\x02${rPayload}${csR}\r\n`;
      rawAccumulator += `R|${idx + 1}|^^^${item.testCode}^${item.testName}|${item.value}|${item.unit}||${flagStr}||F||||${dateStrAstm}\n`;

      frames.push({
        id: `f-${Date.now()}-r-${idx}`,
        timeOffsetMs: timeMs,
        timestamp: formatEnglishTime(Date.now() + timeMs, true),
        direction: 'TX',
        type: 'DATA',
        content: `<STX>${frameNum}R|${idx + 1}|^^^${item.testCode}|${item.value}|${item.unit}||${flagStr}<CR><ETX>${csR}<CR><LF>`,
        hexDisplay: Buffer.from(fullR).toString('hex').toUpperCase().slice(0, 48) + '...',
        description: `إرسال نتيجة [${item.testCode}: ${item.value} ${item.unit}] (العلامة: ${flagStr})`,
      });
      timeMs += 60;

      frames.push({
        id: `f-${Date.now()}-rack-${idx}`,
        timeOffsetMs: timeMs,
        timestamp: formatEnglishTime(Date.now() + timeMs, true),
        direction: 'RX',
        type: 'ACK',
        content: '<ACK>',
        hexDisplay: '06',
        description: `تأكيد قيد نتيجة ${item.testCode}`,
      });
      timeMs += 70;
      seq++;
    });

    // 6. Terminator frame
    const termPayload = `${seq % 8}L|1|N\r\x03`;
    const csL = calculateAstmChecksum(termPayload);
    rawAccumulator += `L|1|N\n`;

    frames.push({
      id: `f-${Date.now()}-term`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'TX',
      type: 'DATA',
      content: `<STX>${seq % 8}L|1|N<CR><ETX>${csL}<CR><LF>`,
      hexDisplay: '02314C7C317C4E0D0330330D0A',
      description: 'إرسال سجل نهاية الرسالة ASTM Terminator Frame (L)',
    });
    timeMs += 70;

    frames.push({
      id: `f-${Date.now()}-term-ack`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'RX',
      type: 'ACK',
      content: '<ACK>',
      hexDisplay: '06',
      description: 'تأكيد استلام نهاية الرسالة',
    });
    timeMs += 90;

    // 7. EOT
    frames.push({
      id: `f-${Date.now()}-eot`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'TX',
      type: 'EOT',
      content: '<EOT>',
      hexDisplay: '04',
      description: 'إنهاء جلسة الإرسال بنجاح وإغلاق المنفذ (End of Transmission)',
    });

  } else {
    // HL7 v2.3.1
    const msgControlId = `MSG${Date.now().toString().slice(-6)}`;
    const mshSegment = `MSH|^~\\&|${params.device.brand}_${params.device.model}|LAB|LIS_HOST|HOSPITAL|${dateStrHl7}||ORU^R01|${msgControlId}|P|2.3.1||||||UNICODE`;
    const pidSegment = `PID|1||pat-${sampleNum}||${patName}|||||||||||||`;
    const obrSegment = `OBR|1|${sampleBarcode}|${sampleBarcode}|ANALYZER_RUN^Routine|||${dateStrHl7}||||||||||||||||F`;
    
    const obxSegments: string[] = [];
    targetItems.forEach((item, idx) => {
      const flagStr = item.flags || 'N';
      obxSegments.push(`OBX|${idx + 1}|NM|${item.testCode}^${item.testName}^LN|1|${item.value}|${item.unit}|RefRange|${flagStr}|||F`);
    });

    const hl7Body = [mshSegment, pidSegment, obrSegment, ...obxSegments].join('\r');
    rawAccumulator = [mshSegment, pidSegment, obrSegment, ...obxSegments].join('\n');
    const fullMllp = `\x0B${hl7Body}\x1C\x0D`;

    // 1. Socket Connect & MLLP Start
    frames.push({
      id: `f-${Date.now()}-mllp-start`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'TX',
      type: 'MLLP',
      content: '<VT> MLLP Block Start (0x0B)',
      hexDisplay: '0B',
      description: `اتصال سوكت TCP ناجح من ${params.device.brand} وبدء حزمة MLLP`,
    });
    timeMs += 120;

    // 2. Transmit HL7 Message
    frames.push({
      id: `f-${Date.now()}-hl7-data`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'TX',
      type: 'DATA',
      content: `${mshSegment}\n${pidSegment}\n${obrSegment}\n[+${obxSegments.length} OBX Results]`,
      hexDisplay: Buffer.from(fullMllp).toString('hex').toUpperCase().slice(0, 64) + '...',
      description: `إرسال رسالة HL7 v2.3.1 كاملة لعينة #${sampleNum} (${obxSegments.length} فحوصات)`,
    });
    timeMs += 250;

    // 3. MLLP End
    frames.push({
      id: `f-${Date.now()}-mllp-end`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'TX',
      type: 'MLLP',
      content: '<FS><CR> MLLP Block End (0x1C 0x0D)',
      hexDisplay: '1C0D',
      description: 'إغلاق حزمة بروتوكول MLLP',
    });
    timeMs += 100;

    // 4. LIS ACK Response
    const ackHl7 = `MSH|^~\\&|LIS_HOST|HOSPITAL|${params.device.brand}_${params.device.model}|LAB|${dateStrHl7}||ACK^R01|ACK${Date.now().toString().slice(-6)}|P|2.3.1\rMSA|AA|${msgControlId}|Message accepted successfully`;
    frames.push({
      id: `f-${Date.now()}-hl7-ack`,
      timeOffsetMs: timeMs,
      timestamp: formatEnglishTime(Date.now() + timeMs, true),
      direction: 'RX',
      type: 'ACK',
      content: `<VT>${ackHl7}<FS><CR>`,
      hexDisplay: Buffer.from(`\x0B${ackHl7}\x1C\x0D`).toString('hex').toUpperCase().slice(0, 48) + '...',
      description: 'نظام LIS يرسل رد التأكيد HL7 ACK^R01 (MSA|AA - تمت المعالجة بنجاح)',
    });
  }

  const parsed = protocol === 'HL7_V2' ? parseHl7V2(rawAccumulator) : parseAstm1394(rawAccumulator);
  parsed.sampleNumber = sampleNum;
  parsed.sampleBarcode = sampleBarcode;
  parsed.patientName = patName;
  parsed.items = targetItems;

  return {
    rawMessage: rawAccumulator,
    protocol,
    profileKey,
    profileName: profile.labelAr,
    sampleNumber: sampleNum,
    sampleBarcode,
    patientName: patName,
    frames,
    parsed,
  };
}

export interface SmartAnalyzerValueFormatOptions {
  /** Optional unit-conversion multiplier (default 1). */
  multiplier?: number;
  /** Maximum decimal places for standard values >= smallValueThreshold (default 2). */
  maxDecimals?: number;
  /** Positive magnitude below which significant-digit protection kicks in (default 0.1). */
  smallValueThreshold?: number;
  /** Minimum significant digits preserved for non-zero values < smallValueThreshold (default 2). */
  minSignificantDigitsForSmall?: number;
}

const ANALYZER_NUMERIC_RESULT_RE = /^([<>]=?\s*)?([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/;
const MAX_SMALL_ANALYZER_DECIMALS = 8;

function trimTrailingDecimalZeros(numStr: string): string {
  if (!numStr.includes('.')) return numStr;
  return numStr.replace(/\.?0+$/, '') || '0';
}

function roundPositiveNumberToDecimalString(absNum: number, decimals: number): string {
  const safeDecimals = Math.max(0, Math.min(MAX_SMALL_ANALYZER_DECIMALS, Math.trunc(decimals)));
  if (absNum === 0) return '0';

  const expStr = absNum.toExponential();
  const [mantissa, expPart] = expStr.split('e');
  const exp = parseInt(expPart || '0', 10);
  if (!Number.isFinite(exp)) return String(absNum);

  const shiftedExp = exp + safeDecimals;
  if (shiftedExp < -1) return '0';

  const shifted = Number(`${mantissa}e${shiftedExp}`);
  if (!Number.isFinite(shifted) || shifted >= 1e15) {
    return trimTrailingDecimalZeros(absNum.toFixed(safeDecimals));
  }

  const roundedInt = Math.round(shifted);
  if (roundedInt === 0) return '0';

  const digits = roundedInt.toFixed(0);
  if (safeDecimals === 0) return digits;

  const padded = digits.padStart(safeDecimals + 1, '0');
  const intPart = padded.slice(0, padded.length - safeDecimals);
  const fracPart = padded.slice(padded.length - safeDecimals);
  return trimTrailingDecimalZeros(`${intPart}.${fracPart}`);
}

/**
 * Smart Clinical Protected Rounding (max 2 decimals) for automated analyzer results:
 * - Preserves non-numeric strings (e.g. "Negative", "Non-Reactive (0.12)", "1:160") untouched.
 * - Preserves comparison prefixes ("<", "<=", ">", ">=") alongside the numeric portion.
 * - Preserves values that already have <= maxDecimals (<= 2) decimal places when multiplier === 1
 *   (e.g. "65.0", "3.10", "8.0", "4.90", "0.08") for full CBC / CLIA display compatibility.
 * - For values with > maxDecimals (e.g. chemistry analyzers sending 4 decimal places like
 *   "112.0000" or "34.6789") or after applying a non-unit multiplier:
 *   * Values with |n| >= smallValueThreshold (default 0.1) are rounded half-away-from-zero to at
 *     most maxDecimals (2) and stripped of trailing zeros ("112.0000" -> "112", "34.6789" -> "34.68",
 *     "0.8421" -> "0.84", "0.1560" -> "0.16").
 *   * Small non-zero values with 0 < |n| < smallValueThreshold (e.g. TSH "0.0048", Troponin "0.0184",
 *     PSA "0.0032") are automatically protected by preserving at least minSignificantDigitsForSmall
 *     (default 2) significant digits so they NEVER collapse to "0" or "0.00".
 */
export function formatSmartAnalyzerResultValue(
  rawValue: string,
  options: SmartAnalyzerValueFormatOptions = {}
): string {
  const trimmed = String(rawValue ?? '').trim();
  if (!trimmed) return '';

  const match = trimmed.match(ANALYZER_NUMERIC_RESULT_RE);
  if (!match) return trimmed;

  const prefix = match[1] || '';
  const numToken = match[2];
  const rawMultiplier = options.multiplier;
  const hasMultiplier =
    typeof rawMultiplier === 'number' &&
    Number.isFinite(rawMultiplier) &&
    rawMultiplier !== 1;
  const maxDecimals =
    typeof options.maxDecimals === 'number' && Number.isFinite(options.maxDecimals) && options.maxDecimals >= 0
      ? Math.trunc(options.maxDecimals)
      : 2;
  const smallValueThreshold =
    typeof options.smallValueThreshold === 'number' &&
    Number.isFinite(options.smallValueThreshold) &&
    options.smallValueThreshold > 0
      ? options.smallValueThreshold
      : 0.1;
  const minSigForSmall =
    typeof options.minSignificantDigitsForSmall === 'number' &&
    Number.isFinite(options.minSignificantDigitsForSmall) &&
    options.minSignificantDigitsForSmall >= 1
      ? Math.trunc(options.minSignificantDigitsForSmall)
      : 2;

  const dotIdx = numToken.indexOf('.');
  const originalDecimals = dotIdx >= 0 ? numToken.length - dotIdx - 1 : 0;

  // Preserve analyzer-formatted values that already comply with <= maxDecimals when multiplier is 1
  if (!hasMultiplier && originalDecimals <= maxDecimals) {
    return trimmed;
  }

  const baseNum = Number(numToken);
  if (!Number.isFinite(baseNum)) return trimmed;

  const finalNum = hasMultiplier ? baseNum * rawMultiplier! : baseNum;
  if (!Number.isFinite(finalNum)) return trimmed;

  if (finalNum === 0) {
    return `${prefix}0`;
  }

  const isNegative = finalNum < 0;
  const absNum = Math.abs(finalNum);

  let targetDecimals = maxDecimals;
  if (absNum < smallValueThreshold) {
    const [, expPart] = absNum.toExponential().split('e');
    const exp = parseInt(expPart || '0', 10);
    if (Number.isFinite(exp) && exp < 0) {
      const leadingZerosAfterDecimal = Math.max(0, -exp - 1);
      targetDecimals = Math.min(
        MAX_SMALL_ANALYZER_DECIMALS,
        Math.max(maxDecimals, leadingZerosAfterDecimal + minSigForSmall)
      );
    }
  }

  const formattedAbs = roundPositiveNumberToDecimalString(absNum, targetDecimals);
  if (formattedAbs === '0') {
    return `${prefix}0`;
  }
  return `${prefix}${isNegative ? '-' : ''}${formattedAbs}`;
}
