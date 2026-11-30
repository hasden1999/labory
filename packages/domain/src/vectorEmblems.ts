/**
 * 20 Studio-Grade Adaptive Vector Emblems (pure SVG, zero external assets).
 * Shared cleanly between PaperDesignerV2 UI and the unified HTML/PDF print engine.
 */

export interface VectorEmblemDef {
  id: string;
  nameAr: string;
  nameEn: string;
  svg: (primary: string, accent: string, surface: string, monogram?: string) => string;
}

function escapeXml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const VECTOR_EMBLEM_CATALOG: VectorEmblemDef[] = [
  {
    id: 'atomic_flask',
    nameAr: 'ذرة ودورق (سنا)',
    nameEn: 'Atomic Flask',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><ellipse cx="40" cy="40" rx="33" ry="14" transform="rotate(30 40 40)" stroke="${p}" stroke-width="3.2"/><ellipse cx="40" cy="40" rx="33" ry="14" transform="rotate(-30 40 40)" stroke="${p}" stroke-width="3.2"/><ellipse cx="40" cy="40" rx="33" ry="14" transform="rotate(90 40 40)" stroke="${p}" stroke-width="2.4" stroke-opacity="0.55"/><path d="M35 23h10M37 23v11l-8.5 14.2A2.6 2.6 0 0 0 30.8 52h18.4a2.6 2.6 0 0 0 2.3-3.8L43 34V23" fill="${s}" stroke="${p}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M32 45.5h16" stroke="${p}" stroke-width="2.2" stroke-linecap="round"/><circle cx="40" cy="43" r="3.2" fill="${a}"/><circle cx="37" cy="48.2" r="1.5" fill="${p}"/><circle cx="44" cy="48" r="1.4" fill="${a}"/></svg>`,
  },
  {
    id: 'dna_orb_crest',
    nameAr: 'مدار DNA',
    nameEn: 'DNA Orbit',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><circle cx="40" cy="40" r="34" fill="${s}" stroke="${p}" stroke-width="2.6" stroke-dasharray="14 5"/><path d="M27 17c0 15 26 15 26 23s-26 8-26 23" stroke="${p}" stroke-width="3.6" stroke-linecap="round"/><path d="M53 17c0 15-26 15-26 23s26 8 26 23" stroke="${a}" stroke-width="3.6" stroke-linecap="round"/><path d="M30 23h20M31 32h18M31 48h18M30 57h20" stroke="${p}" stroke-width="2.2" stroke-opacity="0.7" stroke-linecap="round"/><circle cx="40" cy="40" r="4" fill="${a}"/></svg>`,
  },
  {
    id: 'microscope_arch',
    nameAr: 'مجهر معماري',
    nameEn: 'Architectural Microscope',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><circle cx="40" cy="40" r="35" fill="${s}" stroke="${p}" stroke-width="2" stroke-opacity="0.28"/><path d="M20 62h40" stroke="${p}" stroke-width="3.8" stroke-linecap="round"/><path d="M26 62v-4a6 6 0 0 1 6-6h16a6 6 0 0 1 6 6v4" stroke="${p}" stroke-width="3"/><path d="M45 52a17 17 0 0 0 7-31.5" stroke="${a}" stroke-width="3.8" stroke-linecap="round"/><rect x="34" y="15" width="12" height="24" rx="3" transform="rotate(-18 34 15)" fill="${p}"/><path d="M32 13l10-3.2" stroke="${a}" stroke-width="3.4" stroke-linecap="round"/><path d="M24 44h19" stroke="${a}" stroke-width="3.2" stroke-linecap="round"/><circle cx="51" cy="30" r="4" fill="${a}"/></svg>`,
  },
  {
    id: 'royal_laurel_shield',
    nameAr: 'درع ملكي',
    nameEn: 'Royal Shield',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><path d="M40 9L64 18V39C64 55 53 66 40 71C27 66 16 55 16 39V18L40 9Z" fill="${s}" stroke="${p}" stroke-width="3.2"/><path d="M40 15L58 22V38.5C58 51 49.5 60 40 64C30.5 60 22 51 22 38.5V22L40 15Z" stroke="${a}" stroke-width="1.8"/><path d="M40 25v26M27 38h26" stroke="${p}" stroke-width="4.8" stroke-linecap="round"/><circle cx="40" cy="38" r="4.5" fill="${a}"/><path d="M10 47c-4-6-4-15 0-22M70 47c4-6 4-15 0-22" stroke="${a}" stroke-width="2.6" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'hex_molecule',
    nameAr: 'سداسي جزيئي',
    nameEn: 'Hex Molecule',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><polygon points="40,7 68,23 68,57 40,73 12,57 12,23" fill="${s}" stroke="${p}" stroke-width="3.2" stroke-linejoin="round"/><polygon points="40,19 57,29 57,51 40,61 23,51 23,29" fill="${a}" fill-opacity="0.14" stroke="${a}" stroke-width="2.5"/><path d="M40 7v12M68 57l-11-6M12 57l11-6" stroke="${p}" stroke-width="2.2"/><circle cx="40" cy="40" r="6" fill="${p}"/><circle cx="40" cy="19" r="3.4" fill="${a}"/><circle cx="57" cy="51" r="3.4" fill="${a}"/><circle cx="23" cy="51" r="3.4" fill="${a}"/></svg>`,
  },
  {
    id: 'ecg_heart_pro',
    nameAr: 'قلب ECG',
    nameEn: 'Cardio ECG',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><path d="M40 67S13 50 13 30C13 20 20.5 13 29.8 13C35.2 13 38.4 16 40 19.5C41.6 16 44.8 13 50.2 13C59.5 13 67 20 67 30C67 50 40 67 40 67Z" fill="${s}" stroke="${p}" stroke-width="3.2" stroke-linejoin="round"/><path d="M18 39h11l4.5-10 6.5 21 5-14 3.2 3h13" stroke="${a}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  },
  {
    id: 'diplomatic_caduceus',
    nameAr: 'طبي دبلوماسي',
    nameEn: 'Medical Caduceus',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><circle cx="40" cy="40" r="34" fill="${s}" stroke="${p}" stroke-width="2.6"/><circle cx="40" cy="40" r="29" stroke="${a}" stroke-width="1.2" stroke-dasharray="4 3"/><path d="M40 16v48" stroke="${p}" stroke-width="3.6" stroke-linecap="round"/><circle cx="40" cy="16" r="4.2" fill="${a}"/><path d="M17 26c8-4 15-4 23 1 8-5 15-5 23-1-4 7-12 9-23 6-11 3-19 1-23-6Z" fill="${a}" fill-opacity="0.9"/><path d="M29 38c5 4 17 4 22 10M51 38c-5 4-17 4-22 10M31 52c5 3 13 3 18 7M49 52c-5 3-13 3-18 7" stroke="${p}" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'blood_prism',
    nameAr: 'قطرة دم',
    nameEn: 'Blood Drop',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><circle cx="40" cy="40" r="34" fill="${s}" stroke="${a}" stroke-width="2" stroke-opacity="0.4"/><path d="M40 12C40 12 20 34 20 48C20 59 29 68 40 68C51 68 60 59 60 48C60 34 40 12 40 12Z" fill="${p}" fill-opacity="0.14" stroke="${p}" stroke-width="3.4"/><path d="M40 36v18M31 45h18" stroke="${a}" stroke-width="4.2" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'flask_waves',
    nameAr: 'دورق وأمواج',
    nameEn: 'Chemistry Flask',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><path d="M31 14h18M35 14v16L18 59a5 5 0 0 0 4.3 7.5h35.4A5 5 0 0 0 62 59L45 30V14" fill="${s}" stroke="${p}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M23 52c6-4 12-4 17 0s11 4 17 0l3 7a3 3 0 0 1-2.6 4.5H22.6A3 3 0 0 1 20 59l3-7Z" fill="${a}" fill-opacity="0.32"/><circle cx="35" cy="47" r="2.6" fill="${p}"/><circle cx="46" cy="54" r="2.2" fill="${a}"/><circle cx="42" cy="40" r="1.8" fill="${a}"/></svg>`,
  },
  {
    id: 'dual_test_tubes',
    nameAr: 'أنابيب اختبار',
    nameEn: 'Test Tubes',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><circle cx="40" cy="40" r="34" fill="${s}" stroke="${p}" stroke-width="2" stroke-opacity="0.25"/><g transform="rotate(-18 40 40)"><rect x="27" y="16" width="12" height="44" rx="6" fill="${s}" stroke="${p}" stroke-width="3"/><path d="M24 16h18" stroke="${p}" stroke-width="3" stroke-linecap="round"/><path d="M27 38h12v16a6 6 0 0 1-12 0V38Z" fill="${a}" fill-opacity="0.45"/></g><g transform="rotate(18 40 40)"><rect x="41" y="16" width="12" height="44" rx="6" fill="${s}" stroke="${a}" stroke-width="3"/><path d="M38 16h18" stroke="${a}" stroke-width="3" stroke-linecap="round"/><path d="M41 42h12v12a6 6 0 0 1-12 0V42Z" fill="${p}" fill-opacity="0.35"/></g></svg>`,
  },
  {
    id: 'leaf_bio_care',
    nameAr: 'ورقة وشفاء',
    nameEn: 'Bio Leaf Care',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><circle cx="40" cy="40" r="34" fill="${s}" stroke="${p}" stroke-width="2.4"/><path d="M21 56C21 31 37 19 60 19C60 42 48 59 23 59" fill="${a}" fill-opacity="0.18" stroke="${p}" stroke-width="3.2" stroke-linecap="round"/><path d="M21 59C32 48 43 38 56 24" stroke="${a}" stroke-width="2.8" stroke-linecap="round"/><path d="M38 28v11M32.5 33.5h11" stroke="${p}" stroke-width="3.2" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'iso_verified',
    nameAr: 'اعتماد ISO',
    nameEn: 'ISO Verified',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><path d="M40 8l7 5 9-1 4 8 8 4-1 9 5 7-5 7 1 9-8 4-4 8-9-1-7 5-7-5-9 1-4-8-8-4 1-9-5-7 5-7-1-9 8-4 4-8 9 1 7-5Z" fill="${s}" stroke="${p}" stroke-width="2.6" stroke-linejoin="round"/><circle cx="40" cy="40" r="20" stroke="${a}" stroke-width="2.2"/><path d="M30 40l7 7 14-15" stroke="${p}" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  },
  {
    id: 'swiss_cross_lab',
    nameAr: 'صليب سويسري',
    nameEn: 'Swiss Clinical Cross',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><rect x="10" y="10" width="60" height="60" rx="14" fill="${p}"/><rect x="16" y="16" width="48" height="48" rx="10" stroke="${a}" stroke-width="1.6" stroke-opacity="0.65"/><path d="M40 24v32M24 40h32" stroke="#ffffff" stroke-width="9" stroke-linecap="round"/><circle cx="40" cy="40" r="4.5" fill="${a}"/></svg>`,
  },
  {
    id: 'orbital_rings',
    nameAr: 'حلقات ذرية',
    nameEn: 'Orbital Rings',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><ellipse cx="40" cy="40" rx="31" ry="13" transform="rotate(28 40 40)" stroke="${p}" stroke-width="3"/><ellipse cx="40" cy="40" rx="31" ry="13" transform="rotate(-28 40 40)" stroke="${a}" stroke-width="3"/><ellipse cx="40" cy="40" rx="31" ry="13" transform="rotate(90 40 40)" stroke="${p}" stroke-width="2.4" stroke-opacity="0.5"/><circle cx="40" cy="40" r="8" fill="${p}"/><circle cx="40" cy="40" r="3.5" fill="${s}"/></svg>`,
  },
  {
    id: 'cell_petri',
    nameAr: 'طبق بتري',
    nameEn: 'Petri Microbiology',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><circle cx="40" cy="40" r="34" fill="${s}" stroke="${p}" stroke-width="3.2"/><circle cx="40" cy="40" r="26" stroke="${a}" stroke-width="1.6" stroke-dasharray="5 4"/><circle cx="31" cy="34" r="6" fill="${p}" fill-opacity="0.22" stroke="${p}" stroke-width="2.2"/><circle cx="49" cy="31" r="4.5" fill="${a}"/><circle cx="46" cy="49" r="7" fill="${a}" fill-opacity="0.24" stroke="${a}" stroke-width="2.2"/><circle cx="29" cy="49" r="3.2" fill="${p}"/></svg>`,
  },
  {
    id: 'prism_diamond',
    nameAr: 'معين هندسي',
    nameEn: 'Geometric Prism',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><polygon points="40,8 72,40 40,72 8,40" fill="${s}" stroke="${p}" stroke-width="3.2" stroke-linejoin="round"/><polygon points="40,18 62,40 40,62 18,40" fill="${p}" fill-opacity="0.1" stroke="${a}" stroke-width="2"/><path d="M40 28v24M28 40h24" stroke="${p}" stroke-width="4.2" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'crescent_clinical',
    nameAr: 'هلال طبي',
    nameEn: 'Clinical Crescent',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><circle cx="40" cy="40" r="34" fill="${s}" stroke="${p}" stroke-width="2.4" stroke-opacity="0.32"/><path d="M48 16A25 25 0 1 0 60 58A20 20 0 1 1 48 16Z" fill="${p}"/><path d="M51 28v14M44 35h14" stroke="${a}" stroke-width="4" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'molecular_sun',
    nameAr: 'إشعاع جزيئي',
    nameEn: 'Molecular Sun',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><circle cx="40" cy="40" r="14" fill="${p}" fill-opacity="0.14" stroke="${p}" stroke-width="3.2"/><path d="M40 12v14M40 54v14M12 40h14M54 40h14M20 20l10 10M50 50l10 10M60 20L50 30M30 50L20 60" stroke="${a}" stroke-width="2.8" stroke-linecap="round"/><circle cx="40" cy="12" r="3.5" fill="${p}"/><circle cx="40" cy="68" r="3.5" fill="${p}"/><circle cx="12" cy="40" r="3.5" fill="${p}"/><circle cx="68" cy="40" r="3.5" fill="${p}"/><circle cx="40" cy="40" r="5" fill="${a}"/></svg>`,
  },
  {
    id: 'capsule_pulse',
    nameAr: 'درع مستدير',
    nameEn: 'Capsule Shield',
    svg: (p, a, s) =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><rect x="12" y="12" width="56" height="56" rx="20" fill="${s}" stroke="${p}" stroke-width="3.2"/><path d="M40 24v32M24 40h32" stroke="${p}" stroke-width="5.5" stroke-linecap="round"/><circle cx="57" cy="23" r="5" fill="${a}"/></svg>`,
  },
  {
    id: 'monogram',
    nameAr: 'مونوغرام أحرف',
    nameEn: 'Lab Monogram',
    svg: (p, a, s, mono = 'SB') =>
      `<svg viewBox="0 0 80 80" width="100%" height="100%" fill="none"><polygon points="40,7 69,23 69,57 40,73 11,57 11,23" fill="${s}" stroke="${p}" stroke-width="3.2" stroke-linejoin="round"/><polygon points="40,14 63,27 63,53 40,66 17,53 17,27" stroke="${a}" stroke-width="1.5"/><text x="40" y="48" text-anchor="middle" font-family="Cairo, Arial, sans-serif" font-weight="900" font-size="25" fill="${p}" letter-spacing="1">${escapeXml((mono || 'LB').slice(0, 3).toUpperCase())}</text></svg>`,
  },
];

export function renderAdaptiveEmblemSvg(options: {
  emblemId?: string;
  primaryColor: string;
  secondaryColor: string;
  emblemColorMode?: 'auto' | 'brand' | 'gold' | 'white' | 'mono';
  contextDark?: boolean;
  monogramText?: string;
}): string {
  const def =
    VECTOR_EMBLEM_CATALOG.find((e) => e.id === options.emblemId) || VECTOR_EMBLEM_CATALOG[0];
  const mode = options.emblemColorMode || 'auto';
  const contextDark = Boolean(options.contextDark);
  const pCol = options.primaryColor || '#1d4b8f';
  const sCol = options.secondaryColor || '#3b82f6';
  const smartSpark =
    def.id === 'atomic_flask' && pCol.toLowerCase() === '#1d4b8f' ? '#f59e0b' : sCol;

  let p: string;
  let a: string;
  let s: string;
  if (mode === 'white') {
    p = '#ffffff';
    a = '#fde68a';
    s = 'rgba(255,255,255,0.14)';
  } else if (mode === 'gold') {
    p = contextDark ? '#fbbf24' : '#b45309';
    a = '#f59e0b';
    s = contextDark ? 'rgba(251,191,36,0.14)' : 'rgba(217,119,6,0.1)';
  } else if (mode === 'mono') {
    p = contextDark ? '#f8fafc' : '#0f172a';
    a = contextDark ? '#cbd5e1' : '#334155';
    s = contextDark ? 'rgba(255,255,255,0.08)' : '#ffffff';
  } else if (mode === 'brand') {
    p = pCol;
    a = smartSpark;
    s = '#ffffff';
  } else if (contextDark) {
    p = '#ffffff';
    a = '#fde68a';
    s = 'rgba(255,255,255,0.14)';
  } else {
    p = pCol;
    a = smartSpark;
    s = `${pCol}0c`;
  }

  return def.svg(p, a, s, options.monogramText);
}
