'use client';

import React, { useState, useEffect, useRef } from 'react';
import { 
  X, 
  Check, 
  Sparkles, 
  Microscope, 
  Plus, 
  Trash2, 
  Activity, 
  AlertOctagon, 
  AlertTriangle,
  Eye,
  ChevronLeft,
  ChevronRight,
  FileText,
  CheckCircle2,
  Bug
} from 'lucide-react';
import { useToast } from '../Toast';
import MultiEntryCombobox, { MultiEntryItem, SingleCombobox, generateUniqueId } from '../common/MultiEntryCombobox';
import { DEFAULT_CLINICAL_TEMPLATES, ClinicalTemplates } from '../../lib/clinicalTemplatesConfig';
import { applyReplacements } from '../../lib/clinicalIntelligence';
import { toEnglishDigits } from '../../lib/formatters';
import {
  canonicalizeGseFlagKey,
  evaluateGseParameter,
  formatGseMicroscopicHpf,
  parseGseDisplayMeta,
  parseGseFlagOverrides,
  serializeGseFlagOverrides,
  type GseFieldFlagMap,
} from '../../lib/gseEvaluation';

export interface ParasiteEntry {
  id: string;
  organism: string;
  stage: string;
  archivedSeverity?: string;
}

export interface GseAnalysisData {
  // Physical Examination
  color: string;
  consistency: string;

  // Occult Blood (Optional)
  includeFobt: boolean;
  fobt: string;

  // Stool pH (Required for every patient)
  ph: string;

  // Stool Culture & Sensitivity (Optional)
  includeSensitivity: boolean;
  sensitivity: string;

  // Reducing Substances (Optional / On Demand)
  includeReducingSubstances: boolean;
  reducingSubstances: string;

  // Backward compatibility alias
  includePhAndReducing?: boolean;

  // Microscopic Examination (HPF)
  pusCells: string;
  rbcs: string;
  muscleFibers: string;
  starchGranules: string;
  fatGlobules: string;
  vegetableCells: string;
  yeastMonilia: string; // Item 5: Yeast / Monilia in Stool

  // Parasitology Matrix
  parasites: ParasiteEntry[];

  // Notes
  notes: string;

  // Per-field manual flag overrides (optional: 'ABNORMAL' | 'NORMAL')
  _fieldFlags?: GseFieldFlagMap;
}

export const DEFAULT_GSE_DATA: GseAnalysisData = {
  color: 'Brown',
  consistency: 'Formed',
  ph: '6.5',
  includeFobt: false,
  fobt: 'Negative',
  includeSensitivity: false,
  sensitivity: 'Nil',
  includeReducingSubstances: false,
  reducingSubstances: 'Negative',
  includePhAndReducing: false,
  pusCells: '0-2',
  rbcs: '0-1',
  muscleFibers: 'Nil',
  starchGranules: 'Nil',
  fatGlobules: 'Nil',
  vegetableCells: 'Nil',
  yeastMonilia: 'Not seen',
  parasites: [],
  notes: ''
};

export const DEFAULT_PARASITE_SUGGESTIONS = [
  'Entamoeba histolytica/dispar',
  'Entamoeba histolytica',
  'Entamoeba coli',
  'Giardia lamblia',
  'Blastocystis hominis',
  'Cryptosporidium spp.',
  'Cyclospora cayetanensis',
  'Ascaris lumbricoides',
  'Enterobius vermicularis',
  'Trichuris trichiura',
  'Hookworm',
  'Strongyloides stercoralis',
  'Hymenolepis nana',
  'Taenia spp.',
  'Schistosoma mansoni'
];

export const DEFAULT_STAGE_SUGGESTIONS = [
  'Cyst',
  'Trophozoite',
  'Ova (Egg)',
  'Larva',
  'Adult worm',
  'Proglottid (segment)',
  'Oocyst'
];

export const YEAST_MONILIA_SUGGESTIONS = ['Not seen', 'Few', '+', '++', '+++', 'Many'];

export function serializeGse(data: GseAnalysisData): string {
  const parts: string[] = ['[G.S.E - GENERAL STOOL EXAMINATION]'];
  
  parts.push(`PHYSICAL: Color: ${data.color} | Consistency: ${data.consistency}`);
  
  // Only serialize FOBT if explicitly enabled!
  if (data.includeFobt && data.fobt && data.fobt !== 'Not Requested') {
    parts.push(`FOBT: ${data.fobt}`);
  }

  // Only serialize Sensitivity if explicitly enabled!
  if (data.includeSensitivity && data.sensitivity && data.sensitivity !== 'Not Requested') {
    parts.push(`SENSITIVITY: ${data.sensitivity}`);
  }

  // Stool pH is standard and required for every patient
  if (data.ph) {
    parts.push(`PH: ${data.ph}`);
  }

  // Only serialize Reducing Substances if explicitly enabled (on-demand)
  if (data.includeReducingSubstances && data.reducingSubstances && data.reducingSubstances !== 'Not Requested') {
    parts.push(`REDUCING: ${data.reducingSubstances}`);
  } else if (data.includePhAndReducing && data.reducingSubstances && !data.includeReducingSubstances) {
    parts.push(`REDUCING: ${data.reducingSubstances}`);
  }

  const microItems: string[] = [
    `Pus Cells: ${applyReplacements(data.pusCells)} /HPF`,
    `RBCs: ${applyReplacements(data.rbcs)} /HPF`
  ];

  if (data.muscleFibers && data.muscleFibers !== 'Nil') {
    microItems.push(`Muscle Fibers: ${data.muscleFibers}`);
  }
  if (data.starchGranules && data.starchGranules !== 'Nil') {
    microItems.push(`Starch: ${data.starchGranules}`);
  }
  if (data.fatGlobules && data.fatGlobules !== 'Nil') {
    microItems.push(`Fat: ${data.fatGlobules}`);
  }
  if (data.vegetableCells && data.vegetableCells !== 'Nil') {
    microItems.push(`Vegetable: ${data.vegetableCells}`);
  }
  // Item 5: Yeast / Monilia
  if (data.yeastMonilia && data.yeastMonilia !== 'Not seen' && data.yeastMonilia !== 'Nil') {
    microItems.push(`Yeast / Monilia: ${data.yeastMonilia}`);
  }

  parts.push(`MICROSCOPIC: ${microItems.join(' | ')}`);

  // Item 4: Multi-parasite without crosses, format: {name} – {stage}
  if (data.parasites && data.parasites.length > 0) {
    const pStr = data.parasites
      .filter(p => p.organism && p.organism.trim())
      .map(p => p.stage && p.stage.trim() ? `${p.organism.trim()} – ${p.stage.trim()}` : p.organism.trim())
      .join(' | ');
    parts.push(`PARASITOLOGY: ${pStr || 'Nil (No ova, cysts, or parasites seen)'}`);
  } else {
    parts.push(`PARASITOLOGY: Nil (No ova, cysts, or parasites seen)`);
  }

  if (data.notes && data.notes.trim()) {
    parts.push(`NOTES: ${data.notes.trim()}`);
  }

  const flagsLine = serializeGseFlagOverrides(data._fieldFlags);
  if (flagsLine) {
    parts.push(flagsLine);
  }

  return parts.join('\n');
}

export function parseGse(raw: string): GseAnalysisData {
  if (!raw || !raw.includes('G.S.E')) return { ...DEFAULT_GSE_DATA };

  const parsed: GseAnalysisData = {
    ...DEFAULT_GSE_DATA,
    parasites: [] as ParasiteEntry[],
    _fieldFlags: parseGseFlagOverrides(raw),
  };
  const lines = raw.split('\n');

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('PHYSICAL:')) {
      const matchColor = trimmed.match(/Color:\s*([^|]+)/i);
      if (matchColor) parsed.color = matchColor[1].trim();
      const matchConst = trimmed.match(/Consistency:\s*([^|]+)/i);
      if (matchConst) parsed.consistency = matchConst[1].trim();
    } else if (trimmed.startsWith('FOBT:')) {
      parsed.includeFobt = true;
      parsed.fobt = trimmed.replace('FOBT:', '').trim();
    } else if (trimmed.startsWith('SENSITIVITY:')) {
      parsed.includeSensitivity = true;
      parsed.sensitivity = trimmed.replace('SENSITIVITY:', '').trim();
    } else if (trimmed.startsWith('PH:')) {
      parsed.ph = trimmed.replace('PH:', '').trim();
    } else if (trimmed.startsWith('REDUCING:')) {
      parsed.includeReducingSubstances = true;
      parsed.reducingSubstances = trimmed.replace('REDUCING:', '').trim();
    } else if (trimmed.startsWith('PH_REDUCING:')) {
      parsed.includePhAndReducing = true;
      parsed.includeReducingSubstances = true;
      const matchPh = trimmed.match(/pH:\s*([^|]+)/i);
      if (matchPh) parsed.ph = matchPh[1].trim();
      const matchRed = trimmed.match(/Reducing Substances:\s*([^|\n]+)/i);
      if (matchRed) parsed.reducingSubstances = matchRed[1].trim();
    } else if (trimmed.startsWith('MICROSCOPIC:')) {
      const pMatch = trimmed.match(/Pus Cells:\s*([^\/|]+)/i);
      if (pMatch) parsed.pusCells = applyReplacements(pMatch[1].trim());
      const rMatch = trimmed.match(/RBCs:\s*([^\/|]+)/i);
      if (rMatch) parsed.rbcs = applyReplacements(rMatch[1].trim());
      const mMatch = trimmed.match(/Muscle Fibers:\s*([^|]+)/i);
      if (mMatch) parsed.muscleFibers = mMatch[1].trim();
      const sMatch = trimmed.match(/Starch:\s*([^|]+)/i);
      if (sMatch) parsed.starchGranules = sMatch[1].trim();
      const fMatch = trimmed.match(/Fat:\s*([^|]+)/i);
      if (fMatch) parsed.fatGlobules = fMatch[1].trim();
      const vMatch = trimmed.match(/Vegetable:\s*([^|]+)/i);
      if (vMatch) parsed.vegetableCells = vMatch[1].trim();
      const ymMatch = trimmed.match(/(?:Yeast\s*\/?\s*Monilia|Monilia|Yeast):\s*([^|]+)/i);
      if (ymMatch) parsed.yeastMonilia = ymMatch[1].trim();
    } else if (trimmed.startsWith('YEAST:') || trimmed.startsWith('YEAST / MONILIA:')) {
      parsed.yeastMonilia = trimmed.split(':')[1].trim();
    } else if (trimmed.startsWith('PARASITOLOGY:')) {
      const content = trimmed.replace('PARASITOLOGY:', '').trim();
      if (!content.toLowerCase().startsWith('nil')) {
        const items = content.split('|');
        parsed.parasites = items.map(item => {
          const cleanItem = item.trim();
          if (!cleanItem) return null;

          // Check format: "Name [Stage] (Severity)" or "Name (Stage) (Severity)"
          const bracketAndCrosses = cleanItem.match(/^(.*?)\s*[\[\(](.*?)[\]\)]\s*\(\s*(\+{1,4})\s*\)$/);
          if (bracketAndCrosses) {
            return {
              id: generateUniqueId(),
              organism: bracketAndCrosses[1].trim(),
              stage: bracketAndCrosses[2].trim(),
              archivedSeverity: bracketAndCrosses[3].trim()
            };
          }

          // Check format: "Name – Stage" or "Name - Stage" (requiring whitespace around dash/hyphen)
          const dashMatch = cleanItem.match(/^(.*?)\s+[–\-]\s+(.*?)$/);
          if (dashMatch) {
            return {
              id: generateUniqueId(),
              organism: dashMatch[1].trim(),
              stage: dashMatch[2].trim()
            };
          }

          // Check format: "Name [Stage]: Severity" (old fixture format)
          const bracketSeverity = cleanItem.match(/^(.*?)\s*\[(.*?)\]:\s*(.*?)$/);
          if (bracketSeverity) {
            return {
              id: generateUniqueId(),
              organism: bracketSeverity[1].trim(),
              stage: bracketSeverity[2].trim(),
              archivedSeverity: bracketSeverity[3].trim()
            };
          }

          // Check format: "Name (+++)" without stage
          const crossesOnly = cleanItem.match(/^(.*?)\s*\(\s*(\+{1,4})\s*\)$/);
          if (crossesOnly) {
            return {
              id: generateUniqueId(),
              organism: crossesOnly[1].trim(),
              stage: '',
              archivedSeverity: crossesOnly[2].trim()
            };
          }

          // Check format: "Name [Stage]" or "Name (Stage)"
          const bracketMatch = cleanItem.match(/^(.*?)\s*[\[\(](.*?)[\]\)]$/);
          if (bracketMatch) {
            const val = bracketMatch[2].trim();
            const isCrosses = ['+', '++', '+++', '++++'].includes(val);
            return {
              id: generateUniqueId(),
              organism: bracketMatch[1].trim(),
              stage: isCrosses ? '' : val,
              archivedSeverity: isCrosses ? val : undefined
            };
          }

          // Check legacy crosses format: "Name: Severity" (e.g. "Entamoeba histolytica: +++")
          const colonMatch = cleanItem.match(/^(.*?):\s*(.*?)$/);
          if (colonMatch) {
            const org = colonMatch[1].trim();
            const val = colonMatch[2].trim();
            const isSeverity = ['+', '++', '+++', '++++'].includes(val) || val.includes('+');
            return {
              id: generateUniqueId(),
              organism: org,
              stage: isSeverity ? '' : val,
              archivedSeverity: isSeverity ? val : undefined
            };
          }

          return {
            id: generateUniqueId(),
            organism: cleanItem,
            stage: ''
          };
        }).filter(Boolean) as ParasiteEntry[];
      }
    } else if (trimmed.startsWith('NOTES:')) {
      parsed.notes = trimmed.replace('NOTES:', '').trim();
    }
  }

  return parsed;
}

// Color Swatches Definition
const COLOR_OPTIONS = [
  { name: 'Brown', hex: '#78350f', border: '#b45309' },
  { name: 'Light Brown', hex: '#d97706', border: '#f59e0b' },
  { name: 'Dark Brown', hex: '#451a03', border: '#78350f' },
  { name: 'Yellow', hex: '#eab308', border: '#ca8a04' },
  { name: 'Reddish Brown', hex: '#dc2626', border: '#b91c1c' },
  { name: 'Green', hex: '#16a34a', border: '#15803d' },
  { name: 'Clay / Pale', hex: '#94a3b8', border: '#64748b' },
  { name: 'Black / Tar-like', hex: '#0f172a', border: '#334155' },
];

// Module-level Helper Component for Clinical Option Pills (Hoisted for stable DOM identity)
const PillSelector = ({
  label,
  refRange,
  value,
  onChange,
  options,
  abnormalValues = [],
}: {
  label: string;
  refRange?: string;
  value: string;
  onChange: (val: string) => void;
  options: string[];
  abnormalValues?: string[];
}) => {
  return (
    <div
      style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '8px',
        padding: '10px 14px',
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>{label}</span>
        {refRange && (
          <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
            Ref: <span style={{ color: 'var(--accent-cyan, #0284c7)' }}>{refRange}</span>
          </span>
        )}
      </div>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {options.map((opt) => {
          const isSelected = value === opt;
          const isAbn = abnormalValues.includes(opt);
          return (
            <button
              key={opt}
              type="button"
              onClick={() => onChange(opt)}
              style={{
                padding: '5px 12px',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: isSelected ? 800 : 600,
                cursor: 'pointer',
                border: isSelected
                  ? isAbn
                    ? '1.5px solid #dc2626'
                    : '1.5px solid var(--accent-cyan, #0284c7)'
                  : '1px solid var(--border-color)',
                background: isSelected
                  ? isAbn
                    ? 'var(--alert-danger-bg, #fef2f2)'
                    : 'var(--accent-cyan-subtle, rgba(2, 132, 199, 0.1))'
                  : 'var(--bg-input)',
                color: isSelected
                  ? isAbn
                    ? 'var(--alert-danger-text, #dc2626)'
                    : 'var(--accent-cyan, #0284c7)'
                  : 'var(--text-main)',
                boxShadow: 'none',
                transition: 'all 0.12s ease',
              }}
            >
              {opt}
            </button>
          );
        })}
      </div>
    </div>
  );
};

// Module-level Helper Component for Stool Element Row Selector with Nil, +, ++, +++, ++++, Full Field
const StoolElementRow = ({
  name,
  value,
  onChange,
}: {
  name: string;
  value: string;
  onChange: (val: string) => void;
}) => {
  const levels = ['Nil', '+', '++', '+++', '++++', 'Full Field'];
  const isPositive = value && value !== 'Nil';
  const isSevere = ['+++', '++++', 'Full Field'].includes(value);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        padding: '6px 0',
        borderBottom: '1px dashed var(--border-color)',
      }}
    >
      <div style={{ minWidth: '150px' }}>
        <span style={{ fontSize: '12px', fontWeight: 700, color: isSevere ? 'var(--alert-danger-text, #dc2626)' : 'var(--text-main)' }}>
          • {name}{' '}
          {isPositive && (
            <span style={{ fontWeight: 800, color: isSevere ? 'var(--alert-danger-text, #dc2626)' : 'var(--text-muted)' }}>
              ({value})
            </span>
          )}
        </span>
      </div>
      <div style={{ display: 'flex', gap: '4px', flex: 1, maxWidth: '340px' }}>
        {levels.map((lvl) => {
          const isSelected = value === lvl;
          const isLvlHeavy = ['+++', '++++', 'Full Field'].includes(lvl);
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
                  ? isLvlHeavy
                    ? '1.5px solid #dc2626'
                    : '1.5px solid var(--accent-cyan, #0284c7)'
                  : '1px solid var(--border-color)',
                background: isSelected
                  ? isLvlHeavy
                    ? 'var(--alert-danger-bg, #fef2f2)'
                    : 'var(--accent-cyan-subtle, rgba(2, 132, 199, 0.12))'
                  : 'var(--bg-input)',
                color: isSelected
                  ? isLvlHeavy
                    ? 'var(--alert-danger-text, #dc2626)'
                    : 'var(--accent-cyan, #0284c7)'
                  : 'var(--text-main)',
                boxShadow: 'none',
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

// Module-level Helper Component for Restrained One-Click Preset Buttons
const PresetButton = ({
  label,
  dotColor,
  onClick,
}: {
  label: string;
  dotColor: string;
  onClick: () => void;
}) => {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        fontSize: '11.5px',
        padding: '6px 11px',
        borderRadius: '6px',
        fontWeight: 700,
        cursor: 'pointer',
        border: hovered ? '1px solid var(--accent-cyan, #0284c7)' : '1px solid var(--border-color)',
        background: hovered ? 'var(--bg-card-hover, var(--bg-input))' : 'var(--bg-input)',
        color: 'var(--text-main)',
        transition: 'all 0.12s ease',
      }}
    >
      <span
        style={{
          width: '6px',
          height: '6px',
          borderRadius: '50%',
          background: dotColor,
          flexShrink: 0,
        }}
      />
      <span>{label}</span>
    </button>
  );
};

interface GseModalProps {
  isOpen: boolean;
  onClose: () => void;
  sample?: any;
  patientName?: string;
  sampleNumber?: number | string;
  initialValue?: string;
  onSave?: (serialized: string, isAbnormal: boolean) => Promise<void> | void;
  onApply?: (formattedResult: string, rawData: GseAnalysisData) => void;
}

export default function GseModal({
  isOpen,
  onClose,
  sample,
  patientName,
  sampleNumber,
  initialValue,
  onSave,
  onApply,
}: GseModalProps) {
  const toast = useToast();

  // Tab State: 'PHYSICAL' | 'MICROSCOPIC' | 'PARASITOLOGY'
  const [activeTab, setActiveTab] = useState<'PHYSICAL' | 'MICROSCOPIC' | 'PARASITOLOGY'>('PHYSICAL');
  const [data, setData] = useState<GseAnalysisData>(DEFAULT_GSE_DATA);
  const [saving, setSaving] = useState(false);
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

  const resolvedPatientName = patientName || sample?.patient?.name || 'مريض غير محدد';
  const resolvedSampleNumber = sampleNumber || sample?.sampleNumber || sample?.id || '---';

  // FEAT-04: Auto-detect FOBT from sample.tests
  const hasFobtTest = React.useMemo(() => {
    if (!sample?.tests || !Array.isArray(sample.tests)) return false;
    return sample.tests.some((st: any) => {
      const code = (st.test?.code || st.testCode || '').toUpperCase();
      const name = (st.test?.name || '').toLowerCase();
      return code === 'FOBT' || name.includes('fobt') || name.includes('occult') || name.includes('دم خفي');
    });
  }, [sample]);

  useEffect(() => {
    if (isOpen) {
      if (initialValue && initialValue.includes('G.S.E')) {
        setData(parseGse(initialValue));
      } else {
        // Auto-enable FOBT if the test was explicitly ordered in the sample
        setData({ ...DEFAULT_GSE_DATA, parasites: [], includeFobt: hasFobtTest });
      }
    }
  }, [isOpen, initialValue, hasFobtTest]);

  if (!isOpen) return null;

  const setField = (field: keyof GseAnalysisData, value: any) => {
    setData((prev) => ({ ...prev, [field]: value }));
  };

  const applyPreset = (presetName: 'NORMAL' | 'AMOEBIC' | 'GIARDIA' | 'RESET') => {
    if (presetName === 'NORMAL' || presetName === 'RESET') {
      setData({
        ...DEFAULT_GSE_DATA,
      });
      toast.success('تم تطبيق القيم الطبيعية لفحص الخروج (Normal G.S.E)', 'تم التحميل');
    } else if (presetName === 'AMOEBIC') {
      setData({
        ...DEFAULT_GSE_DATA,
        color: 'Reddish Brown',
        consistency: 'Mucoid / Loose',
        includeFobt: true,
        fobt: 'Positive',
        pusCells: '25-30',
        rbcs: '35-40',
        muscleFibers: 'Present',
        starchGranules: 'Few',
        fatGlobules: 'Nil',
        vegetableCells: 'Few',
        yeastMonilia: 'Not seen',
        parasites: [
          { id: generateUniqueId(), organism: 'Entamoeba histolytica', stage: 'Trophozoite' },
        ],
        notes: '',
      });
      toast.warning('تم تطبيق نموذج الزحار الأميبي الحاد (Amoebic Dysentery)', 'تم التحميل');
    } else if (presetName === 'GIARDIA') {
      setData({
        ...DEFAULT_GSE_DATA,
        color: 'Yellow',
        consistency: 'Loose',
        includeFobt: false,
        fobt: 'Negative',
        pusCells: '2-4',
        rbcs: '0-1',
        muscleFibers: 'Few',
        starchGranules: 'Moderate',
        fatGlobules: '++',
        vegetableCells: 'Few',
        yeastMonilia: 'Not seen',
        parasites: [
          { id: generateUniqueId(), organism: 'Giardia lamblia', stage: 'Cyst' },
        ],
        notes: '',
      });
      toast.info('تم تطبيق نموذج داء الجيارديات (Giardiasis)', 'تم التحميل');
    }
  };

  function parseRangeMax(val: string): number {
    if (!val) return 0;
    const clean = toEnglishDigits(val);
    if (clean.includes('-')) {
      const parts = clean.split('-').map((s) => parseInt(s.trim(), 10));
      const nums = parts.filter((n) => !isNaN(n));
      return nums.length > 0 ? Math.max(...nums) : 0;
    }
    return parseInt(clean, 10) || 0;
  }

  const cycleGseFieldFlag = (fieldKey: string) => {
    const canon = canonicalizeGseFlagKey(fieldKey);
    setData((prev) => {
      const nextFlags: GseFieldFlagMap = { ...(prev._fieldFlags || {}) };
      const curr = nextFlags[canon];
      if (!curr) nextFlags[canon] = 'ABNORMAL';
      else if (curr === 'ABNORMAL') nextFlags[canon] = 'NORMAL';
      else delete nextFlags[canon];
      return { ...prev, _fieldFlags: nextFlags };
    });
  };

  const evalGse = (fieldKey: string, val: string) =>
    evaluateGseParameter(fieldKey, val, data._fieldFlags);

  const isPusAbnormal = evalGse('pusCells', data.pusCells).isAbnormal;
  const isRbcAbnormal = evalGse('rbcs', data.rbcs).isAbnormal;
  const isFobtAbnormal = Boolean(data.includeFobt) && evalGse('fobt', data.fobt).isAbnormal;
  const isSensitivityAbnormal = Boolean(data.includeSensitivity) && evalGse('sensitivity', data.sensitivity).isAbnormal;
  const isPhAbnormal = evalGse('ph', data.ph).isAbnormal;
  const isReducingAbnormal =
    Boolean(data.includeReducingSubstances || data.includePhAndReducing) &&
    evalGse('reducingSubstances', data.reducingSubstances).isAbnormal;
  const isColorAbnormal = evalGse('color', data.color).isAbnormal;
  const isConsistencyAbnormal = evalGse('consistency', data.consistency).isAbnormal;
  const isMuscleAbnormal = evalGse('muscleFibers', data.muscleFibers).isAbnormal;
  const isStarchAbnormal = evalGse('starchGranules', data.starchGranules).isAbnormal;
  const isFatAbnormal = evalGse('fatGlobules', data.fatGlobules).isAbnormal;
  const isVegAbnormal = evalGse('vegetableCells', data.vegetableCells).isAbnormal;
  const isYeastAbnormal = evalGse('yeastMonilia', data.yeastMonilia).isAbnormal;
  const isParasitesAbnormal =
    data.parasites.length > 0
      ? evalGse('parasites', data.parasites.map((p) => p.organism).join(', ')).isAbnormal
      : false;

  const isAbnormal =
    isFobtAbnormal ||
    isSensitivityAbnormal ||
    isPhAbnormal ||
    isReducingAbnormal ||
    isParasitesAbnormal ||
    isPusAbnormal ||
    isRbcAbnormal ||
    isYeastAbnormal ||
    isConsistencyAbnormal ||
    isColorAbnormal ||
    isMuscleAbnormal ||
    isStarchAbnormal ||
    isFatAbnormal ||
    isVegAbnormal;

  const handleSaveAndApply = async () => {
    try {
      setSaving(true);
      const serialized = serializeGse(data);
      if (onSave) {
        await onSave(serialized, isAbnormal);
      }
      if (onApply) {
        onApply(serialized, data);
      }
      toast.success('تم حفظ وإدراج تقرير فحص الخروج العام (G.S.E) بنجاح!', 'تم الحفظ');
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'فشل حفظ النتائج', 'خطأ');
    } finally {
      setSaving(false);
    }
  };

  const renderGsePreviewVal = (fieldKey: string, valText: string, abnormal: boolean) => {
    const canon = canonicalizeGseFlagKey(fieldKey);
    const override = data._fieldFlags?.[canon];
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
        <span style={{ fontWeight: abnormal ? 800 : 700, color: abnormal ? '#dc2626' : '#0f172a' }}>
          {valText}
        </span>
        <button
          type="button"
          onClick={() => cycleGseFieldFlag(canon)}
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
            opacity: override ? 1 : 0.55,
          }}
        >
          {override === 'ABNORMAL' ? '⚑' : override === 'NORMAL' ? '●' : '⚐'}
        </button>
      </span>
    );
  };

  return (
    <div
      style={{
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
      }}
    >
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '16px',
          width: '100%',
          maxWidth: '1240px',
          maxHeight: '94vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 25px 60px -12px rgba(15, 23, 42, 0.4)',
          overflow: 'hidden',
          fontFamily: 'inherit',
        }}
      >
        {/* ========================================================
            1. TOP CLINICAL HEADER BAR
           ======================================================== */}
        <div
          dir="ltr"
          style={{
            direction: 'ltr',
            padding: '12px 20px',
            background: 'var(--bg-card-subtle, var(--bg-card))',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          {/* Patient Details */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                background: 'var(--accent-cyan-subtle, rgba(2, 132, 199, 0.1))',
                color: 'var(--accent-cyan, #0284c7)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
              }}
            >
              <Microscope size={22} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-main)' }}>
                  {resolvedPatientName}
                </span>
                <span
                  style={{
                    fontSize: '11px',
                    background: 'var(--bg-input)',
                    color: 'var(--text-muted)',
                    border: '1px solid var(--border-color)',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    fontWeight: 700,
                  }}
                >
                  Sample #{resolvedSampleNumber}
                </span>
                {isAbnormal ? (
                  <span style={{ fontSize: '11px', background: 'var(--alert-danger-bg, #fef2f2)', color: 'var(--alert-danger-text, #dc2626)', border: '1px solid var(--alert-danger-border, #fecaca)', padding: '1px 7px', borderRadius: '4px', fontWeight: 800 }}>
                    غير طبيعي (Abnormal)
                  </span>
                ) : (
                  <span style={{ fontSize: '11px', background: 'var(--bg-input)', color: 'var(--text-muted)', border: '1px solid var(--border-color)', padding: '1px 7px', borderRadius: '4px', fontWeight: 700 }}>
                    طبيعي (Normal)
                  </span>
                )}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
                General Stool Examination (G.S.E) • Model B Clinical Form
              </div>
            </div>
          </div>

          {/* Clinical Presets */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', marginRight: '4px' }}>
              One-Click Presets:
            </span>

            <PresetButton
              label="Normal G.S.E"
              dotColor="var(--accent-cyan, #0284c7)"
              onClick={() => applyPreset('NORMAL')}
            />

            <PresetButton
              label="Amoebic Dysentery"
              dotColor="#dc2626"
              onClick={() => applyPreset('AMOEBIC')}
            />

            <PresetButton
              label="Giardiasis"
              dotColor="#dc2626"
              onClick={() => applyPreset('GIARDIA')}
            />

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              title="إغلاق"
              style={{
                background: 'var(--bg-input)',
                border: '1px solid var(--border-color)',
                color: 'var(--text-muted)',
                borderRadius: '8px',
                cursor: 'pointer',
                padding: '6px',
                marginLeft: '8px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.12s ease',
              }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* ========================================================
            2. MAIN BODY: 2 COLUMNS (LEFT: TABBED ENTRY | RIGHT: LIVE PRINT PREVIEW)
           ======================================================== */}
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: '1.4fr 1fr',
            gap: '16px',
            padding: '16px 20px',
            overflowY: 'auto',
          }}
        >
          {/* ----------------------------------------------------
              LEFT PANEL: STRUCTURED TABBED FORM (MODEL B)
             ---------------------------------------------------- */}
          <div dir="ltr" style={{ display: 'flex', flexDirection: 'column', gap: '12px', direction: 'ltr', textAlign: 'left' }}>
            {/* Tab Navigation Header */}
            <div
              dir="ltr"
              style={{
                display: 'flex',
                background: 'var(--bg-input)',
                border: '1px solid var(--border-color)',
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
                  border: activeTab === 'PHYSICAL' ? '1px solid var(--border-color)' : '1px solid transparent',
                  background: activeTab === 'PHYSICAL' ? 'var(--bg-card)' : 'transparent',
                  color: activeTab === 'PHYSICAL' ? 'var(--accent-cyan, #0284c7)' : 'var(--text-muted)',
                  boxShadow: activeTab === 'PHYSICAL' ? '0 1px 4px rgba(0,0,0,0.06)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease',
                }}
              >
                <Eye size={16} />
                <span>1. PHYSICAL & FOBT</span>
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
                  border: activeTab === 'MICROSCOPIC' ? '1px solid var(--border-color)' : '1px solid transparent',
                  background: activeTab === 'MICROSCOPIC' ? 'var(--bg-card)' : 'transparent',
                  color: activeTab === 'MICROSCOPIC' ? 'var(--accent-cyan, #0284c7)' : 'var(--text-muted)',
                  boxShadow: activeTab === 'MICROSCOPIC' ? '0 1px 4px rgba(0,0,0,0.06)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease',
                }}
              >
                <Microscope size={16} />
                <span>2. MICROSCOPIC (HPF)</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('PARASITOLOGY')}
                style={{
                  flex: 1,
                  padding: '9px 12px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: activeTab === 'PARASITOLOGY' ? 800 : 600,
                  cursor: 'pointer',
                  border: activeTab === 'PARASITOLOGY' ? '1px solid var(--border-color)' : '1px solid transparent',
                  background: activeTab === 'PARASITOLOGY' ? 'var(--bg-card)' : 'transparent',
                  color: activeTab === 'PARASITOLOGY' ? 'var(--accent-cyan, #0284c7)' : 'var(--text-muted)',
                  boxShadow: activeTab === 'PARASITOLOGY' ? '0 1px 4px rgba(0,0,0,0.06)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease',
                }}
              >
                <Bug size={16} />
                <span>3. PARASITOLOGY & NOTES</span>
              </button>
            </div>

            {/* TAB 1: PHYSICAL & FOBT */}
            {activeTab === 'PHYSICAL' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {/* Color Swatch Selector */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
                      Color
                    </span>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Ref: <strong style={{ color: 'var(--accent-cyan, #0284c7)' }}>Brown / Light Brown</strong>
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                    {COLOR_OPTIONS.map((c) => {
                      const isSelected = data.color === c.name;
                      return (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() => setField('color', c.name)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '7px',
                            padding: '7px 10px',
                            borderRadius: '8px',
                            cursor: 'pointer',
                            border: isSelected ? '1.5px solid var(--accent-cyan, #0284c7)' : '1px solid var(--border-color)',
                            background: isSelected ? 'var(--accent-cyan-subtle, rgba(2, 132, 199, 0.1))' : 'var(--bg-input)',
                            fontWeight: isSelected ? 800 : 600,
                            fontSize: '11.5px',
                            color: isSelected ? 'var(--accent-cyan, #0284c7)' : 'var(--text-main)',
                            boxShadow: 'none',
                            transition: 'all 0.12s ease',
                          }}
                        >
                          <span
                            style={{
                              width: '12px',
                              height: '12px',
                              borderRadius: '50%',
                              background: c.hex,
                              border: `1px solid ${c.border}`,
                              flexShrink: 0,
                            }}
                          />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {c.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Consistency Pills */}
                <PillSelector
                  label="Consistency"
                  refRange="Formed"
                  value={data.consistency}
                  onChange={(val) => setField('consistency', val)}
                  options={[
                    'Formed',
                    'Semi-formed',
                    'Soft',
                    'Mucoid / Loose',
                    'Loose',
                    'Watery',
                    'Hard',
                  ]}
                  abnormalValues={['Mucoid / Loose', 'Loose', 'Watery', 'Hard']}
                />

                {/* Occult Blood (FOBT) Optional Toggle Box */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: data.includeFobt ? '1.5px solid var(--accent-cyan, #0284c7)' : '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 800, color: 'var(--text-main)', userSelect: 'none' }}>
                      <input
                        type="checkbox"
                        checked={data.includeFobt}
                        onChange={(e) => setField('includeFobt', e.target.checked)}
                        style={{ width: '16px', height: '16px', accentColor: '#0284c7', cursor: 'pointer' }}
                      />
                      <span>تضمين فحص الدم الخفي (FOBT) في التقرير</span>
                    </label>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: data.includeFobt ? 'var(--accent-cyan, #0284c7)' : 'var(--text-muted)' }}>
                      {data.includeFobt ? 'مُفعّل بالتقرير' : 'غير مطلوب (لن يظهر بالتقرير)'}
                    </span>
                  </div>

                  {data.includeFobt ? (
                    <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-color)' }}>
                      <PillSelector
                        label="نتيجة فحص الدم الخفي FOBT"
                        refRange="Negative"
                        value={data.fobt}
                        onChange={(val) => setField('fobt', val)}
                        options={['Nil', 'Negative', 'Weakly Positive', 'Positive']}
                        abnormalValues={['Weakly Positive', 'Positive']}
                      />
                    </div>
                  ) : (
                    <div style={{ marginTop: '4px', fontSize: '11px', color: 'var(--text-muted)' }}>
                      ملاحظة: إذا لم يطلب الطبيب فحص FOBT، لن تظهر كلمة Negative أو سطر الفحص في التقرير المطبوع نهائياً.
                    </div>
                  )}
                </div>

                {/* Stool Culture & Sensitivity (حساسية الخروج مع خيار Nil) */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: data.includeSensitivity ? '1.5px solid var(--accent-cyan, #0284c7)' : '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 800, color: 'var(--text-main)', userSelect: 'none' }}>
                      <input
                        type="checkbox"
                        checked={data.includeSensitivity}
                        onChange={(e) => setField('includeSensitivity', e.target.checked)}
                        style={{ width: '16px', height: '16px', accentColor: '#0284c7', cursor: 'pointer' }}
                      />
                      <span>فحص حساسية وزرع الخروج (Stool Culture & Sensitivity)</span>
                    </label>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: data.includeSensitivity ? 'var(--accent-cyan, #0284c7)' : 'var(--text-muted)' }}>
                      {data.includeSensitivity ? 'مُفعّل بالتقرير' : 'غير مطلوب'}
                    </span>
                  </div>

                  {data.includeSensitivity && (
                    <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-color)' }}>
                      <PillSelector
                        label="نتيجة حساسية وزرع الخروج"
                        refRange="Nil"
                        value={data.sensitivity}
                        onChange={(val) => setField('sensitivity', val)}
                        options={['Nil', 'No Bacterial Growth', 'Sensitive', 'Pending / Under Incubation']}
                        abnormalValues={['Sensitive']}
                      />
                    </div>
                  )}
                </div>

                {/* درجة الحموضة (Stool pH / Reaction) - مطلوب لكل مريض */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
                      درجة الحموضة (Stool pH / Reaction)
                    </span>
                    <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)' }}>
                      مطلوب لكل مريض (دائم بالتقرير)
                    </span>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '6px' }}>
                      قيمة درجة الحموضة (pH):
                    </label>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                      {['5.0', '5.5', '6.0', '6.5', '7.0', '7.5', '8.0'].map((p) => {
                        const isSel = data.ph === p;
                        return (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setField('ph', p)}
                            style={{
                              padding: '5px 10px',
                              borderRadius: '6px',
                              fontSize: '11.5px',
                              fontWeight: isSel ? 800 : 700,
                              cursor: 'pointer',
                              border: isSel ? '1.5px solid var(--accent-cyan, #0284c7)' : '1px solid var(--border-color)',
                              background: isSel ? 'var(--accent-cyan-subtle, rgba(2, 132, 199, 0.1))' : 'var(--bg-input)',
                              color: isSel ? 'var(--accent-cyan, #0284c7)' : 'var(--text-main)',
                              transition: 'all 0.12s ease',
                            }}
                          >
                            {p}
                          </button>
                        );
                      })}
                      <input
                        type="text"
                        placeholder="يدوي..."
                        value={data.ph}
                        onChange={(e) => setField('ph', e.target.value)}
                        style={{
                          width: '70px',
                          padding: '5px 8px',
                          borderRadius: '6px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          border: '1px solid var(--border-color)',
                          background: 'var(--bg-input)',
                          color: 'var(--text-main)',
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* فحص المواد المختزلة (Reducing Substances) - حسب الطلب اختياري */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: data.includeReducingSubstances ? '1.5px solid var(--accent-cyan, #0284c7)' : '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 800, color: 'var(--text-main)', userSelect: 'none' }}>
                      <input
                        type="checkbox"
                        checked={data.includeReducingSubstances}
                        onChange={(e) => setField('includeReducingSubstances', e.target.checked)}
                        style={{ width: '16px', height: '16px', accentColor: '#0284c7', cursor: 'pointer' }}
                      />
                      <span>فحص المواد المختزلة (Reducing Substances)</span>
                    </label>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: data.includeReducingSubstances ? 'var(--accent-cyan, #0284c7)' : 'var(--text-muted)' }}>
                      {data.includeReducingSubstances ? 'مُفعّل بالتقرير' : 'غير مطلوب (حسب الطلب)'}
                    </span>
                  </div>

                  {data.includeReducingSubstances ? (
                    <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-color)' }}>
                      <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '6px' }}>
                        نتيجة المواد المختزلة (Reducing Substances):
                      </label>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {['Negative', 'Trace', '0.25% (+)', '0.5% (++)', '0.75% (+++)', '>=1.0% (++++)'].map((rs) => {
                          const isSel = data.reducingSubstances === rs;
                          const isAbn = rs !== 'Negative';
                          return (
                            <button
                              key={rs}
                              type="button"
                              onClick={() => setField('reducingSubstances', rs)}
                              style={{
                                padding: '5px 10px',
                                borderRadius: '6px',
                                fontSize: '11.5px',
                                fontWeight: isSel ? 800 : 700,
                                cursor: 'pointer',
                                border: isSel
                                  ? isAbn
                                    ? '1.5px solid #dc2626'
                                    : '1.5px solid var(--accent-cyan, #0284c7)'
                                  : '1px solid var(--border-color)',
                                background: isSel
                                  ? isAbn
                                    ? 'var(--alert-danger-bg, #fef2f2)'
                                    : 'var(--accent-cyan-subtle, rgba(2, 132, 199, 0.1))'
                                  : 'var(--bg-input)',
                                color: isSel
                                  ? isAbn
                                    ? 'var(--alert-danger-text, #dc2626)'
                                    : 'var(--accent-cyan, #0284c7)'
                                  : 'var(--text-main)',
                                transition: 'all 0.12s ease',
                              }}
                            >
                              {rs}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div style={{ marginTop: '4px', fontSize: '11px', color: 'var(--text-muted)' }}>
                      ملاحظة: فحص المواد المختزلة اختياري (حسب الطلب). عند عدم اختياره لن يظهر في التقرير المطبوع.
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: MICROSCOPIC EXAMINATION */}
            {activeTab === 'MICROSCOPIC' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {/* Pus Cells */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '10px 14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
                      Pus Cells (/HPF)
                    </span>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Ref: <strong style={{ color: 'var(--accent-cyan, #0284c7)' }}>0 - 5 /HPF</strong>
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {['0-2', '2-4', '4-6', '8-10', '15-20', '25-30', 'Packed / HPF'].map((opt) => {
                      const isSelected = data.pusCells === opt;
                      const isAbn = !['0-2', '2-4'].includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setField('pusCells', applyReplacements(opt))}
                          style={{
                            padding: '5px 10px',
                            borderRadius: '6px',
                            fontSize: '11.5px',
                            fontWeight: isSelected ? 800 : 600,
                            cursor: 'pointer',
                            border: isSelected
                              ? isAbn
                                ? '1.5px solid #dc2626'
                                : '1.5px solid var(--accent-cyan, #0284c7)'
                              : '1px solid var(--border-color)',
                            background: isSelected
                              ? isAbn
                                ? 'var(--alert-danger-bg, #fef2f2)'
                                : 'var(--accent-cyan-subtle, rgba(2, 132, 199, 0.1))'
                              : 'var(--bg-input)',
                            color: isSelected
                              ? isAbn
                                ? 'var(--alert-danger-text, #dc2626)'
                                : 'var(--accent-cyan, #0284c7)'
                              : 'var(--text-main)',
                            transition: 'all 0.12s ease',
                          }}
                        >
                          {opt}
                        </button>
                      );
                    })}
                    <input
                      type="text"
                      placeholder="اكتب أي قيمة (مثال: 5-10 أو plenty)..."
                      value={data.pusCells}
                      onChange={(e) => setField('pusCells', e.target.value)}
                      onBlur={(e) => {
                        const replaced = applyReplacements(e.target.value);
                        if (replaced !== e.target.value) setField('pusCells', replaced);
                      }}
                      style={{
                        minWidth: '160px',
                        flex: 1,
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '12px',
                        fontWeight: 700,
                        outline: 'none',
                      }}
                    />
                  </div>
                </div>

                {/* RBCs */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '10px 14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
                      R.B.Cs (/HPF)
                    </span>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Ref: <strong style={{ color: 'var(--accent-cyan, #0284c7)' }}>0 - 2 /HPF</strong>
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {['0-1', '1-2', '2-4', '6-8', '15-20', '30-40', 'Packed / HPF'].map((opt) => {
                      const isSelected = data.rbcs === opt;
                      const isAbn = !['0-1', '1-2'].includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setField('rbcs', applyReplacements(opt))}
                          style={{
                            padding: '5px 10px',
                            borderRadius: '6px',
                            fontSize: '11.5px',
                            fontWeight: isSelected ? 800 : 600,
                            cursor: 'pointer',
                            border: isSelected
                              ? isAbn
                                ? '1.5px solid #dc2626'
                                : '1.5px solid var(--accent-cyan, #0284c7)'
                              : '1px solid var(--border-color)',
                            background: isSelected
                              ? isAbn
                                ? 'var(--alert-danger-bg, #fef2f2)'
                                : 'var(--accent-cyan-subtle, rgba(2, 132, 199, 0.1))'
                              : 'var(--bg-input)',
                            color: isSelected
                              ? isAbn
                                ? 'var(--alert-danger-text, #dc2626)'
                                : 'var(--accent-cyan, #0284c7)'
                              : 'var(--text-main)',
                            transition: 'all 0.12s ease',
                          }}
                        >
                          {opt}
                        </button>
                      );
                    })}
                    <input
                      type="text"
                      placeholder="اكتب أي قيمة (مثال: 0-2 أو packed)..."
                      value={data.rbcs}
                      onChange={(e) => setField('rbcs', e.target.value)}
                      onBlur={(e) => {
                        const replaced = applyReplacements(e.target.value);
                        if (replaced !== e.target.value) setField('rbcs', replaced);
                      }}
                      style={{
                        minWidth: '160px',
                        flex: 1,
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '12px',
                        fontWeight: 700,
                        outline: 'none',
                      }}
                    />
                  </div>
                </div>

                {/* Stool Microscopic Elements Box */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                  }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)', marginBottom: '8px' }}>
                    Microscopic Findings
                  </div>
                  <StoolElementRow
                    name="Muscle Fibers"
                    value={data.muscleFibers}
                    onChange={(val) => setField('muscleFibers', val)}
                  />
                  <StoolElementRow
                    name="Starch Granules"
                    value={data.starchGranules}
                    onChange={(val) => setField('starchGranules', val)}
                  />
                  <StoolElementRow
                    name="Fat Globules"
                    value={data.fatGlobules}
                    onChange={(val) => setField('fatGlobules', val)}
                  />
                  <StoolElementRow
                    name="Vegetable Cells"
                    value={data.vegetableCells}
                    onChange={(val) => setField('vegetableCells', val)}
                  />
                </div>

                {/* Yeast / Monilia Box (Item 5) */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
                      Yeast / Monilia (خمائر الخروج)
                    </span>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Ref: <strong style={{ color: 'var(--accent-cyan, #0284c7)' }}>Not seen</strong>
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {YEAST_MONILIA_SUGGESTIONS.map((opt) => {
                      const isSelected = data.yeastMonilia === opt;
                      const isAbn = !['Not seen', 'Nil'].includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setField('yeastMonilia', opt)}
                          style={{
                            padding: '5px 12px',
                            borderRadius: '6px',
                            fontSize: '11.5px',
                            fontWeight: isSelected ? 800 : 600,
                            cursor: 'pointer',
                            border: isSelected
                              ? isAbn
                                ? '1.5px solid #dc2626'
                                : '1.5px solid var(--accent-cyan, #0284c7)'
                              : '1px solid var(--border-color)',
                            background: isSelected
                              ? isAbn
                                ? 'var(--alert-danger-bg, #fef2f2)'
                                : 'var(--accent-cyan-subtle, rgba(2, 132, 199, 0.1))'
                              : 'var(--bg-input)',
                            color: isSelected
                              ? isAbn
                                ? 'var(--alert-danger-text, #dc2626)'
                                : 'var(--accent-cyan, #0284c7)'
                              : 'var(--text-main)',
                            transition: 'all 0.12s ease',
                          }}
                        >
                          {opt}
                        </button>
                      );
                    })}
                    <div style={{ minWidth: '160px', flex: 1 }}>
                      <SingleCombobox
                        value={data.yeastMonilia}
                        onChange={(val) => setField('yeastMonilia', val)}
                        suggestions={YEAST_MONILIA_SUGGESTIONS}
                        placeholder="أو اكتب قيمة مخصصة (حر)..."
                        ariaLabel="Yeast Monilia value"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: PARASITOLOGY & NOTES */}
            {activeTab === 'PARASITOLOGY' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {/* Item 4: Parasites & Stage MultiEntryCombobox */}
                <MultiEntryCombobox
                  label="طفيليات الخروج (Parasitology: Organisms & Stages)"
                  items={data.parasites.map((p) => ({
                    id: p.id,
                    name: p.organism,
                    secondValue: p.stage,
                  }))}
                  onChange={(items) => {
                    const newParasites: ParasiteEntry[] = items.map((item) => {
                      const existing = data.parasites.find((p) => p.id === item.id);
                      return {
                        id: item.id,
                        organism: item.name,
                        stage: item.secondValue,
                        archivedSeverity: existing?.archivedSeverity,
                      };
                    });
                    setField('parasites', newParasites);
                  }}
                  nameSuggestions={clinicalTemplates?.stool?.parasiteSuggestions || DEFAULT_PARASITE_SUGGESTIONS}
                  namePlaceholder="اختر أو اكتب اسم الطفيلي (مثل Entamoeba histolytica)..."
                  secondFieldLabel="الطور (Stage)"
                  secondSuggestions={clinicalTemplates?.stool?.stageSuggestions || DEFAULT_STAGE_SUGGESTIONS}
                  secondPlaceholder="الطور (Cyst, Trophozoite, Ova, Larva...)"
                  addButtonText="إضافة طفيلي (Add Parasite)"
                  emptyStateText="✓ لا توجد طفيليات مسجلة (Nil / No ova, cysts, or parasites seen)"
                  badgeColor="#dc2626"
                  badgeBg="#fef2f2"
                  badgeBorder="#fecaca"
                />

                {/* Clinical Notes */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '10px 14px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                      الملاحظات السريرية (Clinical Notes)
                    </span>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        type="button"
                        onClick={() => setField('notes', 'No parasites, cysts, or ova seen in direct saline and iodine wet mounts.')}
                        style={{ fontSize: '10.5px', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', color: 'var(--text-main)', cursor: 'pointer' }}
                      >
                        [No Parasites]
                      </button>
                      <button
                        type="button"
                        onClick={() => setField('notes', 'Active amoebic dysentery picture with presence of RBCs.')}
                        style={{ fontSize: '10.5px', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', color: 'var(--text-main)', cursor: 'pointer' }}
                      >
                        [Dysentery]
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={data.notes}
                    onChange={(e) => setField('notes', e.target.value)}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      background: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '12px',
                      fontFamily: 'inherit',
                      resize: 'none',
                    }}
                    placeholder="اكتب أي توضيحات سريرية أو توصيات إضافية للطبيب المعالج..."
                  />
                </div>
              </div>
            )}
          </div>

          {/* ----------------------------------------------------
              RIGHT PANEL: DEDICATED A4 CLINICAL REPORT PREVIEW
             ---------------------------------------------------- */}
          <div
            dir="ltr"
            style={{
              direction: 'ltr',
              textAlign: 'left',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '12px',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 4px 12px rgba(0,0,0,0.05)',
              position: 'sticky',
              top: 0,
            }}
          >
            {/* Header of Preview */}
            <div
              dir="ltr"
              style={{
                direction: 'ltr',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderBottom: '2px solid #0284c7',
                paddingBottom: '10px',
                marginBottom: '12px',
                textAlign: 'left',
              }}
            >
              <div style={{ textAlign: 'left' }}>
                <span
                  style={{
                    fontSize: '10px',
                    background: '#0284c7',
                    color: '#ffffff',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    fontWeight: 800,
                  }}
                >
                  A4 REPORT PREVIEW
                </span>
                <h4 style={{ fontSize: '14px', fontWeight: 900, color: '#0f172a', margin: '4px 0 0 0', textAlign: 'left' }}>
                  General Stool Examination (G.S.E)
                </h4>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span style={{ fontSize: '11px', color: '#475569', fontWeight: 600 }}>
                  Sample #{resolvedSampleNumber}
                </span>
              </div>
            </div>

            {/* Unified Tabular Preview (matching G.U.E printed format) */}
            <div dir="ltr" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '11px', direction: 'ltr', textAlign: 'left' }}>
              <div style={{ border: '1px solid #cbd5e1', borderRadius: '6px', overflow: 'hidden' }}>
                <table dir="ltr" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', direction: 'ltr', textAlign: 'left', fontSize: '11px' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', color: '#0f172a', borderBottom: '1.5px solid #94a3b8' }}>
                      <th style={{ padding: '5px 7px', textAlign: 'left', width: '38%', fontWeight: 800, fontSize: '10px', letterSpacing: '0.3px' }}>PARAMETER</th>
                      <th style={{ padding: '5px 7px', textAlign: 'center', width: '34%', fontWeight: 800, fontSize: '10px', letterSpacing: '0.3px' }}>RESULT</th>
                      <th style={{ padding: '5px 7px', textAlign: 'center', width: '28%', fontWeight: 800, fontSize: '10px', letterSpacing: '0.3px' }}>NORMAL RANGE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* 1. PHYSICAL EXAMINATION */}
                    <tr>
                      <td colSpan={3} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 800, padding: '4px 7px', borderTop: '1px solid #cbd5e1', borderBottom: '1px solid #cbd5e1', fontSize: '10.5px', textAlign: 'left' }}>
                        1. PHYSICAL EXAMINATION
                      </td>
                    </tr>
                    <tr style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('color').label}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('color', data.color, isColorAbnormal)}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('color').normalRange}</td>
                    </tr>
                    <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('consistency').label}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('consistency', data.consistency, isConsistencyAbnormal)}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('consistency').normalRange}</td>
                    </tr>

                    {/* 2. CHEMICAL EXAMINATION */}
                    <tr>
                      <td colSpan={3} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 800, padding: '4px 7px', borderTop: '1px solid #cbd5e1', borderBottom: '1px solid #cbd5e1', fontSize: '10.5px', textAlign: 'left' }}>
                        2. CHEMICAL EXAMINATION
                      </td>
                    </tr>
                    <tr style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('ph').label}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('ph', data.ph || '6.5', isPhAbnormal)}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('ph').normalRange}</td>
                    </tr>
                    {data.includeFobt && (
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('fobt').label}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('fobt', data.fobt, isFobtAbnormal)}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('fobt').normalRange}</td>
                      </tr>
                    )}
                    {(data.includeReducingSubstances || data.includePhAndReducing) && (
                      <tr style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('reducingSubstances').label}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('reducingSubstances', data.reducingSubstances, isReducingAbnormal)}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('reducingSubstances').normalRange}</td>
                      </tr>
                    )}

                    {/* 3. MICROSCOPIC & PARASITOLOGY EXAMINATION */}
                    <tr>
                      <td colSpan={3} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 800, padding: '4px 7px', borderTop: '1px solid #cbd5e1', borderBottom: '1px solid #cbd5e1', fontSize: '10.5px', textAlign: 'left' }}>
                        3. MICROSCOPIC &amp; PARASITOLOGY EXAMINATION
                      </td>
                    </tr>
                    <tr style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('pusCells').label}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('pusCells', formatGseMicroscopicHpf(data.pusCells), isPusAbnormal)}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('pusCells').normalRange}</td>
                    </tr>
                    <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('rbcs').label}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('rbcs', formatGseMicroscopicHpf(data.rbcs), isRbcAbnormal)}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('rbcs').normalRange}</td>
                    </tr>
                    {data.muscleFibers && data.muscleFibers !== 'Nil' && (
                      <tr style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('muscleFibers').label}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('muscleFibers', data.muscleFibers, isMuscleAbnormal)}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('muscleFibers').normalRange}</td>
                      </tr>
                    )}
                    {data.starchGranules && data.starchGranules !== 'Nil' && (
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('starchGranules').label}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('starchGranules', data.starchGranules, isStarchAbnormal)}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('starchGranules').normalRange}</td>
                      </tr>
                    )}
                    {data.fatGlobules && data.fatGlobules !== 'Nil' && (
                      <tr style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('fatGlobules').label}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('fatGlobules', data.fatGlobules, isFatAbnormal)}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('fatGlobules').normalRange}</td>
                      </tr>
                    )}
                    {data.vegetableCells && data.vegetableCells !== 'Nil' && (
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('vegetableCells').label}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('vegetableCells', data.vegetableCells, isVegAbnormal)}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('vegetableCells').normalRange}</td>
                      </tr>
                    )}
                    {data.yeastMonilia && !['Not seen', 'Nil', ''].includes(data.yeastMonilia) && (
                      <tr style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('yeastMonilia').label}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('yeastMonilia', data.yeastMonilia, isYeastAbnormal)}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('yeastMonilia').normalRange}</td>
                      </tr>
                    )}
                    <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('parasites').label}</td>
                      <td style={{ padding: '4px 7px', textAlign: 'center' }}>
                        {data.parasites.length === 0 ? (
                          <span style={{ color: '#0f172a', fontWeight: 700 }}>Nil (No ova, cysts, or parasites seen)</span>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', alignItems: 'center' }}>
                            {data.parasites.map((p, idx) => (
                              <span key={p.id || idx} style={{ fontWeight: 800, color: '#dc2626' }}>
                                {p.organism}{p.stage ? ` – ${p.stage}` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('parasites').normalRange}</td>
                    </tr>
                    {data.includeSensitivity && (
                      <tr style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '4px 7px', fontWeight: 600, color: '#0f172a', textAlign: 'left' }}>{parseGseDisplayMeta('sensitivity').label}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center' }}>{renderGsePreviewVal('sensitivity', data.sensitivity, isSensitivityAbnormal)}</td>
                        <td style={{ padding: '4px 7px', textAlign: 'center', color: '#0f172a', fontWeight: 700 }}>{parseGseDisplayMeta('sensitivity').normalRange}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {data.notes && data.notes.trim() !== '' && (
                <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderLeft: '3px solid #475569', borderRadius: '6px', padding: '5px 8px', fontSize: '10px', color: '#1e293b', textAlign: 'left' }}>
                  <strong style={{ color: '#0f172a', display: 'block', marginBottom: '2px' }}>Laboratory Notes &amp; Remarks:</strong>
                  <span>{data.notes}</span>
                </div>
              )}
            </div>

            {/* Stamp / verification text */}
            <div
              dir="ltr"
              style={{
                marginTop: 'auto',
                paddingTop: '10px',
                borderTop: '1px dashed #cbd5e1',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: '9.5px',
                color: '#475569',
                direction: 'ltr',
              }}
            >
              <span>Clinical Parasitology Diagnostics • Verified</span>
              <span>100% Medical Standard</span>
            </div>
          </div>
        </div>

        {/* ========================================================
            3. FOOTER ACTION BAR
           ======================================================== */}
        <div
          style={{
            padding: '12px 20px',
            background: 'var(--bg-card)',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          {/* Previous / Next Tab buttons */}
          <div style={{ display: 'flex', gap: '8px' }}>
            {activeTab !== 'PHYSICAL' && (
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === 'PARASITOLOGY' ? 'MICROSCOPIC' : 'PHYSICAL')}
                style={{
                  fontSize: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  height: '38px',
                  padding: '0 14px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  background: 'var(--bg-input)',
                  cursor: 'pointer',
                  fontWeight: 700,
                  color: 'var(--text-main)',
                }}
              >
                <ChevronLeft size={16} />
                <span>التبويب السابق (Previous)</span>
              </button>
            )}
            {activeTab !== 'PARASITOLOGY' && (
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === 'PHYSICAL' ? 'MICROSCOPIC' : 'PARASITOLOGY')}
                style={{
                  fontSize: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  height: '38px',
                  padding: '0 14px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  background: 'var(--bg-input)',
                  cursor: 'pointer',
                  fontWeight: 700,
                  color: 'var(--text-main)',
                }}
              >
                <span>التبويب التالي (Next)</span>
                <ChevronRight size={16} />
              </button>
            )}
          </div>

          {/* Cancel & Main Save & Apply Button */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                fontSize: '12.5px',
                height: '38px',
                padding: '0 18px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                cursor: 'pointer',
                fontWeight: 700,
                color: 'var(--text-main)',
              }}
            >
              إلغاء (Cancel)
            </button>

            <button
              type="button"
              onClick={handleSaveAndApply}
              disabled={saving}
              style={{
                background: '#0284c7',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                fontWeight: 800,
                fontSize: '13px',
                padding: '0 28px',
                height: '40px',
                cursor: 'pointer',
                boxShadow: '0 2px 10px rgba(2, 132, 199, 0.25)',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'all 0.15s ease',
                opacity: saving ? 0.6 : 1,
              }}
            >
              <Check size={18} strokeWidth={2.5} />
              <span>{saving ? 'جارٍ الحفظ...' : 'حفظ وتطبيق نتيجة التحليل (SAVE & APPLY)'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
