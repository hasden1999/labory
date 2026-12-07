'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Check,
  Sparkles,
  Microscope,
  Activity,
  Eye,
  ChevronLeft,
  ChevronRight,
  FileText,
  CheckCircle2,
  Zap,
  RotateCcw,
  Info,
  AlertCircle,
  HeartPulse,
  Lock,
  Unlock,
} from 'lucide-react';
import { useToast } from '../Toast';
import { useLab } from '../LabContext';
import DiagnosticReportControl from './DiagnosticReportControl';
import {
  evaluateSemenDiagnosticReport,
  SEMEN_DIAGNOSTIC_PRESETS,
  SEMEN_DIAGNOSTIC_SOURCE,
} from '@lab-manager/domain';
import { toEnglishDigits } from '../../lib/formatters';
import {
  SemenAnalysisData,
  SfaReportTemplateId,
  normalizeSfaReportTemplate,
  DEFAULT_SEMEN_DATA,
  serializeSemen,
  parseSemen,
  applySemenFieldChange,
  computeSemenDerivedMetrics,
  formatCleanDecimal,
  formatHpfDisplay,
  renderSemenVitalityCurveSvg,
  renderSemenVitalityOvumSvg,
  renderSemenMotilityBarChartSvg,
  renderSemenMotilityPieChartSvg,
  renderSemenMorphologyBarChartSvg,
  renderSemenMorphologyDiagramSvg,
} from '../../lib/semenReportModel';
import { resolveSfaEffectiveRanges } from '../../lib/specializedFormRanges';
import SpecializedRangeCustomizerModal, {
  SpecializedRangeTriggerButton,
} from './SpecializedRangeCustomizerModal';

export type { SemenAnalysisData };
export { DEFAULT_SEMEN_DATA, serializeSemen, parseSemen };

// Color Swatches
const COLOR_OPTIONS = [
  { name: 'Grayish white', hex: '#f1f5f9', border: '#cbd5e1' },
  { name: 'Opalescent Pearl', hex: '#e2e8f0', border: '#94a3b8' },
  { name: 'Yellowish', hex: '#fef08a', border: '#facc15' },
  { name: 'Amber / Dark', hex: '#fde047', border: '#eab308' },
  { name: 'Brownish-Red', hex: '#fca5a5', border: '#ef4444' },
];

// Module-level Helper Pill Selector Component (Hoisted for stable DOM identity & zero focus loss)
const PillSelector = ({
  label,
  refRange,
  value,
  onChange,
  options,
  abnormalValues = [],
  allowCustom = false,
  customPlaceholder = 'Custom',
}: {
  label: string;
  refRange?: string;
  value: string;
  onChange: (val: string) => void;
  options: string[];
  abnormalValues?: string[];
  allowCustom?: boolean;
  customPlaceholder?: string;
}) => {
  return (
    <div style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--border-color)',
      borderRadius: '8px',
      padding: '10px 14px',
      boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
          {label}
        </span>
        {refRange && (
          <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
            Ref: <span style={{ color: 'var(--accent-cyan)' }}>{refRange}</span>
          </span>
        )}
      </div>
      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' }}>
        {options.map((opt) => {
          const isSelected = value.toLowerCase() === opt.toLowerCase();
          const isAbnormal = abnormalValues.includes(opt);
          return (
            <button
              key={opt}
              type="button"
              onClick={() => onChange(opt)}
              style={{
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '11.5px',
                fontWeight: isSelected ? 800 : 600,
                cursor: 'pointer',
                border: isSelected
                  ? isAbnormal ? '1.5px solid #dc2626' : '1.5px solid var(--accent-cyan)'
                  : '1px solid var(--border-color)',
                background: isSelected
                  ? isAbnormal ? 'rgba(239, 68, 68, 0.2)' : 'var(--accent-cyan-subtle)'
                  : 'var(--bg-input)',
                color: isSelected
                  ? isAbnormal ? '#ef4444' : 'var(--accent-cyan)'
                  : 'var(--text-main)',
                boxShadow: isSelected ? '0 1px 4px rgba(6, 182, 212, 0.2)' : 'none',
                transition: 'all 0.12s ease',
              }}
            >
              {opt}
            </button>
          );
        })}
        {allowCustom && (
          <input
            type="text"
            value={options.some((o) => o.toLowerCase() === value.toLowerCase()) ? '' : value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={customPlaceholder}
            className="input-control"
            style={{ width: '92px', height: '27px', fontSize: '11px', padding: '2px 7px', textAlign: 'center' }}
          />
        )}
      </div>
    </div>
  );
};

interface SemenFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (formattedResult: string, rawData: SemenAnalysisData) => void;
  initialData?: Partial<SemenAnalysisData> | string;
  patientName?: string;
  sampleNumber?: number | string;
}

export default function SemenFormModal({
  isOpen,
  onClose,
  onApply,
  initialData,
  patientName = 'Patient',
  sampleNumber = '---',
}: SemenFormModalProps) {
  const toast = useToast();
  const { labProfile, updateLabProfile } = useLab();

  const [activeTab, setActiveTab] = useState<'ALL' | 'PHYSICAL' | 'COUNT' | 'VITALITY' | 'MOTILITY' | 'MORPHOLOGY'>('ALL');
  const [previewPageMode, setPreviewPageMode] = useState<'ALL' | 'P1' | 'P2' | 'P3'>('ALL');
  const [autoBalanceD, setAutoBalanceD] = useState<boolean>(true);
  const [data, setData] = useState<SemenAnalysisData>(DEFAULT_SEMEN_DATA);
  const [selectedSfaTemplate, setSelectedSfaTemplate] = useState<SfaReportTemplateId>(() =>
    normalizeSfaReportTemplate(labProfile?.sfaReportTemplate, 'ADVANCED_3PAGE')
  );
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [showRangeCustomizer, setShowRangeCustomizer] = useState(false);
  const sfaRef = useMemo(() => resolveSfaEffectiveRanges(labProfile), [labProfile]);

  useEffect(() => {
    setSelectedSfaTemplate(
      normalizeSfaReportTemplate(labProfile?.sfaReportTemplate, 'ADVANCED_3PAGE')
    );
  }, [labProfile?.sfaReportTemplate]);

  const handleSelectSfaTemplate = async (nextTemplate: SfaReportTemplateId) => {
    setSelectedSfaTemplate(nextTemplate);
    if (nextTemplate === 'CLASSIC_2PAGE' && previewPageMode === 'P3') {
      setPreviewPageMode('ALL');
    }
    if (nextTemplate === labProfile?.sfaReportTemplate) return;
    setSavingTemplate(true);
    try {
      await updateLabProfile({ sfaReportTemplate: nextTemplate }, true);
      toast.success(
        nextTemplate === 'CLASSIC_2PAGE'
          ? 'تم اعتماد «التقرير السابق (صفحتان كلاسيكي)» كخيار ثابت للتقارير ✓'
          : 'تم اعتماد «التقرير الحالي المتقدم (3 صفحات + رسوم تشريحية)» كخيار ثابت للتقارير ✓',
        'تم حفظ النموذج'
      );
    } catch (err: any) {
      toast.error(err?.message || 'تعذر حفظ اختيار نموذج التقرير على السيرفر');
    } finally {
      setSavingTemplate(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      if (typeof initialData === 'object' && initialData !== null) {
        setData({ ...DEFAULT_SEMEN_DATA, ...initialData });
      } else if (
        typeof initialData === 'string' &&
        (initialData.includes('SEMINAL') ||
          initialData.includes('S.F.A') ||
          initialData.includes('SFA') ||
          initialData.includes('PHYSICAL:') ||
          initialData.includes('MOTILITY:'))
      ) {
        setData(parseSemen(initialData));
      } else {
        setData({ ...DEFAULT_SEMEN_DATA });
      }
    }
  }, [isOpen, initialData]);

  const metrics = useMemo(() => computeSemenDerivedMetrics(data, sfaRef), [data, sfaRef]);

  const globalSfaDiagEnabled = labProfile?.enableSfaDiagnosticReport === true;
  const isSfaDiagEnabled =
    typeof data.diagnosticReportEnabled === 'boolean'
      ? data.diagnosticReportEnabled
      : globalSfaDiagEnabled;
  const diagMode: 'AUTO' | 'CUSTOM' = data.diagnosticReportMode === 'CUSTOM' ? 'CUSTOM' : 'AUTO';

  const semenDiagEval = useMemo(
    () =>
      evaluateSemenDiagnosticReport({
        volume: data.volume,
        liquefactionTime: data.liquefactionTime,
        viscosity: data.viscosity,
        seminalPh: data.reactionPh,
        color: data.color,
        concentration: data.concentration,
        totalCount: data.totalCount,
        rapidProgressivePR: data.rapidProgressivePR,
        slowProgressivePR: data.slowProgressivePR,
        nonProgressiveNP: data.nonProgressiveNP,
        immotileIM: data.immotileIM,
        totalProgressivePR: data.totalProgressivePR,
        totalMotility: data.totalMotility,
        vitalityViability: data.vitalityViability,
        deadFormsFirstHour: data.deadFormsFirstHour,
        normalForms: data.normalForms,
        abnormalForms: data.abnormalForms,
        pusCells: data.pusCells,
        rbcs: data.rbcs,
        agglutination: data.agglutination,
        microorganisms: data.microorganisms,
        fructose: data.fructose,
      }),
    [data]
  );

  const effectiveSfaDiagText =
    diagMode === 'CUSTOM' ? (data.diagnosticReportText || '') : semenDiagEval.reportText;

  const primaryAccent = labProfile?.primaryColor || '#0f766e';

  const vitalityCurveSvg = useMemo(
    () => renderSemenVitalityCurveSvg(metrics, { accentColor: primaryAccent, compact: true }),
    [metrics, primaryAccent]
  );
  const vitalityOvumSvg = useMemo(
    () => renderSemenVitalityOvumSvg(metrics, { accentColor: primaryAccent, compact: true }),
    [metrics, primaryAccent]
  );
  const motilityBarSvg = useMemo(
    () => renderSemenMotilityBarChartSvg(metrics, { accentColor: primaryAccent, compact: true }),
    [metrics, primaryAccent]
  );
  const motilityPieSvg = useMemo(
    () => renderSemenMotilityPieChartSvg(metrics, { accentColor: primaryAccent, compact: true }),
    [metrics, primaryAccent]
  );
  const morphologyBarSvg = useMemo(
    () => renderSemenMorphologyBarChartSvg(metrics.morphologyBreakdown, { accentColor: primaryAccent, compact: true }),
    [metrics.morphologyBreakdown, primaryAccent]
  );
  const headDiagramSvg = useMemo(
    () => renderSemenMorphologyDiagramSvg('HEAD', metrics.morphologyBreakdown.headTotal, { compact: true }),
    [metrics.morphologyBreakdown.headTotal]
  );
  const neckDiagramSvg = useMemo(
    () => renderSemenMorphologyDiagramSvg('NECK', metrics.morphologyBreakdown.neckTotal, { compact: true }),
    [metrics.morphologyBreakdown.neckTotal]
  );
  const tailDiagramSvg = useMemo(
    () => renderSemenMorphologyDiagramSvg('TAIL', metrics.morphologyBreakdown.tailTotal, { compact: true }),
    [metrics.morphologyBreakdown.tailTotal]
  );
  const microDiagramSvg = useMemo(
    () => renderSemenMorphologyDiagramSvg('MICRO', metrics.morphologyBreakdown.microTotal, { compact: true }),
    [metrics.morphologyBreakdown.microTotal]
  );

  if (!isOpen) return null;

  const setField = (field: keyof SemenAnalysisData, value: string) => {
    setData((prev) => applySemenFieldChange(prev, field, toEnglishDigits(value), { autoBalanceD }));
  };

  // Clinical Quick Presets
  const applyPreset = (preset: 'NORMAL' | 'ASTHENO' | 'OLIGO' | 'OAT' | 'AZOO' | 'LEUKO' | 'TERATO' | 'RESET') => {
    if (preset === 'NORMAL' || preset === 'RESET') {
      setData({ ...DEFAULT_SEMEN_DATA });
      toast.success('Applied Normozoospermia template', 'Loaded');
    } else if (preset === 'ASTHENO') {
      setData((prev) => ({
        ...prev,
        concentration: '38',
        totalCount: '114',
        rapidProgressivePR: '10',
        slowProgressivePR: '15',
        totalProgressivePR: '25',
        nonProgressiveNP: '15',
        totalMotility: '40',
        immotileIM: '60',
        vitalityViability: '55',
        deadFormsFirstHour: '45',
        clinicalImpression: 'Asthenozoospermia',
        pathologistNotes: '',
      }));
      toast.warning('Applied Asthenozoospermia template', 'Loaded');
    } else if (preset === 'OLIGO') {
      setData((prev) => ({
        ...prev,
        volume: '2.2',
        concentration: '7.5',
        totalCount: '16.5',
        rapidProgressivePR: '35',
        slowProgressivePR: '15',
        totalProgressivePR: '50',
        nonProgressiveNP: '15',
        totalMotility: '65',
        immotileIM: '35',
        vitalityViability: '68',
        deadFormsFirstHour: '32',
        clinicalImpression: 'Oligozoospermia',
        pathologistNotes: '',
      }));
      toast.info('Applied Oligozoospermia template', 'Loaded');
    } else if (preset === 'OAT') {
      setData((prev) => ({
        ...prev,
        volume: '1.8',
        concentration: '4.0',
        totalCount: '7.2',
        rapidProgressivePR: '5',
        slowProgressivePR: '10',
        totalProgressivePR: '15',
        nonProgressiveNP: '15',
        totalMotility: '30',
        immotileIM: '70',
        vitalityViability: '35',
        deadFormsFirstHour: '65',
        normalForms: '2',
        abnormalForms: '98',
        headDefects: '65',
        neckDefects: '18',
        tailDefects: '15',
        clinicalImpression: 'Oligoasthenoteratozoospermia (OAT Syndrome)',
        pathologistNotes: '',
      }));
      toast.info('Applied OAT Syndrome template', 'Loaded');
    } else if (preset === 'AZOO') {
      setData((prev) => ({
        ...prev,
        concentration: '0',
        totalCount: '0',
        rapidProgressivePR: '0',
        slowProgressivePR: '0',
        totalProgressivePR: '0',
        nonProgressiveNP: '0',
        totalMotility: '0',
        immotileIM: '0',
        vitality30Min: '',
        vitalityViability: '0',
        vitality2ndHour: '',
        vitality3rdHour: '',
        vitality4thHour: '',
        deadFormsFirstHour: '0',
        normalForms: '0',
        abnormalForms: '0',
        headDefects: '',
        neckDefects: '',
        tailDefects: '',
        pusCells: '0-2',
        clinicalImpression: 'Azoospermia (Confirmed)',
        pathologistNotes: 'No spermatozoa detected in centrifuged ejaculate.',
      }));
      toast.info('Applied Azoospermia template', 'Loaded');
    } else if (preset === 'LEUKO') {
      setData((prev) => ({
        ...prev,
        color: 'Yellowish',
        viscosity: 'Viscous, grade (2)',
        liquefactionTime: '45 minutes',
        pusCells: '15-20',
        rbcs: '2-4',
        agglutination: 'Mixed (++)',
        microorganisms: 'Bacteria seen (+)',
        rapidProgressivePR: '20',
        slowProgressivePR: '15',
        totalProgressivePR: '35',
        nonProgressiveNP: '15',
        totalMotility: '50',
        immotileIM: '50',
        vitalityViability: '52',
        deadFormsFirstHour: '48',
        clinicalImpression: 'Leukocytospermia / Pyospermia (Genital Tract Infection)',
        pathologistNotes: '',
      }));
      toast.warning('Applied Leukocytospermia template', 'Loaded');
    } else if (preset === 'TERATO') {
      setData((prev) => ({
        ...prev,
        normalForms: '2',
        abnormalForms: '98',
        headDefects: '60',
        neckDefects: '22',
        tailDefects: '16',
        clinicalImpression: 'Teratozoospermia',
        pathologistNotes: '',
      }));
      toast.info('Applied Teratozoospermia template', 'Loaded');
    }
  };

  const handleSaveAndApply = () => {
    const payloadToSave: SemenAnalysisData = {
      ...data,
      diagnosticReportMode: diagMode,
      diagnosticReportText: isSfaDiagEnabled ? effectiveSfaDiagText.trim() : (data.diagnosticReportText || ''),
    };
    const formatted = serializeSemen(payloadToSave);
    onApply(formatted, payloadToSave);
    toast.success('Semen analysis report saved and applied successfully!', 'Saved');
    onClose();
  };

  const previewSectionHead = (title: string) => (
    <div style={{ marginBottom: '4px', display: 'flex', alignItems: 'center' }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', borderBottom: `1.2px solid ${primaryAccent}`, paddingBottom: '1px', paddingRight: '10px' }}>
        <span style={{ display: 'inline-block', width: '5px', height: '5px', background: primaryAccent }} />
        <span style={{ fontSize: '10px', fontWeight: 800, color: '#0f172a' }}>{title}</span>
      </div>
    </div>
  );

  const isClassicTemplate = selectedSfaTemplate === 'CLASSIC_2PAGE';
  const showPage3InPreview =
    !isClassicTemplate && data.includeDetailedMorphologyPage !== false;
  const totalPreviewPages = showPage3InPreview ? 3 : 2;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        dir="ltr"
        style={{
          maxWidth: '1220px',
          width: '97vw',
          height: '92vh',
          maxHeight: '940px',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* TOP BAR */}
        <div style={{
          padding: '12px 18px',
          background: 'linear-gradient(135deg, var(--bg-card) 0%, rgba(6, 182, 212, 0.08) 100%)',
          borderBottom: '1px solid var(--border-color)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              background: 'rgba(6, 182, 212, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--accent-cyan)',
              border: '1px solid rgba(6, 182, 212, 0.3)',
            }}>
              <Microscope size={20} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h2 style={{ fontSize: '15px', fontWeight: 900, color: 'var(--text-main)', margin: 0 }}>
                  Seminal Fluid Analysis (S.F.A) Workstation
                </h2>
                <span className="badge badge-received" style={{ fontSize: '10px', padding: '2px 8px' }}>
                  {isClassicTemplate
                    ? 'Classic 2-Page Clinical Report'
                    : 'Advanced 3-Page Illustrated Report'}
                </span>
              </div>
              <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                Sample #{sampleNumber} • Patient: <strong style={{ color: 'var(--text-main)' }}>{patientName}</strong>
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={handleSaveAndApply}
              className="btn-cyan-primary"
              style={{ padding: '6px 16px', fontSize: '12.5px', fontWeight: 800, height: '34px', borderRadius: '8px' }}
            >
              <Check size={15} />
              <span>Save &amp; Apply Result</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="btn-icon"
              style={{ width: '32px', height: '32px' }}
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* PERSISTENT REPORT TEMPLATE SWITCHER BAR (CLASSIC 2-PAGE vs ADVANCED 3-PAGE) */}
        <div
          dir="rtl"
          style={{
            padding: '7px 16px',
            background: 'linear-gradient(90deg, rgba(15, 118, 110, 0.09) 0%, rgba(2, 132, 199, 0.08) 100%)',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', fontWeight: 900, color: 'var(--text-main)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <FileText size={14} color={primaryAccent} />
              <span>اختيار نموذج التقرير المعتمد (يبقى ثابتاً للطباعة):</span>
            </span>

            <div
              role="radiogroup"
              aria-label="اختيار نموذج تقرير السائل المنوي"
              style={{
                display: 'inline-flex',
                gap: '4px',
                padding: '3px',
                borderRadius: '9px',
                background: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
              }}
            >
              <button
                type="button"
                role="radio"
                aria-checked={isClassicTemplate}
                disabled={savingTemplate}
                onClick={() => void handleSelectSfaTemplate('CLASSIC_2PAGE')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '5px 12px',
                  borderRadius: '7px',
                  border: 'none',
                  cursor: savingTemplate ? 'wait' : 'pointer',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  background: isClassicTemplate ? primaryAccent : 'transparent',
                  color: isClassicTemplate ? '#ffffff' : 'var(--text-muted)',
                  boxShadow: isClassicTemplate ? '0 1px 4px rgba(15, 118, 110, 0.25)' : 'none',
                  transition: 'all 0.15s ease',
                }}
              >
                {isClassicTemplate && <Check size={13} strokeWidth={3} />}
                <span>التقرير السابق (صفحتان كلاسيكي)</span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={!isClassicTemplate}
                disabled={savingTemplate}
                onClick={() => void handleSelectSfaTemplate('ADVANCED_3PAGE')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '5px 12px',
                  borderRadius: '7px',
                  border: 'none',
                  cursor: savingTemplate ? 'wait' : 'pointer',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  background: !isClassicTemplate ? '#0284c7' : 'transparent',
                  color: !isClassicTemplate ? '#ffffff' : 'var(--text-muted)',
                  boxShadow: !isClassicTemplate ? '0 1px 4px rgba(2, 132, 199, 0.25)' : 'none',
                  transition: 'all 0.15s ease',
                }}
              >
                {!isClassicTemplate && <Check size={13} strokeWidth={3} />}
                <span>التقرير الحالي المتقدم (3 صفحات + رسوم تشريحية)</span>
              </button>
            </div>
          </div>

          <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
            {savingTemplate
              ? 'جارٍ تثبيت الاختيار...'
              : '✓ اختيار محفوظ دائماً — يمكنك التبديل للمقارنة الحية قبل الطباعة'}
          </span>
        </div>

        {/* CLINICAL PRESET BAR */}
        <div style={{
          padding: '7px 16px',
          background: 'var(--bg-input-deep)',
          borderBottom: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          overflowX: 'auto',
          flexShrink: 0,
        }}>
          <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-cyan)', display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
            <Sparkles size={13} />
            <span>Presets:</span>
          </span>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'nowrap' }}>
            <button
              type="button"
              onClick={() => applyPreset('NORMAL')}
              className="btn-secondary"
              style={{ fontSize: '10.5px', padding: '3px 9px', color: '#10b981', borderColor: 'rgba(16, 185, 129, 0.4)', background: 'rgba(16, 185, 129, 0.08)', whiteSpace: 'nowrap' }}
            >
              Normo (Normal)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('ASTHENO')}
              className="btn-secondary"
              style={{ fontSize: '10.5px', padding: '3px 9px', color: '#fbbf24', borderColor: 'rgba(251, 191, 36, 0.4)', background: 'rgba(251, 191, 36, 0.08)', whiteSpace: 'nowrap' }}
            >
              Astheno (Motility)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('OLIGO')}
              className="btn-secondary"
              style={{ fontSize: '10.5px', padding: '3px 9px', color: '#38bdf8', borderColor: 'rgba(56, 189, 248, 0.4)', background: 'rgba(56, 189, 248, 0.08)', whiteSpace: 'nowrap' }}
            >
              Oligo (Low Count)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('OAT')}
              className="btn-secondary"
              style={{ fontSize: '10.5px', padding: '3px 9px', color: '#f43f5e', borderColor: 'rgba(244, 63, 94, 0.4)', background: 'rgba(244, 63, 94, 0.08)', whiteSpace: 'nowrap' }}
            >
              OAT Syndrome
            </button>
            <button
              type="button"
              onClick={() => applyPreset('AZOO')}
              className="btn-secondary"
              style={{ fontSize: '10.5px', padding: '3px 9px', color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.4)', background: 'rgba(239, 68, 68, 0.08)', whiteSpace: 'nowrap' }}
            >
              Azoo (Zero Sperm)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('LEUKO')}
              className="btn-secondary"
              style={{ fontSize: '10.5px', padding: '3px 9px', color: '#a855f7', borderColor: 'rgba(168, 85, 247, 0.4)', background: 'rgba(168, 85, 247, 0.08)', whiteSpace: 'nowrap' }}
            >
              Leukocytospermia (Pus)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('TERATO')}
              className="btn-secondary"
              style={{ fontSize: '10.5px', padding: '3px 9px', color: '#eab308', borderColor: 'rgba(234, 179, 8, 0.4)', background: 'rgba(234, 179, 8, 0.08)', whiteSpace: 'nowrap' }}
            >
              Terato (Morphology)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('RESET')}
              className="btn-icon"
              style={{ width: '26px', height: '26px' }}
              title="Reset all parameters"
            >
              <RotateCcw size={12} />
            </button>
          </div>
          <div style={{ marginLeft: 'auto', flexShrink: 0 }}>
            <SpecializedRangeTriggerButton
              formKey="sfa"
              variant="amber"
              onClick={() => setShowRangeCustomizer(true)}
            />
          </div>
        </div>

        {/* NAVIGATION TABS */}
        <div style={{
          display: 'flex',
          borderBottom: '1px solid var(--border-color)',
          background: 'var(--bg-card)',
          padding: '0 16px',
          gap: '4px',
          overflowX: 'auto',
          flexShrink: 0,
        }}>
          {[
            { id: 'ALL' as const, label: 'All Sections (Fast View)', icon: <Zap size={13} /> },
            { id: 'PHYSICAL' as const, label: '1. Collection & Macroscopic', icon: <Eye size={13} /> },
            { id: 'COUNT' as const, label: '2. Microscopic & Count', icon: <Microscope size={13} /> },
            { id: 'VITALITY' as const, label: '3. Vitality & Curve', icon: <HeartPulse size={13} /> },
            { id: 'MOTILITY' as const, label: '4. Motility & Comment', icon: <Activity size={13} /> },
            { id: 'MORPHOLOGY' as const, label: '5. Detailed Morphology (P3)', icon: <Sparkles size={13} /> },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              style={{
                padding: '9px 12px',
                border: 'none',
                borderBottom: activeTab === tab.id ? '3px solid var(--accent-cyan)' : '3px solid transparent',
                background: 'transparent',
                color: activeTab === tab.id ? 'var(--accent-cyan)' : 'var(--text-muted)',
                fontSize: '12px',
                fontWeight: activeTab === tab.id ? 800 : 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                whiteSpace: 'nowrap',
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.id === 'MOTILITY' && (
                <span style={{
                  fontSize: '10px',
                  background: metrics.isAzoospermia
                    ? 'rgba(100,116,139,0.18)'
                    : metrics.motilitySum === 100
                      ? 'rgba(16,185,129,0.15)'
                      : 'rgba(239,68,68,0.15)',
                  color: metrics.isAzoospermia
                    ? 'var(--text-muted)'
                    : metrics.motilitySum === 100
                      ? '#10b981'
                      : '#ef4444',
                  padding: '1px 5px',
                  borderRadius: '4px',
                }}>
                  {metrics.isAzoospermia ? 'Azoo' : `${metrics.motilitySum}%`}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* MAIN SPLIT WORKSPACE: LEFT INPUTS + RIGHT 2-PAGE LIVE REPORT PREVIEW */}
        <div className="sfa-workspace-split" style={{ display: 'flex', flex: 1, overflow: 'hidden', minHeight: 0 }}>

          {/* LEFT: FORM INPUTS */}
          <div style={{ flex: 1, minWidth: 0, overflowY: 'auto', padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>

            {/* SECTION 1 & 2: COLLECTION & MACROSCOPIC */}
            {(activeTab === 'ALL' || activeTab === 'PHYSICAL') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ fontSize: '11.5px', fontWeight: 900, color: 'var(--accent-cyan)', textTransform: 'uppercase', letterSpacing: '0.5px', borderBottom: '1px solid var(--border-color)', paddingBottom: '4px' }}>
                  1. Collection &amp; Macroscopic Examination
                </div>

                {/* Collection Row */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 0.75fr', gap: '10px' }}>
                  <PillSelector
                    label="Sample obtained by"
                    refRange="Masturbation"
                    value={data.sampleObtainedBy}
                    onChange={(val) => setField('sampleObtainedBy', val)}
                    options={['Masturbation', 'Masturbation at lab', 'Coitus Interruptus', 'Collection Condom', 'Surgical']}
                    allowCustom={true}
                    customPlaceholder="Method"
                  />

                  <PillSelector
                    label="Abstinence period"
                    refRange={sfaRef.abstinenceText}
                    value={data.abstinenceDays}
                    onChange={(val) => setField('abstinenceDays', val)}
                    options={['2 days', '3 days', '3-5 days', '4 days', '5 days', '6-7 days', '> 7 days']}
                    allowCustom={true}
                    customPlaceholder="Days"
                  />

                  <div style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '10px 12px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '4px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                        Collection Time
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const nowStr = new Date().toLocaleTimeString('en-US', {
                            hour: 'numeric',
                            minute: '2-digit',
                          });
                          setField('collectionTime', nowStr);
                        }}
                        style={{
                          padding: '2px 7px',
                          borderRadius: '5px',
                          fontSize: '10px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          border: '1px solid var(--accent-cyan)',
                          background: 'var(--accent-cyan-subtle)',
                          color: 'var(--accent-cyan)',
                        }}
                      >
                        Now
                      </button>
                    </div>
                    <input
                      type="text"
                      value={data.collectionTime || ''}
                      onChange={(e) => setField('collectionTime', e.target.value)}
                      placeholder="e.g. 7:40 PM"
                      className="input-control"
                      style={{ width: '100%', height: '29px', fontSize: '12px', fontWeight: 700, padding: '2px 8px', textAlign: 'center' }}
                    />
                  </div>
                </div>

                {/* Volume & Liquefaction */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '10px 14px',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>Volume (mL)</span>
                      <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                        Ref: <span style={{ color: 'var(--accent-cyan)' }}>≥ {sfaRef.volumeMin} mL</span>
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '5px', alignItems: 'center', flexWrap: 'wrap' }}>
                      {['1.0', '1.5', '2.0', '2.5', '3.0', '3.5', '4.0', '5.0'].map((vol) => (
                        <button
                          key={vol}
                          type="button"
                          onClick={() => setField('volume', vol)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: '6px',
                            fontSize: '11px',
                            fontWeight: data.volume === vol ? 800 : 600,
                            cursor: 'pointer',
                            border: data.volume === vol ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                            background: data.volume === vol ? 'var(--accent-cyan-subtle)' : 'var(--bg-input)',
                            color: data.volume === vol ? 'var(--accent-cyan)' : 'var(--text-main)',
                          }}
                        >
                          {vol}
                        </button>
                      ))}
                      <input
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        lang="en-US"
                        value={data.volume}
                        onChange={(e) => setField('volume', e.target.value)}
                        placeholder="mL"
                        className="input-control"
                        style={{ width: '70px', height: '27px', fontSize: '12px', fontWeight: 800, padding: '2px 6px', textAlign: 'center', fontFamily: 'monospace' }}
                      />
                    </div>
                  </div>

                  <PillSelector
                    label="Liquefaction time"
                    refRange={`≤ ${sfaRef.liquefactionMax} minutes`}
                    value={data.liquefactionTime}
                    onChange={(val) => setField('liquefactionTime', val)}
                    options={['15 minutes', '20 minutes', '30 minutes', '45 minutes', '60 minutes', 'Delayed (> 60 min)']}
                    abnormalValues={['Delayed (> 60 min)']}
                    allowCustom={true}
                    customPlaceholder="e.g. 25 min"
                  />
                </div>

                {/* Color Swatches */}
                <div style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '10px 14px',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>Color</span>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                      Ref: <strong style={{ color: 'var(--accent-cyan)' }}>Grayish white</strong>
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {COLOR_OPTIONS.map((c) => {
                      const isSelected = data.color.toLowerCase() === c.name.toLowerCase();
                      return (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() => setField('color', c.name)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '4px 10px',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            background: isSelected ? 'var(--accent-cyan-subtle)' : 'var(--bg-input)',
                            border: isSelected ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                            fontSize: '11.5px',
                            fontWeight: isSelected ? 800 : 600,
                            color: isSelected ? 'var(--accent-cyan)' : 'var(--text-main)',
                          }}
                        >
                          <span style={{ width: '11px', height: '11px', borderRadius: '50%', background: c.hex, border: `1.5px solid ${c.border}` }} />
                          <span>{c.name}</span>
                        </button>
                      );
                    })}
                    <input
                      type="text"
                      value={COLOR_OPTIONS.some((c) => c.name.toLowerCase() === data.color.toLowerCase()) ? '' : data.color}
                      onChange={(e) => setField('color', e.target.value)}
                      placeholder="Custom color"
                      className="input-control"
                      style={{ width: '105px', height: '27px', fontSize: '11px', padding: '2px 7px', textAlign: 'center' }}
                    />
                  </div>
                </div>

                {/* Reaction & Viscosity */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Reaction"
                    refRange={`Alkaline (pH ≥ ${sfaRef.phMin})`}
                    value={data.reactionPh}
                    onChange={(val) => setField('reactionPh', val)}
                    options={['Alkaline', 'Slightly Alkaline', 'Neutral', 'Acidic', '7.4', '7.6', '7.8', '8.0']}
                    abnormalValues={['Acidic']}
                    allowCustom={true}
                    customPlaceholder="e.g. pH 7.5"
                  />

                  <PillSelector
                    label="Viscosity"
                    refRange="Normal"
                    value={data.viscosity}
                    onChange={(val) => setField('viscosity', val)}
                    options={['Normal', 'Slightly Viscous', 'Viscous, grade (1)', 'Viscous, grade (2)', 'Viscous, grade (3)', 'High (+)']}
                    abnormalValues={['Viscous, grade (2)', 'Viscous, grade (3)', 'High (+)']}
                    allowCustom={true}
                    customPlaceholder="Custom"
                  />
                </div>
              </div>
            )}

            {/* SECTION 3: MICROSCOPIC EXAMINATION */}
            {(activeTab === 'ALL' || activeTab === 'COUNT') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ fontSize: '11.5px', fontWeight: 900, color: 'var(--accent-cyan)', textTransform: 'uppercase', letterSpacing: '0.5px', borderBottom: '1px solid var(--border-color)', paddingBottom: '4px' }}>
                  2. Microscopic Examination &amp; Total Sperm Count
                </div>

                {/* Hero Sperm Count Card */}
                <div style={{
                  background: 'linear-gradient(135deg, var(--bg-card) 0%, rgba(6, 182, 212, 0.06) 100%)',
                  border: '1.5px solid rgba(6, 182, 212, 0.3)',
                  borderRadius: '10px',
                  padding: '12px 16px',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                      <Zap size={15} color="var(--accent-cyan)" />
                      <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>
                        Total Sperm Count (Concentration × Volume)
                      </strong>
                    </div>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                      Ref: <strong style={{ color: 'var(--accent-cyan)' }}>≥ {sfaRef.concentrationMin} million/mL | ≥ {sfaRef.totalCountMin} million/ejaculate</strong>
                    </span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '12px', alignItems: 'center' }}>
                    <div>
                      <label className="input-label" style={{ fontSize: '11.5px', marginBottom: '6px' }}>
                        Concentration (million / mL):
                      </label>
                      <div style={{ display: 'flex', gap: '5px', alignItems: 'center', flexWrap: 'wrap' }}>
                        {['0 (Azoo)', '5', '10', '15', '25', '45', '60', '75', '100'].map((c) => {
                          const val = c.startsWith('0') ? '0' : c;
                          const isSelected = data.concentration === val;
                          return (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setField('concentration', val)}
                              style={{
                                padding: '4px 8px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: isSelected ? 800 : 600,
                                cursor: 'pointer',
                                border: isSelected ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                                background: isSelected ? 'var(--accent-cyan-subtle)' : 'var(--bg-input)',
                                color: isSelected ? 'var(--accent-cyan)' : 'var(--text-main)',
                              }}
                            >
                              {c}
                            </button>
                          );
                        })}
                        <input
                          type="number" lang="en"
                          step="0.5"
                          value={data.concentration}
                          onChange={(e) => setField('concentration', e.target.value)}
                          className="input-control"
                          style={{ width: '78px', height: '27px', fontSize: '13px', fontWeight: 900, textAlign: 'center' }}
                          placeholder="M/mL"
                        />
                      </div>
                    </div>

                    <div style={{
                      background: 'rgba(6, 182, 212, 0.08)',
                      border: '1px solid rgba(6, 182, 212, 0.25)',
                      borderRadius: '8px',
                      padding: '8px 12px',
                    }}>
                      <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', display: 'block' }}>
                        Total Ejaculate Count (Auto):
                      </span>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' }}>
                        <strong style={{ fontSize: '19px', color: metrics.abnormal.totalCount ? '#ef4444' : '#10b981' }}>
                          {metrics.totalCountDisplay}
                        </strong>
                        <span style={{ fontSize: '11.5px', color: 'var(--text-dim)', fontWeight: 700 }}>million / ejaculate</span>
                      </div>
                      <span style={{ fontSize: '10px', color: 'var(--text-dim)' }}>
                        = {data.concentration || '0'} million/mL × {data.volume || '0'} mL
                      </span>
                    </div>
                  </div>
                </div>

                {/* Pus & RBCs */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Pus (/HPF)"
                    refRange={`≤ ${sfaRef.pusMax} /HPF`}
                    value={data.pusCells}
                    onChange={(val) => setField('pusCells', val)}
                    options={['Nil', '0-2', '2-4', '4-6', '6-8', '8-10', '10-15', '15-20', '> 20']}
                    abnormalValues={['6-8', '8-10', '10-15', '15-20', '> 20']}
                    allowCustom={true}
                    customPlaceholder="e.g. 2-4"
                  />

                  <PillSelector
                    label="RBCs (/HPF)"
                    refRange={`≤ ${sfaRef.rbcMax} /HPF`}
                    value={data.rbcs}
                    onChange={(val) => setField('rbcs', val)}
                    options={['Nil', '0-1', '1-2', '2-4', '4-6', 'Packed']}
                    abnormalValues={['2-4', '4-6', 'Packed']}
                    allowCustom={true}
                    customPlaceholder="e.g. 0-1"
                  />
                </div>

                {/* Agglutination & Spermatogenic Cells */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Agglutination"
                    refRange="0 % / Nil"
                    value={data.agglutination}
                    onChange={(val) => setField('agglutination', val)}
                    options={['0 %', '5 %', '10 %', '20 %', 'Nil', 'Isolated (+)', 'Mixed (++)', 'Severe (+++)']}
                    abnormalValues={['10 %', '20 %', 'Mixed (++)', 'Severe (+++)']}
                    allowCustom={true}
                    customPlaceholder="e.g. 5 %"
                  />

                  <PillSelector
                    label="Spermatogenic cells (/HPF)"
                    refRange="0-3 /HPF"
                    value={data.immatureGermCells}
                    onChange={(val) => setField('immatureGermCells', val)}
                    options={['Nil', '0-1', '1-3', '3-5', '5-8', 'Many']}
                    abnormalValues={['5-8', 'Many']}
                    allowCustom={true}
                    customPlaceholder="e.g. 1-3"
                  />
                </div>

                {/* Epithelial Cells, Microorganisms & Optional Fructose */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Epithelial cells"
                    refRange="Nil / Few"
                    value={data.epithelialCells}
                    onChange={(val) => setField('epithelialCells', val)}
                    options={['Nil', 'Few', '0-1', 'Moderate', 'Many']}
                    abnormalValues={['Many']}
                    allowCustom={true}
                    customPlaceholder="Custom"
                  />

                  <PillSelector
                    label="Microorganisms (Shown if present)"
                    refRange="Nil"
                    value={data.microorganisms}
                    onChange={(val) => setField('microorganisms', val)}
                    options={['Nil', 'Few', 'Bacteria seen (+)', 'Many (++)', 'Trichomonas seen']}
                    abnormalValues={['Bacteria seen (+)', 'Many (++)', 'Trichomonas seen']}
                    allowCustom={true}
                    customPlaceholder="Custom"
                  />

                  <PillSelector
                    label="Fructose (Optional)"
                    refRange="Positive"
                    value={data.fructose || ''}
                    onChange={(val) => setField('fructose', val === 'Not tested' ? '' : val)}
                    options={['Not tested', 'Positive', 'Negative', 'Normal', 'Low']}
                    abnormalValues={['Negative', 'Low']}
                    allowCustom={true}
                    customPlaceholder="Custom"
                  />
                </div>
              </div>
            )}

            {/* SECTION 4: SPERM VITALITY & TIME-COURSE CURVE */}
            {(activeTab === 'ALL' || activeTab === 'VITALITY') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ fontSize: '11.5px', fontWeight: 900, color: 'var(--accent-cyan)', textTransform: 'uppercase', letterSpacing: '0.5px', borderBottom: '1px solid var(--border-color)', paddingBottom: '4px' }}>
                  3. Sperm Vitality &amp; Reactive Time-Course Curve
                </div>

                <div style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}>
                  {/* Primary: After 1 hour */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                    <div>
                      <strong style={{ fontSize: '13px', color: 'var(--text-main)', display: 'block' }}>
                        After 1 hour (% Live Sperm):
                      </strong>
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        Normal ≥ {sfaRef.vitalityMin}% • Calculated: <strong style={{ color: 'var(--accent-cyan)' }}>{metrics.vitality1stMillion}</strong>
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: '5px', alignItems: 'center', flexWrap: 'wrap' }}>
                      {['40', '55', '60', '70', '75', '80', '85'].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setField('vitalityViability', v)}
                          style={{
                            padding: '4px 9px',
                            borderRadius: '6px',
                            fontSize: '11px',
                            fontWeight: data.vitalityViability === v ? 800 : 600,
                            cursor: 'pointer',
                            border: data.vitalityViability === v ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                            background: data.vitalityViability === v ? 'var(--accent-cyan-subtle)' : 'var(--bg-input)',
                            color: data.vitalityViability === v ? 'var(--accent-cyan)' : 'var(--text-main)',
                          }}
                        >
                          {v}%
                        </button>
                      ))}
                      <input
                        type="number" lang="en"
                        value={data.vitalityViability}
                        onChange={(e) => setField('vitalityViability', e.target.value)}
                        className="input-control"
                        style={{ width: '68px', height: '28px', fontSize: '14px', fontWeight: 900, textAlign: 'center', color: metrics.abnormal.vitality ? '#ef4444' : '#10b981' }}
                        min="0"
                        max="100"
                      />
                      <span style={{ fontSize: '12px', fontWeight: 700 }}>%</span>
                    </div>
                  </div>

                  {/* Optional Additional Timepoints for Reactive Curve + Dead Forms */}
                  <div style={{
                    borderTop: '1px dashed var(--border-color)',
                    paddingTop: '10px',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(5, 1fr)',
                    gap: '8px',
                  }}>
                    <div>
                      <label className="input-label" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>30 min % (Opt.)</label>
                      <input
                        type="number" lang="en"
                        min="0"
                        max="100"
                        value={data.vitality30Min}
                        onChange={(e) => setField('vitality30Min', e.target.value)}
                        placeholder="0 / Opt."
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 700, height: '28px', fontSize: '12px' }}
                      />
                    </div>
                    <div>
                      <label className="input-label" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>2nd hr % (Opt.)</label>
                      <input
                        type="number" lang="en"
                        min="0"
                        max="100"
                        value={data.vitality2ndHour}
                        onChange={(e) => setField('vitality2ndHour', e.target.value)}
                        placeholder="0 / Opt."
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 700, height: '28px', fontSize: '12px' }}
                      />
                    </div>
                    <div>
                      <label className="input-label" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>3rd hr % (Opt.)</label>
                      <input
                        type="number" lang="en"
                        min="0"
                        max="100"
                        value={data.vitality3rdHour}
                        onChange={(e) => setField('vitality3rdHour', e.target.value)}
                        placeholder="0 / Opt."
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 700, height: '28px', fontSize: '12px' }}
                      />
                    </div>
                    <div>
                      <label className="input-label" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>4th hr % (Opt.)</label>
                      <input
                        type="number" lang="en"
                        min="0"
                        max="100"
                        value={data.vitality4thHour}
                        onChange={(e) => setField('vitality4thHour', e.target.value)}
                        placeholder="0 / Opt."
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 700, height: '28px', fontSize: '12px' }}
                      />
                    </div>
                    <div style={{ background: 'rgba(239, 68, 68, 0.06)', border: '1px solid rgba(239, 68, 68, 0.25)', borderRadius: '6px', padding: '4px 6px' }}>
                      <label className="input-label" style={{ fontSize: '10px', color: '#ef4444', marginBottom: '2px' }}>
                        Dead (1st hr) %
                      </label>
                      <input
                        type="number" lang="en"
                        min="0"
                        max="100"
                        value={data.deadFormsFirstHour}
                        onChange={(e) => setField('deadFormsFirstHour', e.target.value)}
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 800, height: '26px', fontSize: '12px', color: '#ef4444' }}
                      />
                      <div style={{ fontSize: '9.5px', color: 'var(--text-muted)', textAlign: 'center', marginTop: '2px' }}>
                        {metrics.deadFormsMillion}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* SECTION 5 & 6: SPERM MOTILITY & MORPHOLOGY / COMMENT */}
            {(activeTab === 'ALL' || activeTab === 'MOTILITY') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ fontSize: '11.5px', fontWeight: 900, color: 'var(--accent-cyan)', textTransform: 'uppercase', letterSpacing: '0.5px', borderBottom: '1px solid var(--border-color)', paddingBottom: '4px' }}>
                  4. Sperm Motility (First Hour Profile) &amp; Morphology Comment
                </div>

                {/* Motility Summary & Auto-Balance Bar */}
                <div style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '10px 14px',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Activity size={15} color="var(--accent-cyan)" />
                      <strong style={{ fontSize: '12.5px', color: 'var(--text-main)' }}>
                        First Hour Profile (100% Balance)
                      </strong>
                      <button
                        type="button"
                        onClick={() => setAutoBalanceD((prev) => !prev)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '2px 8px',
                          borderRadius: '999px',
                          fontSize: '10.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: autoBalanceD ? '1px solid #10b981' : '1px solid var(--border-color)',
                          background: autoBalanceD ? 'rgba(16, 185, 129, 0.12)' : 'var(--bg-input)',
                          color: autoBalanceD ? '#10b981' : 'var(--text-muted)',
                        }}
                        title="Automatically adjusts Grade D = 100 - (A + B + C) whenever A, B, or C is entered"
                      >
                        {autoBalanceD ? <Lock size={10} /> : <Unlock size={10} />}
                        <span>Auto Grade D: {autoBalanceD ? 'ON' : 'OFF'}</span>
                      </button>
                    </div>
                    <div style={{ display: 'flex', gap: '12px', fontSize: '11px', flexWrap: 'wrap' }}>
                      <span>
                        Grade A+B: <strong style={{ color: metrics.abnormal.gradeAB ? '#ef4444' : '#10b981' }}>{formatCleanDecimal(metrics.gradeABNum, 1)}%</strong> ({metrics.gradeABMillion})
                      </span>
                      <span>
                        Total Motility: <strong>{formatCleanDecimal(metrics.totalMotilityNum, 1)}%</strong>
                      </span>
                    </div>
                  </div>

                  {/* Colored Visual Bar */}
                  <div style={{ width: '100%', height: '12px', borderRadius: '6px', background: 'var(--bg-input)', display: 'flex', overflow: 'hidden' }}>
                    <div style={{ width: `${metrics.gradeANum}%`, background: '#10b981', transition: 'width 0.15s ease' }} title={`Grade A: ${metrics.gradeANum}%`} />
                    <div style={{ width: `${metrics.gradeBNum}%`, background: '#3b82f6', transition: 'width 0.15s ease' }} title={`Grade B: ${metrics.gradeBNum}%`} />
                    <div style={{ width: `${metrics.gradeCNum}%`, background: '#f59e0b', transition: 'width 0.15s ease' }} title={`Grade C: ${metrics.gradeCNum}%`} />
                    <div style={{ width: `${metrics.gradeDNum}%`, background: '#64748b', transition: 'width 0.15s ease' }} title={`Grade D: ${metrics.gradeDNum}%`} />
                  </div>

                  {metrics.isAzoospermia ? (
                    <div style={{ marginTop: '5px', fontSize: '11px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Info size={12} />
                      <span>Azoospermia detected: Motility grading is 0%.</span>
                    </div>
                  ) : metrics.motilitySum !== 100 && (
                    <div style={{ marginTop: '5px', fontSize: '11px', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <AlertCircle size={12} />
                      <span>Warning: Total motility sum ({metrics.motilitySum}%) does not equal 100%. Please adjust values.</span>
                    </div>
                  )}
                </div>

                {/* 4 Motility Grade Cards with live million/ml */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px' }}>
                  {/* Grade A */}
                  <div style={{ background: 'var(--bg-card)', border: '1.5px solid #10b981', borderRadius: '8px', padding: '9px 10px', textAlign: 'center' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#10b981', display: 'block' }}>Grade A</span>
                    <span style={{ fontSize: '9.5px', color: 'var(--text-muted)', display: 'block', marginBottom: '5px' }}>Rapid, straight line</span>
                    <input
                      type="number" lang="en"
                      value={data.rapidProgressivePR}
                      onChange={(e) => setField('rapidProgressivePR', e.target.value)}
                      className="input-control"
                      style={{ fontSize: '16px', fontWeight: 900, textAlign: 'center', color: '#10b981' }}
                      min="0"
                      max="100"
                    />
                    <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', marginTop: '4px' }}>
                      {metrics.gradeAMillion}
                    </div>
                    <div style={{ display: 'flex', gap: '3px', justifyContent: 'center', marginTop: '5px' }}>
                      {['15', '25', '35', '45'].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setField('rapidProgressivePR', v)}
                          style={{ padding: '2px 4px', fontSize: '9.5px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', cursor: 'pointer' }}
                        >
                          {v}%
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Grade B */}
                  <div style={{ background: 'var(--bg-card)', border: '1.5px solid #3b82f6', borderRadius: '8px', padding: '9px 10px', textAlign: 'center' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#3b82f6', display: 'block' }}>Grade B</span>
                    <span style={{ fontSize: '9.5px', color: 'var(--text-muted)', display: 'block', marginBottom: '5px' }}>Slower, lateral</span>
                    <input
                      type="number" lang="en"
                      value={data.slowProgressivePR}
                      onChange={(e) => setField('slowProgressivePR', e.target.value)}
                      className="input-control"
                      style={{ fontSize: '16px', fontWeight: 900, textAlign: 'center', color: '#3b82f6' }}
                      min="0"
                      max="100"
                    />
                    <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', marginTop: '4px' }}>
                      {metrics.gradeBMillion}
                    </div>
                    <div style={{ display: 'flex', gap: '3px', justifyContent: 'center', marginTop: '5px' }}>
                      {['15', '20', '25', '30'].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setField('slowProgressivePR', v)}
                          style={{ padding: '2px 4px', fontSize: '9.5px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', cursor: 'pointer' }}
                        >
                          {v}%
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Grade C */}
                  <div style={{ background: 'var(--bg-card)', border: '1.5px solid #f59e0b', borderRadius: '8px', padding: '9px 10px', textAlign: 'center' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#f59e0b', display: 'block' }}>Grade C</span>
                    <span style={{ fontSize: '9.5px', color: 'var(--text-muted)', display: 'block', marginBottom: '5px' }}>No forward prog.</span>
                    <input
                      type="number" lang="en"
                      value={data.nonProgressiveNP}
                      onChange={(e) => setField('nonProgressiveNP', e.target.value)}
                      className="input-control"
                      style={{ fontSize: '16px', fontWeight: 900, textAlign: 'center', color: '#f59e0b' }}
                      min="0"
                      max="100"
                    />
                    <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', marginTop: '4px' }}>
                      {metrics.gradeCMillion}
                    </div>
                    <div style={{ display: 'flex', gap: '3px', justifyContent: 'center', marginTop: '5px' }}>
                      {['10', '15', '20', '25'].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setField('nonProgressiveNP', v)}
                          style={{ padding: '2px 4px', fontSize: '9.5px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', cursor: 'pointer' }}
                        >
                          {v}%
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Grade D */}
                  <div style={{ background: 'var(--bg-card)', border: '1.5px solid #64748b', borderRadius: '8px', padding: '9px 10px', textAlign: 'center' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#64748b', display: 'block' }}>
                      Grade D {autoBalanceD ? '(Auto)' : ''}
                    </span>
                    <span style={{ fontSize: '9.5px', color: 'var(--text-muted)', display: 'block', marginBottom: '5px' }}>No movement</span>
                    <input
                      type="number" lang="en"
                      value={data.immotileIM}
                      onChange={(e) => setField('immotileIM', e.target.value)}
                      className="input-control"
                      style={{ fontSize: '16px', fontWeight: 900, textAlign: 'center', color: '#64748b' }}
                      min="0"
                      max="100"
                    />
                    <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', marginTop: '4px' }}>
                      {metrics.gradeDMillion}
                    </div>
                    <div style={{ display: 'flex', gap: '3px', justifyContent: 'center', marginTop: '5px' }}>
                      {['20', '30', '40', '50'].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setField('immotileIM', v)}
                          style={{ padding: '2px 4px', fontSize: '9.5px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', cursor: 'pointer' }}
                        >
                          {v}%
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Morphology (Normal / Abnormal %) */}
                <div style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '12px 14px',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                      <CheckCircle2 size={15} color="var(--accent-cyan)" />
                      <strong style={{ fontSize: '12.5px', color: 'var(--text-main)' }}>
                        Sperm Morphology (Comment Section)
                      </strong>
                    </div>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                      Auto: Abnormal = 100% − Normal
                    </span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '10px' }}>
                    <div style={{ background: 'rgba(16, 185, 129, 0.08)', border: '1.5px solid rgba(16, 185, 129, 0.3)', borderRadius: '8px', padding: '8px 12px' }}>
                      <span style={{ fontSize: '11.5px', color: '#10b981', fontWeight: 800, display: 'block' }}>
                        Normal sperm (%):
                      </span>
                      <div style={{ display: 'flex', gap: '5px', alignItems: 'center', marginTop: '5px', flexWrap: 'wrap' }}>
                        {['4', '30', '50', '65', '70', '80'].map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setField('normalForms', v)}
                            style={{ padding: '3px 7px', borderRadius: '4px', fontSize: '10.5px', fontWeight: 700, border: '1px solid var(--border-color)', background: 'var(--bg-input)', cursor: 'pointer' }}
                          >
                            {v}%
                          </button>
                        ))}
                        <input
                          type="number" lang="en"
                          value={data.normalForms}
                          onChange={(e) => setField('normalForms', e.target.value)}
                          className="input-control"
                          style={{ width: '64px', height: '27px', fontSize: '14px', fontWeight: 900, textAlign: 'center', color: '#10b981' }}
                        />
                      </div>
                    </div>

                    <div style={{ background: 'rgba(239, 68, 68, 0.08)', border: '1.5px solid rgba(239, 68, 68, 0.3)', borderRadius: '8px', padding: '8px 12px' }}>
                      <span style={{ fontSize: '11.5px', color: '#ef4444', fontWeight: 800, display: 'block' }}>
                        Abnormal sperm (%):
                      </span>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '5px' }}>
                        <strong style={{ fontSize: '20px', color: '#ef4444' }}>
                          {formatCleanDecimal(metrics.abnormalFormsNum, 1)} %
                        </strong>
                        <span style={{ fontSize: '10.5px', color: 'var(--text-dim)' }}>= 100% − {formatCleanDecimal(metrics.normalFormsNum, 1)}%</span>
                      </div>
                    </div>
                  </div>

                  {/* Optional Detailed Defects Quick Summary */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '8px' }}>
                    <div>
                      <label className="input-label" style={{ fontSize: '10.5px' }}>Head Defect %</label>
                      <input
                        type="number" lang="en"
                        min="0" max="100"
                        value={data.headDefects}
                        onChange={(e) => setField('headDefects', e.target.value)}
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 800, height: '27px', fontSize: '11.5px', borderColor: '#22c55e' }}
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className="input-label" style={{ fontSize: '10.5px' }}>Neck / Mid %</label>
                      <input
                        type="number" lang="en"
                        min="0" max="100"
                        value={data.neckDefects}
                        onChange={(e) => setField('neckDefects', e.target.value)}
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 800, height: '27px', fontSize: '11.5px', borderColor: '#eab308' }}
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className="input-label" style={{ fontSize: '10.5px' }}>Tail Defect %</label>
                      <input
                        type="number" lang="en"
                        min="0" max="100"
                        value={data.tailDefects}
                        onChange={(e) => setField('tailDefects', e.target.value)}
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 800, height: '27px', fontSize: '11.5px', borderColor: '#2563eb' }}
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className="input-label" style={{ fontSize: '10.5px' }}>Micro Spermia %</label>
                      <input
                        type="number" lang="en"
                        min="0" max="100"
                        value={data.microSpermia || ''}
                        onChange={(e) => setField('microSpermia', e.target.value)}
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 800, height: '27px', fontSize: '11.5px', borderColor: '#ef4444' }}
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className="input-label" style={{ fontSize: '10.5px' }}>ERC (Opt.)</label>
                      <input
                        type="text"
                        value={data.cytoplasmicDroplets}
                        onChange={(e) => setField('cytoplasmicDroplets', e.target.value)}
                        className="input-control"
                        style={{ textAlign: 'center', fontWeight: 700, height: '27px', fontSize: '11.5px' }}
                        placeholder="Nil or %"
                      />
                    </div>
                  </div>
                </div>

                {/* Additional Comment & Impression */}
                <div style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '10px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}>
                  <div>
                    <label className="input-label" style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                      Additional Comment / Pathologist Notes (Printed under Comment:):
                    </label>
                    <textarea
                      rows={2}
                      value={data.pathologistNotes}
                      onChange={(e) => setField('pathologistNotes', e.target.value)}
                      className="textarea-control"
                      placeholder="Optional extra comments printed below Normal/Abnormal sperm lines..."
                      style={{ fontSize: '12px', lineHeight: 1.45 }}
                    />
                  </div>
                  <div>
                    <label className="input-label" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Clinical Impression (Internal metadata):
                    </label>
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '6px' }}>
                      {[
                        'Normozoospermia',
                        'Asthenozoospermia',
                        'Oligozoospermia',
                        'Teratozoospermia',
                        'Oligoasthenoteratozoospermia (OAT)',
                        'Azoospermia',
                        'Leukocytospermia',
                      ].map((diag) => {
                        const isSelected = data.clinicalImpression === diag;
                        return (
                          <button
                            key={diag}
                            type="button"
                            onClick={() => setField('clinicalImpression', diag)}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '5px',
                              fontSize: '10.5px',
                              fontWeight: isSelected ? 800 : 600,
                              cursor: 'pointer',
                              border: isSelected ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                              background: isSelected ? 'var(--accent-cyan-subtle)' : 'var(--bg-input)',
                              color: isSelected ? 'var(--accent-cyan)' : 'var(--text-main)',
                            }}
                          >
                            {diag}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* SECTION 6: DETAILED SPERM MORPHOLOGY SUB-DEFECTS & PAGE 3 ILLUSTRATIONS */}
            {(activeTab === 'ALL' || activeTab === 'MORPHOLOGY') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  flexWrap: 'wrap',
                  borderBottom: '1px solid var(--border-color)',
                  paddingBottom: '5px',
                }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 900, color: 'var(--accent-cyan)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    5. Detailed Sperm Morphology &amp; Anatomical Illustrations (Page 3)
                  </span>
                  {isClassicTemplate ? (
                    <button
                      type="button"
                      onClick={() => void handleSelectSfaTemplate('ADVANCED_3PAGE')}
                      style={{
                        padding: '3px 10px',
                        borderRadius: '999px',
                        fontSize: '10.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        border: '1px solid #0284c7',
                        background: 'rgba(2, 132, 199, 0.08)',
                        color: '#0369a1',
                      }}
                    >
                      مُغلق في النموذج السابق (صفحتان) — اضغط لتفعيل «التقرير المتقدم 3 صفحات»
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setData((prev) => ({
                          ...prev,
                          includeDetailedMorphologyPage: !showPage3InPreview,
                        }))
                      }
                      style={{
                        padding: '3px 10px',
                        borderRadius: '999px',
                        fontSize: '10.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        border: showPage3InPreview
                          ? '1.5px solid #0f766e'
                          : '1px solid var(--border-color)',
                        background: showPage3InPreview
                          ? 'rgba(15, 118, 110, 0.14)'
                          : 'var(--bg-input)',
                        color: showPage3InPreview ? '#0f766e' : 'var(--text-muted)',
                      }}
                    >
                      {showPage3InPreview
                        ? '✓ Page 3 Illustrations: ON (3-Page Report)'
                        : 'Page 3 Illustrations: OFF (2-Page Report)'}
                    </button>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                  {/* 1. Head Defects Card */}
                  <div style={{ background: 'var(--bg-card)', border: '1px solid rgba(34, 197, 94, 0.45)', borderRadius: '8px', padding: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '7px' }}>
                      <strong style={{ fontSize: '11.5px', color: '#15803d' }}>Head Abnormality %</strong>
                      <input
                        type="number" lang="en" min="0" max="100"
                        value={data.headDefects}
                        onChange={(e) => setField('headDefects', e.target.value)}
                        className="input-control"
                        style={{ width: '54px', height: '24px', textAlign: 'center', fontWeight: 900, fontSize: '12px', color: '#15803d' }}
                        placeholder="0"
                      />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 52px', gap: '4px 6px', alignItems: 'center', fontSize: '11px' }}>
                      {(
                        [
                          ['headTapered', 'Tapered'],
                          ['headPyriform', 'Pyriform'],
                          ['headRound', 'Round'],
                          ['headAmorphous', 'Amorphous'],
                          ['headVacuolated', 'Vacuolated'],
                          ['headOthers', 'Others'],
                        ] as Array<[keyof SemenAnalysisData, string]>
                      ).map(([k, lbl]) => (
                        <React.Fragment key={k}>
                          <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>{lbl}</span>
                          <input
                            type="number" lang="en" min="0" max="100"
                            value={String(data[k] || '')}
                            onChange={(e) => setField(k, e.target.value)}
                            className="input-control"
                            style={{ height: '23px', textAlign: 'center', fontSize: '11px', fontWeight: 700, padding: '1px 4px' }}
                            placeholder="0"
                          />
                        </React.Fragment>
                      ))}
                    </div>
                  </div>

                  {/* 2. Neck / Midpiece Defects Card */}
                  <div style={{ background: 'var(--bg-card)', border: '1px solid rgba(234, 179, 8, 0.5)', borderRadius: '8px', padding: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '7px' }}>
                      <strong style={{ fontSize: '11.5px', color: '#a16207' }}>Neck / Midpiece %</strong>
                      <input
                        type="number" lang="en" min="0" max="100"
                        value={data.neckDefects}
                        onChange={(e) => setField('neckDefects', e.target.value)}
                        className="input-control"
                        style={{ width: '54px', height: '24px', textAlign: 'center', fontWeight: 900, fontSize: '12px', color: '#a16207' }}
                        placeholder="0"
                      />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 52px', gap: '4px 6px', alignItems: 'center', fontSize: '11px' }}>
                      {(
                        [
                          ['neckBent', 'Bent neck'],
                          ['neckAsymmetrical', 'Asymmetrical'],
                          ['neckThickInsertion', 'Thick insertion'],
                          ['neckOthers', 'Others'],
                        ] as Array<[keyof SemenAnalysisData, string]>
                      ).map(([k, lbl]) => (
                        <React.Fragment key={k}>
                          <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>{lbl}</span>
                          <input
                            type="number" lang="en" min="0" max="100"
                            value={String(data[k] || '')}
                            onChange={(e) => setField(k, e.target.value)}
                            className="input-control"
                            style={{ height: '23px', textAlign: 'center', fontSize: '11px', fontWeight: 700, padding: '1px 4px' }}
                            placeholder="0"
                          />
                        </React.Fragment>
                      ))}
                    </div>
                  </div>

                  {/* 3. Tail & Micro Spermia Card */}
                  <div style={{ background: 'var(--bg-card)', border: '1px solid rgba(37, 99, 235, 0.45)', borderRadius: '8px', padding: '10px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '8px' }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '7px' }}>
                        <strong style={{ fontSize: '11.5px', color: '#1d4ed8' }}>Tail Abnormality %</strong>
                        <input
                          type="number" lang="en" min="0" max="100"
                          value={data.tailDefects}
                          onChange={(e) => setField('tailDefects', e.target.value)}
                          className="input-control"
                          style={{ width: '54px', height: '24px', textAlign: 'center', fontWeight: 900, fontSize: '12px', color: '#1d4ed8' }}
                          placeholder="0"
                        />
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 52px', gap: '4px 6px', alignItems: 'center', fontSize: '11px' }}>
                        {(
                          [
                            ['tailShort', 'Short'],
                            ['tailBent', 'Bent'],
                            ['tailCoiled', 'Coiled'],
                          ] as Array<[keyof SemenAnalysisData, string]>
                        ).map(([k, lbl]) => (
                          <React.Fragment key={k}>
                            <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>{lbl}</span>
                            <input
                              type="number" lang="en" min="0" max="100"
                              value={String(data[k] || '')}
                              onChange={(e) => setField(k, e.target.value)}
                              className="input-control"
                              style={{ height: '23px', textAlign: 'center', fontSize: '11px', fontWeight: 700, padding: '1px 4px' }}
                              placeholder="0"
                            />
                          </React.Fragment>
                        ))}
                      </div>
                    </div>

                    <div style={{ borderTop: '1px dashed var(--border-color)', paddingTop: '7px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: '11.5px', color: '#dc2626' }}>Micro Spermia %</strong>
                      <input
                        type="number" lang="en" min="0" max="100"
                        value={data.microSpermia || ''}
                        onChange={(e) => setField('microSpermia', e.target.value)}
                        className="input-control"
                        style={{ width: '54px', height: '24px', textAlign: 'center', fontWeight: 900, fontSize: '12px', color: '#dc2626' }}
                        placeholder="0"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TOGGLEABLE EVIDENCE-BASED DIAGNOSTIC REPORT (WHO 6TH ED. 2021 — OFF BY DEFAULT) */}
            <DiagnosticReportControl
              testTitleAr="السائل المنوي S.F.A"
              enabled={isSfaDiagEnabled}
              globalEnabled={globalSfaDiagEnabled}
              mode={diagMode}
              autoText={semenDiagEval.reportText}
              effectiveText={effectiveSfaDiagText}
              severity={semenDiagEval.severity}
              summaryBadge={semenDiagEval.hasSufficientData ? semenDiagEval.classification : undefined}
              sourceLabel={SEMEN_DIAGNOSTIC_SOURCE}
              accentColor="#0f766e"
              presets={SEMEN_DIAGNOSTIC_PRESETS}
              onToggleEnabled={(nextEnabled) => {
                setData((prev) => ({
                  ...prev,
                  diagnosticReportEnabled: nextEnabled,
                  diagnosticReportMode: prev.diagnosticReportMode || 'AUTO',
                  diagnosticReportText:
                    nextEnabled && prev.diagnosticReportMode !== 'CUSTOM'
                      ? semenDiagEval.reportText
                      : prev.diagnosticReportText,
                }));
              }}
              onSaveGlobalDefault={async (nextEnabled) => {
                try {
                  await updateLabProfile({ enableSfaDiagnosticReport: nextEnabled }, true);
                  toast.success(
                    nextEnabled
                      ? 'تم تثبيت تفعيل التقرير التشخيصي للسائل المنوي دائماً للمختبر ✓'
                      : 'تم تثبيت إيقاف التقرير التشخيصي للسائل المنوي دائماً للمختبر',
                    'إعدادات المختبر'
                  );
                } catch (err: any) {
                  toast.error(err?.message || 'تعذر حفظ الإعداد الافتراضي');
                }
              }}
              onResetToAuto={() => {
                setData((prev) => ({
                  ...prev,
                  diagnosticReportMode: 'AUTO',
                  diagnosticReportText: semenDiagEval.reportText,
                }));
              }}
              onSelectPreset={(preset) => {
                setData((prev) => ({
                  ...prev,
                  diagnosticReportMode: 'CUSTOM',
                  diagnosticReportText: preset.reportText,
                }));
              }}
              onChangeCustomText={(text) => {
                setData((prev) => ({
                  ...prev,
                  diagnosticReportMode: 'CUSTOM',
                  diagnosticReportText: text,
                }));
              }}
              onClearText={() => {
                setData((prev) => ({
                  ...prev,
                  diagnosticReportMode: 'CUSTOM',
                  diagnosticReportText: '',
                }));
              }}
            />
          </div>

          {/* RIGHT: LIVE 2/3-PAGE REPORT PREVIEW WITH REACTIVE CHARTS & ANATOMICAL ILLUSTRATIONS */}
          <div className="sfa-preview-pane" style={{
            width: '450px',
            flexShrink: 0,
            borderLeft: '1px solid var(--border-color)',
            background: 'var(--bg-input-deep)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}>
            <div style={{
              padding: '9px 12px',
              borderBottom: '1px solid var(--border-color)',
              background: 'var(--bg-card)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
            }}>
              <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <FileText size={13} color="var(--accent-cyan)" />
                <span>
                  Live Preview ({totalPreviewPages}p • {isClassicTemplate ? 'Classic' : 'Advanced'})
                </span>
              </span>
              <div style={{ display: 'flex', gap: '4px' }}>
                {[
                  { id: 'ALL' as const, label: 'All' },
                  { id: 'P1' as const, label: 'P1' },
                  { id: 'P2' as const, label: 'P2' },
                  ...(showPage3InPreview
                    ? [{ id: 'P3' as const, label: 'P3 (Morph)' }]
                    : []),
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPreviewPageMode(m.id)}
                    style={{
                      padding: '2px 7px',
                      borderRadius: '5px',
                      fontSize: '10px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: previewPageMode === m.id ? '1px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                      background: previewPageMode === m.id ? 'var(--accent-cyan-subtle)' : 'var(--bg-input)',
                      color: previewPageMode === m.id ? 'var(--accent-cyan)' : 'var(--text-muted)',
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '10px', display: 'flex', flexDirection: 'column', gap: '10px' }}>

              {/* LIVE PAPER PREVIEW — PAGE 1 */}
              {(previewPageMode === 'ALL' || previewPageMode === 'P1') && (
                <div style={{
                  background: '#ffffff',
                  color: '#0f172a',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  padding: '12px 14px',
                  boxShadow: '0 2px 8px rgba(15,23,42,0.08)',
                  fontSize: '10px',
                  lineHeight: 1.45,
                }}>
                  {/* Title */}
                  <div style={{ textAlign: 'center', marginBottom: '8px' }}>
                    <span style={{
                      display: 'inline-block',
                      padding: '2px 16px',
                      borderTop: `1.5px solid ${primaryAccent}`,
                      borderBottom: `1.5px solid ${primaryAccent}`,
                      fontWeight: 800,
                      fontSize: '11.5px',
                      color: '#0f172a',
                    }}>
                      Seminal Fluid Analysis
                    </span>
                  </div>

                  {/* Collection */}
                  <div style={{ marginBottom: '7px' }}>
                    {previewSectionHead('Collection')}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px', fontSize: '9.5px' }}>
                      <div><strong>Sample obtained by:</strong> {data.sampleObtainedBy || 'Masturbation'}</div>
                      <div><strong>Abstinence period:</strong> {data.abstinenceDays || '3 days'}</div>
                      {String(data.collectionTime || '').trim() && (
                        <div><strong>Collection time:</strong> {data.collectionTime}</div>
                      )}
                    </div>
                  </div>

                  {/* Macroscopic */}
                  <div style={{ marginBottom: '7px' }}>
                    {previewSectionHead('Macroscopic Examination')}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '3px 8px', fontSize: '9.5px' }}>
                      <div>
                        <strong>Volume:</strong>{' '}
                        <span style={metrics.abnormal.volume ? { color: '#b91c1c', fontWeight: 800, fontStyle: 'italic', textDecoration: 'underline' } : { fontWeight: 600 }}>
                          {data.volume} mL
                        </span>
                        {!isClassicTemplate && <span style={{ fontSize: '8px', color: '#64748b' }}> (≥{sfaRef.volumeMin})</span>}
                      </div>
                      <div><strong>Liquefaction:</strong> {data.liquefactionTime}{!isClassicTemplate && <span style={{ fontSize: '8px', color: '#64748b' }}> (≤{sfaRef.liquefactionMax}m)</span>}</div>
                      <div><strong>Color:</strong> {data.color}</div>
                      <div><strong>Reaction:</strong> {data.reactionPh}{!isClassicTemplate && <span style={{ fontSize: '8px', color: '#64748b' }}> (≥{sfaRef.phMin})</span>}</div>
                      <div>
                        <strong>Viscosity:</strong>{' '}
                        <span style={metrics.abnormal.viscosity ? { color: '#b91c1c', fontWeight: 700 } : {}}>
                          {data.viscosity}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Microscopic */}
                  <div style={{ marginBottom: '7px' }}>
                    {previewSectionHead('Microscopic Examination')}
                    <div style={{ fontSize: '9.5px', marginBottom: '4px' }}>
                      <strong>Total Sperm Count :</strong>{' '}
                      <strong style={{ color: metrics.abnormal.concentration ? '#b91c1c' : '#0f172a' }}>{data.concentration || '0'}</strong> million / mL ={' '}
                      <strong style={{ color: metrics.abnormal.totalCount ? '#b91c1c' : '#0f172a' }}>{metrics.totalCountDisplay}</strong> million / ejaculate
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 8px', fontSize: '9.5px' }}>
                      <div><strong>Pus:</strong> {formatHpfDisplay(data.pusCells)}</div>
                      <div><strong>RBCs:</strong> {formatHpfDisplay(data.rbcs)}</div>
                      <div><strong>Agglutination:</strong> {data.agglutination}</div>
                      <div><strong>Spermatogenic cells:</strong> {formatHpfDisplay(data.immatureGermCells)}</div>
                      <div><strong>Epithelial cells:</strong> {data.epithelialCells || 'Nil'}</div>
                      {String(data.fructose || '').trim() && (
                        <div><strong>Fructose:</strong> {data.fructose}</div>
                      )}
                    </div>
                  </div>

                  {/* Sperm Vitality + Live SVGs */}
                  <div>
                    {previewSectionHead('Sperm Vitality')}
                    <div style={{ fontSize: '9.5px', marginBottom: '5px', display: 'flex', gap: '12px' }}>
                      <span><strong>After 1 hour :</strong></span>
                      <strong style={{ color: metrics.abnormal.vitality ? '#b91c1c' : '#0f172a' }}>{formatCleanDecimal(metrics.vitality1stNum, 1)} %</strong>
                      <span style={{ color: '#334155', fontWeight: 600 }}>{metrics.vitality1stMillion}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <div style={{ flex: 1.25, minWidth: 0 }} dangerouslySetInnerHTML={{ __html: vitalityCurveSvg }} />
                      <div style={{ flex: 0.9, minWidth: 0 }} dangerouslySetInnerHTML={{ __html: vitalityOvumSvg }} />
                    </div>
                  </div>

                  <div style={{ textAlign: 'right', fontSize: '8.5px', color: '#64748b', marginTop: '6px', borderTop: '1px dashed #e2e8f0', paddingTop: '3px' }}>
                    page 1 from {totalPreviewPages}
                  </div>
                </div>
              )}

              {/* LIVE PAPER PREVIEW — PAGE 2 */}
              {(previewPageMode === 'ALL' || previewPageMode === 'P2') && (
                <div style={{
                  background: '#ffffff',
                  color: '#0f172a',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  padding: '12px 14px',
                  boxShadow: '0 2px 8px rgba(15,23,42,0.08)',
                  fontSize: '10px',
                  lineHeight: 1.45,
                }}>
                  {previewSectionHead('Sperm Motility')}
                  <div style={{ marginBottom: '6px', display: 'inline-flex', alignItems: 'center', gap: '4px', borderBottom: `1px solid ${primaryAccent}`, paddingRight: '8px', fontSize: '9.5px', fontWeight: 800 }}>
                    <span style={{ color: primaryAccent }}>&#9656;</span>
                    <span>First hour profile</span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <div style={{ flex: 1.4, minWidth: 0, fontSize: '8.8px' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <tbody>
                          <tr>
                            <td style={{ padding: '2px 0', fontWeight: 700 }}>Grade A (Rapid)</td>
                            <td style={{ padding: '2px 2px', fontWeight: 700 }}>:</td>
                            <td style={{ padding: '2px 2px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatCleanDecimal(metrics.gradeANum, 1)} %</td>
                            <td style={{ padding: '2px 0 2px 4px', color: '#334155', whiteSpace: 'nowrap' }}>{metrics.gradeAMillion}</td>
                          </tr>
                          <tr>
                            <td style={{ padding: '2px 0', fontWeight: 700 }}>Grade B (Slow)</td>
                            <td style={{ padding: '2px 2px', fontWeight: 700 }}>:</td>
                            <td style={{ padding: '2px 2px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatCleanDecimal(metrics.gradeBNum, 1)} %</td>
                            <td style={{ padding: '2px 0 2px 4px', color: '#334155', whiteSpace: 'nowrap' }}>{metrics.gradeBMillion}</td>
                          </tr>
                          <tr>
                            <td style={{ padding: '2px 0', fontWeight: 700 }}>Grade C (Non-prog.)</td>
                            <td style={{ padding: '2px 2px', fontWeight: 700 }}>:</td>
                            <td style={{ padding: '2px 2px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatCleanDecimal(metrics.gradeCNum, 1)} %</td>
                            <td style={{ padding: '2px 0 2px 4px', color: '#334155', whiteSpace: 'nowrap' }}>{metrics.gradeCMillion}</td>
                          </tr>
                          <tr>
                            <td style={{ padding: '2px 0', fontWeight: 700 }}>Grade D (Immotile)</td>
                            <td style={{ padding: '2px 2px', fontWeight: 700 }}>:</td>
                            <td style={{ padding: '2px 2px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatCleanDecimal(metrics.gradeDNum, 1)} %</td>
                            <td style={{ padding: '2px 0 2px 4px', color: '#334155', whiteSpace: 'nowrap' }}>{metrics.gradeDMillion}</td>
                          </tr>
                          <tr>
                            <td style={{ padding: '2px 0', fontWeight: 800 }}>Grade A+B (PR)</td>
                            <td style={{ padding: '2px 2px', fontWeight: 800 }}>:</td>
                            <td style={{ padding: '2px 2px', textAlign: 'right', fontWeight: 800, color: metrics.abnormal.gradeAB ? '#b91c1c' : '#0f172a', whiteSpace: 'nowrap' }}>
                              {formatCleanDecimal(metrics.gradeABNum, 1)} %
                            </td>
                            <td style={{ padding: '2px 0 2px 4px', color: '#334155', fontWeight: 700, whiteSpace: 'nowrap' }}>{metrics.gradeABMillion}</td>
                          </tr>
                        </tbody>
                      </table>

                      <div style={{ margin: '4px 0 3px', fontSize: '8.2px', fontWeight: 800, fontStyle: 'italic', color: '#1e293b' }}>
                        {isClassicTemplate
                          ? `Normal: Progressive Motility (Grade A+B) ≥ ${sfaRef.progressiveABMin}%, Total Motility (A+B+C) ≥ ${sfaRef.totalMotilityMin}%`
                          : `Normal: Progressive Motility (Grade A+B) ≥ ${sfaRef.progressiveABMin}%, Total Motility (A+B+C) ≥ ${sfaRef.totalMotilityMin}% (WHO 6th Ed. 2021)`}
                      </div>

                      <div style={{ fontSize: '8.8px', display: 'flex', gap: '6px', alignItems: 'baseline' }}>
                        <strong style={{ textDecoration: 'underline' }}>Dead forms (1st hr):</strong>
                        <strong style={{ color: metrics.abnormal.deadForms ? '#b91c1c' : '#0f172a' }}>{formatCleanDecimal(metrics.deadFormsNum, 1)} %</strong>
                        <span style={{ color: '#334155' }}>{metrics.deadFormsMillion}</span>
                      </div>
                    </div>

                    <div style={{ flex: 0.95, minWidth: 0 }} dangerouslySetInnerHTML={{ __html: motilityBarSvg }} />
                  </div>

                  {/* Reactive PR / NP / IM Pie Chart (Advanced Template Only) */}
                  {!isClassicTemplate && (
                    <div style={{ marginTop: '6px', borderTop: '1px dashed #e2e8f0', paddingTop: '6px' }}>
                      <div dangerouslySetInnerHTML={{ __html: motilityPieSvg }} />
                    </div>
                  )}

                  {/* Comment & Diagnostic Report Preview — rendered at end of Page 2 only in 2-page mode */}
                  {!showPage3InPreview && (
                    <>
                      <div style={{ marginTop: '8px' }}>
                        <div style={{ fontSize: '10px', fontWeight: 900, fontStyle: 'italic', textDecoration: 'underline', marginBottom: '3px' }}>
                          Comment:
                        </div>
                        <div style={{ paddingLeft: '14px', fontSize: '9.5px', lineHeight: 1.55 }}>
                          <div>Normal sperm <strong>{formatCleanDecimal(metrics.normalFormsNum, 1)} %</strong></div>
                          <div>Abnormal sperm <strong>{formatCleanDecimal(metrics.abnormalFormsNum, 1)} %</strong></div>
                          {data.pathologistNotes.trim() && (
                            <div style={{ marginTop: '3px', color: '#334155', whiteSpace: 'pre-wrap' }}>{data.pathologistNotes.trim()}</div>
                          )}
                        </div>
                      </div>

                      {/* Diagnostic Report Preview (STRICTLY HIDDEN WHEN OFF) */}
                      {isSfaDiagEnabled && effectiveSfaDiagText.trim() && (
                        <div style={{
                          marginTop: '8px',
                          padding: '7px 9px',
                          borderRadius: '5px',
                          border: `1px solid ${primaryAccent}`,
                          borderLeft: `3.5px solid ${primaryAccent}`,
                          background: '#f8fafc',
                          fontSize: '9px',
                          lineHeight: 1.45,
                        }}>
                          <div style={{ fontWeight: 900, color: primaryAccent, marginBottom: '2px', textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                            Diagnostic Interpretation (WHO 6th Ed. 2021):
                          </div>
                          <div style={{ color: '#0f172a', fontWeight: 600 }}>{effectiveSfaDiagText.trim()}</div>
                        </div>
                      )}
                    </>
                  )}

                  <div style={{ textAlign: 'right', fontSize: '8.5px', color: '#64748b', marginTop: '6px', borderTop: '1px dashed #e2e8f0', paddingTop: '3px' }}>
                    page 2 from {totalPreviewPages}
                  </div>
                </div>
              )}

              {/* LIVE PAPER PREVIEW — PAGE 3 (DETAILED MORPHOLOGY & ANATOMICAL ILLUSTRATIONS — ADVANCED TEMPLATE) */}
              {showPage3InPreview &&
                (previewPageMode === 'ALL' || previewPageMode === 'P3') && (
                  <div style={{
                    background: '#ffffff',
                    color: '#0f172a',
                    border: '1px solid #cbd5e1',
                    borderRadius: '6px',
                    padding: '12px 14px',
                    boxShadow: '0 2px 8px rgba(15,23,42,0.08)',
                    fontSize: '9.5px',
                    lineHeight: 1.4,
                  }}>
                    {previewSectionHead('Detailed Sperm Morphology & Illustrations')}

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', fontSize: '9px', background: '#f8fafc', padding: '4px 8px', borderRadius: '4px', border: '1px solid #e2e8f0' }}>
                      <span><strong>Normal Sperms:</strong> {formatCleanDecimal(metrics.normalFormsNum, 1)}%</span>
                      <span><strong>Terato / Abnormal:</strong> {formatCleanDecimal(metrics.abnormalFormsNum, 1)}%</span>
                      <span style={{ color: '#64748b', fontWeight: 700 }}>≥ {sfaRef.normalMorphologyMin}% accepted</span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', alignItems: 'center', marginBottom: '7px' }}>
                      <div style={{ fontSize: '8.5px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: '2px' }}>
                          <strong style={{ color: '#15803d' }}>Head Abnormality</strong>
                          <strong>{formatCleanDecimal(metrics.morphologyBreakdown.headTotal, 1)} %</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: '2px' }}>
                          <strong style={{ color: '#a16207' }}>Neck / Midpiece</strong>
                          <strong>{formatCleanDecimal(metrics.morphologyBreakdown.neckTotal, 1)} %</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: '2px' }}>
                          <strong style={{ color: '#1d4ed8' }}>Tail Abnormality</strong>
                          <strong>{formatCleanDecimal(metrics.morphologyBreakdown.tailTotal, 1)} %</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <strong style={{ color: '#dc2626' }}>Micro Spermia</strong>
                          <strong>{formatCleanDecimal(metrics.morphologyBreakdown.microTotal, 1)} %</strong>
                        </div>
                      </div>
                      <div dangerouslySetInnerHTML={{ __html: morphologyBarSvg }} />
                    </div>

                    {/* 4 Anatomical Vector Panels */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                      <div dangerouslySetInnerHTML={{ __html: headDiagramSvg }} />
                      <div dangerouslySetInnerHTML={{ __html: neckDiagramSvg }} />
                      <div dangerouslySetInnerHTML={{ __html: tailDiagramSvg }} />
                      <div dangerouslySetInnerHTML={{ __html: microDiagramSvg }} />
                    </div>

                    {/* Comment Preview — rendered at end of Page 3 (final page of 3-page report) */}
                    <div style={{ marginTop: '8px' }}>
                      <div style={{ fontSize: '9.5px', fontWeight: 900, fontStyle: 'italic', textDecoration: 'underline', marginBottom: '2px' }}>
                        Comment:
                      </div>
                      <div style={{ paddingLeft: '10px', fontSize: '9px', lineHeight: 1.45 }}>
                        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                          <span>Normal sperm <strong>{formatCleanDecimal(metrics.normalFormsNum, 1)} %</strong></span>
                          <span style={{ color: '#94a3b8' }}>|</span>
                          <span>Abnormal sperm <strong>{formatCleanDecimal(metrics.abnormalFormsNum, 1)} %</strong></span>
                        </div>
                        {data.pathologistNotes.trim() && (
                          <div style={{ marginTop: '3px', color: '#334155', whiteSpace: 'pre-wrap' }}>{data.pathologistNotes.trim()}</div>
                        )}
                      </div>
                    </div>

                    {/* Diagnostic Report Preview (STRICTLY HIDDEN WHEN OFF — rendered at end of Page 3) */}
                    {isSfaDiagEnabled && effectiveSfaDiagText.trim() && (
                      <div style={{
                        marginTop: '7px',
                        padding: '6px 8px',
                        borderRadius: '5px',
                        border: `1px solid ${primaryAccent}`,
                        borderLeft: `3.5px solid ${primaryAccent}`,
                        background: '#f8fafc',
                        fontSize: '8.8px',
                        lineHeight: 1.4,
                      }}>
                        <div style={{ fontWeight: 900, color: primaryAccent, marginBottom: '2px', textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                          Diagnostic Interpretation (WHO 6th Ed. 2021):
                        </div>
                        <div style={{ color: '#0f172a', fontWeight: 600 }}>{effectiveSfaDiagText.trim()}</div>
                      </div>
                    )}

                    <div style={{ textAlign: 'right', fontSize: '8.5px', color: '#64748b', marginTop: '6px', borderTop: '1px dashed #e2e8f0', paddingTop: '3px' }}>
                      page 3 from 3
                    </div>
                  </div>
                )}

            </div>

            <div style={{ padding: '10px 12px', borderTop: '1px solid var(--border-color)', background: 'var(--bg-card)' }}>
              <button
                type="button"
                onClick={handleSaveAndApply}
                className="btn-cyan-primary"
                style={{ width: '100%', height: '35px', fontSize: '12.5px', fontWeight: 800, borderRadius: '8px' }}
              >
                <Check size={15} />
                <span>Apply &amp; Save {totalPreviewPages}-Page Report Now</span>
              </button>
            </div>
          </div>

        </div>

        {/* BOTTOM STATUS BAR */}
        <div style={{
          padding: '7px 16px',
          background: 'var(--bg-card)',
          borderTop: '1px solid var(--border-color)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: '11px',
          color: 'var(--text-muted)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#10b981' }} />
            <span>
              {selectedSfaTemplate === 'CLASSIC_2PAGE'
                ? 'S.F.A 2-Page Clinical Report • Classic Layout • Auto Grade D Balance'
                : 'S.F.A 3-Page Clinical Report • Reactive Vitality Curve, Motility Charts & Anatomical Morphology • Auto Grade D Balance'}
            </span>
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            {activeTab !== 'ALL' && activeTab !== 'PHYSICAL' && (
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'MORPHOLOGY') setActiveTab('MOTILITY');
                  else if (activeTab === 'MOTILITY') setActiveTab('VITALITY');
                  else if (activeTab === 'VITALITY') setActiveTab('COUNT');
                  else if (activeTab === 'COUNT') setActiveTab('PHYSICAL');
                }}
                className="btn-secondary"
                style={{ padding: '3px 10px', fontSize: '11px' }}
              >
                <ChevronLeft size={13} />
                <span>Previous</span>
              </button>
            )}

            {activeTab !== 'ALL' && activeTab !== 'MORPHOLOGY' && (
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'PHYSICAL') setActiveTab('COUNT');
                  else if (activeTab === 'COUNT') setActiveTab('VITALITY');
                  else if (activeTab === 'VITALITY') setActiveTab('MOTILITY');
                  else if (activeTab === 'MOTILITY') setActiveTab('MORPHOLOGY');
                }}
                className="btn-secondary"
                style={{ padding: '3px 10px', fontSize: '11px', color: 'var(--accent-cyan)' }}
              >
                <span>Next</span>
                <ChevronRight size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      <SpecializedRangeCustomizerModal
        isOpen={showRangeCustomizer}
        formKey="sfa"
        onClose={() => setShowRangeCustomizer(false)}
      />
    </div>
  );
}
