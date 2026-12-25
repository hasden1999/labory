/**
 * Labryo Clinical Context & Tri-Mode Reference Range Classification Metadata
 *
 * Pure domain logic aligned with ISO 15189:2022, CLSI EP28-A3c, CAP, and RCPA:
 * 1. Distinguishes DEMOGRAPHIC (sex/age) vs CONDITION (menstrual phase, pregnancy,
 *    sampling time AM/PM, smoking, anticoagulant therapy, posture) vs DIAGNOSTIC_TIER
 *    (HbA1c, Vitamin D, Lipids, eGFR, Immunity cutoffs).
 * 2. Encodes explicit per-range condition tags cleanly inside `ReferenceRange.note`
 *    as `[COND:{"kind":"...","group":"...","code":"..."}]` without conflicting with
 *    `[QUAL_RULE:{...}]` or requiring ReferenceRange SQL migrations.
 * 3. Provides backward-compatible inference from existing range labels so legacy
 *    databases work immediately without manual re-entry.
 * 4. Manages the dedicated `Sample.clinicalContextJson` payload cleanly separated
 *    from free-text `Sample.notes`.
 */

import { normalizeClinicalGender } from './clinicalNumberParser';
import { isAgeWithinRange } from './ageUtils';

export type RangeKind = 'DEMOGRAPHIC' | 'CONDITION' | 'DIAGNOSTIC_TIER';

export type ConditionGroup =
  | 'MENSTRUAL_PHASE'
  | 'PREGNANCY'
  | 'SAMPLING_TIME'
  | 'LIFESTYLE_THERAPY';

export type MenstrualPhaseCode =
  | 'FOLLICULAR'
  | 'MIDCYCLE'
  | 'LUTEAL'
  | 'POSTMENOPAUSAL'
  | 'ORAL_CONTRACEPTIVE';

export type PregnancyStatusCode =
  | 'NON_PREGNANT'
  | 'TRIMESTER_1'
  | 'TRIMESTER_2'
  | 'TRIMESTER_3'
  | 'PREGNANT_ANY';

export type PregnancyRangeCode =
  | PregnancyStatusCode
  | 'TRIMESTER_1_2'
  | 'TRIMESTER_2_3'
  | 'TRIMESTER_1_3'
  | 'GESTATIONAL_WEEK';

export type SamplingTimeCode = 'AM' | 'PM';

export type SmokingStatusCode = 'NON_SMOKER' | 'SMOKER';

export type AnticoagulantTherapyCode =
  | 'NONE'
  | 'WARFARIN_STANDARD'
  | 'MECHANICAL_VALVE';

export type PostureCode = 'UPRIGHT' | 'SUPINE';

export interface RangeConditionMeta {
  kind: RangeKind;
  group?: ConditionGroup;
  code?: string;
  weekMin?: number;
  weekMax?: number;
}

export interface SampleClinicalContext {
  menstrualPhase?: MenstrualPhaseCode | null;
  cycleDay?: number | null;
  lmpDate?: string | null;
  pregnancyStatus?: PregnancyStatusCode | null;
  gestationalWeeks?: number | null;
  samplingTime?: SamplingTimeCode | null;
  smokingStatus?: SmokingStatusCode | null;
  anticoagulantTherapy?: AnticoagulantTherapyCode | null;
  posture?: PostureCode | null;
}

const COND_TAG_REGEX = /\[COND:(\{[\s\S]*?\})\]/;
const QUAL_RULE_TAG_REGEX = /\[QUAL_RULE:(\{[\s\S]*?\})\]/;

const VALID_KINDS = new Set<RangeKind>(['DEMOGRAPHIC', 'CONDITION', 'DIAGNOSTIC_TIER']);
const VALID_GROUPS = new Set<ConditionGroup>([
  'MENSTRUAL_PHASE',
  'PREGNANCY',
  'SAMPLING_TIME',
  'LIFESTYLE_THERAPY',
]);

const VALID_MENSTRUAL_CODES = new Set<MenstrualPhaseCode>([
  'FOLLICULAR',
  'MIDCYCLE',
  'LUTEAL',
  'POSTMENOPAUSAL',
  'ORAL_CONTRACEPTIVE',
]);

const VALID_PREGNANCY_STATUSES = new Set<PregnancyStatusCode>([
  'NON_PREGNANT',
  'TRIMESTER_1',
  'TRIMESTER_2',
  'TRIMESTER_3',
  'PREGNANT_ANY',
]);

const VALID_SAMPLING_TIMES = new Set<SamplingTimeCode>(['AM', 'PM']);
const VALID_SMOKING_STATUSES = new Set<SmokingStatusCode>(['NON_SMOKER', 'SMOKER']);
const VALID_ANTICOAG_CODES = new Set<AnticoagulantTherapyCode>([
  'NONE',
  'WARFARIN_STANDARD',
  'MECHANICAL_VALVE',
]);
const VALID_POSTURE_CODES = new Set<PostureCode>(['UPRIGHT', 'SUPINE']);

// ============================================================================
// 1. ReferenceRange.note `[COND:{...}]` Encoding / Decoding
// ============================================================================

export function parseConditionMetaFromNote(note?: string | null): RangeConditionMeta | null {
  if (!note || typeof note !== 'string') return null;
  const match = note.match(COND_TAG_REGEX);
  if (!match || !match[1]) return null;
  try {
    const parsed = JSON.parse(match[1]);
    if (!parsed || typeof parsed !== 'object') return null;
    const rawKind = String(parsed.kind || '').toUpperCase() as RangeKind;
    if (!VALID_KINDS.has(rawKind)) return null;
    const meta: RangeConditionMeta = { kind: rawKind };
    if (rawKind === 'CONDITION') {
      const rawGroup = String(parsed.group || '').toUpperCase() as ConditionGroup;
      if (VALID_GROUPS.has(rawGroup)) {
        meta.group = rawGroup;
      }
      if (typeof parsed.code === 'string' && parsed.code.trim()) {
        meta.code = parsed.code.trim().toUpperCase();
      }
      if (typeof parsed.weekMin === 'number' && Number.isFinite(parsed.weekMin)) {
        meta.weekMin = parsed.weekMin;
      }
      if (typeof parsed.weekMax === 'number' && Number.isFinite(parsed.weekMax)) {
        meta.weekMax = parsed.weekMax;
      }
    }
    return meta;
  } catch {
    return null;
  }
}

export function stripConditionMetaFromNote(note?: string | null): string {
  if (!note || typeof note !== 'string') return '';
  return note.replace(COND_TAG_REGEX, '').replace(/\s{2,}/g, ' ').trim();
}

export function stripAllInternalRangeNoteTags(note?: string | null): string {
  if (!note || typeof note !== 'string') return '';
  return note
    .replace(COND_TAG_REGEX, '')
    .replace(QUAL_RULE_TAG_REGEX, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function encodeConditionMetaInNote(
  meta: RangeConditionMeta | null | undefined,
  existingNote?: string | null
): string | null {
  const base = stripConditionMetaFromNote(existingNote);
  if (!meta || meta.kind === 'DEMOGRAPHIC') {
    return base || null;
  }
  const payload: Record<string, any> = { kind: meta.kind };
  if (meta.kind === 'CONDITION') {
    if (meta.group && VALID_GROUPS.has(meta.group)) {
      payload.group = meta.group;
    }
    if (meta.code && meta.code.trim()) {
      payload.code = meta.code.trim().toUpperCase();
    }
    if (typeof meta.weekMin === 'number' && Number.isFinite(meta.weekMin)) {
      payload.weekMin = meta.weekMin;
    }
    if (typeof meta.weekMax === 'number' && Number.isFinite(meta.weekMax)) {
      payload.weekMax = meta.weekMax;
    }
  }
  const tag = `[COND:${JSON.stringify(payload)}]`;
  return base ? `${base} ${tag}` : tag;
}

// ============================================================================
// 2. Smart Backward-Compatible Inference for Legacy & Existing Reference Ranges
// ============================================================================

export function inferRangeConditionMeta(
  row?: {
    label?: string | null;
    text?: string | null;
    note?: string | null;
    ageMin?: number | null;
    ageMax?: number | null;
    conditionMeta?: RangeConditionMeta | null;
  } | null,
  siblingRows?: Array<{ label?: string | null; note?: string | null }> | null
): RangeConditionMeta {
  if (!row) return { kind: 'DEMOGRAPHIC' };

  // 1. Explicit object or [COND:...] tag wins
  if (row.conditionMeta && VALID_KINDS.has(row.conditionMeta.kind)) {
    return row.conditionMeta;
  }
  const explicit = parseConditionMetaFromNote(row.note);
  if (explicit) return explicit;

  const label = String(row.label || '').trim();
  const lower = label.toLowerCase();
  const textLower = String(row.text || '').trim().toLowerCase();

  if (!label && !textLower) return { kind: 'DEMOGRAPHIC' };

  // 2. Pregnancy states (check non-pregnant BEFORE pregnant!)
  if (
    /\bnon[\s-]*pregnant\b|\bnot\s+pregnant\b|\bnon[\s-]*pregnancy\b/.test(lower) ||
    /(?:ل?غير\s*(?:ال)?حامل|ل?غير\s*(?:ال)?حوامل)/.test(label)
  ) {
    // Only mark as CONDITION if the test actually has pregnant sibling rows
    const hasPregSibling =
      !siblingRows ||
      siblingRows.some((s) =>
        /\bpregnant\b|\bpregnancy\b|\bgestational\b|\btrimester\b|حامل|حوامل/i.test(String(s?.label || '')) &&
        !/\bnon[\s-]*pregnant\b|غير\s*(?:ال)?حامل/i.test(String(s?.label || ''))
      );
    if (hasPregSibling) {
      return { kind: 'CONDITION', group: 'PREGNANCY', code: 'NON_PREGNANT' };
    }
  }

  // Gestational week brackets e.g. "Pregnant (3 - 4 weeks)", "First Trimester (10-13 weeks)"
  const weekMatch = lower.match(/(\d+)\s*[-–to]+\s*(\d+)\s*(?:weeks?|wks?)/i);
  if (weekMatch && (/\bpregnan|\bgestational|\btrimester|حامل/i.test(lower))) {
    return {
      kind: 'CONDITION',
      group: 'PREGNANCY',
      code: 'GESTATIONAL_WEEK',
      weekMin: Number(weekMatch[1]),
      weekMax: Number(weekMatch[2]),
    };
  }

  if (
    (/\b(?:1st|first)\b/.test(lower) && /\b(?:2nd|second)\b/.test(lower) && /trimester/i.test(lower)) ||
    /trimesters?\s*1\s*(?:&|and|\/|-)\s*2/i.test(lower)
  ) {
    return { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_1_2' };
  }
  if (
    (/\b(?:2nd|second)\b/.test(lower) && /\b(?:3rd|third)\b/.test(lower) && /trimester/i.test(lower)) ||
    /trimesters?\s*2\s*(?:&|and|\/|-)\s*3/i.test(lower)
  ) {
    return { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_2_3' };
  }
  if (
    (/\b(?:1st|first)\b/.test(lower) && /\b(?:3rd|third)\b/.test(lower) && /trimester/i.test(lower)) ||
    /trimesters?\s*1\s*(?:&|and|\/|-)\s*3/i.test(lower)
  ) {
    return { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_1_3' };
  }
  if (/(?:1st|first)\s+trimester|\btrimester\s*1\b|الثلث\s*الأول/.test(lower)) {
    return { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_1' };
  }
  if (/(?:2nd|second)\s+trimester|\btrimester\s*2\b|الثلث\s*الثاني/.test(lower)) {
    return { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_2' };
  }
  if (/(?:3rd|third)\s+trimester|\btrimester\s*3\b|الثلث\s*الثالث/.test(lower)) {
    return { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_3' };
  }
  if (
    /\bpregnant\b|\bpregnancy\b|\bgestational\b/.test(lower) ||
    /(?:^|[\s(:\/-])(?:لل|ال|ل)?حامل(?:$|[\s):\/-])|(?:^|[\s(:\/-])(?:لل|ال|ل)?حوامل(?:$|[\s):\/-])/.test(label)
  ) {
    return { kind: 'CONDITION', group: 'PREGNANCY', code: 'PREGNANT_ANY' };
  }

  // 3. Menstrual cycle phases
  if (/\bfollicular\b|جريب/i.test(lower)) {
    return { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'FOLLICULAR' };
  }
  if (/\b(?:mid[\s-]*cycle|ovulat(?:ion|ory))\b|تبويض|إباضة|اباضة|منتصف الدورة/i.test(lower)) {
    return { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'MIDCYCLE' };
  }
  if (/\bluteal\b|\bday\s*21\b|أصفري|لوتيني/i.test(lower)) {
    return { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'LUTEAL' };
  }
  if (/\b(?:oral\s*contraceptive|contraceptives?|ocp)\b|موانع\s*الحمل/i.test(lower)) {
    return { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'ORAL_CONTRACEPTIVE' };
  }
  // Postmenopausal: treat as CONDITION when unbounded age (e.g. FSH/LH/E2/PRG/PROG/17-OHP)
  // OR when sibling rows include cycle phases; keep age-split tests like AMH/Testosterone/PRL/HE4/ROMA demographic
  const isPostMenopausalLabel =
    /(?:\bpost[\s.-]*menopaus|\bp\.\s*menopaus|\bmenopausal\b|انقطاع الطمث|سن اليأس)/i.test(lower) &&
    !/\bpre[\s.-]*menopaus/i.test(lower);
  if (isPostMenopausalLabel) {
    const hasExplicitSeniorAgeStart = row.ageMin != null && Number(row.ageMin) >= 40;
    const hasCycleSibling = Boolean(
      siblingRows?.some((s) =>
        /\b(?:follicular|mid[\s-]*cycle|ovulat|luteal|day\s*21)\b/i.test(String(s?.label || ''))
      )
    );
    if (hasCycleSibling || !hasExplicitSeniorAgeStart) {
      return { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'POSTMENOPAUSAL' };
    }
  }

  // 4. Circadian / Sampling time (AM / PM)
  if (/\b(?:morning|8\s*am|am\s*sample)\b|صباح/i.test(lower)) {
    return { kind: 'CONDITION', group: 'SAMPLING_TIME', code: 'AM' };
  }
  if (/\b(?:evening|afternoon|4\s*pm|pm\s*sample)\b|مساء|مسائي/i.test(lower)) {
    return { kind: 'CONDITION', group: 'SAMPLING_TIME', code: 'PM' };
  }

  // 5. Lifestyle / Therapy / Posture
  if (/\bnon[\s-]*smokers?\b|غير\s*مدخن/i.test(lower)) {
    return { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'NON_SMOKER' };
  }
  if (/\bsmokers?\b|مدخن/i.test(lower)) {
    return { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'SMOKER' };
  }
  if (/\bnon[\s-]*anticoagulated\b/i.test(lower)) {
    return { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'ANTICOAG_NONE' };
  }
  if (/\bmechanical\b|\bheart\s*valve\b|صمام/i.test(lower)) {
    return { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'ANTICOAG_VALVE' };
  }
  if (/\b(?:warfarin|therapeutic)\b|وارفارين/i.test(lower)) {
    return { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'ANTICOAG_STANDARD' };
  }
  if (/\b(?:upright|standing)\b|وقوف/i.test(lower)) {
    return { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'UPRIGHT' };
  }
  if (/\b(?:supine|recumbent)\b|استلقاء/i.test(lower)) {
    return { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'SUPINE' };
  }

  // 6. Diagnostic / Risk / Immunity Tiers (non-demographic clinical cutoffs)
  if (
    /\b(?:pre[\s-]*diab?e?t(?:ic|es)?|diab?e?t(?:ic|es)?|predibetic|dibetic|impaired|igt\b|optimal|near\s*optimal|desirable|borderline|deficien(?:t|cy)?|insufficien(?:t|cy)?|sufficien(?:t|cy)?|toxic(?:ity)?|low\s*risk|average\s*risk|moderate\s*risk|high\s*risk|very\s*high|indeterminate|equivocal|weak\s*positive|strong\s*positive|non[\s-]*immune|immune|non[\s-]*protective|vaccine\s*protected|fragmentation|local\s*infection|systemic\s*infection|severe\s*sepsis|active\s*ibd|proteinuria|microalbuminuria|macroalbuminuria|insulin\s*resistance|cf\s*unlikely|cystic\s*fibrosis|standard\s*normal)\b|^g[1-5][ab]?\s*:|^a[1-3]\s*:|^(?:negative|positive|normal|high)\b|(?:ما\s*قبل\s*السكري|غير\s*سكري|سكري)/i.test(
      lower
    )
  ) {
    // Keep pure demographic labels like "Normal" when single row -> only tier when clearly multi-tier or cutoff
    if (!siblingRows || siblingRows.length > 1) {
      return { kind: 'DIAGNOSTIC_TIER' };
    }
  }

  return { kind: 'DEMOGRAPHIC' };
}

// ============================================================================
// 3. Sample.clinicalContextJson Parsing, Sanitization & Clinical Helpers
// ============================================================================

export function parseSampleClinicalContext(
  raw?: string | SampleClinicalContext | null
): SampleClinicalContext | null {
  if (!raw) return null;
  let obj: any = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const out: SampleClinicalContext = {};
  let hasAny = false;

  if (typeof obj.menstrualPhase === 'string') {
    const code = obj.menstrualPhase.trim().toUpperCase() as MenstrualPhaseCode;
    if (VALID_MENSTRUAL_CODES.has(code)) {
      out.menstrualPhase = code;
      hasAny = true;
    }
  }

  if (obj.cycleDay !== undefined && obj.cycleDay !== null && obj.cycleDay !== '') {
    const day = Number(obj.cycleDay);
    if (Number.isFinite(day) && day >= 1 && day <= 90) {
      out.cycleDay = Math.round(day);
      hasAny = true;
    }
  }

  if (typeof obj.lmpDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.lmpDate.trim())) {
    out.lmpDate = obj.lmpDate.trim();
    hasAny = true;
  }

  if (typeof obj.pregnancyStatus === 'string') {
    const code = obj.pregnancyStatus.trim().toUpperCase() as PregnancyStatusCode;
    if (VALID_PREGNANCY_STATUSES.has(code)) {
      out.pregnancyStatus = code;
      hasAny = true;
    }
  }

  if (
    obj.gestationalWeeks !== undefined &&
    obj.gestationalWeeks !== null &&
    obj.gestationalWeeks !== ''
  ) {
    const wk = Number(obj.gestationalWeeks);
    if (Number.isFinite(wk) && wk >= 1 && wk <= 44) {
      out.gestationalWeeks = Math.round(wk);
      hasAny = true;
      // Auto-fill trimester if gestationalWeeks given without explicit pregnancyStatus
      if (!out.pregnancyStatus || out.pregnancyStatus === 'NON_PREGNANT') {
        const autoTri = suggestTrimesterFromGestationalWeeks(out.gestationalWeeks);
        if (autoTri) out.pregnancyStatus = autoTri;
      }
    }
  }

  if (typeof obj.samplingTime === 'string') {
    const code = obj.samplingTime.trim().toUpperCase() as SamplingTimeCode;
    if (VALID_SAMPLING_TIMES.has(code)) {
      out.samplingTime = code;
      hasAny = true;
    }
  }

  if (typeof obj.smokingStatus === 'string') {
    const code = obj.smokingStatus.trim().toUpperCase() as SmokingStatusCode;
    if (VALID_SMOKING_STATUSES.has(code)) {
      out.smokingStatus = code;
      hasAny = true;
    }
  }

  if (typeof obj.anticoagulantTherapy === 'string') {
    const code = obj.anticoagulantTherapy.trim().toUpperCase() as AnticoagulantTherapyCode;
    if (VALID_ANTICOAG_CODES.has(code)) {
      out.anticoagulantTherapy = code;
      hasAny = true;
    }
  }

  if (typeof obj.posture === 'string') {
    const code = obj.posture.trim().toUpperCase() as PostureCode;
    if (VALID_POSTURE_CODES.has(code)) {
      out.posture = code;
      hasAny = true;
    }
  }

  return hasAny ? out : null;
}

export function serializeSampleClinicalContext(
  ctx?: string | SampleClinicalContext | null
): string | null {
  const clean = parseSampleClinicalContext(ctx);
  if (!clean) return null;
  return JSON.stringify(clean);
}

export function hasAnySampleClinicalContext(
  ctx?: string | SampleClinicalContext | null
): boolean {
  return parseSampleClinicalContext(ctx) !== null;
}

/**
 * Suggests a physiological menstrual phase from cycle day (regular ~28-day reference).
 * Always presented as an editable suggestion, never a forced lock (PCOS / irregular cycles).
 */
export function suggestMenstrualPhaseFromCycleDay(
  cycleDay?: number | null
): MenstrualPhaseCode | null {
  if (cycleDay == null || !Number.isFinite(Number(cycleDay))) return null;
  const d = Math.round(Number(cycleDay));
  if (d < 1 || d > 90) return null;
  if (d <= 12) return 'FOLLICULAR';
  if (d <= 15) return 'MIDCYCLE';
  return 'LUTEAL';
}

export function suggestTrimesterFromGestationalWeeks(
  weeks?: number | null
): 'TRIMESTER_1' | 'TRIMESTER_2' | 'TRIMESTER_3' | null {
  if (weeks == null || !Number.isFinite(Number(weeks))) return null;
  const w = Number(weeks);
  if (w < 1 || w > 44) return null;
  if (w <= 13) return 'TRIMESTER_1';
  if (w <= 27) return 'TRIMESTER_2';
  return 'TRIMESTER_3';
}

export function suggestSamplingTimeFromDate(
  date?: string | Date | null
): SamplingTimeCode | null {
  if (!date) return null;
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return null;
  return d.getHours() < 12 ? 'AM' : 'PM';
}

/**
 * Checks whether a CONDITION reference range row matches the sample's clinical context.
 */
export function doesConditionRowMatchContext(
  meta: RangeConditionMeta,
  ctx?: SampleClinicalContext | null
): boolean {
  if (!ctx || meta.kind !== 'CONDITION' || !meta.group || !meta.code) return false;

  if (meta.group === 'MENSTRUAL_PHASE') {
    return Boolean(ctx.menstrualPhase && ctx.menstrualPhase === meta.code);
  }

  if (meta.group === 'PREGNANCY') {
    const pStatus = ctx.pregnancyStatus;
    const wk = ctx.gestationalWeeks;
    if (meta.code === 'NON_PREGNANT') {
      return !pStatus || pStatus === 'NON_PREGNANT';
    }
    if (!pStatus || pStatus === 'NON_PREGNANT') {
      return false;
    }
    if (meta.code === 'GESTATIONAL_WEEK' && wk != null && meta.weekMin != null && meta.weekMax != null) {
      return wk >= meta.weekMin && wk <= meta.weekMax;
    }
    if (meta.code === 'PREGNANT_ANY') {
      return true;
    }
    if (meta.code === 'TRIMESTER_1') return pStatus === 'TRIMESTER_1';
    if (meta.code === 'TRIMESTER_2') return pStatus === 'TRIMESTER_2';
    if (meta.code === 'TRIMESTER_3') return pStatus === 'TRIMESTER_3';
    if (meta.code === 'TRIMESTER_1_2') return pStatus === 'TRIMESTER_1' || pStatus === 'TRIMESTER_2';
    if (meta.code === 'TRIMESTER_2_3') return pStatus === 'TRIMESTER_2' || pStatus === 'TRIMESTER_3';
    if (meta.code === 'TRIMESTER_1_3') return pStatus === 'TRIMESTER_1' || pStatus === 'TRIMESTER_3';
    if (pStatus === 'PREGNANT_ANY') return true;
    return false;
  }

  if (meta.group === 'SAMPLING_TIME') {
    return Boolean(ctx.samplingTime && ctx.samplingTime === meta.code);
  }

  if (meta.group === 'LIFESTYLE_THERAPY') {
    if (meta.code === 'NON_SMOKER' || meta.code === 'SMOKER') {
      return Boolean(ctx.smokingStatus && ctx.smokingStatus === meta.code);
    }
    if (meta.code === 'ANTICOAG_NONE') {
      return !ctx.anticoagulantTherapy || ctx.anticoagulantTherapy === 'NONE';
    }
    if (meta.code === 'ANTICOAG_STANDARD') {
      return ctx.anticoagulantTherapy === 'WARFARIN_STANDARD';
    }
    if (meta.code === 'ANTICOAG_VALVE') {
      return ctx.anticoagulantTherapy === 'MECHANICAL_VALVE';
    }
    if (meta.code === 'UPRIGHT' || meta.code === 'SUPINE') {
      return Boolean(ctx.posture && ctx.posture === meta.code);
    }
  }

  return false;
}

// ============================================================================
// 4. Context Control Discovery (Zero-Friction UI — Only Show Relevant Controls)
// ============================================================================

export interface RelevantClinicalContextNeeds {
  needsMenstrualPhase: boolean;
  needsPregnancy: boolean;
  needsSamplingTime: boolean;
  needsSmokingStatus: boolean;
  needsAnticoagulant: boolean;
  needsPosture: boolean;
  hasAny: boolean;
  affectedTestCodes: string[];
}

export function detectRelevantClinicalContextNeeds(
  tests: Array<{
    code?: string | null;
    name?: string | null;
    refRangeText?: string | null;
    referenceRanges?: Array<{
      sex?: string | null;
      ageMin?: number | null;
      ageMax?: number | null;
      ageUnit?: string | null;
      label?: string | null;
      note?: string | null;
      text?: string | null;
    }> | null;
  }>,
  patient?: {
    gender?: string | null;
    age?: number | string | null;
    ageYears?: number | string | null;
    ageMonths?: number | string | null;
    ageDays?: number | string | null;
    birthDate?: string | Date | null;
    targetDate?: string | Date | null;
  } | null
): RelevantClinicalContextNeeds {
  const needs: RelevantClinicalContextNeeds = {
    needsMenstrualPhase: false,
    needsPregnancy: false,
    needsSamplingTime: false,
    needsSmokingStatus: false,
    needsAnticoagulant: false,
    needsPosture: false,
    hasAny: false,
    affectedTestCodes: [],
  };
  if (!Array.isArray(tests) || tests.length === 0) return needs;

  const normSex = normalizeClinicalGender(patient?.gender);
  const pSex: 'M' | 'F' | null = normSex === 'MALE' ? 'M' : normSex === 'FEMALE' ? 'F' : null;
  const hasAge = Boolean(
    patient &&
      (patient.birthDate != null ||
        (patient.age !== undefined && patient.age !== null && patient.age !== '') ||
        (patient.ageYears !== undefined && patient.ageYears !== null && patient.ageYears !== '') ||
        (patient.ageMonths !== undefined && patient.ageMonths !== null && patient.ageMonths !== '') ||
        (patient.ageDays !== undefined && patient.ageDays !== null && patient.ageDays !== ''))
  );
  const refDate = patient?.targetDate ? new Date(patient.targetDate) : undefined;
  const affected = new Set<string>();

  for (const t of tests) {
    if (!t) continue;
    const code = String(t.code || '').toUpperCase().trim();
    const rows = Array.isArray(t.referenceRanges) ? t.referenceRanges : [];

    // Filter rows compatible with patient's sex & age
    const relevantRows = rows.filter((r) => {
      if (r.sex && r.sex !== 'any') {
        if (pSex && r.sex.toUpperCase() !== pSex) return false;
        // If gender not yet picked, still allow non-sex-blocked checks, except never show female controls for males
      }
      if (hasAge && patient) {
        if (!isAgeWithinRange(r as any, patient, refDate)) return false;
      }
      return true;
    });

    // If a pediatric child range specifically applies, don't show adult menstrual/pregnancy controls
    const isChildAge =
      hasAge &&
      relevantRows.some(
        (r) => r.ageMax != null && /^(?:children|pediatric|newborn|infant|أطفال)/i.test(String(r.label || ''))
      );

    const metas = relevantRows.map((r) => inferRangeConditionMeta(r, relevantRows));

    const menstrualCount = metas.filter((m) => m.kind === 'CONDITION' && m.group === 'MENSTRUAL_PHASE').length;
    if (menstrualCount >= 2 && pSex !== 'M' && !isChildAge) {
      needs.needsMenstrualPhase = true;
      if (code) affected.add(code);
    }

    // Check LH/FSH Ratio too (context improves interpretation)
    if ((code === 'LH/FSH' || code === 'E2/P4') && pSex !== 'M' && !isChildAge) {
      needs.needsMenstrualPhase = true;
      affected.add(code);
    }

    const hasPregnancyRow = metas.some(
      (m) => m.kind === 'CONDITION' && m.group === 'PREGNANCY' && m.code !== 'NON_PREGNANT'
    );
    if (hasPregnancyRow && pSex !== 'M' && !isChildAge) {
      needs.needsPregnancy = true;
      if (code) affected.add(code);
    }

    const timeCodes = new Set(
      metas
        .filter((m) => m.kind === 'CONDITION' && m.group === 'SAMPLING_TIME' && m.code)
        .map((m) => m.code)
    );
    if (timeCodes.size >= 2) {
      needs.needsSamplingTime = true;
      if (code) affected.add(code);
    }

    const hasSmoking = metas.some(
      (m) => m.kind === 'CONDITION' && m.group === 'LIFESTYLE_THERAPY' && (m.code === 'SMOKER' || m.code === 'NON_SMOKER')
    );
    if (hasSmoking) {
      needs.needsSmokingStatus = true;
      if (code) affected.add(code);
    }

    const hasAnticoag = metas.some(
      (m) =>
        m.kind === 'CONDITION' &&
        m.group === 'LIFESTYLE_THERAPY' &&
        (m.code === 'ANTICOAG_STANDARD' || m.code === 'ANTICOAG_VALVE')
    );
    if (hasAnticoag) {
      needs.needsAnticoagulant = true;
      if (code) affected.add(code);
    }

    const postureCodes = new Set(
      metas
        .filter(
          (m) =>
            m.kind === 'CONDITION' &&
            m.group === 'LIFESTYLE_THERAPY' &&
            (m.code === 'UPRIGHT' || m.code === 'SUPINE')
        )
        .map((m) => m.code)
    );
    if (postureCodes.size >= 2) {
      needs.needsPosture = true;
      if (code) affected.add(code);
    }
  }

  needs.hasAny =
    needs.needsMenstrualPhase ||
    needs.needsPregnancy ||
    needs.needsSamplingTime ||
    needs.needsSmokingStatus ||
    needs.needsAnticoagulant ||
    needs.needsPosture;
  needs.affectedTestCodes = Array.from(affected);
  return needs;
}

// ============================================================================
// 5. Human-Readable Formatting (English Reports & Arabic UI)
// ============================================================================

export const MENSTRUAL_PHASE_LABELS_EN: Record<MenstrualPhaseCode, string> = {
  FOLLICULAR: 'Follicular Phase',
  MIDCYCLE: 'Midcycle / Ovulatory Phase',
  LUTEAL: 'Luteal Phase',
  POSTMENOPAUSAL: 'Postmenopausal',
  ORAL_CONTRACEPTIVE: 'Oral Contraceptives',
};

export const MENSTRUAL_PHASE_LABELS_AR: Record<MenstrualPhaseCode, string> = {
  FOLLICULAR: 'الطور الجريبي (Follicular)',
  MIDCYCLE: 'طور الإباضة (Midcycle)',
  LUTEAL: 'الطور الأصفري (Luteal)',
  POSTMENOPAUSAL: 'بعد انقطاع الطمث (Postmenopausal)',
  ORAL_CONTRACEPTIVE: 'موانع الحمل (OCP)',
};

export const PREGNANCY_STATUS_LABELS_EN: Record<PregnancyStatusCode, string> = {
  NON_PREGNANT: 'Non-Pregnant',
  TRIMESTER_1: '1st Trimester Pregnancy',
  TRIMESTER_2: '2nd Trimester Pregnancy',
  TRIMESTER_3: '3rd Trimester Pregnancy',
  PREGNANT_ANY: 'Pregnant',
};

export const PREGNANCY_STATUS_LABELS_AR: Record<PregnancyStatusCode, string> = {
  NON_PREGNANT: 'غير حامل',
  TRIMESTER_1: 'حامل — الثلث الأول (T1)',
  TRIMESTER_2: 'حامل — الثلث الثاني (T2)',
  TRIMESTER_3: 'حامل — الثلث الثالث (T3)',
  PREGNANT_ANY: 'حامل',
};

export const SAMPLING_TIME_LABELS_EN: Record<SamplingTimeCode, string> = {
  AM: 'Morning (AM)',
  PM: 'Afternoon / Evening (PM)',
};

export const ANTICOAG_LABELS_EN: Record<AnticoagulantTherapyCode, string> = {
  NONE: 'Non-Anticoagulated',
  WARFARIN_STANDARD: 'Warfarin Therapy (Target 2.0–3.0)',
  MECHANICAL_VALVE: 'Mechanical Heart Valve (Target 2.5–3.5)',
};

export interface ConditionEditorOption {
  value: string; // serialized key e.g. "DEMOGRAPHIC", "DIAGNOSTIC_TIER", "CONDITION:MENSTRUAL_PHASE:FOLLICULAR"
  labelAr: string;
  labelEn: string;
  meta: RangeConditionMeta;
}

export const CONDITION_EDITOR_OPTIONS: ConditionEditorOption[] = [
  { value: 'DEMOGRAPHIC', labelAr: 'ديموغرافي (عمر وجنس فقط)', labelEn: 'Demographic (Age/Sex)', meta: { kind: 'DEMOGRAPHIC' } },
  { value: 'DIAGNOSTIC_TIER', labelAr: 'تدرّج تشخيصي (HbA1c / Vit D / مناعة)', labelEn: 'Diagnostic Tier / Risk', meta: { kind: 'DIAGNOSTIC_TIER' } },
  { value: 'CONDITION:MENSTRUAL_PHASE:FOLLICULAR', labelAr: 'طور الدورة: الجريبي (Follicular)', labelEn: 'Cycle: Follicular Phase', meta: { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'FOLLICULAR' } },
  { value: 'CONDITION:MENSTRUAL_PHASE:MIDCYCLE', labelAr: 'طور الدورة: الإباضة (Midcycle)', labelEn: 'Cycle: Midcycle / Ovulatory', meta: { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'MIDCYCLE' } },
  { value: 'CONDITION:MENSTRUAL_PHASE:LUTEAL', labelAr: 'طور الدورة: الأصفري (Luteal)', labelEn: 'Cycle: Luteal Phase', meta: { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'LUTEAL' } },
  { value: 'CONDITION:MENSTRUAL_PHASE:POSTMENOPAUSAL', labelAr: 'طور الدورة: بعد انقطاع الطمث', labelEn: 'Cycle: Postmenopausal', meta: { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'POSTMENOPAUSAL' } },
  { value: 'CONDITION:MENSTRUAL_PHASE:ORAL_CONTRACEPTIVE', labelAr: 'موانع الحمل (OCP)', labelEn: 'Oral Contraceptives', meta: { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'ORAL_CONTRACEPTIVE' } },
  { value: 'CONDITION:PREGNANCY:NON_PREGNANT', labelAr: 'الحمل: غير حامل (Non-pregnant)', labelEn: 'Pregnancy: Non-pregnant', meta: { kind: 'CONDITION', group: 'PREGNANCY', code: 'NON_PREGNANT' } },
  { value: 'CONDITION:PREGNANCY:TRIMESTER_1', labelAr: 'الحمل: الثلث الأول (1st Trimester)', labelEn: 'Pregnancy: 1st Trimester', meta: { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_1' } },
  { value: 'CONDITION:PREGNANCY:TRIMESTER_2', labelAr: 'الحمل: الثلث الثاني (2nd Trimester)', labelEn: 'Pregnancy: 2nd Trimester', meta: { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_2' } },
  { value: 'CONDITION:PREGNANCY:TRIMESTER_3', labelAr: 'الحمل: الثلث الثالث (3rd Trimester)', labelEn: 'Pregnancy: 3rd Trimester', meta: { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_3' } },
  { value: 'CONDITION:PREGNANCY:TRIMESTER_1_2', labelAr: 'الحمل: الثلث 1 و 2', labelEn: 'Pregnancy: 1st & 2nd Trimester', meta: { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_1_2' } },
  { value: 'CONDITION:PREGNANCY:TRIMESTER_2_3', labelAr: 'الحمل: الثلث 2 و 3', labelEn: 'Pregnancy: 2nd & 3rd Trimester', meta: { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_2_3' } },
  { value: 'CONDITION:PREGNANCY:TRIMESTER_1_3', labelAr: 'الحمل: الثلث 1 و 3', labelEn: 'Pregnancy: 1st & 3rd Trimester', meta: { kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_1_3' } },
  { value: 'CONDITION:PREGNANCY:PREGNANT_ANY', labelAr: 'الحمل: حامل (عام)', labelEn: 'Pregnancy: Pregnant (General)', meta: { kind: 'CONDITION', group: 'PREGNANCY', code: 'PREGNANT_ANY' } },
  { value: 'CONDITION:SAMPLING_TIME:AM', labelAr: 'التوقيت: صباحي (Morning AM)', labelEn: 'Time: Morning (AM)', meta: { kind: 'CONDITION', group: 'SAMPLING_TIME', code: 'AM' } },
  { value: 'CONDITION:SAMPLING_TIME:PM', labelAr: 'التوقيت: مسائي (Evening PM)', labelEn: 'Time: Evening (PM)', meta: { kind: 'CONDITION', group: 'SAMPLING_TIME', code: 'PM' } },
  { value: 'CONDITION:LIFESTYLE_THERAPY:NON_SMOKER', labelAr: 'التدخين: غير مدخن', labelEn: 'Smoking: Non-Smoker', meta: { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'NON_SMOKER' } },
  { value: 'CONDITION:LIFESTYLE_THERAPY:SMOKER', labelAr: 'التدخين: مدخن', labelEn: 'Smoking: Smoker', meta: { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'SMOKER' } },
  { value: 'CONDITION:LIFESTYLE_THERAPY:ANTICOAG_NONE', labelAr: 'التخثر: بدون مضاد تخثر', labelEn: 'Therapy: Non-anticoagulated', meta: { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'ANTICOAG_NONE' } },
  { value: 'CONDITION:LIFESTYLE_THERAPY:ANTICOAG_STANDARD', labelAr: 'التخثر: علاج وارفارين (2.0–3.0)', labelEn: 'Therapy: Warfarin Target', meta: { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'ANTICOAG_STANDARD' } },
  { value: 'CONDITION:LIFESTYLE_THERAPY:ANTICOAG_VALVE', labelAr: 'التخثر: صمام قلب صناعي (2.5–3.5)', labelEn: 'Therapy: Mechanical Valve', meta: { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'ANTICOAG_VALVE' } },
  { value: 'CONDITION:LIFESTYLE_THERAPY:UPRIGHT', labelAr: 'الوضعية: واقف (Upright)', labelEn: 'Posture: Upright', meta: { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'UPRIGHT' } },
  { value: 'CONDITION:LIFESTYLE_THERAPY:SUPINE', labelAr: 'الوضعية: مستلقٍ (Supine)', labelEn: 'Posture: Supine', meta: { kind: 'CONDITION', group: 'LIFESTYLE_THERAPY', code: 'SUPINE' } },
];

export function conditionMetaToSelectValue(meta?: RangeConditionMeta | null): string {
  if (!meta || meta.kind === 'DEMOGRAPHIC') return 'DEMOGRAPHIC';
  if (meta.kind === 'DIAGNOSTIC_TIER') return 'DIAGNOSTIC_TIER';
  if (meta.kind === 'CONDITION' && meta.group && meta.code) {
    if (meta.code === 'GESTATIONAL_WEEK') return 'CONDITION:PREGNANCY:PREGNANT_ANY';
    return `CONDITION:${meta.group}:${meta.code}`;
  }
  return 'DEMOGRAPHIC';
}

export function selectValueToConditionMeta(value: string): RangeConditionMeta {
  const found = CONDITION_EDITOR_OPTIONS.find((o) => o.value === value);
  return found ? { ...found.meta } : { kind: 'DEMOGRAPHIC' };
}

/**
 * Formats an English report-ready summary of active clinical context for the report header/section banner.
 */
export function formatClinicalContextForReport(
  rawCtx?: string | SampleClinicalContext | null,
  filterGroups?: ConditionGroup[]
): string | null {
  const ctx = parseSampleClinicalContext(rawCtx);
  if (!ctx) return null;

  const allow = (g: ConditionGroup) => !filterGroups || filterGroups.includes(g);
  const parts: string[] = [];

  if (allow('PREGNANCY') && ctx.pregnancyStatus && ctx.pregnancyStatus !== 'NON_PREGNANT') {
    const base = PREGNANCY_STATUS_LABELS_EN[ctx.pregnancyStatus];
    parts.push(
      ctx.gestationalWeeks != null ? `${base} (Week ${ctx.gestationalWeeks})` : base
    );
  } else if (allow('MENSTRUAL_PHASE') && (ctx.menstrualPhase || ctx.cycleDay != null)) {
    const phaseText = ctx.menstrualPhase ? MENSTRUAL_PHASE_LABELS_EN[ctx.menstrualPhase] : '';
    const dayText = ctx.cycleDay != null ? `Cycle Day ${ctx.cycleDay}` : '';
    if (phaseText && dayText) parts.push(`${phaseText} (${dayText})`);
    else parts.push(phaseText || dayText);
  }

  if (allow('SAMPLING_TIME') && ctx.samplingTime) {
    parts.push(`Sample Time: ${SAMPLING_TIME_LABELS_EN[ctx.samplingTime]}`);
  }

  if (allow('LIFESTYLE_THERAPY')) {
    if (ctx.smokingStatus === 'SMOKER') parts.push('Smoking Status: Smoker');
    else if (ctx.smokingStatus === 'NON_SMOKER') parts.push('Smoking Status: Non-Smoker');

    if (ctx.anticoagulantTherapy === 'WARFARIN_STANDARD') {
      parts.push('Anticoagulant: Warfarin Therapy');
    } else if (ctx.anticoagulantTherapy === 'MECHANICAL_VALVE') {
      parts.push('Anticoagulant: Mechanical Heart Valve');
    }

    if (ctx.posture === 'SUPINE') parts.push('Posture: Supine');
    else if (ctx.posture === 'UPRIGHT') parts.push('Posture: Upright');
  }

  return parts.length > 0 ? parts.join(' • ') : null;
}
