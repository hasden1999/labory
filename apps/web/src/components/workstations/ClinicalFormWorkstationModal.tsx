'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Check,
  Sparkles,
  RotateCcw,
  Activity,
  Microscope,
  Droplets,
  Gem,
  TrendingUp,
  User,
  FileText,
} from 'lucide-react';
import { useLab } from '../LabContext';
import type { SpecializedClinicalFormType } from '../../lib/testClassifier';
import { formatTestDisplayName, toEnglishDigits } from '../../lib/formatters';
import {
  evaluateBloodFilmSection,
  evaluateBodyFluidParameter,
  extractClinicalFieldFlags,
  type ClinicalFieldFlagMap,
} from '../../lib/bodyFluidEvaluation';
import type { HvsSwabPayload } from '../../lib/hvsEvaluation';
import {
  resolveCoagEffectiveRanges,
  resolveOgttEffectiveRanges,
  resolveHvsEffectiveRanges,
  hasSpecializedRangeCustomization,
  type SpecializedFormRangeKey,
} from '../../lib/specializedFormRanges';
import {
  OGTT_PROTOCOLS,
  OGTT_PROTOCOL_LIST,
  URINE_GLUCOSE_OPTIONS,
  URINE_ACETONE_OPTIONS,
  computePediatricGlucoseLoadGrams,
  detectDefaultOgttProtocol,
  evaluateOgttCurve,
  resolveOgttProtocolDefinition,
  type OgttProtocolId,
  type OgttTimepointKey,
} from '../../lib/ogttProtocol';
import {
  normalizeClinicalGender,
  parseSampleClinicalContext,
  type SampleClinicalContext,
} from '@lab-manager/domain';
import SpecializedRangeCustomizerModal, {
  SpecializedRangeTriggerButton,
} from './SpecializedRangeCustomizerModal';
import {
  HvsSwabFormSection,
  DEFAULT_HVS_SWAB,
  PRESET_HVS_SWAB_NORMAL,
} from './HvsSwabFormSection';

export type { SpecializedClinicalFormType, HvsSwabPayload };

export interface ClinicalFormWorkstationModalProps {
  isOpen: boolean;
  formType: SpecializedClinicalFormType;
  patientName?: string;
  patientGender?: string | null;
  patientAge?: number | string | null;
  patientAgeYears?: number | string | null;
  clinicalContext?: SampleClinicalContext | string | null;
  sampleId?: string;
  testCode?: string;
  testName?: string;
  initialJsonValue?: string;
  onSave: (jsonString: string) => void;
  onClose: () => void;
}

export interface BloodFilmPayload {
  _formType: 'BLOOD_FILM';
  rbcMorphology: string;
  wbcMorphology: string;
  plateletsMorphology: string;
  parasites: string;
  impression: string;
  notes?: string;
  _fieldFlags?: ClinicalFieldFlagMap;
}

export interface BodyFluidPayload {
  _formType: 'BODY_FLUID';
  fluidType: string;
  volume: string;
  color: string;
  appearance: string;
  coagulum: string;
  protein: string;
  proteinUnit?: 'mg/dL' | 'g/dL';
  glucose: string;
  ldh: string;
  albumin: string;
  albuminUnit?: 'mg/dL' | 'g/dL';
  globulin: string;
  wbcCount: string;
  neutrophils: string;
  lymphocytes: string;
  rbcCount: string;
  gramStain: string;
  znStain: string;
  notes: string;
  _fieldFlags?: ClinicalFieldFlagMap;
}

export interface StoneAnalysisPayload {
  _formType: 'STONE_ANALYSIS';
  stoneCount: string;
  weight: string;
  size: string;
  color: string;
  surface: string;
  consistency: string;
  calciumOxalate: string;
  uricAcid: string;
  calciumPhosphate: string;
  struvite: string;
  cystine: string;
  ammonium: string;
  carbonate: string;
  primaryType: string;
  notes: string;
}

export interface CoagProfilePayload {
  _formType: 'COAG_PROFILE';
  ptPatient: string;
  ptControl: string;
  isi: string;
  inr: string;
  aptt: string;
  bleedingTime: string;
  clottingTime: string;
  anticoagulantTherapy?: 'NONE' | 'WARFARIN_STANDARD' | 'MECHANICAL_VALVE';
  notes: string;
}

export interface OgttCurvePayload {
  _formType: 'OGTT_CURVE';
  protocol?: OgttProtocolId;
  glucoseLoad?: string;
  patientWeightKg?: string;
  fastingBlood: string;
  fastingUrine: string;
  fastingAcetone?: string;
  hour05Blood: string;
  hour05Urine: string;
  hour05Acetone?: string;
  hour1Blood: string;
  hour1Urine: string;
  hour1Acetone?: string;
  hour15Blood?: string;
  hour15Urine?: string;
  hour15Acetone?: string;
  hour2Blood: string;
  hour2Urine: string;
  hour2Acetone?: string;
  hour25Blood?: string;
  hour25Urine?: string;
  hour25Acetone?: string;
  hour3Blood: string;
  hour3Urine: string;
  hour3Acetone?: string;
  interpretation: string;
  comment?: string;
  notes?: string;
}

function detectDefaultFluidType(testCode?: string, testName?: string): string {
  const combined = `${testCode || ''} ${testName || ''}`.toUpperCase();
  if (combined.includes('PLEURAL') || combined.includes('جنب')) return 'Pleural';
  if (combined.includes('ASCIT') || combined.includes('PERITONEAL') || combined.includes('استسقاء')) return 'Ascitic';
  if (combined.includes('SYNOVIAL') || combined.includes('JOINT') || combined.includes('مفصل')) return 'Synovial';
  return 'CSF';
}

function getBodyFluidUnits(fluidType?: string): { proteinUnit: 'mg/dL' | 'g/dL'; albuminUnit: 'mg/dL' | 'g/dL' } {
  const isCsf = /csf|cerebrospinal/i.test(String(fluidType || ''));
  return isCsf
    ? { proteinUnit: 'mg/dL', albuminUnit: 'mg/dL' }
    : { proteinUnit: 'g/dL', albuminUnit: 'g/dL' };
}

// AUD-39: New/blank specialized clinical forms MUST start empty (presets only via explicit Quick Normal Fill button)
const DEFAULT_BLOOD_FILM: BloodFilmPayload = {
  _formType: 'BLOOD_FILM',
  rbcMorphology: '',
  wbcMorphology: '',
  plateletsMorphology: '',
  parasites: '',
  impression: '',
  notes: '',
};

const PRESET_BLOOD_FILM: BloodFilmPayload = {
  _formType: 'BLOOD_FILM',
  rbcMorphology: 'Normocytic normochromic RBCs',
  wbcMorphology: 'Normal total count & normal differential distribution',
  plateletsMorphology: 'Adequate on smear, normal morphology, no clumps',
  parasites: 'No malaria or blood parasites seen',
  impression: 'Essentially normal peripheral blood film',
  notes: '',
};

function createDefaultBodyFluid(testCode?: string, testName?: string): BodyFluidPayload {
  const fluidType = detectDefaultFluidType(testCode, testName);
  const units = getBodyFluidUnits(fluidType);
  return {
    _formType: 'BODY_FLUID',
    fluidType,
    volume: '',
    color: '',
    appearance: '',
    coagulum: '',
    protein: '',
    proteinUnit: units.proteinUnit,
    glucose: '',
    ldh: '',
    albumin: '',
    albuminUnit: units.albuminUnit,
    globulin: '',
    wbcCount: '',
    neutrophils: '',
    lymphocytes: '',
    rbcCount: '',
    gramStain: '',
    znStain: '',
    notes: '',
  };
}

const DEFAULT_STONE: StoneAnalysisPayload = {
  _formType: 'STONE_ANALYSIS',
  stoneCount: '',
  weight: '',
  size: '',
  color: '',
  surface: '',
  consistency: '',
  calciumOxalate: '',
  uricAcid: '',
  calciumPhosphate: '',
  struvite: '',
  cystine: '',
  ammonium: '',
  carbonate: '',
  primaryType: '',
  notes: '',
};

const PRESET_STONE: StoneAnalysisPayload = {
  _formType: 'STONE_ANALYSIS',
  stoneCount: '1',
  weight: '120 mg',
  size: '5 x 4 mm',
  color: 'Brown',
  surface: 'Rough',
  consistency: 'Hard',
  calciumOxalate: '80%',
  uricAcid: '0%',
  calciumPhosphate: '20%',
  struvite: '0%',
  cystine: 'Negative',
  ammonium: 'Negative',
  carbonate: 'Negative',
  primaryType: 'Calcium Oxalate Stone',
  notes: '',
};

const DEFAULT_COAG: CoagProfilePayload = {
  _formType: 'COAG_PROFILE',
  ptPatient: '',
  ptControl: '',
  isi: '',
  inr: '',
  aptt: '',
  bleedingTime: '',
  clottingTime: '',
  anticoagulantTherapy: 'NONE',
  notes: '',
};

const DEFAULT_OGTT: OgttCurvePayload = {
  _formType: 'OGTT_CURVE',
  protocol: 'STANDARD_75G',
  glucoseLoad: '75 g',
  patientWeightKg: '',
  fastingBlood: '',
  fastingUrine: 'No Sample',
  fastingAcetone: 'No Sample',
  hour05Blood: '',
  hour05Urine: 'No Sample',
  hour05Acetone: 'No Sample',
  hour1Blood: '',
  hour1Urine: 'No Sample',
  hour1Acetone: 'No Sample',
  hour15Blood: '',
  hour15Urine: 'No Sample',
  hour15Acetone: 'No Sample',
  hour2Blood: '',
  hour2Urine: 'No Sample',
  hour2Acetone: 'No Sample',
  hour25Blood: '',
  hour25Urine: 'No Sample',
  hour25Acetone: 'No Sample',
  hour3Blood: '',
  hour3Urine: 'No Sample',
  hour3Acetone: 'No Sample',
  interpretation: '',
  comment: '',
  notes: '',
};

const BLOOD_FILM_CHIPS = {
  rbc: [
    'Normocytic normochromic RBCs',
    'Microcytic hypochromic RBCs',
    'Anisopoikilocytosis',
    'Target cells & Tear drop cells seen',
    'Polychromasia noted',
  ],
  wbc: [
    'Normal total count & normal differential distribution',
    'Neutrophilic leukocytosis with toxic granulation',
    'Relative lymphocytosis with reactive lymphocytes',
    'Left shift noted',
  ],
  platelets: [
    'Adequate on smear, normal morphology, no clumps',
    'Mild thrombocytopenia',
    'Marked thrombocytosis',
    'Giant platelets seen',
  ],
  parasites: [
    'No malaria or blood parasites seen',
    'Ring stages of Plasmodium vivax seen',
    'Ring stages of Plasmodium falciparum seen',
  ],
  impression: [
    'Essentially normal peripheral blood film',
    'Picture suggestive of Iron Deficiency Anemia',
    'Picture suggestive of Thalassemia Trait',
    'Picture suggestive of Acute Bacterial Infection',
  ],
};

const FORM_META: Record<
  SpecializedClinicalFormType,
  {
    titleAr: string;
    titleEn: string;
    badge: string;
    gradient: string;
    accentColor: string;
    quickFillLabel: string;
  }
> = {
  BLOOD_FILM: {
    titleAr: 'فحص مسحة الدم المحيطية (Blood Film Morphology)',
    titleEn: 'Peripheral Blood Smear & Differential Morphology Workstation',
    badge: 'Hematology Morphology',
    gradient: 'linear-gradient(135deg, #be123c 0%, #9f1239 55%, #0f172a 100%)',
    accentColor: '#e11d48',
    quickFillLabel: 'تعبئة طبيعية سريعة (Quick Normal Fill)',
  },
  BODY_FLUID: {
    titleAr: 'تحليل سوائل الجسم الشامل (Body Fluid Analysis)',
    titleEn: 'CSF / Pleural / Ascitic / Synovial Fluid Workstation',
    badge: 'Clinical Pathology & Cytology',
    gradient: 'linear-gradient(135deg, #0e7490 0%, #115e59 55%, #0f172a 100%)',
    accentColor: '#0284c7',
    quickFillLabel: 'تعبئة طبيعية سريعة (Quick Normal Fill)',
  },
  STONE_ANALYSIS: {
    titleAr: 'تحليل حصى الكلى والمسالك البولية (Stone Analysis)',
    titleEn: 'Renal & Urinary Calculi Physical & Chemical Composition',
    badge: 'Urolithiasis Biochemistry',
    gradient: 'linear-gradient(135deg, #b45309 0%, #9a3412 55%, #0f172a 100%)',
    accentColor: '#d97706',
    quickFillLabel: 'تعبئة نموذجية (Quick Fill)',
  },
  COAG_PROFILE: {
    titleAr: 'ملف تخثر الدم الشامل (Coagulation Profile)',
    titleEn: 'PT, Auto-INR, aPTT, Bleeding Time & Clotting Time Workstation',
    badge: 'Hemostasis & Coagulation',
    gradient: 'linear-gradient(135deg, #4338ca 0%, #1e40af 55%, #0f172a 100%)',
    accentColor: '#4f46e5',
    quickFillLabel: 'تعبئة طبيعية سريعة (Quick Normal Fill)',
  },
  OGTT_CURVE: {
    titleAr: 'منحنى تحمل السكر الفموي (OGTT Curve)',
    titleEn: 'Multi-Point Oral Glucose Tolerance Blood & Urine Curve',
    badge: 'Endocrinology & Diabetes',
    gradient: 'linear-gradient(135deg, #047857 0%, #115e59 55%, #0f172a 100%)',
    accentColor: '#059669',
    quickFillLabel: 'تعبئة منحنى طبيعي (Quick Normal Curve)',
  },
  HVS_SWAB: {
    titleAr: 'فحص المسحة المهبلية المباشر (H.V.Swab)',
    titleEn: 'High Vaginal Swab — Macroscopic, Wet Mount (H.P.F) & Gram Stain',
    badge: 'Vaginal Microbiology',
    gradient: 'linear-gradient(135deg, #9d174d 0%, #be185d 55%, #0f172a 100%)',
    accentColor: '#be185d',
    quickFillLabel: 'تعبئة طبيعية سريعة (Quick Normal Fill)',
  },
};

const cardStyle: React.CSSProperties = {
  background: 'var(--bg-card-subtle, #f8fafc)',
  border: '1px solid var(--border-color, #e2e8f0)',
  borderRadius: '12px',
  padding: '16px',
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
};

const sectionTitleStyle = (color: string): React.CSSProperties => ({
  fontSize: '13.5px',
  fontWeight: 800,
  color,
  borderBottom: '1px solid var(--border-color, #e2e8f0)',
  paddingBottom: '8px',
  margin: 0,
});

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '12px',
  fontWeight: 700,
  color: 'var(--text-main, #334155)',
  marginBottom: '6px',
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  height: '38px',
  padding: '0 10px',
  fontSize: '13px',
  fontWeight: 600,
  borderRadius: '8px',
  border: '1px solid var(--border-color, #cbd5e1)',
  background: 'var(--bg-input, #ffffff)',
  color: 'var(--text-main, #0f172a)',
  outline: 'none',
  boxSizing: 'border-box',
};

export function ClinicalFormWorkstationModal({
  isOpen,
  formType,
  patientName,
  patientGender,
  patientAge: rawPatientAge,
  patientAgeYears,
  clinicalContext,
  sampleId,
  testCode,
  testName,
  initialJsonValue,
  onSave,
  onClose,
}: ClinicalFormWorkstationModalProps) {
  const patientAge = patientAgeYears ?? rawPatientAge ?? null;
  const parsedClinicalCtx = useMemo(() => parseSampleClinicalContext(clinicalContext), [clinicalContext]);
  const isPregnantContext = Boolean(
    parsedClinicalCtx &&
      ((parsedClinicalCtx.pregnancyStatus && parsedClinicalCtx.pregnancyStatus !== 'NON_PREGNANT') ||
        parsedClinicalCtx.gestationalWeeks != null)
  );
  const { labProfile } = useLab();
  const [showRangeCustomizer, setShowRangeCustomizer] = useState(false);
  const [bloodFilm, setBloodFilm] = useState<BloodFilmPayload>({ ...DEFAULT_BLOOD_FILM });
  const [bodyFluid, setBodyFluid] = useState<BodyFluidPayload>(() => createDefaultBodyFluid(testCode, testName));
  const [stone, setStone] = useState<StoneAnalysisPayload>({ ...DEFAULT_STONE });
  const [coag, setCoag] = useState<CoagProfilePayload>({ ...DEFAULT_COAG });
  const [ogtt, setOgtt] = useState<OgttCurvePayload>({ ...DEFAULT_OGTT });
  const [hvsSwab, setHvsSwab] = useState<HvsSwabPayload>({ ...DEFAULT_HVS_SWAB });

  const customizerFormKey: SpecializedFormRangeKey | null =
    formType === 'COAG_PROFILE'
      ? 'coag'
      : formType === 'OGTT_CURVE'
        ? 'ogtt'
        : formType === 'HVS_SWAB'
          ? 'hvs'
          : null;

  const coagRefMap = useMemo(() => {
    const items = resolveCoagEffectiveRanges(labProfile, coag.ptControl || '12.0');
    return Object.fromEntries(items.map((item) => [item.key, item]));
  }, [labProfile, coag.ptControl]);

  const ogttRefMap = useMemo(() => {
    const items = resolveOgttEffectiveRanges(labProfile);
    return Object.fromEntries(items.map((item) => [item.key, item]));
  }, [labProfile]);

  const hvsIdealRanges = useMemo(() => resolveHvsEffectiveRanges(labProfile), [labProfile]);

  // Load initial JSON value (or reset defaults) when modal opens
  useEffect(() => {
    if (!isOpen) return;

    const detectedFluid = detectDefaultFluidType(testCode, testName);
    if (!initialJsonValue || !initialJsonValue.trim()) {
      if (formType === 'BLOOD_FILM') setBloodFilm({ ...DEFAULT_BLOOD_FILM });
      else if (formType === 'BODY_FLUID') setBodyFluid(createDefaultBodyFluid(testCode, testName));
      else if (formType === 'STONE_ANALYSIS') setStone({ ...DEFAULT_STONE });
      else if (formType === 'COAG_PROFILE') {
        setCoag({
          ...DEFAULT_COAG,
          anticoagulantTherapy: parsedClinicalCtx?.anticoagulantTherapy || 'NONE',
        });
      }
      else if (formType === 'OGTT_CURVE') {
        const autoProto = detectDefaultOgttProtocol({
          testCode,
          testName,
          patientGender,
          patientAgeYears: patientAge != null ? parseFloat(String(patientAge)) : null,
          isPregnantContext,
        });
        const protoDef = OGTT_PROTOCOLS[autoProto];
        setOgtt({
          ...DEFAULT_OGTT,
          protocol: autoProto,
          glucoseLoad: protoDef.defaultLoad,
          comment: protoDef.diagnosticRuleEn,
        });
      }
      else if (formType === 'HVS_SWAB') setHvsSwab({ ...DEFAULT_HVS_SWAB });
      return;
    }

    try {
      const parsed = JSON.parse(initialJsonValue);
      if (!parsed || typeof parsed !== 'object') return;

      if (formType === 'BLOOD_FILM') {
        setBloodFilm({ ...DEFAULT_BLOOD_FILM, ...parsed, _formType: 'BLOOD_FILM' });
      } else if (formType === 'BODY_FLUID') {
        const effectiveFluidType = parsed.fluidType || detectedFluid;
        const units = getBodyFluidUnits(effectiveFluidType);
        setBodyFluid({
          ...createDefaultBodyFluid(testCode, testName),
          fluidType: effectiveFluidType,
          ...parsed,
          proteinUnit: parsed.proteinUnit || units.proteinUnit,
          albuminUnit: parsed.albuminUnit || units.albuminUnit,
          _formType: 'BODY_FLUID',
        });
      } else if (formType === 'STONE_ANALYSIS') {
        setStone({ ...DEFAULT_STONE, ...parsed, _formType: 'STONE_ANALYSIS' });
      } else if (formType === 'COAG_PROFILE') {
        setCoag({ ...DEFAULT_COAG, ...parsed, _formType: 'COAG_PROFILE' });
      } else if (formType === 'OGTT_CURVE') {
        const fallbackProto = detectDefaultOgttProtocol({
          testCode,
          testName,
          patientGender,
          patientAgeYears: patientAge != null ? parseFloat(String(patientAge)) : null,
          isPregnantContext,
        });
        const proto: OgttProtocolId =
          parsed.protocol && Object.prototype.hasOwnProperty.call(OGTT_PROTOCOLS, parsed.protocol)
            ? parsed.protocol
            : fallbackProto;
        const normalizeDip = (v: any) => (v && String(v).trim() !== '' ? String(v) : 'No Sample');
        setOgtt({
          ...DEFAULT_OGTT,
          ...parsed,
          protocol: proto,
          glucoseLoad: parsed.glucoseLoad || OGTT_PROTOCOLS[proto].defaultLoad,
          fastingUrine: normalizeDip(parsed.fastingUrine),
          hour05Urine: normalizeDip(parsed.hour05Urine),
          hour1Urine: normalizeDip(parsed.hour1Urine),
          hour15Urine: normalizeDip(parsed.hour15Urine),
          hour2Urine: normalizeDip(parsed.hour2Urine),
          hour25Urine: normalizeDip(parsed.hour25Urine),
          hour3Urine: normalizeDip(parsed.hour3Urine),
          fastingAcetone: normalizeDip(parsed.fastingAcetone),
          hour05Acetone: normalizeDip(parsed.hour05Acetone),
          hour1Acetone: normalizeDip(parsed.hour1Acetone),
          hour15Acetone: normalizeDip(parsed.hour15Acetone),
          hour2Acetone: normalizeDip(parsed.hour2Acetone),
          hour25Acetone: normalizeDip(parsed.hour25Acetone),
          hour3Acetone: normalizeDip(parsed.hour3Acetone),
          comment: parsed.comment ?? parsed.notes ?? '',
          _formType: 'OGTT_CURVE',
        });
      } else if (formType === 'HVS_SWAB') {
        setHvsSwab({ ...DEFAULT_HVS_SWAB, ...parsed, _formType: 'HVS_SWAB' });
      }
    } catch {
      // Ignore malformed or plain-text legacy value
    }
  }, [isOpen, formType, initialJsonValue, testCode, testName, patientGender, patientAge, isPregnantContext, parsedClinicalCtx?.anticoagulantTherapy]);

  // Dynamic INR calculation whenever ptPatient, ptControl, or isi changes (AUD-126: clear stale INR when inputs cleared)
  useEffect(() => {
    const ptP = parseFloat(toEnglishDigits(coag.ptPatient));
    const ptC = parseFloat(toEnglishDigits(coag.ptControl));
    const isiVal = parseFloat(toEnglishDigits(coag.isi));
    if (!isNaN(ptP) && ptP > 0 && !isNaN(ptC) && ptC > 0 && !isNaN(isiVal) && isiVal > 0) {
      const computedInr = Math.pow(ptP / ptC, isiVal).toFixed(2);
      setCoag((prev) => (prev.inr === computedInr ? prev : { ...prev, inr: computedInr }));
    } else if (!coag.ptPatient.trim() || !coag.ptControl.trim() || !coag.isi.trim()) {
      setCoag((prev) => (prev.inr === '' ? prev : { ...prev, inr: '' }));
    }
  }, [coag.ptPatient, coag.ptControl, coag.isi]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const meta = FORM_META[formType];

  const handleQuickNormalFill = () => {
    if (formType === 'BLOOD_FILM') {
      setBloodFilm({ ...PRESET_BLOOD_FILM });
    } else if (formType === 'BODY_FLUID') {
      const ft = bodyFluid.fluidType || detectDefaultFluidType(testCode, testName);
      const units = getBodyFluidUnits(ft);
      setBodyFluid({
        _formType: 'BODY_FLUID',
        fluidType: ft,
        volume: ft === 'CSF' ? '3 mL' : '15 mL',
        color: ft === 'CSF' ? 'Colorless' : 'Straw',
        appearance: 'Clear',
        coagulum: 'Absent',
        protein: ft === 'CSF' ? '28' : '2.1',
        proteinUnit: units.proteinUnit,
        glucose: ft === 'CSF' ? '58' : '85',
        ldh: ft === 'CSF' ? '18' : '95',
        albumin: ft === 'CSF' ? '15' : '1.4',
        albuminUnit: units.albuminUnit,
        globulin: 'Negative',
        wbcCount: '2',
        neutrophils: '0',
        lymphocytes: '100',
        rbcCount: '0',
        gramStain: 'No organisms seen',
        znStain: 'No AFB seen',
        notes: '',
      });
    } else if (formType === 'STONE_ANALYSIS') {
      setStone({ ...PRESET_STONE });
    } else if (formType === 'COAG_PROFILE') {
      const ptP = '12.4';
      const ptC = '12.0';
      const isiVal = '1.1';
      const inrVal = Math.pow(Number(ptP) / Number(ptC), Number(isiVal)).toFixed(2);
      setCoag({
        _formType: 'COAG_PROFILE',
        ptPatient: ptP,
        ptControl: ptC,
        isi: isiVal,
        inr: inrVal,
        aptt: '29.5',
        bleedingTime: '3.0',
        clottingTime: '6.5',
        notes: '',
      });
    } else if (formType === 'OGTT_CURVE') {
      const activeProto: OgttProtocolId = ogtt.protocol || 'STANDARD_75G';
      const protoDef = OGTT_PROTOCOLS[activeProto];
      if (activeProto === 'PREGNANCY_50G_GCT') {
        setOgtt({
          ...DEFAULT_OGTT,
          protocol: activeProto,
          glucoseLoad: '50 g',
          hour1Blood: '118',
          hour1Urine: 'Negative',
          hour1Acetone: 'Negative',
          interpretation: 'Normal 50g Glucose Challenge Screening Test (< 140 mg/dL)',
          comment: protoDef.diagnosticRuleEn,
        });
      } else if (activeProto === 'PREGNANCY_75G_IADPSG') {
        setOgtt({
          ...DEFAULT_OGTT,
          protocol: activeProto,
          glucoseLoad: '75 g',
          fastingBlood: '84',
          fastingUrine: 'Negative',
          fastingAcetone: 'Negative',
          hour1Blood: '142',
          hour1Urine: 'Negative',
          hour1Acetone: 'Negative',
          hour2Blood: '118',
          hour2Urine: 'Negative',
          hour2Acetone: 'Negative',
          interpretation: 'Normal Pregnancy Glucose Tolerance (IADPSG Criteria)',
          comment: protoDef.diagnosticRuleEn,
        });
      } else if (activeProto === 'PREGNANCY_100G_CC' || activeProto === 'PREGNANCY_100G_NDDG') {
        setOgtt({
          ...DEFAULT_OGTT,
          protocol: activeProto,
          glucoseLoad: '100 g',
          fastingBlood: '85',
          fastingUrine: 'Negative',
          fastingAcetone: 'Negative',
          hour1Blood: '148',
          hour1Urine: 'Negative',
          hour1Acetone: 'Negative',
          hour2Blood: '124',
          hour2Urine: 'Negative',
          hour2Acetone: 'Negative',
          hour3Blood: '102',
          hour3Urine: 'Negative',
          hour3Acetone: 'Negative',
          interpretation: 'Normal 100g Pregnancy Glucose Tolerance Curve',
          comment: protoDef.diagnosticRuleEn,
        });
      } else {
        setOgtt({
          ...DEFAULT_OGTT,
          protocol: activeProto,
          glucoseLoad: ogtt.glucoseLoad || protoDef.defaultLoad,
          fastingBlood: '86',
          fastingUrine: 'Negative',
          fastingAcetone: 'Negative',
          hour05Blood: '130',
          hour05Urine: 'Negative',
          hour05Acetone: 'Negative',
          hour1Blood: '145',
          hour1Urine: 'Negative',
          hour1Acetone: 'Negative',
          hour15Blood: '126',
          hour15Urine: 'Negative',
          hour15Acetone: 'Negative',
          hour2Blood: '108',
          hour2Urine: 'Negative',
          hour2Acetone: 'Negative',
          hour25Blood: '94',
          hour25Urine: 'Negative',
          hour25Acetone: 'Negative',
          hour3Blood: '84',
          hour3Urine: 'Negative',
          hour3Acetone: 'Negative',
          interpretation: 'Normal Glucose Tolerance Curve',
          comment: protoDef.diagnosticRuleEn,
        });
      }
    } else if (formType === 'HVS_SWAB') {
      setHvsSwab({ ...PRESET_HVS_SWAB_NORMAL });
    }
  };

  const handleSave = () => {
    if (formType === 'BLOOD_FILM') {
      onSave(JSON.stringify({ ...bloodFilm, _formType: 'BLOOD_FILM' }));
    } else if (formType === 'BODY_FLUID') {
      const units = getBodyFluidUnits(bodyFluid.fluidType);
      onSave(
        JSON.stringify({
          ...bodyFluid,
          proteinUnit: bodyFluid.proteinUnit || units.proteinUnit,
          albuminUnit: bodyFluid.albuminUnit || units.albuminUnit,
          _formType: 'BODY_FLUID',
        })
      );
    } else if (formType === 'STONE_ANALYSIS') {
      onSave(JSON.stringify({ ...stone, _formType: 'STONE_ANALYSIS' }));
    } else if (formType === 'COAG_PROFILE') {
      onSave(JSON.stringify({ ...coag, _formType: 'COAG_PROFILE' }));
    } else if (formType === 'OGTT_CURVE') {
      const effectiveInterp =
        ogtt.interpretation && ogtt.interpretation.trim() !== ''
          ? ogtt.interpretation.trim()
          : ogttEvaluation.suggestedInterpretation;
      const effectiveComment =
        ogtt.comment !== undefined ? ogtt.comment : (ogtt.notes ?? '');
      onSave(
        JSON.stringify({
          ...ogtt,
          interpretation: effectiveInterp,
          comment: effectiveComment,
          notes: effectiveComment,
          _formType: 'OGTT_CURVE',
        })
      );
    } else if (formType === 'HVS_SWAB') {
      onSave(JSON.stringify({ ...hvsSwab, _formType: 'HVS_SWAB' }));
    }
    onClose();
  };

  // Coagulation live abnormal status for visual highlight (driven by lab-customizable Coagulation ranges)
  const ptVal = parseFloat(toEnglishDigits(coag.ptPatient));
  const inrValNum = parseFloat(toEnglishDigits(coag.inr));
  const apttVal = parseFloat(toEnglishDigits(coag.aptt));
  const ptRef = coagRefMap.pt;
  const baseInrRef = coagRefMap.inr;
  const inrRef =
    coag.anticoagulantTherapy === 'WARFARIN_STANDARD'
      ? { ...baseInrRef, low: 2.0, high: 3.0, ref: '2.0 - 3.0 (Warfarin Target)' }
      : coag.anticoagulantTherapy === 'MECHANICAL_VALVE'
        ? { ...baseInrRef, low: 2.5, high: 3.5, ref: '2.5 - 3.5 (Mechanical Valve)' }
        : baseInrRef;
  const apttRef = coagRefMap.aptt;
  const btRef = coagRefMap.bleedingTime;
  const ctRef = coagRefMap.clottingTime;
  const isPtAbnormal =
    !isNaN(ptVal) &&
    ((ptRef?.low !== null && ptRef?.low !== undefined && ptVal < ptRef.low) ||
      (ptRef?.high !== null && ptRef?.high !== undefined && ptVal > ptRef.high));
  const isInrAbnormal =
    !isNaN(inrValNum) &&
    ((inrRef?.low !== null && inrRef?.low !== undefined && inrValNum < inrRef.low) ||
      (inrRef?.high !== null && inrRef?.high !== undefined && inrValNum > inrRef.high));
  const isApttAbnormal =
    !isNaN(apttVal) &&
    ((apttRef?.low !== null && apttRef?.low !== undefined && apttVal < apttRef.low) ||
      (apttRef?.high !== null && apttRef?.high !== undefined && apttVal > apttRef.high));

  // OGTT live protocol & evaluation
  const isMalePatient = normalizeClinicalGender(patientGender) === 'MALE';
  const hasCustomOgttOverrides = hasSpecializedRangeCustomization(labProfile, 'ogtt');
  const activeOgttProtocolDef = resolveOgttProtocolDefinition(
    ogtt.protocol || 'STANDARD_75G',
    resolveOgttEffectiveRanges(labProfile),
    hasCustomOgttOverrides
  );
  const ogttReadingsMap: Record<
    OgttTimepointKey,
    { blood?: string; urineGlucose?: string; urineAcetone?: string }
  > = {
    '0': { blood: ogtt.fastingBlood, urineGlucose: ogtt.fastingUrine, urineAcetone: ogtt.fastingAcetone },
    '30': { blood: ogtt.hour05Blood, urineGlucose: ogtt.hour05Urine, urineAcetone: ogtt.hour05Acetone },
    '60': { blood: ogtt.hour1Blood, urineGlucose: ogtt.hour1Urine, urineAcetone: ogtt.hour1Acetone },
    '90': { blood: ogtt.hour15Blood, urineGlucose: ogtt.hour15Urine, urineAcetone: ogtt.hour15Acetone },
    '120': { blood: ogtt.hour2Blood, urineGlucose: ogtt.hour2Urine, urineAcetone: ogtt.hour2Acetone },
    '150': { blood: ogtt.hour25Blood, urineGlucose: ogtt.hour25Urine, urineAcetone: ogtt.hour25Acetone },
    '180': { blood: ogtt.hour3Blood, urineGlucose: ogtt.hour3Urine, urineAcetone: ogtt.hour3Acetone },
  };
  const ogttEvaluation = evaluateOgttCurve(activeOgttProtocolDef, ogttReadingsMap, patientGender);
  const formatCoagHint = (item?: { low: number | null; high: number | null; ref: string }) => {
    if (!item) return '';
    if (item.low !== null && item.high !== null) return `[${item.low} - ${item.high}]`;
    return `[${item.ref}]`;
  };

  // Body Fluid & Blood Film unified live clinical evaluation + per-field manual flag toggle
  const bodyFluidFlags = extractClinicalFieldFlags(bodyFluid);
  const bloodFilmFlags = extractClinicalFieldFlags(bloodFilm);
  const bfEvalContext = {
    fluidType: bodyFluid.fluidType,
    proteinUnit: bodyFluid.proteinUnit || getBodyFluidUnits(bodyFluid.fluidType).proteinUnit,
    fieldFlags: bodyFluidFlags,
  };
  const cycleBodyFluidFlag = (fieldKey: string) => {
    setBodyFluid((prev) => {
      const nextFlags: ClinicalFieldFlagMap = { ...(prev._fieldFlags || {}) };
      const curr = nextFlags[fieldKey];
      if (!curr) nextFlags[fieldKey] = 'ABNORMAL';
      else if (curr === 'ABNORMAL') nextFlags[fieldKey] = 'NORMAL';
      else delete nextFlags[fieldKey];
      return { ...prev, _fieldFlags: nextFlags };
    });
  };
  const cycleBloodFilmFlag = (fieldKey: string) => {
    setBloodFilm((prev) => {
      const nextFlags: ClinicalFieldFlagMap = { ...(prev._fieldFlags || {}) };
      const curr = nextFlags[fieldKey];
      if (!curr) nextFlags[fieldKey] = 'ABNORMAL';
      else if (curr === 'ABNORMAL') nextFlags[fieldKey] = 'NORMAL';
      else delete nextFlags[fieldKey];
      return { ...prev, _fieldFlags: nextFlags };
    });
  };
  const getBodyFluidInputStyle = (fieldKey: string, val: string): React.CSSProperties => {
    const ev = evaluateBodyFluidParameter(fieldKey, val, bfEvalContext);
    if (!ev.isAbnormal) return inputStyle;
    return {
      ...inputStyle,
      color: ev.color,
      borderColor: ev.color,
      fontWeight: 800,
    };
  };
  const renderFieldFlagBtn = (
    override: 'ABNORMAL' | 'NORMAL' | undefined,
    onClick: () => void
  ) => (
    <button
      type="button"
      onClick={onClick}
      title={
        override === 'ABNORMAL'
          ? 'تجاوز يدوي: غير طبيعي (أحمر) — انقر للتحويل إلى طبيعي'
          : override === 'NORMAL'
            ? 'تجاوز يدوي: طبيعي — انقر للعودة للتلقائي'
            : 'تغيير تلوين هذا الحقل يدوياً (تلقائي ← أحمر ← طبيعي)'
      }
      style={{
        border: '1px solid ' + (override === 'ABNORMAL' ? '#ef4444' : override === 'NORMAL' ? '#10b981' : 'transparent'),
        background: override === 'ABNORMAL' ? 'rgba(220,38,38,0.12)' : override === 'NORMAL' ? 'rgba(16,185,129,0.12)' : 'transparent',
        color: override === 'ABNORMAL' ? '#dc2626' : override === 'NORMAL' ? '#10b981' : 'var(--text-muted, #94a3b8)',
        borderRadius: '4px',
        padding: '0 4px',
        fontSize: '10px',
        fontWeight: 800,
        cursor: 'pointer',
        lineHeight: '16px',
        opacity: override ? 1 : 0.6,
      }}
    >
      {override === 'ABNORMAL' ? '⚑ أحمر' : override === 'NORMAL' ? '● طبيعي' : '⚐'}
    </button>
  );

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 99999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(15, 23, 42, 0.75)',
        backdropFilter: 'blur(6px)',
        padding: '16px',
        overflowY: 'auto',
      }}
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: '940px',
          maxHeight: '92vh',
          background: 'var(--bg-card, #ffffff)',
          color: 'var(--text-main, #0f172a)',
          borderRadius: '16px',
          border: '1px solid var(--border-color, #e2e8f0)',
          boxShadow: '0 25px 60px -12px rgba(15, 23, 42, 0.45)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          fontFamily: 'inherit',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            padding: '16px 22px',
            background: meta.gradient,
            color: '#ffffff',
            borderBottom: '1px solid rgba(255, 255, 255, 0.12)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '12px',
                background: 'rgba(255, 255, 255, 0.14)',
                border: '1px solid rgba(255, 255, 255, 0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {formType === 'BLOOD_FILM' && <Microscope size={20} color="#fecdd3" />}
              {formType === 'BODY_FLUID' && <Droplets size={20} color="#a5f3fc" />}
              {formType === 'STONE_ANALYSIS' && <Gem size={20} color="#fde68a" />}
              {formType === 'COAG_PROFILE' && <Activity size={20} color="#c7d2fe" />}
              {formType === 'OGTT_CURVE' && <TrendingUp size={20} color="#a7f3d0" />}
              {formType === 'HVS_SWAB' && <Microscope size={20} color="#fbcfe8" />}
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#ffffff' }}>
                  {meta.titleAr}
                </h2>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    background: 'rgba(255, 255, 255, 0.18)',
                    color: '#ffffff',
                    padding: '2px 10px',
                    borderRadius: '999px',
                    border: '1px solid rgba(255, 255, 255, 0.24)',
                  }}
                >
                  {meta.badge}
                </span>
              </div>
              <p style={{ margin: '3px 0 0 0', fontSize: '12px', color: 'rgba(255, 255, 255, 0.82)', fontWeight: 500 }}>
                {meta.titleEn}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {customizerFormKey && (
              <SpecializedRangeTriggerButton
                formKey={customizerFormKey}
                variant="darkHeader"
                onClick={() => setShowRangeCustomizer(true)}
              />
            )}
            <button
              type="button"
              onClick={handleQuickNormalFill}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 12px',
                borderRadius: '8px',
                background: 'rgba(255, 255, 255, 0.16)',
                border: '1px solid rgba(255, 255, 255, 0.28)',
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Sparkles size={14} />
              <span>{meta.quickFillLabel}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '8px',
                background: 'rgba(255, 255, 255, 0.12)',
                border: '1px solid rgba(255, 255, 255, 0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
                cursor: 'pointer',
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Patient & Sample Info Bar */}
        <div
          style={{
            background: 'var(--bg-card-subtle, #f8fafc)',
            padding: '10px 22px',
            borderBottom: '1px solid var(--border-color, #e2e8f0)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '12px',
            fontSize: '12px',
            color: 'var(--text-muted, #475569)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: 'var(--text-main, #1e293b)' }}>
            <User size={14} color="#0d9488" />
            <span>المريض: {patientName || 'غير محدد'}</span>
          </div>
          {sampleId && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: 'var(--bg-card, #ffffff)',
                padding: '4px 10px',
                borderRadius: '6px',
                border: '1px solid var(--border-color, #e2e8f0)',
              }}
            >
              <span>رقم العينة:</span>
              <strong dir="ltr" style={{ color: 'var(--text-main, #0f172a)' }}>
                {sampleId}
              </strong>
            </div>
          )}
          {(testCode || testName) && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: 'rgba(13, 148, 136, 0.1)',
                color: '#0f766e',
                border: '1px solid rgba(13, 148, 136, 0.28)',
                padding: '4px 10px',
                borderRadius: '6px',
                fontWeight: 700,
              }}
            >
              <FileText size={14} />
              <span dir="ltr">
                {testCode ? `${testCode} — ${formatTestDisplayName(testName, testCode)}` : formatTestDisplayName(testName)}
              </span>
            </div>
          )}
        </div>

        {/* Body */}
        <div
          style={{
            padding: '20px 22px',
            overflowY: 'auto',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          {/* 1. BLOOD_FILM */}
          {formType === 'BLOOD_FILM' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {[
                {
                  key: 'rbcMorphology' as const,
                  label: 'شكل كريات الدم الحمراء (RBC Morphology)',
                  chips: BLOOD_FILM_CHIPS.rbc,
                  placeholder: 'RBC Morphology description...',
                },
                {
                  key: 'wbcMorphology' as const,
                  label: 'شكل وتوزيع كريات الدم البيضاء (WBC Morphology & Differential)',
                  chips: BLOOD_FILM_CHIPS.wbc,
                  placeholder: 'WBC Morphology description...',
                },
                {
                  key: 'plateletsMorphology' as const,
                  label: 'الصفائح الدموية (Platelets Morphology)',
                  chips: BLOOD_FILM_CHIPS.platelets,
                  placeholder: 'Platelets Morphology description...',
                },
                {
                  key: 'parasites' as const,
                  label: 'طفيليات الدم (Blood Parasites / Malaria)',
                  chips: BLOOD_FILM_CHIPS.parasites,
                  placeholder: 'Blood parasites...',
                },
              ].map((sec) => {
                const bfSecEval = evaluateBloodFilmSection(sec.key, bloodFilm[sec.key], bloodFilmFlags);
                return (
                <div key={sec.key} style={{
                  ...cardStyle,
                  borderColor: bfSecEval.isAbnormal ? '#ef4444' : cardStyle.border ? undefined : undefined,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <label style={{ ...labelStyle, marginBottom: 0, color: bfSecEval.isAbnormal ? '#dc2626' : labelStyle.color }}>{sec.label}</label>
                    {renderFieldFlagBtn(bloodFilmFlags[sec.key], () => cycleBloodFilmFlag(sec.key))}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {sec.chips.map((chip) => {
                      const active = bloodFilm[sec.key] === chip;
                      return (
                        <button
                          key={chip}
                          type="button"
                          dir="ltr"
                          onClick={() => setBloodFilm((p) => ({ ...p, [sec.key]: chip }))}
                          style={{
                            fontSize: '12px',
                            padding: '5px 10px',
                            borderRadius: '8px',
                            border: active ? '1px solid #e11d48' : '1px solid var(--border-color, #cbd5e1)',
                            background: active ? '#e11d48' : 'var(--bg-card, #ffffff)',
                            color: active ? '#ffffff' : 'var(--text-main, #334155)',
                            fontWeight: active ? 700 : 500,
                            cursor: 'pointer',
                          }}
                        >
                          {chip}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    dir="ltr"
                    value={bloodFilm[sec.key]}
                    onChange={(e) => setBloodFilm((p) => ({ ...p, [sec.key]: e.target.value }))}
                    style={
                      bfSecEval.isAbnormal
                        ? { ...inputStyle, color: '#dc2626', borderColor: '#ef4444', fontWeight: 800 }
                        : inputStyle
                    }
                    placeholder={sec.placeholder}
                  />
                </div>
                );
              })}

              {/* Impression / Diagnosis */}
              <div
                style={{
                  background: 'rgba(225, 29, 72, 0.06)',
                  border: '1px solid rgba(225, 29, 72, 0.25)',
                  borderRadius: '12px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <label style={{ ...labelStyle, color: '#9f1239', marginBottom: 0 }}>
                  الانطباع التشخيصي والتوصيات (Diagnostic Impression)
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {BLOOD_FILM_CHIPS.impression.map((chip) => {
                    const active = bloodFilm.impression === chip;
                    return (
                      <button
                        key={chip}
                        type="button"
                        dir="ltr"
                        onClick={() => setBloodFilm((p) => ({ ...p, impression: chip }))}
                        style={{
                          fontSize: '12px',
                          padding: '5px 10px',
                          borderRadius: '8px',
                          border: active ? '1px solid #be123c' : '1px solid rgba(225, 29, 72, 0.25)',
                          background: active ? '#be123c' : 'var(--bg-card, #ffffff)',
                          color: active ? '#ffffff' : 'var(--text-main, #334155)',
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                        }}
                      >
                        {chip}
                      </button>
                    );
                  })}
                </div>
                <textarea
                  rows={2}
                  dir="ltr"
                  value={bloodFilm.impression}
                  onChange={(e) => setBloodFilm((p) => ({ ...p, impression: e.target.value }))}
                  style={{
                    ...inputStyle,
                    height: 'auto',
                    padding: '10px',
                    resize: 'vertical',
                    borderColor: 'rgba(225, 29, 72, 0.35)',
                  }}
                  placeholder="Diagnostic impression..."
                />
              </div>
            </div>
          )}

          {/* 2. BODY_FLUID */}
          {formType === 'BODY_FLUID' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Physical Examination */}
              <div style={cardStyle}>
                <h3 style={sectionTitleStyle('#0e7490')}>
                  1. الفحص الفيزيائي (Physical Examination)
                </h3>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
                    gap: '12px',
                  }}
                >
                  <div>
                    <label style={labelStyle}>نوع السائل (Fluid Type)</label>
                    <select
                      dir="ltr"
                      value={bodyFluid.fluidType}
                      onChange={(e) => {
                        const nextFt = e.target.value;
                        const units = getBodyFluidUnits(nextFt);
                        setBodyFluid((p) => ({
                          ...p,
                          fluidType: nextFt,
                          proteinUnit: units.proteinUnit,
                          albuminUnit: units.albuminUnit,
                        }));
                      }}
                      style={inputStyle}
                    >
                      <option value="CSF">CSF</option>
                      <option value="Pleural">Pleural</option>
                      <option value="Ascitic">Ascitic</option>
                      <option value="Synovial">Synovial</option>
                      <option value="Pericardial">Pericardial</option>
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>الحجم (Volume)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.volume}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, volume: e.target.value }))}
                      style={inputStyle}
                      placeholder="e.g. 3 mL"
                    />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>اللون (Color)</label>
                      {renderFieldFlagBtn(bodyFluidFlags.color, () => cycleBodyFluidFlag('color'))}
                    </div>
                    <select
                      dir="ltr"
                      value={bodyFluid.color}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, color: e.target.value }))}
                      style={getBodyFluidInputStyle('color', bodyFluid.color)}
                    >
                      <option value="">-- Select --</option>
                      <option value="Colorless">Colorless</option>
                      <option value="Straw">Straw</option>
                      <option value="Yellow">Yellow</option>
                      <option value="Turbid">Turbid</option>
                      <option value="Bloody">Bloody</option>
                    </select>
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>المظهر (Appearance)</label>
                      {renderFieldFlagBtn(bodyFluidFlags.appearance, () => cycleBodyFluidFlag('appearance'))}
                    </div>
                    <select
                      dir="ltr"
                      value={bodyFluid.appearance}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, appearance: e.target.value }))}
                      style={getBodyFluidInputStyle('appearance', bodyFluid.appearance)}
                    >
                      <option value="">-- Select --</option>
                      <option value="Clear">Clear</option>
                      <option value="Slightly Turbid">Slightly Turbid</option>
                      <option value="Turbid">Turbid</option>
                      <option value="Xanthochromic">Xanthochromic</option>
                    </select>
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>الخثرة (Coagulum)</label>
                      {renderFieldFlagBtn(bodyFluidFlags.coagulum, () => cycleBodyFluidFlag('coagulum'))}
                    </div>
                    <select
                      dir="ltr"
                      value={bodyFluid.coagulum}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, coagulum: e.target.value }))}
                      style={getBodyFluidInputStyle('coagulum', bodyFluid.coagulum)}
                    >
                      <option value="">-- Select --</option>
                      <option value="Absent">Absent</option>
                      <option value="Present">Present</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Chemical Analysis */}
              <div style={cardStyle}>
                <h3 style={sectionTitleStyle('#0e7490')}>
                  2. الفحص الكيميائي (Chemical Analysis)
                </h3>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>
                        Protein ({bodyFluid.proteinUnit || getBodyFluidUnits(bodyFluid.fluidType).proteinUnit})
                      </label>
                      {renderFieldFlagBtn(bodyFluidFlags.protein, () => cycleBodyFluidFlag('protein'))}
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.protein}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, protein: e.target.value }))}
                      style={getBodyFluidInputStyle('protein', bodyFluid.protein)}
                    />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>Glucose (mg/dL)</label>
                      {renderFieldFlagBtn(bodyFluidFlags.glucose, () => cycleBodyFluidFlag('glucose'))}
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.glucose}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, glucose: e.target.value }))}
                      style={getBodyFluidInputStyle('glucose', bodyFluid.glucose)}
                    />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>LDH (U/L)</label>
                      {renderFieldFlagBtn(bodyFluidFlags.ldh, () => cycleBodyFluidFlag('ldh'))}
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.ldh}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, ldh: e.target.value }))}
                      style={getBodyFluidInputStyle('ldh', bodyFluid.ldh)}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>
                      Albumin ({bodyFluid.albuminUnit || getBodyFluidUnits(bodyFluid.fluidType).albuminUnit})
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.albumin}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, albumin: e.target.value }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>Globulin (Pandy)</label>
                      {renderFieldFlagBtn(bodyFluidFlags.globulin, () => cycleBodyFluidFlag('globulin'))}
                    </div>
                    <select
                      dir="ltr"
                      value={bodyFluid.globulin}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, globulin: e.target.value }))}
                      style={getBodyFluidInputStyle('globulin', bodyFluid.globulin)}
                    >
                      <option value="">-- Select --</option>
                      <option value="Negative">Negative</option>
                      <option value="Positive">Positive</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Microscopic Analysis */}
              <div style={cardStyle}>
                <h3 style={sectionTitleStyle('#0e7490')}>
                  3. الفحص المجهري والخلوي (Microscopic &amp; Cytology Analysis)
                </h3>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>WBC Count (cells/µL)</label>
                      {renderFieldFlagBtn(bodyFluidFlags.wbcCount, () => cycleBodyFluidFlag('wbcCount'))}
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.wbcCount}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, wbcCount: e.target.value }))}
                      style={getBodyFluidInputStyle('wbcCount', bodyFluid.wbcCount)}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Neutrophils (%)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.neutrophils}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, neutrophils: e.target.value }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Lymphocytes (%)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.lymphocytes}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, lymphocytes: e.target.value }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>RBC Count (cells/µL)</label>
                      {renderFieldFlagBtn(bodyFluidFlags.rbcCount, () => cycleBodyFluidFlag('rbcCount'))}
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.rbcCount}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, rbcCount: e.target.value }))}
                      style={getBodyFluidInputStyle('rbcCount', bodyFluid.rbcCount)}
                    />
                  </div>
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>Gram Stain</label>
                      {renderFieldFlagBtn(bodyFluidFlags.gramStain, () => cycleBodyFluidFlag('gramStain'))}
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.gramStain}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, gramStain: e.target.value }))}
                      style={getBodyFluidInputStyle('gramStain', bodyFluid.gramStain)}
                    />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>Ziehl-Neelsen (ZN) Stain</label>
                      {renderFieldFlagBtn(bodyFluidFlags.znStain, () => cycleBodyFluidFlag('znStain'))}
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.znStain}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, znStain: e.target.value }))}
                      style={getBodyFluidInputStyle('znStain', bodyFluid.znStain)}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>ملاحظات إضافية (Notes)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={bodyFluid.notes}
                      onChange={(e) => setBodyFluid((p) => ({ ...p, notes: e.target.value }))}
                      style={inputStyle}
                      placeholder="Optional clinical notes..."
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3. STONE_ANALYSIS */}
          {formType === 'STONE_ANALYSIS' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Physical Properties */}
              <div style={cardStyle}>
                <h3 style={sectionTitleStyle('#b45309')}>
                  1. الخواص الفيزيائية للحصى (Physical Properties)
                </h3>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))',
                    gap: '12px',
                  }}
                >
                  <div>
                    <label style={labelStyle}>العدد (Count)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={stone.stoneCount}
                      onChange={(e) => setStone((p) => ({ ...p, stoneCount: e.target.value }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>الوزن (Weight)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={stone.weight}
                      onChange={(e) => setStone((p) => ({ ...p, weight: e.target.value }))}
                      style={inputStyle}
                      placeholder="e.g. 120 mg"
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>الحجم (Size mm)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={stone.size}
                      onChange={(e) => setStone((p) => ({ ...p, size: e.target.value }))}
                      style={inputStyle}
                      placeholder="e.g. 5 mm"
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>اللون (Color)</label>
                    <select
                      dir="ltr"
                      value={stone.color}
                      onChange={(e) => setStone((p) => ({ ...p, color: e.target.value }))}
                      style={inputStyle}
                    >
                      <option value="Brown">Brown</option>
                      <option value="Dark Brown">Dark Brown</option>
                      <option value="Yellow-Brown">Yellow-Brown</option>
                      <option value="White-Chalky">White-Chalky</option>
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>السطح (Surface)</label>
                    <select
                      dir="ltr"
                      value={stone.surface}
                      onChange={(e) => setStone((p) => ({ ...p, surface: e.target.value }))}
                      style={inputStyle}
                    >
                      <option value="Rough">Rough</option>
                      <option value="Mulberry">Mulberry</option>
                      <option value="Smooth">Smooth</option>
                      <option value="Spiculated">Spiculated</option>
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>الصلابة (Consistency)</label>
                    <select
                      dir="ltr"
                      value={stone.consistency}
                      onChange={(e) => setStone((p) => ({ ...p, consistency: e.target.value }))}
                      style={inputStyle}
                    >
                      <option value="Hard">Hard</option>
                      <option value="Moderate">Moderate</option>
                      <option value="Friable">Friable</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Chemical Composition */}
              <div style={cardStyle}>
                <h3 style={sectionTitleStyle('#b45309')}>
                  2. التركيب الكيميائي (Chemical Composition)
                </h3>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', gap: '4px' }}>
                      <label style={{ ...labelStyle, marginBottom: 0 }}>Calcium Oxalate (%)</label>
                      <div style={{ display: 'flex', gap: '4px' }} dir="ltr">
                        {['80%', '60%', '0%'].map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setStone((p) => ({ ...p, calciumOxalate: opt }))}
                            style={{
                              fontSize: '10px',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              border: '1px solid #fcd34d',
                              background: '#fef3c7',
                              color: '#92400e',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={stone.calciumOxalate}
                      onChange={(e) => setStone((p) => ({ ...p, calciumOxalate: e.target.value }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Uric Acid (%)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={stone.uricAcid}
                      onChange={(e) => setStone((p) => ({ ...p, uricAcid: e.target.value }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Calcium Phosphate (%)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={stone.calciumPhosphate}
                      onChange={(e) => setStone((p) => ({ ...p, calciumPhosphate: e.target.value }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Struvite (Mg Ammonium Phos %)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={stone.struvite}
                      onChange={(e) => setStone((p) => ({ ...p, struvite: e.target.value }))}
                      style={inputStyle}
                    />
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: '12px',
                  }}
                >
                  <div>
                    <label style={labelStyle}>Cystine</label>
                    <select
                      dir="ltr"
                      value={stone.cystine}
                      onChange={(e) => setStone((p) => ({ ...p, cystine: e.target.value }))}
                      style={inputStyle}
                    >
                      <option value="Negative">Negative</option>
                      <option value="Positive">Positive</option>
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>Ammonium</label>
                    <select
                      dir="ltr"
                      value={stone.ammonium}
                      onChange={(e) => setStone((p) => ({ ...p, ammonium: e.target.value }))}
                      style={inputStyle}
                    >
                      <option value="Negative">Negative</option>
                      <option value="Positive">Positive</option>
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>Carbonate</label>
                    <select
                      dir="ltr"
                      value={stone.carbonate}
                      onChange={(e) => setStone((p) => ({ ...p, carbonate: e.target.value }))}
                      style={inputStyle}
                    >
                      <option value="Negative">Negative</option>
                      <option value="Positive">Positive</option>
                    </select>
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                    gap: '12px',
                  }}
                >
                  <div>
                    <label style={{ ...labelStyle, color: '#92400e' }}>
                      النوع الأساسي للحصوة (Primary Stone Type)
                    </label>
                    <select
                      dir="ltr"
                      value={stone.primaryType}
                      onChange={(e) => setStone((p) => ({ ...p, primaryType: e.target.value }))}
                      style={{
                        ...inputStyle,
                        borderColor: '#f59e0b',
                        background: 'rgba(245, 158, 11, 0.08)',
                        fontWeight: 700,
                      }}
                    >
                      <option value="Calcium Oxalate Stone">Calcium Oxalate Stone</option>
                      <option value="Uric Acid Stone">Uric Acid Stone</option>
                      <option value="Mixed Calcium Oxalate & Phosphate Stone">
                        Mixed Calcium Oxalate &amp; Phosphate Stone
                      </option>
                      <option value="Struvite (Infection) Stone">Struvite (Infection) Stone</option>
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>ملاحظات (Notes)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={stone.notes}
                      onChange={(e) => setStone((p) => ({ ...p, notes: e.target.value }))}
                      style={inputStyle}
                      placeholder="Dietary / clinical notes..."
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 4. COAG_PROFILE */}
          {formType === 'COAG_PROFILE' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={cardStyle}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '8px',
                    borderBottom: '1px solid var(--border-color, #e2e8f0)',
                    paddingBottom: '10px',
                  }}
                >
                  <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 800, color: '#4338ca' }}>
                    فحوصات زمن البروثرومبين والتخثر (Prothrombin Time, Auto-INR &amp; Coagulation Parameters)
                  </h3>
                  <span
                    dir="ltr"
                    style={{
                      fontSize: '11px',
                      fontWeight: 800,
                      padding: '3px 10px',
                      borderRadius: '6px',
                      background: 'rgba(79, 70, 229, 0.1)',
                      color: '#4338ca',
                      border: '1px solid rgba(79, 70, 229, 0.25)',
                    }}
                  >
                    INR = (PT Patient / PT Control)^ISI
                  </span>
                </div>

                {/* Row 0: Anticoagulant Clinical Context (INR Target Mode) */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '8px',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    background: 'rgba(79, 70, 229, 0.06)',
                    border: '1px solid rgba(79, 70, 229, 0.2)',
                  }}
                >
                  <span style={{ fontSize: '12px', fontWeight: 800, color: '#3730a3' }}>
                    حالة مضادات التخثر (المدى المستهدف لـ INR):
                  </span>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {(
                      [
                        { id: 'NONE', label: 'طبيعي / بدون وارفارين (0.8–1.2)' },
                        { id: 'WARFARIN_STANDARD', label: 'علاج وارفارين (2.0–3.0)' },
                        { id: 'MECHANICAL_VALVE', label: 'صمام قلب صناعي (2.5–3.5)' },
                      ] as const
                    ).map((opt) => {
                      const active = (coag.anticoagulantTherapy || 'NONE') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCoag((p) => ({ ...p, anticoagulantTherapy: opt.id }))}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '6px',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: active ? '1.5px solid #4338ca' : '1px solid var(--border-color, #cbd5e1)',
                            background: active ? '#4338ca' : 'var(--bg-card, #ffffff)',
                            color: active ? '#ffffff' : 'var(--text-main, #0f172a)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Row 1: PT / Control / ISI / Auto-INR */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: '14px',
                  }}
                >
                  <div>
                    <label style={labelStyle}>
                      PT Patient (sec){' '}
                      <span style={{ color: 'var(--text-muted, #64748b)', fontWeight: 500 }}>{formatCoagHint(ptRef)}</span>
                    </label>
                    <input
                      type="number"
                      lang="en"
                      step="0.1"
                      dir="ltr"
                      value={coag.ptPatient}
                      onChange={(e) => setCoag((p) => ({ ...p, ptPatient: toEnglishDigits(e.target.value) }))}
                      style={{
                        ...inputStyle,
                        fontWeight: 800,
                        fontSize: '14px',
                        borderColor: isPtAbnormal ? '#ef4444' : 'var(--border-color, #cbd5e1)',
                        color: isPtAbnormal ? '#dc2626' : 'var(--text-main, #0f172a)',
                      }}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>
                      PT Control (sec){' '}
                      <span style={{ color: 'var(--text-muted, #64748b)', fontWeight: 500 }}>[Default 12.0]</span>
                    </label>
                    <input
                      type="number"
                      lang="en"
                      step="0.1"
                      dir="ltr"
                      value={coag.ptControl}
                      onChange={(e) => setCoag((p) => ({ ...p, ptControl: toEnglishDigits(e.target.value) }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>
                      ISI{' '}
                      <span style={{ color: 'var(--text-muted, #64748b)', fontWeight: 500 }}>[Default 1.1]</span>
                    </label>
                    <input
                      type="number"
                      lang="en"
                      step="0.05"
                      dir="ltr"
                      value={coag.isi}
                      onChange={(e) => setCoag((p) => ({ ...p, isi: toEnglishDigits(e.target.value) }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={{ ...labelStyle, color: '#4338ca' }}>
                      INR (محسوب تلقائياً){' '}
                      <span style={{ color: '#6366f1', fontWeight: 500 }}>{formatCoagHint(inrRef)}</span>
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={coag.inr}
                      onChange={(e) => setCoag((p) => ({ ...p, inr: toEnglishDigits(e.target.value) }))}
                      style={{
                        ...inputStyle,
                        fontWeight: 900,
                        fontSize: '14.5px',
                        background: isInrAbnormal ? 'rgba(239, 68, 68, 0.08)' : 'rgba(79, 70, 229, 0.08)',
                        borderColor: isInrAbnormal ? '#ef4444' : '#818cf8',
                        color: isInrAbnormal ? '#dc2626' : '#312e81',
                      }}
                    />
                  </div>
                </div>

                {/* Row 2: aPTT / Bleeding Time / Clotting Time */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                    gap: '14px',
                    paddingTop: '4px',
                  }}
                >
                  <div>
                    <label style={labelStyle}>
                      aPTT (sec){' '}
                      <span style={{ color: 'var(--text-muted, #64748b)', fontWeight: 500 }}>{formatCoagHint(apttRef)}</span>
                    </label>
                    <input
                      type="number"
                      lang="en"
                      step="0.1"
                      dir="ltr"
                      value={coag.aptt}
                      onChange={(e) => setCoag((p) => ({ ...p, aptt: toEnglishDigits(e.target.value) }))}
                      style={{
                        ...inputStyle,
                        fontWeight: 800,
                        fontSize: '14px',
                        borderColor: isApttAbnormal ? '#ef4444' : 'var(--border-color, #cbd5e1)',
                        color: isApttAbnormal ? '#dc2626' : 'var(--text-main, #0f172a)',
                      }}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>
                      Bleeding Time - BT (min){' '}
                      <span style={{ color: 'var(--text-muted, #64748b)', fontWeight: 500 }}>{formatCoagHint(btRef)}</span>
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={coag.bleedingTime}
                      onChange={(e) => setCoag((p) => ({ ...p, bleedingTime: toEnglishDigits(e.target.value) }))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>
                      Clotting Time - CT (min){' '}
                      <span style={{ color: 'var(--text-muted, #64748b)', fontWeight: 500 }}>{formatCoagHint(ctRef)}</span>
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={coag.clottingTime}
                      onChange={(e) => setCoag((p) => ({ ...p, clottingTime: toEnglishDigits(e.target.value) }))}
                      style={inputStyle}
                    />
                  </div>
                </div>

                {/* Row 3: Notes */}
                <div style={{ paddingTop: '4px' }}>
                  <label style={labelStyle}>ملاحظات (Notes / Anticoagulant Therapy)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={coag.notes}
                    onChange={(e) => setCoag((p) => ({ ...p, notes: e.target.value }))}
                    style={inputStyle}
                    placeholder="Optional clinical notes..."
                  />
                </div>
              </div>
            </div>
          )}

          {/* 5. OGTT_CURVE */}
          {formType === 'OGTT_CURVE' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Top Protocol & Glucose Load Bar */}
              <div
                style={{
                  background: 'rgba(13, 148, 136, 0.06)',
                  border: '1px solid rgba(13, 148, 136, 0.25)',
                  borderRadius: '12px',
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', alignItems: 'end' }}>
                  {/* Protocol Selector */}
                  <div>
                    <label style={{ ...labelStyle, color: '#065f46' }}>
                      البروتوكول السريري المعتمد (ADA / WHO / ACOG Protocol)
                    </label>
                    <select
                      value={ogtt.protocol || 'STANDARD_75G'}
                      onChange={(e) => {
                        const nextProto = e.target.value as OgttProtocolId;
                        const def = OGTT_PROTOCOLS[nextProto];
                        setOgtt((p) => ({
                          ...p,
                          protocol: nextProto,
                          glucoseLoad:
                            nextProto === 'PEDIATRIC_WEIGHT' && p.patientWeightKg
                              ? `${computePediatricGlucoseLoadGrams(p.patientWeightKg) ?? 75} g (1.75 g/kg)`
                              : def.defaultLoad,
                          comment: def.diagnosticRuleEn,
                        }));
                      }}
                      style={{ ...inputStyle, fontWeight: 700, height: '36px' }}
                    >
                      {OGTT_PROTOCOL_LIST.filter((p) => !isMalePatient || !p.isPregnancyOnly).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.titleAr}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Glucose Load Quick Pills + Custom */}
                  <div>
                    <label style={{ ...labelStyle, color: '#065f46' }}>
                      جرعة الكلوكوز الفموي (Glucose Load)
                    </label>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }} dir="ltr">
                      {(['50 g', '75 g', '100 g'] as const).map((loadVal) => {
                        const isActive = (ogtt.glucoseLoad || '').trim().toLowerCase().startsWith(loadVal.split(' ')[0]);
                        return (
                          <button
                            key={loadVal}
                            type="button"
                            onClick={() => {
                              setOgtt((p) => {
                                let nextProto = p.protocol || 'STANDARD_75G';
                                if (loadVal === '50 g' && !isMalePatient) nextProto = 'PREGNANCY_50G_GCT';
                                else if (loadVal === '100 g' && !isMalePatient && nextProto !== 'PREGNANCY_100G_NDDG') nextProto = 'PREGNANCY_100G_CC';
                                else if (loadVal === '75 g' && (nextProto === 'PREGNANCY_50G_GCT' || nextProto === 'PREGNANCY_100G_CC' || nextProto === 'PREGNANCY_100G_NDDG')) {
                                  nextProto = isMalePatient ? 'STANDARD_75G' : 'PREGNANCY_75G_IADPSG';
                                }
                                return {
                                  ...p,
                                  protocol: nextProto,
                                  glucoseLoad: loadVal,
                                  comment: OGTT_PROTOCOLS[nextProto].diagnosticRuleEn,
                                };
                              });
                            }}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '7px',
                              fontSize: '12px',
                              fontWeight: 800,
                              cursor: 'pointer',
                              border: isActive ? '1.5px solid #0d9488' : '1px solid var(--border-color, #cbd5e1)',
                              background: isActive ? '#0d9488' : 'var(--bg-card, #ffffff)',
                              color: isActive ? '#ffffff' : 'var(--text-main, #0f172a)',
                            }}
                          >
                            {loadVal}
                          </button>
                        );
                      })}
                      <input
                        type="text"
                        dir="ltr"
                        value={ogtt.glucoseLoad || ''}
                        onChange={(e) => setOgtt((p) => ({ ...p, glucoseLoad: toEnglishDigits(e.target.value) }))}
                        placeholder="e.g. 75 g"
                        style={{ ...inputStyle, width: '110px', height: '34px', fontSize: '12px', fontWeight: 700 }}
                      />
                    </div>
                  </div>

                  {/* Pediatric Weight Auto-Load Calculator */}
                  {ogtt.protocol === 'PEDIATRIC_WEIGHT' && (
                    <div>
                      <label style={{ ...labelStyle, color: '#065f46' }}>
                        وزن الطفل بالكغم (1.75 g/kg بحد أقصى 75g)
                      </label>
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }} dir="ltr">
                        <input
                          type="number"
                          lang="en"
                          step="0.5"
                          min="2"
                          max="100"
                          value={ogtt.patientWeightKg || ''}
                          onChange={(e) => {
                            const wStr = toEnglishDigits(e.target.value);
                            const grams = computePediatricGlucoseLoadGrams(wStr);
                            setOgtt((p) => ({
                              ...p,
                              patientWeightKg: wStr,
                              glucoseLoad: grams != null ? `${grams} g (1.75 g/kg)` : 'Pediatric (1.75 g/kg)',
                            }));
                          }}
                          placeholder="kg"
                          style={{ ...inputStyle, width: '90px', height: '34px', fontWeight: 700 }}
                        />
                        <span style={{ fontSize: '12px', fontWeight: 700, color: '#0f766e' }}>
                          {computePediatricGlucoseLoadGrams(ogtt.patientWeightKg) != null
                            ? `= ${computePediatricGlucoseLoadGrams(ogtt.patientWeightKg)} g`
                            : 'Max 75 g'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div style={{ fontSize: '11.5px', color: '#0f766e', fontWeight: 600 }} dir="ltr">
                  {activeOgttProtocolDef.standardSource} • {activeOgttProtocolDef.diagnosticRuleEn}
                </div>
              </div>

              {/* 7-Point Pre-Load & Post-Load Grid */}
              <div
                style={{
                  background: 'var(--bg-card-subtle, #f8fafc)',
                  border: '1px solid var(--border-color, #e2e8f0)',
                  borderRadius: '12px',
                  overflowX: 'auto',
                  padding: '10px',
                }}
              >
                <table
                  dir="ltr"
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '12.5px',
                    textAlign: 'left',
                  }}
                >
                  <thead>
                    <tr
                      style={{
                        borderBottom: '2px solid var(--border-color, #cbd5e1)',
                        background: 'var(--bg-card, #f1f5f9)',
                        color: 'var(--text-muted, #475569)',
                        fontSize: '11px',
                        fontWeight: 800,
                        textTransform: 'uppercase',
                      }}
                    >
                      <th style={{ padding: '8px 10px' }}>Time Point</th>
                      <th style={{ padding: '8px 8px' }}>Result (mg/dL)</th>
                      <th style={{ padding: '8px 8px', textAlign: 'center' }}>State</th>
                      <th style={{ padding: '8px 10px' }}>Reference Range</th>
                      <th style={{ padding: '8px 8px' }}>Urine Glucose</th>
                      <th style={{ padding: '8px 8px' }}>Urine Acetone</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      [
                        { key: '0' as const, bloodKey: 'fastingBlood' as const, urineKey: 'fastingUrine' as const, acetoneKey: 'fastingAcetone' as const, groupHeader: 'Pre-Load (الصائم)' },
                        { key: '30' as const, bloodKey: 'hour05Blood' as const, urineKey: 'hour05Urine' as const, acetoneKey: 'hour05Acetone' as const, groupHeader: 'Post-Load (بعد الجرعة)' },
                        { key: '60' as const, bloodKey: 'hour1Blood' as const, urineKey: 'hour1Urine' as const, acetoneKey: 'hour1Acetone' as const },
                        { key: '90' as const, bloodKey: 'hour15Blood' as const, urineKey: 'hour15Urine' as const, acetoneKey: 'hour15Acetone' as const },
                        { key: '120' as const, bloodKey: 'hour2Blood' as const, urineKey: 'hour2Urine' as const, acetoneKey: 'hour2Acetone' as const },
                        { key: '150' as const, bloodKey: 'hour25Blood' as const, urineKey: 'hour25Urine' as const, acetoneKey: 'hour25Acetone' as const },
                        { key: '180' as const, bloodKey: 'hour3Blood' as const, urineKey: 'hour3Urine' as const, acetoneKey: 'hour3Acetone' as const },
                      ]
                    ).map((row) => {
                      const ptDef = activeOgttProtocolDef.points.find((p) => p.key === row.key)!;
                      const ev = ogttEvaluation.pointEvals[row.key];
                      const stateBg =
                        ev.status === 'HIGH'
                          ? '#fee2e2'
                          : ev.status === 'LOW'
                            ? '#dbeafe'
                            : ev.status === 'NORMAL'
                              ? '#dcfce7'
                              : 'transparent';
                      const stateClr =
                        ev.status === 'HIGH'
                          ? '#b91c1c'
                          : ev.status === 'LOW'
                            ? '#1d4ed8'
                            : ev.status === 'NORMAL'
                              ? '#15803d'
                              : 'var(--text-muted, #94a3b8)';
                      return (
                        <React.Fragment key={row.key}>
                          {row.groupHeader && (
                            <tr style={{ background: 'rgba(13, 148, 136, 0.08)' }}>
                              <td
                                colSpan={6}
                                style={{
                                  padding: '5px 10px',
                                  fontSize: '11px',
                                  fontWeight: 900,
                                  color: '#0f766e',
                                  letterSpacing: '0.3px',
                                }}
                              >
                                {row.groupHeader}
                              </td>
                            </tr>
                          )}
                          <tr
                            style={{
                              borderBottom: '1px solid var(--border-color, #e2e8f0)',
                              background: ptDef.requiredInProtocol
                                ? 'rgba(13, 148, 136, 0.03)'
                                : 'transparent',
                            }}
                          >
                            <td style={{ padding: '7px 10px', fontWeight: 700, color: 'var(--text-main, #0f172a)', whiteSpace: 'nowrap' }}>
                              {ptDef.shortLabel}
                              {ptDef.requiredInProtocol && (
                                <span
                                  style={{
                                    marginLeft: '6px',
                                    fontSize: '9.5px',
                                    fontWeight: 800,
                                    color: '#0f766e',
                                    background: 'rgba(13, 148, 136, 0.14)',
                                    padding: '1px 5px',
                                    borderRadius: '4px',
                                  }}
                                >
                                  Core
                                </span>
                              )}
                            </td>
                            <td style={{ padding: '6px 8px' }}>
                              <input
                                type="number"
                                lang="en"
                                step="any"
                                value={ogtt[row.bloodKey] || ''}
                                onChange={(e) => setOgtt((p) => ({ ...p, [row.bloodKey]: toEnglishDigits(e.target.value) }))}
                                placeholder="mg/dL"
                                style={{
                                  ...inputStyle,
                                  width: '96px',
                                  height: '32px',
                                  fontWeight: 800,
                                  borderColor:
                                    ev.status === 'HIGH'
                                      ? '#ef4444'
                                      : ev.status === 'LOW'
                                        ? '#3b82f6'
                                        : 'var(--border-color, #cbd5e1)',
                                  color:
                                    ev.status === 'HIGH'
                                      ? '#dc2626'
                                      : ev.status === 'LOW'
                                        ? '#1d4ed8'
                                        : 'var(--text-main, #0f172a)',
                                }}
                              />
                            </td>
                            <td style={{ padding: '6px 8px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                              {ev.status !== 'EMPTY' ? (
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '2px 8px',
                                    borderRadius: '999px',
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    background: stateBg,
                                    color: stateClr,
                                  }}
                                >
                                  {ev.stateLabel} {ev.arrow}
                                </span>
                              ) : (
                                <span style={{ color: 'var(--text-muted, #94a3b8)', fontSize: '11px' }}>—</span>
                              )}
                            </td>
                            <td
                              style={{
                                padding: '7px 10px',
                                fontSize: '11.5px',
                                color: 'var(--text-muted, #475569)',
                                fontFamily: 'monospace',
                                fontWeight: 700,
                              }}
                            >
                              {ptDef.refText}
                            </td>
                            <td style={{ padding: '6px 8px' }}>
                              <select
                                value={ogtt[row.urineKey] || 'No Sample'}
                                onChange={(e) => setOgtt((p) => ({ ...p, [row.urineKey]: e.target.value }))}
                                style={{
                                  ...inputStyle,
                                  width: '108px',
                                  height: '32px',
                                  fontSize: '11.5px',
                                  fontWeight: ev.isUrineGlucosePositive ? 800 : 600,
                                  color: ev.isUrineGlucosePositive ? '#dc2626' : 'var(--text-main, #0f172a)',
                                }}
                              >
                                {URINE_GLUCOSE_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td style={{ padding: '6px 8px' }}>
                              <select
                                value={ogtt[row.acetoneKey] || 'No Sample'}
                                onChange={(e) => setOgtt((p) => ({ ...p, [row.acetoneKey]: e.target.value }))}
                                style={{
                                  ...inputStyle,
                                  width: '108px',
                                  height: '32px',
                                  fontSize: '11.5px',
                                  fontWeight: ev.isUrineAcetonePositive ? 800 : 600,
                                  color: ev.isUrineAcetonePositive ? '#dc2626' : 'var(--text-main, #0f172a)',
                                }}
                              >
                                {URINE_ACETONE_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Live Auto-Interpretation & Editable Comment Box */}
              <div
                style={{
                  background: 'rgba(16, 185, 129, 0.07)',
                  border: '1px solid rgba(16, 185, 129, 0.28)',
                  borderRadius: '12px',
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <label style={{ ...labelStyle, color: '#065f46', marginBottom: 0 }}>
                    تفسير منحنى تحمل السكر (Curve Interpretation)
                  </label>
                  {ogttEvaluation.suggestedInterpretation && (
                    <button
                      type="button"
                      onClick={() =>
                        setOgtt((p) => ({
                          ...p,
                          interpretation: ogttEvaluation.suggestedInterpretation,
                          comment: ogttEvaluation.suggestedComment,
                        }))
                      }
                      style={{
                        padding: '3px 10px',
                        borderRadius: '6px',
                        fontSize: '11px',
                        fontWeight: 800,
                        background: '#0d9488',
                        color: '#ffffff',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      تطبيق التفسير التلقائي المقترح
                    </button>
                  )}
                </div>

                {ogttEvaluation.suggestedInterpretation && (
                  <div
                    dir="ltr"
                    style={{
                      fontSize: '12px',
                      fontWeight: 800,
                      color: ogttEvaluation.isAbnormalOverall ? '#b91c1c' : '#065f46',
                      background: ogttEvaluation.isAbnormalOverall ? 'rgba(239, 68, 68, 0.08)' : 'rgba(16, 185, 129, 0.1)',
                      padding: '6px 10px',
                      borderRadius: '6px',
                    }}
                  >
                    Auto-Assessment: {ogttEvaluation.suggestedInterpretation}
                  </div>
                )}

                <input
                  type="text"
                  dir="ltr"
                  list="ogtt-interpretation-options"
                  value={ogtt.interpretation}
                  onChange={(e) => setOgtt((p) => ({ ...p, interpretation: e.target.value }))}
                  placeholder={ogttEvaluation.suggestedInterpretation || 'Normal Glucose Tolerance Curve'}
                  style={{ ...inputStyle, fontWeight: 700, borderColor: 'rgba(16, 185, 129, 0.4)' }}
                />
                <datalist id="ogtt-interpretation-options">
                  <option value="Normal Glucose Tolerance Curve" />
                  <option value="Impaired Fasting Glucose (IFG — Pre-diabetes)" />
                  <option value="Impaired Glucose Tolerance (IGT — Pre-diabetes)" />
                  <option value="Diabetic Glucose Tolerance Curve" />
                  <option value="Lag Storage Curve Pattern" />
                  <option value="Reactive (Postprandial) Hypoglycemia Pattern" />
                  {!isMalePatient && <option value="Gestational Diabetes Mellitus (GDM)" />}
                  {!isMalePatient && <option value="Normal Pregnancy Glucose Tolerance (IADPSG Criteria)" />}
                  {!isMalePatient && <option value="Positive 50g GCT Screen (>= 140 mg/dL) — Proceed to 100g OGTT" />}
                </datalist>

                <div>
                  <label style={{ ...labelStyle, color: '#065f46' }}>
                    تعليق وملاحظات الفحص (Comment / Diagnostic Criteria)
                  </label>
                  <textarea
                    dir="ltr"
                    rows={2}
                    value={ogtt.comment ?? ogtt.notes ?? ''}
                    onChange={(e) => setOgtt((p) => ({ ...p, comment: e.target.value, notes: e.target.value }))}
                    placeholder="Diagnostic criteria or clinical remarks..."
                    style={{
                      ...inputStyle,
                      height: 'auto',
                      padding: '8px 10px',
                      fontSize: '12px',
                      resize: 'vertical',
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* 6. HVS_SWAB */}
          {formType === 'HVS_SWAB' && (
            <HvsSwabFormSection
              value={hvsSwab}
              onChange={setHvsSwab}
              cardStyle={cardStyle}
              sectionTitleStyle={sectionTitleStyle}
              labelStyle={labelStyle}
              inputStyle={inputStyle}
              renderFieldFlagBtn={renderFieldFlagBtn}
              customIdealRanges={hvsIdealRanges}
            />
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '14px 22px',
            background: 'var(--bg-card-subtle, #f8fafc)',
            borderTop: '1px solid var(--border-color, #e2e8f0)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            onClick={handleQuickNormalFill}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 14px',
              borderRadius: '10px',
              border: '1px solid var(--border-color, #cbd5e1)',
              background: 'var(--bg-card, #ffffff)',
              color: 'var(--text-main, #334155)',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <RotateCcw size={14} />
            <span>{meta.quickFillLabel}</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '8px 16px',
                borderRadius: '10px',
                border: '1px solid var(--border-color, #cbd5e1)',
                background: 'var(--bg-card, #ffffff)',
                color: 'var(--text-main, #334155)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              إلغاء (Cancel)
            </button>
            <button
              type="button"
              onClick={handleSave}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '9px 20px',
                borderRadius: '10px',
                border: 'none',
                background: '#0d9488',
                color: '#ffffff',
                fontSize: '12.5px',
                fontWeight: 800,
                boxShadow: '0 2px 8px rgba(13, 148, 136, 0.28)',
                cursor: 'pointer',
              }}
            >
              <Check size={16} />
              <span>حفظ وإدراج التقرير (Save Report)</span>
            </button>
          </div>
        </div>
      </div>

      {customizerFormKey && (
        <SpecializedRangeCustomizerModal
          isOpen={showRangeCustomizer}
          formKey={customizerFormKey}
          onClose={() => setShowRangeCustomizer(false)}
        />
      )}
    </div>
  );
}

export default ClinicalFormWorkstationModal;
