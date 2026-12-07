'use client';

import React, { useState, useEffect, useRef } from 'react';
import { X, Check, Sparkles, AlertTriangle, Calculator, Activity, Zap, RotateCcw, AlertOctagon } from 'lucide-react';
import { useToast } from '../Toast';
import { toEnglishDigits } from '../../lib/formatters';
import { 
  calculateAll,
  evaluatePanicFlag,
  getAgeGenderReferenceRange,
  CalculationInputs,
  CalculationResults
} from '../../lib/clinicalIntelligence';
import { normalizeClinicalGender, parseClinicalNumericValue } from '@lab-manager/domain';

export interface ChemistryData {
  // Renal
  creatinine: string;
  urea: string;
  uricAcid: string;

  // Lipids
  totalCholesterol: string;
  triglycerides: string;
  hdl: string;
  ldl: string;
  vldl: string;

  // Liver
  totalBilirubin: string;
  directBilirubin: string;
  indirectBilirubin: string;
  ast: string;
  alt: string;
  alp: string;
  totalProtein: string;
  albumin: string;

  // Electrolytes
  sodium: string;
  potassium: string;
  chloride: string;
  bicarbonate: string;
  calcium: string;

  // Diabetes & Endocrine
  fbs: string;
  hba1c: string;
  fastingInsulin: string;
  tsh: string;

  // Notes
  notes: string;
}

// AUD-39: Always start empty on a blank sample so unmeasured analytes are NEVER saved as fabricated normals
export const DEFAULT_CHEMISTRY_DATA: ChemistryData = {
  creatinine: '',
  urea: '',
  uricAcid: '',
  totalCholesterol: '',
  triglycerides: '',
  hdl: '',
  ldl: '',
  vldl: '',
  totalBilirubin: '',
  directBilirubin: '',
  indirectBilirubin: '',
  ast: '',
  alt: '',
  alp: '',
  totalProtein: '',
  albumin: '',
  sodium: '',
  potassium: '',
  chloride: '',
  bicarbonate: '',
  calcium: '',
  fbs: '',
  hba1c: '',
  fastingInsulin: '',
  tsh: '',
  notes: ''
};

// Optional explicit quick-fill preset (used ONLY when technician clicks Quick Normal Fill)
export const CHEMISTRY_NORMAL_PRESET: ChemistryData = {
  creatinine: '0.9',
  urea: '28',
  uricAcid: '5.2',
  totalCholesterol: '180',
  triglycerides: '130',
  hdl: '48',
  ldl: '106.0',
  vldl: '26.0',
  totalBilirubin: '0.8',
  directBilirubin: '0.2',
  indirectBilirubin: '0.60',
  ast: '24',
  alt: '22',
  alp: '75',
  totalProtein: '7.2',
  albumin: '4.4',
  sodium: '140',
  potassium: '4.2',
  chloride: '102',
  bicarbonate: '24',
  calcium: '9.4',
  fbs: '95',
  hba1c: '5.4',
  fastingInsulin: '',
  tsh: '2.1',
  notes: ''
};

export function serializeChemistry(data: ChemistryData, calcs: CalculationResults): string {
  const parts: string[] = ['[CHEMISTRY - CLINICAL BIOCHEMISTRY & ENDOCRINOLOGY]'];

  // Renal
  if (data.creatinine || data.urea || data.uricAcid) {
    let s = `RENAL: Creat: ${data.creatinine || '-'} mg/dL | Urea: ${data.urea || '-'} mg/dL | Uric Acid: ${data.uricAcid || '-'} mg/dL`;
    if (calcs.egfr && calcs.egfr.value !== null && Number.isFinite(calcs.egfr.value)) {
      s += ` | eGFR (CKD-EPI): ${calcs.egfr.value} mL/min/1.73m² (${calcs.egfr.stage})`;
    }
    parts.push(s);
  }

  // Lipids
  if (data.totalCholesterol || data.triglycerides || data.hdl || data.ldl || data.vldl) {
    let s = `LIPIDS: TC: ${data.totalCholesterol || '-'} | TG: ${data.triglycerides || '-'} | HDL: ${data.hdl || '-'}`;
    if (data.ldl) {
      s += ` | LDL: ${data.ldl} mg/dL`;
    } else if (calcs.ldl?.value !== undefined && calcs.ldl?.value !== null) {
      s += ` | Calc LDL: ${calcs.ldl.value} mg/dL`;
    } else if (calcs.ldl?.invalidReason) {
      s += ` | LDL: Incalculable (${calcs.ldl.invalidReason})`;
    }
    if (data.vldl) {
      s += ` | VLDL: ${data.vldl} mg/dL`;
    } else if (calcs.vldl?.value) {
      s += ` | VLDL: ${calcs.vldl.value}`;
    }
    if (calcs.cardiacRiskRatio?.value) s += ` | Cardiac Risk: ${calcs.cardiacRiskRatio.value}`;
    parts.push(s);
  }

  // Liver
  if (data.totalBilirubin || data.directBilirubin || data.indirectBilirubin || data.ast || data.alt || data.albumin) {
    let s = `LIVER: TB: ${data.totalBilirubin || '-'} | DB: ${data.directBilirubin || '-'}`;
    if (data.indirectBilirubin) {
      s += ` | Indir Bil: ${data.indirectBilirubin} mg/dL`;
    } else if (calcs.indirectBilirubin?.value !== undefined && calcs.indirectBilirubin?.value !== null) {
      s += ` | Indir Bil: ${calcs.indirectBilirubin.value} mg/dL`;
    }
    s += ` | AST: ${data.ast || '-'} | ALT: ${data.alt || '-'} | ALP: ${data.alp || '-'} | Alb: ${data.albumin || '-'}`;
    if (calcs.deRitisRatio?.value) {
      s += ` | De Ritis (AST/ALT): ${calcs.deRitisRatio.value}`;
    }
    if (calcs.agRatio?.value) {
      s += ` | A/G Ratio: ${calcs.agRatio.value}`;
    }
    parts.push(s);
  }

  // Electrolytes
  if (data.sodium || data.potassium || data.chloride || data.bicarbonate || data.calcium) {
    let s = `ELECTROLYTES: Na: ${data.sodium || '-'} | K: ${data.potassium || '-'} | Cl: ${data.chloride || '-'} | HCO3: ${data.bicarbonate || '-'} | Ca: ${data.calcium || '-'}`;
    if (calcs.anionGap?.value !== undefined) {
      s += ` | Anion Gap: ${calcs.anionGap.value} (${calcs.anionGap.interpretation || ''})`;
    }
    if (calcs.correctedCalcium?.value !== undefined) {
      s += ` | Corr Ca: ${calcs.correctedCalcium.value} mg/dL`;
    }
    parts.push(s);
  }

  // Diabetes & Endocrine
  if (data.fbs || data.hba1c || data.tsh) {
    let s = `METABOLIC: FBS: ${data.fbs || '-'} mg/dL | HbA1c: ${data.hba1c || '-'} %`;
    if (calcs.eag?.value) {
      s += ` | eAG: ${calcs.eag.value} mg/dL`;
    }
    if (calcs.homaIr?.value) {
      s += ` | HOMA-IR: ${calcs.homaIr.value} (${calcs.homaIr.interpretation || ''})`;
    }
    if (data.tsh) s += ` | TSH: ${data.tsh} uIU/mL`;
    parts.push(s);
  }

  if (data.notes && data.notes.trim()) {
    parts.push(`NOTES: ${data.notes.trim()}`);
  }

  return parts.join('\n');
}

export function parseChemistry(raw: string): ChemistryData {
  if (!raw || !raw.includes('CHEMISTRY')) return { ...DEFAULT_CHEMISTRY_DATA };

  const parsed = { ...DEFAULT_CHEMISTRY_DATA };
  const lines = raw.split('\n');

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('RENAL:')) {
      const cMatch = trimmed.match(/Creat:\s*([^\s|]+)/i);
      if (cMatch && cMatch[1] !== '-') parsed.creatinine = cMatch[1];
      const uMatch = trimmed.match(/Urea:\s*([^\s|]+)/i);
      if (uMatch && uMatch[1] !== '-') parsed.urea = uMatch[1];
      const uaMatch = trimmed.match(/Uric Acid:\s*([^\s|]+)/i);
      if (uaMatch && uaMatch[1] !== '-') parsed.uricAcid = uaMatch[1];
    } else if (trimmed.startsWith('LIPIDS:')) {
      const tcMatch = trimmed.match(/TC:\s*([^\s|]+)/i);
      if (tcMatch && tcMatch[1] !== '-') parsed.totalCholesterol = tcMatch[1];
      const tgMatch = trimmed.match(/TG:\s*([^\s|]+)/i);
      if (tgMatch && tgMatch[1] !== '-') parsed.triglycerides = tgMatch[1];
      const hdlMatch = trimmed.match(/HDL:\s*([^\s|]+)/i);
      if (hdlMatch && hdlMatch[1] !== '-') parsed.hdl = hdlMatch[1];
      const ldlMatch = trimmed.match(/LDL:\s*([^\s|]+)/i);
      if (ldlMatch && ldlMatch[1] !== '-') parsed.ldl = ldlMatch[1];
      const vldlMatch = trimmed.match(/VLDL:\s*([^\s|]+)/i);
      if (vldlMatch && vldlMatch[1] !== '-') parsed.vldl = vldlMatch[1];
    } else if (trimmed.startsWith('LIVER:')) {
      const tbMatch = trimmed.match(/TB:\s*([^\s|]+)/i);
      if (tbMatch && tbMatch[1] !== '-') parsed.totalBilirubin = tbMatch[1];
      const dbMatch = trimmed.match(/DB:\s*([^\s|]+)/i);
      if (dbMatch && dbMatch[1] !== '-') parsed.directBilirubin = dbMatch[1];
      const indirMatch = trimmed.match(/Indir Bil:\s*([^\s|]+)/i);
      if (indirMatch && indirMatch[1] !== '-') parsed.indirectBilirubin = indirMatch[1];
      const astMatch = trimmed.match(/AST:\s*([^\s|]+)/i);
      if (astMatch && astMatch[1] !== '-') parsed.ast = astMatch[1];
      const altMatch = trimmed.match(/ALT:\s*([^\s|]+)/i);
      if (altMatch && altMatch[1] !== '-') parsed.alt = altMatch[1];
      const albMatch = trimmed.match(/Alb:\s*([^\s|]+)/i);
      if (albMatch && albMatch[1] !== '-') parsed.albumin = albMatch[1];
    } else if (trimmed.startsWith('ELECTROLYTES:')) {
      const naMatch = trimmed.match(/Na:\s*([^\s|]+)/i);
      if (naMatch && naMatch[1] !== '-') parsed.sodium = naMatch[1];
      const kMatch = trimmed.match(/K:\s*([^\s|]+)/i);
      if (kMatch && kMatch[1] !== '-') parsed.potassium = kMatch[1];
      const clMatch = trimmed.match(/Cl:\s*([^\s|]+)/i);
      if (clMatch && clMatch[1] !== '-') parsed.chloride = clMatch[1];
      const hco3Match = trimmed.match(/HCO3:\s*([^\s|]+)/i);
      if (hco3Match && hco3Match[1] !== '-') parsed.bicarbonate = hco3Match[1];
      const caMatch = trimmed.match(/Ca:\s*([^\s|]+)/i);
      if (caMatch && caMatch[1] !== '-') parsed.calcium = caMatch[1];
    } else if (trimmed.startsWith('METABOLIC:')) {
      const fbsMatch = trimmed.match(/FBS:\s*([^\s|]+)/i);
      if (fbsMatch && fbsMatch[1] !== '-') parsed.fbs = fbsMatch[1];
      const a1cMatch = trimmed.match(/HbA1c:\s*([^\s|]+)/i);
      if (a1cMatch && a1cMatch[1] !== '-') parsed.hba1c = a1cMatch[1];
      const tshMatch = trimmed.match(/TSH:\s*([^\s|]+)/i);
      if (tshMatch && tshMatch[1] !== '-') parsed.tsh = tshMatch[1];
    } else if (trimmed.startsWith('NOTES:')) {
      parsed.notes = trimmed.replace('NOTES:', '').trim();
    }
  }

  return parsed;
}

interface ChemistryModalProps {
  isOpen: boolean;
  onClose: () => void;
  sample: any;
  initialValue?: string;
  onSave: (serialized: string, isAbnormal: boolean) => Promise<void>;
}

export default function ChemistryModal({
  isOpen,
  onClose,
  sample,
  initialValue,
  onSave
}: ChemistryModalProps) {
  const toast = useToast();
  const [data, setData] = useState<ChemistryData>(DEFAULT_CHEMISTRY_DATA);
  const [saving, setSaving] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Seamless Numpad Navigation across all 25 chemistry parameters
  const TOTAL_FIELDS = 25;
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      if (e.key === 'Enter' && e.shiftKey) {
        e.preventDefault();
        const prevIdx = index > 0 ? index - 1 : TOTAL_FIELDS - 1;
        inputRefs.current[prevIdx]?.focus();
        inputRefs.current[prevIdx]?.select();
        return;
      }
      e.preventDefault();
      const nextIdx = index < TOTAL_FIELDS - 1 ? index + 1 : 0;
      inputRefs.current[nextIdx]?.focus();
      inputRefs.current[nextIdx]?.select();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx = index > 0 ? index - 1 : TOTAL_FIELDS - 1;
      inputRefs.current[prevIdx]?.focus();
      inputRefs.current[prevIdx]?.select();
    }
  };

  const parseNum = (v?: string | null) => {
    const parsed = parseClinicalNumericValue(v);
    return parsed.value === null ? NaN : parsed.value;
  };

  // Live Auto-Calculation on Keystroke for Lipids (VLDL & LDL) (AUD-82/AUD-83)
  const handleLipidChange = (field: 'totalCholesterol' | 'triglycerides' | 'hdl' | 'ldl' | 'vldl', val: string) => {
    const cleanVal = toEnglishDigits(val);
    const nextData = { ...data, [field]: cleanVal };
    const tc = parseNum(field === 'totalCholesterol' ? cleanVal : nextData.totalCholesterol);
    const tg = parseNum(field === 'triglycerides' ? cleanVal : nextData.triglycerides);
    const hdl = parseNum(field === 'hdl' ? cleanVal : nextData.hdl);

    if (field !== 'vldl') {
      if (!isNaN(tg) && tg >= 0 && tg < 400) {
        nextData.vldl = (tg / 5).toFixed(1);
      } else {
        nextData.vldl = '';
      }
    }

    // LDL = Total - HDL - (TG / 5) (if TG < 400 and LDL >= 10; otherwise clear stale calculated LDL!)
    if (field !== 'ldl') {
      if (!isNaN(tc) && !isNaN(hdl) && !isNaN(tg) && tc >= 0 && hdl >= 0 && tg >= 0 && tg < 400) {
        const calcLdl = tc - hdl - (tg / 5);
        nextData.ldl = calcLdl >= 10 ? calcLdl.toFixed(1) : '';
      } else {
        nextData.ldl = '';
      }
    }
    setData(nextData);
  };

  // Live Auto-Calculation on Keystroke for Indirect Bilirubin (AUD-82/AUD-83)
  const handleBilirubinChange = (field: 'totalBilirubin' | 'directBilirubin' | 'indirectBilirubin', val: string) => {
    const cleanVal = toEnglishDigits(val);
    const nextData = { ...data, [field]: cleanVal };
    const tb = parseNum(field === 'totalBilirubin' ? cleanVal : nextData.totalBilirubin);
    const db = parseNum(field === 'directBilirubin' ? cleanVal : nextData.directBilirubin);

    if (field !== 'indirectBilirubin') {
      if (!isNaN(tb) && !isNaN(db) && tb >= 0 && db >= 0 && tb >= db) {
        nextData.indirectBilirubin = (tb - db).toFixed(2);
      } else {
        nextData.indirectBilirubin = '';
      }
    }
    setData(nextData);
  };

  // AUD-83: Never fabricate age 45 when patient age is 0 (infant) or missing
  const rawAge = sample?.patient?.ageYears ?? sample?.patient?.age;
  const parsedAge =
    rawAge !== undefined && rawAge !== null && String(rawAge).trim() !== ''
      ? parseInt(toEnglishDigits(String(rawAge)), 10)
      : NaN;
  const patientAge: number | undefined = Number.isFinite(parsedAge) && parsedAge >= 0 ? parsedAge : undefined;
  const normalizedG = normalizeClinicalGender(sample?.patient?.gender);
  const patientGender: 'MALE' | 'FEMALE' = normalizedG === 'FEMALE' ? 'FEMALE' : 'MALE';

  useEffect(() => {
    if (isOpen) {
      if (initialValue && initialValue.includes('CHEMISTRY')) {
        setData(parseChemistry(initialValue));
      } else {
        setData({ ...DEFAULT_CHEMISTRY_DATA });
      }
    }
  }, [isOpen, initialValue]);

  if (!isOpen) return null;

  // Real-time calculation inputs
  const optNum = (s: string) => {
    if (!s || !s.trim()) return undefined;
    const n = parseNum(s);
    return Number.isFinite(n) ? n : undefined;
  };
  const inputs: CalculationInputs = {
    age: patientAge,
    gender: patientGender,
    creatinine: optNum(data.creatinine),
    totalCholesterol: optNum(data.totalCholesterol),
    hdl: optNum(data.hdl),
    triglycerides: optNum(data.triglycerides),
    totalBilirubin: optNum(data.totalBilirubin),
    directBilirubin: optNum(data.directBilirubin),
    sodium: optNum(data.sodium),
    potassium: optNum(data.potassium),
    chloride: optNum(data.chloride),
    bicarbonate: optNum(data.bicarbonate),
    calcium: optNum(data.calcium),
    albumin: optNum(data.albumin),
    totalProtein: optNum(data.totalProtein),
    ast: optNum(data.ast),
    alt: optNum(data.alt),
    fbs: optNum(data.fbs),
    hba1c: optNum(data.hba1c),
    fastingInsulin: optNum(data.fastingInsulin),
  };

  const calcs = calculateAll(inputs);

  // Panic flags (AUD-83: NEVER evaluate blank inputs as 0!)
  const fbsPanic = data.fbs.trim() ? evaluatePanicFlag('FBS', data.fbs, patientAge, patientGender, 'mg/dL') : { isPanic: false };
  const kPanic = data.potassium.trim() ? evaluatePanicFlag('POTASSIUM', data.potassium, patientAge, patientGender, 'mmol/L') : { isPanic: false };
  const naPanic = data.sodium.trim() ? evaluatePanicFlag('SODIUM', data.sodium, patientAge, patientGender, 'mmol/L') : { isPanic: false };
  const caPanic = data.calcium.trim() ? evaluatePanicFlag('CALCIUM', data.calcium, patientAge, patientGender, 'mg/dL') : { isPanic: false };
  const hasCriticalPanic = fbsPanic.isPanic || kPanic.isPanic || naPanic.isPanic || caPanic.isPanic;

  const isAbnormal = 
    hasCriticalPanic ||
    (parseNum(data.creatinine) > 1.2) ||
    (parseNum(data.fbs) > 110) ||
    (parseNum(data.totalCholesterol) > 200) ||
    (parseNum(data.ast) > 40) ||
    (parseNum(data.alt) > 40);

  const handleSave = async () => {
    try {
      setSaving(true);
      const serialized = serializeChemistry(data, calcs);
      await onSave(serialized, isAbnormal);
      toast.success('تم حفظ نتائج الفحوصات الكيميائية بنجاح', 'تم الحفظ');
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'فشل حفظ النتائج', 'خطأ');
    } finally {
      setSaving(false);
    }
  };

  const chemCardStyle: React.CSSProperties = {
    padding: '16px',
    borderRadius: '12px',
    border: '1px solid var(--border-color, #e2e8f0)',
    background: 'var(--bg-card-subtle, #f8fafc)',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  };

  const chemLabelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '12px',
    fontWeight: 700,
    color: 'var(--text-muted, #475569)',
    marginBottom: '5px',
  };

  const chemInputStyle: React.CSSProperties = {
    width: '100%',
    height: '36px',
    padding: '0 10px',
    borderRadius: '8px',
    border: '1px solid var(--border-color, #cbd5e1)',
    background: 'var(--bg-input, #ffffff)',
    color: 'var(--text-main, #0f172a)',
    fontWeight: 700,
    fontSize: '12.5px',
    outline: 'none',
    boxSizing: 'border-box',
  };

  const chemRefStyle: React.CSSProperties = {
    display: 'block',
    marginTop: '3px',
    fontSize: '10.5px',
    color: 'var(--text-muted, #94a3b8)',
  };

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
        padding: '16px',
        background: 'rgba(15, 23, 42, 0.78)',
        backdropFilter: 'blur(6px)',
      }}
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--bg-card, #ffffff)',
          color: 'var(--text-main, #0f172a)',
          borderRadius: '16px',
          boxShadow: '0 25px 60px -12px rgba(15, 23, 42, 0.45)',
          border: '1px solid var(--border-color, #e2e8f0)',
          width: '100%',
          maxWidth: '1120px',
          maxHeight: '94vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          fontFamily: 'inherit',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 22px',
            borderBottom: '1px solid var(--border-color, #e2e8f0)',
            background: 'var(--bg-card-subtle, #f8fafc)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '12px',
                background: 'rgba(37, 99, 235, 0.12)',
                color: '#2563eb',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              <Zap size={20} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 900, color: 'var(--text-main, #0f172a)' }}>
                  محطة الكيمياء السريرية والغدد الصماء (Chemistry Workstation)
                </h2>
                {hasCriticalPanic ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '2px 10px',
                      borderRadius: '999px',
                      fontSize: '11px',
                      fontWeight: 800,
                      background: '#e11d48',
                      color: '#ffffff',
                    }}
                  >
                    <AlertOctagon size={12} /> قيمة خطيرة مهددة للحياة (PANIC VALUE)
                  </span>
                ) : isAbnormal ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '2px 10px',
                      borderRadius: '999px',
                      fontSize: '11px',
                      fontWeight: 800,
                      background: 'rgba(217, 119, 6, 0.12)',
                      color: '#d97706',
                      border: '1px solid rgba(217, 119, 6, 0.3)',
                    }}
                  >
                    <AlertTriangle size={12} /> غير طبيعي (Abnormal)
                  </span>
                ) : (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '2px 10px',
                      borderRadius: '999px',
                      fontSize: '11px',
                      fontWeight: 800,
                      background: 'rgba(5, 150, 105, 0.12)',
                      color: '#059669',
                      border: '1px solid rgba(5, 150, 105, 0.3)',
                    }}
                  >
                    <Check size={12} /> طبيعي (Normal)
                  </span>
                )}
              </div>
              <p style={{ margin: '3px 0 0 0', fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>
                المريض: <strong style={{ color: 'var(--text-main, #1e293b)' }}>{sample?.patient?.name || 'غير محدد'}</strong> |{' '}
                العمر: <strong style={{ color: 'var(--text-main, #1e293b)' }}>{patientAge} سنة ({patientGender === 'FEMALE' ? 'أنثى' : 'ذكر'})</strong>
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              onClick={() => {
                setData({ ...CHEMISTRY_NORMAL_PRESET });
                toast.success('تمت التعبئة بقيم مرجعية طبيعية نموذجية', 'تطبيق سريع');
              }}
              type="button"
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 700,
                background: 'var(--bg-card, #ffffff)',
                color: 'var(--text-main, #334155)',
                border: '1px solid var(--border-color, #cbd5e1)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                cursor: 'pointer',
              }}
            >
              <RotateCcw size={14} />
              <span>افتراضي</span>
            </button>
            <button
              onClick={onClose}
              type="button"
              aria-label="إغلاق"
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '8px',
                background: 'var(--bg-card, #ffffff)',
                color: 'var(--text-muted, #64748b)',
                border: '1px solid var(--border-color, #cbd5e1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Panic Alert Banner */}
        {hasCriticalPanic && (
          <div
            style={{
              background: '#e11d48',
              color: '#ffffff',
              padding: '10px 22px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              fontSize: '12px',
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <AlertTriangle size={16} color="#fde68a" />
              <span>
                تنبيه سريري فوري (Critical Panic Value):
                {fbsPanic.isPanic && ` [FBS: ${data.fbs} mg/dL (حد الخطر: < 45 أو > 450)]`}
                {kPanic.isPanic && ` [Potassium: ${data.potassium} mmol/L (حد الخطر: < 2.8 أو > 6.2)]`}
                {naPanic.isPanic && ` [Sodium: ${data.sodium} mmol/L (حد الخطر: < 120 أو > 160)]`}
                {caPanic.isPanic && ` [Calcium: ${data.calcium} mg/dL (حد الخطر: < 6.5 أو > 13.0)]`}
              </span>
            </div>
            <span style={{ background: 'rgba(255, 255, 255, 0.2)', padding: '2px 8px', borderRadius: '4px', fontSize: '10px', textTransform: 'uppercase' }}>
              Urgent
            </span>
          </div>
        )}

        {/* Form Body */}
        <div
          style={{
            padding: '20px 22px',
            overflowY: 'auto',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: '18px',
            fontSize: '13px',
          }}
        >
          {/* Section 1: Renal Function & eGFR */}
          <div style={chemCardStyle}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                borderBottom: '1px solid var(--border-color, #e2e8f0)',
                paddingBottom: '8px',
              }}
            >
              <h3 style={{ margin: 0, fontWeight: 900, color: 'var(--text-main, #0f172a)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px' }}>
                <span style={{ width: '24px', height: '24px', borderRadius: '6px', background: 'rgba(37, 99, 235, 0.12)', color: '#2563eb', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px' }}>
                  1
                </span>
                <span>وظائف الكلى والمعادلة التقديرية (Renal Panel &amp; eGFR 2021 CKD-EPI)</span>
              </h3>
              {calcs.egfr && (
                <div style={{ fontSize: '12px', padding: '4px 10px', borderRadius: '8px', background: calcs.egfr.value !== null ? '#2563eb' : '#475569', color: '#ffffff', fontWeight: 700 }}>
                  {calcs.egfr.value !== null ? (
                    <>معدل الفلترة الكلوية (eGFR): <strong>{calcs.egfr.value} mL/min</strong> ({calcs.egfr.stage})</>
                  ) : (
                    <>eGFR: <strong>{calcs.egfr.note || 'Not applicable (< 18 yrs)'}</strong></>
                  )}
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
              <div>
                <label style={chemLabelStyle}>Serum Creatinine (mg/dL)</label>
                <input
                  ref={el => { inputRefs.current[0] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.creatinine}
                  onChange={e => setData({ ...data, creatinine: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 0)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 0.6 - 1.2 mg/dL</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Blood Urea (mg/dL)</label>
                <input
                  ref={el => { inputRefs.current[1] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.urea}
                  onChange={e => setData({ ...data, urea: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 1)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 15 - 45 mg/dL</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Uric Acid (mg/dL)</label>
                <input
                  ref={el => { inputRefs.current[2] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.uricAcid}
                  onChange={e => setData({ ...data, uricAcid: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 2)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 3.5 - 7.2 mg/dL</span>
              </div>
            </div>
          </div>

          {/* Section 2: Lipid Profile & Friedewald Equation */}
          <div style={chemCardStyle}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                borderBottom: '1px solid var(--border-color, #e2e8f0)',
                paddingBottom: '8px',
              }}
            >
              <h3 style={{ margin: 0, fontWeight: 900, color: 'var(--text-main, #0f172a)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px' }}>
                <span style={{ width: '24px', height: '24px', borderRadius: '6px', background: 'rgba(217, 119, 6, 0.12)', color: '#d97706', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px' }}>
                  2
                </span>
                <span>فحص الدهون ومعادلة فرايدفالد (Lipid Profile &amp; Friedewald Equation)</span>
              </h3>
              {data.ldl ? (
                <div style={{ fontSize: '12px', padding: '4px 10px', borderRadius: '8px', background: '#059669', color: '#ffffff', fontWeight: 700 }}>
                  الكوليسترول الضار (LDL): <strong>{data.ldl} mg/dL</strong>
                </div>
              ) : calcs.ldl?.value !== undefined && calcs.ldl?.value !== null ? (
                <div style={{ fontSize: '12px', padding: '4px 10px', borderRadius: '8px', background: '#059669', color: '#ffffff', fontWeight: 700 }}>
                  الكوليسترول الضار المحسوب (Calc LDL): <strong>{calcs.ldl.value} mg/dL</strong>
                </div>
              ) : calcs.ldl?.invalidReason ? (
                <div style={{ fontSize: '12px', padding: '4px 10px', borderRadius: '8px', background: '#ffe4e6', color: '#be123c', fontWeight: 700, border: '1px solid #fecdd3', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <AlertTriangle size={12} /> يتعذر حساب LDL: {calcs.ldl.invalidReason}
                </div>
              ) : null}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
              <div>
                <label style={chemLabelStyle}>Total Cholesterol (mg/dL)</label>
                <input
                  ref={el => { inputRefs.current[3] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.totalCholesterol}
                  onChange={e => handleLipidChange('totalCholesterol', e.target.value)}
                  onKeyDown={e => handleKeyDown(e, 3)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Desirable: &lt; 200</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Triglycerides (mg/dL)</label>
                <input
                  ref={el => { inputRefs.current[4] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.triglycerides}
                  onChange={e => handleLipidChange('triglycerides', e.target.value)}
                  onKeyDown={e => handleKeyDown(e, 4)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Normal: &lt; 150</span>
              </div>

              <div>
                <label style={chemLabelStyle}>HDL Cholesterol (mg/dL)</label>
                <input
                  ref={el => { inputRefs.current[5] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.hdl}
                  onChange={e => handleLipidChange('hdl', e.target.value)}
                  onKeyDown={e => handleKeyDown(e, 5)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: &gt; 40 mg/dL</span>
              </div>

              <div>
                <label style={chemLabelStyle}>LDL (Calc / Measured)</label>
                <input
                  ref={el => { inputRefs.current[6] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.ldl}
                  onChange={e => handleLipidChange('ldl', e.target.value)}
                  onKeyDown={e => handleKeyDown(e, 6)}
                  onFocus={e => e.target.select()}
                  placeholder="محسوب / مباشر"
                  style={{
                    ...chemInputStyle,
                    borderColor: 'rgba(16, 185, 129, 0.45)',
                    background: 'rgba(16, 185, 129, 0.08)',
                    color: '#047857',
                  }}
                />
                <span style={chemRefStyle}>Optimal: &lt; 100</span>
              </div>

              <div>
                <label style={chemLabelStyle}>VLDL (TG / 5)</label>
                <input
                  ref={el => { inputRefs.current[7] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.vldl}
                  onChange={e => handleLipidChange('vldl', e.target.value)}
                  onKeyDown={e => handleKeyDown(e, 7)}
                  onFocus={e => e.target.select()}
                  placeholder="TG / 5"
                  style={{
                    ...chemInputStyle,
                    borderColor: 'rgba(245, 158, 11, 0.45)',
                    background: 'rgba(245, 158, 11, 0.08)',
                    color: '#b45309',
                  }}
                />
                <span style={chemRefStyle}>Ref: &lt; 30 mg/dL</span>
              </div>
            </div>
          </div>

          {/* Section 3: Electrolytes & Anion Gap */}
          <div style={chemCardStyle}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                borderBottom: '1px solid var(--border-color, #e2e8f0)',
                paddingBottom: '8px',
              }}
            >
              <h3 style={{ margin: 0, fontWeight: 900, color: 'var(--text-main, #0f172a)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px' }}>
                <span style={{ width: '24px', height: '24px', borderRadius: '6px', background: 'rgba(16, 185, 129, 0.12)', color: '#059669', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px' }}>
                  3
                </span>
                <span>الأملاح والفجوة الأيونية (Electrolytes &amp; Anion Gap)</span>
              </h3>
              {calcs.anionGap?.value !== undefined && (
                <div style={{ fontSize: '12px', padding: '4px 10px', borderRadius: '8px', background: '#7c3aed', color: '#ffffff', fontWeight: 700 }}>
                  الفجوة الأيونية (Anion Gap): <strong>{calcs.anionGap.value} mmol/L</strong> ({calcs.anionGap.interpretation || 'Normal'})
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
              <div>
                <label style={chemLabelStyle}>Sodium Na+ (mmol/L)</label>
                <input
                  ref={el => { inputRefs.current[8] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.sodium}
                  onChange={e => setData({ ...data, sodium: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 8)}
                  onFocus={e => e.target.select()}
                  style={{
                    ...chemInputStyle,
                    borderColor: naPanic.isPanic ? '#ef4444' : 'var(--border-color, #cbd5e1)',
                    background: naPanic.isPanic ? 'rgba(239, 68, 68, 0.08)' : 'var(--bg-input, #ffffff)',
                    color: naPanic.isPanic ? '#be123c' : 'var(--text-main, #0f172a)',
                  }}
                />
                <span style={chemRefStyle}>Ref: 135 - 145</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Potassium K+ (mmol/L)</label>
                <input
                  ref={el => { inputRefs.current[9] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.potassium}
                  onChange={e => setData({ ...data, potassium: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 9)}
                  onFocus={e => e.target.select()}
                  style={{
                    ...chemInputStyle,
                    borderColor: kPanic.isPanic ? '#ef4444' : 'var(--border-color, #cbd5e1)',
                    background: kPanic.isPanic ? 'rgba(239, 68, 68, 0.08)' : 'var(--bg-input, #ffffff)',
                    color: kPanic.isPanic ? '#be123c' : 'var(--text-main, #0f172a)',
                  }}
                />
                <span style={chemRefStyle}>Ref: 3.5 - 5.1</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Chloride Cl- (mmol/L)</label>
                <input
                  ref={el => { inputRefs.current[10] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.chloride}
                  onChange={e => setData({ ...data, chloride: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 10)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 98 - 107</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Bicarbonate HCO3-</label>
                <input
                  ref={el => { inputRefs.current[11] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.bicarbonate}
                  onChange={e => setData({ ...data, bicarbonate: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 11)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 22 - 29</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Calcium Total (mg/dL)</label>
                <input
                  ref={el => { inputRefs.current[12] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.calcium}
                  onChange={e => setData({ ...data, calcium: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 12)}
                  onFocus={e => e.target.select()}
                  style={{
                    ...chemInputStyle,
                    borderColor: caPanic.isPanic ? '#ef4444' : 'var(--border-color, #cbd5e1)',
                    background: caPanic.isPanic ? 'rgba(239, 68, 68, 0.08)' : 'var(--bg-input, #ffffff)',
                    color: caPanic.isPanic ? '#be123c' : 'var(--text-main, #0f172a)',
                  }}
                />
                <span style={chemRefStyle}>Ref: 8.5 - 10.5</span>
              </div>
            </div>
          </div>

          {/* Section 4: Liver Functions (LFT) & De Ritis */}
          <div style={chemCardStyle}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                borderBottom: '1px solid var(--border-color, #e2e8f0)',
                paddingBottom: '8px',
              }}
            >
              <h3 style={{ margin: 0, fontWeight: 900, color: 'var(--text-main, #0f172a)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px' }}>
                <span style={{ width: '24px', height: '24px', borderRadius: '6px', background: 'rgba(225, 29, 72, 0.12)', color: '#e11d48', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px' }}>
                  4
                </span>
                <span>وظائف الكبد ونسبة ديريتيس (Liver Function Panel &amp; De Ritis AST/ALT)</span>
              </h3>
              {(data.indirectBilirubin || calcs.indirectBilirubin?.value !== undefined) && (
                <div style={{ fontSize: '12px', padding: '4px 10px', borderRadius: '8px', background: 'var(--bg-card, #ffffff)', color: 'var(--text-main, #334155)', fontWeight: 700, border: '1px solid var(--border-color, #cbd5e1)' }}>
                  البيليروبين غير المباشر: <strong>{data.indirectBilirubin || calcs.indirectBilirubin?.value} mg/dL</strong>
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: '10px' }}>
              <div>
                <label style={chemLabelStyle}>Total Bilirubin</label>
                <input
                  ref={el => { inputRefs.current[13] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.totalBilirubin}
                  onChange={e => handleBilirubinChange('totalBilirubin', e.target.value)}
                  onKeyDown={e => handleKeyDown(e, 13)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 0.2 - 1.2</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Direct Bilirubin</label>
                <input
                  ref={el => { inputRefs.current[14] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.directBilirubin}
                  onChange={e => handleBilirubinChange('directBilirubin', e.target.value)}
                  onKeyDown={e => handleKeyDown(e, 14)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 0.0 - 0.3</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Indir Bil (محسوب)</label>
                <input
                  ref={el => { inputRefs.current[15] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.indirectBilirubin}
                  onChange={e => handleBilirubinChange('indirectBilirubin', e.target.value)}
                  onKeyDown={e => handleKeyDown(e, 15)}
                  onFocus={e => e.target.select()}
                  placeholder="TB - DB"
                  style={{
                    ...chemInputStyle,
                    borderColor: 'rgba(245, 158, 11, 0.45)',
                    background: 'rgba(245, 158, 11, 0.08)',
                    color: '#b45309',
                  }}
                />
                <span style={chemRefStyle}>Ref: 0.2 - 0.8</span>
              </div>

              <div>
                <label style={chemLabelStyle}>AST / GOT (U/L)</label>
                <input
                  ref={el => { inputRefs.current[16] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.ast}
                  onChange={e => setData({ ...data, ast: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 16)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: &lt; 38</span>
              </div>

              <div>
                <label style={chemLabelStyle}>ALT / GPT (U/L)</label>
                <input
                  ref={el => { inputRefs.current[17] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.alt}
                  onChange={e => setData({ ...data, alt: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 17)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: &lt; 41</span>
              </div>

              <div>
                <label style={chemLabelStyle}>ALP (U/L)</label>
                <input
                  ref={el => { inputRefs.current[18] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.alp}
                  onChange={e => setData({ ...data, alp: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 18)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 40 - 130</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Total Protein</label>
                <input
                  ref={el => { inputRefs.current[19] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.totalProtein}
                  onChange={e => setData({ ...data, totalProtein: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 19)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 6.4 - 8.3</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Albumin (g/dL)</label>
                <input
                  ref={el => { inputRefs.current[20] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.albumin}
                  onChange={e => setData({ ...data, albumin: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 20)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 3.5 - 5.0</span>
              </div>
            </div>
          </div>

          {/* Section 5: Glucose & Diabetes Monitoring */}
          <div style={chemCardStyle}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                borderBottom: '1px solid var(--border-color, #e2e8f0)',
                paddingBottom: '8px',
              }}
            >
              <h3 style={{ margin: 0, fontWeight: 900, color: 'var(--text-main, #0f172a)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px' }}>
                <span style={{ width: '24px', height: '24px', borderRadius: '6px', background: 'rgba(13, 148, 136, 0.12)', color: '#0d9488', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px' }}>
                  5
                </span>
                <span>فحوصات السكري والغدد الصماء (Metabolic, Diabetes &amp; Thyroid)</span>
              </h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                {calcs.eag?.value ? (
                  <div style={{ fontSize: '12px', padding: '4px 10px', borderRadius: '8px', background: '#0d9488', color: '#ffffff', fontWeight: 700 }}>
                    السكر التقديري (eAG): <strong>{calcs.eag.value} mg/dL</strong>
                  </div>
                ) : null}
                {calcs.homaIr && calcs.homaIr.value > 0 ? (
                  <div
                    style={{
                      fontSize: '12px',
                      padding: '4px 10px',
                      borderRadius: '8px',
                      fontWeight: 700,
                      color: '#ffffff',
                      background:
                        calcs.homaIr.value >= 2.5
                          ? '#e11d48'
                          : calcs.homaIr.value >= 2.0
                          ? '#d97706'
                          : '#059669',
                    }}
                    title={calcs.homaIr.interpretation}
                  >
                    مقاومة الأنسولين (HOMA-IR): <strong dir="ltr">{calcs.homaIr.value.toFixed(2)}</strong>
                  </div>
                ) : null}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
              <div>
                <label style={chemLabelStyle}>Fasting Blood Sugar (mg/dL)</label>
                <input
                  ref={el => { inputRefs.current[21] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.fbs}
                  onChange={e => setData({ ...data, fbs: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 21)}
                  onFocus={e => e.target.select()}
                  style={{
                    ...chemInputStyle,
                    fontWeight: 800,
                    borderColor: fbsPanic.isPanic ? '#ef4444' : 'var(--border-color, #cbd5e1)',
                    background: fbsPanic.isPanic ? 'rgba(239, 68, 68, 0.08)' : 'var(--bg-input, #ffffff)',
                    color: fbsPanic.isPanic ? '#be123c' : 'var(--text-main, #0f172a)',
                  }}
                />
                <span style={chemRefStyle}>Normal: 70 - 110</span>
              </div>

              <div>
                <label style={chemLabelStyle}>HbA1c (%)</label>
                <input
                  ref={el => { inputRefs.current[22] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.hba1c}
                  onChange={e => setData({ ...data, hba1c: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 22)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Normal: &lt; 5.7 %</span>
              </div>

              <div>
                <label style={chemLabelStyle}>Fasting Insulin (uIU/mL)</label>
                <input
                  ref={el => { inputRefs.current[23] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.fastingInsulin}
                  onChange={e => setData({ ...data, fastingInsulin: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 23)}
                  onFocus={e => e.target.select()}
                  placeholder="اختياري"
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 2.6 - 24.9</span>
              </div>

              <div>
                <label style={chemLabelStyle}>TSH (uIU/mL)</label>
                <input
                  ref={el => { inputRefs.current[24] = el; }}
                  type="text"
                  dir="ltr"
                  value={data.tsh}
                  onChange={e => setData({ ...data, tsh: e.target.value })}
                  onKeyDown={e => handleKeyDown(e, 24)}
                  onFocus={e => e.target.select()}
                  style={chemInputStyle}
                />
                <span style={chemRefStyle}>Ref: 0.4 - 4.2</span>
              </div>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label style={chemLabelStyle}>
              ملاحظات وتوصيات أخصائي الكيمياء السريرية (Biochemist Notes)
            </label>
            <textarea
              rows={2}
              value={data.notes}
              onChange={e => setData({ ...data, notes: e.target.value })}
              style={{
                ...chemInputStyle,
                height: 'auto',
                padding: '10px',
                fontWeight: 500,
                resize: 'vertical',
              }}
              placeholder="اكتب أي ملاحظات أو تعليقات هنا..."
            />
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '14px 22px',
            borderTop: '1px solid var(--border-color, #e2e8f0)',
            background: 'var(--bg-card-subtle, #f8fafc)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            flexShrink: 0,
          }}
        >
          <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>
            الحالة عند الحفظ:{' '}
            <strong style={{ color: isAbnormal ? '#e11d48' : '#059669', fontWeight: 800 }}>
              {isAbnormal ? 'غير طبيعي (Abnormal)' : 'طبيعي (Normal)'}
            </strong>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '8px 16px',
                borderRadius: '10px',
                fontSize: '12px',
                fontWeight: 700,
                color: 'var(--text-main, #475569)',
                background: 'var(--bg-card, #ffffff)',
                border: '1px solid var(--border-color, #cbd5e1)',
                cursor: 'pointer',
              }}
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              style={{
                padding: '9px 20px',
                borderRadius: '10px',
                fontSize: '12.5px',
                fontWeight: 800,
                background: '#2563eb',
                color: '#ffffff',
                border: 'none',
                boxShadow: '0 2px 8px rgba(37, 99, 235, 0.28)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                cursor: saving ? 'not-allowed' : 'pointer',
                opacity: saving ? 0.6 : 1,
              }}
            >
              <Check size={16} />
              <span>{saving ? 'جارٍ الحفظ...' : 'حفظ نتائج الكيمياء (Save Chemistry)'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
