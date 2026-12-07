'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  X,
  Check,
  Sparkles,
  RotateCcw,
  Bug,
  ShieldAlert,
  Search,
  AlertTriangle,
  FlaskConical,
  Plus,
  Trash2,
  BookmarkCheck,
} from 'lucide-react';
import { useToast } from '../Toast';
import { useLab } from '../LabContext';
import { apiRequest } from '../../lib/api';
import type { AntibioticCategory, CustomAntibioticItem } from '../../lib/labStoreTypes';
import { toEnglishDigits } from '../../lib/formatters';

export interface AntibioticSensitivityItem {
  antibiotic: string;
  diskContent: string;
  category?: AntibioticCategory;
  zoneMm?: number;
  interpretation: 'S' | 'I' | 'R' | '-';
  isCustom?: boolean;
}

export interface MicrobiologyData {
  specimen: string;
  gramStain: string;
  colonyCount: string;
  organism: string;
  antibiogram: AntibioticSensitivityItem[];
  notes: string;
}

const CUSTOM_ANTIBIOTICS_STORAGE_KEY = 'labryo_custom_antibiotics_v1';

export const DEFAULT_ANTIBIOTICS: { name: string; disk: string; category: AntibioticCategory }[] = [
  { name: 'Amikacin', disk: '30 ug', category: 'gram_negative' },
  { name: 'Amoxicillin', disk: '25 ug', category: 'broad_spectrum' },
  { name: 'Amoxicillin-Clavulanate', disk: '20/10 ug', category: 'broad_spectrum' },
  { name: 'Amphotericin B', disk: '20 ug', category: 'antifungal' },
  { name: 'Ampicillin', disk: '10 ug', category: 'broad_spectrum' },
  { name: 'Ampicillin-Sulbactam', disk: '10/10 ug', category: 'broad_spectrum' },
  { name: 'Azithromycin', disk: '15 ug', category: 'broad_spectrum' },
  { name: 'Aztreonam', disk: '30 ug', category: 'gram_negative' },
  { name: 'Caspofungin', disk: '5 ug', category: 'antifungal' },
  { name: 'Cefaclor', disk: '30 ug', category: 'broad_spectrum' },
  { name: 'Cefazolin', disk: '30 ug', category: 'gram_positive' },
  { name: 'Cefepime', disk: '30 ug', category: 'gram_negative' },
  { name: 'Cefixime', disk: '5 ug', category: 'gram_negative' },
  { name: 'Cefoperazone', disk: '75 ug', category: 'gram_negative' },
  { name: 'Cefoperazone-Sulbactam', disk: '75/30 ug', category: 'broad_spectrum' },
  { name: 'Cefotaxime', disk: '30 ug', category: 'gram_negative' },
  { name: 'Cefoxitin', disk: '30 ug', category: 'gram_positive' },
  { name: 'Cefpodoxime', disk: '10 ug', category: 'gram_negative' },
  { name: 'Ceftazidime', disk: '30 ug', category: 'gram_negative' },
  { name: 'Ceftazidime-Avibactam', disk: '30/20 ug', category: 'gram_negative' },
  { name: 'Ceftriaxone', disk: '30 ug', category: 'broad_spectrum' },
  { name: 'Cefuroxime', disk: '30 ug', category: 'broad_spectrum' },
  { name: 'Cephalexin', disk: '30 ug', category: 'gram_positive' },
  { name: 'Chloramphenicol', disk: '30 ug', category: 'broad_spectrum' },
  { name: 'Ciprofloxacin', disk: '5 ug', category: 'broad_spectrum' },
  { name: 'Clarithromycin', disk: '15 ug', category: 'gram_positive' },
  { name: 'Clindamycin', disk: '2 ug', category: 'gram_positive' },
  { name: 'Colistin', disk: '10 ug', category: 'gram_negative' },
  { name: 'Doripenem', disk: '10 ug', category: 'broad_spectrum' },
  { name: 'Doxycycline', disk: '30 ug', category: 'broad_spectrum' },
  { name: 'Ertapenem', disk: '10 ug', category: 'gram_negative' },
  { name: 'Erythromycin', disk: '15 ug', category: 'gram_positive' },
  { name: 'Fluconazole', disk: '25 ug', category: 'antifungal' },
  { name: 'Fosfomycin', disk: '200 ug', category: 'gram_negative' },
  { name: 'Fusidic Acid', disk: '10 ug', category: 'gram_positive' },
  { name: 'Gentamicin', disk: '10 ug', category: 'broad_spectrum' },
  { name: 'Imipenem', disk: '10 ug', category: 'broad_spectrum' },
  { name: 'Levofloxacin', disk: '5 ug', category: 'broad_spectrum' },
  { name: 'Linezolid', disk: '30 ug', category: 'gram_positive' },
  { name: 'Meropenem', disk: '10 ug', category: 'broad_spectrum' },
  { name: 'Metronidazole', disk: '5 ug', category: 'broad_spectrum' },
  { name: 'Minocycline', disk: '30 ug', category: 'broad_spectrum' },
  { name: 'Moxifloxacin', disk: '5 ug', category: 'broad_spectrum' },
  { name: 'Nalidixic Acid', disk: '30 ug', category: 'gram_negative' },
  { name: 'Netilmicin', disk: '30 ug', category: 'gram_negative' },
  { name: 'Nitrofurantoin', disk: '300 ug', category: 'gram_negative' },
  { name: 'Norfloxacin', disk: '10 ug', category: 'gram_negative' },
  { name: 'Nystatin', disk: '100 U', category: 'antifungal' },
  { name: 'Ofloxacin', disk: '5 ug', category: 'broad_spectrum' },
  { name: 'Oxacillin', disk: '1 ug', category: 'gram_positive' },
  { name: 'Penicillin G', disk: '10 U', category: 'gram_positive' },
  { name: 'Piperacillin', disk: '100 ug', category: 'gram_negative' },
  { name: 'Piperacillin-Tazobactam', disk: '100/10 ug', category: 'broad_spectrum' },
  { name: 'Rifampin', disk: '5 ug', category: 'gram_positive' },
  { name: 'Streptomycin', disk: '10 ug', category: 'broad_spectrum' },
  { name: 'Teicoplanin', disk: '30 ug', category: 'gram_positive' },
  { name: 'Tetracycline', disk: '30 ug', category: 'broad_spectrum' },
  { name: 'Tigecycline', disk: '15 ug', category: 'broad_spectrum' },
  { name: 'Tobramycin', disk: '10 ug', category: 'gram_negative' },
  { name: 'Trimethoprim', disk: '5 ug', category: 'broad_spectrum' },
  { name: 'Trimethoprim-Sulfamethoxazole', disk: '1.25/23.75 ug', category: 'broad_spectrum' },
  { name: 'Vancomycin', disk: '30 ug', category: 'gram_positive' },
  { name: 'Voriconazole', disk: '1 ug', category: 'antifungal' },
];

const DEFAULT_ANTIBIOTIC_NAME_SET = new Set(DEFAULT_ANTIBIOTICS.map(a => a.name.toLowerCase()));

export function buildAntibiogramTemplate(customAntibiotics: CustomAntibioticItem[] = []): AntibioticSensitivityItem[] {
  const seen = new Set<string>();
  const list: AntibioticSensitivityItem[] = [];

  for (const a of DEFAULT_ANTIBIOTICS) {
    seen.add(a.name.toLowerCase());
    list.push({
      antibiotic: a.name,
      diskContent: a.disk,
      category: a.category,
      zoneMm: undefined,
      interpretation: '-',
      isCustom: false,
    });
  }

  for (const c of customAntibiotics) {
    const cleanName = String(c?.name ?? '').replace(/[\r\n|]+/g, ' ').trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      antibiotic: cleanName,
      diskContent: String(c?.disk ?? '').replace(/[()|\r\n]+/g, '').trim(),
      category: c?.category || 'broad_spectrum',
      zoneMm: undefined,
      interpretation: '-',
      isCustom: true,
    });
  }

  return list;
}

export const DEFAULT_MICROBIOLOGY_DATA: MicrobiologyData = {
  specimen: '',
  gramStain: '',
  colonyCount: '',
  organism: '',
  antibiogram: buildAntibiogramTemplate(),
  notes: ''
};

export const SPECIMEN_PILLS = [
  'Clean Catch Midstream Urine',
  'Wound Swab',
  'Sputum',
  'Blood Culture',
  'Stool Culture',
  'High Vaginal Swab (HVS)',
  'Throat Swab',
  'Ear Swab',
  'Pus / Aspirate',
  'Urethral Discharge'
];

export const GRAM_STAIN_PILLS = [
  'Gram-negative bacilli (GNB)',
  'Gram-positive cocci (GPC) in clusters',
  'Gram-positive cocci (GPC) in pairs/chains',
  'Gram-positive bacilli (GPB)',
  'No microorganisms seen. Few pus cells.',
  'Moderate pus cells, no bacteria seen'
];

export const COLONY_COUNT_PILLS = [
  'No growth after 48 hours at 37°C',
  '> 100,000 CFU/mL (Significant bacteriuria)',
  '10,000 - 100,000 CFU/mL (Borderline)',
  '< 10,000 CFU/mL (Non-significant)',
  'Heavy growth (+++)',
  'Moderate growth (++)',
  'Scanty growth (+)'
];

export const ORGANISM_PILLS = [
  'No Bacterial Growth (Sterile Culture)',
  'Escherichia coli',
  'Escherichia coli (ESBL-producing)',
  'Klebsiella pneumoniae',
  'Pseudomonas aeruginosa',
  'Staphylococcus aureus',
  'Staphylococcus aureus (MRSA)',
  'Staphylococcus epidermidis',
  'Proteus mirabilis',
  'Enterococcus faecalis',
  'Candida albicans'
];

export const NOTE_PILLS = [
  'Sterile culture after 48 hours of incubation at 37°C.',
  'Multidrug-resistant (MDR) strain. Recommend clinical correlation.',
  'Sensitive to Carbapenems, Nitrofurantoin, and Aminoglycosides.',
  'Repeat culture advised after 72 hours of antimicrobial therapy.'
];

export function serializeMicrobiology(data: MicrobiologyData): string {
  const parts: string[] = ['[MICROBIOLOGY & ANTIBIOGRAM REPORT]'];

  parts.push(`SPECIMEN: ${data.specimen}`);
  parts.push(`GRAM_STAIN: ${data.gramStain}`);
  parts.push(`COLONY_COUNT: ${data.colonyCount}`);
  parts.push(`ORGANISM: ${data.organism}`);

  const activeAnti = data.antibiogram.filter(a => a.interpretation !== '-');
  if (activeAnti.length > 0) {
    const listStr = activeAnti
      .map(a => {
        const cleanName = String(a.antibiotic || '').replace(/[\r\n|]+/g, ' ').trim();
        const cleanDisk = String(a.diskContent || '').replace(/[()|\r\n]+/g, '').trim();
        const namePart = cleanDisk ? `${cleanName} (${cleanDisk})` : cleanName;
        return `${namePart}: ${a.interpretation}${a.zoneMm ? ` [${a.zoneMm}mm]` : ''}`;
      })
      .join(' | ');
    parts.push(`ANTIBIOGRAM: ${listStr}`);
  } else {
    parts.push(`ANTIBIOGRAM: No active antibiogram performed (Negative / No growth).`);
  }

  if (data.notes && data.notes.trim()) {
    parts.push(`NOTES: ${data.notes.trim()}`);
  }

  return parts.join('\n');
}

export function parseMicrobiology(
  raw: string,
  customAntibiotics: CustomAntibioticItem[] = []
): MicrobiologyData {
  const baseTemplate = buildAntibiogramTemplate(customAntibiotics);
  if (!raw || !raw.includes('MICROBIOLOGY')) {
    return {
      ...DEFAULT_MICROBIOLOGY_DATA,
      antibiogram: baseTemplate,
    };
  }

  const parsed: MicrobiologyData = {
    ...DEFAULT_MICROBIOLOGY_DATA,
    antibiogram: baseTemplate,
  };

  const lines = raw.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('SPECIMEN:')) {
      parsed.specimen = trimmed.replace('SPECIMEN:', '').trim();
    } else if (trimmed.startsWith('GRAM_STAIN:')) {
      parsed.gramStain = trimmed.replace('GRAM_STAIN:', '').trim();
    } else if (trimmed.startsWith('COLONY_COUNT:')) {
      parsed.colonyCount = trimmed.replace('COLONY_COUNT:', '').trim();
    } else if (trimmed.startsWith('ORGANISM:')) {
      parsed.organism = trimmed.replace('ORGANISM:', '').trim();
    } else if (trimmed.startsWith('ANTIBIOGRAM:')) {
      const antiStr = trimmed.replace('ANTIBIOGRAM:', '').trim();
      if (!antiStr.includes('No active')) {
        const items = antiStr.split('|');
        items.forEach(item => {
          const cleanItem = toEnglishDigits(item.trim());
          if (!cleanItem) return;
          // AUD-126: Support decimal zone diameters (e.g. 18.5mm), optional disk content, and preserve custom antibiotics
          const withDiskMatch = cleanItem.match(/^(.*?)\s*\(([^)]*)\)\s*:\s*([SIR])(?:\s*\[(\d+(?:\.\d+)?)mm\])?/i);
          const plainMatch = !withDiskMatch
            ? cleanItem.match(/^([^:]+):\s*([SIR])(?:\s*\[(\d+(?:\.\d+)?)mm\])?/i)
            : null;
          let name = '';
          let disk = '';
          let interp: 'S' | 'I' | 'R' | null = null;
          let zone: number | undefined;

          if (withDiskMatch) {
            name = withDiskMatch[1].trim();
            disk = withDiskMatch[2].trim();
            interp = withDiskMatch[3].toUpperCase() as 'S' | 'I' | 'R';
            zone = withDiskMatch[4] ? parseFloat(withDiskMatch[4]) : undefined;
          } else if (plainMatch) {
            name = plainMatch[1].trim();
            disk = '';
            interp = plainMatch[2].toUpperCase() as 'S' | 'I' | 'R';
            zone = plainMatch[3] ? parseFloat(plainMatch[3]) : undefined;
          }

          if (name && interp) {
            const target = parsed.antibiogram.find(a => a.antibiotic.toLowerCase() === name.toLowerCase());
            if (target) {
              target.interpretation = interp;
              target.zoneMm = zone;
              if (disk) target.diskContent = disk;
            } else {
              parsed.antibiogram.push({
                antibiotic: name,
                diskContent: disk,
                category: 'broad_spectrum',
                zoneMm: zone,
                interpretation: interp,
                isCustom: !DEFAULT_ANTIBIOTIC_NAME_SET.has(name.toLowerCase()),
              });
            }
          }
        });
      }
    } else if (trimmed.startsWith('NOTES:')) {
      parsed.notes = trimmed.replace('NOTES:', '').trim();
    }
  }

  return parsed;
}

function readLocalCustomAntibiotics(): CustomAntibioticItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CUSTOM_ANTIBIOTICS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x.name === 'string' && x.name.trim())
      .map((x) => ({
        name: String(x.name).trim(),
        disk: String(x.disk ?? '').trim(),
        category: (x.category || 'broad_spectrum') as AntibioticCategory,
      }));
  } catch {
    return [];
  }
}

function writeLocalCustomAntibiotics(items: CustomAntibioticItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(CUSTOM_ANTIBIOTICS_STORAGE_KEY, JSON.stringify(items));
  } catch {}
}

function mergeCustomAntibioticsLists(
  primary: CustomAntibioticItem[] = [],
  secondary: CustomAntibioticItem[] = []
): CustomAntibioticItem[] {
  const seen = new Set<string>();
  const out: CustomAntibioticItem[] = [];
  for (const list of [primary, secondary]) {
    for (const entry of list) {
      const name = String(entry?.name ?? '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        name,
        disk: String(entry?.disk ?? '').trim(),
        category: (entry?.category || 'broad_spectrum') as AntibioticCategory,
      });
    }
  }
  return out;
}

interface MicrobiologyModalProps {
  isOpen: boolean;
  onClose: () => void;
  sample: any;
  initialValue?: string;
  onSave: (serialized: string, isAbnormal: boolean) => Promise<void> | void;
}

export default function MicrobiologyModal({
  isOpen,
  onClose,
  sample,
  initialValue,
  onSave
}: MicrobiologyModalProps) {
  const toast = useToast();
  const { labProfile, isServerSynced, applyServerSettingsSnapshot } = useLab();
  const [data, setData] = useState<MicrobiologyData>(DEFAULT_MICROBIOLOGY_DATA);
  const [saving, setSaving] = useState(false);
  const [antibioticFilter, setAntibioticFilter] = useState<
    'ALL' | 'GRAM_NEG' | 'GRAM_POS' | 'ANTIFUNGAL' | 'CUSTOM_ONLY' | 'ACTIVE_ONLY'
  >('ALL');
  const [antibioticSearch, setAntibioticSearch] = useState('');
  const [localFallbackCustom, setLocalFallbackCustom] = useState<CustomAntibioticItem[]>([]);

  // Manual Antibiotic Addition State
  const [showAddCustomForm, setShowAddCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customDisk, setCustomDisk] = useState('');
  const [customCategory, setCustomCategory] = useState<AntibioticCategory>('broad_spectrum');
  const [customZone, setCustomZone] = useState('');
  const [customInterp, setCustomInterp] = useState<'S' | 'I' | 'R' | '-'>('-');
  const [saveCustomPermanently, setSaveCustomPermanently] = useState(true);
  const [savingCustom, setSavingCustom] = useState(false);

  // Authoritative list of saved custom antibiotics (SQLite Settings + local fallback for offline/non-owner)
  const savedCustomAntibiotics = useMemo(() => {
    const serverList = Array.isArray(labProfile.customAntibiotics) ? labProfile.customAntibiotics : [];
    return isServerSynced
      ? mergeCustomAntibioticsLists(serverList, localFallbackCustom)
      : mergeCustomAntibioticsLists(localFallbackCustom, serverList);
  }, [labProfile.customAntibiotics, isServerSynced, localFallbackCustom]);

  useEffect(() => {
    setLocalFallbackCustom(readLocalCustomAntibiotics());
  }, []);

  useEffect(() => {
    if (isOpen) {
      const localList = readLocalCustomAntibiotics();
      const serverList = Array.isArray(labProfile.customAntibiotics) ? labProfile.customAntibiotics : [];
      const mergedCustom = isServerSynced
        ? mergeCustomAntibioticsLists(serverList, localList)
        : mergeCustomAntibioticsLists(localList, serverList);

      if (initialValue && initialValue.includes('MICROBIOLOGY')) {
        setData(parseMicrobiology(initialValue, mergedCustom));
      } else {
        setData({
          ...DEFAULT_MICROBIOLOGY_DATA,
          antibiogram: buildAntibiogramTemplate(mergedCustom),
        });
      }
      setShowAddCustomForm(false);
      setCustomName('');
      setCustomDisk('');
      setCustomZone('');
      setCustomInterp('-');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialValue]);

  // If server settings sync or another LAN PC adds a custom antibiotic while modal is open, merge seamlessly without resetting entered S/I/R values
  useEffect(() => {
    if (!isOpen || savedCustomAntibiotics.length === 0) return;
    setData(prev => {
      const existingNames = new Set(prev.antibiogram.map(a => a.antibiotic.toLowerCase()));
      const additions: AntibioticSensitivityItem[] = [];
      for (const c of savedCustomAntibiotics) {
        if (!existingNames.has(c.name.toLowerCase())) {
          additions.push({
            antibiotic: c.name,
            diskContent: c.disk,
            category: c.category,
            zoneMm: undefined,
            interpretation: '-',
            isCustom: true,
          });
        }
      }
      if (additions.length === 0) return prev;
      return {
        ...prev,
        antibiogram: [...prev.antibiogram, ...additions],
      };
    });
  }, [isOpen, savedCustomAntibiotics]);

  const handleAddCustomAntibiotic = useCallback(async () => {
    const cleanName = customName.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!cleanName) {
      toast.error('يرجى كتابة اسم المضاد الحيوي أولاً');
      return;
    }
    const cleanDisk = toEnglishDigits(customDisk).replace(/[()|\r\n]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
    const cleanZoneStr = toEnglishDigits(customZone).trim();
    const parsedZone = cleanZoneStr ? parseFloat(cleanZoneStr) : NaN;
    const finalZone = Number.isFinite(parsedZone) && parsedZone >= 0 ? parsedZone : undefined;
    const isBuiltIn = DEFAULT_ANTIBIOTIC_NAME_SET.has(cleanName.toLowerCase());

    // 1. Add or update inside current sample antibiogram immediately
    setData(prev => {
      const idx = prev.antibiogram.findIndex(a => a.antibiotic.toLowerCase() === cleanName.toLowerCase());
      if (idx >= 0) {
        const updated = [...prev.antibiogram];
        updated[idx] = {
          ...updated[idx],
          diskContent: cleanDisk || updated[idx].diskContent,
          category: customCategory,
          zoneMm: finalZone !== undefined ? finalZone : updated[idx].zoneMm,
          interpretation: customInterp !== '-' ? customInterp : updated[idx].interpretation,
        };
        return { ...prev, antibiogram: updated };
      }
      return {
        ...prev,
        antibiogram: [
          ...prev.antibiogram,
          {
            antibiotic: cleanName,
            diskContent: cleanDisk,
            category: customCategory,
            zoneMm: finalZone,
            interpretation: customInterp,
            isCustom: !isBuiltIn,
          },
        ],
      };
    });

    // 2. Persist permanently to SQLite Settings (+ local fallback if offline / non-owner)
    if (saveCustomPermanently && !isBuiltIn) {
      const newItem: CustomAntibioticItem = {
        name: cleanName,
        disk: cleanDisk,
        category: customCategory,
      };
      setSavingCustom(true);
      try {
        const serverSaved = await apiRequest<any>('/settings', 'PATCH', {
          customAntibioticOp: { action: 'add', item: newItem },
        });
        if (serverSaved && typeof serverSaved === 'object') {
          applyServerSettingsSnapshot(serverSaved);
        }
        // Remove from local-only fallback if it previously existed there (now authoritative in SQLite)
        const prunedLocal = readLocalCustomAntibiotics().filter(
          a => a.name.toLowerCase() !== cleanName.toLowerCase()
        );
        writeLocalCustomAntibiotics(prunedLocal);
        setLocalFallbackCustom(prunedLocal);
        toast.success(`تمت إضافة «${cleanName}» وحفظه بشكل دائم في قائمة المختبر`);
      } catch {
        const nextLocal = mergeCustomAntibioticsLists([...readLocalCustomAntibiotics(), newItem]);
        writeLocalCustomAntibiotics(nextLocal);
        setLocalFallbackCustom(nextLocal);
        toast.info(`تمت إضافة «${cleanName}» وحفظه محلياً على هذا الجهاز`);
      } finally {
        setSavingCustom(false);
      }
    } else if (isBuiltIn) {
      toast.info(`المضاد «${cleanName}» موجود مسبقاً في القائمة الافتراضية وتم تحديث بياناته`);
    } else {
      toast.success(`تمت إضافة «${cleanName}» لهذه العينة فقط`);
    }

    setCustomName('');
    setCustomDisk('');
    setCustomZone('');
    setCustomInterp('-');
    setAntibioticSearch('');
    setShowAddCustomForm(false);
  }, [
    customName,
    customDisk,
    customCategory,
    customZone,
    customInterp,
    saveCustomPermanently,
    applyServerSettingsSnapshot,
    toast,
  ]);

  const handleRemoveCustomAntibiotic = useCallback(
    async (antibioticName: string) => {
      const targetKey = antibioticName.trim().toLowerCase();
      if (!targetKey || DEFAULT_ANTIBIOTIC_NAME_SET.has(targetKey)) return;

      // Remove from current modal state
      setData(prev => ({
        ...prev,
        antibiogram: prev.antibiogram.filter(a => a.antibiotic.toLowerCase() !== targetKey),
      }));

      // Remove from localStorage fallback
      const nextLocal = readLocalCustomAntibiotics().filter(a => a.name.toLowerCase() !== targetKey);
      writeLocalCustomAntibiotics(nextLocal);
      setLocalFallbackCustom(nextLocal);

      // Remove from SQLite Settings if saved there
      try {
        const serverSaved = await apiRequest<any>('/settings', 'PATCH', {
          customAntibioticOp: { action: 'remove', name: antibioticName },
        });
        if (serverSaved && typeof serverSaved === 'object') {
          applyServerSettingsSnapshot(serverSaved);
        }
      } catch {
        // Local deletion already succeeded
      }
      toast.info(`تم حذف المضاد المخصّص «${antibioticName}» من القائمة`);
    },
    [applyServerSettingsSnapshot, toast]
  );

  const setInterpretation = (index: number, val: 'S' | 'I' | 'R' | '-') => {
    setData(prev => {
      const updated = [...prev.antibiogram];
      updated[index] = { ...updated[index], interpretation: val };
      return { ...prev, antibiogram: updated };
    });
  };

  const setZone = (index: number, zone: number | undefined) => {
    setData(prev => {
      const updated = [...prev.antibiogram];
      updated[index] = { ...updated[index], zoneMm: zone };
      return { ...prev, antibiogram: updated };
    });
  };

  // Clinical Quick Presets matching Urine/Stool style
  const applyPreset = (presetName: 'STERILE' | 'ECOLI' | 'MRSA' | 'PSEUDOMONAS' | 'RESET') => {
    if (presetName === 'STERILE' || presetName === 'RESET') {
      setData({
        specimen: 'Clean Catch Midstream Urine',
        gramStain: 'No microorganisms seen. Few epithelial cells.',
        colonyCount: 'No growth after 48 hours at 37°C',
        organism: 'No Bacterial Growth (Sterile Culture)',
        antibiogram: buildAntibiogramTemplate(savedCustomAntibiotics),
        notes: ''
      });
      toast.success('تم تطبيق نتيجة زراعة سالبة / عقيمة (Sterile / No Growth)');
    } else if (presetName === 'ECOLI') {
      const list: Record<string, { interp: 'S' | 'I' | 'R'; zone: number }> = {
        'Amikacin': { interp: 'S', zone: 22 },
        'Amoxicillin-Clavulanate': { interp: 'R', zone: 12 },
        'Ampicillin': { interp: 'R', zone: 8 },
        'Cefepime': { interp: 'R', zone: 14 },
        'Ceftriaxone': { interp: 'R', zone: 11 },
        'Ciprofloxacin': { interp: 'R', zone: 13 },
        'Colistin': { interp: 'S', zone: 18 },
        'Gentamicin': { interp: 'S', zone: 19 },
        'Imipenem': { interp: 'S', zone: 26 },
        'Meropenem': { interp: 'S', zone: 28 },
        'Nitrofurantoin': { interp: 'S', zone: 20 },
        'Piperacillin-Tazobactam': { interp: 'S', zone: 21 },
        'Trimethoprim-Sulfamethoxazole': { interp: 'R', zone: 10 },
      };
      setData(prev => ({
        ...prev,
        specimen: 'Clean Catch Midstream Urine',
        gramStain: 'Gram-negative bacilli (GNB), moderate pus cells',
        colonyCount: '> 100,000 CFU/mL (Significant bacteriuria)',
        organism: 'Escherichia coli (ESBL-producing)',
        antibiogram: prev.antibiogram.map(a => ({
          ...a,
          interpretation: list[a.antibiotic]?.interp || '-',
          zoneMm: list[a.antibiotic]?.zone,
        })),
        notes: ''
      }));
      toast.success('تم تطبيق نموذج عزل بكتيريا القولون (ESBL E. coli)');
    } else if (presetName === 'MRSA') {
      const list: Record<string, { interp: 'S' | 'I' | 'R'; zone: number }> = {
        'Vancomycin': { interp: 'S', zone: 20 },
        'Linezolid': { interp: 'S', zone: 24 },
        'Doxycycline': { interp: 'S', zone: 22 },
        'Trimethoprim-Sulfamethoxazole': { interp: 'S', zone: 20 },
        'Ciprofloxacin': { interp: 'R', zone: 12 },
        'Gentamicin': { interp: 'R', zone: 11 },
        'Clindamycin': { interp: 'R', zone: 10 },
        'Erythromycin': { interp: 'R', zone: 9 },
        'Ampicillin': { interp: 'R', zone: 6 },
        'Amoxicillin-Clavulanate': { interp: 'R', zone: 12 },
      };
      setData(prev => ({
        ...prev,
        specimen: 'Wound Swab / Pus',
        gramStain: 'Gram-positive cocci (GPC) in clusters',
        colonyCount: 'Heavy growth (+++)',
        organism: 'Staphylococcus aureus (MRSA)',
        antibiogram: prev.antibiogram.map(a => ({
          ...a,
          interpretation: list[a.antibiotic]?.interp || '-',
          zoneMm: list[a.antibiotic]?.zone,
        })),
        notes: ''
      }));
      toast.success('تم تطبيق نموذج عزل المكورات العنقودية (MRSA)');
    } else if (presetName === 'PSEUDOMONAS') {
      const list: Record<string, { interp: 'S' | 'I' | 'R'; zone: number }> = {
        'Amikacin': { interp: 'S', zone: 22 },
        'Ceftazidime': { interp: 'S', zone: 20 },
        'Cefepime': { interp: 'S', zone: 19 },
        'Ciprofloxacin': { interp: 'S', zone: 24 },
        'Colistin': { interp: 'S', zone: 18 },
        'Gentamicin': { interp: 'I', zone: 15 },
        'Imipenem': { interp: 'S', zone: 24 },
        'Meropenem': { interp: 'S', zone: 25 },
        'Piperacillin-Tazobactam': { interp: 'S', zone: 23 },
        'Trimethoprim-Sulfamethoxazole': { interp: 'R', zone: 8 },
        'Ampicillin': { interp: 'R', zone: 6 },
      };
      setData(prev => ({
        ...prev,
        specimen: 'Wound Swab / Sputum',
        gramStain: 'Gram-negative bacilli (GNB), abundant pus cells',
        colonyCount: 'Heavy growth (+++)',
        organism: 'Pseudomonas aeruginosa',
        antibiogram: prev.antibiogram.map(a => ({
          ...a,
          interpretation: list[a.antibiotic]?.interp || '-',
          zoneMm: list[a.antibiotic]?.zone,
        })),
        notes: ''
      }));
      toast.success('تم تطبيق نموذج عزل الزائفة الزنجارية (Pseudomonas)');
    }
  };

  const handleSetAllSensitive = () => {
    setData(prev => ({
      ...prev,
      antibiogram: prev.antibiogram.map(a => ({ ...a, interpretation: 'S' }))
    }));
    toast.info('تم تعيين كافة المضادات كـ حساس (Sensitive)');
  };

  const handleClearAllAntibiogram = () => {
    setData(prev => ({
      ...prev,
      antibiogram: prev.antibiogram.map(a => ({ ...a, interpretation: '-', zoneMm: undefined }))
    }));
    toast.info('تم تفريغ مصفوفة المضادات');
  };

  const hasGrowthText = Boolean(data.organism.trim() || data.colonyCount.trim());
  const isAbnormal =
    hasGrowthText &&
    !data.organism.toLowerCase().includes('no bacterial growth') &&
    !data.colonyCount.toLowerCase().includes('no growth') &&
    !data.organism.toLowerCase().includes('sterile');

  const filteredAntibiotics = useMemo(() => {
    return data.antibiogram.map((item, originalIndex) => ({ item, originalIndex })).filter(({ item }) => {
      if (antibioticSearch.trim()) {
        const q = antibioticSearch.toLowerCase();
        const diskStr = (item.diskContent || '').toLowerCase();
        if (!item.antibiotic.toLowerCase().includes(q) && !diskStr.includes(q)) return false;
      }
      if (antibioticFilter === 'GRAM_NEG') return item.category === 'gram_negative' || item.category === 'broad_spectrum';
      if (antibioticFilter === 'GRAM_POS') return item.category === 'gram_positive' || item.category === 'broad_spectrum';
      if (antibioticFilter === 'ANTIFUNGAL') return item.category === 'antifungal';
      if (antibioticFilter === 'CUSTOM_ONLY') return Boolean(item.isCustom);
      if (antibioticFilter === 'ACTIVE_ONLY') return item.interpretation !== '-';
      return true;
    });
  }, [data.antibiogram, antibioticFilter, antibioticSearch]);

  const activeAntibioticsCount = data.antibiogram.filter(a => a.interpretation !== '-').length;
  const customAntibioticsCount = data.antibiogram.filter(a => a.isCustom).length;

  if (!isOpen) return null;

  const handleSave = async () => {
    try {
      setSaving(true);
      const serialized = serializeMicrobiology(data);
      await onSave(serialized, isAbnormal);
      toast.success('تم حفظ تقرير المزرعة والحساسية بنجاح!');
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'فشل حفظ النتائج');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
        background: 'rgba(15, 23, 42, 0.75)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      dir="rtl"
    >
      <div
        style={{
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
          color: 'var(--text-main)',
        }}
      >
        {/* ========================================================
            1. TOP CLINICAL HEADER BAR (Identical to Urine & Stool)
           ======================================================== */}
        <div
          dir="ltr"
          style={{
            padding: '12px 18px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'var(--bg-card-subtle)',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          {/* Patient Info */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '10px',
                background: 'rgba(15, 118, 110, 0.15)',
                color: 'var(--accent-teal)',
                border: '1px solid var(--accent-teal)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Bug size={20} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-main)' }}>
                  {sample?.patient?.name || sample?.patientName || 'Patient'}
                </span>
                <span
                  style={{
                    fontSize: '11px',
                    background: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    border: '1px solid var(--border-color)',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    fontWeight: 700,
                  }}
                >
                  Sample #{sample?.sampleNumber || sample?.id || ''}
                </span>
                {isAbnormal ? (
                  <span
                    style={{
                      fontSize: '11px',
                      background: '#fee2e2',
                      color: '#b91c1c',
                      border: '1px solid #f87171',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontWeight: 800,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <AlertTriangle size={12} /> عزل بكتيري موجب
                  </span>
                ) : (
                  <span
                    style={{
                      fontSize: '11px',
                      background: '#dcfce7',
                      color: '#15803d',
                      border: '1px solid #86efac',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontWeight: 800,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <Check size={12} /> عينة عقيمة (No Growth)
                  </span>
                )}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
                Microbiology & Antibiogram Workstation • فحص المزرعة والحساسية
              </div>
            </div>
          </div>

          {/* Quick Presets (1-Click) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>
              نماذج جاهزة:
            </span>

            <button
              type="button"
              onClick={() => applyPreset('STERILE')}
              style={{
                fontSize: '11.5px',
                padding: '5px 10px',
                borderRadius: '6px',
                fontWeight: 800,
                cursor: 'pointer',
                border: '1px solid #10b981',
                background: '#ecfdf5',
                color: '#047857',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <Sparkles size={13} />
              عقيمة (Sterile)
            </button>

            <button
              type="button"
              onClick={() => applyPreset('ECOLI')}
              style={{
                fontSize: '11.5px',
                padding: '5px 10px',
                borderRadius: '6px',
                fontWeight: 800,
                cursor: 'pointer',
                border: '1px solid #f59e0b',
                background: '#fffbeb',
                color: '#b45309',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <ShieldAlert size={13} />
              عزل E. coli
            </button>

            <button
              type="button"
              onClick={() => applyPreset('MRSA')}
              style={{
                fontSize: '11.5px',
                padding: '5px 10px',
                borderRadius: '6px',
                fontWeight: 800,
                cursor: 'pointer',
                border: '1px solid #ef4444',
                background: '#fef2f2',
                color: '#b91c1c',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              عزل MRSA
            </button>

            <button
              type="button"
              onClick={() => applyPreset('PSEUDOMONAS')}
              style={{
                fontSize: '11.5px',
                padding: '5px 10px',
                borderRadius: '6px',
                fontWeight: 800,
                cursor: 'pointer',
                border: '1px solid #8b5cf6',
                background: '#f5f3ff',
                color: '#6d28d9',
              }}
            >
              Pseudomonas
            </button>

            <button
              type="button"
              onClick={() => applyPreset('RESET')}
              title="إعادة ضبط الفورمة"
              style={{
                fontSize: '11px',
                padding: '5px 8px',
                borderRadius: '6px',
                cursor: 'pointer',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                color: 'var(--text-muted)',
              }}
            >
              <RotateCcw size={13} />
            </button>

            <button
              type="button"
              onClick={onClose}
              style={{
                background: 'var(--bg-input)',
                border: '1px solid var(--border-color)',
                color: 'var(--text-muted)',
                borderRadius: '6px',
                padding: '5px 8px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* ========================================================
            2. MODAL BODY (Interactive Workspace & Pill Selectors)
           ======================================================== */}
        <div style={{ padding: '16px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '16px' }}>

          {/* Section 1: Isolation & Specimen Card */}
          <div
            style={{
              background: 'var(--bg-card-subtle)',
              border: '1px solid var(--border-color)',
              borderRadius: '12px',
              padding: '14px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
              <FlaskConical size={16} color="var(--accent-teal)" />
              <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>
                1. بيانات العينة والعزل البكتيري (Specimen & Bacterial Isolation):
              </strong>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px' }}>
              {/* Specimen */}
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '4px' }}>
                  نوع ومصدر العينة (Specimen):
                </label>
                <input
                  type="text"
                  value={data.specimen}
                  onChange={e => setData({ ...data, specimen: e.target.value })}
                  style={{
                    width: '100%',
                    height: '32px',
                    padding: '0 8px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 700,
                    marginBottom: '6px',
                    boxSizing: 'border-box',
                  }}
                  placeholder="Clean Catch Urine, Wound..."
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                  {SPECIMEN_PILLS.slice(0, 5).map(pill => (
                    <button
                      key={pill}
                      type="button"
                      onClick={() => setData({ ...data, specimen: pill })}
                      style={{
                        fontSize: '10px',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        border: data.specimen === pill ? '1px solid var(--accent-teal)' : '1px solid var(--border-color)',
                        background: data.specimen === pill ? 'rgba(15, 118, 110, 0.15)' : 'var(--bg-input)',
                        color: data.specimen === pill ? 'var(--accent-teal)' : 'var(--text-muted)',
                        cursor: 'pointer',
                        fontWeight: 600,
                      }}
                    >
                      {pill}
                    </button>
                  ))}
                </div>
              </div>

              {/* Gram Stain */}
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '4px' }}>
                  صبغة غرام والمجهر (Gram Stain):
                </label>
                <input
                  type="text"
                  value={data.gramStain}
                  onChange={e => setData({ ...data, gramStain: e.target.value })}
                  style={{
                    width: '100%',
                    height: '32px',
                    padding: '0 8px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 700,
                    marginBottom: '6px',
                    boxSizing: 'border-box',
                  }}
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                  {GRAM_STAIN_PILLS.slice(0, 4).map(pill => (
                    <button
                      key={pill}
                      type="button"
                      onClick={() => setData({ ...data, gramStain: pill })}
                      style={{
                        fontSize: '10px',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        border: data.gramStain === pill ? '1px solid var(--accent-teal)' : '1px solid var(--border-color)',
                        background: data.gramStain === pill ? 'rgba(15, 118, 110, 0.15)' : 'var(--bg-input)',
                        color: data.gramStain === pill ? 'var(--accent-teal)' : 'var(--text-muted)',
                        cursor: 'pointer',
                        fontWeight: 600,
                      }}
                    >
                      {pill}
                    </button>
                  ))}
                </div>
              </div>

              {/* Colony Count */}
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '4px' }}>
                  عدد المستعمرات (Colony Count):
                </label>
                <input
                  type="text"
                  value={data.colonyCount}
                  onChange={e => setData({ ...data, colonyCount: e.target.value })}
                  style={{
                    width: '100%',
                    height: '32px',
                    padding: '0 8px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 700,
                    marginBottom: '6px',
                    boxSizing: 'border-box',
                  }}
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                  {COLONY_COUNT_PILLS.slice(0, 4).map(pill => (
                    <button
                      key={pill}
                      type="button"
                      onClick={() => setData({ ...data, colonyCount: pill })}
                      style={{
                        fontSize: '10px',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        border: data.colonyCount === pill ? '1px solid var(--accent-teal)' : '1px solid var(--border-color)',
                        background: data.colonyCount === pill ? 'rgba(15, 118, 110, 0.15)' : 'var(--bg-input)',
                        color: data.colonyCount === pill ? 'var(--accent-teal)' : 'var(--text-muted)',
                        cursor: 'pointer',
                        fontWeight: 600,
                      }}
                    >
                      {pill}
                    </button>
                  ))}
                </div>
              </div>

              {/* Isolated Organism */}
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '4px' }}>
                  الميكروب المعزول (Isolated Organism):
                </label>
                <input
                  type="text"
                  value={data.organism}
                  onChange={e => setData({ ...data, organism: e.target.value })}
                  style={{
                    width: '100%',
                    height: '32px',
                    padding: '0 8px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-input)',
                    color: isAbnormal ? '#ef4444' : '#10b981',
                    fontSize: '12.5px',
                    fontWeight: 900,
                    marginBottom: '6px',
                    boxSizing: 'border-box',
                  }}
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                  {ORGANISM_PILLS.slice(0, 6).map(pill => (
                    <button
                      key={pill}
                      type="button"
                      onClick={() => setData({ ...data, organism: pill })}
                      style={{
                        fontSize: '10px',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        border: data.organism === pill ? '1px solid var(--accent-teal)' : '1px solid var(--border-color)',
                        background: data.organism === pill ? 'rgba(15, 118, 110, 0.15)' : 'var(--bg-input)',
                        color: data.organism === pill ? 'var(--accent-teal)' : 'var(--text-muted)',
                        cursor: 'pointer',
                        fontWeight: 600,
                      }}
                    >
                      {pill}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Antibiogram Sensitivity Matrix */}
          <div
            style={{
              background: 'var(--bg-card-subtle)',
              border: '1px solid var(--border-color)',
              borderRadius: '12px',
              padding: '14px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderBottom: '1px solid var(--border-color)',
                paddingBottom: '10px',
                marginBottom: '12px',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <Bug size={16} color="var(--accent-teal)" />
                <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>
                  2. مصفوفة حساسية المضادات الحيوية (Antibiogram Matrix):
                </strong>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  ({data.antibiogram.length} مضاد • {activeAntibioticsCount} محدد)
                </span>
              </div>

              {/* Antibiogram Controls */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {/* Add Manual Antibiotic Button */}
                <button
                  type="button"
                  onClick={() => {
                    setShowAddCustomForm(prev => !prev);
                    if (!showAddCustomForm && antibioticSearch.trim()) {
                      setCustomName(antibioticSearch.trim());
                    }
                  }}
                  style={{
                    fontSize: '11px',
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: '1px solid #0f766e',
                    background: showAddCustomForm ? '#0f766e' : 'rgba(15, 118, 110, 0.12)',
                    color: showAddCustomForm ? '#ffffff' : '#0f766e',
                    cursor: 'pointer',
                    fontWeight: 800,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <Plus size={13} />
                  إضافة مضاد يدوي
                </button>

                {/* Search */}
                <div style={{ position: 'relative', width: '160px' }}>
                  <input
                    type="text"
                    value={antibioticSearch}
                    onChange={e => setAntibioticSearch(e.target.value)}
                    placeholder="بحث مضاد..."
                    style={{
                      width: '100%',
                      height: '28px',
                      padding: '0 26px 0 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      background: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '11px',
                      boxSizing: 'border-box',
                    }}
                  />
                  <Search size={12} style={{ position: 'absolute', right: '8px', top: '8px', color: 'var(--text-muted)' }} />
                </div>

                {/* Filter Pills */}
                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                  {(['ALL', 'GRAM_NEG', 'GRAM_POS', 'ANTIFUNGAL', 'CUSTOM_ONLY', 'ACTIVE_ONLY'] as const).map(f => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setAntibioticFilter(f)}
                      style={{
                        fontSize: '10.5px',
                        padding: '3px 8px',
                        borderRadius: '4px',
                        border: antibioticFilter === f ? '1px solid var(--accent-teal)' : '1px solid var(--border-color)',
                        background: antibioticFilter === f ? 'var(--accent-teal)' : 'var(--bg-input)',
                        color: antibioticFilter === f ? '#fff' : 'var(--text-muted)',
                        cursor: 'pointer',
                        fontWeight: 700,
                      }}
                    >
                      {f === 'ALL'
                        ? 'الكل'
                        : f === 'GRAM_NEG'
                          ? 'Gram -ve'
                          : f === 'GRAM_POS'
                            ? 'Gram +ve'
                            : f === 'ANTIFUNGAL'
                              ? 'فطريات'
                              : f === 'CUSTOM_ONLY'
                                ? `المخصّصة${customAntibioticsCount > 0 ? ` (${customAntibioticsCount})` : ''}`
                                : 'المحددة فقط'}
                    </button>
                  ))}
                </div>

                {/* Quick actions */}
                <button
                  type="button"
                  onClick={handleSetAllSensitive}
                  style={{
                    fontSize: '10.5px',
                    padding: '3px 8px',
                    borderRadius: '4px',
                    border: '1px solid #10b981',
                    background: 'rgba(16, 185, 129, 0.1)',
                    color: '#059669',
                    cursor: 'pointer',
                    fontWeight: 700,
                  }}
                >
                  الكل حساس (All S)
                </button>
                <button
                  type="button"
                  onClick={handleClearAllAntibiogram}
                  style={{
                    fontSize: '10.5px',
                    padding: '3px 8px',
                    borderRadius: '4px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    fontWeight: 600,
                  }}
                >
                  تفريغ الكل
                </button>
              </div>
            </div>

            {/* Inline Manual Antibiotic Addition Panel */}
            {showAddCustomForm && (
              <div
                style={{
                  background: 'var(--bg-card)',
                  border: '1.5px dashed var(--accent-teal)',
                  borderRadius: '10px',
                  padding: '12px',
                  marginBottom: '12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 800, color: 'var(--accent-teal)' }}>
                    <BookmarkCheck size={15} />
                    <span>إضافة مضاد حيوي يدوياً إلى القائمة</span>
                  </div>
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: 'var(--text-main)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={saveCustomPermanently}
                      onChange={e => setSaveCustomPermanently(e.target.checked)}
                      style={{ width: '15px', height: '15px', accentColor: '#0f766e', cursor: 'pointer' }}
                    />
                    <span>حفظ دائم في قائمة المختبر (يبقى محفوظاً لكل الفحوصات القادمة)</span>
                  </label>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                    gap: '8px',
                    alignItems: 'end',
                  }}
                >
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '3px' }}>
                      اسم المضاد (Antibiotic Name) *
                    </label>
                    <input
                      type="text"
                      value={customName}
                      onChange={e => setCustomName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddCustomAntibiotic();
                        }
                      }}
                      placeholder="مثال: Ceftolozane-Tazobactam"
                      style={{
                        width: '100%',
                        height: '32px',
                        padding: '0 8px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '12px',
                        fontWeight: 700,
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '3px' }}>
                      تركيز القرص — اختياري (Disk)
                    </label>
                    <input
                      type="text"
                      value={customDisk}
                      onChange={e => setCustomDisk(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddCustomAntibiotic();
                        }
                      }}
                      placeholder="مثال: 30 ug أو اتركه فارغاً"
                      style={{
                        width: '100%',
                        height: '32px',
                        padding: '0 8px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '12px',
                        fontWeight: 600,
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '3px' }}>
                      التصنيف (Category)
                    </label>
                    <select
                      value={customCategory}
                      onChange={e => setCustomCategory(e.target.value as AntibioticCategory)}
                      style={{
                        width: '100%',
                        height: '32px',
                        padding: '0 8px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        boxSizing: 'border-box',
                      }}
                    >
                      <option value="broad_spectrum">واسع الطيف (Broad Spectrum)</option>
                      <option value="gram_negative">سالبة الغرام (Gram -ve)</option>
                      <option value="gram_positive">موجبة الغرام (Gram +ve)</option>
                      <option value="antifungal">مضاد فطريات (Antifungal)</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '3px' }}>
                      النتيجة / القطر (اختياري)
                    </label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input
                        type="number"
                        step="0.5"
                        lang="en"
                        value={customZone}
                        onChange={e => setCustomZone(toEnglishDigits(e.target.value))}
                        placeholder="mm"
                        style={{
                          width: '54px',
                          height: '32px',
                          padding: '0 4px',
                          textAlign: 'center',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          background: 'var(--bg-input)',
                          color: 'var(--text-main)',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          boxSizing: 'border-box',
                        }}
                      />
                      <div style={{ display: 'flex', borderRadius: '6px', overflow: 'hidden', border: '1px solid var(--border-color)', height: '32px' }}>
                        {(['S', 'I', 'R'] as const).map(val => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setCustomInterp(prev => (prev === val ? '-' : val))}
                            style={{
                              padding: '0 10px',
                              fontSize: '11.5px',
                              fontWeight: 900,
                              cursor: 'pointer',
                              border: 'none',
                              borderLeft: val === 'I' ? '1px solid var(--border-color)' : 'none',
                              borderRight: val === 'I' ? '1px solid var(--border-color)' : 'none',
                              background:
                                customInterp === val
                                  ? val === 'S'
                                    ? '#10b981'
                                    : val === 'I'
                                      ? '#f59e0b'
                                      : '#ef4444'
                                  : 'var(--bg-input)',
                              color: customInterp === val ? '#ffffff' : 'var(--text-muted)',
                            }}
                          >
                            {val}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      disabled={savingCustom || !customName.trim()}
                      onClick={() => void handleAddCustomAntibiotic()}
                      style={{
                        flex: 1,
                        height: '32px',
                        padding: '0 12px',
                        borderRadius: '6px',
                        border: 'none',
                        background: !customName.trim() ? 'var(--border-color)' : '#0f766e',
                        color: !customName.trim() ? 'var(--text-muted)' : '#ffffff',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: savingCustom || !customName.trim() ? 'not-allowed' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '4px',
                      }}
                    >
                      <Plus size={14} />
                      <span>{savingCustom ? 'جارٍ الحفظ...' : saveCustomPermanently ? 'إضافة وحفظ' : 'إضافة للعينة'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddCustomForm(false)}
                      style={{
                        height: '32px',
                        padding: '0 10px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-input)',
                        color: 'var(--text-muted)',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      إغلاق
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Antibiotics Matrix Grid */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
                gap: '8px',
                maxHeight: '340px',
                overflowY: 'auto',
                padding: '2px',
              }}
            >
              {filteredAntibiotics.length === 0 ? (
                <div
                  style={{
                    gridColumn: '1 / -1',
                    padding: '18px',
                    textAlign: 'center',
                    borderRadius: '8px',
                    border: '1px dashed var(--border-color)',
                    background: 'var(--bg-input)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)' }}>
                    {antibioticSearch.trim()
                      ? `لا يوجد مضاد مطابق للبحث «${antibioticSearch.trim()}»`
                      : 'لا توجد مضادات مطابقة للفلتر المحدد حالياً'}
                  </span>
                  {antibioticSearch.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomName(antibioticSearch.trim());
                        setSaveCustomPermanently(true);
                        setShowAddCustomForm(true);
                      }}
                      style={{
                        fontSize: '11.5px',
                        padding: '5px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        background: '#0f766e',
                        color: '#ffffff',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                      }}
                    >
                      <Plus size={13} />
                      <span>إضافة «{antibioticSearch.trim()}» كمضاد جديد وحفظه</span>
                    </button>
                  )}
                </div>
              ) : filteredAntibiotics.map(({ item, originalIndex }) => {
                return (
                  <div
                    key={item.antibiotic}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 10px',
                      borderRadius: '8px',
                      background: item.interpretation !== '-' ? 'var(--bg-card)' : 'var(--bg-input)',
                      border: item.interpretation !== '-' ? '1.5px solid var(--accent-teal)' : '1px solid var(--border-color)',
                      transition: 'all 0.15s',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0, paddingLeft: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                        <span
                          title={item.antibiotic}
                          style={{
                            fontSize: '12px',
                            fontWeight: 800,
                            color: 'var(--text-main)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {item.antibiotic}
                        </span>
                        {item.isCustom && (
                          <span
                            style={{
                              fontSize: '9px',
                              padding: '1px 5px',
                              borderRadius: '4px',
                              background: 'rgba(15, 118, 110, 0.14)',
                              color: '#0f766e',
                              fontWeight: 800,
                              flexShrink: 0,
                            }}
                          >
                            مخصّص
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                        {item.diskContent || (item.category === 'antifungal' ? 'Antifungal' : 'Disk')}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {item.isCustom && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveCustomAntibiotic(item.antibiotic)}
                          title="حذف هذا المضاد المخصّص من القائمة المحفوظة"
                          style={{
                            width: '22px',
                            height: '22px',
                            borderRadius: '4px',
                            border: '1px solid rgba(239, 68, 68, 0.35)',
                            background: 'rgba(239, 68, 68, 0.08)',
                            color: '#dc2626',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            padding: 0,
                            flexShrink: 0,
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                      {/* Zone mm */}
                      <input
                        type="number"
                        step="0.5"
                        lang="en"
                        value={item.zoneMm ?? ''}
                        onChange={e => {
                          const cleanZone = toEnglishDigits(e.target.value);
                          const parsedZone = cleanZone ? parseFloat(cleanZone) : NaN;
                          setZone(originalIndex, Number.isFinite(parsedZone) && parsedZone >= 0 ? parsedZone : undefined);
                        }}
                        placeholder="mm"
                        style={{
                          width: '44px',
                          height: '24px',
                          padding: '0 2px',
                          textAlign: 'center',
                          borderRadius: '4px',
                          border: '1px solid var(--border-color)',
                          background: 'var(--bg-input)',
                          color: 'var(--text-main)',
                          fontSize: '11px',
                          fontWeight: 700,
                        }}
                      />

                      {/* S / I / R / - pill group */}
                      <div style={{ display: 'flex', borderRadius: '6px', overflow: 'hidden', border: '1px solid var(--border-color)' }}>
                        <button
                          type="button"
                          onClick={() => setInterpretation(originalIndex, item.interpretation === 'S' ? '-' : 'S')}
                          style={{
                            padding: '3px 8px',
                            fontSize: '11px',
                            fontWeight: 900,
                            cursor: 'pointer',
                            border: 'none',
                            background: item.interpretation === 'S' ? '#10b981' : 'var(--bg-input)',
                            color: item.interpretation === 'S' ? '#ffffff' : 'var(--text-muted)',
                            transition: 'all 0.1s',
                          }}
                          title="حساس (Sensitive)"
                        >
                          S
                        </button>
                        <button
                          type="button"
                          onClick={() => setInterpretation(originalIndex, item.interpretation === 'I' ? '-' : 'I')}
                          style={{
                            padding: '3px 8px',
                            fontSize: '11px',
                            fontWeight: 900,
                            cursor: 'pointer',
                            borderLeft: '1px solid var(--border-color)',
                            borderRight: '1px solid var(--border-color)',
                            borderTop: 'none',
                            borderBottom: 'none',
                            background: item.interpretation === 'I' ? '#f59e0b' : 'var(--bg-input)',
                            color: item.interpretation === 'I' ? '#ffffff' : 'var(--text-muted)',
                            transition: 'all 0.1s',
                          }}
                          title="متوسط (Intermediate)"
                        >
                          I
                        </button>
                        <button
                          type="button"
                          onClick={() => setInterpretation(originalIndex, item.interpretation === 'R' ? '-' : 'R')}
                          style={{
                            padding: '3px 8px',
                            fontSize: '11px',
                            fontWeight: 900,
                            cursor: 'pointer',
                            border: 'none',
                            background: item.interpretation === 'R' ? '#ef4444' : 'var(--bg-input)',
                            color: item.interpretation === 'R' ? '#ffffff' : 'var(--text-muted)',
                            transition: 'all 0.1s',
                          }}
                          title="مقاوم (Resistant)"
                        >
                          R
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section 3: Notes & Clinical Comments */}
          <div
            style={{
              background: 'var(--bg-card-subtle)',
              border: '1px solid var(--border-color)',
              borderRadius: '12px',
              padding: '12px',
            }}
          >
            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '4px' }}>
              3. ملاحظات وتوصيات المختبر (Microbiologist Notes & Comments):
            </label>
            <textarea
              rows={2}
              value={data.notes}
              onChange={e => setData({ ...data, notes: e.target.value })}
              style={{
                width: '100%',
                padding: '6px 8px',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
                marginBottom: '6px',
                boxSizing: 'border-box',
                fontFamily: 'inherit',
              }}
              placeholder="اكتب التوصيات الطبية والملاحظات السريرية هنا..."
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
              {NOTE_PILLS.map(pill => (
                <button
                  key={pill}
                  type="button"
                  onClick={() => setData(prev => ({ ...prev, notes: prev.notes ? `${prev.notes} ${pill}` : pill }))}
                  style={{
                    fontSize: '10.5px',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    fontWeight: 600,
                  }}
                >
                  + {pill}
                </button>
              ))}
            </div>
          </div>

        </div>

        {/* ========================================================
            3. FOOTER (Actions & Status)
           ======================================================== */}
        <div
          dir="ltr"
          style={{
            padding: '12px 18px',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'var(--bg-card-subtle)',
            gap: '12px',
          }}
        >
          {/* Status */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
            <span style={{ color: 'var(--text-muted)' }}>Diagnostic Status:</span>
            <strong style={{ color: isAbnormal ? '#ef4444' : '#10b981' }}>
              {isAbnormal ? 'Positive Isolation (إيجابي)' : 'Sterile / No Growth (عقيم)'}
            </strong>
          </div>

          {/* Action buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '0 16px',
                height: '36px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12.5px',
                fontWeight: 600,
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
                padding: '0 20px',
                height: '36px',
                borderRadius: '8px',
                border: 'none',
                background: '#0f766e',
                color: '#ffffff',
                fontSize: '13px',
                fontWeight: 800,
                cursor: saving ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 8px rgba(15, 118, 110, 0.3)',
              }}
            >
              <Check size={16} />
              <span>{saving ? 'جارٍ الحفظ...' : 'حفظ وإدراج النتيجة'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
