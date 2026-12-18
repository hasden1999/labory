/**
 * cbcDeviceConfig.ts
 * Manages device-specific CBC parameter profiles, custom reference ranges,
 * parameter name customization, sticky field visibility per analyzer,
 * and age/gender-specific demographic reference intervals with customization.
 */

import {
  CbcRangeMode,
  CbcDemographicBracketId,
  CBC_GENERAL_BRACKET,
  CBC_DEMOGRAPHIC_BRACKETS,
  DEFAULT_CBC_DEMOGRAPHIC_MATRIX,
  normalizeCbcRangeMode,
  resolveCbcDemographicBracket,
  getCbcDemographicBracketMeta,
  getCbcParamDemographicRange,
  getPatientCbcDemographicRanges,
} from '@lab-manager/domain';
import { apiRequest } from './api';

export type { CbcRangeMode, CbcDemographicBracketId };
export {
  CBC_GENERAL_BRACKET,
  CBC_DEMOGRAPHIC_BRACKETS,
  DEFAULT_CBC_DEMOGRAPHIC_MATRIX,
  normalizeCbcRangeMode,
  resolveCbcDemographicBracket,
  getCbcDemographicBracketMeta,
  getCbcParamDemographicRange,
  getPatientCbcDemographicRanges,
};

export type CbcDeviceId = 
  | 'SWELAB_3PART' 
  | 'MINDRAY_3PART' 
  | 'MINDRAY_5PART' 
  | 'SYSMEX_3PART'
  | 'CUSTOM_CBC';

export type CbcSectionType = 'LEUKOCYTES' | 'ERYTHROID' | 'PLATELETS';

export interface CbcFieldMeta {
  key: string;
  name: string;             // Display name (e.g. 'WBC', 'RBC', 'HGB')
  label?: string;           // Convenient alias for name
  arabicName: string;       // Arabic name (e.g. 'كريات الدم البيض')
  labelAr?: string;         // Convenient alias for arabicName
  unit: string;             // Unit (e.g. '10^3/uL', 'g/dL', '%')
  refMin?: number;          // Default Normal Low
  refMax?: number;          // Default Normal High
  section: CbcSectionType;
  isResearch?: boolean;     // e.g. Research parameter with asterisk
  category?: '3PART' | '5PART' | 'COMMON';
}

export interface CbcDeviceProfile {
  id: CbcDeviceId;
  name?: string;            // Convenient alias for primary name
  nameAr: string;
  nameEn: string;
  badge: string;
  descriptionAr: string;
  diffType: '3PART' | '5PART';
  is3Part?: boolean;
  defaultActiveFieldKeys?: string[];
  fields: CbcFieldMeta[];
}

export const CBC_DEVICE_PROFILES: Record<CbcDeviceId, CbcDeviceProfile> = {
  SWELAB_3PART: {
    id: 'SWELAB_3PART',
    name: 'سوي لاب (Swelab 3-Part)',
    is3Part: true,
    nameAr: 'جهاز سوي لاب (Swelab / Boule 3-Part)',
    nameEn: 'Swelab Alfa / Lumi 3-Part',
    badge: 'سوي لاب 3-Part',
    descriptionAr: 'قالب مطابق 100% لقصاصة جهاز سوي لاب بتفريق ثلاثي ومنحنيات 450/250/30 fL',
    diffType: '3PART',
    fields: [
      // Leukocytes (3-Part)
      { key: 'wbc', name: 'WBC', arabicName: 'العدد الكلي للبيض', unit: '10^9/l', refMin: 4.0, refMax: 11.0, section: 'LEUKOCYTES', category: 'COMMON' },
      { key: 'graPct', name: 'GRA%', arabicName: 'المحببات (العدلات) %', unit: '%', refMin: 35.0, refMax: 80.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'graAbs', name: 'GRA', arabicName: 'المحببات (مطلق)', unit: '10^9/l', refMin: 1.2, refMax: 8.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'lymPct', name: 'LYM%', arabicName: 'اللمفاويات %', unit: '%', refMin: 15.0, refMax: 50.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'lymAbs', name: 'LYM', arabicName: 'اللمفاويات (مطلق)', unit: '10^9/l', refMin: 0.9, refMax: 5.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'midPct', name: 'MID%', arabicName: 'الخلايا المتوسطة %', unit: '%', refMin: 2.0, refMax: 15.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'midAbs', name: 'MID', arabicName: 'الخلايا المتوسطة (مطلق)', unit: '10^9/l', refMin: 0.1, refMax: 1.5, section: 'LEUKOCYTES', category: '3PART' },

      // Erythroid
      { key: 'rbc', name: 'RBC', arabicName: 'عدد كريات الحمر', unit: '10^12/l', refMin: 4.0, refMax: 6.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hgb', name: 'HGB', arabicName: 'الهيموغلوبين', unit: 'g/dl', refMin: 11.0, refMax: 17.5, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hct', name: 'HCT', arabicName: 'حجم الخلايا المكدسة', unit: '%', refMin: 35.0, refMax: 50.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mcv', name: 'MCV', arabicName: 'الحجم الكروي الوسطي', unit: 'fl', refMin: 76.0, refMax: 96.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mch', name: 'MCH', arabicName: 'هيموغلوبين الكرية الوسطي', unit: 'pg', refMin: 27.0, refMax: 34.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mchc', name: 'MCHC', arabicName: 'تركيز هيموغلوبين الكرية', unit: 'g/dl', refMin: 30.0, refMax: 37.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'rdw', name: 'RDW%', arabicName: 'تباين حجم الحمر %', unit: '%', refMin: 11.0, refMax: 16.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'rdwSd', name: 'RDWa', arabicName: 'تباين حجم الحمر (مطلق)', unit: 'fl', refMin: 35.0, refMax: 56.0, section: 'ERYTHROID', category: 'COMMON', isResearch: true },

      // Platelets
      { key: 'plt', name: 'PLT', arabicName: 'العدد الكلي للصفيحات', unit: '10^9/l', refMin: 140, refMax: 450, section: 'PLATELETS', category: 'COMMON' },
      { key: 'mpv', name: 'MPV', arabicName: 'الحجم الوسطي للصفيحات', unit: 'fl', refMin: 6.5, refMax: 11.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'pdw', name: 'PDW%', arabicName: 'تباين توزيع الصفيحات', unit: '%', refMin: 10.0, refMax: 18.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'pdwSd', name: 'PDWa', arabicName: 'تباين توزيع الصفيحات المطلق', unit: 'fl', refMin: 8.0, refMax: 17.0, section: 'PLATELETS', category: 'COMMON', isResearch: true },
      { key: 'pct', name: 'PCT', arabicName: 'كتلة الصفيحات', unit: '%', refMin: 0.15, refMax: 0.50, section: 'PLATELETS', category: 'COMMON' },
      { key: 'plcr', name: 'P-LCR', arabicName: 'نسبة الصفيحات الكبيرة', unit: '%', refMin: 10.0, refMax: 45.0, section: 'PLATELETS', category: 'COMMON', isResearch: true },
      { key: 'plcc', name: 'P-LCC', arabicName: 'عدد الصفيحات الكبيرة', unit: '10^9/l', refMin: 20, refMax: 100, section: 'PLATELETS', category: 'COMMON', isResearch: true },
    ]
  },

  MINDRAY_3PART: {
    id: 'MINDRAY_3PART',
    name: 'ميندراي (Mindray 3-Part)',
    is3Part: true,
    nameAr: 'جهاز ميندراي ثلاثي الفئات (Mindray BC-3000 / BC-20s)',
    nameEn: 'Mindray BC-Series 3-Part',
    badge: 'ميندراي 3-Part',
    descriptionAr: 'قالب أجهزة ميندراي ثلاثية الفئات مع عمود التنبيه Flag (H/L) والمنحنيات',
    diffType: '3PART',
    fields: [
      // Leukocytes
      { key: 'wbc', name: 'WBC', arabicName: 'العدد الكلي للبيض', unit: '10^9/L', refMin: 4.0, refMax: 10.0, section: 'LEUKOCYTES', category: 'COMMON' },
      { key: 'lymAbs', name: 'Lymph#', arabicName: 'اللمفاويات (مطلق)', unit: '10^9/L', refMin: 0.8, refMax: 4.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'midAbs', name: 'Mid#', arabicName: 'الخلايا المتوسطة (مطلق)', unit: '10^9/L', refMin: 0.1, refMax: 1.5, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'graAbs', name: 'Gran#', arabicName: 'المحببات (مطلق)', unit: '10^9/L', refMin: 2.0, refMax: 7.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'lymPct', name: 'Lymph%', arabicName: 'اللمفاويات %', unit: '%', refMin: 20.0, refMax: 40.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'midPct', name: 'Mid%', arabicName: 'الخلايا المتوسطة %', unit: '%', refMin: 3.0, refMax: 15.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'graPct', name: 'Gran%', arabicName: 'المحببات %', unit: '%', refMin: 50.0, refMax: 70.0, section: 'LEUKOCYTES', category: '3PART' },

      // Erythroid
      { key: 'rbc', name: 'RBC', arabicName: 'عدد كريات الحمر', unit: '10^12/L', refMin: 3.50, refMax: 5.50, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hgb', name: 'HGB', arabicName: 'الهيموغلوبين', unit: 'g/dL', refMin: 11.0, refMax: 16.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hct', name: 'HCT', arabicName: 'حجم الخلايا المكدسة', unit: '%', refMin: 36.0, refMax: 50.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mcv', name: 'MCV', arabicName: 'الحجم الكروي الوسطي', unit: 'fL', refMin: 80.0, refMax: 100.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mch', name: 'MCH', arabicName: 'هيموغلوبين الكرية الوسطي', unit: 'pg', refMin: 27.0, refMax: 34.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mchc', name: 'MCHC', arabicName: 'تركيز هيموغلوبين الكرية', unit: 'g/dL', refMin: 32.0, refMax: 36.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'rdw', name: 'RDW-CV', arabicName: 'تباين حجم الحمر CV', unit: '%', refMin: 11.0, refMax: 16.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'rdwSd', name: 'RDW-SD', arabicName: 'تباين حجم الحمر SD', unit: 'fL', refMin: 35.0, refMax: 56.0, section: 'ERYTHROID', category: 'COMMON' },

      // Platelets
      { key: 'plt', name: 'PLT', arabicName: 'العدد الكلي للصفيحات', unit: '10^9/L', refMin: 100, refMax: 300, section: 'PLATELETS', category: 'COMMON' },
      { key: 'mpv', name: 'MPV', arabicName: 'الحجم الوسطي للصفيحات', unit: 'fL', refMin: 6.5, refMax: 12.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'pdw', name: 'PDW', arabicName: 'تباين توزيع الصفيحات', unit: 'fL', refMin: 9.0, refMax: 17.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'pct', name: 'PCT', arabicName: 'كتلة الصفيحات', unit: '%', refMin: 0.108, refMax: 0.282, section: 'PLATELETS', category: 'COMMON' },
      { key: 'plcr', name: 'P-LCR', arabicName: 'نسبة الصفيحات الكبيرة', unit: '%', refMin: 11.0, refMax: 45.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'plcc', name: 'P-LCC', arabicName: 'عدد الصفيحات الكبيرة', unit: '10^9/L', refMin: 30, refMax: 90, section: 'PLATELETS', category: 'COMMON' },
    ]
  },

  MINDRAY_5PART: {
    id: 'MINDRAY_5PART',
    name: 'ميندراي (Mindray 5-Part)',
    is3Part: false,
    nameAr: 'جهاز ميندراي خماسي الفئات (Mindray BC-5000 / BC-5150)',
    nameEn: 'Mindray BC 5-Part & Laser Scattergram',
    badge: 'ميندراي 5-Part',
    descriptionAr: 'تفريق خماسي كامل مع مخطط التشتت الليزري DIFF Scattergram والمنحنيات',
    diffType: '5PART',
    fields: [
      // Leukocytes (5-Part)
      { key: 'wbc', name: 'WBC', arabicName: 'العدد الكلي للبيض', unit: '10^9/L', refMin: 4.0, refMax: 10.0, section: 'LEUKOCYTES', category: 'COMMON' },
      { key: 'neutrophilsAbs', name: 'Neu#', arabicName: 'العدلات (مطلق)', unit: '10^9/L', refMin: 2.0, refMax: 7.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'lymphocytesAbs', name: 'Lym#', arabicName: 'اللمفاويات (مطلق)', unit: '10^9/L', refMin: 0.8, refMax: 4.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'monocytesAbs', name: 'Mon#', arabicName: 'الوحيدات (مطلق)', unit: '10^9/L', refMin: 0.12, refMax: 1.2, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'eosinophilsAbs', name: 'Eos#', arabicName: 'الحمضات (مطلق)', unit: '10^9/L', refMin: 0.02, refMax: 0.5, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'basophilsAbs', name: 'Bas#', arabicName: 'القاعديات (مطلق)', unit: '10^9/L', refMin: 0.0, refMax: 0.1, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'neutrophils', name: 'Neu%', arabicName: 'العدلات %', unit: '%', refMin: 40.0, refMax: 75.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'lymphocytes', name: 'Lym%', arabicName: 'اللمفاويات %', unit: '%', refMin: 20.0, refMax: 45.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'monocytes', name: 'Mon%', arabicName: 'الوحيدات %', unit: '%', refMin: 2.0, refMax: 10.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'eosinophils', name: 'Eos%', arabicName: 'الحمضات %', unit: '%', refMin: 0.5, refMax: 6.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'basophils', name: 'Bas%', arabicName: 'القاعديات %', unit: '%', refMin: 0.0, refMax: 1.0, section: 'LEUKOCYTES', category: '5PART' },

      // Erythroid
      { key: 'rbc', name: 'RBC', arabicName: 'عدد كريات الحمر', unit: '10^12/L', refMin: 3.50, refMax: 5.50, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hgb', name: 'HGB', arabicName: 'الهيموغلوبين', unit: 'g/dL', refMin: 11.0, refMax: 16.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hct', name: 'HCT', arabicName: 'حجم الخلايا المكدسة', unit: '%', refMin: 36.0, refMax: 50.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mcv', name: 'MCV', arabicName: 'الحجم الكروي الوسطي', unit: 'fL', refMin: 80.0, refMax: 100.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mch', name: 'MCH', arabicName: 'هيموغلوبين الكرية الوسطي', unit: 'pg', refMin: 27.0, refMax: 34.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mchc', name: 'MCHC', arabicName: 'تركيز هيموغلوبين الكرية', unit: 'g/dL', refMin: 32.0, refMax: 36.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'rdw', name: 'RDW-CV', arabicName: 'تباين حجم الحمر CV', unit: '%', refMin: 11.0, refMax: 16.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'rdwSd', name: 'RDW-SD', arabicName: 'تباين حجم الحمر SD', unit: 'fL', refMin: 35.0, refMax: 56.0, section: 'ERYTHROID', category: 'COMMON' },

      // Platelets
      { key: 'plt', name: 'PLT', arabicName: 'العدد الكلي للصفيحات', unit: '10^9/L', refMin: 100, refMax: 300, section: 'PLATELETS', category: 'COMMON' },
      { key: 'mpv', name: 'MPV', arabicName: 'الحجم الوسطي للصفيحات', unit: 'fL', refMin: 6.5, refMax: 12.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'pdw', name: 'PDW', arabicName: 'تباين توزيع الصفيحات', unit: 'fL', refMin: 9.0, refMax: 17.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'pct', name: 'PCT', arabicName: 'كتلة الصفيحات', unit: '%', refMin: 0.108, refMax: 0.282, section: 'PLATELETS', category: 'COMMON' },
      { key: 'plcr', name: 'P-LCR', arabicName: 'نسبة الصفيحات الكبيرة', unit: '%', refMin: 11.0, refMax: 45.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'plcc', name: 'P-LCC', arabicName: 'عدد الصفيحات الكبيرة', unit: '10^9/L', refMin: 30, refMax: 90, section: 'PLATELETS', category: 'COMMON' },
    ]
  },

  SYSMEX_3PART: {
    id: 'SYSMEX_3PART',
    name: 'سيسمكس (Sysmex 3-Part)',
    is3Part: true,
    nameAr: 'جهاز سيسمكس (Sysmex XP-300 / KX-21N)',
    nameEn: 'Sysmex Automated Hematology',
    badge: 'سيسمكس 3-Part',
    descriptionAr: 'قالب أجهزة سيسمكس اليابانية مع تسلسل ومعاملات XP-300 الرسمية',
    diffType: '3PART',
    fields: [
      // Leukocytes
      { key: 'wbc', name: 'WBC', arabicName: 'العدد الكلي للبيض', unit: '10^3/uL', refMin: 4.0, refMax: 10.0, section: 'LEUKOCYTES', category: 'COMMON' },
      { key: 'lymPct', name: 'W-SCR (LYM%)', arabicName: 'الخلايا الصغيرة (اللمفاوية) %', unit: '%', refMin: 15.0, refMax: 45.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'midPct', name: 'W-MCR (MXD%)', arabicName: 'الخلايا المتوسطة %', unit: '%', refMin: 2.0, refMax: 13.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'graPct', name: 'W-LCR (NEUT%)', arabicName: 'الخلايا الكبيرة (العدلات) %', unit: '%', refMin: 40.0, refMax: 75.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'lymAbs', name: 'W-SCC (LYM#)', arabicName: 'اللمفاويات (مطلق)', unit: '10^3/uL', refMin: 1.0, refMax: 3.5, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'midAbs', name: 'W-MCC (MXD#)', arabicName: 'الخلايا المتوسطة (مطلق)', unit: '10^3/uL', refMin: 0.1, refMax: 1.0, section: 'LEUKOCYTES', category: '3PART' },
      { key: 'graAbs', name: 'W-LCC (NEUT#)', arabicName: 'العدلات (مطلق)', unit: '10^3/uL', refMin: 1.5, refMax: 7.0, section: 'LEUKOCYTES', category: '3PART' },

      // Erythroid
      { key: 'rbc', name: 'RBC', arabicName: 'عدد كريات الحمر', unit: '10^6/uL', refMin: 3.8, refMax: 5.8, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hgb', name: 'HGB', arabicName: 'الهيموغلوبين', unit: 'g/dL', refMin: 11.5, refMax: 17.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hct', name: 'HCT', arabicName: 'حجم الخلايا المكدسة', unit: '%', refMin: 35.0, refMax: 50.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mcv', name: 'MCV', arabicName: 'الحجم الكروي الوسطي', unit: 'fL', refMin: 80.0, refMax: 98.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mch', name: 'MCH', arabicName: 'هيموغلوبين الكرية الوسطي', unit: 'pg', refMin: 27.0, refMax: 33.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mchc', name: 'MCHC', arabicName: 'تركيز هيموغلوبين الكرية', unit: 'g/dL', refMin: 32.0, refMax: 36.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'rdw', name: 'RDW-CV', arabicName: 'تباين حجم الحمر CV', unit: '%', refMin: 11.5, refMax: 14.5, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'rdwSd', name: 'RDW-SD', arabicName: 'تباين حجم الحمر SD', unit: 'fL', refMin: 37.0, refMax: 54.0, section: 'ERYTHROID', category: 'COMMON' },

      // Platelets
      { key: 'plt', name: 'PLT', arabicName: 'العدد الكلي للصفيحات', unit: '10^3/uL', refMin: 150, refMax: 450, section: 'PLATELETS', category: 'COMMON' },
      { key: 'mpv', name: 'MPV', arabicName: 'الحجم الوسطي للصفيحات', unit: 'fL', refMin: 7.0, refMax: 11.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'pdw', name: 'PDW', arabicName: 'تباين توزيع الصفيحات', unit: 'fL', refMin: 9.0, refMax: 17.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'plcr', name: 'P-LCR', arabicName: 'نسبة الصفيحات الكبيرة', unit: '%', refMin: 13.0, refMax: 43.0, section: 'PLATELETS', category: 'COMMON' },
    ]
  },

  CUSTOM_CBC: {
    id: 'CUSTOM_CBC',
    name: 'يدوي مخصص (Custom CBC)',
    is3Part: false,
    nameAr: 'فورمة فحص دم يدوية مخصصة (Custom Manual Profile)',
    nameEn: 'Custom Hematology Profile',
    badge: 'يدوي مخصص',
    descriptionAr: 'فورمة مفتوحة قابلة لتخصيص كافة الحقول والمديات بما يناسب أي جهاز آخر',
    diffType: '5PART',
    fields: [
      { key: 'wbc', name: 'WBC', arabicName: 'العدد الكلي للبيض', unit: '10^3/uL', refMin: 4.0, refMax: 11.0, section: 'LEUKOCYTES', category: 'COMMON' },
      { key: 'neutrophils', name: 'NEUT%', arabicName: 'العدلات %', unit: '%', refMin: 40.0, refMax: 75.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'lymphocytes', name: 'LYM%', arabicName: 'اللمفاويات %', unit: '%', refMin: 20.0, refMax: 45.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'monocytes', name: 'MONO%', arabicName: 'الوحيدات %', unit: '%', refMin: 2.0, refMax: 10.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'eosinophils', name: 'EOS%', arabicName: 'الحمضات %', unit: '%', refMin: 1.0, refMax: 6.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'basophils', name: 'BASO%', arabicName: 'القاعديات %', unit: '%', refMin: 0.0, refMax: 2.0, section: 'LEUKOCYTES', category: '5PART' },
      { key: 'rbc', name: 'RBC', arabicName: 'عدد كريات الحمر', unit: '10^6/uL', refMin: 4.2, refMax: 5.8, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hgb', name: 'HGB', arabicName: 'الهيموغلوبين', unit: 'g/dL', refMin: 12.0, refMax: 17.5, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'hct', name: 'HCT', arabicName: 'حجم الخلايا المكدسة', unit: '%', refMin: 36.0, refMax: 52.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mcv', name: 'MCV', arabicName: 'الحجم الكروي الوسطي', unit: 'fL', refMin: 80.0, refMax: 100.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mch', name: 'MCH', arabicName: 'هيموغلوبين الكرية الوسطي', unit: 'pg', refMin: 27.0, refMax: 34.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'mchc', name: 'MCHC', arabicName: 'تركيز هيموغلوبين الكرية', unit: 'g/dL', refMin: 32.0, refMax: 36.0, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'rdw', name: 'RDW-CV', arabicName: 'تباين حجم الحمر CV', unit: '%', refMin: 11.5, refMax: 14.5, section: 'ERYTHROID', category: 'COMMON' },
      { key: 'plt', name: 'PLT', arabicName: 'العدد الكلي للصفيحات', unit: '10^3/uL', refMin: 150, refMax: 450, section: 'PLATELETS', category: 'COMMON' },
      { key: 'mpv', name: 'MPV', arabicName: 'الحجم الوسطي للصفيحات', unit: 'fL', refMin: 7.4, refMax: 11.0, section: 'PLATELETS', category: 'COMMON' },
      { key: 'pct', name: 'PCT', arabicName: 'كتلة الصفيحات', unit: '%', refMin: 0.15, refMax: 0.35, section: 'PLATELETS', category: 'COMMON' },
      { key: 'pdw', name: 'PDW', arabicName: 'تباين توزيع الصفيحات', unit: '%', refMin: 9.0, refMax: 17.0, section: 'PLATELETS', category: 'COMMON' },
    ]
  }
};

export const CBC_DEVICE_IDS: CbcDeviceId[] = [
  'SWELAB_3PART',
  'MINDRAY_3PART',
  'MINDRAY_5PART',
  'SYSMEX_3PART',
  'CUSTOM_CBC',
];

export const CBC_STORAGE_KEYS = {
  LAST_DEVICE: 'labryo_cbc_last_device',
  CUSTOM_RANGES_PREFIX: 'labryo_cbc_custom_profile_',
  ACTIVE_FIELDS_PREFIX: 'labryo_cbc_active_fields_',
  DEMOGRAPHIC_MATRIX: 'labryo_cbc_demographic_matrix',
  RANGE_MODE: 'labryo_cbc_range_mode',
  LEGACY_BACKUP_V1: 'labryo_cbc_legacy_backup_v1',
  MIGRATED_MARKER_V1: 'labryo_cbc_migrated_v1',
} as const;

const STORAGE_KEYS = CBC_STORAGE_KEYS;

export interface CbcMigrationMeta {
  status: 'MIGRATED' | 'SKIPPED';
  migratedAt: string;
  sourceWorkstation: string;
  schemaVersion: 1;
}

export interface CbcPersistedConfig {
  lastDevice?: CbcDeviceId;
  customProfilesByDevice?: Record<string, Record<string, Partial<CbcFieldMeta>>>;
  activeFieldsByDevice?: Record<string, string[]>;
  _migrationV1?: CbcMigrationMeta;
}

export interface CbcLegacyLocalSnapshot {
  capturedAt: string;
  hasCustomData: boolean;
  lastDevice?: CbcDeviceId;
  rangeMode?: CbcRangeMode;
  demographicMatrix?: Record<string, Record<string, { min?: number; max?: number }>>;
  customProfilesByDevice: Record<string, Record<string, Partial<CbcFieldMeta>>>;
  activeFieldsByDevice: Record<string, string[]>;
  customParamCount: number;
  customizedDeviceIds: CbcDeviceId[];
}

export interface CbcHydrationResult {
  rangeMode: CbcRangeMode;
  matrix: Record<string, Record<string, { min?: number; max?: number }>>;
  lastDevice: CbcDeviceId;
  cbcConfig?: CbcPersistedConfig;
  serverAuthoritative: boolean;
  needsManualMigrationPrompt: boolean;
  localBackupArchive: CbcLegacyLocalSnapshot | null;
}

export type CbcMigrationAttemptResult =
  | {
      status: 'migrated';
      serverSettings: Record<string, any>;
    }
  | {
      status: 'conflict';
      message: string;
      serverCbcConfig?: CbcPersistedConfig;
      serverSettingsRevision: number;
    };

function isPlainRecord(val: unknown): val is Record<string, any> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function hasNonEmptyKeys(val: unknown): boolean {
  return isPlainRecord(val) && Object.keys(val).length > 0;
}

function getCurrentWorkstationLabel(): string {
  if (typeof window === 'undefined') return 'server';
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
    return 'local-desktop';
  }
  try {
    const wsId = localStorage.getItem('labryo_workstation_id');
    if (wsId && wsId.trim()) return wsId.trim();
  } catch {}
  return `lan-${host}`;
}

export function isServerCbcAuthoritative(settings: Record<string, any> | null | undefined): boolean {
  if (!settings || typeof settings !== 'object') return false;
  if (typeof settings.cbcRangeMode === 'string' && settings.cbcRangeMode.trim().length > 0) {
    return true;
  }
  if (hasNonEmptyKeys(settings.cbcDemographicMatrix)) {
    return true;
  }
  if (isPlainRecord(settings.cbcConfig)) {
    const cfg = settings.cbcConfig as CbcPersistedConfig;
    if (
      Boolean(cfg._migrationV1) ||
      Boolean(cfg.lastDevice) ||
      hasNonEmptyKeys(cfg.customProfilesByDevice) ||
      hasNonEmptyKeys(cfg.activeFieldsByDevice)
    ) {
      return true;
    }
  }
  return false;
}

export function readLocalCbcSnapshot(): CbcLegacyLocalSnapshot {
  const empty: CbcLegacyLocalSnapshot = {
    capturedAt: new Date().toISOString(),
    hasCustomData: false,
    customProfilesByDevice: {},
    activeFieldsByDevice: {},
    customParamCount: 0,
    customizedDeviceIds: [],
  };
  if (typeof window === 'undefined') return empty;

  try {
    const rawMode = localStorage.getItem(STORAGE_KEYS.RANGE_MODE);
    const rangeMode = rawMode ? normalizeCbcRangeMode(rawMode) : undefined;
    const rawDev = localStorage.getItem(STORAGE_KEYS.LAST_DEVICE) as CbcDeviceId | null;
    const lastDevice = rawDev && CBC_DEVICE_PROFILES[rawDev] ? rawDev : undefined;

    let demographicMatrix: Record<string, Record<string, { min?: number; max?: number }>> | undefined;
    const rawMatrix = localStorage.getItem(STORAGE_KEYS.DEMOGRAPHIC_MATRIX);
    if (rawMatrix) {
      const parsed = JSON.parse(rawMatrix);
      if (hasNonEmptyKeys(parsed)) {
        demographicMatrix = parsed;
      }
    }

    const customProfilesByDevice: Record<string, Record<string, Partial<CbcFieldMeta>>> = {};
    const activeFieldsByDevice: Record<string, string[]> = {};
    const customizedDevices = new Set<CbcDeviceId>();
    let customParamCount = 0;

    if (demographicMatrix) {
      for (const bracketObj of Object.values(demographicMatrix)) {
        if (isPlainRecord(bracketObj)) {
          customParamCount += Object.keys(bracketObj).length;
        }
      }
    }

    for (const devId of CBC_DEVICE_IDS) {
      const rawCustom = localStorage.getItem(`${STORAGE_KEYS.CUSTOM_RANGES_PREFIX}${devId}`);
      if (rawCustom) {
        try {
          const parsedCustom = JSON.parse(rawCustom);
          if (hasNonEmptyKeys(parsedCustom)) {
            customProfilesByDevice[devId] = parsedCustom;
            customizedDevices.add(devId);
            customParamCount += Object.keys(parsedCustom).length;
          }
        } catch {}
      }

      const rawActive = localStorage.getItem(`${STORAGE_KEYS.ACTIVE_FIELDS_PREFIX}${devId}`);
      if (rawActive) {
        try {
          const parsedActive = JSON.parse(rawActive);
          if (Array.isArray(parsedActive) && parsedActive.length > 0) {
            const defaultKeys = CBC_DEVICE_PROFILES[devId].fields.map((f) => f.key);
            const differsFromDefault =
              parsedActive.length !== defaultKeys.length ||
              parsedActive.some((k: string, idx: number) => k !== defaultKeys[idx]);
            if (differsFromDefault) {
              activeFieldsByDevice[devId] = parsedActive;
              customizedDevices.add(devId);
            }
          }
        } catch {}
      }
    }

    const hasCustomData = Boolean(
      (rangeMode && rangeMode !== 'DEMOGRAPHIC') ||
        (lastDevice && lastDevice !== 'SWELAB_3PART') ||
        Boolean(demographicMatrix) ||
        Object.keys(customProfilesByDevice).length > 0 ||
        Object.keys(activeFieldsByDevice).length > 0
    );

    return {
      capturedAt: new Date().toISOString(),
      hasCustomData,
      lastDevice,
      rangeMode,
      demographicMatrix,
      customProfilesByDevice,
      activeFieldsByDevice,
      customParamCount,
      customizedDeviceIds: Array.from(customizedDevices),
    };
  } catch {
    return empty;
  }
}

export function getPendingLegacyCbcBackup(): CbcLegacyLocalSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LEGACY_BACKUP_V1);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.hasCustomData) {
      return parsed as CbcLegacyLocalSnapshot;
    }
  } catch {}
  return null;
}

export function clearPendingLegacyCbcBackup(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEYS.LEGACY_BACKUP_V1);
    localStorage.setItem(STORAGE_KEYS.MIGRATED_MARKER_V1, `acked:${Date.now()}`);
  } catch {}
}

function stableJson(val: unknown): string {
  try {
    return JSON.stringify(val ?? null);
  } catch {
    return '';
  }
}

function localSnapshotDiffersFromServer(
  local: CbcLegacyLocalSnapshot,
  settings: Record<string, any>
): boolean {
  const srvMode = typeof settings.cbcRangeMode === 'string'
    ? normalizeCbcRangeMode(settings.cbcRangeMode)
    : 'DEMOGRAPHIC';
  if (local.rangeMode && local.rangeMode !== srvMode) return true;

  const srvMatrix = isPlainRecord(settings.cbcDemographicMatrix) ? settings.cbcDemographicMatrix : {};
  if (local.demographicMatrix && stableJson(local.demographicMatrix) !== stableJson(srvMatrix)) {
    return true;
  }

  const srvCfg = isPlainRecord(settings.cbcConfig) ? (settings.cbcConfig as CbcPersistedConfig) : {};
  if (local.lastDevice && srvCfg.lastDevice && local.lastDevice !== srvCfg.lastDevice) {
    return true;
  }
  if (
    Object.keys(local.customProfilesByDevice).length > 0 &&
    stableJson(local.customProfilesByDevice) !== stableJson(srvCfg.customProfilesByDevice || {})
  ) {
    return true;
  }
  if (
    Object.keys(local.activeFieldsByDevice).length > 0 &&
    stableJson(local.activeFieldsByDevice) !== stableJson(srvCfg.activeFieldsByDevice || {})
  ) {
    return true;
  }
  return false;
}

function patchCbcSettingsOnServer(payload: Record<string, any>): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  return apiRequest<Record<string, any>>('/settings', 'PATCH', payload);
}

/**
 * Hydrates CBC device preferences, custom profiles, active fields, range mode,
 * and demographic matrix from authoritative SQLite server settings into localStorage.
 *
 * - When SQLite has authoritative CBC config: mirrors ALL 5 device slots cleanly,
 *   explicitly removing stale `localStorage` keys deleted/reset on another workstation,
 *   while preserving any differing pre-migration local config into `labryo_cbc_legacy_backup_v1`
 *   so nothing is silently lost.
 * - When SQLite is empty (fresh upgrade from pre-v2.5.2): NEVER auto-uploads silently;
 *   signals `needsManualMigrationPrompt` when local custom data exists.
 */
export function hydrateCbcConfigFromServer(
  settings: Record<string, any> | null | undefined
): CbcHydrationResult {
  const serverAuthoritative = isServerCbcAuthoritative(settings);
  const rawCbcConfig =
    isPlainRecord(settings?.cbcConfig) ? (settings!.cbcConfig as CbcPersistedConfig) : undefined;

  if (!serverAuthoritative) {
    const localSnap = readLocalCbcSnapshot();
    const alreadyDismissed =
      typeof window !== 'undefined' &&
      Boolean(localStorage.getItem(STORAGE_KEYS.MIGRATED_MARKER_V1));
    return {
      rangeMode: getSavedCbcRangeMode(),
      matrix: getSavedCbcDemographicMatrix(),
      lastDevice: getLastSelectedCbcDevice(),
      cbcConfig: rawCbcConfig,
      serverAuthoritative: false,
      needsManualMigrationPrompt: localSnap.hasCustomData && !alreadyDismissed,
      localBackupArchive: getPendingLegacyCbcBackup(),
    };
  }

  const rangeMode =
    typeof settings?.cbcRangeMode === 'string'
      ? normalizeCbcRangeMode(settings.cbcRangeMode)
      : 'DEMOGRAPHIC';
  const matrix = isPlainRecord(settings?.cbcDemographicMatrix)
    ? (settings!.cbcDemographicMatrix as Record<string, Record<string, { min?: number; max?: number }>>)
    : {};

  let localBackupArchive: CbcLegacyLocalSnapshot | null = getPendingLegacyCbcBackup();

  if (typeof window !== 'undefined') {
    try {
      // Non-destructive archive if workstation holds pre-migration differing local CBC config
      const migratedMarker = localStorage.getItem(STORAGE_KEYS.MIGRATED_MARKER_V1);
      if (!migratedMarker && !localBackupArchive) {
        const localSnap = readLocalCbcSnapshot();
        if (localSnap.hasCustomData && localSnapshotDiffersFromServer(localSnap, settings || {})) {
          localStorage.setItem(STORAGE_KEYS.LEGACY_BACKUP_V1, JSON.stringify(localSnap));
          localBackupArchive = localSnap;
        }
      }

      // 1. Mirror rangeMode & demographicMatrix from SQLite SoT
      localStorage.setItem(STORAGE_KEYS.RANGE_MODE, rangeMode);
      if (hasNonEmptyKeys(matrix)) {
        localStorage.setItem(STORAGE_KEYS.DEMOGRAPHIC_MATRIX, JSON.stringify(matrix));
      } else {
        localStorage.removeItem(STORAGE_KEYS.DEMOGRAPHIC_MATRIX);
      }

      // 2. Mirror lastDevice from SQLite SoT
      if (rawCbcConfig?.lastDevice && CBC_DEVICE_PROFILES[rawCbcConfig.lastDevice]) {
        localStorage.setItem(STORAGE_KEYS.LAST_DEVICE, rawCbcConfig.lastDevice);
      } else {
        localStorage.removeItem(STORAGE_KEYS.LAST_DEVICE);
      }

      // 3. Mirror ALL 5 devices cleanly — delete localStorage keys absent on server (fixes cross-PC reset bug)
      const serverCustomProfiles = isPlainRecord(rawCbcConfig?.customProfilesByDevice)
        ? rawCbcConfig!.customProfilesByDevice!
        : {};
      const serverActiveFields = isPlainRecord(rawCbcConfig?.activeFieldsByDevice)
        ? rawCbcConfig!.activeFieldsByDevice!
        : {};

      for (const devId of CBC_DEVICE_IDS) {
        const customMap = serverCustomProfiles[devId];
        if (hasNonEmptyKeys(customMap)) {
          localStorage.setItem(`${STORAGE_KEYS.CUSTOM_RANGES_PREFIX}${devId}`, JSON.stringify(customMap));
        } else {
          localStorage.removeItem(`${STORAGE_KEYS.CUSTOM_RANGES_PREFIX}${devId}`);
        }

        const activeKeys = serverActiveFields[devId];
        if (Array.isArray(activeKeys) && activeKeys.length > 0) {
          localStorage.setItem(`${STORAGE_KEYS.ACTIVE_FIELDS_PREFIX}${devId}`, JSON.stringify(activeKeys));
        } else {
          localStorage.removeItem(`${STORAGE_KEYS.ACTIVE_FIELDS_PREFIX}${devId}`);
        }
      }

      if (!localBackupArchive && !migratedMarker) {
        localStorage.setItem(
          STORAGE_KEYS.MIGRATED_MARKER_V1,
          `synced:${Number(settings?.settingsRevision || 0)}`
        );
      }
    } catch {
      // Ignore storage quota / private-mode errors
    }
  }

  return {
    rangeMode,
    matrix,
    lastDevice:
      rawCbcConfig?.lastDevice && CBC_DEVICE_PROFILES[rawCbcConfig.lastDevice]
        ? rawCbcConfig.lastDevice
        : 'SWELAB_3PART',
    cbcConfig: rawCbcConfig,
    serverAuthoritative: true,
    needsManualMigrationPrompt: false,
    localBackupArchive,
  };
}

/**
 * Conflict-safe one-time migration of a workstation's local CBC config into SQLite.
 * Uses optimistic concurrency (`expectedSettingsRevision`) so two PCs migrating simultaneously
 * never silently clobber each other; the second PC receives `status: 'conflict'` (HTTP 409)
 * with the current server config to let the operator explicitly choose.
 */
export async function migrateLocalCbcConfigToServer(
  expectedSettingsRevision: number | null,
  options?: {
    force?: boolean;
    workstationLabel?: string;
    snapshot?: CbcLegacyLocalSnapshot;
  }
): Promise<CbcMigrationAttemptResult> {
  const snap = options?.snapshot || readLocalCbcSnapshot();
  const payload: Record<string, any> = {
    cbcRangeMode: snap.rangeMode || 'DEMOGRAPHIC',
    cbcDemographicMatrix: snap.demographicMatrix || {},
    cbcConfig: {
      lastDevice: snap.lastDevice || 'SWELAB_3PART',
      customProfilesByDevice: snap.customProfilesByDevice || {},
      activeFieldsByDevice: snap.activeFieldsByDevice || {},
      _migrationV1: {
        status: 'MIGRATED',
        migratedAt: new Date().toISOString(),
        sourceWorkstation: options?.workstationLabel || getCurrentWorkstationLabel(),
        schemaVersion: 1,
      } satisfies CbcMigrationMeta,
    },
  };

  if (!options?.force && typeof expectedSettingsRevision === 'number' && Number.isFinite(expectedSettingsRevision)) {
    payload.expectedSettingsRevision = expectedSettingsRevision;
  }

  try {
    const serverSettings = await apiRequest<Record<string, any>>('/settings', 'PATCH', payload);
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(STORAGE_KEYS.LEGACY_BACKUP_V1);
        localStorage.setItem(
          STORAGE_KEYS.MIGRATED_MARKER_V1,
          `migrated:${Number(serverSettings?.settingsRevision || 0)}`
        );
      } catch {}
    }
    hydrateCbcConfigFromServer(serverSettings);
    return { status: 'migrated', serverSettings: serverSettings || {} };
  } catch (err: any) {
    if (err?.status === 409 || err?.error === 'CBC_MIGRATION_CONFLICT') {
      return {
        status: 'conflict',
        message: err?.message || 'تم ترحيل إعدادات CBC مسبقاً من جهاز آخر.',
        serverCbcConfig: err?.serverCbcConfig,
        serverSettingsRevision: Number(err?.serverSettingsRevision ?? 0),
      };
    }
    throw err;
  }
}

export async function dismissLocalCbcMigrationOnServer(
  expectedSettingsRevision?: number | null
): Promise<Record<string, any> | null> {
  const payload: Record<string, any> = {
    cbcRangeMode: 'DEMOGRAPHIC',
    cbcDemographicMatrix: {},
    cbcConfig: {
      _migrationV1: {
        status: 'SKIPPED',
        migratedAt: new Date().toISOString(),
        sourceWorkstation: getCurrentWorkstationLabel(),
        schemaVersion: 1,
      } satisfies CbcMigrationMeta,
    },
  };
  if (typeof expectedSettingsRevision === 'number' && Number.isFinite(expectedSettingsRevision)) {
    payload.expectedSettingsRevision = expectedSettingsRevision;
  }
  const serverSettings = await apiRequest<Record<string, any>>('/settings', 'PATCH', payload);
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEYS.LEGACY_BACKUP_V1);
      localStorage.setItem(
        STORAGE_KEYS.MIGRATED_MARKER_V1,
        `skipped:${Number(serverSettings?.settingsRevision || 0)}`
      );
    } catch {}
  }
  hydrateCbcConfigFromServer(serverSettings);
  return serverSettings;
}

/**
 * Retrieves the persisted CBC reference range mode ('DEMOGRAPHIC' | 'GENERAL') from LocalStorage.
 */
export function getSavedCbcRangeMode(): CbcRangeMode {
  if (typeof window === 'undefined') return 'DEMOGRAPHIC';
  try {
    return normalizeCbcRangeMode(localStorage.getItem(STORAGE_KEYS.RANGE_MODE));
  } catch {
    return 'DEMOGRAPHIC';
  }
}

/**
 * Persists the CBC range mode ('DEMOGRAPHIC' | 'GENERAL') to SQLite server settings and LocalStorage cache.
 */
export async function saveCbcRangeMode(mode: CbcRangeMode): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return null;
  const normalized = normalizeCbcRangeMode(mode);
  const res = await patchCbcSettingsOnServer({ cbcRangeMode: normalized });
  try {
    localStorage.setItem(STORAGE_KEYS.RANGE_MODE, normalized);
  } catch {}
  return res;
}

/**
 * Retrieves user-customized demographic ranges matrix from LocalStorage.
 */
export function getSavedCbcDemographicMatrix(): Record<string, Record<string, { min?: number; max?: number }>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DEMOGRAPHIC_MATRIX);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Atomically persists both the customized ranges matrix and the active range mode
 * to central SQLite settings and LocalStorage cache in a single request.
 */
export async function saveCbcRangeConfig(
  matrix: Record<string, Record<string, { min?: number; max?: number }>>,
  rangeMode: CbcRangeMode
): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return null;
  const normalized = normalizeCbcRangeMode(rangeMode);
  const res = await patchCbcSettingsOnServer({ cbcDemographicMatrix: matrix, cbcRangeMode: normalized });
  try {
    localStorage.setItem(STORAGE_KEYS.DEMOGRAPHIC_MATRIX, JSON.stringify(matrix));
    localStorage.setItem(STORAGE_KEYS.RANGE_MODE, normalized);
  } catch {}
  return res;
}

/**
 * Atomically saves range mode, demographic matrix, AND device parameter label/unit overrides
 * in ONE single `PATCH /api/settings` request (eliminating two-request races and silent failures).
 */
export async function saveCbcCustomizerAtomically(params: {
  matrix: Record<string, Record<string, { min?: number; max?: number }>>;
  rangeMode: CbcRangeMode;
  deviceId: CbcDeviceId;
  customMap: Record<string, Partial<CbcFieldMeta>>;
}): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return null;
  const normalized = normalizeCbcRangeMode(params.rangeMode);
  const res = await patchCbcSettingsOnServer({
    cbcDemographicMatrix: params.matrix,
    cbcRangeMode: normalized,
    cbcConfig: {
      customProfilesByDevice: {
        [params.deviceId]: params.customMap,
      },
    },
  });
  try {
    localStorage.setItem(STORAGE_KEYS.DEMOGRAPHIC_MATRIX, JSON.stringify(params.matrix));
    localStorage.setItem(STORAGE_KEYS.RANGE_MODE, normalized);
    localStorage.setItem(`${STORAGE_KEYS.CUSTOM_RANGES_PREFIX}${params.deviceId}`, JSON.stringify(params.customMap));
  } catch {}
  return res;
}

/**
 * Hydrates the latest CBC range configuration (mode + custom matrix + full device config) from central /api/settings
 * so LAN workstations and printed reports stay synchronized.
 */
export async function fetchCbcRangeConfigFromServer(): Promise<{
  rangeMode: CbcRangeMode;
  matrix: Record<string, Record<string, { min?: number; max?: number }>>;
  lastDevice: CbcDeviceId;
  cbcConfig?: CbcPersistedConfig;
  serverAuthoritative: boolean;
  needsManualMigrationPrompt: boolean;
  localBackupArchive: CbcLegacyLocalSnapshot | null;
  settingsRevision: number;
  rawSettings: Record<string, any>;
} | null> {
  if (typeof window === 'undefined') return null;
  try {
    const settings = await apiRequest<Record<string, any>>('/settings', 'GET', undefined, {
      forceRevalidate: true,
    });
    if (!settings || typeof settings !== 'object') return null;
    const hydrated = hydrateCbcConfigFromServer(settings);
    return {
      ...hydrated,
      settingsRevision: Number(settings.settingsRevision || 0),
      rawSettings: settings,
    };
  } catch {
    return null;
  }
}

/**
 * Persists customized demographic ranges matrix to central server settings and LocalStorage cache.
 */
export async function saveCbcDemographicMatrix(
  matrix: Record<string, Record<string, { min?: number; max?: number }>>
): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return null;
  const res = await patchCbcSettingsOnServer({ cbcDemographicMatrix: matrix });
  try {
    localStorage.setItem(STORAGE_KEYS.DEMOGRAPHIC_MATRIX, JSON.stringify(matrix));
  } catch {}
  return res;
}

/**
 * Resets customized demographic ranges matrix (or a specific demographic bracket).
 */
export async function resetCbcDemographicMatrix(
  bracketId?: CbcDemographicBracketId
): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return null;
  if (!bracketId) {
    const res = await patchCbcSettingsOnServer({ cbcDemographicMatrix: {}, cbcRangeMode: 'DEMOGRAPHIC' });
    try {
      localStorage.removeItem(STORAGE_KEYS.DEMOGRAPHIC_MATRIX);
      localStorage.setItem(STORAGE_KEYS.RANGE_MODE, 'DEMOGRAPHIC');
    } catch {}
    return res;
  }
  const current = getSavedCbcDemographicMatrix();
  delete current[bracketId];
  return saveCbcDemographicMatrix(current);
}

/**
 * Returns device CBC fields with reference ranges dynamically resolved for a specific patient's
 * demographic bracket, or universal GENERAL ranges when rangeMode === 'GENERAL'.
 */
export function getPatientDeviceCbcFields(
  deviceId: CbcDeviceId,
  patient?: any,
  customMatrix?: Record<string, Record<string, { min?: number; max?: number }>>,
  rangeMode?: CbcRangeMode
): CbcFieldMeta[] {
  const baseFields = getDeviceCbcFields(deviceId);
  const matrix = customMatrix || getSavedCbcDemographicMatrix();
  const mode = rangeMode ?? getSavedCbcRangeMode();
  const bracketId = resolveCbcDemographicBracket(patient, mode);

  return baseFields.map((f) => {
    const range = getCbcParamDemographicRange(bracketId, f.key, matrix);
    if (range && (range.min !== undefined || range.max !== undefined)) {
      return {
        ...f,
        refMin: range.min !== undefined ? range.min : f.refMin,
        refMax: range.max !== undefined ? range.max : f.refMax,
      };
    }
    return f;
  });
}

/**
 * Loads the active device profile with user customizations applied from LocalStorage.
 */
export function getDeviceCbcFields(deviceId: CbcDeviceId): CbcFieldMeta[] {
  const baseProfile = CBC_DEVICE_PROFILES[deviceId] || CBC_DEVICE_PROFILES.SWELAB_3PART;
  const mappedBase = baseProfile.fields.map((f) => ({
    ...f,
    label: f.label || f.name,
    labelAr: f.labelAr || f.arabicName,
  }));
  if (typeof window === 'undefined') return mappedBase;

  try {
    const rawCustom = localStorage.getItem(`${STORAGE_KEYS.CUSTOM_RANGES_PREFIX}${deviceId}`);
    if (!rawCustom) return mappedBase;

    const customMap: Record<string, Partial<CbcFieldMeta>> = JSON.parse(rawCustom);
    return mappedBase.map((f) => {
      const override = customMap[f.key];
      if (!override) return f;
      const finalName = override.name || override.label || f.name;
      const finalAr = override.arabicName || override.labelAr || f.arabicName;
      return {
        ...f,
        name: finalName,
        label: finalName,
        arabicName: finalAr,
        labelAr: finalAr,
        unit: override.unit !== undefined ? override.unit : f.unit,
        refMin: typeof override.refMin === 'number' ? override.refMin : f.refMin,
        refMax: typeof override.refMax === 'number' ? override.refMax : f.refMax,
      };
    });
  } catch (err) {
    console.error('Failed to load custom CBC device fields from localStorage:', err);
    return mappedBase;
  }
}

/**
 * Saves customized parameter labels, units, and normal ranges for a device
 * to SQLite Settings.extendedJson.cbcConfig and LocalStorage cache.
 */
export async function saveDeviceCbcCustomizations(
  deviceId: CbcDeviceId,
  customMap: Record<string, Partial<CbcFieldMeta>>
): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return null;
  const res = await patchCbcSettingsOnServer({
    cbcConfig: {
      customProfilesByDevice: {
        [deviceId]: customMap,
      },
    },
  });
  try {
    localStorage.setItem(`${STORAGE_KEYS.CUSTOM_RANGES_PREFIX}${deviceId}`, JSON.stringify(customMap));
  } catch {}
  return res;
}

/**
 * Resets a device profile to its factory defaults (in SQLite and LocalStorage).
 */
export async function resetDeviceCbcCustomizations(
  deviceId: CbcDeviceId
): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return null;
  const res = await patchCbcSettingsOnServer({
    cbcConfig: {
      customProfilesByDevice: {
        [deviceId]: null,
      },
    },
  });
  try {
    localStorage.removeItem(`${STORAGE_KEYS.CUSTOM_RANGES_PREFIX}${deviceId}`);
  } catch {}
  return res;
}

/**
 * Retrieves the persisted list of active/visible field keys for this device.
 * If user hasn't customized it yet, returns all field keys of this device.
 */
export function getActiveCbcFieldKeys(deviceId: CbcDeviceId): string[] {
  const allFields = getDeviceCbcFields(deviceId);
  const defaultKeys = allFields.map((f) => f.key);
  if (typeof window === 'undefined') return defaultKeys;

  try {
    const raw = localStorage.getItem(`${STORAGE_KEYS.ACTIVE_FIELDS_PREFIX}${deviceId}`);
    if (!raw) return defaultKeys;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      // Filter out any stale keys that no longer exist
      const validSet = new Set(defaultKeys);
      const filtered = parsed.filter((k: string) => validSet.has(k));
      return filtered.length > 0 ? filtered : defaultKeys;
    }
    return defaultKeys;
  } catch {
    return defaultKeys;
  }
}

/**
 * Persists the user's active/visible field keys for this device
 * to SQLite Settings.extendedJson.cbcConfig and LocalStorage cache.
 */
export async function saveActiveCbcFieldKeys(
  deviceId: CbcDeviceId,
  keys: string[]
): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return null;
  const res = await patchCbcSettingsOnServer({
    cbcConfig: {
      activeFieldsByDevice: {
        [deviceId]: keys,
      },
    },
  });
  try {
    localStorage.setItem(`${STORAGE_KEYS.ACTIVE_FIELDS_PREFIX}${deviceId}`, JSON.stringify(keys));
  } catch {}
  return res;
}

/**
 * Gets the last selected CBC device ID.
 */
export function getLastSelectedCbcDevice(): CbcDeviceId {
  if (typeof window === 'undefined') return 'SWELAB_3PART';
  try {
    const dev = localStorage.getItem(STORAGE_KEYS.LAST_DEVICE) as CbcDeviceId;
    if (dev && CBC_DEVICE_PROFILES[dev]) return dev;
    return 'SWELAB_3PART';
  } catch {
    return 'SWELAB_3PART';
  }
}

/**
 * Saves the last selected CBC device ID to SQLite Settings.extendedJson.cbcConfig and LocalStorage cache.
 */
const DEVICE_TO_CBC_LAYOUT_MAP: Partial<Record<CbcDeviceId, string>> = {
  SWELAB_3PART: 'SWELAB_3PART',
  MINDRAY_3PART: 'MINDRAY_3PART',
  MINDRAY_5PART: 'MINDRAY_5PART',
  SYSMEX_3PART: 'SYSMEX_3PART',
};

export async function saveLastSelectedCbcDevice(
  deviceId: CbcDeviceId,
  options?: { preserveUnifiedLayout?: boolean }
): Promise<Record<string, any> | null> {
  if (typeof window === 'undefined') return null;
  const syncedLayout = options?.preserveUnifiedLayout ? undefined : DEVICE_TO_CBC_LAYOUT_MAP[deviceId];
  const res = await patchCbcSettingsOnServer({
    cbcConfig: {
      lastDevice: deviceId,
    },
    ...(syncedLayout ? { cbcLayoutTemplate: syncedLayout } : {}),
  });
  try {
    localStorage.setItem(STORAGE_KEYS.LAST_DEVICE, deviceId);
  } catch {}
  return res;
}
