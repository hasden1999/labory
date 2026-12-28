'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Check,
  RotateCcw,
  Sparkles,
  User,
  Activity,
  AlertCircle,
  CheckCircle2,
  HelpCircle,
  Eye,
  FileText
} from 'lucide-react';
import { useToast } from '../Toast';
import { useLab } from '../LabContext';
import { toEnglishDigits } from '../../lib/formatters';
import { parseClinicalNumericValue } from '@lab-manager/domain';
import {
  matchAmhBracketForAge,
  resolveAmhEffectiveRanges,
} from '../../lib/specializedFormRanges';
import SpecializedRangeCustomizerModal, {
  SpecializedRangeTriggerButton,
} from './SpecializedRangeCustomizerModal';

export interface AmhAnalysisData {
  resultValue: string;
  unit: string;
  analyzer: string;
  isManual?: boolean;
  flag: string;
  interpretation: string;
  notes: string;
}

export const AMH_MANUAL_METHOD = 'MANUAL';

export function isAmhManualMethod(method: string | null | undefined): boolean {
  const normalized = String(method ?? '').trim().toUpperCase();
  return (
    normalized === '' ||
    normalized === AMH_MANUAL_METHOD ||
    normalized === 'NONE' ||
    normalized === 'NO DEVICE' ||
    normalized === 'WITHOUT DEVICE' ||
    normalized === 'MANUAL (NO DEVICE)'
  );
}

export function formatAmhReportHeading(analyzer: string | null | undefined, isManual?: boolean): string {
  if (isManual || isAmhManualMethod(analyzer)) {
    return 'Anti-Mullerian Hormone';
  }
  return `Anti-Mullerian Hormone by ${String(analyzer).trim()}`;
}

export function serializeAmhAnalysis(data: AmhAnalysisData): string {
  const cleanResult = toEnglishDigits(data.resultValue).trim();
  const flagPrefix = data.flag ? `${data.flag} ` : '';
  const manualMode = Boolean(data.isManual) || isAmhManualMethod(data.analyzer);
  const effectiveMethod = manualMode ? AMH_MANUAL_METHOD : String(data.analyzer).trim();
  return [
    '[ANTI-MULLERIAN HORMONE - AMH]',
    `METHOD: ${effectiveMethod}`,
    `RESULT: ${flagPrefix}${cleanResult} ${data.unit}`,
    data.interpretation ? `INTERPRETATION: ${data.interpretation}` : '',
    data.notes ? `NOTES: ${data.notes.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function parseAmhAnalysis(initialData?: string | null): {
  resultValue: string;
  unit: string;
  analyzer: string;
  isManual: boolean;
  flag: string;
  interpretation: string;
  notes: string;
} {
  if (!initialData || !initialData.trim()) {
    return {
      resultValue: '',
      unit: 'ng/mL',
      analyzer: 'VIDAS Autoanalyzer',
      isManual: false,
      flag: '',
      interpretation: '',
      notes: '',
    };
  }

  let nextUnit = /pmol\/l/i.test(initialData) ? 'pmol/L' : 'ng/mL';
  let nextAnalyzer = 'VIDAS Autoanalyzer';
  let nextIsManual = false;
  let nextFlag = '';
  let nextVal = '';
  let nextInterp = '';
  let nextNotes = '';

  if (initialData.includes('[ANTI-MULLERIAN HORMONE - AMH]') || initialData.includes('AMH')) {
    let hasMethodLine = false;
    const lines = initialData.split('\n');
    lines.forEach((line) => {
      const tr = line.trim();
      if (tr.toUpperCase().startsWith('METHOD:')) {
        hasMethodLine = true;
        const parsedMethod = tr.replace(/^METHOD:/i, '').trim();
        if (isAmhManualMethod(parsedMethod)) {
          nextIsManual = true;
        } else {
          nextIsManual = false;
          nextAnalyzer = parsedMethod;
        }
      } else if (tr.toUpperCase().startsWith('RESULT:')) {
        const raw = toEnglishDigits(tr.replace(/^RESULT:/i, '').trim());
        if (/pmol\/l/i.test(raw)) nextUnit = 'pmol/L';
        else if (/ng\/ml/i.test(raw)) nextUnit = 'ng/mL';
        const parts = raw.split(/\s+/);
        if (parts[0] === 'L' || parts[0] === 'H') {
          nextFlag = parts[0];
          nextVal = parts.slice(1).join(' ').replace(/(ng\/mL|pmol\/L)/gi, '').trim();
        } else {
          nextVal = raw.replace(/(ng\/mL|pmol\/L)/gi, '').trim();
        }
      } else if (tr.toUpperCase().startsWith('INTERPRETATION:')) {
        nextInterp = tr.replace(/^INTERPRETATION:/i, '').trim();
      } else if (tr.toUpperCase().startsWith('NOTES:')) {
        nextNotes = tr.replace(/^NOTES:/i, '').trim();
      }
    });
    if (!hasMethodLine && initialData.includes('[ANTI-MULLERIAN')) {
      nextIsManual = true;
    }
  } else {
    // Just plain string value (e.g. from table cell)
    const clean = toEnglishDigits(initialData).replace(/\[.*?\]/g, '').trim();
    const matchFlag = clean.match(/^([LH])\s+(.+)$/i);
    if (matchFlag) {
      nextFlag = matchFlag[1].toUpperCase();
      nextVal = matchFlag[2].replace(/(ng\/mL|pmol\/L)/gi, '').trim();
    } else {
      nextVal = clean.replace(/(ng\/mL|pmol\/L)/gi, '').trim();
    }
  }

  return {
    resultValue: nextVal,
    unit: nextUnit,
    analyzer: nextAnalyzer,
    isManual: nextIsManual,
    flag: nextFlag,
    interpretation: nextInterp,
    notes: nextNotes,
  };
}

export const AMH_AGE_INTERPRETATIONS: Array<{
  ageRange: string;
  minAge: number;
  maxAge: number;
  low: number | null;
  high: number | null;
  refText: string;
}> = [
  { ageRange: 'Under 12 years (Pediatric)', minAge: 0, maxAge: 11, low: null, high: null, refText: 'Pediatric ref. required' },
  { ageRange: 'From 12-17 years', minAge: 12, maxAge: 17, low: 1.57, high: 7.60, refText: '1.57-7.60' },
  { ageRange: 'From 18-24 years', minAge: 18, maxAge: 24, low: 2.15, high: 8.40, refText: '2.15-8.40' },
  { ageRange: 'From 25-29 years', minAge: 25, maxAge: 29, low: 1.56, high: 7.76, refText: '1.56-7.76' },
  { ageRange: 'From 30-34 years', minAge: 30, maxAge: 34, low: 1.19, high: 7.00, refText: '1.19-7.00' },
  { ageRange: 'From 35-39 years', minAge: 35, maxAge: 39, low: 0.36, high: 5.15, refText: '0.36-5.15' },
  { ageRange: 'From 40-44 years', minAge: 40, maxAge: 44, low: 0.17, high: 3.84, refText: '0.17-3.84' },
  { ageRange: '45 years and older', minAge: 45, maxAge: 150, low: 0, high: 1.15, refText: '< 1.15' },
];

export const AMH_ANALYZER_PRESETS = [
  'VIDAS Autoanalyzer',
  'Roche Cobas (ECLIA)',
  'Beckman Coulter Access',
  'Snibe Maglumi (CLIA)',
  'Snibe MAGLUMI X3 (CLIA)',
  'Mindray CL-Series',
  'Enzyme Immunoassay (ELISA)',
];

export const AMH_INTERPRETATION_OPTIONS = [
  'Diminished Ovarian Reserve (Low)',
  'Normal Ovarian Reserve',
  'Increased Ovarian Reserve (Risk of PCOS)',
  'Very Low / Menopausal Range',
  'Under Borderline / Retest Recommended'
];

interface AmhFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  sampleId?: string;
  patientName?: string | null;
  patientGender?: string | null;
  patientAge?: number | string | null;
  initialData?: string;
  onApply: (formattedResult: string, rawData: AmhAnalysisData) => void;
}

export default function AmhFormModal({
  isOpen,
  onClose,
  patientName,
  patientGender,
  patientAge,
  initialData,
  onApply,
}: AmhFormModalProps) {
  const toast = useToast();
  const { labProfile } = useLab();
  const [showRangeCustomizer, setShowRangeCustomizer] = useState(false);

  // AUD-39: Never pre-fill a fake clinical result ('0.122 L') on a new blank patient
  const [resultValue, setResultValue] = useState<string>('');
  const [unit, setUnit] = useState<string>('ng/mL');
  const [analyzer, setAnalyzer] = useState<string>('VIDAS Autoanalyzer');
  const [isManualMode, setIsManualMode] = useState<boolean>(false);
  const [manualFlag, setManualFlag] = useState<string>('');
  const [interpretation, setInterpretation] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  // Extract numerical age
  const numericAge = useMemo(() => {
    if (patientAge === undefined || patientAge === null) return null;
    const match = toEnglishDigits(String(patientAge)).match(/(\d+)/);
    return match ? parseInt(match[1], 10) : null;
  }, [patientAge]);

  const resolvedAmh = useMemo(
    () => resolveAmhEffectiveRanges(labProfile, undefined, unit === 'pmol/L'),
    [labProfile, unit]
  );

  // Find matching age bracket from active (custom or default) table
  const matchedBracket = useMemo(
    () => matchAmhBracketForAge(resolvedAmh.brackets, numericAge, resolvedAmh.mode),
    [resolvedAmh, numericAge]
  );

  // Compute calculated flag based on matched range (AUD-126: handles "< 0.01", pmol/L, and custom brackets)
  const autoFlag = useMemo(() => {
    if (!resultValue.trim() || !matchedBracket) return '';
    if (matchedBracket.low === null && matchedBracket.high === null) return '';
    const parsed = parseClinicalNumericValue(resultValue);
    if (parsed.value === null) return '';
    const valInActiveUnit = parsed.value;
    if (matchedBracket.low !== null && matchedBracket.low > 0) {
      if (valInActiveUnit < matchedBracket.low || (parsed.operator === '<' && valInActiveUnit <= matchedBracket.low)) return 'L';
    }
    if (matchedBracket.high !== null) {
      if (valInActiveUnit > matchedBracket.high || (parsed.operator === '>' && valInActiveUnit >= matchedBracket.high)) return 'H';
    }
    return 'Normal';
  }, [resultValue, matchedBracket]);

  // Parse initial data OR reset state cleanly whenever modal opens (prevents cross-patient state leakage!)
  useEffect(() => {
    if (!isOpen) return;
    const parsed = parseAmhAnalysis(initialData);
    setUnit(parsed.unit);
    setAnalyzer(parsed.analyzer);
    setIsManualMode(parsed.isManual);
    setManualFlag(parsed.flag);
    setResultValue(parsed.resultValue);
    setInterpretation(parsed.interpretation);
    setNotes(parsed.notes);
  }, [isOpen, initialData]);

  // Keep manual flag synced with autoFlag if autoFlag is detected
  useEffect(() => {
    if (autoFlag && autoFlag !== 'Normal') {
      setManualFlag(autoFlag);
      if (autoFlag === 'L') {
        setInterpretation('Diminished Ovarian Reserve (Low)');
      } else if (autoFlag === 'H') {
        setInterpretation('Increased Ovarian Reserve (Risk of PCOS)');
      }
    } else if (autoFlag === 'Normal') {
      setManualFlag('');
      setInterpretation('Normal Ovarian Reserve');
    }
  }, [autoFlag]);

  if (!isOpen) return null;

  const handleApply = () => {
    const cleanResult = toEnglishDigits(resultValue).trim();
    const rawData: AmhAnalysisData = {
      resultValue: cleanResult,
      unit,
      analyzer: isManualMode ? '' : analyzer,
      isManual: isManualMode,
      flag: manualFlag,
      interpretation,
      notes: notes.trim(),
    };
    const formatted = serializeAmhAnalysis(rawData);

    onApply(formatted, rawData);

    toast.success('تم إدراج نتائج فحص مخزون المبيض (AMH) بنجاح!', 'تم الحفظ');
    onClose();
  };

  const handlePreset = (presetVal: string, presetFlag: string, presetInterp: string) => {
    setResultValue(presetVal);
    setManualFlag(presetFlag);
    setInterpretation(presetInterp);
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
        {/* Modal Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 22px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.14)',
            background: 'linear-gradient(135deg, #0f766e 0%, #065f46 55%, #134e4a 100%)',
            color: '#ffffff',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '12px',
                background: 'rgba(255, 255, 255, 0.14)',
                border: '1px solid rgba(255, 255, 255, 0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Activity size={20} color="#6ee7b7" />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#ffffff' }}>
                  فحص هرمون مخزون المبيض (AMH)
                </h2>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    background: 'rgba(52, 211, 153, 0.2)',
                    color: '#a7f3d0',
                    padding: '2px 10px',
                    borderRadius: '999px',
                    border: '1px solid rgba(52, 211, 153, 0.35)',
                  }}
                >
                  {isManualMode ? 'Manual Assay (بدون جهاز)' : analyzer}
                </span>
              </div>
              <p style={{ margin: '3px 0 0 0', fontSize: '12px', color: 'rgba(209, 250, 229, 0.85)', fontWeight: 500 }}>
                Anti-Mullerian Hormone Assay with Age-Stratified Interpretation Table
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <SpecializedRangeTriggerButton
              formKey="amh"
              variant="darkHeader"
              onClick={() => setShowRangeCustomizer(true)}
            />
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

        {/* Patient Bar */}
        <div
          style={{
            background: 'var(--bg-card-subtle, #f8fafc)',
            padding: '10px 22px',
            borderBottom: '1px solid var(--border-color, #e2e8f0)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            fontSize: '12px',
            color: 'var(--text-muted, #475569)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: 'var(--text-main, #1e293b)' }}>
              <User size={14} color="#0d9488" />
              <span>المريضة: {patientName || 'غير محدد'}</span>
            </div>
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
              <span>العمر:</span>
              <strong style={{ color: '#0f766e' }}>{patientAge || '—'} سنة</strong>
            </div>
            {matchedBracket && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: 'rgba(16, 185, 129, 0.1)',
                  color: '#047857',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  padding: '4px 10px',
                  borderRadius: '6px',
                  fontWeight: 700,
                }}
              >
                <CheckCircle2 size={14} color="#059669" />
                <span>الشريحة المطابقة: {matchedBracket.label} ({matchedBracket.rangeText} {unit})</span>
              </div>
            )}
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted, #94a3b8)', fontFamily: 'monospace' }}>
            Specialized Endocrinology Station
          </div>
        </div>

        {/* Modal Body */}
        <div
          style={{
            padding: '20px 22px',
            overflowY: 'auto',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: '18px',
          }}
        >
          {/* Quick Presets */}
          <div>
            <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: 'var(--text-muted, #64748b)', marginBottom: '8px' }}>
              نماذج جاهزة سريعة (Quick Presets):
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              <button
                type="button"
                onClick={() => handlePreset('0.122', 'L', 'Diminished Ovarian Reserve (Low)')}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: 'rgba(225, 29, 72, 0.08)',
                  color: '#be123c',
                  border: '1px solid rgba(225, 29, 72, 0.25)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <AlertCircle size={13} color="#e11d48" />
                <span>مخزون منخفض L (0.122 ng/mL)</span>
              </button>
              <button
                type="button"
                onClick={() => handlePreset('2.50', '', 'Normal Ovarian Reserve')}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: 'rgba(16, 185, 129, 0.1)',
                  color: '#047857',
                  border: '1px solid rgba(16, 185, 129, 0.28)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Check size={13} color="#059669" />
                <span>مخزون طبيعي (2.50 ng/mL)</span>
              </button>
              <button
                type="button"
                onClick={() => handlePreset('8.45', 'H', 'Increased Ovarian Reserve (Risk of PCOS)')}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: 'rgba(217, 119, 6, 0.1)',
                  color: '#b45309',
                  border: '1px solid rgba(217, 119, 6, 0.28)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <AlertCircle size={13} color="#d97706" />
                <span>مخزون مرتفع / تكيس H (8.45 ng/mL)</span>
              </button>
              <button
                type="button"
                onClick={() => handlePreset('< 0.01', 'L', 'Very Low / Menopausal Range')}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: 'var(--bg-card-subtle, #f1f5f9)',
                  color: 'var(--text-main, #334155)',
                  border: '1px solid var(--border-color, #cbd5e1)',
                  cursor: 'pointer',
                }}
              >
                غير مقروء / منعدم (&lt; 0.01)
              </button>
            </div>
          </div>

          {/* Form Inputs Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '16px',
              background: 'var(--bg-card-subtle, #f8fafc)',
              padding: '16px',
              borderRadius: '12px',
              border: '1px solid var(--border-color, #e2e8f0)',
            }}
          >
            {/* 1. Result Value */}
            <div>
              <label
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  color: 'var(--text-main, #334155)',
                  marginBottom: '6px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>نتيجة الفحص (Result Value):</span>
                <select
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  dir="ltr"
                  style={{
                    fontSize: '11px',
                    color: '#0d9488',
                    fontFamily: 'monospace',
                    fontWeight: 700,
                    background: 'transparent',
                    border: '1px solid #cbd5e1',
                    borderRadius: '4px',
                    padding: '1px 4px',
                    cursor: 'pointer',
                  }}
                >
                  <option value="ng/mL">ng/mL</option>
                  <option value="pmol/L">pmol/L</option>
                </select>
              </label>
              <input
                type="text"
                value={resultValue}
                onChange={(e) => setResultValue(e.target.value)}
                placeholder="0.122"
                dir="ltr"
                style={{
                  width: '100%',
                  height: '42px',
                  padding: '0 12px',
                  fontSize: '15px',
                  fontWeight: 800,
                  color: 'var(--text-main, #0f172a)',
                  background: 'var(--bg-input, #ffffff)',
                  border: '2px solid var(--border-color, #cbd5e1)',
                  borderRadius: '8px',
                  textAlign: 'left',
                  fontFamily: 'monospace',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            {/* 2. Flag Selector */}
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--text-main, #334155)', marginBottom: '6px' }}>
                مؤشر النتيجة (Flag / Abnormal):
              </label>
              <div style={{ display: 'flex', gap: '6px', height: '42px' }}>
                <button
                  type="button"
                  onClick={() => setManualFlag('L')}
                  style={{
                    flex: 1,
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    border: manualFlag === 'L' ? '1px solid #2563eb' : '1px solid var(--border-color, #cbd5e1)',
                    background: manualFlag === 'L' ? '#2563eb' : 'var(--bg-input, #ffffff)',
                    color: manualFlag === 'L' ? '#ffffff' : 'var(--text-muted, #475569)',
                  }}
                >
                  L (Low)
                </button>
                <button
                  type="button"
                  onClick={() => setManualFlag('')}
                  style={{
                    flex: 1,
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    border: manualFlag === '' ? '1px solid #059669' : '1px solid var(--border-color, #cbd5e1)',
                    background: manualFlag === '' ? '#059669' : 'var(--bg-input, #ffffff)',
                    color: manualFlag === '' ? '#ffffff' : 'var(--text-muted, #475569)',
                  }}
                >
                  Normal
                </button>
                <button
                  type="button"
                  onClick={() => setManualFlag('H')}
                  style={{
                    flex: 1,
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    border: manualFlag === 'H' ? '1px solid #dc2626' : '1px solid var(--border-color, #cbd5e1)',
                    background: manualFlag === 'H' ? '#dc2626' : 'var(--bg-input, #ffffff)',
                    color: manualFlag === 'H' ? '#ffffff' : 'var(--text-muted, #475569)',
                  }}
                >
                  H (High)
                </button>
              </div>
            </div>

            {/* 3. Analyzer / Method (Supports Device OR Manual / No-Device Mode) */}
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                  marginBottom: '6px',
                }}
              >
                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-main, #334155)' }}>
                  جهاز / طريقة العمل (Method):
                </label>
                <div
                  role="group"
                  aria-label="وضع العمل بجهاز أو يدوي"
                  style={{
                    display: 'inline-flex',
                    background: 'var(--bg-card, #ffffff)',
                    border: '1px solid var(--border-color, #cbd5e1)',
                    borderRadius: '6px',
                    padding: '2px',
                    gap: '2px',
                    flexShrink: 0,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setIsManualMode(false)}
                    style={{
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: 700,
                      border: 'none',
                      cursor: 'pointer',
                      background: !isManualMode ? '#0f766e' : 'transparent',
                      color: !isManualMode ? '#ffffff' : 'var(--text-muted, #64748b)',
                    }}
                  >
                    بجهاز
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsManualMode(true)}
                    style={{
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: 700,
                      border: 'none',
                      cursor: 'pointer',
                      background: isManualMode ? '#0f766e' : 'transparent',
                      color: isManualMode ? '#ffffff' : 'var(--text-muted, #64748b)',
                    }}
                  >
                    منول (بدون جهاز)
                  </button>
                </div>
              </div>
              <select
                value={isManualMode ? AMH_MANUAL_METHOD : analyzer}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  if (nextVal === AMH_MANUAL_METHOD) {
                    setIsManualMode(true);
                  } else {
                    setIsManualMode(false);
                    setAnalyzer(nextVal);
                  }
                }}
                dir={isManualMode ? 'rtl' : 'ltr'}
                style={{
                  width: '100%',
                  height: '42px',
                  padding: '0 10px',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  color: isManualMode ? '#0f766e' : 'var(--text-main, #1e293b)',
                  background: isManualMode ? 'rgba(13, 148, 136, 0.08)' : 'var(--bg-input, #ffffff)',
                  border: isManualMode ? '1.5px solid #0d9488' : '1px solid var(--border-color, #cbd5e1)',
                  borderRadius: '8px',
                  boxSizing: 'border-box',
                }}
              >
                <option value={AMH_MANUAL_METHOD}>منول / بدون جهاز (إخفاء اسم الجهاز من النتيجة)</option>
                {!isManualMode && analyzer && !AMH_ANALYZER_PRESETS.includes(analyzer) && (
                  <option value={analyzer}>{analyzer}</option>
                )}
                {AMH_ANALYZER_PRESETS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
              {isManualMode && (
                <div
                  style={{
                    marginTop: '5px',
                    fontSize: '11px',
                    fontWeight: 600,
                    color: '#0f766e',
                  }}
                >
                  ✓ الوضع المنول مفعّل — ستختفي الإشارة إلى الجهاز من النتيجة والتقرير المطبوع.
                </div>
              )}
            </div>
          </div>

          {/* Clinical Interpretation & Notes */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: '14px',
            }}
          >
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--text-main, #334155)', marginBottom: '6px' }}>
                التفسير السريري لمخزون المبيض (Clinical Interpretation):
              </label>
              <select
                value={interpretation}
                onChange={(e) => setInterpretation(e.target.value)}
                dir="ltr"
                style={{
                  width: '100%',
                  height: '38px',
                  padding: '0 10px',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  color: 'var(--text-main, #1e293b)',
                  background: 'var(--bg-input, #ffffff)',
                  border: '1px solid var(--border-color, #cbd5e1)',
                  borderRadius: '8px',
                  boxSizing: 'border-box',
                }}
              >
                {AMH_INTERPRETATION_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--text-main, #334155)', marginBottom: '6px' }}>
                ملاحظة إضافية للتقرير الطبي (Notes / Correlation):
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional clinician notes..."
                dir="ltr"
                style={{
                  width: '100%',
                  height: '38px',
                  padding: '0 10px',
                  fontSize: '12.5px',
                  fontWeight: 500,
                  color: 'var(--text-main, #1e293b)',
                  background: 'var(--bg-input, #ffffff)',
                  border: '1px solid var(--border-color, #cbd5e1)',
                  borderRadius: '8px',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          </div>

          {/* Live Preview of the Official Interpretation Table */}
          <div
            style={{
              border: '1px solid var(--border-color, #e2e8f0)',
              borderRadius: '12px',
              overflow: 'hidden',
              background: 'var(--bg-card, #ffffff)',
            }}
          >
            <div
              style={{
                background: 'var(--bg-card-subtle, #f1f5f9)',
                padding: '10px 16px',
                borderBottom: '1px solid var(--border-color, #e2e8f0)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 700, color: 'var(--text-main, #334155)' }}>
                <Eye size={14} color="#0d9488" />
                <span>المعاينة الحية لتقرير الطباعة الرسمي (Official Print Layout Preview):</span>
              </div>
              <span style={{ fontSize: '11px', fontFamily: 'monospace', color: 'var(--text-muted, #64748b)' }}>
                {isManualMode ? 'Format: Manual (No Device)' : `Format: ${analyzer}`}
              </span>
            </div>

            <div
              style={{
                padding: '20px',
                background: 'var(--bg-card-subtle, #f8fafc)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
              }}
            >
              {/* Report Header simulation (Always white paper simulation) */}
              <div
                style={{
                  width: '100%',
                  maxWidth: '520px',
                  background: '#ffffff',
                  color: '#0f172a',
                  border: '1px solid #cbd5e1',
                  borderRadius: '10px',
                  padding: '20px',
                  textAlign: 'center',
                  boxShadow: '0 1px 3px rgba(0, 0, 0, 0.06)',
                }}
              >
                <h3
                  dir="ltr"
                  style={{
                    margin: '0 0 12px 0',
                    fontSize: '15px',
                    fontWeight: 800,
                    color: '#134e4a',
                    textDecoration: 'underline',
                    textUnderlineOffset: '4px',
                  }}
                >
                  {formatAmhReportHeading(analyzer, isManualMode)}
                </h3>

                {/* Result Display */}
                <div
                  dir="ltr"
                  style={{
                    fontSize: '15px',
                    fontWeight: 700,
                    color: '#0f172a',
                    marginBottom: '16px',
                    display: 'flex',
                    alignItems: 'baseline',
                    justifyContent: 'center',
                    gap: '8px',
                  }}
                >
                  <span>Result:</span>
                  <span
                    style={{
                      fontSize: '20px',
                      fontWeight: 900,
                      color: manualFlag === 'L' ? '#2563eb' : manualFlag === 'H' ? '#dc2626' : '#0f172a',
                    }}
                  >
                    {manualFlag ? `${manualFlag} ` : ''}{resultValue || '—'}
                  </span>
                  <span style={{ fontSize: '13px', fontWeight: 700, color: '#475569' }}>{unit}</span>
                </div>

                {/* Interpretation Table Container */}
                <div dir="ltr" style={{ border: '1px solid #cbd5e1', borderRadius: '6px', overflow: 'hidden', textAlign: 'left' }}>
                  <div
                    style={{
                      background: '#e2e8f0',
                      fontWeight: 800,
                      fontSize: '11.5px',
                      padding: '6px 14px',
                      textAlign: 'center',
                      color: '#1e293b',
                      borderBottom: '1px solid #cbd5e1',
                      letterSpacing: '0.5px',
                      textTransform: 'uppercase',
                    }}
                  >
                    Interpretation ({unit})
                  </div>
                  <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
                    <tbody>
                      {resolvedAmh.brackets.map((row, idx) => {
                        const isMatch = resolvedAmh.brackets.length > 1 && matchedBracket?.id === row.id && matchedBracket?.label === row.label;
                        return (
                          <tr
                            key={`${row.id}-${idx}`}
                            style={{
                              background: isMatch ? '#f0fdfa' : idx % 2 === 0 ? '#ffffff' : '#f8fafc',
                              fontWeight: isMatch ? 800 : 600,
                              color: isMatch ? '#134e4a' : '#334155',
                              borderBottom: idx === resolvedAmh.brackets.length - 1 ? 'none' : '1px solid #e2e8f0',
                            }}
                          >
                            <td style={{ padding: '7px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <span>{row.label}</span>
                              {isMatch && (
                                <span
                                  style={{
                                    fontSize: '10px',
                                    background: '#0d9488',
                                    color: '#ffffff',
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    fontFamily: 'monospace',
                                    fontWeight: 600,
                                  }}
                                >
                                  Patient
                                </span>
                              )}
                            </td>
                            <td style={{ padding: '7px 14px', textAlign: 'right', fontWeight: 800, color: '#0f172a', fontFamily: 'monospace' }}>
                              {row.rangeText}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: '14px 22px',
            borderTop: '1px solid var(--border-color, #e2e8f0)',
            background: 'var(--bg-card-subtle, #f8fafc)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexShrink: 0,
          }}
        >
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
            إلغاء التعديل
          </button>

          <button
            type="button"
            onClick={handleApply}
            style={{
              padding: '9px 20px',
              borderRadius: '10px',
              fontSize: '12.5px',
              fontWeight: 800,
              background: '#0f766e',
              color: '#ffffff',
              border: 'none',
              boxShadow: '0 2px 8px rgba(15, 118, 110, 0.28)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              cursor: 'pointer',
            }}
          >
            <Check size={16} />
            <span>حفظ وتثبيت نتيجة AMH في التقرير</span>
          </button>
        </div>
      </div>

      <SpecializedRangeCustomizerModal
        isOpen={showRangeCustomizer}
        formKey="amh"
        activeAmhUnit={unit === 'pmol/L' ? 'pmol/L' : 'ng/mL'}
        onClose={() => setShowRangeCustomizer(false)}
      />
    </div>
  );
}
