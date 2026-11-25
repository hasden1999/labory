'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import { type LabSupervisor, hasConfiguredSupervisor } from '../lib/supervisors';

export type { LabSupervisor };

export interface LabProfile {
  labName: string;
  labSubtitle: string;
  doctorName: string;
  doctorTitle: string;
  supervisors?: LabSupervisor[];
  labLicense: string;
  whatsappNumber: string;
  whatsappAutoSendEnabled?: boolean;
  autoUpdateEnabled?: boolean;
  authMode?: 'SINGLE_USER' | 'MULTI_USER';
  currency: string;
  address: string;
  phone: string;
  reportHeader: string;
  reportFooter?: string;
  reportTemplate: 'AZURE_WAVE' | 'EMERALD_WAVE' | 'INDIGO_WAVE' | 'ROYAL_CLASSIC' | 'CLINICAL_FRAME' | 'EXECUTIVE_LUXURY' | 'COMPACT_GRID' | 'MONOCHROME_LASER' | 'CBC_DIAGNOSTIC' | 'MULTI_SECTION' | 'MINIMAL_CLEAN' | 'CLASSIC' | 'MODERN' | 'EXECUTIVE' | 'COMPACT' | 'SPECIALIZED' | 'BLACK_WHITE' | 'BLANK_WHITE' | 'PREPRINTED' | string;
  headerHeightScale?: number;
  headerPaddingY?: number;
  headerMode?: 'DIGITAL' | 'PREPRINTED';
  customLetterheadUrl?: string;
  useLetterheadBackground?: boolean;
  letterheadMode?: 'PREPRINTED' | 'DIGITAL_BACKGROUND';
  topMarginMm?: number;
  bottomMarginMm?: number;
  leftMarginMm?: number;
  rightMarginMm?: number;
  primaryColor?: string;
  enableQrCode?: boolean;
  qrCodePosition?: 'HEADER' | 'FOOTER';
  qrCodeMode?: 'OFFLINE_CARD' | 'WHATSAPP_LINK' | 'VERIFY_URL';
  showBarcode?: boolean;
  barcodePosition?: 'HEADER' | 'PATIENT_BOX' | 'FOOTER';
  accreditationBadge?: string;
  logoPath?: string;
  logoUrl?: string;
  isConfigured: boolean;
  serverBaseUrl?: string;
  detectedLanIp?: string;
  detectedPort?: number;
  detectedLanUrl?: string;

  // Sheet Elements & Watermark Customization
  showLabName?: boolean;
  labNameFontSize?: number;
  labNameColor?: string;
  labNameAlignment?: 'RIGHT' | 'CENTER' | 'LEFT';
  labNameStyle?: 'DEFAULT' | 'BOLD' | 'MODERN_BADGE' | 'ELEGANT_BORDER';
  showLabSubtitle?: boolean;
  showContactInfo?: boolean;
  showDoctorInfo?: boolean;
  showPatientBox?: boolean;
  showReportBorder?: boolean;
  showFooter?: boolean;
  showFooterSignature?: boolean;
  enableWatermark?: boolean;
  watermarkType?: 'TEXT' | 'IMAGE';
  watermarkText?: string;
  watermarkImage?: string;
  watermarkOpacity?: number;
  watermarkAngle?: number;
  watermarkSize?: number;
  watermarkColor?: string;
  fontFamily?: 'Tajawal' | 'Cairo' | 'IBM Plex Sans Arabic' | 'Almarai' | 'System';
  fontSize?: 'SMALL' | 'MEDIUM' | 'LARGE';
  installedVersion?: string;

  // Milestone: Two-Tab Form Design System (Visual Styling & Columns Layout)
  formBgColor?: string;
  headerBgColor?: string;
  headerTextColor?: string;
  textColor?: string;
  borderColor?: string;
  reportTitleFontSize?: number;
  testNameFontSize?: number;
  resultValueFontSize?: number;
  unitFontSize?: number;
  refRangeFontSize?: number;
  specialFormFontSize?: number;
  print_special_form_font_size?: number;
  patientNameFontSize?: number;
  patientInfoFontSize?: number;
  testNameFontWeight?: 'normal' | 'bold';
  resultValueFontWeight?: 'normal' | 'bold';
  tableColumns?: FormTableColumn[];
  groupByCategory?: boolean;
  groupingStyle?: 'category' | 'specialty';
  logoWidthMm?: number | null;
  logoAlign?: 'left' | 'center' | 'right' | null;
  logoOffsetXMm?: number | null;
  logoOffsetYMm?: number | null;
  tableRowBorders?: boolean;
  tableZebraStriping?: boolean;
  tableRowSpacing?: 'COMPACT' | 'COMFORTABLE' | 'RELAXED';
  printRangeScope?: 'ALL' | 'APPLICABLE_ONLY';
  showPreviousResults?: boolean;
  paperSize?: 'A4' | 'A5';

  // Flexible Clinical Design Architecture (Indian Diagnostic Standard & Emblems)
  labEmblem?: 'microscope' | 'tubes' | 'dna' | 'badge' | 'blood' | 'none';
  emblemPlacement?: 'header_corner' | 'with_logo' | 'watermark' | 'both';
  secondaryColor?: string;
  showRangeBar?: boolean;
  patientLayout?: 'grid' | 'cards' | 'compact' | 'classic_box';
  headerStyle?: 'dual_wing' | 'gradient_banner' | 'minimal_pure' | 'regal_box' | 'compact_strip' | 'gold_frame' | 'smart_digital' | 'accredited_badge' | 'bauhaus_grid' | 'aurora_wave' | 'executive_dark' | 'vertical_accent' | 'glass_capsule' | 'default' | string;
  tableStyle?: 'zebra' | 'grid' | 'clean_lines' | 'compact';
}

export interface FormTableColumn {
  id: 'testName' | 'result' | 'previous' | 'unit' | 'refRange' | 'notes' | 'method';
  label: string;
  visible: boolean;
  align: 'left' | 'center' | 'right';
}

export const DEFAULT_TABLE_COLUMNS: FormTableColumn[] = [
  { id: 'testName', label: 'INVESTIGATION (اسم التحليل)', visible: true, align: 'left' },
  { id: 'result', label: 'RESULT (النتيجة)', visible: true, align: 'left' },
  { id: 'previous', label: 'PREVIOUS (النتيجة السابقة)', visible: true, align: 'left' },
  { id: 'unit', label: 'UNIT (الوحدة)', visible: true, align: 'left' },
  { id: 'refRange', label: 'REFERENCE RANGE (المعدل الطبيعي)', visible: true, align: 'left' },
  { id: 'method', label: 'METHOD (طريقة الفحص والتقنية)', visible: false, align: 'left' },
  { id: 'notes', label: 'NOTES (الملاحظات السريرية)', visible: false, align: 'left' },
];

const DEFAULT_LAB_PROFILE: LabProfile = {
  labName: '',
  labSubtitle: '',
  doctorName: '',
  doctorTitle: 'استشاري التحليلات المرضية والمخبرية',
  supervisors: [],
  labLicense: '',
  whatsappNumber: '',
  whatsappAutoSendEnabled: false,
  autoUpdateEnabled: true,
  authMode: 'SINGLE_USER',
  currency: 'د.ع',
  address: '',
  phone: '',
  reportHeader: '',
  reportFooter: 'هذا التقرير تم إخراجه وتدقيقه إلكترونياً، ويعتبر معتمداً رسمياً ومطابقاً لمواصفات الجودة المخبرية.',
  reportTemplate: 'CLASSIC',
  headerMode: 'DIGITAL',
  customLetterheadUrl: '',
  useLetterheadBackground: false,
  letterheadMode: 'DIGITAL_BACKGROUND',
  topMarginMm: 15,
  bottomMarginMm: 15,
  leftMarginMm: 12,
  rightMarginMm: 12,
  headerPaddingY: 12,
  primaryColor: '#0284c7',
  enableQrCode: true,
  qrCodePosition: 'HEADER',
  qrCodeMode: 'OFFLINE_CARD',
  showBarcode: true,
  barcodePosition: 'HEADER',
  accreditationBadge: 'ISO 15189 Certified Lab',
  isConfigured: false,
  serverBaseUrl: '',
  fontFamily: 'Tajawal',
  fontSize: 'MEDIUM',
  showLabName: true,
  labNameFontSize: 22,
  labNameColor: '#0284c7',
  labNameAlignment: 'RIGHT',
  labNameStyle: 'DEFAULT',
  showLabSubtitle: true,
  showContactInfo: true,
  showDoctorInfo: true,
  showPatientBox: true,
  showReportBorder: true,
  showFooter: true,
  showFooterSignature: true,
  enableWatermark: false,
  watermarkType: 'TEXT',
  watermarkImage: '',
  watermarkText: '',
  watermarkOpacity: 0.08,
  watermarkAngle: -30,
  watermarkSize: 46,
  watermarkColor: '#0f172a',
  logoUrl: '',

  // Form Design Defaults
  formBgColor: '#ffffff',
  headerBgColor: '#0284c7',
  headerTextColor: '#ffffff',
  textColor: '#0f172a',
  borderColor: '#e2e8f0',
  reportTitleFontSize: 20,
  testNameFontSize: 12,
  resultValueFontSize: 12,
  unitFontSize: 11,
  refRangeFontSize: 11,
  testNameFontWeight: 'bold',
  resultValueFontWeight: 'normal',
  tableColumns: DEFAULT_TABLE_COLUMNS,
  groupByCategory: false,
  tableRowBorders: true,
  tableZebraStriping: false,
  tableRowSpacing: 'COMFORTABLE',
  showPreviousResults: true,
  paperSize: 'A4',

  // Flexible Clinical Defaults
  labEmblem: 'microscope',
  emblemPlacement: 'header_corner',
  secondaryColor: '#0077b6',
  showRangeBar: false,
  patientLayout: 'grid',
  headerStyle: 'default',
  tableStyle: 'clean_lines',
};

interface LabContextType {
  labProfile: LabProfile;
  isServerSynced: boolean;
  updateLabProfile: (profile: Partial<LabProfile>, syncRemote?: boolean) => Promise<void>;
  showSetupModal: boolean;
  setShowSetupModal: (show: boolean) => void;
  openSetupWizard: () => void;
  dismissSetupWizard: () => Promise<void>;
}

const MAX_LOCALSTORAGE_IMAGE_LENGTH = 64 * 1024;

function sanitizePlaceholderLicense(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s || s.toUpperCase() === 'MOH-IQ-2026-8842' || s.toUpperCase() === 'MOH-2026') {
    return '';
  }
  return s;
}

function stripLargeImagesForLocalStorage(profile: LabProfile): LabProfile {
  const copy: LabProfile = { ...profile };
  if (typeof copy.logoUrl === 'string' && copy.logoUrl.length > MAX_LOCALSTORAGE_IMAGE_LENGTH) {
    copy.logoUrl = '';
  }
  if (typeof copy.watermarkImage === 'string' && copy.watermarkImage.length > MAX_LOCALSTORAGE_IMAGE_LENGTH) {
    copy.watermarkImage = '';
  }
  if (typeof copy.customLetterheadUrl === 'string' && copy.customLetterheadUrl.length > MAX_LOCALSTORAGE_IMAGE_LENGTH) {
    copy.customLetterheadUrl = '';
  }
  return copy;
}

function areValuesDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!areValuesDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
    const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i++) {
      const key = keysA[i];
      if (!areValuesDeepEqual(objA[key], objB[key])) return false;
    }
    return true;
  }
  return false;
}

function normalizeAuthMode(val: unknown, fallback: 'SINGLE_USER' | 'MULTI_USER' = 'SINGLE_USER'): 'SINGLE_USER' | 'MULTI_USER' {
  if (val === 'MULTI_USER') return 'MULTI_USER';
  if (val === 'SINGLE_USER') return 'SINGLE_USER';
  return fallback;
}

function saveProfileToLocalStorageSafe(profile: LabProfile) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('lab_profile_settings', JSON.stringify(stripLargeImagesForLocalStorage(profile)));
  } catch (e) {
    console.warn('Failed to save lab profile to localStorage:', e);
  }
}

const LabContext = createContext<LabContextType>({
  labProfile: DEFAULT_LAB_PROFILE,
  isServerSynced: false,
  updateLabProfile: async () => {},
  showSetupModal: false,
  setShowSetupModal: () => {},
  openSetupWizard: () => {},
  dismissSetupWizard: async () => {},
});

export function LabProvider({ children }: { children: React.ReactNode }) {
  const [labProfile, setLabProfile] = useState<LabProfile>(DEFAULT_LAB_PROFILE);
  const [showSetupModal, setShowSetupModal] = useState(false);
  const [isServerSynced, setIsServerSynced] = useState(false);
  const latestProfileRef = useRef<LabProfile>(DEFAULT_LAB_PROFILE);

  useEffect(() => {
    const isClientDevice =
      typeof window !== 'undefined' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1' &&
      window.location.hostname !== '[::1]';

    // 1. Check local storage first (only as initial placeholder before server sync)
    let localConfigured = isClientDevice;
    try {
      const savedProfile = localStorage.getItem('lab_profile_settings');
      const setupCompleted = localStorage.getItem('lab_setup_completed') === 'true';
      if (savedProfile) {
        const parsed = JSON.parse(savedProfile);
        localConfigured = Boolean(
          isClientDevice ||
          parsed.isConfigured ||
          setupCompleted ||
          (parsed.labName && parsed.labName.trim().length > 0)
        );
        const hydrated: LabProfile = {
          ...DEFAULT_LAB_PROFILE,
          ...parsed,
          authMode: normalizeAuthMode(parsed.authMode, 'SINGLE_USER'),
          labLicense: sanitizePlaceholderLicense(parsed.labLicense),
          isConfigured: localConfigured,
        };
        latestProfileRef.current = hydrated;
        setLabProfile(hydrated);
      } else if (setupCompleted || isClientDevice) {
        localConfigured = true;
      }
    } catch (e) {
      console.warn('Could not read lab profile from localStorage:', e);
    }

    const syncFromServer = () => {
      fetch('/api/settings', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((remote) => {
          if (remote) {
            const isConfig = Boolean(
              isClientDevice ||
              remote.isConfigured === true ||
              localConfigured ||
              (typeof window !== 'undefined' && localStorage.getItem('lab_setup_completed') === 'true') ||
              (remote.labName && remote.labName.trim().length > 0) ||
              hasConfiguredSupervisor(remote)
            );

            if (isConfig && typeof window !== 'undefined') {
              try {
                if (localStorage.getItem('lab_setup_completed') !== 'true') {
                  localStorage.setItem('lab_setup_completed', 'true');
                }
              } catch {}
            }

            const prev = latestProfileRef.current;
            const merged: LabProfile = {
              ...prev,
              ...remote,
              authMode: normalizeAuthMode(remote.authMode, prev.authMode || 'SINGLE_USER'),
              labLicense: sanitizePlaceholderLicense(remote.labLicense ?? prev.labLicense),
              enableWatermark:
                remote.enableWatermark !== undefined
                  ? Boolean(remote.enableWatermark)
                  : remote.watermarkEnabled !== undefined
                    ? Boolean(remote.watermarkEnabled)
                    : prev.enableWatermark,
              isConfigured: isConfig,
              tableColumns:
                remote.tableColumns && Array.isArray(remote.tableColumns) && remote.tableColumns.length > 0
                  ? remote.tableColumns
                  : prev.tableColumns || DEFAULT_TABLE_COLUMNS,
            };

            // Skip redundant React state updates and synchronous localStorage writes when unchanged
            if (!areValuesDeepEqual(prev, merged)) {
              latestProfileRef.current = merged;
              setLabProfile(merged);
              saveProfileToLocalStorageSafe(merged);
            }

            // Auto open Onboarding Setup Wizard ONLY on main server PC if not yet configured
            if (!isConfig && !isClientDevice) {
              setShowSetupModal(true);
            } else if (isClientDevice) {
              setShowSetupModal(false);
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          setIsServerSynced(true);
        });
    };

    // 2. Sync from backend settings API
    syncFromServer();

    // 3. Re-sync automatically when server settings update via SSE or after device pairing
    const handleSettingEvent = () => syncFromServer();
    if (typeof window !== 'undefined') {
      window.addEventListener('labryo:setting', handleSettingEvent);
      window.addEventListener('labryo:device-paired', handleSettingEvent);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('labryo:setting', handleSettingEvent);
        window.removeEventListener('labryo:device-paired', handleSettingEvent);
      }
    };
  }, []);

  const updateLabProfile = useCallback(async (newFields: Partial<LabProfile>, syncRemote = true) => {
    const prev = latestProfileRef.current;
    const updated: LabProfile = {
      ...prev,
      ...newFields,
      authMode: normalizeAuthMode(newFields.authMode ?? prev.authMode, 'SINGLE_USER'),
      isConfigured: true,
    };

    latestProfileRef.current = updated;
    setLabProfile(updated);

    // Save slim copy to localStorage (stripping >64KB Base64 blobs so quota never overflows)
    saveProfileToLocalStorageSafe(updated);
    try {
      if (localStorage.getItem('lab_setup_completed') !== 'true') {
        localStorage.setItem('lab_setup_completed', 'true');
      }
    } catch {}

    // Sync to backend API
    if (syncRemote) {
      try {
        await apiRequest('/settings', 'POST', {
          ...updated,
          isConfigured: true,
        });
      } catch (err) {
        console.warn('Failed to sync settings to server:', err);
      }
    }
  }, []);

  const dismissSetupWizard = useCallback(async () => {
    setShowSetupModal(false);
    try {
      const updated: LabProfile = { ...latestProfileRef.current, isConfigured: true };
      latestProfileRef.current = updated;
      setLabProfile(updated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('lab_setup_completed', 'true');
        saveProfileToLocalStorageSafe(updated);
      }
      await apiRequest('/settings', 'POST', {
        isConfigured: true,
      });
    } catch (e) {
      console.warn('Failed to dismiss setup wizard cleanly:', e);
    }
  }, []);

  const openSetupWizard = useCallback(() => setShowSetupModal(true), []);

  const value = useMemo(() => ({
    labProfile,
    isServerSynced,
    updateLabProfile,
    showSetupModal,
    setShowSetupModal,
    openSetupWizard,
    dismissSetupWizard,
  }), [labProfile, isServerSynced, updateLabProfile, showSetupModal, openSetupWizard, dismissSetupWizard]);

  return (
    <LabContext.Provider value={value}>
      {children}
    </LabContext.Provider>
  );
}

export function useLab() {
  return useContext(LabContext);
}
