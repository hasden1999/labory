/**
 * High-Resolution Medical Vector SVG Builders for Seminal Fluid Analysis (S.F.A)
 * - Motility Proportion Pie Chart (PR / NP / IM)
 * - Abnormal Morphology Bar Chart (Head / Midpiece / Tail / Micro)
 * - 4 Anatomical Sperm Morphology Defect Illustration Panels (Head, Neck/Midpiece, Tail, Micro Spermia)
 *
 * Pure string SVG builders shared by both SemenFormModal (live preview) and SfaPrintTemplate (A4/A5 PDF & print).
 */

export interface SemenIllustrationThemeOptions {
  accentColor?: string;
  compact?: boolean;
  darkUi?: boolean;
  monochrome?: boolean;
  maxHeight?: number;
}

export interface SemenPieMetrics {
  gradeABNum: number;
  gradeCNum: number;
  gradeDNum: number;
  isAzoospermia: boolean;
}

export interface SemenMorphologyChartMetrics {
  headTotal: number;
  neckTotal: number;
  tailTotal: number;
  microTotal: number;
}

function fmtClean(val: number, decimals = 1): string {
  if (!Number.isFinite(val)) return '0';
  const rounded = Number(val.toFixed(decimals));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function clampPctVal(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describePieSlice(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const span = endAngle - startAngle;
  if (span >= 359.99) {
    return `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${(cx - 0.01).toFixed(2)} ${cy - r} Z`;
  }
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = span <= 180 ? '0' : '1';
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
}

/**
 * 1. Reactive Motility Proportion Pie Chart (PR: Progressive A+B | NP: Non-Progressive C | IM: Immotile D)
 */
export function renderSemenMotilityPieChartSvg(
  metrics: SemenPieMetrics,
  options?: SemenIllustrationThemeOptions
): string {
  const compact = Boolean(options?.compact);
  const darkUi = Boolean(options?.darkUi);
  const mono = Boolean(options?.monochrome);
  const accent = mono ? '#1e293b' : (options?.accentColor || '#0f766e');

  const textCol = darkUi ? '#e2e8f0' : '#0f172a';
  const mutedCol = darkUi ? '#94a3b8' : '#475569';
  const borderCol = darkUi ? '#334155' : '#cbd5e1';

  const pr = metrics.isAzoospermia ? 0 : clampPctVal(metrics.gradeABNum);
  const np = metrics.isAzoospermia ? 0 : clampPctVal(metrics.gradeCNum);
  const im = metrics.isAzoospermia ? 0 : clampPctVal(metrics.gradeDNum);
  const total = pr + np + im;

  const slices = [
    {
      code: 'PR',
      label: 'Progressive (A+B)',
      value: pr,
      color: mono ? '#0f172a' : accent,
    },
    {
      code: 'NP',
      label: 'Non-Prog (C)',
      value: np,
      color: mono ? '#64748b' : '#f59e0b',
    },
    {
      code: 'IM',
      label: 'Immotile (D)',
      value: im,
      color: mono ? '#cbd5e1' : '#dc2626',
    },
  ];

  const w = 235;
  const h = 128;
  const maxH = compact ? 102 : 126;
  const cx = 64;
  const cy = 66;
  const r = 46;

  let curAngle = 0;
  const pathsHtml =
    total > 0
      ? slices
          .filter((s) => s.value > 0)
          .map((s) => {
            const sweep = (s.value / total) * 360;
            const d = describePieSlice(cx, cy, r, curAngle, curAngle + sweep);
            curAngle += sweep;
            return `<path d="${d}" fill="${s.color}" stroke="${darkUi ? '#0f172a' : '#ffffff'}" stroke-width="1.3" />`;
          })
          .join('')
      : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${darkUi ? '#1e293b' : '#f1f5f9'}" stroke="${borderCol}" stroke-width="1.2" />
         <text x="${cx}" y="${cy + 3}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${mutedCol}">0%</text>`;

  return `
    <svg width="100%" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" style="display: block; width: 100%; height: auto; max-height: ${maxH}px;" aria-label="Sperm Motility PR NP IM Pie Chart">
      <text x="${cx}" y="12" text-anchor="middle" font-size="9.5" font-weight="800" fill="${textCol}">Motility Distribution</text>
      ${pathsHtml}
      ${
        total > 0
          ? `<circle cx="${cx}" cy="${cy}" r="18" fill="${darkUi ? '#0f172a' : '#ffffff'}" />
             <text x="${cx}" y="${cy - 1}" text-anchor="middle" font-size="8.5" font-weight="800" fill="${textCol}">PR+NP</text>
             <text x="${cx}" y="${cy + 9.5}" text-anchor="middle" font-size="9" font-weight="900" fill="${accent}">${fmtClean(pr + np, 0)}%</text>`
          : ''
      }
      <!-- Right Legend -->
      <g transform="translate(122, 28)">
        ${slices
          .map(
            (s, i) => `
              <g transform="translate(0, ${i * 28})">
                <rect x="0" y="2" width="10" height="10" rx="2" fill="${s.color}" stroke="${borderCol}" stroke-width="0.6" />
                <text x="15" y="10.5" font-size="9.2" font-weight="800" fill="${textCol}">${s.code}: ${fmtClean(s.value, 1)}%</text>
                <text x="15" y="20.5" font-size="7.8" font-weight="600" fill="${mutedCol}">${s.label}</text>
              </g>
            `
          )
          .join('')}
      </g>
    </svg>
  `.trim();
}

/**
 * 2. Reactive Abnormal Forms Bar Chart (Head / Midpiece / Tail / Micro %)
 */
export function renderSemenMorphologyBarChartSvg(
  metrics: SemenMorphologyChartMetrics,
  options?: SemenIllustrationThemeOptions
): string {
  const compact = Boolean(options?.compact);
  const darkUi = Boolean(options?.darkUi);
  const mono = Boolean(options?.monochrome);
  const axisCol = darkUi ? '#94a3b8' : '#334155';
  const textCol = darkUi ? '#e2e8f0' : '#0f172a';
  const gridCol = darkUi ? 'rgba(148,163,184,0.18)' : '#e2e8f0';

  const bars = [
    { key: 'Head', value: clampPctVal(metrics.headTotal), fill: mono ? '#1e293b' : '#22c55e' },
    { key: 'Mid', value: clampPctVal(metrics.neckTotal), fill: mono ? '#475569' : '#eab308' },
    { key: 'Tail', value: clampPctVal(metrics.tailTotal), fill: mono ? '#64748b' : '#2563eb' },
    { key: 'Micro', value: clampPctVal(metrics.microTotal), fill: mono ? '#94a3b8' : '#ef4444' },
  ];

  const maxObserved = Math.max(...bars.map((b) => b.value), 5);
  const yMax = Math.min(100, Math.max(10, Math.ceil(maxObserved / 5) * 5));
  const tickStep = yMax <= 10 ? 2 : yMax <= 25 ? 5 : yMax <= 50 ? 10 : 20;
  const yTicks: number[] = [];
  for (let v = 0; v <= yMax; v += tickStep) yTicks.push(v);
  if (yTicks[yTicks.length - 1] !== yMax) yTicks.push(yMax);

  const w = 235;
  const h = 175;
  const maxH = options?.maxHeight ?? (compact ? 132 : 172);
  const padL = 28;
  const padR = 12;
  const padT = 24;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const slotW = plotW / bars.length;
  const barW = Math.min(28, slotW * 0.56);

  const yFor = (val: number) => padT + plotH - (Math.min(yMax, val) / yMax) * plotH;

  return `
    <svg width="100%" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" style="display: block; width: 100%; height: auto; max-height: ${maxH}px;" aria-label="Abnormal Sperm Forms Bar Chart">
      <text x="${(padL + w - padR) / 2}" y="13" text-anchor="middle" font-size="10" font-weight="800" fill="${mono ? '#0f172a' : '#9f1239'}">Abnormal Forms (%)</text>
      ${yTicks
        .filter((t) => t > 0)
        .map((t) => {
          const y = yFor(t).toFixed(1);
          return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="${gridCol}" stroke-width="0.7" stroke-dasharray="2,2" />`;
        })
        .join('')}
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="${axisCol}" stroke-width="1.15" />
      <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="${axisCol}" stroke-width="1.15" />
      ${yTicks
        .map((t) => {
          const y = yFor(t);
          return `<text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="8.5" font-weight="600" fill="${textCol}">${t}</text>`;
        })
        .join('')}
      ${bars
        .map((b, i) => {
          const cx = padL + slotW * i + slotW / 2;
          const x = cx - barW / 2;
          const topY = yFor(b.value);
          const barH = Math.max(0, padT + plotH - topY);
          return `
            <rect x="${x.toFixed(1)}" y="${topY.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" fill="${b.fill}" stroke="${axisCol}" stroke-width="0.9" rx="1.5" />
            <text x="${cx.toFixed(1)}" y="${Math.max(padT + 8, topY - 4).toFixed(1)}" text-anchor="middle" font-size="8.8" font-weight="800" fill="${textCol}">${fmtClean(b.value, 1)}</text>
            <text x="${cx.toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="${mono ? '#0f172a' : '#9f1239'}">${b.key}</text>
          `;
        })
        .join('')}
    </svg>
  `.trim();
}

export type MorphologyDiagramCategory = 'HEAD' | 'NECK' | 'TAIL' | 'MICRO';

/**
 * 3. Anatomical Vector Illustration Panels (Head, Neck/Midpiece, Tail, Micro Spermia)
 * Crisp clinical illustrations matching WHO sperm morphology reference atlases.
 */
export function renderSemenMorphologyDiagramSvg(
  category: MorphologyDiagramCategory,
  percentageValue: number,
  options?: SemenIllustrationThemeOptions
): string {
  const mono = Boolean(options?.monochrome);
  const darkUi = Boolean(options?.darkUi);
  const compact = Boolean(options?.compact);

  const bg = darkUi ? '#0f172a' : '#f8fafc';
  const border = darkUi ? '#334155' : '#94a3b8';
  const ink = darkUi ? '#e2e8f0' : '#1e293b';
  const subtle = darkUi ? '#64748b' : '#64748b';
  const headGradStart = mono ? '#cbd5e1' : '#f59e0b';
  const headGradMid = mono ? '#94a3b8' : '#22c55e';
  const headGradEnd = mono ? '#475569' : '#0284c7';
  const tailCol = mono ? '#334155' : '#1d4ed8';
  const hiRing = mono ? '#0f172a' : '#dc2626';
  const badgeBg = darkUi ? '#1e293b' : '#ffffff';
  const pctStr = `${fmtClean(clampPctVal(percentageValue), 1)} %`;

  const gradId = `spermGrad_${category}_${mono ? 'm' : 'c'}`;
  const maxH = options?.maxHeight ?? (compact ? 92 : 114);

  let bodySvg = '';
  if (category === 'HEAD') {
    bodySvg = `
      <!-- 1. Tapered Head -->
      <g transform="translate(56, 26)">
        <ellipse cx="0" cy="0" rx="11" ry="4.2" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <path d="M 11 0 C 19 -3, 25 4, 34 1" fill="none" stroke="${tailCol}" stroke-width="1.6" stroke-linecap="round" />
        <text x="8" y="13" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Tapered</text>
      </g>
      <!-- 2. Pyriform Head -->
      <g transform="translate(132, 26)">
        <path d="M -11 0 C -11 -7, 0 -7, 8 -2 C 11 -1, 11 1, 8 2 C 0 7, -11 7, -11 0 Z" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <path d="M 10 0 C 18 3, 25 -3, 33 1" fill="none" stroke="${tailCol}" stroke-width="1.6" stroke-linecap="round" />
        <text x="8" y="14" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Pyriform</text>
      </g>
      <!-- 3. Round Head -->
      <g transform="translate(36, 70)">
        <circle cx="0" cy="0" r="8.5" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <path d="M 8.5 0 C 17 2, 24 -4, 33 1" fill="none" stroke="${tailCol}" stroke-width="1.6" stroke-linecap="round" />
        <text x="8" y="17" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Round</text>
      </g>
      <!-- 4. Vacuolated Head -->
      <g transform="translate(102, 70)">
        <ellipse cx="0" cy="0" rx="10" ry="6.8" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <circle cx="-3" cy="-1.5" r="2.1" fill="#ffffff" stroke="${hiRing}" stroke-width="0.7" />
        <circle cx="2.5" cy="1.8" r="1.8" fill="#ffffff" stroke="${hiRing}" stroke-width="0.7" />
        <path d="M 10 0 C 17 -3, 23 3, 30 0" fill="none" stroke="${tailCol}" stroke-width="1.6" stroke-linecap="round" />
        <text x="8" y="17" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Vacuolated</text>
      </g>
      <!-- 5. Amorphous Head -->
      <g transform="translate(166, 70)">
        <path d="M -9 -3 C -11 -9, -1 -8, 4 -5 C 10 -6, 12 2, 6 6 C 0 9, -9 6, -9 -3 Z" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <path d="M 9 1 C 16 -2, 22 4, 28 1" fill="none" stroke="${tailCol}" stroke-width="1.6" stroke-linecap="round" />
        <text x="6" y="17" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Amorphous</text>
      </g>
    `;
  } else if (category === 'NECK') {
    bodySvg = `
      <!-- 1. Bent Neck -->
      <g transform="translate(56, 28)">
        <ellipse cx="-2" cy="-3" rx="8.5" ry="5.5" transform="rotate(-32 -2 -3)" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <circle cx="6" cy="2" r="4.5" fill="none" stroke="${hiRing}" stroke-width="0.8" stroke-dasharray="1.8,1.5" />
        <path d="M 5 1 L 12 8 C 19 10, 27 4, 34 7" fill="none" stroke="${tailCol}" stroke-width="1.7" stroke-linecap="round" />
        <text x="12" y="19" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Bent neck</text>
      </g>
      <!-- 2. Asymmetrical Insertion -->
      <g transform="translate(136, 28)">
        <ellipse cx="0" cy="-2" rx="9" ry="5.8" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <circle cx="7" cy="3" r="4.5" fill="none" stroke="${hiRing}" stroke-width="0.8" stroke-dasharray="1.8,1.5" />
        <path d="M 6 3 C 15 4, 23 -1, 33 2" fill="none" stroke="${tailCol}" stroke-width="1.7" stroke-linecap="round" />
        <text x="12" y="19" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Asymmetrical</text>
      </g>
      <!-- 3. Thick Insertion / Midpiece -->
      <g transform="translate(54, 72)">
        <ellipse cx="0" cy="0" rx="8.8" ry="5.8" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <rect x="8.5" y="-3.2" width="10" height="6.4" rx="2.5" fill="${mono ? '#64748b' : '#f97316'}" stroke="${ink}" stroke-width="0.8" />
        <path d="M 18.5 0 C 25 -2, 31 3, 38 0" fill="none" stroke="${tailCol}" stroke-width="1.6" stroke-linecap="round" />
        <text x="14" y="17" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Thick insertion</text>
      </g>
      <!-- 4. Excess Residual Cytoplasm / Others -->
      <g transform="translate(136, 72)">
        <ellipse cx="0" cy="0" rx="8.5" ry="5.5" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <circle cx="11" cy="2" r="5" fill="${mono ? '#cbd5e1' : '#fde047'}" fill-opacity="0.8" stroke="${hiRing}" stroke-width="0.8" />
        <path d="M 9 0 C 18 -2, 26 3, 35 0" fill="none" stroke="${tailCol}" stroke-width="1.6" stroke-linecap="round" />
        <text x="14" y="17" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Cytoplasmic / Other</text>
      </g>
    `;
  } else if (category === 'TAIL') {
    bodySvg = `
      <!-- 1. Short Tail -->
      <g transform="translate(56, 28)">
        <ellipse cx="0" cy="0" rx="8.5" ry="5.5" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <path d="M 8.5 0 L 18 1" fill="none" stroke="${tailCol}" stroke-width="2" stroke-linecap="round" />
        <circle cx="15" cy="1" r="4.8" fill="none" stroke="${hiRing}" stroke-width="0.8" stroke-dasharray="1.8,1.5" />
        <text x="8" y="16" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Short tail</text>
      </g>
      <!-- 2. Bent Tail -->
      <g transform="translate(136, 28)">
        <ellipse cx="0" cy="0" rx="8.5" ry="5.5" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <path d="M 8.5 0 L 22 0 L 14 11 L 28 11" fill="none" stroke="${tailCol}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" />
        <circle cx="20" cy="4" r="6" fill="none" stroke="${hiRing}" stroke-width="0.8" stroke-dasharray="1.8,1.5" />
        <text x="12" y="20" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Bent tail</text>
      </g>
      <!-- 3. Coiled Tail -->
      <g transform="translate(56, 72)">
        <ellipse cx="0" cy="0" rx="8.5" ry="5.5" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <path d="M 8.5 0 C 16 -8, 28 -4, 24 5 C 21 11, 12 7, 15 1 C 17 -3, 23 0, 20 4" fill="none" stroke="${tailCol}" stroke-width="1.7" stroke-linecap="round" />
        <circle cx="19" cy="2" r="8.5" fill="none" stroke="${hiRing}" stroke-width="0.8" stroke-dasharray="1.8,1.5" />
        <text x="10" y="18" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Coiled tail</text>
      </g>
      <!-- 4. Double / Irregular Tail -->
      <g transform="translate(136, 72)">
        <ellipse cx="0" cy="0" rx="8.5" ry="5.5" fill="url(#${gradId})" stroke="${ink}" stroke-width="1" />
        <path d="M 8.5 -1 C 17 -6, 25 -2, 34 -5" fill="none" stroke="${tailCol}" stroke-width="1.5" stroke-linecap="round" />
        <path d="M 8.5 1 C 17 6, 25 2, 34 6" fill="none" stroke="${tailCol}" stroke-width="1.5" stroke-linecap="round" />
        <text x="12" y="18" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Double tail</text>
      </g>
    `;
  } else {
    // MICRO SPERMIA
    bodySvg = `
      <!-- Normal Reference Comparison (faint) -->
      <g transform="translate(52, 34)" opacity="0.55">
        <ellipse cx="0" cy="0" rx="9" ry="5.8" fill="none" stroke="${subtle}" stroke-width="1.1" stroke-dasharray="2,1.5" />
        <path d="M 9 0 C 18 -3, 27 3, 36 0" fill="none" stroke="${subtle}" stroke-width="1.3" stroke-dasharray="2,1.5" />
        <text x="14" y="16" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Normal ref.</text>
      </g>
      <!-- Micro Head 1 -->
      <g transform="translate(136, 32)">
        <circle cx="0" cy="0" r="8.5" fill="none" stroke="${hiRing}" stroke-width="0.8" stroke-dasharray="1.8,1.5" />
        <ellipse cx="0" cy="0" rx="3.8" ry="2.6" fill="url(#${gradId})" stroke="${ink}" stroke-width="0.9" />
        <path d="M 3.8 0 C 12 -2, 22 3, 32 0" fill="none" stroke="${tailCol}" stroke-width="1.5" stroke-linecap="round" />
        <text x="12" y="17" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Micro-head</text>
      </g>
      <!-- Pin / Small Acrosome -->
      <g transform="translate(56, 74)">
        <circle cx="0" cy="0" r="7.5" fill="none" stroke="${hiRing}" stroke-width="0.8" stroke-dasharray="1.8,1.5" />
        <circle cx="0" cy="0" r="2.6" fill="url(#${gradId})" stroke="${ink}" stroke-width="0.9" />
        <path d="M 2.6 0 C 12 3, 21 -3, 31 1" fill="none" stroke="${tailCol}" stroke-width="1.5" stroke-linecap="round" />
        <text x="12" y="16" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Pin-head</text>
      </g>
      <!-- Micro Oval -->
      <g transform="translate(136, 74)">
        <circle cx="0" cy="0" r="7.5" fill="none" stroke="${hiRing}" stroke-width="0.8" stroke-dasharray="1.8,1.5" />
        <ellipse cx="0" cy="0" rx="4.4" ry="2.5" fill="url(#${gradId})" stroke="${ink}" stroke-width="0.9" />
        <path d="M 4.4 0 C 13 -2, 22 3, 31 -1" fill="none" stroke="${tailCol}" stroke-width="1.5" stroke-linecap="round" />
        <text x="12" y="16" text-anchor="middle" font-size="6.8" font-weight="700" fill="${subtle}">Micro Spermia</text>
      </g>
    `;
  }

  return `
    <svg width="100%" viewBox="0 0 206 100" xmlns="http://www.w3.org/2000/svg" style="display: block; width: 100%; height: auto; max-height: ${maxH}px;" aria-label="${category} Sperm Morphology Illustration">
      <defs>
        <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="${headGradStart}" />
          <stop offset="55%" stop-color="${headGradMid}" />
          <stop offset="100%" stop-color="${headGradEnd}" />
        </linearGradient>
      </defs>
      <rect x="0.75" y="0.75" width="204.5" height="98.5" rx="4" fill="${bg}" stroke="${border}" stroke-width="1" />
      <!-- Percentage Badge Top-Left -->
      <rect x="5" y="5" width="38" height="14" rx="3" fill="${badgeBg}" stroke="${border}" stroke-width="0.8" />
      <text x="24" y="14.5" text-anchor="middle" font-size="8.5" font-weight="800" fill="${percentageValue > 0 && !mono ? '#b91c1c' : ink}">${pctStr}</text>
      ${bodySvg}
    </svg>
  `.trim();
}
