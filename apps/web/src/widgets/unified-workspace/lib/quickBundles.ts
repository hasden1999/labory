/**
 * Quick Bundles & Custom Panels Helpers for Unified Workspace
 * FSD Layer: widgets/unified-workspace/lib/quickBundles.ts
 */

export interface QuickBundleDefinition {
  key: string;
  name: string;
  label: string;
  codes: string[];
}

export const DEFAULT_QUICK_BUNDLES: readonly QuickBundleDefinition[] = [
  { key: 'thyroid', name: 'Thyroid', label: '+ Thyroid', codes: ['TSH', 'FT3', 'FT4'] },
  { key: 'diabetes', name: 'Diabetes', label: '+ Diabetes', codes: ['FBS', 'HBA1C'] },
  { key: 'liver', name: 'Liver', label: '+ Liver', codes: ['ALT', 'AST', 'TSB', 'ALP'] },
  { key: 'kidney', name: 'Kidney', label: '+ Kidney', codes: ['UREA', 'CREAT', 'URIC'] },
  { key: 'lipid', name: 'Lipid', label: '+ Lipid', codes: ['CHOL', 'TG', 'HDL', 'LDL'] },
] as const;

export const DEFAULT_QUICK_BUNDLE_MAP: Record<string, QuickBundleDefinition> = Object.fromEntries(
  DEFAULT_QUICK_BUNDLES.map((b) => [b.key, b])
);

const LEGACY_SEEDED_PANEL_IDS = new Set([
  'p-1', 'p-2', 'p-3', 'p-4', 'p-5', 'p-6', 'p-7', 'p-8', 'p-9',
  'p-10', 'p-11', 'p-12', 'p-13', 'p-14', 'p-15', 'p-16', 'p-17', 'p-18',
]);

const LEGACY_SEEDED_CODES = new Set(['lipid', 'kidney', 'liver', 'diabetes', 'thyroid']);

function lookupCatalogTestByCode(code: string, catalogByCode: Map<string, any>): any | undefined {
  const cleanCode = code.toUpperCase().trim();
  return (
    catalogByCode.get(cleanCode) ||
    (cleanCode === 'ALT' ? catalogByCode.get('GPT') : undefined) ||
    (cleanCode === 'GPT' ? catalogByCode.get('ALT') : undefined) ||
    (cleanCode === 'AST' ? catalogByCode.get('GOT') : undefined) ||
    (cleanCode === 'GOT' ? catalogByCode.get('AST') : undefined) ||
    (cleanCode === 'UA' ? catalogByCode.get('URIC') : undefined) ||
    (cleanCode === 'URIC' ? catalogByCode.get('UA') : undefined)
  );
}

export function resolveQuickBundleTests(
  bundleKey: string,
  catalogByCode: Map<string, any>
): any[] {
  const bundle = DEFAULT_QUICK_BUNDLE_MAP[String(bundleKey || '').toLowerCase().trim()];
  if (!bundle) return [];

  const matched: any[] = [];
  const seenIds = new Set<string>();

  for (const code of bundle.codes) {
    const target = lookupCatalogTestByCode(code, catalogByCode);
    if (target && target.id && !seenIds.has(String(target.id))) {
      seenIds.add(String(target.id));
      matched.push(target);
    }
  }
  return matched;
}

export function resolveQuickBundleTestIds(bundleKey: string, catalogTests: any[]): string[] {
  const byCode = new Map<string, any>();
  for (const t of catalogTests || []) {
    if (!t || !t.id) continue;
    const codeKey = String(t.code || '').toUpperCase().trim();
    if (!codeKey) continue;
    const prev = byCode.get(codeKey);
    if (!prev || (prev.active === false && t.active !== false)) {
      byCode.set(codeKey, t);
    }
  }
  return resolveQuickBundleTests(bundleKey, byCode).map((t) => String(t.id));
}

export function filterVisibleQuickBundles(hiddenQuickBundles?: string[] | null): QuickBundleDefinition[] {
  const hiddenSet = new Set(
    (hiddenQuickBundles || []).map((k) => String(k || '').toLowerCase().trim()).filter(Boolean)
  );
  return DEFAULT_QUICK_BUNDLES.filter((b) => !hiddenSet.has(b.key));
}

export function filterUserCustomPanels(customPanels?: any[] | null): any[] {
  return (customPanels || []).filter((panel: any) => {
    if (!panel || !panel.id) return false;
    const id = String(panel.id).toLowerCase();
    // User-created or edited-and-promoted panels always start with panel_ and are always visible
    if (id.startsWith('panel_')) return true;
    const code = String(panel.code || '').toLowerCase();
    const name = String(panel.name || '').toLowerCase();
    if (LEGACY_SEEDED_PANEL_IDS.has(id)) return false;
    if (LEGACY_SEEDED_CODES.has(code)) return false;
    if (
      id.startsWith('panel-lipid') ||
      id.startsWith('panel-kidney') ||
      id.startsWith('panel-liver') ||
      id.startsWith('panel-diabetes') ||
      id.startsWith('panel-thyroid')
    ) {
      return false;
    }
    if (
      name.includes('دهون الدم') ||
      name.includes('وظائف الكلى') ||
      name.includes('وظائف الكبد') ||
      name.includes('مرضى السكري') ||
      name.includes('الغدة الدرقية')
    ) {
      return false;
    }
    return true;
  });
}

export function extractPanelTestIds(panel: any, catalogTests: any[] = []): string[] {
  if (!panel) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  const addId = (raw: unknown) => {
    const id = String(raw ?? '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };

  if (Array.isArray(panel.testIds)) {
    panel.testIds.forEach(addId);
  }
  if (Array.isArray(panel.items)) {
    for (const item of panel.items) {
      addId(item?.testId ?? item?.test?.id);
    }
  }
  if (ids.length === 0 && Array.isArray(panel.testCodes) && catalogTests.length > 0) {
    const byCode = new Map<string, any>();
    for (const t of catalogTests) {
      const c = String(t?.code || '').toUpperCase().trim();
      if (c && !byCode.has(c)) byCode.set(c, t);
    }
    for (const code of panel.testCodes) {
      const target = lookupCatalogTestByCode(String(code || ''), byCode);
      if (target?.id) addId(target.id);
    }
  }

  return ids;
}
