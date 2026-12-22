/**
 * Types & Contracts for Labryo LIMS All-in-One Console (Unified Workspace)
 * FSD Layer: widgets/unified-workspace/model/types.ts
 */

import type { SampleClinicalContext } from '@lab-manager/domain';

export type UnifiedViewMode = 'unified' | 'classic';

export interface UnifiedPatientState {
  id: string | null;
  name: string;
  phone: string;
  gender: 'MALE' | 'FEMALE' | null;
  ageYears: number | '';
  ageMonths: number | '';
  ageDays: number | '';
  birthDate: string; // ISO string or YYYY-MM-DD
  birthDateEstimated: boolean;
  doctorId: string | null;
  doctorName?: string | null;
  companyName?: string | null;
  isUrgent: boolean;
  notes: string;
  visitCount?: number;
  outstandingDebt?: number;
  lastTestIds?: string[];
  lastTestNames?: string[];
  priorVisits?: any[];
}

export interface UnifiedCartItem {
  id: string;
  name: string;
  code?: string;
  arabicName?: string | null;
  category: string;
  categoryUserEdited?: boolean;
  isUserEdited?: boolean;
  specialtyId?: string | null;
  groupId?: string | null;
  sortOrder?: number | null;
  price: number;
  sampleType?: string;
  tubeType?: string | null;
  gender?: string;
  unit?: string;
  refRangeLow?: number | null;
  refRangeHigh?: number | null;
  refRangeText?: string | null;
  referenceRanges?: any[];
  isCalculated?: boolean;
  panelId?: string;
  panelName?: string;
  panelPrice?: number;
  originalPrice?: number;
  autoIncludedBy?: string;
}

export type UnifiedResultStatus = 'NORMAL' | 'HIGH' | 'LOW' | 'PANIC' | 'NONE';

export interface UnifiedResultItem {
  testId: string;
  testName: string;
  testCode?: string;
  category?: string;
  value: string;
  unit: string;
  refRangeText: string;
  status: UnifiedResultStatus;
  arrow?: '↑' | '↓' | '';
  isCalculated: boolean;
  isDirectOverride: boolean;
  previousValue?: string | null;
  previousDate?: string | null;
  sampleTestId?: string;
  manualFlagOverride?: 'AUTO' | 'ABNORMAL' | 'NORMAL';
  technicianNotes?: string | null;
  formulaKey?: string | null;
  invalidReason?: string;
  interpretation?: string;
  hasFormulaInputsInSample?: boolean;
  isPurelyDerivedFromSample?: boolean;
}

export interface UnifiedInvoiceState {
  grossTotal: number;
  discountPercent: number;
  discountAmount: number;
  discountMode: 'PERCENT' | 'CUSTOM_NET';
  netTotal: number;
  doctorCommission: number;
  paidAmount: number;
  paidMode?: 'FULL' | 'CUSTOM';
  remainingBalance: number;
  paymentMethod: 'CASH' | 'DEBT' | 'CARD';
  canSeePrices: boolean;
}

export interface UnifiedTubeBadge {
  id: 'edta' | 'citrate' | 'sst' | 'container' | string;
  name: string;
  tubeType: string;
  color: string;
  bg: string;
  dotColor: string;
  count: number;
  testNames: string[];
  testCodes?: string[];
}

export interface UnifiedWorkspaceReturn {
  // Patient
  patient: UnifiedPatientState;
  setPatient: React.Dispatch<React.SetStateAction<UnifiedPatientState>>;
  updatePatientField: <K extends keyof UnifiedPatientState>(field: K, value: UnifiedPatientState[K]) => void;
  setAgeYears: (years: number | '') => void;
  setAgeMonths: (months: number | '') => void;
  setAgeDays: (days: number | '') => void;
  setBirthDate: (birthDate: string) => void;
  selectExistingPatient: (patient: any) => void;
  resetPatient: () => void;

  // Catalog & Cart
  catalogTests: any[];
  selectedTests: UnifiedCartItem[];
  addTestToCart: (test: any) => boolean;
  removeTestFromCart: (testId: string) => void;
  clearCart: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  selectedCategory: string;
  setSelectedCategory: (cat: string) => void;
  filteredCatalog: any[];
  categoryCounts?: Record<string, number>;
  frequencyMap?: Record<string, number>;
  recordTestUsage?: (testId: string, testCode?: string) => void;
  favoriteTestIds?: string[];
  isFavoriteTest?: (test: any) => boolean;
  toggleFavoriteTest?: (test: any) => boolean;
  applyBundle: (bundleKey: string) => void;
  hiddenQuickBundles?: string[];
  hideQuickBundle?: (bundleKey: string) => Promise<void>;
  customPanels?: any[];
  applyPanel?: (panel: any) => number;
  refreshPanels?: () => Promise<void>;
  updateCatalogTestPrice?: (testId: string, newPrice: number) => Promise<boolean>;
  updateCatalogTestUnit?: (testId: string, newUnit: string) => Promise<boolean>;
  loadSampleIntoWorkspace?: (sample: any) => void;
  activeSampleId?: string | null;
  setActiveSampleId?: (sampleId: string | null) => void;
  activeSampleNumber?: string | number | null;
  setActiveSampleNumber?: (sampleNumber: string | number | null) => void;

  // Results & Formulas
  results: Record<string, UnifiedResultItem>;
  clinicalContext?: SampleClinicalContext | null;
  setClinicalContext?: (ctx: SampleClinicalContext | null) => void;
  updateResultValue: (testId: string, value: string, isDirectOverride?: boolean) => void;
  cycleManualFlagOverride?: (testId: string) => void;
  toggleDirectOverride?: (testId: string) => void;
  directLdlOverride: number | null;
  setDirectLdlOverride: (override: number | null) => void;
  formulaExtraInputs?: Record<string, Record<string, string>>;
  setFormulaExtraInput?: (testId: string, fieldKey: string, val: string) => void;

  // Invoice & Pricing (Interactive Discount)
  invoice: UnifiedInvoiceState;
  setDiscountPercent: (percent: number) => void;
  setDiscountAmount: (amount: number) => void;
  setNetTotal: (targetNetTotal: number) => void;
  setPaidAmount: (amount: number) => void;
  setPaymentMethod: (method: 'CASH' | 'DEBT' | 'CARD') => void;

  // Tube Badges
  tubeBadges: UnifiedTubeBadge[];

  // General Helpers
  doctors: any[];
  addDoctorDirectly?: (doctor: any) => void;
  userRole: string;
  isSaving: boolean;
  setIsSaving: (saving: boolean) => void;
}
