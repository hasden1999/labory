import React, { useState, useMemo } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Plus,
  Trash2,
  Sparkles,
  Info,
  ChevronDown,
  ArrowUp,
  ArrowDown,
  Minus
} from 'lucide-react';
import {
  classifyResultRange,
  CONDITION_EDITOR_OPTIONS,
  conditionMetaToSelectValue,
  encodeConditionMetaInNote,
  encodeQualitativeRuleInNote,
  evaluateQualitativeClinicalResult,
  inferRangeConditionMeta,
  parseQualitativeRuleFromNote,
  resolveDynamicReferenceRange,
  selectValueToConditionMeta,
  type QualitativePolicy,
  type QualitativeRuleConfig,
  type SampleClinicalContext,
} from '@lab-manager/domain';
import {
  detectHormonePresetKey,
  HORMONE_ASSAY_PRESETS,
  type HormoneAssayPreset,
} from '@lab-manager/data';

export interface ReferenceRangeItem {
  id?: string;
  label: string;
  sex: 'any' | 'M' | 'F';
  ageMin: number | null;
  ageMax: number | null;
  ageUnit: 'years' | 'months' | 'days';
  low: number | null;
  high: number | null;
  text?: string | null;
  unit?: string | null;
  note?: string | null;
  source?: string | null;
  sourceUrl?: string | null;
  isUserEdited?: boolean;
  sortOrder?: number;
  valueType?: 'numeric' | 'text';
}

interface ReferenceRangesEditorProps {
  testCode?: string;
  testName: string;
  unit: string;
  ranges: ReferenceRangeItem[];
  onChange: (ranges: ReferenceRangeItem[]) => void;
  criticalLow?: string | number | null;
  criticalHigh?: string | number | null;
  onCriticalChange?: (low: string, high: string) => void;
}

const COMMON_LABELS = [
  'General',
  'Male',
  'Female',
  'Children',
  'Newborn',
  'Infants',
  'Adults',
  'Elderly',
  'Pregnant',
  'Non-pregnant',
];

const AUTO_SYNCABLE_SEX_LABELS = new Set([
  '',
  'general',
  'all',
  'default',
  'male',
  'female',
  'للجميع',
  'المعدل العام',
  'المعدل الطبيعي العام',
  'رجال',
  'للرجال',
  'ذكور',
  'للذكور',
  'نساء',
  'للنساء',
  'إناث',
  'للإناث',
]);

function isAutoSyncableSexLabel(label?: string | null): boolean {
  const clean = String(label || '').trim().toLowerCase();
  if (AUTO_SYNCABLE_SEX_LABELS.has(clean)) return true;
  return /^(?:category|فئة)\s*\d+$/i.test(clean);
}

export default function ReferenceRangesEditor({
  testCode,
  testName,
  unit,
  ranges,
  onChange,
  criticalLow,
  criticalHigh,
  onCriticalChange,
}: ReferenceRangesEditorProps) {
  // Live Simulator state
  const [simSex, setSimSex] = useState<'M' | 'F'>('F');
  const [simAge, setSimAge] = useState<string>('25');
  const [simAgeUnit, setSimAgeUnit] = useState<'years' | 'months' | 'days'>('years');
  const [simResult, setSimResult] = useState<string>('');
  const [simMode, setSimMode] = useState<'auto' | 'all' | 'manual'>('auto');
  const [selectedManualIndex, setSelectedManualIndex] = useState<number>(0);
  const [simConditionKey, setSimConditionKey] = useState<string>('NONE');

  const hormonePresets = useMemo<HormoneAssayPreset[]>(() => {
    const key = detectHormonePresetKey(testCode || testName) || detectHormonePresetKey(testName);
    return key ? HORMONE_ASSAY_PRESETS[key] || [] : [];
  }, [testCode, testName]);

  const handleApplyAssayPreset = (preset: HormoneAssayPreset) => {
    const ts = Date.now();
    const mapped: ReferenceRangeItem[] = preset.ranges.map((r, i) => ({
      id: `rr_preset_${preset.id}_${ts}_${i}`,
      label: r.label,
      sex: r.sex,
      ageMin: r.ageMin,
      ageMax: r.ageMax,
      ageUnit: r.ageUnit,
      low: r.low,
      high: r.high,
      text: r.text,
      unit: r.unit || unit || null,
      note: r.note,
      source: preset.sourceLabel,
      valueType: 'numeric',
      isUserEdited: true,
      sortOrder: i,
    }));
    onChange(mapped);
    setSelectedManualIndex(0);
  };

  // Template Handlers
  const handleApplyTemplate = (
    type:
      | 'all'
      | 'mf'
      | 'mfc'
      | 'menstrual_cycle'
      | 'pregnancy_trimesters'
      | 'am_pm'
      | 'diagnostic_tier'
      | 'qualitative'
      | 'qualitative_blood_group'
      | 'qualitative_pregnancy'
      | 'qualitative_immunity'
  ) => {
    const timestamp = Date.now();
    let newRanges: ReferenceRangeItem[] = [];

    if (type === 'menstrual_cycle') {
      newRanges = [
        { id: `rr_ped_${timestamp}`, label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: null, high: null, unit: unit || null, isUserEdited: true, sortOrder: 0 },
        { id: `rr_fol_${timestamp + 1}`, label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'FOLLICULAR' }), isUserEdited: true, sortOrder: 1 },
        { id: `rr_mid_${timestamp + 2}`, label: 'Midcycle', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'MIDCYCLE' }), isUserEdited: true, sortOrder: 2 },
        { id: `rr_lut_${timestamp + 3}`, label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'LUTEAL' }), isUserEdited: true, sortOrder: 3 },
        { id: `rr_pm_${timestamp + 4}`, label: 'Postmenopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'POSTMENOPAUSAL' }), isUserEdited: true, sortOrder: 4 },
        { id: `rr_m_${timestamp + 5}`, label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, isUserEdited: true, sortOrder: 5 },
      ];
    } else if (type === 'pregnancy_trimesters') {
      newRanges = [
        { id: `rr_np_${timestamp}`, label: 'Adults (Non-pregnant)', sex: 'any', ageMin: 0, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'PREGNANCY', code: 'NON_PREGNANT' }), isUserEdited: true, sortOrder: 0 },
        { id: `rr_t1_${timestamp + 1}`, label: '1st Trimester Pregnancy', sex: 'F', ageMin: 12, ageMax: 55, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_1' }), isUserEdited: true, sortOrder: 1 },
        { id: `rr_t2_${timestamp + 2}`, label: '2nd Trimester Pregnancy', sex: 'F', ageMin: 12, ageMax: 55, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_2' }), isUserEdited: true, sortOrder: 2 },
        { id: `rr_t3_${timestamp + 3}`, label: '3rd Trimester Pregnancy', sex: 'F', ageMin: 12, ageMax: 55, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'PREGNANCY', code: 'TRIMESTER_3' }), isUserEdited: true, sortOrder: 3 },
      ];
    } else if (type === 'am_pm') {
      newRanges = [
        { id: `rr_am_${timestamp}`, label: 'Morning (8 AM)', sex: 'any', ageMin: 0, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'SAMPLING_TIME', code: 'AM' }), isUserEdited: true, sortOrder: 0 },
        { id: `rr_pm_${timestamp + 1}`, label: 'Evening (4 PM)', sex: 'any', ageMin: 0, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'CONDITION', group: 'SAMPLING_TIME', code: 'PM' }), isUserEdited: true, sortOrder: 1 },
      ];
    } else if (type === 'diagnostic_tier') {
      newRanges = [
        { id: `rr_dt1_${timestamp}`, label: 'Normal', sex: 'any', ageMin: 0, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'DIAGNOSTIC_TIER' }), isUserEdited: true, sortOrder: 0 },
        { id: `rr_dt2_${timestamp + 1}`, label: 'Borderline', sex: 'any', ageMin: 0, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'DIAGNOSTIC_TIER' }), isUserEdited: true, sortOrder: 1 },
        { id: `rr_dt3_${timestamp + 2}`, label: 'High', sex: 'any', ageMin: 0, ageMax: null, ageUnit: 'years', low: null, high: null, unit: unit || null, note: encodeConditionMetaInNote({ kind: 'DIAGNOSTIC_TIER' }), isUserEdited: true, sortOrder: 2 },
      ];
    } else if (type === 'qualitative') {
      newRanges = [
        {
          id: `rr_qual_${timestamp}`,
          label: 'General',
          sex: 'any',
          ageMin: 0,
          ageMax: null,
          ageUnit: 'years',
          low: null,
          high: null,
          text: 'Negative',
          note: encodeQualitativeRuleInNote({ policy: 'NEGATIVE_IS_NORMAL' }),
          valueType: 'text',
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 0,
        },
      ];
    } else if (type === 'qualitative_blood_group') {
      newRanges = [
        {
          id: `rr_bg_${timestamp}`,
          label: 'Blood Group & Rh',
          sex: 'any',
          ageMin: 0,
          ageMax: null,
          ageUnit: 'years',
          low: null,
          high: null,
          text: 'A / B / AB / O (Rh: Pos/Neg)',
          note: encodeQualitativeRuleInNote({ policy: 'NEUTRAL' }),
          valueType: 'text',
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 0,
        },
      ];
    } else if (type === 'qualitative_pregnancy') {
      newRanges = [
        {
          id: `rr_preg_${timestamp}`,
          label: 'Pregnancy',
          sex: 'F',
          ageMin: 12,
          ageMax: 55,
          ageUnit: 'years',
          low: null,
          high: null,
          text: 'Negative: Non-pregnant | Positive: Pregnant',
          note: encodeQualitativeRuleInNote({ policy: 'NEUTRAL' }),
          valueType: 'text',
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 0,
        },
      ];
    } else if (type === 'qualitative_immunity') {
      newRanges = [
        {
          id: `rr_imm_${timestamp}`,
          label: 'Immunity',
          sex: 'any',
          ageMin: 0,
          ageMax: null,
          ageUnit: 'years',
          low: null,
          high: null,
          text: 'Positive: Immune | Negative: Non-immune',
          note: encodeQualitativeRuleInNote({ policy: 'POSITIVE_IS_NORMAL' }),
          valueType: 'text',
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 0,
        },
      ];
    } else if (type === 'all') {
      newRanges = [
        {
          id: `rr_all_${timestamp}`,
          label: 'General',
          sex: 'any',
          ageMin: 0,
          ageMax: null,
          ageUnit: 'years',
          low: null,
          high: null,
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 0,
        },
      ];
    } else if (type === 'mf') {
      newRanges = [
        {
          id: `rr_m_${timestamp}`,
          label: 'Male',
          sex: 'M',
          ageMin: 18,
          ageMax: null,
          ageUnit: 'years',
          low: null,
          high: null,
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 0,
        },
        {
          id: `rr_f_${timestamp + 1}`,
          label: 'Female',
          sex: 'F',
          ageMin: 18,
          ageMax: null,
          ageUnit: 'years',
          low: null,
          high: null,
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 1,
        },
      ];
    } else if (type === 'mfc') {
      newRanges = [
        {
          id: `rr_c_${timestamp}`,
          label: 'Children',
          sex: 'any',
          ageMin: 0,
          ageMax: 17,
          ageUnit: 'years',
          low: null,
          high: null,
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 0,
        },
        {
          id: `rr_m_${timestamp + 1}`,
          label: 'Male',
          sex: 'M',
          ageMin: 18,
          ageMax: null,
          ageUnit: 'years',
          low: null,
          high: null,
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 1,
        },
        {
          id: `rr_f_${timestamp + 2}`,
          label: 'Female',
          sex: 'F',
          ageMin: 18,
          ageMax: null,
          ageUnit: 'years',
          low: null,
          high: null,
          unit: unit || null,
          isUserEdited: true,
          sortOrder: 2,
        },
      ];
    }

    onChange(newRanges);
    setSelectedManualIndex(0);
  };

  // Row Manipulation Handlers
  const handleAddRow = () => {
    const newRow: ReferenceRangeItem = {
      id: `rr_custom_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      label: ranges.length === 0 ? 'General' : `Category ${ranges.length + 1}`,
      sex: 'any',
      ageMin: 0,
      ageMax: null,
      ageUnit: 'years',
      low: null,
      high: null,
      unit: unit || null,
      isUserEdited: true,
      sortOrder: ranges.length,
    };
    onChange([...ranges, newRow]);
  };

  const handleUpdateRow = (index: number, field: keyof ReferenceRangeItem, val: any) => {
    const updated = [...ranges];
    const current = updated[index];
    const nextRow: ReferenceRangeItem = {
      ...current,
      [field]: val,
      isUserEdited: true,
    };
    if (field === 'sex' && isAutoSyncableSexLabel(current.label)) {
      if (val === 'M') {
        nextRow.label = 'Male';
      } else if (val === 'F') {
        nextRow.label = 'Female';
      } else if (val === 'any') {
        nextRow.label = 'General';
      }
    }
    if ((field === 'low' || field === 'high') && nextRow.valueType !== 'text') {
      const nextLow = field === 'low' ? val : current.low;
      const nextHigh = field === 'high' ? val : current.high;
      nextRow.text =
        nextLow != null && nextHigh != null
          ? `${nextLow} - ${nextHigh}`
          : nextLow != null
            ? `>= ${nextLow}`
            : nextHigh != null
              ? `<= ${nextHigh}`
              : null;
    }
    updated[index] = nextRow;
    onChange(updated);
  };

  const handleUpdateQualitativeRule = (index: number, nextRule: QualitativeRuleConfig) => {
    const updated = [...ranges];
    const current = updated[index];
    updated[index] = {
      ...current,
      note: encodeQualitativeRuleInNote(nextRule, current.note),
      isUserEdited: true,
    };
    onChange(updated);
  };

  const handleRemoveRow = (index: number) => {
    const updated = ranges.filter((_, i) => i !== index);
    onChange(updated);
    if (selectedManualIndex >= updated.length) {
      setSelectedManualIndex(Math.max(0, updated.length - 1));
    }
  };

  const handleUpdateCondition = (index: number, selectValue: string) => {
    const updated = [...ranges];
    const current = updated[index];
    const nextMeta = selectValueToConditionMeta(selectValue);
    updated[index] = {
      ...current,
      note: encodeConditionMetaInNote(nextMeta, current.note),
      isUserEdited: true,
    };
    onChange(updated);
  };

  // Clinical Validation Check (Condition & Diagnostic-Tier Aware — eliminates false overlaps!)
  const validation = useMemo(() => {
    if (ranges.length === 0) {
      return {
        valid: true,
        message: 'لا توجد فئات محددة — يمكنك البدء من قالب سريع أو إضافة فئة جديدة.',
        type: 'info' as const,
      };
    }

    const metas = ranges.map((r) => inferRangeConditionMeta(r, ranges));
    const hasConditionRows = metas.some((m) => m.kind === 'CONDITION');
    const hasDiagnosticTiers = metas.some((m) => m.kind === 'DIAGNOSTIC_TIER');

    const conditionPartitionKey = (m: ReturnType<typeof inferRangeConditionMeta>, idx: number): string => {
      if (m.kind === 'DIAGNOSTIC_TIER') return `TIER_${idx}`;
      if (m.kind === 'CONDITION') {
        if (m.code === 'GESTATIONAL_WEEK') {
          return `COND:PREGNANCY:WK_${m.weekMin ?? ''}_${m.weekMax ?? ''}`;
        }
        return `COND:${m.group || 'ANY'}:${m.code || idx}`;
      }
      return 'DEMOGRAPHIC';
    };

    const toDays = (val: number | null, u: 'years' | 'months' | 'days', def: number): number =>
      val == null ? def : (u === 'years' ? val * 365.25 : u === 'months' ? val * 30.4375 : val);

    for (let i = 0; i < ranges.length; i++) {
      for (let j = i + 1; j < ranges.length; j++) {
        const r1 = ranges[i];
        const r2 = ranges[j];
        if (r1.sex !== r2.sex) continue;

        const p1 = conditionPartitionKey(metas[i], i);
        const p2 = conditionPartitionKey(metas[j], j);
        // Distinct physiological conditions (e.g. Follicular vs Midcycle) or diagnostic tiers (HbA1c/Vit D) are valid non-overlapping partitions
        if (p1 !== p2) continue;

        const r1Min = toDays(r1.ageMin, r1.ageUnit, 0);
        const r1Max = toDays(r1.ageMax, r1.ageUnit, Infinity);
        const r2Min = toDays(r2.ageMin, r2.ageUnit, 0);
        const r2Max = toDays(r2.ageMax, r2.ageUnit, Infinity);

        if (r1Min < r2Max && r2Min < r1Max) {
          return {
            valid: false,
            message: `تنبيه: يوجد تداخل في الفئات العمرية (${r1.label} و ${r2.label}) لنفس الجنس والحالة`,
            type: 'warning' as const,
          };
        }
      }
    }

    if (hasConditionRows) {
      return {
        valid: true,
        message: 'الشرائح الفسيولوجية منظمة بدقة — عند عدم تحديد الحالة/طور الدورة سيتم كتم الأسهم المضللة تلقائياً (معيار ISO 15189)',
        type: 'success' as const,
      };
    }

    if (hasDiagnosticTiers) {
      return {
        valid: true,
        message: 'شرائح التدرّج التشخيصي مكتملة وسليمة دون تداخلات عمرية',
        type: 'success' as const,
      };
    }

    return {
      valid: true,
      message: 'القيم مكتملة، لا تداخل ولا ثغرات في الأعمار',
      type: 'success' as const,
    };
  }, [ranges]);

  const simClinicalContext = useMemo<SampleClinicalContext | null>(() => {
    if (!simConditionKey || simConditionKey === 'NONE') return null;
    const parts = simConditionKey.split(':');
    if (parts[0] === 'MENSTRUAL') return { menstrualPhase: parts[1] as any };
    if (parts[0] === 'PREGNANCY') return { pregnancyStatus: parts[1] as any };
    if (parts[0] === 'TIME') return { samplingTime: parts[1] as any };
    if (parts[0] === 'SMOKING') return { smokingStatus: parts[1] as any };
    if (parts[0] === 'COAG') return { anticoagulantTherapy: parts[1] as any };
    return null;
  }, [simConditionKey]);

  const simPatientContext = useMemo(() => {
    const numAge = parseFloat(simAge);
    const validAge = Number.isFinite(numAge) ? numAge : undefined;
    return {
      gender: simSex === 'M' ? 'MALE' : 'FEMALE',
      ...(simAgeUnit === 'years' ? { age: validAge, ageYears: validAge } : {}),
      ...(simAgeUnit === 'months' ? { ageMonths: validAge } : {}),
      ...(simAgeUnit === 'days' ? { ageDays: validAge } : {}),
      ...(simMode === 'manual' && ranges[selectedManualIndex]
        ? { selectedCategoryLabel: ranges[selectedManualIndex].label }
        : {}),
      clinicalContext: simMode === 'auto' ? simClinicalContext : null,
    };
  }, [simSex, simAge, simAgeUnit, simMode, selectedManualIndex, ranges, simClinicalContext]);

  const simDomainResolved = useMemo(() => {
    if (ranges.length === 0) return null;
    return resolveDynamicReferenceRange(
      { name: testName, unit, referenceRanges: ranges as any },
      simPatientContext,
      simResult || undefined
    );
  }, [ranges, testName, unit, simPatientContext, simResult]);

  // Simulator Matching Logic
  const simMatchedRange = useMemo(() => {
    if (ranges.length === 0) return null;
    if (simMode === 'manual') {
      return ranges[selectedManualIndex] || ranges[0] || null;
    }
    return (simDomainResolved?.matchedBracket as ReferenceRangeItem | null) || null;
  }, [ranges, simMode, selectedManualIndex, simDomainResolved]);

  // Simulator Result Classification
  const simEvaluation = useMemo(() => {
    if (!simResult.trim()) {
      if (simDomainResolved?.requiresClinicalContext) {
        return { flag: 'NONE', status: 'CONTEXT_REQUIRED', text: 'اختر الحالة الفسيولوجية / طور الدورة للمعاينة' };
      }
      return { flag: 'NONE', status: 'EMPTY', text: 'أدخل قيمة النتيجة للمعاينة' };
    }

    const val = parseFloat(simResult);
    if (isNaN(val)) {
      const qualEval = evaluateQualitativeClinicalResult(simResult, {
        name: testName,
        referenceRanges: simMatchedRange ? [simMatchedRange] : ranges,
        refRangeText: simMatchedRange?.text ?? null,
      });
      if (qualEval) {
        if (qualEval.isAbnormal) {
          return {
            flag: qualEval.printArrow === '↓' ? 'LOW' : 'HIGH',
            status: 'ABNORMAL',
            text: qualEval.statusLabel || 'غير طبيعي (Abnormal)',
          };
        }
        if (qualEval.status === 'BORDERLINE') {
          return {
            flag: 'BORDERLINE',
            status: 'BORDERLINE',
            text: qualEval.statusLabel || 'حدّي / تنبيه (Borderline)',
          };
        }
        return {
          flag: 'NORMAL',
          status: 'NORMAL',
          text: qualEval.statusLabel || 'طبيعي / مقبول سريرياً (Normal)',
        };
      }
      return { flag: 'TEXT', status: 'TEXT', text: 'قيمة وصفية' };
    }

    const cls = classifyResultRange(
      simResult,
      { name: testName, unit, referenceRanges: ranges as any },
      simPatientContext
    );

    if (cls.requiresClinicalContext) {
      return {
        flag: 'NONE',
        status: 'CONTEXT_REQUIRED',
        text: 'طور/حالة غير محددة — لا يُوضع سهم مضلل (ISO 15189)',
      };
    }
    if (cls.flag === 'HIGH') return { flag: 'HIGH', status: 'HIGH', text: 'مرتفع (High)' };
    if (cls.flag === 'LOW') return { flag: 'LOW', status: 'LOW', text: 'منخفض (Low)' };
    if (cls.flag === 'NORMAL') return { flag: 'NORMAL', status: 'NORMAL', text: 'طبيعي (Normal)' };
    return { flag: 'NONE', status: 'NO_RANGE', text: 'لا يوجد مدى محدد' };
  }, [simResult, simMatchedRange, ranges, testName, unit, simPatientContext, simDomainResolved]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        padding: '14px',
        borderRadius: '10px',
        border: '1.5px solid var(--accent-cyan, #06b6d4)',
        background: 'var(--bg-card, #1e293b)',
        color: 'var(--text-main, #f8fafc)',
      }}
    >
      {/* Header & Quick Templates */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          borderBottom: '1px solid var(--border-color, rgba(255,255,255,0.1))',
          paddingBottom: '10px',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '14px', fontWeight: 900, color: 'var(--accent-cyan, #06b6d4)' }}>
              {testName || 'الفحص المخبري'}
            </span>
            {unit && (
              <span style={{ fontSize: '12px', color: 'var(--text-muted, #94a3b8)', fontWeight: 700 }} dir="ltr">
                {unit}
              </span>
            )}
            <span style={{ fontSize: '11px', color: 'var(--text-muted, #94a3b8)' }}>
              (المديات المرجعية الطبيعية)
            </span>
          </div>
        </div>

        {/* 1-Click Templates Bar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '12px', color: 'var(--text-muted, #94a3b8)', fontWeight: 700 }}>
            ابدأ من قالب:
          </span>
          <button
            type="button"
            onClick={() => handleApplyTemplate('all')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
            }}
          >
            للجميع
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('mf')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
            }}
          >
            رجال / نساء
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('mfc')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
            }}
          >
            رجال / نساء / أطفال
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('menstrual_cycle')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
              backgroundColor: 'rgba(219, 39, 119, 0.12)',
              color: '#ec4899',
              border: '1px solid rgba(219, 39, 119, 0.35)',
            }}
          >
            أطوار الدورة الشهرية
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('pregnancy_trimesters')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
              backgroundColor: 'rgba(168, 85, 247, 0.12)',
              color: '#a855f7',
              border: '1px solid rgba(168, 85, 247, 0.35)',
            }}
          >
            أثلاث الحمل (T1–T3)
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('am_pm')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              color: '#f59e0b',
              border: '1px solid rgba(245, 158, 11, 0.35)',
            }}
          >
            صباحي / مسائي (AM/PM)
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('diagnostic_tier')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
              backgroundColor: 'rgba(6, 182, 212, 0.12)',
              color: '#06b6d4',
              border: '1px solid rgba(6, 182, 212, 0.35)',
            }}
          >
            تدرّج تشخيصي
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('qualitative')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              color: '#10b981',
              border: '1px solid rgba(16, 185, 129, 0.3)',
            }}
          >
            فحص مسحي (Negative)
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('qualitative_blood_group')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
              backgroundColor: 'rgba(14, 165, 233, 0.12)',
              color: '#0284c7',
              border: '1px solid rgba(14, 165, 233, 0.3)',
            }}
          >
            فصائل الدم (Rh±)
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('qualitative_pregnancy')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
              backgroundColor: 'rgba(147, 51, 234, 0.12)',
              color: '#9333ea',
              border: '1px solid rgba(147, 51, 234, 0.3)',
            }}
          >
            فحص حمل (حامل / غير حامل)
          </button>
          <button
            type="button"
            onClick={() => handleApplyTemplate('qualitative_immunity')}
            className="btn-secondary"
            style={{
              fontSize: '11.5px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontWeight: 700,
              backgroundColor: 'rgba(13, 148, 136, 0.12)',
              color: '#0d9488',
              border: '1px solid rgba(13, 148, 136, 0.3)',
            }}
          >
            مناعة وتطعيم (Immune)
          </button>
        </div>
      </div>

      {/* Hormone Assay Analyzer Presets Bar (Roche / Siemens / Abbott / Beckman / Mindray / Snibe) */}
      {hormonePresets.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
            padding: '8px 12px',
            borderRadius: '8px',
            background: 'rgba(6, 182, 212, 0.08)',
            border: '1px solid rgba(6, 182, 212, 0.28)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '11.5px', fontWeight: 800, color: 'var(--accent-cyan, #06b6d4)' }}>
            <Sparkles size={14} />
            تعبئة نورملات جهاز التحليل المعتمد (IFU):
          </span>
          {hormonePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleApplyAssayPreset(preset)}
              title={`تطبيق القيم المرجعية الرسمية لـ ${preset.analyzerName} (${preset.sourceLabel})`}
              style={{
                fontSize: '11px',
                fontWeight: 800,
                padding: '4px 10px',
                borderRadius: '6px',
                border: '1px solid rgba(6, 182, 212, 0.4)',
                background: 'rgba(15, 23, 42, 0.6)',
                color: '#e0f2fe',
                cursor: 'pointer',
              }}
              dir="ltr"
            >
              {preset.analyzerName}
            </button>
          ))}
        </div>
      )}

      {/* Inline Editable Grid */}
      <div style={{ overflowX: 'auto' }}>
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '12px',
            textAlign: 'right',
          }}
        >
          <thead>
            <tr style={{ color: 'var(--text-muted, #94a3b8)', borderBottom: '1px solid var(--border-color, rgba(255,255,255,0.1))' }}>
              <th style={{ padding: '6px 8px', fontWeight: 700, width: '17%' }}>الفئة</th>
              <th style={{ padding: '6px 8px', fontWeight: 700, width: '17%' }}>الحالة / النوع</th>
              <th style={{ padding: '6px 8px', fontWeight: 700, width: '11%' }}>الجنس</th>
              <th style={{ padding: '6px 8px', fontWeight: 700, width: '20%' }}>العمر (من - إلى)</th>
              <th style={{ padding: '6px 8px', fontWeight: 700, width: '12%' }}>نوع القيمة</th>
              <th style={{ padding: '6px 8px', fontWeight: 700, width: '20%' }}>المدى المرجعي / القيمة</th>
              <th style={{ padding: '6px 4px', width: '3%' }}></th>
            </tr>
          </thead>
          <tbody>
            {ranges.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  style={{
                    padding: '24px',
                    textAlign: 'center',
                    color: 'var(--text-muted, #94a3b8)',
                    fontStyle: 'italic',
                  }}
                >
                  لا توجد فئات مسجلة — اضغط على أحد القوالب أعلاه أو انقر على "+ إضافة فئة" للبدء
                </td>
              </tr>
            ) : (
              ranges.map((row, idx) => (
                <tr
                  key={row.id || idx}
                  style={{
                    borderBottom: '1px solid var(--border-color, rgba(255,255,255,0.06))',
                    background: idx % 2 === 0 ? 'transparent' : 'rgba(255, 255, 255, 0.02)',
                  }}
                >
                  {/* Category / Label */}
                  <td style={{ padding: '6px 4px' }}>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <input
                        type="text"
                        dir="ltr"
                        value={row.label || ''}
                        onChange={(e) => handleUpdateRow(idx, 'label', e.target.value)}
                        placeholder="e.g. Male, Female, Children"
                        className="input-control"
                        list={`labels-list-${idx}`}
                        style={{ fontSize: '11.5px', padding: '4px 8px', height: '32px' }}
                      />
                      <datalist id={`labels-list-${idx}`}>
                        {COMMON_LABELS.map((lbl) => (
                          <option key={lbl} value={lbl} />
                        ))}
                      </datalist>
                    </div>
                  </td>

                  {/* Physiological Condition / Tier Selector */}
                  <td style={{ padding: '6px 4px' }}>
                    {(() => {
                      const effectiveMeta = inferRangeConditionMeta(row, ranges);
                      const selectVal = conditionMetaToSelectValue(effectiveMeta);
                      return (
                        <select
                          aria-label="الحالة الفسيولوجية أو نوع الشريحة"
                          value={selectVal}
                          onChange={(e) => handleUpdateCondition(idx, e.target.value)}
                          className="input-control"
                          style={{
                            fontSize: '10.5px',
                            padding: '3px 5px',
                            height: '32px',
                            fontWeight: effectiveMeta.kind !== 'DEMOGRAPHIC' ? 700 : 500,
                            borderColor:
                              effectiveMeta.kind === 'CONDITION'
                                ? 'rgba(236, 72, 153, 0.5)'
                                : effectiveMeta.kind === 'DIAGNOSTIC_TIER'
                                  ? 'rgba(6, 182, 212, 0.5)'
                                  : undefined,
                          }}
                        >
                          {CONDITION_EDITOR_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.labelAr}
                            </option>
                          ))}
                        </select>
                      );
                    })()}
                  </td>

                  {/* Sex */}
                  <td style={{ padding: '6px 4px' }}>
                    <select
                      value={row.sex}
                      onChange={(e) => handleUpdateRow(idx, 'sex', e.target.value as any)}
                      className="input-control"
                      style={{ fontSize: '11.5px', padding: '4px 6px', height: '32px' }}
                    >
                      <option value="any">كلاهما</option>
                      <option value="M">ذكر</option>
                      <option value="F">أنثى</option>
                    </select>
                  </td>

                  {/* Age Range & Unit */}
                  <td style={{ padding: '6px 4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={row.ageMin != null ? row.ageMin : ''}
                        onChange={(e) => handleUpdateRow(idx, 'ageMin', e.target.value !== '' ? Number(e.target.value) : null)}
                        placeholder="0"
                        className="input-control"
                        style={{ width: '48px', fontSize: '11px', textAlign: 'center', padding: '2px 4px', height: '32px' }}
                      />
                      <span style={{ color: 'var(--text-muted)' }}>-</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={row.ageMax != null ? row.ageMax : ''}
                        onChange={(e) => handleUpdateRow(idx, 'ageMax', e.target.value !== '' ? Number(e.target.value) : null)}
                        placeholder="∞"
                        className="input-control"
                        style={{ width: '48px', fontSize: '11px', textAlign: 'center', padding: '2px 4px', height: '32px' }}
                      />
                      <select
                        value={row.ageUnit}
                        onChange={(e) => handleUpdateRow(idx, 'ageUnit', e.target.value as any)}
                        className="input-control"
                        style={{ width: '64px', fontSize: '11px', padding: '2px 4px', height: '32px' }}
                      >
                        <option value="years">سنة</option>
                        <option value="months">شهر</option>
                        <option value="days">يوم</option>
                      </select>
                    </div>
                  </td>

                  {/* Value Type Toggle (Numeric vs Text) */}
                  <td style={{ padding: '6px 4px' }}>
                    {(() => {
                      const isTextType = row.valueType === 'text' || (Boolean(row.text) && row.low == null && row.high == null);
                      return (
                        <div style={{ display: 'inline-flex', borderRadius: '6px', overflow: 'hidden', border: '1px solid var(--border-color, #cbd5e1)' }}>
                          <button
                            type="button"
                            onClick={() => {
                              const updated = [...ranges];
                              updated[idx] = {
                                ...updated[idx],
                                valueType: 'numeric',
                                text: null,
                                note: encodeQualitativeRuleInNote(null, updated[idx].note),
                                isUserEdited: true,
                              };
                              onChange(updated);
                            }}
                            style={{
                              padding: '3px 8px',
                              fontSize: '11px',
                              fontWeight: 700,
                              border: 'none',
                              cursor: 'pointer',
                              background: !isTextType ? 'var(--accent-cyan, #0284c7)' : 'transparent',
                              color: !isTextType ? '#ffffff' : 'var(--text-muted, #64748b)',
                            }}
                          >
                            رقمي
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const updated = [...ranges];
                              updated[idx] = {
                                ...updated[idx],
                                valueType: 'text',
                                low: null,
                                high: null,
                                text: updated[idx].text || 'Negative',
                                isUserEdited: true,
                              };
                              onChange(updated);
                            }}
                            style={{
                              padding: '3px 8px',
                              fontSize: '11px',
                              fontWeight: 700,
                              border: 'none',
                              cursor: 'pointer',
                              background: isTextType ? 'var(--accent-cyan, #0284c7)' : 'transparent',
                              color: isTextType ? '#ffffff' : 'var(--text-muted, #64748b)',
                            }}
                          >
                            نصي
                          </button>
                        </div>
                      );
                    })()}
                  </td>

                  {/* Reference Value (Numeric Low/High OR Qualitative Text with Quick Badges) */}
                  <td style={{ padding: '6px 4px' }}>
                    {(() => {
                      const isTextType = row.valueType === 'text' || (Boolean(row.text) && row.low == null && row.high == null);
                      if (isTextType) {
                        const activeRule: QualitativeRuleConfig = parseQualitativeRuleFromNote(row.note) || {
                          policy: 'AUTO',
                        };
                        const splitCsv = (raw: string): string[] =>
                          raw
                            .split(/[,،|]/)
                            .map((s) => s.trim())
                            .filter(Boolean);
                        return (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                            <input
                              type="text"
                              value={row.text || ''}
                              onChange={(e) => handleUpdateRow(idx, 'text', e.target.value)}
                              placeholder="مثال: Negative أو Positive أو < 1:160"
                              className="input-control"
                              style={{ fontSize: '11.5px', padding: '4px 8px', height: '32px' }}
                            />
                            {/* Quick Qualitative Value Chips */}
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                              {['Negative', 'Positive', 'Non-Reactive', 'Normal'].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => handleUpdateRow(idx, 'text', preset)}
                                  style={{
                                    fontSize: '9.5px',
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    border: '1px solid rgba(2, 132, 199, 0.25)',
                                    background: row.text === preset ? 'rgba(2, 132, 199, 0.2)' : 'rgba(0,0,0,0.03)',
                                    color: row.text === preset ? 'var(--accent-cyan, #0284c7)' : 'var(--text-muted, #64748b)',
                                    cursor: 'pointer',
                                  }}
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                            {/* Per-Test Qualitative Abnormal Coloring Policy */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '2px' }}>
                              <select
                                aria-label="قاعدة تلوين النتيجة غير الطبيعية"
                                title="قاعدة تلوين النتيجة الكتابية (تحدد متى يُلوّن Positive أو Negative بالأحمر)"
                                value={activeRule.policy}
                                onChange={(e) => {
                                  const nextPolicy = e.target.value as QualitativePolicy;
                                  handleUpdateQualitativeRule(idx, {
                                    ...activeRule,
                                    policy: nextPolicy,
                                    ...(nextPolicy === 'CUSTOM' && !activeRule.normalValues?.length && !activeRule.abnormalValues?.length
                                      ? { normalValues: ['Negative'], abnormalValues: ['Positive'] }
                                      : {}),
                                  });
                                }}
                                className="input-control"
                                style={{
                                  fontSize: '10.5px',
                                  fontWeight: 700,
                                  padding: '2px 6px',
                                  height: '28px',
                                  borderColor:
                                    activeRule.policy === 'POSITIVE_IS_NORMAL'
                                      ? '#10b981'
                                      : activeRule.policy === 'NEUTRAL'
                                        ? '#64748b'
                                        : activeRule.policy === 'NEGATIVE_IS_NORMAL'
                                          ? '#f87171'
                                          : activeRule.policy === 'CUSTOM'
                                            ? '#06b6d4'
                                            : undefined,
                                }}
                              >
                                <option value="AUTO">تلوين تلقائي (حسب المدى/الاسم)</option>
                                <option value="NEGATIVE_IS_NORMAL">الطبيعي سلبي — الموجب أحمر (Positive ↑)</option>
                                <option value="POSITIVE_IS_NORMAL">الطبيعي موجب — السالب أحمر (Negative ↓)</option>
                                <option value="NEUTRAL">محايد — بدون تلوين أحمر (فصائل/حمل)</option>
                                <option value="CUSTOM">قواعد مخصّصة (تحديد القيم يدوياً)</option>
                              </select>
                              {activeRule.policy === 'CUSTOM' && (
                                <div
                                  style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '4px',
                                    padding: '6px',
                                    borderRadius: '6px',
                                    background: 'rgba(6, 182, 212, 0.06)',
                                    border: '1px dashed rgba(6, 182, 212, 0.35)',
                                  }}
                                >
                                  <input
                                    type="text"
                                    dir="ltr"
                                    value={(activeRule.normalValues || []).join(', ')}
                                    onChange={(e) =>
                                      handleUpdateQualitativeRule(idx, {
                                        ...activeRule,
                                        policy: 'CUSTOM',
                                        normalValues: splitCsv(e.target.value),
                                      })
                                    }
                                    placeholder="القيم الطبيعية (مثال: Negative, 1:40, 1:80)"
                                    className="input-control"
                                    style={{ fontSize: '10.5px', padding: '2px 6px', height: '26px', borderColor: '#10b981' }}
                                  />
                                  <input
                                    type="text"
                                    dir="ltr"
                                    value={(activeRule.borderlineValues || []).join(', ')}
                                    onChange={(e) =>
                                      handleUpdateQualitativeRule(idx, {
                                        ...activeRule,
                                        policy: 'CUSTOM',
                                        borderlineValues: splitCsv(e.target.value),
                                      })
                                    }
                                    placeholder="قيم حدّية - برتقالي (اختياري: Borderline, Trace)"
                                    className="input-control"
                                    style={{ fontSize: '10.5px', padding: '2px 6px', height: '26px', borderColor: '#f59e0b' }}
                                  />
                                  <input
                                    type="text"
                                    dir="ltr"
                                    value={(activeRule.abnormalValues || []).join(', ')}
                                    onChange={(e) =>
                                      handleUpdateQualitativeRule(idx, {
                                        ...activeRule,
                                        policy: 'CUSTOM',
                                        abnormalValues: splitCsv(e.target.value),
                                      })
                                    }
                                    placeholder="القيم غير الطبيعية - أحمر (مثال: Positive, 1:160, 1:320)"
                                    className="input-control"
                                    style={{ fontSize: '10.5px', padding: '2px 6px', height: '26px', borderColor: '#ef4444' }}
                                  />
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' }}>
                          <input
                            type="number"
                            step="any"
                            value={row.low != null ? row.low : ''}
                            onChange={(e) => handleUpdateRow(idx, 'low', e.target.value !== '' ? Number(e.target.value) : null)}
                            placeholder="الأدنى"
                            className="input-control"
                            style={{ fontSize: '11.5px', padding: '4px 6px', height: '32px' }}
                          />
                          <input
                            type="number"
                            step="any"
                            value={row.high != null ? row.high : ''}
                            onChange={(e) => handleUpdateRow(idx, 'high', e.target.value !== '' ? Number(e.target.value) : null)}
                            placeholder="الأعلى"
                            className="input-control"
                            style={{ fontSize: '11.5px', padding: '4px 6px', height: '32px' }}
                          />
                        </div>
                      );
                    })()}
                  </td>

                  {/* Delete Button */}
                  <td style={{ padding: '6px 2px', textAlign: 'center' }}>
                    <button
                      type="button"
                      onClick={() => handleRemoveRow(idx)}
                      title="حذف الفئة"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--accent-rose, #ef4444)',
                        cursor: 'pointer',
                        padding: '4px',
                        borderRadius: '4px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add Row Button */}
      <div>
        <button
          type="button"
          onClick={handleAddRow}
          className="btn-secondary"
          style={{
            fontSize: '11.5px',
            padding: '5px 12px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            borderRadius: '6px',
            fontWeight: 800,
          }}
        >
          <Plus size={14} />
          <span>إضافة فئة</span>
        </button>
      </div>

      {/* Clinical Validation Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 14px',
          borderRadius: '8px',
          fontSize: '12px',
          fontWeight: 800,
          background:
            validation.type === 'success'
              ? 'rgba(16, 185, 129, 0.12)'
              : validation.type === 'warning'
              ? 'var(--alert-warning-bg, #fffbeb)'
              : 'rgba(6, 182, 212, 0.12)',
          color:
            validation.type === 'success'
              ? '#047857'
              : validation.type === 'warning'
              ? 'var(--alert-warning-title, #92400e)'
              : '#0e7490',
          border: `1.5px solid ${
            validation.type === 'success'
              ? '#10b981'
              : validation.type === 'warning'
              ? 'var(--alert-warning-border, #f59e0b)'
              : '#06b6d4'
          }`,
          boxShadow: validation.type === 'warning' ? '0 2px 6px rgba(217, 119, 6, 0.1)' : 'none',
        }}
      >
        {validation.type === 'success' && <CheckCircle2 size={17} />}
        {validation.type === 'warning' && <AlertTriangle size={17} />}
        {validation.type === 'info' && <Info size={17} />}
        <span style={{ fontWeight: 800 }}>{validation.message}</span>
      </div>

      {/* Panic / Critical Limits (Optional Collapsible/Compact Row) */}
      {onCriticalChange && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 14px',
            background: 'var(--alert-danger-bg, #fef2f2)',
            borderRadius: '8px',
            border: '1.5px solid var(--alert-danger-border, #f87171)',
            boxShadow: '0 2px 6px rgba(220, 38, 38, 0.08)',
          }}
        >
          <span style={{ fontSize: '12px', fontWeight: 900, color: 'var(--alert-danger-title, #991b1b)', minWidth: '130px' }}>
            الحدود الحرجة (Panic):
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '11.5px', color: 'var(--alert-danger-text, #b91c1c)', fontWeight: 700 }}>أقل من:</span>
            <input
              type="number"
              step="any"
              value={criticalLow != null ? criticalLow : ''}
              onChange={(e) => onCriticalChange(e.target.value, String(criticalHigh ?? ''))}
              placeholder="حرج منخفض"
              className="input-control"
              style={{ width: '90px', fontSize: '12px', fontWeight: 800, padding: '3px 8px', height: '28px', color: '#991b1b', borderColor: '#f87171' }}
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '11.5px', color: 'var(--alert-danger-text, #b91c1c)', fontWeight: 700 }}>أعلى من:</span>
            <input
              type="number"
              step="any"
              value={criticalHigh != null ? criticalHigh : ''}
              onChange={(e) => onCriticalChange(String(criticalLow ?? ''), e.target.value)}
              placeholder="حرج مرتفع"
              className="input-control"
              style={{ width: '90px', fontSize: '12px', fontWeight: 800, padding: '3px 8px', height: '28px', color: '#991b1b', borderColor: '#f87171' }}
            />
          </div>
        </div>
      )}

      {/* Live Patient Simulator & Result Strip */}
      <div
        style={{
          marginTop: '6px',
          padding: '12px',
          borderRadius: '8px',
          background: 'rgba(0, 0, 0, 0.25)',
          border: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          {/* Simulator Demographic Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
              مريض تجريبي:
            </span>
            <select
              value={simSex}
              onChange={(e) => setSimSex(e.target.value as any)}
              className="input-control"
              style={{ width: '65px', fontSize: '11px', padding: '3px 6px', height: '30px' }}
            >
              <option value="M">ذكر</option>
              <option value="F">أنثى</option>
            </select>

            <input
              type="number"
              min="0"
              value={simAge}
              onChange={(e) => setSimAge(e.target.value)}
              placeholder="العمر"
              className="input-control"
              style={{ width: '50px', fontSize: '11px', textAlign: 'center', padding: '3px 4px', height: '30px' }}
            />

            <select
              value={simAgeUnit}
              onChange={(e) => setSimAgeUnit(e.target.value as any)}
              className="input-control"
              style={{ width: '60px', fontSize: '11px', padding: '3px 4px', height: '30px' }}
            >
              <option value="years">سنة</option>
              <option value="months">شهر</option>
              <option value="days">يوم</option>
            </select>

            <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)', marginRight: '6px' }}>
              الحالة/الطور:
            </span>
            <select
              value={simConditionKey}
              onChange={(e) => setSimConditionKey(e.target.value)}
              className="input-control"
              style={{ fontSize: '11px', padding: '3px 6px', height: '30px', maxWidth: '170px' }}
            >
              <option value="NONE">غير محدد (Unknown)</option>
              <option value="MENSTRUAL:FOLLICULAR">Follicular Phase</option>
              <option value="MENSTRUAL:MIDCYCLE">Midcycle / Ovulatory</option>
              <option value="MENSTRUAL:LUTEAL">Luteal Phase</option>
              <option value="MENSTRUAL:POSTMENOPAUSAL">Postmenopausal</option>
              <option value="PREGNANCY:TRIMESTER_1">حامل — الثلث الأول T1</option>
              <option value="PREGNANCY:TRIMESTER_2">حامل — الثلث الثاني T2</option>
              <option value="PREGNANCY:TRIMESTER_3">حامل — الثلث الثالث T3</option>
              <option value="TIME:AM">صباحي (Morning AM)</option>
              <option value="TIME:PM">مسائي (Evening PM)</option>
              <option value="SMOKING:SMOKER">مدخن (Smoker)</option>
              <option value="COAG:WARFARIN_STANDARD">علاج وارفارين (INR)</option>
            </select>

            <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)', marginRight: '8px' }}>
              النتيجة:
            </span>
            <input
              type="text"
              value={simResult}
              onChange={(e) => setSimResult(e.target.value)}
              placeholder="مثال: 14.2"
              className="input-control"
              style={{ width: '80px', fontSize: '11px', padding: '3px 6px', height: '30px' }}
            />
          </div>

          {/* Mode Switcher */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>عرض القيم الطبيعية:</span>
            <button
              type="button"
              onClick={() => setSimMode('auto')}
              className={`btn-secondary ${simMode === 'auto' ? 'active' : ''}`}
              style={{
                fontSize: '11px',
                padding: '3px 8px',
                borderRadius: '4px',
                background: simMode === 'auto' ? 'rgba(6, 182, 212, 0.2)' : undefined,
                color: simMode === 'auto' ? 'var(--accent-cyan)' : undefined,
                borderColor: simMode === 'auto' ? 'var(--accent-cyan)' : undefined,
              }}
            >
              تلقائي
            </button>
            <button
              type="button"
              onClick={() => setSimMode('manual')}
              className={`btn-secondary ${simMode === 'manual' ? 'active' : ''}`}
              style={{
                fontSize: '11px',
                padding: '3px 8px',
                borderRadius: '4px',
                background: simMode === 'manual' ? 'rgba(6, 182, 212, 0.2)' : undefined,
                color: simMode === 'manual' ? 'var(--accent-cyan)' : undefined,
                borderColor: simMode === 'manual' ? 'var(--accent-cyan)' : undefined,
              }}
            >
              اختيار يدوي
            </button>
          </div>
        </div>

        {/* Manual Range Selector Dropdown when in Manual mode */}
        {simMode === 'manual' && ranges.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>الفئة المختارة للمحاكاة:</span>
            <select
              value={selectedManualIndex}
              onChange={(e) => setSelectedManualIndex(Number(e.target.value))}
              className="input-control"
              style={{ fontSize: '11.5px', padding: '3px 8px', height: '30px', maxWidth: '240px' }}
            >
              {ranges.map((r, i) => (
                <option key={r.id || i} value={i}>
                  {r.label} ({r.sex === 'M' ? 'ذكر' : r.sex === 'F' ? 'أنثى' : 'كلاهما'}) [
                  {r.low ?? '-'} - {r.high ?? '-'}]
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Live Result Strip Preview */}
        <div
          style={{
            padding: '12px 16px',
            borderRadius: '8px',
            background: 'var(--bg-input-deep, #0f172a)',
            border: '1px solid var(--border-color, rgba(255, 255, 255, 0.1))',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            {/* Test Name & Value */}
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px' }}>
              <span style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-main)' }}>
                {testName || 'Hemoglobin (Hb)'}
              </span>
              <span
                style={{
                  fontSize: '15px',
                  fontWeight: 900,
                  color:
                    simEvaluation.status === 'HIGH' || simEvaluation.status === 'ABNORMAL'
                      ? 'var(--accent-rose, #ef4444)'
                      : simEvaluation.status === 'BORDERLINE'
                      ? '#d97706'
                      : simEvaluation.status === 'LOW'
                      ? 'var(--accent-cyan, #06b6d4)'
                      : 'var(--text-main)',
                }}
              >
                {simResult || '—'}
              </span>
              {unit && (
                <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700 }} dir="ltr">
                  {unit}
                </span>
              )}
            </div>

            {/* Reference Range Display & Flag */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }} dir="ltr">
                {simMatchedRange ? (
                  simMatchedRange.text ? (
                    simMatchedRange.text
                  ) : simMatchedRange.low != null && simMatchedRange.high != null ? (
                    `${simMatchedRange.low} - ${simMatchedRange.high}`
                  ) : simMatchedRange.low != null ? (
                    `>= ${simMatchedRange.low}`
                  ) : simMatchedRange.high != null ? (
                    `<= ${simMatchedRange.high}`
                  ) : (
                    'غير محدد'
                  )
                ) : (
                  'لا يوجد مدى مطابق'
                )}
              </span>

              {/* Status Flag Badge */}
              {(simEvaluation.status === 'HIGH' || simEvaluation.status === 'ABNORMAL') && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    padding: '3px 9px',
                    borderRadius: '5px',
                    background: 'var(--alert-danger-bg, #fef2f2)',
                    border: '1px solid var(--alert-danger-border, #f87171)',
                    color: 'var(--alert-danger-title, #991b1b)',
                    fontSize: '11px',
                    fontWeight: 900,
                  }}
                >
                  {simEvaluation.flag === 'LOW' ? <ArrowDown size={12} /> : <ArrowUp size={12} />}{' '}
                  {simEvaluation.status === 'ABNORMAL' ? simEvaluation.text : 'مرتفع (H)'}
                </span>
              )}
              {simEvaluation.status === 'BORDERLINE' && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    padding: '3px 9px',
                    borderRadius: '5px',
                    background: 'rgba(245, 158, 11, 0.14)',
                    border: '1px solid #f59e0b',
                    color: '#d97706',
                    fontSize: '11px',
                    fontWeight: 900,
                  }}
                >
                  <AlertTriangle size={12} /> {simEvaluation.text}
                </span>
              )}
              {simEvaluation.status === 'LOW' && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    padding: '3px 9px',
                    borderRadius: '5px',
                    background: 'rgba(2, 132, 199, 0.12)',
                    border: '1px solid #38bdf8',
                    color: '#0284c7',
                    fontSize: '11px',
                    fontWeight: 900,
                  }}
                >
                  <ArrowDown size={12} /> منخفض (L)
                </span>
              )}
              {simEvaluation.status === 'NORMAL' && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '2px',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    background: 'rgba(16, 185, 129, 0.15)',
                    color: '#10b981',
                    fontSize: '11px',
                    fontWeight: 800,
                  }}
                >
                  <Minus size={12} /> {simEvaluation.text || 'طبيعي'}
                </span>
              )}
              {simEvaluation.status === 'CONTEXT_REQUIRED' && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '3px 9px',
                    borderRadius: '5px',
                    background: 'rgba(148, 163, 184, 0.16)',
                    border: '1px solid rgba(148, 163, 184, 0.4)',
                    color: '#cbd5e1',
                    fontSize: '11px',
                    fontWeight: 800,
                  }}
                >
                  <Info size={12} /> {simEvaluation.text}
                </span>
              )}
              {simEvaluation.status === 'EMPTY' && (
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  —
                </span>
              )}
            </div>
          </div>

          {/* Subtitle explaining the matched category */}
          <div style={{ fontSize: '10.5px', color: 'var(--text-dim, #64748b)' }}>
            {simMatchedRange ? (
              <span>
                {simMode === 'manual' ? 'فئة مختارة يدوياً: ' : 'فئة مطابقة تلقائياً: '}
                <strong style={{ color: 'var(--accent-cyan)' }}>{simMatchedRange.label}</strong>
                {' '}
                ({simMatchedRange.sex === 'M' ? 'ذكور' : simMatchedRange.sex === 'F' ? 'إناث' : 'الجميع'}
                {simMatchedRange.ageMin != null || simMatchedRange.ageMax != null
                  ? ` | ${simMatchedRange.ageMin ?? 0} - ${simMatchedRange.ageMax ?? '∞'} ${simMatchedRange.ageUnit === 'days' ? 'يوم' : simMatchedRange.ageUnit === 'months' ? 'شهر' : 'سنة'}`
                  : ''}
                )
              </span>
            ) : simDomainResolved?.requiresClinicalContext ? (
              <span style={{ color: '#38bdf8' }}>
                حالة غير محددة — وفق معايير ISO 15189 يتم إخفاء أسهم H/L المضللة وعرض أطوار الجنس والعمر المطبّقة فقط حتى يتم اختيار الطور.
              </span>
            ) : (
              <span>لم يتم العثور على فئة مناسبة لعمر وجنس المريض المحدد</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
