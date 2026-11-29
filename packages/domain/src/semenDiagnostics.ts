/**
 * Evidence-Based Seminal Fluid Analysis (S.F.A) Clinical Diagnostic Report Engine
 *
 * Pure TypeScript Domain Module — English clinical output only.
 * Clinical Source:
 * - World Health Organization (WHO) Laboratory Manual for the Examination and Processing
 *   of Human Semen, 6th Edition (2021) — 5th Percentile Decision Limits:
 *     • Volume: ≥ 1.4 mL (practical lab lower cutoff 1.5 mL)
 *     • pH: ≥ 7.2
 *     • Liquefaction: ≤ 60 minutes
 *     • Sperm Concentration: ≥ 16 million/mL
 *     • Total Sperm Number: ≥ 39 million/ejaculate
 *     • Progressive Motility (PR, Grade A+B): ≥ 30%
 *     • Total Motility (PR+NP, Grade A+B+C): ≥ 42%
 *     • Vitality (Live Spermatozoa): ≥ 54%
 *     • Normal Morphology (Strict Kruger/WHO Criteria): ≥ 4%
 */

export type SemenDiagnosticSeverity = 'NORMAL' | 'ATTENTION' | 'CRITICAL';

export interface SemenDiagnosticInput {
  volume?: string | number | null;
  liquefactionTime?: string | null;
  viscosity?: string | null;
  seminalPh?: string | null;
  color?: string | null;
  concentration?: string | number | null;
  totalCount?: string | number | null;
  rapidProgressivePR?: string | number | null;
  slowProgressivePR?: string | number | null;
  nonProgressiveNP?: string | number | null;
  immotileIM?: string | number | null;
  totalProgressivePR?: string | number | null;
  totalMotility?: string | number | null;
  vitalityViability?: string | number | null;
  deadFormsFirstHour?: string | number | null;
  normalForms?: string | number | null;
  abnormalForms?: string | number | null;
  pusCells?: string | null;
  rbcs?: string | null;
  agglutination?: string | null;
  microorganisms?: string | null;
  fructose?: string | null;
}

export interface SemenDiagnosticPreset {
  id: string;
  label: string;
  labelAr: string;
  category: 'NORMAL' | 'COUNT' | 'MOTILITY' | 'MORPHOLOGY' | 'COMBINED' | 'INFECTION' | 'OTHER';
  reportText: string;
  source: string;
}

export interface SemenDiagnosticEvaluation {
  hasSufficientData: boolean;
  severity: SemenDiagnosticSeverity;
  classification: string;
  reportText: string;
  findings: string[];
  recommendations: string[];
  source: string;
}

export const SEMEN_DIAGNOSTIC_SOURCE =
  'WHO Laboratory Manual for the Examination and Processing of Human Semen, 6th Edition (2021)';

export const SEMEN_DIAGNOSTIC_PRESETS: SemenDiagnosticPreset[] = [
  {
    id: 'normozoospermia',
    label: 'Normozoospermia (Normal Profile)',
    labelAr: 'سائل منوي طبيعي (Normozoospermia)',
    category: 'NORMAL',
    reportText:
      'Normozoospermia. Semen parameters (volume, sperm concentration, total count, motility, vitality, and morphology) meet WHO 6th Edition (2021) reference criteria.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'oligozoospermia',
    label: 'Oligozoospermia (Low Count)',
    labelAr: 'قلة عدد النطف (Oligozoospermia)',
    category: 'COUNT',
    reportText:
      'Oligozoospermia (sperm concentration < 16 million/mL and/or total sperm count < 39 million/ejaculate per WHO 6th Ed. criteria). Recommend repeat semen analysis after 2–3 months and urological/hormonal evaluation.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'severe_oligozoospermia',
    label: 'Severe Oligozoospermia (< 5 M/mL)',
    labelAr: 'قلة شديدة في عدد النطف (< 5 مليون/مل)',
    category: 'COUNT',
    reportText:
      'Severe oligozoospermia (sperm concentration < 5 million/mL). Recommend hormonal profile (FSH, LH, Testosterone, Prolactin), scrotal Doppler ultrasound, and andrology consultation.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'asthenozoospermia',
    label: 'Asthenozoospermia (Reduced Motility)',
    labelAr: 'ضعف حركة النطف (Asthenozoospermia)',
    category: 'MOTILITY',
    reportText:
      'Asthenozoospermia (reduced progressive motility < 30% and/or total motility < 42% per WHO 6th Ed. criteria). Recommend repeat evaluation, varicocele screening, and assessment for oxidative stress or infection.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'teratozoospermia',
    label: 'Teratozoospermia (Abnormal Morphology)',
    labelAr: 'ارتفاع تشوهات النطف (Teratozoospermia)',
    category: 'MORPHOLOGY',
    reportText:
      'Teratozoospermia (normal sperm morphology < 4% by WHO strict criteria). Clinical andrological correlation and repeat semen analysis are advised.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'oligoasthenozoospermia',
    label: 'Oligoasthenozoospermia (OA)',
    labelAr: 'قلة العدد وضعف الحركة (OA)',
    category: 'COMBINED',
    reportText:
      'Oligoasthenozoospermia (concurrently reduced sperm concentration/total count and reduced motility per WHO 6th Ed. criteria). Recommend repeat semen analysis and andrology evaluation.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'oligoteratozoospermia',
    label: 'Oligoteratozoospermia (OT)',
    labelAr: 'قلة العدد وارتفاع التشوهات (OT)',
    category: 'COMBINED',
    reportText:
      'Oligoteratozoospermia (reduced sperm count and normal morphology < 4% per WHO 6th Ed. criteria). Andrological and hormonal evaluation is recommended.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'asthenoteratozoospermia',
    label: 'Asthenoteratozoospermia (AT)',
    labelAr: 'ضعف الحركة وارتفاع التشوهات (AT)',
    category: 'COMBINED',
    reportText:
      'Asthenoteratozoospermia (reduced motility and abnormal morphology < 4% normal forms per WHO 6th Ed. criteria). Recommend clinical correlation and follow-up semen analysis.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'oat_syndrome',
    label: 'Oligoasthenoteratozoospermia (OAT)',
    labelAr: 'متلازمة OAT (قلة عدد + ضعف حركة + تشوهات)',
    category: 'COMBINED',
    reportText:
      'Oligoasthenoteratozoospermia (OAT syndrome): combined impairment of sperm concentration/count, motility, and morphology per WHO 6th Ed. criteria. Comprehensive urological, hormonal, and scrotal ultrasound evaluation is recommended.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'azoospermia',
    label: 'Azoospermia (Zero Spermatozoa)',
    labelAr: 'انعدام النطف التام (Azoospermia)',
    category: 'COUNT',
    reportText:
      'Azoospermia (no spermatozoa observed in the ejaculate). Recommend confirmation on centrifuged pellet examination, repeat semen analysis on a separate occasion, hormonal panel (FSH, LH, Testosterone), and andrology referral.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'cryptozoospermia',
    label: 'Cryptozoospermia (Post-Centrifugation Only)',
    labelAr: 'نطف نادرة بعد الطرد المركزي (Cryptozoospermia)',
    category: 'COUNT',
    reportText:
      'Cryptozoospermia (spermatozoa absent in fresh preparation but rare spermatozoa identified only after centrifugation). Specialist andrology and assisted reproduction consultation recommended.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'necrozoospermia',
    label: 'Necrozoospermia (Low Vitality)',
    labelAr: 'ارتفاع النطف الميتة / ضعف الحيوية (Necrozoospermia)',
    category: 'MOTILITY',
    reportText:
      'Necrozoospermia (markedly reduced sperm vitality < 54% with a high proportion of non-viable/dead spermatozoa). Recommend ruling out genital tract infection, prolonged abstinence, or toxic exposures.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'leukocytospermia',
    label: 'Leukocytospermia / Pyospermia',
    labelAr: 'ارتفاع خلايا القيح / التهاب (Leukocytospermia)',
    category: 'INFECTION',
    reportText:
      'Leukocytospermia / pyospermia suggestive of male accessory gland or genital tract infection/inflammation. Recommend semen culture & antibiotic sensitivity testing and follow-up semen analysis post-treatment.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'hypospermia_viscosity',
    label: 'Hypospermia / Hyperviscosity',
    labelAr: 'نقص الحجم أو زيادة اللزوجة',
    category: 'OTHER',
    reportText:
      'Hypospermia and/or seminal hyperviscosity noted, which may impair sperm progression. Verify complete sample collection and abstinence interval (2–7 days); consider urological correlation.',
    source: SEMEN_DIAGNOSTIC_SOURCE,
  },
];

function parseNum(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .trim();
  if (!s || s === '-') return null;
  const m = s.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function maxNumberInRangeText(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = String(raw)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  const matches = s.match(/\d+(?:\.\d+)?/g);
  if (!matches || matches.length === 0) return null;
  return Math.max(...matches.map(Number));
}

function uniquePush(arr: string[], value: string): void {
  const v = value.trim();
  if (v && !arr.includes(v)) arr.push(v);
}

/**
 * Generates an automatic, evidence-based Seminal Fluid Analysis diagnostic report
 * in English aligned with WHO 6th Edition (2021) reference limits.
 */
export function evaluateSemenDiagnosticReport(
  input: SemenDiagnosticInput
): SemenDiagnosticEvaluation {
  const vol = parseNum(input.volume);
  const conc = parseNum(input.concentration);
  const totalCount =
    parseNum(input.totalCount) ?? (conc !== null && vol !== null ? Number((conc * vol).toFixed(2)) : null);

  const concStr = String(input.concentration ?? '').trim();
  const isAzoospermia =
    (conc !== null && conc === 0) || /\bazoo\b|\bnil\b|\babsent\b|\bno\s*sperm/i.test(concStr);

  const gradeA = parseNum(input.rapidProgressivePR);
  const gradeB = parseNum(input.slowProgressivePR);
  const gradeC = parseNum(input.nonProgressiveNP);
  const gradeAB =
    parseNum(input.totalProgressivePR) ??
    (gradeA !== null || gradeB !== null ? (gradeA ?? 0) + (gradeB ?? 0) : null);
  const totalMotility =
    parseNum(input.totalMotility) ??
    (gradeAB !== null || gradeC !== null ? (gradeAB ?? 0) + (gradeC ?? 0) : null);

  const vitality = parseNum(input.vitalityViability);
  const normalForms = parseNum(input.normalForms);

  const hasSufficientData =
    isAzoospermia || conc !== null || vol !== null || gradeAB !== null || normalForms !== null;

  if (!hasSufficientData) {
    return {
      hasSufficientData: false,
      severity: 'NORMAL',
      classification: 'Pending S.F.A Parameters',
      reportText: '',
      findings: [],
      recommendations: [],
      source: SEMEN_DIAGNOSTIC_SOURCE,
    };
  }

  const findings: string[] = [];
  const recommendations: string[] = [];
  let severity: SemenDiagnosticSeverity = 'NORMAL';

  const raiseSeverity = (lvl: SemenDiagnosticSeverity) => {
    if (lvl === 'CRITICAL') severity = 'CRITICAL';
    else if (lvl === 'ATTENTION' && severity === 'NORMAL') severity = 'ATTENTION';
  };

  // --- Secondary / Associated Macroscopic & Microscopic Findings ---
  const secondaryFlags: string[] = [];

  if (vol !== null && vol < 1.4) {
    raiseSeverity('ATTENTION');
    uniquePush(secondaryFlags, `Hypospermia (volume ${vol} mL < 1.4 mL)`);
  } else if (vol !== null && vol > 6.0) {
    raiseSeverity('ATTENTION');
    uniquePush(secondaryFlags, `Hyperspermia (volume ${vol} mL > 6.0 mL)`);
  }

  const phNum = parseNum(input.seminalPh);
  const phStr = String(input.seminalPh ?? '').toLowerCase();
  const isAcidicPh = /acid/i.test(phStr) || (phNum !== null && phNum < 7.2);
  if (isAcidicPh) {
    raiseSeverity('ATTENTION');
    uniquePush(secondaryFlags, `Acidic seminal pH (${input.seminalPh})`);
  }

  const liqStr = String(input.liquefactionTime ?? '').toLowerCase();
  const liqNum = parseNum(input.liquefactionTime);
  if (/delay|incomp|unliq/i.test(liqStr) || (liqNum !== null && !liqStr.includes('<') && liqNum > 60)) {
    raiseSeverity('ATTENTION');
    uniquePush(secondaryFlags, 'Delayed liquefaction (> 60 min)');
  }

  const viscStr = String(input.viscosity ?? '').toLowerCase();
  if (
    viscStr &&
    (/high|hyper|increas|heavy|3\+|4\+|grade\s*\(?[234]\)?/i.test(viscStr) ||
      (/\bviscous\b/i.test(viscStr) && !/slightly|normal/i.test(viscStr)))
  ) {
    raiseSeverity('ATTENTION');
    uniquePush(secondaryFlags, 'Hyperviscosity');
  }

  const pusMax = maxNumberInRangeText(input.pusCells);
  const hasLeukocytospermia =
    (pusMax !== null && pusMax >= 5) || /many|numerous|packed|\+{2,}/i.test(String(input.pusCells ?? ''));
  if (hasLeukocytospermia) {
    raiseSeverity('ATTENTION');
    uniquePush(secondaryFlags, 'Leukocytospermia / Pyospermia (elevated pus cells)');
    uniquePush(recommendations, 'semen culture & sensitivity testing');
  }

  const rbcMax = maxNumberInRangeText(input.rbcs);
  if ((rbcMax !== null && rbcMax > 2) || /many|numerous|packed|\+{2,}/i.test(String(input.rbcs ?? ''))) {
    raiseSeverity('ATTENTION');
    uniquePush(secondaryFlags, 'Hematospermia (elevated RBCs)');
  }

  const aggStr = String(input.agglutination ?? '').trim().toLowerCase();
  const aggNum = parseNum(input.agglutination);
  if (
    aggStr &&
    !(/^(nil|none|absent|neg|-|0|0\s*%)$/.test(aggStr) || (aggNum !== null && aggNum === 0))
  ) {
    raiseSeverity('ATTENTION');
    uniquePush(secondaryFlags, 'Sperm agglutination (consider antisperm antibody testing)');
  }

  const microStr = String(input.microorganisms ?? '').trim();
  if (microStr && !/^(nil|none|absent|not seen|negative|-)$/i.test(microStr)) {
    raiseSeverity('ATTENTION');
    uniquePush(secondaryFlags, `Microorganisms noted (${microStr})`);
    uniquePush(recommendations, 'semen culture & sensitivity');
  }

  const fructoseStr = String(input.fructose ?? '').trim().toLowerCase();
  const isFructoseNegative = /^(neg|negative|absent|nil|low)$/i.test(fructoseStr);

  // --- Primary WHO Classification ---
  if (isAzoospermia) {
    raiseSeverity('CRITICAL');
    uniquePush(findings, 'Azoospermia (no spermatozoa detected in the ejaculate).');
    if (isFructoseNegative || (vol !== null && vol < 1.4 && isAcidicPh)) {
      uniquePush(
        findings,
        'Low volume / acidic pH / negative fructose pattern may suggest ejaculatory duct obstruction or seminal vesicle dysfunction.'
      );
    }
    if (secondaryFlags.length > 0) {
      uniquePush(findings, `Associated findings: ${secondaryFlags.join('; ')}.`);
    }
    uniquePush(
      recommendations,
      'confirmation on centrifuged pellet, repeat semen analysis, hormonal profile (FSH, LH, Testosterone), and andrology referral'
    );

    return {
      hasSufficientData: true,
      severity,
      classification: 'Azoospermia',
      reportText: `${findings.join(' ')} Recommend ${recommendations.slice(0, 2).join('; ')}.`,
      findings,
      recommendations,
      source: SEMEN_DIAGNOSTIC_SOURCE,
    };
  }

  // Non-azoospermic WHO 6th Edition (2021) evaluation
  const isSevereOligo = conc !== null && conc > 0 && conc < 5;
  const isOligo = (conc !== null && conc < 16) || (totalCount !== null && totalCount < 39);
  const isAstheno =
    (gradeAB !== null && gradeAB < 30) || (totalMotility !== null && totalMotility < 42);
  const isTerato = normalForms !== null && normalForms < 4;
  const isNecro = vitality !== null && vitality < 54;

  let classification = 'Normozoospermia';
  if (isOligo && isAstheno && isTerato) {
    classification = 'Oligoasthenoteratozoospermia (OAT Syndrome)';
    raiseSeverity('CRITICAL');
  } else if (isOligo && isAstheno) {
    classification = 'Oligoasthenozoospermia';
    raiseSeverity('ATTENTION');
  } else if (isOligo && isTerato) {
    classification = 'Oligoteratozoospermia';
    raiseSeverity('ATTENTION');
  } else if (isAstheno && isTerato) {
    classification = 'Asthenoteratozoospermia';
    raiseSeverity('ATTENTION');
  } else if (isSevereOligo) {
    classification = 'Severe Oligozoospermia';
    raiseSeverity('CRITICAL');
  } else if (isOligo) {
    classification = 'Oligozoospermia';
    raiseSeverity('ATTENTION');
  } else if (isAstheno) {
    classification = 'Asthenozoospermia';
    raiseSeverity('ATTENTION');
  } else if (isTerato) {
    classification = 'Teratozoospermia';
    raiseSeverity('ATTENTION');
  } else if (isNecro) {
    classification = 'Necrozoospermia';
    raiseSeverity('ATTENTION');
  }

  if (isSevereOligo) {
    uniquePush(findings, `Severe reduction in sperm concentration (${conc} million/mL; WHO cutoff ≥ 16 million/mL).`);
  } else if (isOligo) {
    uniquePush(findings, 'Reduced sperm count below WHO 6th Ed. limits (concentration < 16 million/mL and/or total count < 39 million/ejaculate).');
  }

  if (isAstheno) {
    uniquePush(findings, 'Reduced sperm motility below WHO 6th Ed. limits (progressive PR < 30% and/or total motility < 42%).');
  }

  if (isTerato) {
    uniquePush(findings, `Reduced normal sperm morphology (${normalForms}% < 4% WHO strict criteria).`);
  }

  if (isNecro) {
    raiseSeverity(vitality !== null && vitality < 40 ? 'CRITICAL' : 'ATTENTION');
    uniquePush(secondaryFlags, `Necrozoospermia (vitality ${vitality}% < 54%)`);
  }

  if (classification === 'Normozoospermia' && secondaryFlags.length === 0) {
    return {
      hasSufficientData: true,
      severity: 'NORMAL',
      classification: 'Normozoospermia',
      reportText:
        'Normozoospermia. Semen parameters (volume, sperm concentration, total count, motility, vitality, and morphology) meet WHO 6th Edition (2021) reference criteria.',
      findings: ['All evaluated parameters meet WHO 6th Edition (2021) reference criteria.'],
      recommendations: [],
      source: SEMEN_DIAGNOSTIC_SOURCE,
    };
  }

  if (classification === 'Normozoospermia' && secondaryFlags.length > 0) {
    const primaryLine = `Normozoospermia (normal sperm count, motility, and morphology per WHO 6th Ed.) with associated findings: ${secondaryFlags.join('; ')}.`;
    const recLine =
      recommendations.length > 0
        ? ` Recommend ${recommendations.join('; ')}.`
        : ' Clinical correlation is advised.';
    return {
      hasSufficientData: true,
      severity,
      classification: hasLeukocytospermia ? 'Normozoospermia with Leukocytospermia' : 'Normozoospermia with Associated Findings',
      reportText: `${primaryLine}${recLine}`,
      findings: [primaryLine],
      recommendations,
      source: SEMEN_DIAGNOSTIC_SOURCE,
    };
  }

  // Abnormal primary classification
  if (isSevereOligo || (isOligo && isAstheno && isTerato)) {
    uniquePush(recommendations, 'hormonal profile (FSH, LH, Testosterone), scrotal Doppler ultrasound, and andrology consultation');
  } else {
    uniquePush(recommendations, 'repeat semen analysis in 2–3 months and urological/andrological correlation');
  }

  const assocText = secondaryFlags.length > 0 ? ` Associated findings: ${secondaryFlags.join('; ')}.` : '';
  const reportText = `${classification} (WHO 6th Ed. 2021 criteria): ${findings.join(' ')}${assocText} Recommend ${recommendations.slice(0, 2).join('; ')}.`
    .replace(/\s+/g, ' ')
    .trim();

  return {
    hasSufficientData: true,
    severity,
    classification,
    reportText,
    findings,
    recommendations,
    source: SEMEN_DIAGNOSTIC_SOURCE,
  };
}
