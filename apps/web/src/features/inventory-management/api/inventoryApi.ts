import { apiRequest } from '../../../lib/api';
import type {
  CatalogTestLite,
  InventoryAlertsResponse,
  InventoryDispenseReason,
  InventoryFinanceMode,
  InventoryItemRecord,
  InventoryLotItem,
  InventoryTransactionItem,
  TestReagentRecipeItem,
} from '../model/types';

export async function fetchInventoryItems(): Promise<InventoryItemRecord[]> {
  const res = await apiRequest<InventoryItemRecord[]>('/inventory', 'GET', undefined, {
    forceRevalidate: true,
  });
  return Array.isArray(res) ? res : [];
}

export async function fetchInventoryAlerts(): Promise<InventoryAlertsResponse> {
  const res = await apiRequest<InventoryAlertsResponse>('/inventory/alerts', 'GET', undefined, {
    forceRevalidate: true,
  });
  return (
    res || {
      lowStockCount: 0,
      expiredCount: 0,
      expiringSoonCount: 0,
      openVialExpiredCount: 0,
      needsOpenPackCount: 0,
      totalAlertsCount: 0,
      lowStock: [],
      expired: [],
      expiringSoon: [],
      openVialExpired: [],
      needsOpenPack: [],
    }
  );
}

export async function createInventoryItem(payload: Record<string, any>): Promise<InventoryItemRecord> {
  return apiRequest<InventoryItemRecord>('/inventory', 'POST', payload);
}

export async function updateInventoryItem(
  id: string,
  payload: Record<string, any>
): Promise<InventoryItemRecord> {
  return apiRequest<InventoryItemRecord>(`/inventory/${encodeURIComponent(id)}`, 'PATCH', payload);
}

export async function deleteInventoryItem(id: string): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>(`/inventory/${encodeURIComponent(id)}`, 'DELETE');
}

export async function openInventoryPack(
  id: string,
  payload: {
    lotId?: string;
    packsToOpen?: number;
    discardPreviousOpen?: boolean;
    notes?: string;
  } = {}
): Promise<InventoryItemRecord> {
  return apiRequest<InventoryItemRecord>(`/inventory/${encodeURIComponent(id)}/open`, 'POST', payload);
}

export async function receiveInventoryLot(
  id: string,
  payload: {
    packs: number;
    lotNumber?: string;
    expiryDate?: string | null;
    costPerPack?: number;
    supplier?: string | null;
    notes?: string | null;
    financeMode?: InventoryFinanceMode;
    paymentMethod?: string;
  }
): Promise<InventoryItemRecord> {
  return apiRequest<InventoryItemRecord>(
    `/inventory/${encodeURIComponent(id)}/receive`,
    'POST',
    payload
  );
}

export async function dispenseInventoryStock(
  id: string,
  payload: {
    quantity: number;
    source: 'OPEN' | 'SEALED';
    reason: InventoryDispenseReason;
    lotId?: string;
    notes?: string;
  }
): Promise<InventoryItemRecord> {
  return apiRequest<InventoryItemRecord>(
    `/inventory/${encodeURIComponent(id)}/dispense`,
    'POST',
    payload
  );
}

export async function fetchInventoryLots(params?: {
  itemId?: string;
  expiryFilter?: 'ALL' | 'EXPIRED' | 'EXPIRING_SOON' | 'VALID';
}): Promise<InventoryLotItem[]> {
  const sp = new URLSearchParams();
  if (params?.itemId) sp.set('itemId', params.itemId);
  if (params?.expiryFilter && params.expiryFilter !== 'ALL') {
    sp.set('expiryFilter', params.expiryFilter);
  }
  const qs = sp.toString();
  const res = await apiRequest<InventoryLotItem[]>(
    `/inventory/lots${qs ? `?${qs}` : ''}`,
    'GET',
    undefined,
    { forceRevalidate: true }
  );
  return Array.isArray(res) ? res : [];
}

export async function disposeInventoryLot(
  lotId: string,
  notes?: string
): Promise<InventoryItemRecord> {
  return apiRequest<InventoryItemRecord>(
    `/inventory/lots/${encodeURIComponent(lotId)}/dispose`,
    'POST',
    { notes }
  );
}

export async function fetchInventoryTransactions(params?: {
  itemId?: string;
  type?: string;
  reason?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}): Promise<{
  transactions: InventoryTransactionItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const sp = new URLSearchParams();
  if (params?.itemId && params.itemId !== 'ALL') sp.set('itemId', params.itemId);
  if (params?.type && params.type !== 'ALL') sp.set('type', params.type);
  if (params?.reason && params.reason !== 'ALL') sp.set('reason', params.reason);
  if (params?.search?.trim()) sp.set('search', params.search.trim());
  if (params?.startDate) sp.set('startDate', params.startDate);
  if (params?.endDate) sp.set('endDate', params.endDate);
  if (params?.page) sp.set('page', String(params.page));
  if (params?.limit) sp.set('limit', String(params.limit));
  const qs = sp.toString();
  const res = await apiRequest<any>(
    `/inventory/transactions${qs ? `?${qs}` : ''}`,
    'GET',
    undefined,
    { forceRevalidate: true }
  );
  return {
    transactions: Array.isArray(res?.transactions) ? res.transactions : [],
    total: Number(res?.total || 0),
    page: Number(res?.page || 1),
    limit: Number(res?.limit || 50),
    totalPages: Number(res?.totalPages || 1),
  };
}

export async function fetchTestRecipes(params?: {
  testId?: string;
  inventoryItemId?: string;
}): Promise<TestReagentRecipeItem[]> {
  const sp = new URLSearchParams();
  if (params?.testId) sp.set('testId', params.testId);
  if (params?.inventoryItemId) sp.set('inventoryItemId', params.inventoryItemId);
  const qs = sp.toString();
  const res = await apiRequest<TestReagentRecipeItem[]>(
    `/inventory/recipes${qs ? `?${qs}` : ''}`,
    'GET',
    undefined,
    { forceRevalidate: true }
  );
  return Array.isArray(res) ? res : [];
}

export async function saveTestRecipe(payload: {
  testId: string;
  inventoryItemId: string;
  quantityPerTest: number;
  isOptional?: boolean;
  notes?: string;
  syncCostEstimate?: boolean;
}): Promise<TestReagentRecipeItem> {
  return apiRequest<TestReagentRecipeItem>('/inventory/recipes', 'POST', payload);
}

export async function removeTestRecipe(
  id: string,
  syncCostEstimate = true
): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>(
    `/inventory/recipes?id=${encodeURIComponent(id)}&syncCostEstimate=${syncCostEstimate ? 'true' : 'false'}`,
    'DELETE'
  );
}

export async function fetchCatalogTestsLite(): Promise<CatalogTestLite[]> {
  const res = await apiRequest<any>('/tests', 'GET');
  const list = Array.isArray(res) ? res : Array.isArray(res?.tests) ? res.tests : [];
  return list
    .filter((t: any) => t && t.active !== false)
    .map((t: any) => ({
      id: String(t.id),
      code: t.code ?? null,
      name: String(t.name || ''),
      arabicName: t.arabicName ?? null,
      category: String(t.category || 'General'),
      price: Number(t.price ?? 0),
      costEstimate: Number(t.costEstimate ?? 0),
      active: t.active !== false,
    }));
}
