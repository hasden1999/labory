'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, 
  Check, 
  RotateCcw, 
  Sparkles, 
  User, 
  FileText, 
  ChevronRight, 
  ChevronLeft,
  Activity,
  FlaskConical,
  Eye,
  Microscope,
  CheckCircle2,
  AlertCircle,
  Printer
} from 'lucide-react';
import { useToast } from './Toast';
import { useLab } from './LabContext';
import MultiEntryCombobox, { MultiEntryItem, generateUniqueId } from './common/MultiEntryCombobox';
import { DEFAULT_CLINICAL_TEMPLATES, ClinicalTemplates } from '../lib/clinicalTemplatesConfig';
import { applyReplacements } from '../lib/clinicalIntelligence';
import {
  canonicalizeGueFlagKey,
  evaluateGueParameter,
  formatGueMicroscopicHpf,
  parseGueFlagOverrides,
  serializeGueFlagOverrides,
  type GueCustomRangesMap,
  type GueFieldFlagMap,
  type GueSection,
} from '../lib/gueEvaluation';
import { resolveGueEffectiveRanges } from '../lib/specializedFormRanges';
import SpecializedRangeCustomizerModal, {
  SpecializedRangeTriggerButton,
} from './workstations/SpecializedRangeCustomizerModal';

/**
 * Item 1: Normalize graded chemical options 1+ -> +, 2+ -> ++, 3+ -> +++
 */
export function normalizeGradedChemical(val?: string | null): string {
  if (!val) return '';
  const s = String(val).trim();
  if (s === '1+') return '+';
  if (s === '2+') return '++';
  if (s === '3+' || s === '4+') return '+++';
  return s;
}

export const DEFAULT_CRYSTALS_SUGGESTIONS = [
  'Calcium oxalate',
  'Calcium oxalate (monohydrate)',
  'Calcium oxalate (dihydrate)',
  'Uric acid',
  'Triple phosphate',
  'Amorphous urates',
  'Amorphous phosphates',
  'Calcium carbonate',
  'Calcium phosphate',
  'Ammonium biurate',
  'Cystine',
  'Cholesterol',
  'Bilirubin',
  'Leucine',
  'Tyrosine',
  'Sulfa crystals',
  'Hippuric acid',
  'Sodium urate'
];

export const DEFAULT_CASTS_SUGGESTIONS = [
  'Hyaline casts',
  'Hyaline cast',
  'Granular casts',
  'Granular cast (fine)',
  'Granular cast (coarse)',
  'Cellular casts',
  'RBC cast',
  'WBC cast',
  'Epithelial cell cast',
  'Waxy casts',
  'Waxy cast',
  'Fatty cast',
  'Broad cast',
  'Mixed cast'
];

export const DEFAULT_YEAST_SUGGESTIONS = [
  'Yeast cells',
  'Budding yeast',
  'Yeast with pseudohyphae',
  'Pseudohyphae',
  'Budding yeast with pseudohyphae',
  'Candida albicans'
];

export const QUANTITY_OPTIONS = ['Few', '+', '++', '+++', '++++', '+++++', 'Many'];

export interface UrineAnalysisData {
  // Physical Examination
  color: string;
  appearance: string;
  spGravity: string;
  reactionPh: string;
  volume: string;
  odor: string;

  // Chemical Examination
  protein: string;
  glucose: string;
  ketones: string;
  bilirubin: string;
  urobilinogen: string;
  blood: string;
  nitrite: string;
  leukocyteEsterase: string;

  // Microscopic Examination
  pusCells: string;
  rbcs: string;
  epithelialCells: string;
  bacteria: string;
  mucus: string;
  otherNotes: string;

  // Multi-entry lists (Items 1 & 3)
  crystalsList: MultiEntryItem[];
  castsList: MultiEntryItem[];
  yeastsList: MultiEntryItem[];

  // Free-text Other (Item 2)
  microscopicOther: string;

  // Per-field manual flag overrides (optional: 'ABNORMAL' | 'NORMAL')
  _fieldFlags?: GueFieldFlagMap;

  // Backward compatibility legacy fields
  crystals?: string;
  calciumOxalate?: string;
  uricAcid?: string;
  triplePhosphate?: string;
  amorphous?: string;
  casts?: string;
  castType?: string;
  castQty?: string;
  yeast?: string;
  yeastName?: string;
  yeastQty?: string;
  trichomonas?: string;
  trichomonasName?: string;
  trichomonasQty?: string;
}

export const DEFAULT_URINE_DATA: UrineAnalysisData = {
  color: 'Yellow',
  appearance: 'Clear',
  spGravity: '1.020',
  reactionPh: '6.0',
  volume: 'Random',
  odor: 'Normal',

  protein: 'Nil',
  glucose: 'Nil',
  ketones: 'Nil',
  bilirubin: 'Negative',
  urobilinogen: 'Normal',
  blood: 'Negative',
  nitrite: 'Negative',
  leukocyteEsterase: 'Negative',

  pusCells: '0-2',
  rbcs: '0-2',
  epithelialCells: 'Few',
  bacteria: 'Nil',
  mucus: 'Nil',
  otherNotes: '',

  crystalsList: [],
  castsList: [],
  yeastsList: [],
  microscopicOther: '',

  crystals: 'Nil',
  calciumOxalate: 'Nil',
  uricAcid: 'Nil',
  triplePhosphate: 'Nil',
  amorphous: 'Nil',
  casts: 'Nil',
  castType: '',
  castQty: 'Nil',
  yeast: 'Nil',
  yeastName: '',
  yeastQty: 'Nil',
  trichomonas: 'Nil',
  trichomonasName: '',
  trichomonasQty: 'Nil',
};

// Color Swatches Definition
const COLOR_OPTIONS = [
  { name: 'Straw', hex: '#fef9c3', border: '#facc15' },
  { name: 'Yellow', hex: '#fde047', border: '#eab308' },
  { name: 'Pale Yellow', hex: '#fef08a', border: '#eab308' },
  { name: 'Dark Yellow', hex: '#eab308', border: '#ca8a04' },
  { name: 'Amber', hex: '#d97706', border: '#b45309' },
  { name: 'Red / Bloody', hex: '#f87171', border: '#dc2626' },
  { name: 'Orange', hex: '#fb923c', border: '#ea580c' },
  { name: 'Brownish', hex: '#a8a29e', border: '#78716c' },
];

// Module-level Helper Component for Clinical Option Pills (Hoisted for stable DOM identity)
export const PillSelector = ({
  label,
  refRange,
  value,
  onChange,
  options,
  abnormalValues = [],
  allowCustomInput = false,
  customInputPlaceholder = 'أو اكتب يدوياً (مثال: 6-8)...',
  isNumericOnly = false,
  evalKey,
  evalSection,
  customRanges,
}: {
  label: string;
  refRange?: string;
  value: string;
  onChange: (val: string) => void;
  options: string[];
  abnormalValues?: string[];
  allowCustomInput?: boolean;
  customInputPlaceholder?: string;
  isNumericOnly?: boolean;
  evalKey?: string;
  evalSection?: GueSection;
  customRanges?: GueCustomRangesMap;
}) => {
  const getValEval = (candidate: string) => {
    if (evalKey) {
      return evaluateGueParameter(evalKey, candidate, evalSection, undefined, customRanges);
    }
    if (abnormalValues.includes(candidate)) {
      return { flag: 'HIGH' as const, isAbnormal: true, isHigh: true, isLow: false, color: '#dc2626', arrow: '↑' as const };
    }
    return { flag: 'NORMAL' as const, isAbnormal: false, isHigh: false, isLow: false, color: '', arrow: '' as const };
  };

  const currentEval = getValEval(value);

  return (
    <div style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--border-color)',
      borderRadius: '8px',
      padding: '10px 14px',
      boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
          {label}
        </span>
        {refRange && (
          <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
            Ref: <span style={{ color: 'var(--text-main)', fontWeight: 700 }}>{refRange}</span>
          </span>
        )}
      </div>

      {/* Prominent Direct Free Text Manual Input (Item 2) */}
      {allowCustomInput && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', width: '100%' }}>
          <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700, whiteSpace: 'nowrap' }}>إدخال حر:</span>
          <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
            <input
              type="text"
              data-testid={`freetext-${label}`}
              placeholder={customInputPlaceholder}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onBlur={(e) => {
                e.target.style.borderColor = currentEval.isAbnormal ? currentEval.color : 'var(--border-color)';
                const replaced = applyReplacements(e.target.value);
                if (replaced !== e.target.value) {
                  onChange(replaced);
                }
              }}
              style={{
                width: '100%',
                padding: currentEval.isAbnormal ? '6px 28px 6px 12px' : '6px 12px',
                borderRadius: '6px',
                border: currentEval.isAbnormal ? `1.5px solid ${currentEval.color}` : '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                color: currentEval.isAbnormal ? currentEval.color : 'var(--text-main)',
                fontSize: '13px',
                fontWeight: currentEval.isAbnormal ? 900 : 700,
                fontFamily: 'JetBrains Mono, monospace',
                outline: 'none',
              }}
              onFocus={(e) => (e.target.style.borderColor = currentEval.isAbnormal ? currentEval.color : '#475569')}
            />
            {currentEval.isAbnormal && currentEval.arrow && (
              <span
                style={{
                  position: 'absolute',
                  right: '9px',
                  color: currentEval.color,
                  fontWeight: 900,
                  fontSize: '14px',
                  fontFamily: 'Arial, sans-serif',
                  pointerEvents: 'none',
                }}
              >
                {currentEval.arrow}
              </span>
            )}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
        {((value && !options.includes(value) && !allowCustomInput) ? [...options, value] : options).map((opt) => {
          const isSelected = value === opt;
          const optEval = getValEval(opt);
          return (
            <button
              key={opt}
              type="button"
              onClick={() => onChange(applyReplacements(opt))}
              style={{
                padding: '5px 12px',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: isSelected ? 800 : 600,
                cursor: 'pointer',
                border: isSelected
                  ? optEval.isAbnormal
                    ? `1.5px solid ${optEval.color}`
                    : '1.5px solid #334155'
                  : '1px solid var(--border-color)',
                background: isSelected
                  ? optEval.isAbnormal
                    ? 'var(--bg-card)'
                    : 'var(--bg-card-subtle)'
                  : 'var(--bg-input)',
                color: isSelected
                  ? optEval.isAbnormal
                    ? optEval.color
                    : 'var(--text-main)'
                  : 'var(--text-main)',
                transition: 'all 0.12s ease',
              }}
            >
              {opt}
              {isSelected && optEval.isAbnormal && optEval.arrow ? ` ${optEval.arrow}` : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
};

// Module-level Helper Component for Flexible Crystal Row with Nil, +, ++, +++, ++++, Full Field
export const CrystalSelectorRow = ({
  name,
  arabicName,
  value,
  onChange,
}: {
  name: string;
  arabicName?: string;
  value: string;
  onChange: (val: string) => void;
}) => {
  const levels = ['Nil', '+', '++', '+++', '++++', 'Full Field'];
  const isPositive = value && value !== 'Nil';

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '5px 0',
      borderBottom: '1px dashed var(--border-color)'
    }}>
      <div style={{ minWidth: '150px' }}>
        <span style={{ fontSize: '12px', fontWeight: 700, color: isPositive ? '#dc2626' : 'var(--text-main)' }}>
          • {name} {isPositive && <span style={{ fontWeight: 800 }}>({value}) ↑</span>}
        </span>
      </div>
      <div style={{ display: 'flex', gap: '4px', flex: 1, maxWidth: '340px' }}>
        {levels.map((lvl) => {
          const isSelected = value === lvl;
          const isLvlPositive = lvl !== 'Nil';
          return (
            <button
              key={lvl}
              type="button"
              onClick={() => onChange(lvl)}
              style={{
                flex: 1,
                padding: '5px 0',
                borderRadius: '6px',
                fontSize: lvl === 'Full Field' ? '10px' : '11px',
                fontWeight: isSelected ? 800 : 600,
                cursor: 'pointer',
                border: isSelected
                  ? (isLvlPositive ? '1.5px solid #dc2626' : '1.5px solid #334155')
                  : '1px solid var(--border-color)',
                background: isSelected
                  ? (isLvlPositive ? 'var(--bg-card)' : 'var(--bg-card-subtle)')
                  : 'var(--bg-input)',
                color: isSelected
                  ? (isLvlPositive ? '#dc2626' : 'var(--text-main)')
                  : 'var(--text-main)',
                whiteSpace: 'nowrap',
                transition: 'all 0.12s ease',
              }}
            >
              {lvl}
            </button>
          );
        })}
      </div>
    </div>
  );
};

interface UrineFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (formattedResult: string, rawData: UrineAnalysisData) => void;
  initialData?: Partial<UrineAnalysisData> | string;
  patientName?: string;
  sampleNumber?: number | string;
}

export default function UrineFormModal({
  isOpen,
  onClose,
  onApply,
  initialData,
  patientName = 'Patient',
  sampleNumber = '---',
}: UrineFormModalProps) {
  const toast = useToast();
  const { labProfile } = useLab();
  const [showRangeCustomizer, setShowRangeCustomizer] = useState(false);
  const gueCustomRanges = useMemo(() => resolveGueEffectiveRanges(labProfile), [labProfile]);

  // Tab State: 'PHYSICAL' | 'CHEMICAL' | 'MICROSCOPIC'
  const [activeTab, setActiveTab] = useState<'PHYSICAL' | 'CHEMICAL' | 'MICROSCOPIC'>('PHYSICAL');

  const [data, setData] = useState<UrineAnalysisData>(DEFAULT_URINE_DATA);
  const [clinicalTemplates, setClinicalTemplates] = useState<ClinicalTemplates>(DEFAULT_CLINICAL_TEMPLATES);

  // Load data-driven clinical templates
  useEffect(() => {
    fetch('/api/templates/clinical')
      .then((res) => (res.ok ? res.json() : null))
      .then((resData) => {
        if (resData?.templates) {
          setClinicalTemplates(resData.templates);
        }
      })
      .catch(() => {});
  }, []);

  // Load initial data or parse if string
  useEffect(() => {
    if (isOpen) {
      if (typeof initialData === 'object' && initialData !== null) {
        const obj = { ...initialData };
        if (!obj.crystalsList || obj.crystalsList.length === 0) {
          const cl: MultiEntryItem[] = [];
          if (obj.calciumOxalate && obj.calciumOxalate !== 'Nil') {
            cl.push({ id: generateUniqueId(), name: 'Calcium oxalate (monohydrate)', secondValue: obj.calciumOxalate });
          }
          if (obj.uricAcid && obj.uricAcid !== 'Nil') {
            cl.push({ id: generateUniqueId(), name: 'Uric acid', secondValue: obj.uricAcid });
          }
          if (obj.crystals && obj.crystals !== 'Nil') {
            cl.push({ id: generateUniqueId(), name: obj.crystals, secondValue: '' });
          }
          obj.crystalsList = cl;
        }
        if (!obj.castsList || obj.castsList.length === 0) {
          if (obj.castType || obj.casts) {
            obj.castsList = [{ id: generateUniqueId(), name: obj.castType || obj.casts || 'Casts', secondValue: obj.castQty || 'Seen' }];
          } else {
            obj.castsList = [];
          }
        }
        if (!obj.yeastsList || obj.yeastsList.length === 0) {
          if (obj.yeastName || obj.yeast) {
            obj.yeastsList = [{ id: generateUniqueId(), name: obj.yeastName || obj.yeast || 'Yeast', secondValue: obj.yeastQty || '+' }];
          } else {
            obj.yeastsList = [];
          }
        }
        if (!obj.microscopicOther && (obj.trichomonas || obj.trichomonasName || obj.trichomonasQty)) {
          const tVal = obj.trichomonasQty && obj.trichomonasQty !== 'Nil' ? obj.trichomonasQty : (obj.trichomonas || 'Seen');
          obj.microscopicOther = `Trichomonas: ${tVal}`;
        }
        if (obj.protein) obj.protein = normalizeGradedChemical(obj.protein);
        if (obj.glucose) obj.glucose = normalizeGradedChemical(obj.glucose);
        if (obj.ketones) obj.ketones = normalizeGradedChemical(obj.ketones);
        if (obj.blood) obj.blood = normalizeGradedChemical(obj.blood);
        if (obj.leukocyteEsterase) obj.leukocyteEsterase = normalizeGradedChemical(obj.leukocyteEsterase);
        if (obj.pusCells) obj.pusCells = applyReplacements(obj.pusCells);
        if (obj.rbcs) obj.rbcs = applyReplacements(obj.rbcs);
        setData((prev) => ({ ...prev, ...obj }));
      } else if (typeof initialData === 'string' && initialData.includes('G.U.E')) {
        // Parse key-values from formatted string if applicable
        const parsed = { ...DEFAULT_URINE_DATA };
        const matchVal = (key: string, str: string) => {
          const regex = new RegExp(`${key}:\\s*([^|\\n]+)`, 'i');
          const m = str.match(regex);
          return m ? m[1].trim() : null;
        };

        parsed.color = matchVal('Color', initialData) || parsed.color;
        parsed.appearance = matchVal('Clarity', initialData) || matchVal('Appearance', initialData) || parsed.appearance;
        parsed.spGravity = matchVal('Sp.Gr', initialData) || parsed.spGravity;
        parsed.reactionPh = matchVal('pH', initialData) || parsed.reactionPh;
        parsed.protein = normalizeGradedChemical(matchVal('Protein', initialData) || parsed.protein);
        parsed.glucose = normalizeGradedChemical(matchVal('Sugar', initialData) || matchVal('Glucose', initialData) || parsed.glucose);
        parsed.ketones = normalizeGradedChemical(matchVal('Ketones', initialData) || parsed.ketones);
        parsed.blood = normalizeGradedChemical(matchVal('Blood', initialData) || parsed.blood);
        parsed.nitrite = matchVal('Nitrite', initialData) || parsed.nitrite;
        parsed.bilirubin = matchVal('Bilirubin', initialData) || parsed.bilirubin;
        parsed.urobilinogen = matchVal('Urob', initialData) || matchVal('Urobilinogen', initialData) || parsed.urobilinogen;
        parsed.leukocyteEsterase = normalizeGradedChemical(matchVal('Leukocytes', initialData) || parsed.leukocyteEsterase);
        parsed.pusCells = applyReplacements(matchVal('Pus', initialData)?.replace('/HPF', '').trim() || parsed.pusCells);
        parsed.rbcs = applyReplacements(matchVal('RBCs', initialData)?.replace('/HPF', '').trim() || parsed.rbcs);
        parsed.epithelialCells = matchVal('Epith', initialData) || parsed.epithelialCells;
        
        parsed.bacteria = matchVal('Bacteria', initialData) || 'Nil';
        if (parsed.bacteria.includes('Few')) parsed.bacteria = 'Few';
        parsed.mucus = matchVal('Mucus', initialData) || 'Nil';
        if (parsed.mucus.includes('Few')) parsed.mucus = 'Few';

        // Crystals parsing: support multi-crystals comma-separated list
        const rawCrystals = matchVal('Crystals', initialData);
        const parsedCrystals: MultiEntryItem[] = [];
        if (rawCrystals && !['NIL', 'NONE', 'NOT SEEN'].includes(rawCrystals.toUpperCase())) {
          const items = rawCrystals.split(',').map(s => s.trim()).filter(Boolean);
          items.forEach(item => {
            const m = item.match(/^(.*?)\s*\((.*?)\)$/);
            if (m) {
              parsedCrystals.push({ id: generateUniqueId(), name: m[1].trim(), secondValue: m[2].trim() });
            } else if (item.includes(':')) {
              const [name, qty] = item.split(':');
              parsedCrystals.push({ id: generateUniqueId(), name: name.trim(), secondValue: qty.trim() });
            } else {
              parsedCrystals.push({ id: generateUniqueId(), name: item, secondValue: '' });
            }
          });
        }
        // Legacy single fields fallback
        const caOx = matchVal('Ca\\.?\\s*Oxalate', initialData);
        if (caOx && caOx !== 'Nil' && !parsedCrystals.some(c => c.name.toLowerCase().includes('oxalate'))) {
          parsedCrystals.push({ id: generateUniqueId(), name: 'Calcium oxalate (monohydrate)', secondValue: caOx });
        }
        const ua = matchVal('Uric\\s*Acid', initialData);
        if (ua && ua !== 'Nil' && !parsedCrystals.some(c => c.name.toLowerCase().includes('uric'))) {
          parsedCrystals.push({ id: generateUniqueId(), name: 'Uric acid', secondValue: ua });
        }
        const tp = matchVal('Triple\\s*Phos(?:phate)?', initialData);
        if (tp && tp !== 'Nil' && !parsedCrystals.some(c => c.name.toLowerCase().includes('triple'))) {
          parsedCrystals.push({ id: generateUniqueId(), name: 'Triple phosphate', secondValue: tp });
        }
        const amorph = matchVal('Amorphous', initialData);
        if (amorph && amorph !== 'Nil' && !parsedCrystals.some(c => c.name.toLowerCase().includes('amorphous'))) {
          parsedCrystals.push({ id: generateUniqueId(), name: 'Amorphous urates', secondValue: amorph });
        }
        parsed.crystalsList = parsedCrystals;

        // Casts parsing: support multiple comma-separated items
        const rawCasts = matchVal('Casts', initialData);
        const parsedCasts: MultiEntryItem[] = [];
        if (rawCasts && !['NIL', 'NONE', 'NOT SEEN'].includes(rawCasts.toUpperCase())) {
          const items = rawCasts.split(',').map(s => s.trim()).filter(Boolean);
          items.forEach(item => {
            const m = item.match(/^(.*?)\s*\((.*?)\)$/);
            if (m) {
              parsedCasts.push({ id: generateUniqueId(), name: m[1].trim(), secondValue: m[2].trim() });
            } else if (item.includes(':')) {
              const [name, qty] = item.split(':');
              parsedCasts.push({ id: generateUniqueId(), name: name.trim(), secondValue: qty.trim() });
            } else {
              parsedCasts.push({ id: generateUniqueId(), name: item, secondValue: 'Seen' });
            }
          });
        }
        parsed.castsList = parsedCasts;

        // Yeast parsing: support multiple comma-separated items
        const rawYeast = matchVal('Yeast', initialData) || matchVal('Candida', initialData);
        const parsedYeasts: MultiEntryItem[] = [];
        if (rawYeast && !['NIL', 'NONE', 'NOT SEEN'].includes(rawYeast.toUpperCase())) {
          const items = rawYeast.split(',').map(s => s.trim()).filter(Boolean);
          items.forEach(item => {
            const m = item.match(/^(.*?)\s*\((.*?)\)$/);
            if (m) {
              parsedYeasts.push({ id: generateUniqueId(), name: m[1].trim(), secondValue: m[2].trim() });
            } else if (item.includes(':')) {
              const [name, qty] = item.split(':');
              parsedYeasts.push({ id: generateUniqueId(), name: name.trim(), secondValue: qty.trim() });
            } else {
              parsedYeasts.push({ id: generateUniqueId(), name: item, secondValue: '+' });
            }
          });
        }
        parsed.yeastsList = parsedYeasts;

        // Other & Trichomonas migration (Item 2)
        const rawOther = matchVal('Other', initialData);
        const rawTrich = matchVal('Trichomonas', initialData);
        let otherVal = rawOther || '';
        if (rawTrich && !['NIL', 'NONE', 'NOT SEEN'].includes(rawTrich.toUpperCase())) {
          const trichStr = `Trichomonas: ${rawTrich}`;
          otherVal = otherVal ? `${otherVal}\n${trichStr}` : trichStr;
        }
        parsed.microscopicOther = otherVal;

        parsed.otherNotes = matchVal('Notes', initialData) || '';
        parsed._fieldFlags = parseGueFlagOverrides(initialData);

        setData(parsed);
      }
    }
  }, [isOpen, initialData]);

  if (!isOpen) return null;

  const setField = (field: keyof UrineAnalysisData, value: any) => {
    setData((prev) => ({ ...prev, [field]: value }));
  };

  // Clinical Quick Presets
  const applyPreset = (presetName: 'NORMAL' | 'UTI' | 'OXALATE' | 'HEMATURIA' | 'RESET') => {
    if (presetName === 'NORMAL' || presetName === 'RESET') {
      setData({ ...DEFAULT_URINE_DATA });
      toast.success('تم تطبيق نموذج فحص الإدرار الطبيعي (Normal G.U.E)', 'تم التحميل');
    } else if (presetName === 'UTI') {
      setData({
        ...DEFAULT_URINE_DATA,
        color: 'Dark Yellow',
        appearance: 'Turbid',
        protein: '+',
        nitrite: 'Positive (+)',
        leukocyteEsterase: '++',
        pusCells: '25-35',
        rbcs: '4-6',
        epithelialCells: 'Moderate',
        bacteria: '+++',
        mucus: 'Few',
        otherNotes: '',
      });
      toast.warning('تم تطبيق نموذج التهاب المسالك البولية (UTI / Pus)', 'تم التحميل');
    } else if (presetName === 'OXALATE') {
      setData({
        ...DEFAULT_URINE_DATA,
        appearance: 'Sl. Turbid',
        pusCells: '2-4',
        rbcs: '8-12',
        crystalsList: [
          { id: generateUniqueId(), name: 'Calcium oxalate (monohydrate)', secondValue: '+++' },
          { id: generateUniqueId(), name: 'Uric acid', secondValue: '+' }
        ],
        mucus: 'Few',
        otherNotes: '',
      });
      toast.info('تم تطبيق نموذج ترسبات أملاح الأوكزالات (Ca. Oxalate)', 'تم التحميل');
    } else if (presetName === 'HEMATURIA') {
      setData({
        ...DEFAULT_URINE_DATA,
        color: 'Red / Bloody',
        appearance: 'Turbid',
        protein: '+',
        blood: '+++',
        rbcs: 'Packed / Bloody',
        pusCells: '4-6',
        castsList: [
          { id: generateUniqueId(), name: 'RBC cast', secondValue: 'Seen' }
        ],
        otherNotes: '',
      });
      toast.error('تم تطبيق نموذج البيلة الدموية (Gross Hematuria)', 'تم التحميل');
    }
  };

  // Format result output for system database and medical report
  const handleSaveAndApply = () => {
    // 1. Format Crystals (Item 1)
    const crystalsStr = (data.crystalsList || [])
      .filter(c => c.name && c.name.trim())
      .map(c => c.secondValue?.trim() ? `${c.name.trim()} (${c.secondValue.trim()})` : c.name.trim())
      .join(', ');

    // 2. Format Casts (Item 3)
    const castsStr = (data.castsList || [])
      .filter(c => c.name && c.name.trim())
      .map(c => c.secondValue?.trim() ? `${c.name.trim()} (${c.secondValue.trim()})` : c.name.trim())
      .join(', ');

    // 3. Format Yeasts (Item 3)
    const yeastsStr = (data.yeastsList || [])
      .filter(y => y.name && y.name.trim())
      .map(y => y.secondValue?.trim() ? `${y.name.trim()} (${y.secondValue.trim()})` : y.name.trim())
      .join(', ');

    const normalizedData = {
      ...data,
      pusCells: applyReplacements(data.pusCells),
      rbcs: applyReplacements(data.rbcs),
      protein: normalizeGradedChemical(data.protein),
      glucose: normalizeGradedChemical(data.glucose),
      ketones: normalizeGradedChemical(data.ketones),
      blood: normalizeGradedChemical(data.blood),
      leukocyteEsterase: normalizeGradedChemical(data.leukocyteEsterase),
    };

    // 4. Base microscopic findings
    const microParts: string[] = [
      `Pus: ${formatGueMicroscopicHpf(normalizedData.pusCells)}`,
      `RBCs: ${formatGueMicroscopicHpf(normalizedData.rbcs)}`,
      `Epith: ${normalizedData.epithelialCells}`
    ];

    if (crystalsStr) {
      microParts.push(`Crystals: ${crystalsStr}`);
    }

    if (castsStr) {
      microParts.push(`Casts: ${castsStr}`);
    }

    if (normalizedData.bacteria && normalizedData.bacteria !== 'Nil') {
      microParts.push(`Bacteria: ${normalizedData.bacteria}`);
    }

    if (yeastsStr) {
      microParts.push(`Yeast: ${yeastsStr}`);
    }

    if (normalizedData.mucus && normalizedData.mucus !== 'Nil') {
      microParts.push(`Mucus: ${normalizedData.mucus}`);
    }

    // Other free text (Item 2: Trichomonas replaced by Other)
    if (normalizedData.microscopicOther && normalizedData.microscopicOther.trim()) {
      microParts.push(`Other: ${normalizedData.microscopicOther.trim()}`);
    }

    const flagsLine = serializeGueFlagOverrides(normalizedData._fieldFlags);
    const formatted = [
      '[GENERAL URINE EXAMINATION - G.U.E]',
      `PHYSICAL: Color: ${normalizedData.color} | Clarity: ${normalizedData.appearance} | Sp.Gr: ${normalizedData.spGravity} | pH: ${normalizedData.reactionPh} | Volume: ${normalizedData.volume} | Odor: ${normalizedData.odor}`,
      `CHEMICAL: Protein: ${normalizedData.protein} | Sugar: ${normalizedData.glucose} | Ketones: ${normalizedData.ketones} | Bilirubin: ${normalizedData.bilirubin} | Urob: ${normalizedData.urobilinogen} | Blood: ${normalizedData.blood} | Nitrite: ${normalizedData.nitrite} | Leukocytes: ${normalizedData.leukocyteEsterase}`,
      `MICROSCOPIC: ${microParts.join(' | ')}`,
      normalizedData.otherNotes ? `Notes: ${normalizedData.otherNotes}` : '',
      flagsLine
    ].filter(Boolean).join('\n');

    onApply(formatted, normalizedData);
    toast.success('تم حفظ وإدراج نتائج فحص الإدرار بنجاح!', 'تم بنجاح');
    onClose();
  };

  const cycleGueFieldFlag = (evalKey: string) => {
    const canon = canonicalizeGueFlagKey(evalKey);
    setData((prev) => {
      const nextFlags: GueFieldFlagMap = { ...(prev._fieldFlags || {}) };
      const curr = nextFlags[canon];
      if (!curr) nextFlags[canon] = 'ABNORMAL';
      else if (curr === 'ABNORMAL') nextFlags[canon] = 'NORMAL';
      else delete nextFlags[canon];
      return { ...prev, _fieldFlags: nextFlags };
    });
  };

  // Unified result renderer for Live Preview matching Ready/General & PrintBody (Black=Normal, Red+↑=High/Abnormal, Blue+↓=Low, no pills)
  const renderPreviewValue = (evalKey: string, rawVal: string, section: GueSection, displayText?: string) => {
    const canon = canonicalizeGueFlagKey(evalKey);
    const override = data._fieldFlags?.[canon];
    const evalRes = evaluateGueParameter(evalKey, rawVal, section, data._fieldFlags, gueCustomRanges);
    const shown = displayText ?? rawVal;
    const textColor = evalRes.isAbnormal ? evalRes.color : '#0f172a';
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
        <span style={{ fontWeight: evalRes.isAbnormal ? 900 : 700, color: textColor }}>
          {shown}
          {evalRes.isAbnormal && evalRes.arrow && (
            <strong style={{ color: evalRes.color, fontWeight: 900, marginLeft: '4px', fontFamily: 'Arial, sans-serif' }}>
              {evalRes.arrow}
            </strong>
          )}
        </span>
        <button
          type="button"
          onClick={() => cycleGueFieldFlag(canon)}
          title={
            override === 'ABNORMAL'
              ? 'تجاوز يدوي: غير طبيعي (أحمر) — انقر للتحويل إلى طبيعي'
              : override === 'NORMAL'
                ? 'تجاوز يدوي: طبيعي — انقر للعودة للتلقائي'
                : 'تغيير تلوين هذا الحقل يدوياً (تلقائي ← أحمر ← طبيعي)'
          }
          style={{
            border: 'none',
            background: override === 'ABNORMAL' ? 'rgba(220,38,38,0.14)' : override === 'NORMAL' ? 'rgba(16,185,129,0.14)' : 'transparent',
            color: override === 'ABNORMAL' ? '#dc2626' : override === 'NORMAL' ? '#10b981' : '#94a3b8',
            borderRadius: '4px',
            padding: '0 3px',
            fontSize: '10px',
            cursor: 'pointer',
            lineHeight: '14px',
            opacity: override ? 1 : 0.5,
          }}
        >
          {override === 'ABNORMAL' ? '⚑' : override === 'NORMAL' ? '●' : '⚐'}
        </button>
      </span>
    );
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: 'rgba(15, 23, 42, 0.75)',
      backdropFilter: 'blur(6px)',
      zIndex: 99999,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
    }}>
      <div style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '16px',
        width: '100%',
        maxWidth: '1220px',
        maxHeight: '94vh',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: '0 25px 60px -12px rgba(15, 23, 42, 0.4)',
        overflow: 'hidden',
        fontFamily: 'inherit',
      }}>
        
        {/* ========================================================
            1. TOP CLINICAL HEADER BAR
           ======================================================== */}
        <div
          dir="ltr"
          style={{
            direction: 'ltr',
            padding: '12px 20px',
            background: 'var(--bg-card-subtle)',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          {/* Patient Details */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              background: 'var(--bg-input)',
              border: '1px solid var(--border-color)',
              color: 'var(--text-main)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
            }}>
              <FlaskConical size={22} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-main)' }}>
                  {patientName}
                </span>
                <span style={{ fontSize: '11px', background: 'var(--bg-input)', color: 'var(--text-main)', border: '1px solid var(--border-color)', padding: '2px 8px', borderRadius: '4px', fontWeight: 700 }}>
                  Sample #{sampleNumber}
                </span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
                General Urine Examination (G.U.E) • Clinical Workstation
              </div>
            </div>
          </div>

          {/* Clinical Presets */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <SpecializedRangeTriggerButton
              formKey="gue"
              variant="amber"
              onClick={() => setShowRangeCustomizer(true)}
            />
            <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', marginRight: '4px' }}>
              One-Click Presets:
            </span>

            <button
              type="button"
              onClick={() => applyPreset('NORMAL')}
              style={{
                fontSize: '11.5px',
                padding: '6px 12px',
                borderRadius: '6px',
                fontWeight: 700,
                cursor: 'pointer',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                color: 'var(--text-main)',
              }}
            >
              [Normal G.U.E]
            </button>

            <button
              type="button"
              onClick={() => applyPreset('UTI')}
              style={{
                fontSize: '11.5px',
                padding: '6px 12px',
                borderRadius: '6px',
                fontWeight: 700,
                cursor: 'pointer',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                color: 'var(--text-main)',
              }}
            >
              [UTI / Pus]
            </button>

            <button
              type="button"
              onClick={() => applyPreset('OXALATE')}
              style={{
                fontSize: '11.5px',
                padding: '6px 12px',
                borderRadius: '6px',
                fontWeight: 700,
                cursor: 'pointer',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                color: 'var(--text-main)',
              }}
            >
              [Ca. Oxalate]
            </button>

            <button
              type="button"
              onClick={() => applyPreset('HEMATURIA')}
              style={{
                fontSize: '11.5px',
                padding: '6px 12px',
                borderRadius: '6px',
                fontWeight: 700,
                cursor: 'pointer',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                color: 'var(--text-main)',
              }}
            >
              [Hematuria]
            </button>

            <button
              type="button"
              onClick={onClose}
              style={{
                background: '#f1f5f9',
                border: '1px solid #cbd5e1',
                color: '#475569',
                borderRadius: '8px',
                cursor: 'pointer',
                padding: '6px',
                marginLeft: '8px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* ========================================================
            2. MAIN BODY: 2 COLUMNS (LEFT: TABBED ENTRY | RIGHT: LIVE PRINT PREVIEW)
           ======================================================== */}
        <div style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: '1.4fr 1fr',
          gap: '16px',
          padding: '16px 20px',
          overflowY: 'auto',
        }}>
          
          {/* ----------------------------------------------------
              LEFT PANEL: STRUCTURED TABBED FORM (MODEL B)
             ---------------------------------------------------- */}
          <div dir="ltr" style={{ display: 'flex', flexDirection: 'column', gap: '12px', direction: 'ltr', textAlign: 'left' }}>
            
            {/* Tab Navigation Header */}
            <div
              dir="ltr"
              style={{
                display: 'flex',
                background: '#e2e8f0',
                padding: '4px',
                borderRadius: '10px',
                gap: '4px',
                direction: 'ltr',
              }}
            >
              <button
                type="button"
                onClick={() => setActiveTab('PHYSICAL')}
                style={{
                  flex: 1,
                  padding: '9px 12px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: activeTab === 'PHYSICAL' ? 800 : 600,
                  cursor: 'pointer',
                  border: 'none',
                  background: activeTab === 'PHYSICAL' ? '#ffffff' : 'transparent',
                  color: activeTab === 'PHYSICAL' ? '#0f172a' : '#64748b',
                  boxShadow: activeTab === 'PHYSICAL' ? '0 2px 6px rgba(0,0,0,0.06)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease',
                }}
              >
                <Eye size={16} />
                <span>1. PHYSICAL EXAMINATION</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('CHEMICAL')}
                style={{
                  flex: 1,
                  padding: '9px 12px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: activeTab === 'CHEMICAL' ? 800 : 600,
                  cursor: 'pointer',
                  border: 'none',
                  background: activeTab === 'CHEMICAL' ? '#ffffff' : 'transparent',
                  color: activeTab === 'CHEMICAL' ? '#0f172a' : '#64748b',
                  boxShadow: activeTab === 'CHEMICAL' ? '0 2px 6px rgba(0,0,0,0.06)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease',
                }}
              >
                <Activity size={16} />
                <span>2. CHEMICAL EXAMINATION</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('MICROSCOPIC')}
                style={{
                  flex: 1,
                  padding: '9px 12px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: activeTab === 'MICROSCOPIC' ? 800 : 600,
                  cursor: 'pointer',
                  border: 'none',
                  background: activeTab === 'MICROSCOPIC' ? '#ffffff' : 'transparent',
                  color: activeTab === 'MICROSCOPIC' ? '#0f172a' : '#64748b',
                  boxShadow: activeTab === 'MICROSCOPIC' ? '0 2px 6px rgba(0,0,0,0.06)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease',
                }}
              >
                <Microscope size={16} />
                <span>3. MICROSCOPIC (HPF)</span>
              </button>
            </div>

            {/* Tab 1: Physical Examination */}
            {activeTab === 'PHYSICAL' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                
                {/* Color Swatch Selector */}
                <div style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '12px 14px',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
                      Color
                    </span>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Ref: <strong style={{ color: 'var(--text-main)' }}>{gueCustomRanges.color.normalRange}</strong>
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                    {COLOR_OPTIONS.map((c) => {
                      const isSelected = data.color === c.name;
                      const colorEval = evaluateGueParameter('color', c.name, 'physical', undefined, gueCustomRanges);
                      return (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() => setField('color', c.name)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '8px 10px',
                            borderRadius: '8px',
                            cursor: 'pointer',
                            border: isSelected
                              ? colorEval.isAbnormal
                                ? `1.5px solid ${colorEval.color}`
                                : '1.5px solid #334155'
                              : '1px solid var(--border-color)',
                            background: isSelected
                              ? colorEval.isAbnormal
                                ? 'var(--bg-card)'
                                : 'var(--bg-card-subtle)'
                              : 'var(--bg-input)',
                            fontWeight: isSelected ? 800 : 600,
                            fontSize: '11.5px',
                            color: isSelected && colorEval.isAbnormal ? colorEval.color : 'var(--text-main)',
                          }}
                        >
                          <span style={{
                            width: '14px',
                            height: '14px',
                            borderRadius: '50%',
                            background: c.hex,
                            border: `1px solid ${c.border}`,
                            flexShrink: 0,
                          }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {c.name}
                            {isSelected && colorEval.isAbnormal ? ' ↑' : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Clarity / Appearance */}
                <PillSelector
                  label="Clarity / Appearance"
                  refRange={gueCustomRanges.appearance.normalRange}
                  value={data.appearance}
                  onChange={(v) => setField('appearance', v)}
                  options={['Clear', 'Slightly Turbid', 'Turbid', 'Milky']}
                  abnormalValues={['Slightly Turbid', 'Turbid', 'Milky']}
                  evalKey="appearance"
                  evalSection="physical"
                  customRanges={gueCustomRanges}
                />

                {/* Specific Gravity & pH */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Specific Gravity"
                    refRange={gueCustomRanges.spGravity.normalRange}
                    value={data.spGravity}
                    onChange={(v) => setField('spGravity', v)}
                    options={['1.005', '1.010', '1.015', '1.020', '1.025', '1.030']}
                    allowCustomInput={true}
                    customInputPlaceholder="مثال: 1.002 أو 1.035..."
                    evalKey="spGravity"
                    evalSection="physical"
                    customRanges={gueCustomRanges}
                  />

                  <PillSelector
                    label="Reaction / pH"
                    refRange={gueCustomRanges.reactionPh.normalRange}
                    value={data.reactionPh}
                    onChange={(v) => setField('reactionPh', v)}
                    options={['5.0', '5.5', '6.0', '6.5', '7.0', '7.5', '8.0']}
                    allowCustomInput={true}
                    customInputPlaceholder="مثال: 4.0 أو 8.5..."
                    evalKey="ph"
                    evalSection="physical"
                    customRanges={gueCustomRanges}
                  />
                </div>

                {/* Volume & Odor */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Volume"
                    refRange={gueCustomRanges.volume.normalRange}
                    value={data.volume}
                    onChange={(v) => setField('volume', v)}
                    options={['Random', 'Morning', '24 Hours']}
                    evalKey="volume"
                    evalSection="physical"
                    customRanges={gueCustomRanges}
                  />

                  <PillSelector
                    label="Odor"
                    refRange={gueCustomRanges.odor.normalRange}
                    value={data.odor}
                    onChange={(v) => setField('odor', v)}
                    options={['Normal', 'Aromatic', 'Ammoniacal', 'Foul / Offensive']}
                    abnormalValues={['Ammoniacal', 'Foul / Offensive']}
                    evalKey="odor"
                    evalSection="physical"
                    customRanges={gueCustomRanges}
                  />
                </div>

              </div>
            )}

            {/* Tab 2: Chemical Examination */}
            {activeTab === 'CHEMICAL' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                
                {/* Protein & Glucose */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Protein / Albumin"
                    refRange={gueCustomRanges.protein.normalRange}
                    value={data.protein}
                    onChange={(v) => setField('protein', normalizeGradedChemical(v))}
                    options={['Nil', 'Trace', '+', '++', '+++']}
                    abnormalValues={['Trace', '+', '++', '+++']}
                    evalKey="protein"
                    evalSection="chemical"
                    customRanges={gueCustomRanges}
                  />

                  <PillSelector
                    label="Glucose / Sugar"
                    refRange={gueCustomRanges.glucose.normalRange}
                    value={data.glucose}
                    onChange={(v) => setField('glucose', normalizeGradedChemical(v))}
                    options={['Nil', 'Trace', '+', '++', '+++']}
                    abnormalValues={['Trace', '+', '++', '+++']}
                    evalKey="glucose"
                    evalSection="chemical"
                    customRanges={gueCustomRanges}
                  />
                </div>

                {/* Ketones & Blood */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Ketones / Acetone"
                    refRange={gueCustomRanges.ketones.normalRange}
                    value={data.ketones}
                    onChange={(v) => setField('ketones', normalizeGradedChemical(v))}
                    options={['Nil', 'Trace', '+', '++', '+++']}
                    abnormalValues={['Trace', '+', '++', '+++']}
                    evalKey="ketones"
                    evalSection="chemical"
                    customRanges={gueCustomRanges}
                  />

                  <PillSelector
                    label="Blood / Hemoglobin"
                    refRange={gueCustomRanges.blood.normalRange}
                    value={data.blood}
                    onChange={(v) => setField('blood', normalizeGradedChemical(v))}
                    options={['Negative', 'Trace', '+', '++', '+++']}
                    abnormalValues={['Trace', '+', '++', '+++']}
                    evalKey="blood"
                    evalSection="chemical"
                    customRanges={gueCustomRanges}
                  />
                </div>

                {/* Nitrite & Leukocytes */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Nitrite"
                    refRange={gueCustomRanges.nitrite.normalRange}
                    value={data.nitrite}
                    onChange={(v) => setField('nitrite', v)}
                    options={['Negative', 'Positive (+)']}
                    abnormalValues={['Positive (+)']}
                    evalKey="nitrite"
                    evalSection="chemical"
                    customRanges={gueCustomRanges}
                  />

                  <PillSelector
                    label="Leukocyte Esterase"
                    refRange={gueCustomRanges.leukocyteEsterase.normalRange}
                    value={data.leukocyteEsterase}
                    onChange={(v) => setField('leukocyteEsterase', normalizeGradedChemical(v))}
                    options={['Negative', 'Trace', '+', '++', '+++']}
                    abnormalValues={['Trace', '+', '++', '+++']}
                    evalKey="leukocytes"
                    evalSection="chemical"
                    customRanges={gueCustomRanges}
                  />
                </div>

                {/* Bilirubin & Urobilinogen */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Bilirubin"
                    refRange={gueCustomRanges.bilirubin.normalRange}
                    value={data.bilirubin}
                    onChange={(v) => setField('bilirubin', v)}
                    options={clinicalTemplates.urine.bilirubin.options}
                    abnormalValues={clinicalTemplates.urine.bilirubin.abnormalValues}
                    evalKey="bilirubin"
                    evalSection="chemical"
                    customRanges={gueCustomRanges}
                  />

                  <PillSelector
                    label="Urobilinogen"
                    refRange={gueCustomRanges.urobilinogen.normalRange}
                    value={data.urobilinogen}
                    onChange={(v) => setField('urobilinogen', v)}
                    options={clinicalTemplates.urine.urobilinogen.options}
                    abnormalValues={clinicalTemplates.urine.urobilinogen.abnormalValues}
                    evalKey="urobilinogen"
                    evalSection="chemical"
                    customRanges={gueCustomRanges}
                  />
                </div>

              </div>
            )}

            {/* Tab 3: Microscopic Examination (HPF) */}
            {activeTab === 'MICROSCOPIC' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                
                {/* Pus & RBCs */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Pus Cells / WBCs"
                    refRange={gueCustomRanges.pusCells.normalRange}
                    value={data.pusCells}
                    onChange={(v) => setField('pusCells', v)}
                    options={clinicalTemplates.urine.pusCells.options}
                    abnormalValues={clinicalTemplates.urine.pusCells.abnormalValues}
                    allowCustomInput={true}
                    customInputPlaceholder={clinicalTemplates.urine.pusCells.customInputPlaceholder || "اكتب أي قيمة (مثال: 2-4 أو 10-15 أو many)..."}
                    isNumericOnly={clinicalTemplates.urine.pusCells.isNumericOnly ?? false}
                    evalKey="pus"
                    evalSection="microscopic"
                    customRanges={gueCustomRanges}
                  />

                  <PillSelector
                    label="RBCs / Erythrocytes"
                    refRange={gueCustomRanges.rbcs.normalRange}
                    value={data.rbcs}
                    onChange={(v) => setField('rbcs', v)}
                    options={clinicalTemplates.urine.rbcs.options}
                    abnormalValues={clinicalTemplates.urine.rbcs.abnormalValues}
                    allowCustomInput={true}
                    customInputPlaceholder={clinicalTemplates.urine.rbcs.customInputPlaceholder || "اكتب أي قيمة (مثال: 0-2 أو 10-15 أو packed)..."}
                    isNumericOnly={clinicalTemplates.urine.rbcs.isNumericOnly ?? false}
                    evalKey="rbc"
                    evalSection="microscopic"
                    customRanges={gueCustomRanges}
                  />
                </div>

                {/* Epithelial Cells */}
                <div>
                  <PillSelector
                    label="Epithelial Cells"
                    refRange={gueCustomRanges.epithelialCells.normalRange}
                    value={data.epithelialCells}
                    onChange={(v) => setField('epithelialCells', v)}
                    options={['Nil', 'Few', 'Moderate', 'Many', '+', '++', '+++', '++++', '+++++']}
                    abnormalValues={['Moderate', 'Many', '+', '++', '+++', '++++', '+++++']}
                    allowCustomInput={true}
                    customInputPlaceholder="كتابة يدوية (مثال: Few أو + أو 2-4)..."
                    evalKey="epith"
                    evalSection="microscopic"
                    customRanges={gueCustomRanges}
                  />
                </div>

                {/* Item 1: MultiEntryCombobox for Crystals */}
                <MultiEntryCombobox
                  label="Crystals (البلورات)"
                  items={data.crystalsList || []}
                  onChange={(items) => setData(prev => ({ ...prev, crystalsList: items }))}
                  nameSuggestions={DEFAULT_CRYSTALS_SUGGESTIONS}
                  namePlaceholder="اختر أو اكتب نوع البلورة..."
                  secondFieldLabel="الكمية"
                  secondSuggestions={QUANTITY_OPTIONS}
                  secondPlaceholder="الكمية (Few, +, ++...)"
                  addButtonText="+ إضافة بلورة"
                  emptyStateText="لا توجد بلورات مضافة (Nil / Not Seen)"
                  badgeColor="#dc2626"
                  badgeBg="var(--bg-input)"
                  badgeBorder="#cbd5e1"
                />

                {/* Microorganisms Grid: Bacteria & Mucus Threads */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <PillSelector
                    label="Bacteria (البكتيريا)"
                    refRange={gueCustomRanges.bacteria.normalRange}
                    value={data.bacteria}
                    onChange={(v) => setField('bacteria', v)}
                    options={['Nil', 'Few', '+', '++', '+++']}
                    abnormalValues={['Few', '+', '++', '+++']}
                    allowCustomInput={true}
                    customInputPlaceholder="كتابة يدوية (مثال: Few rods / Occasional)..."
                    evalKey="bacteria"
                    evalSection="microscopic"
                    customRanges={gueCustomRanges}
                  />

                  <PillSelector
                    label="Mucus Threads (المخاط)"
                    refRange={gueCustomRanges.mucus.normalRange}
                    value={data.mucus}
                    onChange={(v) => setField('mucus', v)}
                    options={['Nil', 'Few', '+', '++', '+++']}
                    abnormalValues={['+', '++', '+++']}
                    allowCustomInput={true}
                    customInputPlaceholder="كتابة يدوية (مثال: Strands / Strips)..."
                    evalKey="mucus"
                    evalSection="microscopic"
                    customRanges={gueCustomRanges}
                  />
                </div>

                {/* Item 3: MultiEntryCombobox for Casts & Yeast */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <MultiEntryCombobox
                    label="Casts (الأسطوانات)"
                    items={data.castsList || []}
                    onChange={(items) => setData(prev => ({ ...prev, castsList: items }))}
                    nameSuggestions={DEFAULT_CASTS_SUGGESTIONS}
                    namePlaceholder="اختر أو اكتب نوع الأسطوانة..."
                    secondFieldLabel="الكمية"
                    secondSuggestions={QUANTITY_OPTIONS}
                    secondPlaceholder="الكمية..."
                    addButtonText="+ إضافة أسطوانة"
                    emptyStateText="لا توجد أسطوانات مسجلة (Nil / Not Seen)"
                    badgeColor="#dc2626"
                    badgeBg="var(--bg-input)"
                    badgeBorder="#cbd5e1"
                  />

                  <MultiEntryCombobox
                    label="Yeast (الخمائر)"
                    items={data.yeastsList || []}
                    onChange={(items) => setData(prev => ({ ...prev, yeastsList: items }))}
                    nameSuggestions={DEFAULT_YEAST_SUGGESTIONS}
                    namePlaceholder="اختر أو اكتب نوع الخمائر..."
                    secondFieldLabel="الكمية"
                    secondSuggestions={QUANTITY_OPTIONS}
                    secondPlaceholder="الكمية..."
                    addButtonText="+ إضافة خمائر"
                    emptyStateText="لا توجد خمائر مسجلة (Nil / Not Seen)"
                    badgeColor="#dc2626"
                    badgeBg="var(--bg-input)"
                    badgeBorder="#cbd5e1"
                  />
                </div>

                {/* Item 2: Free unrestricted expandable Other textarea (Trichomonas removed) */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '10px 12px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>Other (عناصر وملاحظات مجهرية أخرى)</span>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>حقل نص حر قابل للتمدد بدون قيود</span>
                  </div>
                  <textarea
                    dir="auto"
                    rows={2}
                    value={data.microscopicOther || ''}
                    onChange={(e) => setField('microscopicOther', e.target.value)}
                    placeholder="اكتب أي عناصر أو ملاحظات مجهرية أخرى بحرية كاملة..."
                    style={{
                      width: '100%',
                      minHeight: '65px',
                      resize: 'vertical',
                      fontSize: '12px',
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      background: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      outline: 'none',
                      fontFamily: 'inherit',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                {/* Additional Clinical Notes (FEAT-03: Multiline Unrestricted Free Text) */}
                <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px 12px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)', marginBottom: '6px', display: 'flex', justifyContent: 'space-between' }}>
                    <span>Diagnostic Notes / Impression (ملاحظات سريرية وتشخيص حر)</span>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>نص حر متعدد الأسطر بدون قيود</span>
                  </div>
                  <textarea
                    rows={3}
                    value={data.otherNotes}
                    onChange={(e) => setField('otherNotes', e.target.value)}
                    placeholder="اكتب الملاحظات السريرية أو التشخيص المجهري المباشر بحرية كاملة..."
                    className="input-control"
                    style={{
                      fontSize: '12.5px',
                      width: '100%',
                      background: 'var(--bg-input)',
                      borderColor: 'var(--border-color)',
                      color: 'var(--text-main)',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      resize: 'vertical',
                      lineHeight: '1.5',
                      fontFamily: 'inherit',
                    }}
                  />
                </div>

              </div>
            )}

          </div>

          {/* ----------------------------------------------------
              RIGHT PANEL: LIVE PATIENT REPORT PRINT PREVIEW (MODEL B FEATURE)
             ---------------------------------------------------- */}
          <div
            dir="ltr"
            style={{
              direction: 'ltr',
              textAlign: 'left',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '12px',
              padding: '16px',
              boxShadow: '0 4px 14px rgba(0,0,0,0.05)',
              display: 'flex',
              flexDirection: 'column',
              overflowY: 'auto',
            }}
          >
            
            {/* Header of Preview (Unified Clean Clinical Style) */}
            <div
              dir="ltr"
              style={{
                direction: 'ltr',
                background: '#1e293b',
                color: '#ffffff',
                borderRadius: '6px',
                padding: '8px 12px',
                marginBottom: '10px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                textAlign: 'left',
              }}
            >
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontSize: '12px', fontWeight: 800, letterSpacing: '0.3px' }}>
                  GENERAL URINE EXAMINATION (G.U.E)
                </div>
                <div style={{ fontSize: '9.5px', opacity: 0.88, fontWeight: 600 }}>
                  COMPLETE URINALYSIS REPORT
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span style={{ fontSize: '10px', background: 'rgba(255,255,255,0.16)', padding: '2px 7px', borderRadius: '4px', fontWeight: 700 }}>
                  #{sampleNumber}
                </span>
              </div>
            </div>

            {/* Unified 3-Column Preview Table (Black=Normal, Red+↑=High/Abnormal, Blue+↓=Low, No Pills) */}
            <div dir="ltr" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '10.5px', direction: 'ltr', textAlign: 'left' }}>
              <div style={{ border: '1px solid #cbd5e1', borderRadius: '6px', overflow: 'hidden' }}>
                <table dir="ltr" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: '10.5px' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', color: '#0f172a', borderBottom: '1.5px solid #94a3b8' }}>
                      <th style={{ padding: '5px 8px', textAlign: 'left', width: '40%', fontWeight: 800, fontSize: '9.5px' }}>PARAMETER</th>
                      <th style={{ padding: '5px 8px', textAlign: 'center', width: '32%', fontWeight: 800, fontSize: '9.5px' }}>RESULT</th>
                      <th style={{ padding: '5px 8px', textAlign: 'center', width: '28%', fontWeight: 800, fontSize: '9.5px' }}>NORMAL RANGE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* 1. Physical Examination */}
                    <tr>
                      <td colSpan={3} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 800, padding: '4px 8px', borderTop: '1px solid #cbd5e1', borderBottom: '1px solid #cbd5e1', fontSize: '10px' }}>
                        1. PHYSICAL EXAMINATION
                      </td>
                    </tr>
                    {[
                      { key: 'color', label: 'Color', val: data.color, norm: gueCustomRanges.color.normalRange },
                      { key: 'appearance', label: 'Appearance / Clarity', val: data.appearance, norm: gueCustomRanges.appearance.normalRange },
                      { key: 'spGravity', label: 'Specific Gravity', val: data.spGravity, norm: gueCustomRanges.spGravity.normalRange },
                      { key: 'ph', label: 'Reaction (pH)', val: data.reactionPh, norm: gueCustomRanges.reactionPh.normalRange },
                      { key: 'volume', label: 'Volume', val: data.volume, norm: gueCustomRanges.volume.normalRange },
                      { key: 'odor', label: 'Odor', val: data.odor, norm: gueCustomRanges.odor.normalRange },
                    ].map((row, idx) => (
                      <tr key={row.key} style={{ background: idx % 2 === 1 ? '#f8fafc' : '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>{row.label}</td>
                        <td style={{ padding: '4px 8px', textAlign: 'center' }}>{renderPreviewValue(row.key, row.val, 'physical')}</td>
                        <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{row.norm}</td>
                      </tr>
                    ))}

                    {/* 2. Chemical Examination */}
                    <tr>
                      <td colSpan={3} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 800, padding: '4px 8px', borderTop: '1px solid #cbd5e1', borderBottom: '1px solid #cbd5e1', fontSize: '10px' }}>
                        2. CHEMICAL EXAMINATION
                      </td>
                    </tr>
                    {[
                      { key: 'protein', label: 'Protein (Albumin)', val: data.protein, norm: gueCustomRanges.protein.normalRange },
                      { key: 'glucose', label: 'Glucose (Sugar)', val: data.glucose, norm: gueCustomRanges.glucose.normalRange },
                      { key: 'ketones', label: 'Ketone Bodies', val: data.ketones, norm: gueCustomRanges.ketones.normalRange },
                      { key: 'bilirubin', label: 'Bilirubin', val: data.bilirubin, norm: gueCustomRanges.bilirubin.normalRange },
                      { key: 'urobilinogen', label: 'Urobilinogen', val: data.urobilinogen, norm: gueCustomRanges.urobilinogen.normalRange },
                      { key: 'nitrite', label: 'Nitrite', val: data.nitrite, norm: gueCustomRanges.nitrite.normalRange },
                      { key: 'blood', label: 'Blood', val: data.blood, norm: gueCustomRanges.blood.normalRange },
                      { key: 'leukocytes', label: 'Leukocyte Esterase', val: data.leukocyteEsterase, norm: gueCustomRanges.leukocyteEsterase.normalRange },
                    ].map((row, idx) => (
                      <tr key={row.key} style={{ background: idx % 2 === 1 ? '#f8fafc' : '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>{row.label}</td>
                        <td style={{ padding: '4px 8px', textAlign: 'center' }}>{renderPreviewValue(row.key, row.val, 'chemical')}</td>
                        <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{row.norm}</td>
                      </tr>
                    ))}

                    {/* 3. Microscopic Examination */}
                    <tr>
                      <td colSpan={3} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 800, padding: '4px 8px', borderTop: '1px solid #cbd5e1', borderBottom: '1px solid #cbd5e1', fontSize: '10px' }}>
                        3. MICROSCOPIC EXAMINATION
                      </td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>Pus Cells (WBCs)</td>
                      <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                        {renderPreviewValue('pus', data.pusCells, 'microscopic', formatGueMicroscopicHpf(data.pusCells))}
                      </td>
                      <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{gueCustomRanges.pusCells.normalRange}</td>
                    </tr>
                    <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>Red Blood Cells (RBCs)</td>
                      <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                        {renderPreviewValue('rbc', data.rbcs, 'microscopic', formatGueMicroscopicHpf(data.rbcs))}
                      </td>
                      <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{gueCustomRanges.rbcs.normalRange}</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>Epithelial Cells</td>
                      <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                        {renderPreviewValue('epith', data.epithelialCells, 'microscopic')}
                      </td>
                      <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{gueCustomRanges.epithelialCells.normalRange}</td>
                    </tr>

                    {data.bacteria !== 'Nil' && (
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>Bacteria</td>
                        <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                          {renderPreviewValue('bacteria', data.bacteria, 'microscopic')}
                        </td>
                        <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{gueCustomRanges.bacteria.normalRange}</td>
                      </tr>
                    )}

                    {(() => {
                      const activeCrystals = (data.crystalsList || []).filter(c => c.name && c.name.trim());
                      if (activeCrystals.length === 0) return null;
                      const formattedCrystals = activeCrystals
                        .map(c => c.secondValue?.trim() ? `${c.name.trim()} (${c.secondValue.trim()})` : c.name.trim())
                        .join(', ');
                      return (
                        <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                          <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>Crystals</td>
                          <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                            {renderPreviewValue('crystals', formattedCrystals, 'microscopic')}
                          </td>
                          <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{gueCustomRanges.crystals.normalRange}</td>
                        </tr>
                      );
                    })()}

                    {data.mucus !== 'Nil' && (
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>Mucus Threads</td>
                        <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                          {renderPreviewValue('mucus', data.mucus, 'microscopic')}
                        </td>
                        <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{gueCustomRanges.mucus.normalRange}</td>
                      </tr>
                    )}

                    {(data.castsList || []).length > 0 && (
                      <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>Casts</td>
                        <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                          {renderPreviewValue(
                            'casts',
                            data.castsList.map(c => c.secondValue?.trim() ? `${c.name.trim()} (${c.secondValue.trim()})` : c.name.trim()).join(', '),
                            'microscopic'
                          )}
                        </td>
                        <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{gueCustomRanges.casts.normalRange}</td>
                      </tr>
                    )}

                    {(data.yeastsList || []).length > 0 && (
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>Yeast Cells</td>
                        <td style={{ padding: '4px 8px', textAlign: 'center' }}>
                          {renderPreviewValue(
                            'yeast',
                            data.yeastsList.map(y => y.secondValue?.trim() ? `${y.name.trim()} (${y.secondValue.trim()})` : y.name.trim()).join(', '),
                            'microscopic'
                          )}
                        </td>
                        <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>{gueCustomRanges.yeast.normalRange}</td>
                      </tr>
                    )}

                    {data.microscopicOther && data.microscopicOther.trim() && (
                      <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 8px', fontWeight: 600, color: '#1e293b' }}>Other Findings</td>
                        <td style={{ padding: '4px 8px', textAlign: 'center', whiteSpace: 'pre-wrap' }}>
                          {renderPreviewValue('other', data.microscopicOther.trim(), 'microscopic')}
                        </td>
                        <td style={{ padding: '4px 8px', textAlign: 'center', color: '#64748b', fontSize: '9.5px' }}>-</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {data.otherNotes && data.otherNotes.trim() && (
                <div style={{
                  background: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  borderLeft: '3px solid #475569',
                  borderRadius: '6px',
                  padding: '6px 10px',
                  fontSize: '10px',
                  color: '#1e293b',
                }}>
                  <strong style={{ color: '#0f172a', display: 'block', marginBottom: '2px' }}>Laboratory Notes &amp; Remarks:</strong>
                  <span>{data.otherNotes.trim()}</span>
                </div>
              )}
            </div>

            {/* Stamp / verification text */}
            <div style={{
              marginTop: 'auto',
              paddingTop: '8px',
              borderTop: '1px dashed #cbd5e1',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '9.5px',
              color: '#94a3b8',
            }}>
              <span>Diagnostic Laboratory Examination • Verified</span>
              <span>100% Medical Standard</span>
            </div>

          </div>

        </div>

        {/* ========================================================
            3. FOOTER ACTION BAR
           ======================================================== */}
        <div style={{
          padding: '12px 20px',
          background: 'var(--bg-card)',
          borderTop: '1px solid var(--border-color)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}>
          {/* Previous / Next Tab buttons */}
          <div style={{ display: 'flex', gap: '8px' }}>
            {activeTab !== 'PHYSICAL' && (
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === 'MICROSCOPIC' ? 'CHEMICAL' : 'PHYSICAL')}
                className="btn-secondary"
                style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px', height: '38px' }}
              >
                <ChevronLeft size={16} />
                <span>Previous Tab</span>
              </button>
            )}
            {activeTab !== 'MICROSCOPIC' && (
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === 'PHYSICAL' ? 'CHEMICAL' : 'MICROSCOPIC')}
                className="btn-secondary"
                style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px', height: '38px' }}
              >
                <span>Next Tab</span>
                <ChevronRight size={16} />
              </button>
            )}
          </div>

          {/* Cancel & Main Save & Apply Button */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary"
              style={{ fontSize: '12.5px', height: '38px', padding: '0 18px' }}
            >
              إلغاء (Cancel)
            </button>

            <button
              type="button"
              onClick={handleSaveAndApply}
              style={{
                background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                fontWeight: 800,
                fontSize: '13px',
                padding: '0 28px',
                height: '40px',
                cursor: 'pointer',
                boxShadow: '0 4px 14px rgba(2, 132, 199, 0.35)',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'all 0.15s ease',
              }}
            >
              <Check size={18} strokeWidth={2.5} />
              <span>حفظ وتطبيق نتيجة التحليل (SAVE & APPLY)</span>
            </button>
          </div>
        </div>

      </div>

      <SpecializedRangeCustomizerModal
        isOpen={showRangeCustomizer}
        formKey="gue"
        onClose={() => setShowRangeCustomizer(false)}
      />
    </div>
  );
}

