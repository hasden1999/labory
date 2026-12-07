/**
 * Evidence-Based Complete Blood Count (CBC) Clinical Diagnostic Report Engine
 *
 * Pure TypeScript Domain Module — English clinical output only.
 * Clinical Sources:
 * - WHO Guideline on Haemoglobin Cutoffs to Define Anaemia (2024)
 * - Dacie & Lewis Practical Haematology (12th Edition)
 * - ICSH (International Council for Standardization in Haematology)
 * - Mentzer WC (Lancet, 1973) — Microcytic Anemia Differential Screening
 */

import { getPatientCbcDemographicRanges, type CbcRangeMode } from './cbcDemographicRanges';
import { calculateMentzerIndex } from './clinicalIntelligence';
import { parseClinicalNumericValue } from './clinicalNumberParser';

export type CbcDiagnosticSeverity = 'NORMAL' | 'ATTENTION' | 'CRITICAL';

export interface CbcParamRangeOverride {
  min?: number;
  max?: number;
}

export interface CbcDiagnosticInput {
  // Erythroid
  rbc?: string | number | null;
  hgb?: string | number | null;
  hct?: string | number | null;
  mcv?: string | number | null;
  mch?: string | number | null;
  mchc?: string | number | null;
  rdw?: string | number | null;
  // Platelets
  plt?: string | number | null;
  mpv?: string | number | null;
  // Leukocytes
  wbc?: string | number | null;
  // 5-Part Differential (%)
  neutrophils?: string | number | null;
  lymphocytes?: string | number | null;
  monocytes?: string | number | null;
  eosinophils?: string | number | null;
  basophils?: string | number | null;
  // 3-Part Differential (%)
  graPct?: string | number | null;
  lymPct?: string | number | null;
  midPct?: string | number | null;
  // Patient Demographics (optional; used for age/sex-specific reference cutoffs)
  gender?: string | null;
  ageYears?: number | null;
  ageMonths?: number | null;
  ageDays?: number | null;
  birthDate?: string | Date | null;
  referenceDate?: string | Date | number | null;
  rangeMode?: CbcRangeMode | null;
  customDemographicMatrix?: Record<string, Record<string, { min?: number; max?: number }>> | null;
  // Optional active custom reference ranges from workstation/device configuration
  refRanges?: Record<string, CbcParamRangeOverride>;
}

export interface CbcDiagnosticPreset {
  id: string;
  label: string;
  labelAr: string;
  category: 'NORMAL' | 'ANEMIA' | 'WBC' | 'PLATELET' | 'CRITICAL' | 'OTHER';
  reportText: string;
  source: string;
}

export interface CbcDiagnosticEvaluation {
  hasSufficientData: boolean;
  severity: CbcDiagnosticSeverity;
  summaryTitle: string;
  reportText: string;
  findings: string[];
  recommendations: string[];
  source: string;
}

export const CBC_DIAGNOSTIC_SOURCE =
  'WHO Anaemia Guidelines (2024), Dacie & Lewis Practical Haematology, ICSH & Mentzer Index';

export const CBC_DIAGNOSTIC_PRESETS: CbcDiagnosticPreset[] = [
  {
    id: 'normal',
    label: 'Normal Hematological Profile',
    labelAr: 'صورة دم طبيعية',
    category: 'NORMAL',
    reportText:
      'Normal hematological profile. All evaluated red blood cell, white blood cell, and platelet parameters are within age- and sex-specific reference intervals.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'microcytic_ida',
    label: 'Microcytic Hypochromic Anemia (IDA)',
    labelAr: 'فقر دم صغير الكريات (مرجّح نقص الحديد)',
    category: 'ANEMIA',
    reportText:
      'Microcytic hypochromic anemia with elevated anisocytosis (RDW) and Mentzer Index > 13, suggestive of Iron Deficiency Anemia (IDA). Recommend serum ferritin, serum iron, TIBC, and clinical correlation.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'microcytic_thalassemia',
    label: 'Microcytic Anemia (Thalassemia Trait)',
    labelAr: 'فقر دم صغير الكريات (مرجّح سمة الثلاسيميا)',
    category: 'ANEMIA',
    reportText:
      'Microcytic hypochromic picture with relatively preserved RBC count and Mentzer Index < 13, suggestive of Thalassemia Trait. Recommend hemoglobin electrophoresis (HPLC) and iron profile to exclude concomitant iron deficiency.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'normocytic_anemia',
    label: 'Normocytic Normochromic Anemia',
    labelAr: 'فقر دم سوي الكريات سوي الصباغ',
    category: 'ANEMIA',
    reportText:
      'Normocytic normochromic anemia. Differential includes anemia of chronic disease/inflammation, acute blood loss, renal insufficiency, or early nutritional deficiency. Recommend reticulocyte count and clinical correlation.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'macrocytic_anemia',
    label: 'Macrocytic Anemia (B12 / Folate)',
    labelAr: 'فقر دم كبير الكريات (نقص B12/فوليك)',
    category: 'ANEMIA',
    reportText:
      'Macrocytic anemia pattern, suggestive of megaloblastic anemia (Vitamin B12 or Folate deficiency), liver disease, or hypothyroidism. Recommend serum Vitamin B12, folate levels, and peripheral blood smear.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'polycythemia',
    label: 'Erythrocytosis / Polycythemia',
    labelAr: 'ارتفاع كريات الدم الحمراء / احمرار الدم',
    category: 'OTHER',
    reportText:
      'Erythrocytosis (elevated hemoglobin, hematocrit, and/or RBC count). Recommend clinical correlation to differentiate relative/secondary erythrocytosis (dehydration, smoking, hypoxia) from primary polycythemia.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'neutrophilic_leukocytosis',
    label: 'Leukocytosis with Neutrophilia (Bacterial)',
    labelAr: 'ارتفاع كريات بيض مع عدلات (نمط بكتيري/التهابي)',
    category: 'WBC',
    reportText:
      'Leukocytosis with neutrophilia, consistent with an acute bacterial infection, systemic inflammatory response, or physiological stress. Clinical correlation is advised.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'lymphocytosis_viral',
    label: 'Lymphocytosis (Viral / Immune Pattern)',
    labelAr: 'ارتفاع اللمفاويات (نمط فيروسي/مناعي)',
    category: 'WBC',
    reportText:
      'Lymphocytosis pattern, commonly associated with viral infections or secondary immune stimulation. If persistent in adults, peripheral blood smear evaluation is recommended.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'eosinophilia',
    label: 'Eosinophilia (Allergic / Parasitic)',
    labelAr: 'ارتفاع الحمضات (حساسية / طفيليات)',
    category: 'WBC',
    reportText:
      'Eosinophilia noted, suggestive of allergic/atopic conditions, parasitic infestation, or drug hypersensitivity. Clinical correlation is recommended.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'leukopenia',
    label: 'Leukopenia / Neutropenia',
    labelAr: 'انخفاض كريات الدم البيضاء / العدلات',
    category: 'WBC',
    reportText:
      'Leukopenia noted. May be observed in viral infections, medication effects, autoimmune conditions, or bone marrow suppression. Repeat CBC and peripheral blood smear are recommended.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'thrombocytopenia',
    label: 'Thrombocytopenia (Smear Advised)',
    labelAr: 'انخفاض الصفائح الدموية',
    category: 'PLATELET',
    reportText:
      'Thrombocytopenia detected. Peripheral blood smear examination is recommended to verify platelet count and exclude EDTA-induced platelet clumping (pseudothrombocytopenia).',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'thrombocytosis',
    label: 'Thrombocytosis (Secondary vs. Primary)',
    labelAr: 'ارتفاع الصفائح الدموية',
    category: 'PLATELET',
    reportText:
      'Thrombocytosis noted. Frequently secondary to inflammation, infection, or iron deficiency; clinical correlation and follow-up CBC are recommended if persistent.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'bicytopenia',
    label: 'Bicytopenia (Hematology Review)',
    labelAr: 'انخفاض خطّين خلويين (Bicytopenia)',
    category: 'CRITICAL',
    reportText:
      'Bicytopenia involving two hematopoietic lineages. Peripheral blood smear review, reticulocyte count, and hematological clinical correlation are strongly recommended.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
  {
    id: 'pancytopenia',
    label: 'Pancytopenia (Urgent Hematology Review)',
    labelAr: 'انخفاض الخطوط الثلاثة (Pancytopenia — عاجل)',
    category: 'CRITICAL',
    reportText:
      'Pancytopenia (concurrent anemia, leukopenia, and thrombocytopenia). Urgent peripheral blood smear examination and prompt hematology consultation are strongly recommended.',
    source: CBC_DIAGNOSTIC_SOURCE,
  },
];

function parseNumericVal(raw: string | number | null | undefined): number | null {
  return parseClinicalNumericValue(raw).value;
}

function getRangeBounds(
  key: string,
  getDemographicRange: (paramKey: string) => { min?: number; max?: number },
  overrides?: Record<string, CbcParamRangeOverride>,
  fallback?: { min: number; max: number }
): { min: number; max: number } {
  const ov = overrides?.[key];
  const dem = getDemographicRange(key);
  const min =
    typeof ov?.min === 'number' && Number.isFinite(ov.min)
      ? ov.min
      : typeof dem?.min === 'number' && Number.isFinite(dem.min)
        ? dem.min
        : (fallback?.min ?? 0);
  const max =
    typeof ov?.max === 'number' && Number.isFinite(ov.max)
      ? ov.max
      : typeof dem?.max === 'number' && Number.isFinite(dem.max)
        ? dem.max
        : (fallback?.max ?? 999999);
  return { min, max };
}

function uniquePush(list: string[], item: string): void {
  const trimmed = item.trim();
  if (trimmed && !list.includes(trimmed)) {
    list.push(trimmed);
  }
}

/**
 * Generates an automatic, evidence-based clinical diagnostic report in English
 * strictly from the patient's CBC parameters and age/sex-adjusted reference intervals.
 */
export function evaluateCbcDiagnosticReport(input: CbcDiagnosticInput): CbcDiagnosticEvaluation {
  const rbc = parseNumericVal(input.rbc);
  const hgb = parseNumericVal(input.hgb);
  const hct = parseNumericVal(input.hct);
  const mcv = parseNumericVal(input.mcv);
  const mch = parseNumericVal(input.mch);
  const mchc = parseNumericVal(input.mchc);
  const rdw = parseNumericVal(input.rdw);
  const wbc = parseNumericVal(input.wbc);
  const plt = parseNumericVal(input.plt);

  const neut = parseNumericVal(input.neutrophils) ?? parseNumericVal(input.graPct);
  const lymph = parseNumericVal(input.lymphocytes) ?? parseNumericVal(input.lymPct);
  const mono = parseNumericVal(input.monocytes) ?? parseNumericVal(input.midPct);
  const eos = parseNumericVal(input.eosinophils);
  const baso = parseNumericVal(input.basophils);

  const hasSufficientData = hgb !== null || rbc !== null || wbc !== null || plt !== null;
  if (!hasSufficientData) {
    return {
      hasSufficientData: false,
      severity: 'NORMAL',
      summaryTitle: 'Awaiting CBC Results',
      reportText: '',
      findings: [],
      recommendations: [],
      source: CBC_DIAGNOSTIC_SOURCE,
    };
  }

  const demographicProfile = getPatientCbcDemographicRanges(
    {
      gender: input.gender ?? undefined,
      ageYears: input.ageYears ?? undefined,
      ageMonths: input.ageMonths ?? undefined,
      ageDays: input.ageDays ?? undefined,
      birthDate: input.birthDate ?? undefined,
    },
    input.customDemographicMatrix ?? undefined,
    input.rangeMode ?? undefined,
    input.referenceDate ?? undefined
  );
  const getDemRange = demographicProfile.getRange;

  const rRbc = getRangeBounds('rbc', getDemRange, input.refRanges, { min: 4.0, max: 5.8 });
  const rHgb = getRangeBounds('hgb', getDemRange, input.refRanges, { min: 12.0, max: 17.0 });
  const rHct = getRangeBounds('hct', getDemRange, input.refRanges, { min: 36.0, max: 52.0 });
  const rMcv = getRangeBounds('mcv', getDemRange, input.refRanges, { min: 80.0, max: 100.0 });
  const rMch = getRangeBounds('mch', getDemRange, input.refRanges, { min: 27.0, max: 33.0 });
  const rMchc = getRangeBounds('mchc', getDemRange, input.refRanges, { min: 31.5, max: 36.0 });
  const rRdw = getRangeBounds('rdw', getDemRange, input.refRanges, { min: 11.5, max: 14.5 });
  const rWbc = getRangeBounds('wbc', getDemRange, input.refRanges, { min: 4.0, max: 11.0 });
  const rPlt = getRangeBounds('plt', getDemRange, input.refRanges, { min: 150, max: 450 });
  const rNeut = getRangeBounds('neutrophils', getDemRange, input.refRanges, { min: 40, max: 75 });
  const rLymph = getRangeBounds('lymphocytes', getDemRange, input.refRanges, { min: 20, max: 45 });
  const rMono = getRangeBounds('monocytes', getDemRange, input.refRanges, { min: 2, max: 10 });
  const rEos = getRangeBounds('eosinophils', getDemRange, input.refRanges, { min: 0, max: 6 });
  const rBaso = getRangeBounds('basophils', getDemRange, input.refRanges, { min: 0, max: 2 });

  const findings: string[] = [];
  const recommendations: string[] = [];
  let severity: CbcDiagnosticSeverity = 'NORMAL';

  const raiseSeverity = (level: CbcDiagnosticSeverity) => {
    if (level === 'CRITICAL') severity = 'CRITICAL';
    else if (level === 'ATTENTION' && severity === 'NORMAL') severity = 'ATTENTION';
  };

  // --- 1. Erythroid Lineage ---
  const hasAnemia =
    (hgb !== null && hgb < rHgb.min) ||
    (hgb === null && rbc !== null && rbc < rRbc.min && (hct === null || hct < rHct.min));
  const hasPolycythemia =
    (hgb !== null && hgb > rHgb.max) ||
    (hct !== null && hct > rHct.max) ||
    (rbc !== null && rbc > rRbc.max && (hgb === null || hgb >= rHgb.min));

  const isMicrocytic = mcv !== null && mcv < rMcv.min;
  const isMacrocytic = mcv !== null && mcv > rMcv.max;
  const isHypochromic = (mch !== null && mch < rMch.min) || (mchc !== null && mchc < rMchc.min);
  const hasHighRdw = rdw !== null && rdw > rRdw.max;

  if (hasAnemia) {
    let gradePrefix = '';
    if (hgb !== null) {
      if (hgb < 7.0) {
        gradePrefix = 'Severe ';
        raiseSeverity('CRITICAL');
      } else if (hgb < 10.0) {
        gradePrefix = 'Moderate ';
        raiseSeverity('ATTENTION');
      } else {
        gradePrefix = 'Mild ';
        raiseSeverity('ATTENTION');
      }
    } else {
      raiseSeverity('ATTENTION');
    }

    if (isMicrocytic) {
      const morphLabel = isHypochromic ? 'microcytic hypochromic anemia' : 'microcytic anemia';
      const mentzer = rbc !== null && rbc > 0 && mcv !== null ? calculateMentzerIndex(mcv, rbc) : null;
      if (mentzer && mentzer.isApplicable !== false) {
        if (mentzer.value < 13 && !hasHighRdw) {
          uniquePush(
            findings,
            `${gradePrefix}${morphLabel} (Mentzer Index ${mentzer.value} < 13 with normal RDW), suggestive of Thalassemia Trait.`
          );
          uniquePush(recommendations, 'hemoglobin electrophoresis (HPLC) and iron profile');
        } else if (mentzer.value > 13 || hasHighRdw) {
          uniquePush(
            findings,
            `${gradePrefix}${morphLabel}${hasHighRdw ? ' with elevated RDW' : ''} (Mentzer Index ${mentzer.value}), suggestive of Iron Deficiency Anemia (IDA).`
          );
          uniquePush(recommendations, 'serum ferritin, serum iron, and TIBC');
        } else {
          uniquePush(findings, `${gradePrefix}${morphLabel}.`);
          uniquePush(recommendations, 'iron studies (ferritin, serum iron, TIBC) and Hb electrophoresis');
        }
      } else {
        uniquePush(
          findings,
          `${gradePrefix}${morphLabel}${hasHighRdw ? ' with anisocytosis (elevated RDW)' : ''}.`
        );
        uniquePush(recommendations, 'serum ferritin, iron profile, and clinical correlation');
      }
    } else if (isMacrocytic) {
      uniquePush(
        findings,
        `${gradePrefix}macrocytic anemia${hasHighRdw ? ' with elevated RDW' : ''}, suggestive of megaloblastic anemia (Vitamin B12 or Folate deficiency) or non-megaloblastic macrocytosis.`
      );
      uniquePush(recommendations, 'serum Vitamin B12, folate levels, and peripheral blood smear');
    } else {
      uniquePush(
        findings,
        `${gradePrefix}normocytic normochromic anemia (consider anemia of chronic disease, acute blood loss, or early deficiency).`
      );
      uniquePush(recommendations, 'reticulocyte count and clinical correlation');
    }
  } else if (hasPolycythemia) {
    raiseSeverity(hgb !== null && hgb >= 20 ? 'CRITICAL' : 'ATTENTION');
    uniquePush(
      findings,
      'Erythrocytosis / polycythemia (elevated hemoglobin, hematocrit, and/or RBC count).'
    );
    uniquePush(
      recommendations,
      'clinical correlation to differentiate secondary/relative erythrocytosis from primary polycythemia'
    );
  } else if (isMicrocytic) {
    raiseSeverity('ATTENTION');
    uniquePush(
      findings,
      `Isolated microcytosis${isHypochromic ? ' with hypochromia' : ''} without overt anemia (consider early iron depletion or thalassemia trait).`
    );
    uniquePush(recommendations, 'serum ferritin and Hb electrophoresis if clinically indicated');
  } else if (isMacrocytic) {
    raiseSeverity('ATTENTION');
    uniquePush(findings, 'Isolated macrocytosis without anemia.');
    uniquePush(recommendations, 'Vitamin B12, folate, and liver/thyroid correlation');
  }

  // --- 2. Leukocyte Lineage ---
  const hasLeukocytosis = wbc !== null && wbc > rWbc.max;
  const hasLeukopenia = wbc !== null && wbc < rWbc.min;
  const hasNeutrophilia = neut !== null && neut > rNeut.max;
  const hasNeutropenia = neut !== null && neut < rNeut.min;
  const hasLymphocytosis = lymph !== null && lymph > rLymph.max;
  const hasEosinophilia = eos !== null && eos > rEos.max;
  const hasMonocytosis = mono !== null && mono > rMono.max;
  const hasBasophilia = baso !== null && baso > rBaso.max;
  const anc = wbc !== null && neut !== null ? (wbc * neut) / 100 : null;

  if (hasLeukocytosis) {
    if (wbc !== null && wbc >= 30) {
      raiseSeverity('CRITICAL');
      uniquePush(
        findings,
        `Marked leukocytosis (WBC ${wbc} × 10³/µL)${hasNeutrophilia ? ' with neutrophilia' : hasLymphocytosis ? ' with lymphocytosis' : ''}.`
      );
      uniquePush(recommendations, 'urgent peripheral blood smear review and hematology correlation');
    } else {
      raiseSeverity('ATTENTION');
      if (hasNeutrophilia) {
        uniquePush(
          findings,
          'Leukocytosis with neutrophilia, consistent with acute bacterial infection or inflammatory response.'
        );
      } else if (hasLymphocytosis) {
        uniquePush(
          findings,
          'Leukocytosis with lymphocytosis, suggestive of viral infection or secondary lymphoproliferative response.'
        );
        uniquePush(recommendations, 'peripheral blood smear if persistent');
      } else {
        uniquePush(findings, 'Leukocytosis noted; correlate with infectious or inflammatory status.');
      }
    }
  } else if (hasLeukopenia) {
    const isSevereNeutropenia = (anc !== null && anc < 0.5) || (wbc !== null && wbc < 2.0);
    raiseSeverity(isSevereNeutropenia ? 'CRITICAL' : 'ATTENTION');
    if (isSevereNeutropenia) {
      uniquePush(
        findings,
        `Severe leukopenia${hasNeutropenia || (anc !== null && anc < 0.5) ? ' / neutropenia' : ''} (infection risk).`
      );
      uniquePush(recommendations, 'urgent peripheral blood smear and prompt clinical evaluation');
    } else {
      uniquePush(
        findings,
        `Leukopenia${hasNeutropenia ? ' with neutropenia' : ''}, which may reflect viral infection, medication effect, or marrow suppression.`
      );
      uniquePush(recommendations, 'repeat CBC and peripheral blood smear correlation');
    }
  } else {
    // Normal total WBC with notable differential shift
    if (hasNeutrophilia) {
      raiseSeverity('ATTENTION');
      uniquePush(findings, 'Relative neutrophilia with normal total WBC count.');
    }
    if (hasLymphocytosis) {
      raiseSeverity('ATTENTION');
      uniquePush(findings, 'Relative lymphocytosis (often viral or immune-mediated).');
    }
    if (hasNeutropenia && anc !== null && anc < 1.5) {
      raiseSeverity(anc < 0.5 ? 'CRITICAL' : 'ATTENTION');
      uniquePush(findings, `Neutropenia (ANC ${anc.toFixed(2)} × 10³/µL).`);
      uniquePush(recommendations, 'clinical correlation and repeat CBC');
    }
  }

  if (hasEosinophilia) {
    raiseSeverity('ATTENTION');
    uniquePush(findings, 'Eosinophilia (consider allergic/atopic hypersensitivity or parasitic infestation).');
  }
  if (hasMonocytosis) {
    raiseSeverity('ATTENTION');
    uniquePush(findings, 'Monocytosis (may be seen in subacute/chronic infection or recovery phase).');
  }
  if (hasBasophilia) {
    raiseSeverity('ATTENTION');
    uniquePush(findings, 'Basophilia noted; correlate clinically.');
  }

  // --- 3. Platelet Lineage ---
  const hasThrombocytopenia = plt !== null && plt < rPlt.min;
  const hasThrombocytosis = plt !== null && plt > rPlt.max;

  if (hasThrombocytopenia) {
    const isSeverePlt = plt !== null && plt < 50;
    raiseSeverity(isSeverePlt ? 'CRITICAL' : 'ATTENTION');
    uniquePush(
      findings,
      isSeverePlt
        ? `Severe thrombocytopenia (PLT ${plt} × 10³/µL — bleeding precaution advised).`
        : 'Thrombocytopenia noted.'
    );
    uniquePush(
      recommendations,
      'peripheral blood smear to confirm platelet count and exclude EDTA-induced platelet clumping'
    );
  } else if (hasThrombocytosis) {
    raiseSeverity(plt !== null && plt >= 1000 ? 'CRITICAL' : 'ATTENTION');
    uniquePush(
      findings,
      plt !== null && plt >= 1000
        ? `Extreme thrombocytosis (PLT ${plt} × 10³/µL).`
        : 'Thrombocytosis (secondary to inflammation/iron deficiency vs. primary).'
    );
    if (plt !== null && plt >= 1000) {
      uniquePush(recommendations, 'prompt hematology consultation');
    }
  }

  // --- 4. Multi-Lineage Cytopenia Summary (Pancytopenia / Bicytopenia) ---
  const cytopeniaCount = (hasAnemia ? 1 : 0) + (hasLeukopenia ? 1 : 0) + (hasThrombocytopenia ? 1 : 0);
  let headlinePrefix = '';
  if (cytopeniaCount === 3) {
    raiseSeverity('CRITICAL');
    headlinePrefix = 'Pancytopenia detected: ';
    uniquePush(recommendations, 'urgent peripheral blood smear and hematology consultation');
  } else if (cytopeniaCount === 2) {
    raiseSeverity('ATTENTION');
    headlinePrefix = 'Bicytopenia detected: ';
    uniquePush(recommendations, 'peripheral blood smear review and hematology correlation');
  }

  // --- 5. Assemble Final English Diagnostic Report ---
  if (findings.length === 0) {
    return {
      hasSufficientData: true,
      severity: 'NORMAL',
      summaryTitle: 'Normal Hematological Profile',
      reportText:
        'Normal hematological profile. All evaluated erythroid, leukocyte, and platelet parameters are within age- and sex-specific reference intervals.',
      findings: ['All evaluated CBC parameters within reference intervals.'],
      recommendations: [],
      source: CBC_DIAGNOSTIC_SOURCE,
    };
  }

  const findingsSentence = `${headlinePrefix}${findings.join(' ')}`;
  const recSentence =
    recommendations.length > 0
      ? ` Recommend ${recommendations.slice(0, 3).join('; ')}.`
      : ' Clinical correlation is advised.';

  const summaryTitle =
    cytopeniaCount === 3
      ? 'Pancytopenia'
      : cytopeniaCount === 2
        ? 'Bicytopenia'
        : hasAnemia
          ? isMicrocytic
            ? 'Microcytic Anemia'
            : isMacrocytic
              ? 'Macrocytic Anemia'
              : 'Normocytic Anemia'
          : hasLeukocytosis
            ? 'Leukocytosis'
            : hasLeukopenia
              ? 'Leukopenia'
              : hasThrombocytopenia
                ? 'Thrombocytopenia'
                : hasThrombocytosis
                  ? 'Thrombocytosis'
                  : 'Abnormal CBC Pattern';

  return {
    hasSufficientData: true,
    severity,
    summaryTitle,
    reportText: `${findingsSentence}${recSentence}`.replace(/\s+/g, ' ').trim(),
    findings,
    recommendations,
    source: CBC_DIAGNOSTIC_SOURCE,
  };
}
