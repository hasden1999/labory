/**
 * ArchitecturalTemplates: 12 Print-House Full-Page Architectures + Universal Scientific Motifs
 * Single source of truth shared across Live Preview, Sample Print, PDF Export, WhatsApp PNGs, and Blank Forms.
 */

import {
  isArchitecturalTemplate,
  renderAdaptiveEmblemSvg,
  TEMPLATE_TO_HEADER_STYLE_MAP,
  HEADER_STYLE_TO_TEMPLATE_MAP,
} from '@lab-manager/domain';
import {
  expandHexColor6,
  isFullRowFlexibleSupervisorsMode,
  renderFlexibleSupervisorsHtml,
  resolveEffectiveA5AppearanceSettings,
} from '../../../../../lib/appearanceThemePack';

function escapeHtmlSafe(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sanitizeColor(val: unknown, fallback = '#1d4b8f'): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 64 || /[<>;{}"'\\`]/.test(trimmed)) return fallback;
  if (/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) return trimmed;
  if (/^rgba?\([0-9.,%\s]+\)$/i.test(trimmed)) return trimmed;
  return fallback;
}

function parseHexToRgb(hex: string): [number, number, number] | null {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3,4}$/i.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

function isLowContrastOnDarkBg(fgColor: string, darkBgColor: string): boolean {
  const fg = parseHexToRgb(fgColor);
  const bg = parseHexToRgb(darkBgColor);
  if (!fg || !bg) return false;
  const toLin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const lFg = 0.2126 * toLin(fg[0]) + 0.7152 * toLin(fg[1]) + 0.0722 * toLin(fg[2]);
  const lBg = 0.2126 * toLin(bg[0]) + 0.7152 * toLin(bg[1]) + 0.0722 * toLin(bg[2]);
  const ratio = (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
  const dist = Math.hypot(fg[0] - bg[0], fg[1] - bg[1], fg[2] - bg[2]);
  return ratio < 1.75 && dist < 120;
}

function sanitizeImgUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n"'()<>\\]/.test(trimmed)) return '';
  if (
    /^data:image\/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(trimmed) ||
    (/^\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp|gif)$/i.test(trimmed) && !trimmed.includes('..') && !trimmed.startsWith('//'))
  ) {
    return trimmed;
  }
  return '';
}

export function resolveArchitecturalDesignId(settings: any, template?: string): string | null {
  // Check the resolved primary template/style first — never fall through from an explicit legacy style to a stale field
  const primaryCandidate = template || settings?.headerStyle || settings?.reportTemplate;
  if (!primaryCandidate) return null;
  const raw = String(primaryCandidate).trim();
  if (!isArchitecturalTemplate(raw)) return null;
  const upper = raw.toUpperCase();
  if (TEMPLATE_TO_HEADER_STYLE_MAP[upper]) {
    return TEMPLATE_TO_HEADER_STYLE_MAP[upper];
  }
  const mapped = HEADER_STYLE_TO_TEMPLATE_MAP[raw.toLowerCase()];
  if (mapped && TEMPLATE_TO_HEADER_STYLE_MAP[mapped]) {
    return TEMPLATE_TO_HEADER_STYLE_MAP[mapped];
  }
  return raw.toLowerCase();
}

function renderMotifSvg(motif: string, primary: string, secondary: string, opacity: number): string {
  const op = Math.max(0.05, Math.min(0.6, opacity));
  if (motif === 'none') return '';
  if (motif === 'dna') {
    return `
      <svg viewBox="0 0 260 110" width="230" height="96" fill="none" style="opacity:${op};">
        <path d="M12,86 C54,18 96,18 134,54 C172,90 212,88 250,22" stroke="${primary}" stroke-width="5.5" stroke-linecap="round"/>
        <path d="M12,24 C54,90 96,90 134,54 C172,18 212,20 250,86" stroke="${secondary}" stroke-width="5.5" stroke-linecap="round"/>
        <line x1="36" y1="53" x2="36" y2="57" stroke="${primary}" stroke-width="3.2" stroke-linecap="round"/>
        <line x1="56" y1="36" x2="56" y2="74" stroke="${primary}" stroke-width="3.2" stroke-linecap="round"/>
        <line x1="76" y1="30" x2="76" y2="80" stroke="${primary}" stroke-width="3.2" stroke-linecap="round"/>
        <line x1="96" y1="34" x2="96" y2="75" stroke="${primary}" stroke-width="3.2" stroke-linecap="round"/>
        <line x1="170" y1="32" x2="170" y2="76" stroke="${secondary}" stroke-width="3.2" stroke-linecap="round"/>
        <line x1="190" y1="28" x2="190" y2="82" stroke="${secondary}" stroke-width="3.2" stroke-linecap="round"/>
        <line x1="210" y1="34" x2="210" y2="76" stroke="${secondary}" stroke-width="3.2" stroke-linecap="round"/>
        <line x1="230" y1="48" x2="230" y2="62" stroke="${secondary}" stroke-width="3.2" stroke-linecap="round"/>
      </svg>`;
  }
  if (motif === 'hex') {
    return `
      <svg viewBox="0 0 220 120" width="210" height="114" fill="none" style="opacity:${Math.min(0.65, op + 0.08)};">
        <g stroke="${primary}" stroke-width="1.5">
          <polygon points="36,12 58,24 58,50 36,62 14,50 14,24" fill="${primary}" fill-opacity="0.14"/>
          <polygon points="80,12 102,24 102,50 80,62 58,50 58,24"/>
          <polygon points="124,12 146,24 146,50 124,62 102,50 102,24" fill="${secondary}" fill-opacity="0.16"/>
          <polygon points="58,50 80,62 80,88 58,100 36,88 36,62"/>
          <polygon points="102,50 124,62 124,88 102,100 80,88 80,62" fill="${primary}" fill-opacity="0.12"/>
          <polygon points="146,50 168,62 168,88 146,100 124,88 124,62"/>
        </g>
        <circle cx="80" cy="62" r="3.2" fill="${secondary}"/><circle cx="124" cy="62" r="3.2" fill="${primary}"/>
      </svg>`;
  }
  if (motif === 'ecg') {
    return `
      <svg viewBox="0 0 260 66" width="240" height="58" fill="none" style="opacity:${Math.min(0.7, op + 0.14)};">
        <path d="M0,36 L58,36 L68,26 L76,42 L86,8 L96,58 L104,31 L114,36 L168,36 L176,27 L184,42 L192,15 L200,52 L208,33 L216,36 L260,36" stroke="${primary}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
  }
  if (motif === 'rings') {
    return `
      <svg viewBox="0 0 220 120" width="200" height="108" fill="none" style="opacity:${Math.min(0.65, op + 0.08)};">
        <circle cx="52" cy="48" r="46" stroke="${primary}" stroke-width="1.8"/>
        <circle cx="52" cy="48" r="32" stroke="${secondary}" stroke-width="1.5" stroke-dasharray="5 4"/>
        <circle cx="52" cy="48" r="18" stroke="${primary}" stroke-width="1.5"/>
        <circle cx="122" cy="70" r="24" stroke="${secondary}" stroke-width="1.4" stroke-opacity="0.7"/>
      </svg>`;
  }
  let dots = '';
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 10; c++) {
      dots += `<circle cx="${12 + c * 16}" cy="${12 + r * 16}" r="2.3" fill="${primary}" fill-opacity="${Math.max(0.14, 1 - (c * 0.09 + r * 0.12)).toFixed(2)}"/>`;
    }
  }
  return `<svg viewBox="0 0 180 90" width="170" height="84" style="opacity:${Math.min(0.65, op + 0.12)};">${dots}</svg>`;
}

/**
 * Renders full-bleed architectural SVG edge artwork + universal header scientific motif
 * inside `.report-edge-art-layer` (`position: absolute; inset: 0; overflow: hidden; z-index: 0;`).
 * Returns empty string for legacy 27 templates or when preprinted/disabled.
 */
export function renderArchitecturalEdgeArt(
  settings: any,
  template?: string,
  paperSize: 'A4' | 'A5' = 'A4'
): string {
  const d = resolveArchitecturalDesignId(settings, template);
  if (!d) return '';

  const hasLetterheadBg = Boolean(settings?.useLetterheadBackground && settings?.customLetterheadUrl);
  const isPreprinted = Boolean(
    !hasLetterheadBg &&
      (settings?.headerMode === 'PREPRINTED' ||
        (!settings?.headerMode && settings?.letterheadMode === 'PREPRINTED'))
  );
  if (isPreprinted || hasLetterheadBg) return '';

  const showEdgeArt = settings?.showEdgeArt !== false;
  const p = sanitizeColor(settings?.primaryColor, '#1d4b8f');
  const s = sanitizeColor(settings?.secondaryColor, '#3b82f6');
  const isA5 = paperSize === 'A5';
  const motif = String(settings?.headerMotif || (d === 'sana_editorial_sweep' ? 'dna' : d === 'bio_hex_molecular' ? 'hex' : d === 'cardio_ecg_horizon' ? 'ecg' : d === 'mayo_hospital_journal' || d === 'monochrome_print_master' ? 'none' : 'dots'));
  const motifOpacity = Math.max(6, Math.min(55, Number(settings?.motifOpacity ?? 22))) / 100;
  const motifHtml = renderMotifSvg(motif, p, s, motifOpacity);

  let art = '';
  if (showEdgeArt) {
    if (d === 'sana_editorial_sweep') {
      const rw = isA5 ? 195 : 275;
      const rh = isA5 ? 105 : 148;
      art = `
        <svg viewBox="0 0 280 150" width="${rw}" height="${rh}" preserveAspectRatio="none" style="position:absolute; top:0; left:0;">
          <path d="M0,0 L165,0 C118,46 68,94 0,136 Z" fill="${s}" fill-opacity="0.28"/>
          <path d="M0,0 L118,0 C78,42 42,76 0,108 Z" fill="${s}" fill-opacity="0.72"/>
          <path d="M0,0 L72,0 C46,30 24,52 0,72 Z" fill="${p}"/>
        </svg>
        <svg viewBox="0 0 240 60" width="${isA5 ? 155 : 225}" height="${isA5 ? 36 : 48}" preserveAspectRatio="none" style="position:absolute; bottom:0; right:0;">
          <path d="M240,60 L70,60 C130,36 185,20 240,0 Z" fill="${s}" fill-opacity="0.2"/>
          <path d="M240,60 L132,60 C172,44 208,30 240,14 Z" fill="${p}" fill-opacity="0.82"/>
        </svg>`;
    } else if (d === 'swiss_vertical_spine') {
      const spW = isA5 ? 11 : 15;
      art = `
        <div style="position:absolute; top:0; bottom:0; left:0; width:${spW}px; background:linear-gradient(180deg, ${p} 0%, ${p} 68%, ${s} 100%);"></div>
        <div style="position:absolute; top:0; left:${spW}px; right:0; height:3.5px; background:${p};"></div>
        <div style="position:absolute; bottom:0; left:${spW}px; right:0; height:2px; background:${s}; opacity:0.65;"></div>`;
    } else if (d === 'royal_guilloche_crest') {
      art = `
        <div style="position:absolute; inset:${isA5 ? 6 : 9}px; border:2px solid ${p}; pointer-events:none;"></div>
        <div style="position:absolute; inset:${isA5 ? 10 : 14}px; border:0.9px solid ${s}; pointer-events:none;"></div>
        <svg viewBox="0 0 60 60" width="38" height="38" style="position:absolute; top:${isA5 ? 5 : 8}px; right:${isA5 ? 5 : 8}px;"><path d="M60,0 L20,0 L20,7 L53,7 L53,40 L60,40 Z" fill="${s}"/><rect x="44" y="13" width="6" height="6" fill="${p}"/></svg>
        <svg viewBox="0 0 60 60" width="38" height="38" style="position:absolute; top:${isA5 ? 5 : 8}px; left:${isA5 ? 5 : 8}px;"><path d="M0,0 L40,0 L40,7 L7,7 L7,40 L0,40 Z" fill="${s}"/><rect x="10" y="13" width="6" height="6" fill="${p}"/></svg>
        <svg viewBox="0 0 60 60" width="38" height="38" style="position:absolute; bottom:${isA5 ? 5 : 8}px; right:${isA5 ? 5 : 8}px;"><path d="M60,60 L20,60 L20,53 L53,53 L53,20 L60,20 Z" fill="${s}"/></svg>
        <svg viewBox="0 0 60 60" width="38" height="38" style="position:absolute; bottom:${isA5 ? 5 : 8}px; left:${isA5 ? 5 : 8}px;"><path d="M0,60 L40,60 L40,53 L7,53 L7,20 L0,20 Z" fill="${s}"/></svg>`;
    } else if (d === 'bio_hex_molecular') {
      art = `
        <svg viewBox="0 0 800 130" width="100%" height="${isA5 ? 86 : 114}" preserveAspectRatio="none" style="position:absolute; top:0; left:0;">
          <polygon points="0,0 240,0 185,78 0,78" fill="${p}"/>
          <polygon points="240,0 264,0 209,78 185,78" fill="${s}" fill-opacity="0.72"/>
        </svg>
        <div style="position:absolute; bottom:0; left:0; right:0; height:6px; background:linear-gradient(90deg, ${p}, ${s}, ${p});"></div>`;
    } else if (d === 'organic_liquid_wave') {
      art = `
        <svg viewBox="0 0 800 135" width="100%" height="${isA5 ? 80 : 108}" preserveAspectRatio="none" style="position:absolute; top:0; left:0;">
          <path d="M0,0 L800,0 L800,72 C640,124 440,34 220,88 C110,114 45,94 0,78 Z" fill="${s}" fill-opacity="0.22"/>
          <path d="M0,0 L800,0 L800,52 C650,96 460,18 240,68 C120,94 52,72 0,56 Z" fill="${p}"/>
        </svg>
        <svg viewBox="0 0 800 54" width="100%" height="${isA5 ? 30 : 40}" preserveAspectRatio="none" style="position:absolute; bottom:0; left:0;">
          <path d="M0,54 L0,24 C240,-4 520,52 800,12 L800,54 Z" fill="${s}" fill-opacity="0.2"/>
          <path d="M0,54 L0,36 C260,12 540,56 800,26 L800,54 Z" fill="${p}" fill-opacity="0.86"/>
        </svg>`;
    } else if (d === 'diplomatic_bilingual') {
      art = `
        <div style="position:absolute; top:0; left:0; right:50%; height:7px; background:${s};"></div>
        <div style="position:absolute; top:0; left:50%; right:0; height:7px; background:${p};"></div>
        <div style="position:absolute; top:10px; left:0; right:0; height:1px; background:${p}; opacity:0.25;"></div>
        <div style="position:absolute; bottom:0; left:0; right:50%; height:6px; background:${p};"></div>
        <div style="position:absolute; bottom:0; left:50%; right:0; height:6px; background:${s};"></div>`;
    } else if (d === 'cardio_ecg_horizon') {
      art = `
        <div style="position:absolute; top:0; left:0; right:0; height:5px; background:linear-gradient(90deg, ${p}, ${s});"></div>
        <svg viewBox="0 0 800 44" width="100%" height="30" preserveAspectRatio="none" style="position:absolute; top:${isA5 ? 6 : 8}px; left:0; opacity:0.16;">
          <path d="M0,22 L280,22 L292,14 L302,30 L314,4 L326,40 L336,18 L348,22 L800,22" fill="none" stroke="${p}" stroke-width="2.5"/>
        </svg>
        <div style="position:absolute; bottom:0; left:0; right:0; height:4px; background:${p};"></div>`;
    } else if (d === 'architect_diagonal_fold') {
      const h = isA5 ? 92 : 124;
      art = `
        <svg viewBox="0 0 800 130" width="100%" height="${h}" preserveAspectRatio="none" style="position:absolute; top:0; left:0;">
          <polygon points="800,0 285,0 355,130 800,130" fill="${p}"/>
          <polygon points="258,0 285,0 355,130 328,130" fill="${s}"/>
          <polygon points="244,0 254,0 324,130 314,130" fill="${p}" fill-opacity="0.22"/>
        </svg>
        <svg viewBox="0 0 800 38" width="100%" height="${isA5 ? 24 : 32}" preserveAspectRatio="none" style="position:absolute; bottom:0; left:0;">
          <polygon points="0,38 250,38 220,0 0,0" fill="${p}"/>
          <polygon points="250,38 272,38 242,0 220,0" fill="${s}"/>
        </svg>`;
    } else if (d === 'mayo_hospital_journal') {
      art = `
        <div style="position:absolute; top:0; left:0; right:0; height:6px; background:${p};"></div>
        <div style="position:absolute; top:9px; left:0; right:0; height:1px; background:${s}; opacity:0.55;"></div>
        <div style="position:absolute; bottom:0; left:0; right:0; height:3px; background:${p}; opacity:0.8;"></div>`;
    } else if (d === 'floating_glass_canopy') {
      art = `
        <div style="position:absolute; top:0; left:0; right:0; height:${isA5 ? 64 : 84}px; background:linear-gradient(135deg, ${p} 0%, ${s} 100%);"></div>
        <div style="position:absolute; bottom:0; left:0; right:0; height:5px; background:linear-gradient(90deg, ${p}, ${s});"></div>`;
    } else if (d === 'corner_arc_minimal') {
      const sz = isA5 ? 112 : 156;
      art = `
        <svg viewBox="0 0 180 180" width="${sz}" height="${sz}" style="position:absolute; top:0; right:0;">
          <circle cx="180" cy="0" r="158" fill="${s}" fill-opacity="0.14"/>
          <circle cx="180" cy="0" r="118" fill="${p}"/>
          <circle cx="180" cy="0" r="136" fill="none" stroke="${s}" stroke-width="1.5" stroke-dasharray="6 5"/>
        </svg>
        <svg viewBox="0 0 140 140" width="${isA5 ? 74 : 102}" height="${isA5 ? 74 : 102}" style="position:absolute; bottom:0; left:0;">
          <circle cx="0" cy="140" r="98" fill="${s}" fill-opacity="0.16"/>
          <circle cx="0" cy="140" r="64" fill="${p}" fill-opacity="0.88"/>
        </svg>`;
    } else if (d === 'monochrome_print_master') {
      art = `
        <div style="position:absolute; top:0; left:0; right:0; height:7px; background:#0f172a;"></div>
        <div style="position:absolute; top:10px; left:0; right:0; height:1.5px; background:#0f172a;"></div>
        <div style="position:absolute; bottom:0; left:0; right:0; height:5px; background:#0f172a;"></div>`;
    }
  }

  // Universal scientific motif overlay working across ALL 12 designs!
  if (motif !== 'none' && motifHtml) {
    const mPos =
      d === 'sana_editorial_sweep' ? `top:${isA5 ? 6 : 10}px; left:${isA5 ? 52 : 82}px;` :
      d === 'bio_hex_molecular' ? `top:2px; left:${isA5 ? 112 : 162}px;` :
      d === 'architect_diagonal_fold' ? `top:6px; left:${isA5 ? 10 : 18}px;` :
      d === 'corner_arc_minimal' ? `top:6px; left:${isA5 ? 12 : 24}px;` :
      d === 'floating_glass_canopy' ? `top:4px; left:18px;` :
      d === 'diplomatic_bilingual' ? `top:12px; left:50%; transform:translateX(-50%);` :
      d === 'royal_guilloche_crest' ? `top:18px; left:24px;` :
      `top:8px; left:24px;`;
    const finalMotif =
      d === 'floating_glass_canopy'
        ? renderMotifSvg(motif, '#ffffff', '#ffffff', Math.min(0.45, motifOpacity + 0.08))
        : motifHtml;
    art += `<div style="position:absolute; ${mPos} pointer-events:none;">${finalMotif}</div>`;
  }

  return art;
}

export interface ArchitecturalHeaderInput {
  settings: any;
  safeLabName: string;
  safeLabSubtitle: string;
  safeAddress: string;
  safePhone: string;
  safeDocName: string;
  safeDocTitle: string;
  supervisors?: Array<{ name: string; title: string }>;
  safeLicense: string;
  showLabName: boolean;
  labNameFontSize: number;
  labNameColor: string;
  labNameAlignment: string;
  labNameStyle: string;
  showLabSubtitle: boolean;
  showContactInfo: boolean;
  showDoctorInfo: boolean;
  qrEnabled: boolean;
  qrPosition: string;
  showBarcode: boolean;
  barcodePosition: string;
  sampleNumber: string;
  template: string;
  primaryCol: string;
  qrSvgHtml: string;
  barcodeSvgHtml: string;
  paperSize: 'A4' | 'A5';
}

const CONTACT_SVG = {
  pin: (c: string) => `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.2"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`,
  phone: (c: string) => `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`,
  wa: (c: string) => `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`,
  clock: (c: string) => `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
};

function renderLogoVisualBlock(
  settings: any,
  p: string,
  s: string,
  paperSize: 'A4' | 'A5',
  contextDark: boolean,
  defaultFrame: 'none' | 'white_badge' | 'frosted' | 'circle' | 'shield' = 'none'
): string {
  const uploadedUrl = sanitizeImgUrl(settings?.logoUrl);
  const logoSource =
    settings?.logoSource || (uploadedUrl ? 'upload' : 'library');
  if (logoSource === 'none') return '';

  const isA5 = paperSize === 'A5';
  const rawMm = Number(settings?.logoWidthMm);
  const baseMm = Number.isFinite(rawMm) && rawMm > 0 ? Math.max(8, Math.min(50, rawMm)) : 17;
  const wMm = isA5 ? Math.max(8, Math.round(baseMm * 0.78)) : baseMm;
  const offX = Math.max(-25, Math.min(25, Number(settings?.logoOffsetXMm) || 0));
  const offY = Math.max(-25, Math.min(25, Number(settings?.logoOffsetYMm) || 0));
  const frame =
    !settings?.logoFrame || settings.logoFrame === 'auto'
      ? defaultFrame
      : settings.logoFrame;

  const innerDark =
    frame === 'white_badge' || frame === 'shield' || frame === 'circle'
      ? false
      : contextDark;

  const inner =
    logoSource === 'upload' && uploadedUrl
      ? `<img class="custom-logo-img" src="${uploadedUrl}" alt="Lab Logo" style="width:${wMm}mm; max-width:${wMm}mm; height:auto; max-height:${Math.round(wMm * 1.15)}mm; object-fit:contain; display:block;" />`
      : `<div style="width:${wMm}mm; height:${wMm}mm; display:flex; align-items:center; justify-content:center;">${renderAdaptiveEmblemSvg({
          emblemId: settings?.emblemId || 'atomic_flask',
          primaryColor: p,
          secondaryColor: s,
          emblemColorMode: settings?.emblemColorMode || 'auto',
          contextDark: innerDark,
          monogramText: settings?.monogramText || 'LB',
        })}</div>`;

  const tx = offX || offY ? `transform:translate(${offX}mm, ${offY}mm);` : '';

  if (frame === 'shield') {
    return `
      <div style="position:relative; width:${wMm + 5}mm; height:${wMm + 7}mm; display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; z-index:4; ${tx}">
        <svg viewBox="0 0 60 68" style="position:absolute; inset:0; width:100%; height:100%;">
          <path d="M30 2 L57 12 V33 C57 49 44 60 30 66 C16 60 3 49 3 33 V12 Z" fill="#ffffff" stroke="${p}" stroke-width="2.8"/>
        </svg>
        <div style="position:relative; z-index:2; margin-top:-2px;">${inner}</div>
      </div>`;
  }

  let style = `display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; position:relative; z-index:4; ${tx}`;
  if (frame === 'white_badge') {
    style += ` background:#ffffff; border:1.5px solid ${p}35; border-radius:11px; padding:4px; box-shadow:0 4px 12px rgba(15,23,42,0.12);`;
  } else if (frame === 'frosted') {
    style += contextDark
      ? ` background:rgba(255,255,255,0.16); border:1.5px solid rgba(255,255,255,0.42); border-radius:11px; padding:4px;`
      : ` background:${p}0f; border:1.5px solid ${p}32; border-radius:11px; padding:4px;`;
  } else if (frame === 'circle') {
    style += ` background:#ffffff; border:2.2px solid ${p}; border-radius:50%; padding:5px; box-shadow:0 3px 12px ${p}28;`;
  }

  return `<div style="${style}">${inner}</div>`;
}

export function renderArchitecturalHeader(input: ArchitecturalHeaderInput): string {
  const {
    settings,
    safeLabName,
    safeLabSubtitle,
    safeAddress,
    safePhone,
    safeDocName,
    safeDocTitle,
    supervisors,
    safeLicense,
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
    template,
    primaryCol,
    qrSvgHtml,
    barcodeSvgHtml,
    paperSize,
  } = input;

  const d = resolveArchitecturalDesignId(settings, template) || 'sana_editorial_sweep';
  const p = sanitizeColor(primaryCol || settings?.primaryColor, '#1d4b8f');
  const pHex = expandHexColor6(p, '#1d4b8f');
  const s = sanitizeColor(settings?.secondaryColor, '#3b82f6');
  const isA5 = paperSize === 'A5';
  const a5Eff = resolveEffectiveA5AppearanceSettings(settings, isA5 ? 'A5' : 'A4');
  const rawPadY = Number(settings?.headerPaddingY);
  const padY = isA5
    ? a5Eff.headerPaddingY !== undefined
      ? Math.max(0, Math.min(36, Math.round(a5Eff.headerPaddingY)))
      : Math.max(2, Math.round((Number.isFinite(rawPadY) ? rawPadY : 10) * 0.72))
    : Number.isFinite(rawPadY)
      ? Math.max(0, Math.min(36, rawPadY))
      : 10;

  const contactPlacement = String(settings?.contactPlacement || 'footer').toLowerCase();
  const ownerPlacement = String(settings?.ownerPlacement || 'header').toLowerCase();
  const showContactHdr =
    showContactInfo && (contactPlacement === 'header' || contactPlacement === 'both');
  const showOwnerHdr =
    showDoctorInfo && (ownerPlacement === 'header' || ownerPlacement === 'both');
  const showQrHdr = qrEnabled && String(qrPosition || 'HEADER').toUpperCase() === 'HEADER';
  const showBcHdr = showBarcode && String(barcodePosition || 'HEADER').toUpperCase() === 'HEADER';

  const safeLabNameEn = escapeHtmlSafe(settings?.labNameEn || '');
  const safeTagline = escapeHtmlSafe(settings?.labTagline || '');
  const safeWhatsapp = escapeHtmlSafe(settings?.whatsappNumber || '');
  const safeHours = escapeHtmlSafe(settings?.workingHours || '');
  const safeAccreditation = escapeHtmlSafe(String(settings?.accreditationBadge || '').trim());

  const showLabNameEn = settings?.showLabNameEn !== false && Boolean(safeLabNameEn);
  const showTagline = settings?.showTagline !== false && Boolean(safeTagline);
  const showLicense = settings?.showLabLicense !== false && Boolean(safeLicense);
  const isBwArrows = settings?.printColorMode === 'BW_ARROWS';

  const alignNorm = String(labNameAlignment || 'RIGHT').toLowerCase();
  const textAlign = alignNorm === 'center' ? 'center' : alignNorm === 'left' ? 'left' : 'right';

  const getLabNameCss = (isDarkBg: boolean) => {
    const sz = isA5
      ? a5Eff.labNameFontSize !== undefined
        ? Math.max(12, Math.round(a5Eff.labNameFontSize))
        : Math.max(14, Math.round((labNameFontSize || 23) * 0.78))
      : labNameFontSize || 23;
    const hasExplicitLabColor = typeof settings?.labNameColor === 'string' && settings.labNameColor.trim() !== '';
    const colRaw = sanitizeColor(hasExplicitLabColor ? settings.labNameColor : labNameColor, isDarkBg ? '#ffffff' : p);
    const colHex = expandHexColor6(colRaw, pHex);
    const darkBgRef = sanitizeColor(settings?.headerBgColor || p, '#0c4a6e');
    const col = isBwArrows
      ? '#000000'
      : isDarkBg && (!hasExplicitLabColor || isLowContrastOnDarkBg(colRaw, darkBgRef))
        ? '#ffffff'
        : colRaw;
    let css = `font-size:${sz}px; color:${col}; line-height:1.18; font-weight:900; display:inline-block;`;
    if (labNameStyle === 'BOLD') {
      css += ` border-bottom:2.5px solid ${isBwArrows ? '#000000' : (isDarkBg ? 'rgba(255,255,255,0.85)' : s)}; padding-bottom:2px; letter-spacing:-0.3px;`;
    } else if (labNameStyle === 'MODERN_BADGE') {
      css += ` background:${isBwArrows ? '#ffffff' : (isDarkBg ? 'rgba(255,255,255,0.2)' : `${colHex}15`)}; border:1.5px solid ${isBwArrows ? '#000000' : (isDarkBg ? 'rgba(255,255,255,0.45)' : `${colHex}45`)}; padding:2px 11px; border-radius:8px;`;
    } else if (labNameStyle === 'ELEGANT_BORDER') {
      css += ` border:2px double ${isBwArrows ? '#000000' : (isDarkBg ? '#ffffff' : col)}; outline:1px solid ${isBwArrows ? '#000000' : (isDarkBg ? 'rgba(255,255,255,0.45)' : s)}; outline-offset:2px; padding:2px 11px; border-radius:4px;`;
    }
    return css;
  };

  const activeOwners =
    Array.isArray(supervisors) && supervisors.length > 0
      ? supervisors.filter((o) => o.name || o.title)
      : safeDocName || safeDocTitle
        ? [{ name: safeDocName, title: safeDocTitle }]
        : [];

  const useFullRowHeaderOwners =
    showOwnerHdr && activeOwners.length > 0 && isFullRowFlexibleSupervisorsMode(settings);

  const hdrOwnersHtml = (nameCol: string, subCol: string) => {
    if (!showOwnerHdr || activeOwners.length === 0) return '';
    const flexibleOwnersHtml = renderFlexibleSupervisorsHtml(activeOwners, settings, {
      paperSize,
      nameColor: nameCol,
      titleColor: subCol,
      dividerColor: subCol,
    });
    if (flexibleOwnersHtml) {
      return flexibleOwnersHtml;
    }
    return `<div style="font-size:${isA5 ? 8.5 : 9.8}px; margin-top:3px;">${activeOwners
      .map(
        (o) =>
          `<div><strong style="color:${nameCol};">${o.name}</strong>${o.title ? ` <span style="color:${subCol}; font-size:${isA5 ? 7.8 : 8.6}px;">— ${o.title}</span>` : ''}</div>`
      )
      .join('')}</div>`;
  };

  const fullRowHdrOwnersHtml = (nameCol: string, subCol: string, extraWrapCss = '') => {
    if (!useFullRowHeaderOwners) return '';
    const effNameCol = isBwArrows ? '#000000' : nameCol;
    const effSubCol = isBwArrows ? '#334155' : subCol;
    const rendered = renderFlexibleSupervisorsHtml(activeOwners, settings, {
      paperSize,
      nameColor: effNameCol,
      titleColor: effSubCol,
      dividerColor: isBwArrows ? '#475569' : `${pHex}40`,
      fullWidthRow: true,
    });
    if (!rendered) return '';
    return `<div data-supervisors-fullrow="1" dir="rtl" style="width:100%; box-sizing:border-box; margin-top:${isA5 ? 5 : 7}px; padding-top:${isA5 ? 4 : 6}px; border-top:1px solid ${isBwArrows ? '#cbd5e1' : `${pHex}24`}; ${extraWrapCss}">${rendered}</div>`;
  };

  const contactItems: Array<{ icon: keyof typeof CONTACT_SVG; text: string; ltr?: boolean }> = [];
  if (settings?.showAddress !== false && safeAddress) contactItems.push({ icon: 'pin', text: safeAddress });
  if (settings?.showPhone !== false && safePhone) contactItems.push({ icon: 'phone', text: safePhone, ltr: true });
  if (settings?.showWhatsapp !== false && safeWhatsapp) contactItems.push({ icon: 'wa', text: safeWhatsapp, ltr: true });
  if (settings?.showWorkingHours !== false && safeHours) contactItems.push({ icon: 'clock', text: safeHours });

  const hdrContactLine = (col: string) =>
    showContactHdr && contactItems.length > 0
      ? `<div style="font-size:${isA5 ? 8 : 9.2}px; color:${col}; margin-top:3px; display:flex; gap:4px 11px; flex-wrap:wrap; align-items:center; justify-content:${alignNorm === 'center' ? 'center' : alignNorm === 'left' ? 'flex-end' : 'flex-start'};">
          ${contactItems
            .map(
              (it) =>
                `<span style="display:inline-flex; align-items:center; gap:4px;">${CONTACT_SVG[it.icon](col)}<span ${it.ltr ? 'dir="ltr" style="font-weight:800;"' : ''}>${it.text}</span></span>`
            )
            .join('')}
        </div>`
      : '';

  const hdrCodesHtml = () =>
    showQrHdr || showBcHdr
      ? `<div style="display:flex; align-items:center; gap:6px; flex-shrink:0;" dir="ltr">
          ${showBcHdr ? barcodeSvgHtml : ''}
          ${showQrHdr ? `<div style="background:#fff; border:1px solid #cbd5e1; border-radius:5px; padding:2px;">${qrSvgHtml}</div>` : ''}
        </div>`
      : '';

  const renderArchAccreditationBadge = (isDarkBg: boolean) => {
    if (!safeAccreditation || d === 'mayo_hospital_journal') return '';
    return `<div style="margin-top:2px;"><span class="lab-accreditation-badge" dir="auto" style="display:inline-block; font-size:${isA5 ? 7.5 : 8.2}px; font-weight:800; letter-spacing:0.4px; color:${isDarkBg ? '#ffffff' : p}; background:${isDarkBg ? 'rgba(255,255,255,0.18)' : `${p}12`}; border:1px solid ${isDarkBg ? 'rgba(255,255,255,0.4)' : `${p}35`}; padding:1.5px 7px; border-radius:999px;">${safeAccreditation}</span></div>`;
  };

  const nameBlock = (isDarkBg: boolean, subCol: string, mutedCol: string, forceSubRules = false) => `
    <div style="text-align:${textAlign};">
      ${showLabName ? `<div class="lab-header-brand-font" style="${getLabNameCss(isDarkBg)}">${safeLabName}</div>` : ''}
      ${showLabNameEn ? `<div style="font-size:${isA5 ? 9.5 : 11.8}px; font-weight:800; letter-spacing:1.1px; color:${isDarkBg ? 'rgba(255,255,255,0.92)' : subCol}; margin-top:2px; font-family:Arial,sans-serif;" dir="ltr">${safeLabNameEn}</div>` : ''}
      ${showLabSubtitle && safeLabSubtitle ? (
        forceSubRules
          ? `<div style="display:flex; align-items:center; justify-content:${alignNorm === 'center' ? 'center' : alignNorm === 'left' ? 'flex-end' : 'flex-start'}; gap:8px; margin-top:2px;"><span style="width:24px; height:1px; background:${subCol}; opacity:0.55;"></span><span style="font-size:${isA5 ? 9 : 11}px; font-weight:700; color:${subCol};">${safeLabSubtitle}</span><span style="width:24px; height:1px; background:${subCol}; opacity:0.55;"></span></div>`
          : `<div style="font-size:${isA5 ? 8.8 : 10.6}px; font-weight:700; color:${mutedCol}; margin-top:2px;">${safeLabSubtitle}</div>`
      ) : ''}
      ${renderArchAccreditationBadge(isDarkBg)}
      ${showLicense ? `<div style="font-size:8.4px; color:${mutedCol}; opacity:0.85; margin-top:1px;">${safeLicense}</div>` : ''}
      ${useFullRowHeaderOwners ? '' : hdrOwnersHtml(isDarkBg ? '#ffffff' : p, mutedCol)}
      ${hdrContactLine(mutedCol)}
    </div>`;

  const logoAlignRaw = String(settings?.logoAlign || 'auto').toLowerCase();
  const hasLogo = settings?.logoSource !== 'none';

  const arrangeWithLogoAlign = (
    logoHtml: string,
    textHtml: string,
    sideHtml: string,
    defaultSide: 'right' | 'center' | 'left' = 'right',
    dividerHtml = ''
  ) => {
    const eff = logoAlignRaw === 'auto' || !logoAlignRaw ? defaultSide : logoAlignRaw;
    if (eff === 'center') {
      return `
        <div style="display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); align-items:center; gap:10px; width:100%;">
          <div style="min-width:0;">${textHtml}</div>
          <div style="display:flex; align-items:center; justify-content:center; flex-shrink:0;">${logoHtml}</div>
          <div style="display:flex; justify-content:flex-end; align-items:center; min-width:0;">${sideHtml}</div>
        </div>`;
    }
    if (eff === 'left') {
      return `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; width:100%;">
          <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
            <div style="flex:1; min-width:0;">${textHtml}</div>
            ${sideHtml ? `<div style="flex-shrink:0;">${sideHtml}</div>` : ''}
          </div>
          <div style="display:flex; align-items:center; gap:10px; flex-shrink:0;">
            ${dividerHtml}
            ${logoHtml}
          </div>
        </div>`;
    }
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; width:100%;">
        <div style="display:flex; align-items:center; gap:12px; flex:1; min-width:0;">
          ${logoHtml}
          ${dividerHtml}
          <div style="flex:1; min-width:0;">${textHtml}</div>
        </div>
        ${sideHtml ? `<div style="flex-shrink:0;">${sideHtml}</div>` : ''}
      </div>`;
  };

  // 1. SANA EDITORIAL SWEEP
  if (d === 'sana_editorial_sweep') {
    const divider = hasLogo ? `<div style="width:1.5px; height:${isA5 ? 46 : 62}px; background:${p}; opacity:0.45; flex-shrink:0;"></div>` : '';
    const side = `
      <div style="display:flex; flex-direction:column; align-items:flex-end; justify-content:flex-end; gap:5px;">
        ${showTagline ? `<div style="font-size:${isA5 ? 10 : 12.5}px; font-weight:900; color:${p}; padding-top:${isA5 ? 24 : 36}px; letter-spacing:0.3px;">${safeTagline}</div>` : ''}
        ${hdrCodesHtml()}
      </div>`;
    return `
      <div class="header-border" dir="rtl" style="padding:${padY}px 0 ${Math.max(6, padY)}px; margin-bottom:${isA5 ? 8 : 11}px; border-bottom:none !important;">
        ${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, false, 'none'), nameBlock(false, p, '#475569', true), side, 'right', divider)}
        ${fullRowHdrOwnersHtml(p, '#475569')}
      </div>`;
  }

  // 2. SWISS VERTICAL SPINE
  if (d === 'swiss_vertical_spine') {
    const side = `<div style="display:flex; align-items:center; gap:8px;">${showTagline ? `<span style="font-size:9px; font-weight:800; color:${p}; border-right:2.5px solid ${s}; padding-right:7px;">${safeTagline}</span>` : ''}${hdrCodesHtml()}</div>`;
    return `
      <div class="header-border" dir="rtl" style="border-bottom:2px solid ${p}; padding:${Math.max(2, padY - 4)}px 0 ${padY}px; margin-bottom:10px;">
        ${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, false, 'none'), nameBlock(false, s, '#475569'), side, 'right')}
        ${fullRowHdrOwnersHtml(p, '#475569')}
      </div>`;
  }

  // 3. ROYAL GUILLOCHE CREST
  if (d === 'royal_guilloche_crest') {
    const side = `
      <div style="text-align:left; display:flex; flex-direction:column; align-items:flex-end; gap:4px;" dir="ltr">
        ${showLabNameEn ? `<div style="font-size:${isA5 ? 9.5 : 12}px; font-weight:900; color:${p}; letter-spacing:0.5px;">${safeLabNameEn}</div>` : ''}
        ${showTagline ? `<div dir="rtl" style="font-size:9px; color:${s}; font-weight:800;">✦ ${safeTagline} ✦</div>` : ''}
        ${hdrCodesHtml()}
      </div>`;
    return `
      <div class="header-border" dir="rtl" style="padding:${padY}px ${isA5 ? 6 : 12}px ${padY}px; border-bottom:2px double ${s}; margin-bottom:10px;">
        ${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, false, 'shield'), nameBlock(false, s, '#475569'), side, 'center')}
        ${fullRowHdrOwnersHtml(p, '#475569')}
      </div>`;
  }

  // 4. BIO-HEX MOLECULAR
  if (d === 'bio_hex_molecular') {
    const side = `<div style="display:flex; flex-direction:column; align-items:flex-end; gap:5px;">${showTagline ? `<div style="font-size:9.5px; font-weight:800; color:#fff; background:${p}; padding:3px 10px; border-radius:4px;">${safeTagline}</div>` : ''}${hdrCodesHtml()}</div>`;
    return `
      <div class="header-border" dir="rtl" style="padding:${padY}px 0 ${padY}px; border-bottom:2px solid ${p}45; margin-bottom:10px;">
        ${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, false, 'white_badge'), nameBlock(false, s, '#475569'), side, 'right')}
        ${fullRowHdrOwnersHtml(p, '#475569')}
      </div>`;
  }

  // 5. ORGANIC LIQUID WAVE
  if (d === 'organic_liquid_wave') {
    const side = `<div style="display:flex; flex-direction:column; align-items:flex-end; gap:5px; padding-top:${isA5 ? 16 : 24}px;">${showTagline ? `<span style="font-size:9.5px; font-weight:800; color:${p}; background:${p}12; border:1px solid ${p}28; padding:2.5px 9px; border-radius:999px;">${safeTagline}</span>` : ''}${hdrCodesHtml()}</div>`;
    return `
      <div class="header-border" dir="rtl" style="padding:${isA5 ? 18 : 26}px 0 ${padY}px; margin-bottom:9px; border-bottom:none !important;">
        ${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, false, 'circle'), `<div style="padding-top:${isA5 ? 12 : 18}px;">${nameBlock(false, s, '#475569')}</div>`, side, 'right')}
        ${fullRowHdrOwnersHtml(p, '#475569')}
      </div>`;
  }

  // 6. DIPLOMATIC BILINGUAL
  if (d === 'diplomatic_bilingual') {
    const side = `
      <div style="text-align:left; display:flex; flex-direction:column; align-items:flex-end; gap:3px;" dir="ltr">
        ${showLabNameEn ? `<div style="font-size:${isA5 ? 11 : 14}px; font-weight:900; color:${p};">${safeLabNameEn}</div>` : ''}
        ${showTagline ? `<div style="font-size:8.8px; color:${s}; font-weight:800;" dir="rtl">${safeTagline}</div>` : ''}
        ${hdrCodesHtml()}
      </div>`;
    return `
      <div class="header-border" dir="rtl" style="padding:${padY}px 0 ${padY}px; border-bottom:2px solid ${p}; margin-bottom:10px;">
        ${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, false, 'circle'), nameBlock(false, s, '#475569'), side, 'center')}
        ${fullRowHdrOwnersHtml(p, '#475569')}
      </div>`;
  }

  // 7. CARDIO ECG HORIZON
  if (d === 'cardio_ecg_horizon') {
    const side = `<div style="display:flex; align-items:center; gap:8px;">${showTagline ? `<span style="font-size:9.2px; font-weight:800; color:${p};">${safeTagline}</span>` : ''}${hdrCodesHtml()}</div>`;
    return `
      <div class="header-border" dir="rtl" style="padding:${Math.max(2, padY - 4)}px 0 ${padY}px; margin-bottom:9px; border-bottom:none !important;">
        ${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, false, 'circle'), nameBlock(false, s, '#475569'), side, 'right')}
        ${fullRowHdrOwnersHtml(p, '#475569')}
        <svg viewBox="0 0 600 28" style="width:100%; height:20px; display:block; margin-top:4px;" preserveAspectRatio="none">
          <path d="M0,14 L180,14 L192,8 L202,20 L214,2 L226,26 L236,10 L248,14 L600,14" fill="none" stroke="${p}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>`;
  }

  // 8. ARCHITECT DIAGONAL FOLD
  if (d === 'architect_diagonal_fold') {
    const leftBlock = `
      <div style="display:flex; align-items:center; justify-content:flex-end; gap:9px;">
        <div style="text-align:left;" dir="ltr">
          ${showLabNameEn ? `<div style="font-size:${isA5 ? 9.8 : 12}px; font-weight:900; color:${p};">${safeLabNameEn}</div>` : ''}
          ${showTagline ? `<div dir="rtl" style="font-size:9px; color:${s}; font-weight:800; margin-top:2px;">${safeTagline}</div>` : ''}
        </div>
        ${hdrCodesHtml()}
      </div>`;
    return `
      <div class="header-border" dir="rtl" style="padding:${Math.max(4, padY - 2)}px 0 ${padY + 6}px; min-height:${isA5 ? '78px' : '102px'}; border-bottom:none !important;">
        ${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, logoAlignRaw !== 'left', 'frosted'), nameBlock(true, '#fde68a', 'rgba(255,255,255,0.88)'), leftBlock, 'right')}
        ${fullRowHdrOwnersHtml(p, '#475569', `background:rgba(255,255,255,0.94); border-radius:6px; padding:${isA5 ? '4px 8px' : '5px 10px'}; border-top:none;`)}
      </div>`;
  }

  // 9. MAYO HOSPITAL JOURNAL
  if (d === 'mayo_hospital_journal') {
    const mayoBadgeLabel = safeAccreditation || 'ACCREDITED CLINICAL LAB';
    const side = `<div style="display:flex; align-items:center; gap:9px;"><div style="text-align:left;" dir="ltr"><div class="lab-accreditation-badge" dir="auto" style="display:inline-block; font-size:7.8px; font-weight:900; letter-spacing:1px; color:${s}; border:1px solid ${s}; padding:2px 6px; border-radius:3px;">${mayoBadgeLabel}</div>${showTagline ? `<div dir="rtl" style="font-size:9px; color:#475569; margin-top:3px; font-weight:700;">${safeTagline}</div>` : ''}</div>${hdrCodesHtml()}</div>`;
    return `<div class="header-border" dir="rtl" style="padding:${Math.max(2, padY - 4)}px 0 ${padY}px; margin-bottom:10px; border-bottom:3px double ${p};">${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, false, 'none'), nameBlock(false, s, '#64748b'), side, 'right')}${fullRowHdrOwnersHtml(p, '#64748b')}</div>`;
  }

  // 10. FLOATING GLASS CANOPY
  if (d === 'floating_glass_canopy') {
    const side = `<div style="display:flex; align-items:center; gap:8px;">${showTagline ? `<span style="font-size:9.2px; font-weight:800; color:${p}; background:${p}10; padding:3px 9px; border-radius:999px;">${safeTagline}</span>` : ''}${hdrCodesHtml()}</div>`;
    return `<div class="header-border" dir="rtl" style="margin-top:${isA5 ? 8 : 14}px; margin-bottom:11px; border-bottom:none !important;"><div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:${Math.max(6, padY)}px 14px; box-shadow:0 8px 20px rgba(15,23,42,0.1);">${arrangeWithLogoAlign(renderLogoVisualBlock(settings, p, s, paperSize, false, 'white_badge'), nameBlock(false, s, '#64748b'), side, 'right')}${fullRowHdrOwnersHtml(p, '#64748b')}</div></div>`;
  }

  // 11. CORNER ARC MINIMAL
  if (d === 'corner_arc_minimal') {
    const side = `<div style="display:flex; flex-direction:column; align-items:flex-end; gap:5px;">${showTagline ? `<div style="font-size:10px; font-weight:800; color:${p}; display:flex; align-items:center; gap:5px;"><span style="width:7px; height:7px; border-radius:50%; background:${s};"></span><span>${safeTagline}</span></div>` : ''}${hdrCodesHtml()}</div>`;
    const rightMarginPx = Math.max(0, Number(settings?.rightMarginMm ?? 10) * 3.7795);
    const topMarginPx = Math.max(0, Number(settings?.topMarginMm ?? 10) * 3.7795);
    const negRightPx = -Math.min(isA5 ? 10 : 14, Math.max(0, Math.floor(rightMarginPx - 2)));
    const negTopPx = -Math.min(isA5 ? 16 : 22, Math.max(0, Math.floor(topMarginPx - 2)));
    const logoWrapped =
      logoAlignRaw === 'auto' || !logoAlignRaw || logoAlignRaw === 'right'
        ? `<div style="margin-top:${negTopPx}px; margin-right:${negRightPx}px; margin-left:${isA5 ? '12px' : '20px'};">${renderLogoVisualBlock(settings, p, s, paperSize, true, 'none')}</div>`
        : renderLogoVisualBlock(settings, p, s, paperSize, false, 'none');
    return `<div class="header-border" dir="rtl" style="padding:0 0 ${padY + 4}px; min-height:${isA5 ? '72px' : '90px'}; border-bottom:1.5px solid ${p}35; margin-bottom:10px;">${arrangeWithLogoAlign(logoWrapped, nameBlock(false, s, '#475569'), side, 'right')}${fullRowHdrOwnersHtml(p, '#475569')}</div>`;
  }

  // 12. MONOCHROME PRINT MASTER
  const monoDiv = hasLogo ? `<div style="width:2px; height:48px; background:#0f172a; flex-shrink:0;"></div>` : '';
  const monoSide = `<div style="display:flex; align-items:center; gap:8px;">${showTagline ? `<span style="font-size:9.2px; font-weight:800; border:1px solid #0f172a; padding:2px 8px;">${safeTagline}</span>` : ''}${hdrCodesHtml()}</div>`;
  return `<div class="header-border" dir="rtl" style="border-bottom:2.5px solid #0f172a; padding:${Math.max(2, padY - 4)}px 0 ${padY}px; margin-bottom:10px;">${arrangeWithLogoAlign(renderLogoVisualBlock(settings, '#0f172a', '#475569', paperSize, false, 'none'), nameBlock(false, '#334155', '#475569'), monoSide, 'right', monoDiv)}${fullRowHdrOwnersHtml('#0f172a', '#475569')}</div>`;
}
