import { apiRequest } from '../../../lib/api';
import { catalogCache } from '../../../lib/catalogCache';

export type AddSampleTestsPaymentMode = 'CASH' | 'DEBT';

export interface CatalogTestItem {
  id: string;
  code?: string | null;
  name: string;
  arabicName?: string | null;
  category?: string | null;
  price: number;
  unit?: string | null;
  active?: boolean;
}

export interface AddSampleTestsParams {
  sampleId: string;
  testIds: string[];
  paymentMode: AddSampleTestsPaymentMode;
  priceOverrides?: Record<string, number>;
  allowAddOnAfterPrint?: boolean;
}

export function getCachedCatalogTestsSync(): CatalogTestItem[] {
  if (typeof window === 'undefined') return [];
  const cached = catalogCache.getTests();
  return Array.isArray(cached) && cached.length > 0 ? (cached as CatalogTestItem[]) : [];
}

export async function fetchCatalogTests(): Promise<CatalogTestItem[]> {
  const cached = getCachedCatalogTestsSync();
  if (cached.length > 0) {
    if (catalogCache.isStale()) {
      void catalogCache.refresh();
    }
    return cached;
  }

  const refreshed = await catalogCache.refresh().catch(() => null);
  if (refreshed?.tests && Array.isArray(refreshed.tests) && refreshed.tests.length > 0) {
    return refreshed.tests as CatalogTestItem[];
  }

  const data = await apiRequest('/tests');
  if (Array.isArray(data)) {
    return data;
  }
  return Array.isArray(data?.tests) ? data.tests : [];
}

export async function addSampleTests({
  sampleId,
  testIds,
  paymentMode,
  priceOverrides,
  allowAddOnAfterPrint,
}: AddSampleTestsParams): Promise<any> {
  return apiRequest(`/samples/${encodeURIComponent(sampleId)}/tests`, 'POST', {
    testIds,
    paymentMode,
    ...(priceOverrides && Object.keys(priceOverrides).length > 0 ? { priceOverrides } : {}),
    ...(allowAddOnAfterPrint ? { allowAddOnAfterPrint: true } : {}),
  });
}
