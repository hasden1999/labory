export type InventoryCategory = 'REAGENT' | 'KIT' | 'CONSUMABLE' | 'CONTROL';

export type InventoryFinanceMode = 'NONE' | 'EXPENSE' | 'SUPPLIER_DEBT';

export type InventoryDispenseReason =
  | 'MANUAL_OUT'
  | 'QC'
  | 'CALIBRATION'
  | 'WASTE'
  | 'REPEAT_TEST'
  | 'EXPIRED_DISPOSAL'
  | 'ADJUSTMENT';

export type InventoryAlertSeverity =
  | 'LOW_STOCK'
  | 'OUT_OF_STOCK'
  | 'NEEDS_OPEN_PACK'
  | 'EXPIRED_OPEN_VIAL'
  | 'AUTO_OPENED_PACK';

export interface ReagentDeductionAlert {
  itemId: string;
  name: string;
  remainingQuantity: number;
  minStockLevel: number;
  unit: string;
  severity?: InventoryAlertSeverity;
  message?: string;
  openBalance?: number;
  sealedPacks?: number;
  consumptionUnit?: string;
}

export interface InventoryLotItem {
  id: string;
  itemId: string;
  lotNumber: string;
  expiryDate: string | null;
  receivedDate: string | null;
  initialPacks: number;
  remainingPacks: number;
  costPerPack: number;
  supplier: string | null;
  status: 'ACTIVE' | 'DEPLETED' | 'EXPIRED' | 'DISPOSED' | string;
  rawStatus?: string;
  isExpired: boolean;
  notes: string | null;
  createdAt?: string | null;
  itemName?: string;
  itemUnit?: string;
  itemCategory?: string;
  testsPerPack?: number;
  consumptionUnit?: string;
  alertThresholdDays?: number;
}

export interface InventoryLinkedTest {
  id: string;
  testId: string;
  testCode: string | null;
  testName: string;
  quantityPerTest: number;
  isOptional: boolean;
}

export interface InventoryTransactionItem {
  id: string;
  itemId: string;
  type: string;
  reason: string | null;
  quantity: number;
  unitCost: number;
  totalCost?: number;
  notes: string | null;
  lotId: string | null;
  performedBy: string | null;
  sampleId: string | null;
  relatedSampleTestId: string | null;
  date: string | null;
  itemName?: string;
  itemUnit?: string;
  consumptionUnit?: string;
  itemCategory?: string;
}

export interface InventoryItemRecord {
  id: string;
  catalogCode: string | null;
  code?: string | null;
  name: string;
  category: InventoryCategory | string;
  unit: string;
  consumptionUnit: string;
  testsPerPack: number;
  quantity: number;
  sealedPacks: number;
  openBalance: number;
  totalAvailableUnits: number;
  activeLotNumber: string | null;
  autoOpenPack: boolean;
  reorderThreshold: number;
  minStockLevel: number;
  expiryDate: string | null;
  nearestExpiryDate: string | null;
  receivedDate: string | null;
  openVialDays: number | null;
  openedAt: string | null;
  alertThresholdDays: number;
  storageCondition: string | null;
  supplier: string | null;
  costPerUnit: number;
  costPerTest: number;
  lotNumber: string | null;
  isActive: boolean;
  calculatedStabilityExpiry: string | null;
  isLowStock: boolean;
  isExpired: boolean;
  isExpiringSoon: boolean;
  isOpenVialExpired: boolean;
  isOpenPackEmpty: boolean;
  activeLotsCount: number;
  expiredLotsCount: number;
  expiringSoonLotsCount: number;
  lots: InventoryLotItem[];
  recipesCount: number;
  linkedTests: InventoryLinkedTest[];
  transactions: InventoryTransactionItem[];
}

export interface InventoryAlertsResponse {
  lowStockCount: number;
  expiredCount: number;
  expiringSoonCount: number;
  openVialExpiredCount: number;
  needsOpenPackCount: number;
  totalAlertsCount: number;
  summary?: {
    lowStockCount: number;
    expiredCount: number;
    expiringSoonCount: number;
    openVialExpiredCount: number;
    needsOpenPackCount: number;
    totalAlertsCount: number;
  };
  lowStock: InventoryItemRecord[];
  expired: InventoryItemRecord[];
  expiringSoon: InventoryItemRecord[];
  openVialExpired: InventoryItemRecord[];
  needsOpenPack: InventoryItemRecord[];
}

export interface TestReagentRecipeItem {
  id: string;
  testId: string;
  inventoryItemId: string;
  quantityPerTest: number;
  isOptional: boolean;
  notes: string | null;
  lineCost: number;
  createdAt?: string | null;
  test?: {
    id: string;
    code: string | null;
    name: string;
    arabicName: string | null;
    category: string;
    price: number;
    costEstimate: number;
  };
  inventoryItem?: {
    id: string;
    name: string;
    category: string;
    unit: string;
    consumptionUnit: string;
    testsPerPack: number;
    quantity: number;
    openBalance: number;
    costPerUnit: number;
    costPerTest: number;
  };
}

export interface CatalogTestLite {
  id: string;
  code: string | null;
  name: string;
  arabicName?: string | null;
  category?: string;
  price: number;
  costEstimate?: number;
  active?: boolean;
}

export const CATEGORY_LABELS_AR: Record<string, string> = {
  REAGENT: 'كاشف مخبري',
  KIT: 'طقم فحص (Kit)',
  CONSUMABLE: 'مستهلكات',
  CONTROL: 'محلول ضبط / معايرة',
};

export const REASON_LABELS_AR: Record<string, string> = {
  PURCHASE: 'توريد / شراء',
  OPEN_PACK: 'فتح عبوة',
  TEST_DEDUCTION: 'صرف تلقائي (تحليل)',
  TEST_REFUND: 'استرجاع تلقائي',
  MANUAL_OUT: 'صرف يدوي',
  QC: 'ضبط جودة (QC)',
  CALIBRATION: 'معايرة جهاز',
  WASTE: 'تالف / هدر',
  REPEAT_TEST: 'إعادة فحص',
  EXPIRED_DISPOSAL: 'إتلاف منتهي',
  ADJUSTMENT: 'تسوية جرد',
};

export const TX_TYPE_LABELS_AR: Record<string, string> = {
  IN: 'وارد',
  OUT: 'صرف',
  OPEN_PACK: 'فتح عبوة',
  DEDUCTION: 'خصم فحص',
  REFUND: 'استرجاع',
};

export function daysUntilDate(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Math.ceil((ms - Date.now()) / 86_400_000);
}

/**
 * Displays gentle, non-blocking reagent notifications returned after saving/verifying results.
 */
export function showGentleReagentAlerts(
  alerts: ReagentDeductionAlert[] | undefined | null,
  toast: { warning: (msg: string, title?: string) => void; info: (msg: string, title?: string) => void }
): void {
  if (!Array.isArray(alerts) || alerts.length === 0) return;
  const shown = alerts.slice(0, 3);
  for (const al of shown) {
    const msg =
      al.message ||
      `تنبيه كاشف "${al.name}": المتبقي ${al.remainingQuantity} ${al.unit}`;
    if (al.severity === 'AUTO_OPENED_PACK') {
      toast.info(msg, 'مخزون الكواشف');
    } else {
      toast.warning(msg, 'تنبيه الكواشف');
    }
  }
  if (alerts.length > 3) {
    toast.warning(`يوجد ${alerts.length - 3} تنبيهات إضافية في مخزون الكواشف`, 'تنبيه الكواشف');
  }
}
