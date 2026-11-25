import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { withSqliteRetry } from '../sqliteLock';
import {
  ensureDbReady,
  isSqlitePrimaryEnabled,
  toIsoString,
} from './dbMode';

export interface InventoryAlertsSummary {
  summary: {
    lowStockCount: number;
    expiredCount: number;
    expiringSoonCount: number;
    openVialExpiredCount: number;
    totalAlertsCount: number;
  };
  lowStock: any[];
  expired: any[];
  expiringSoon: any[];
  openVialExpired: any[];
}

function formatInventoryItem(row: any): any {
  const minStockLevel = Number(row.reorderThreshold ?? row.minStockLevel ?? 5);
  const openVialDays = row.openVialDays != null ? Number(row.openVialDays) : null;
  const supplierName = row.supplier ?? row.supplierName ?? null;

  return {
    id: String(row.id),
    catalogCode: row.catalogCode ?? null,
    code: row.catalogCode ?? row.code ?? null,
    name: String(row.name || ''),
    category: String(row.category || 'REAGENT'),
    unit: String(row.unit || 'فحص'),
    quantity: Number(row.quantity ?? 0),
    reorderThreshold: minStockLevel,
    minStockLevel,
    expiryDate: toIsoString(row.expiryDate),
    receivedDate: toIsoString(row.receivedDate),
    createdAt: toIsoString(row.receivedDate ?? row.createdAt) || new Date().toISOString(),
    openVialDays,
    onBoardStabilityDays: openVialDays,
    openedAt: toIsoString(row.openedAt),
    alertThresholdDays: Number(row.alertThresholdDays ?? 30),
    storageCondition: row.storageCondition ?? '2-8°C',
    supplier: supplierName,
    supplierName,
    costPerUnit: Number(row.costPerUnit ?? 0),
    lotNumber: row.lotNumber ?? null,
    isActive: row.isActive !== false,
    calculatedStabilityExpiry: toIsoString(row.calculatedStabilityExpiry),
    transactions: Array.isArray(row.transactions)
      ? row.transactions.map((t: any) => ({
          id: String(t.id),
          itemId: String(t.itemId),
          type: String(t.type),
          quantity: Number(t.quantity),
          notes: t.notes ?? null,
          relatedSampleTestId: t.relatedSampleTestId ?? null,
          date: toIsoString(t.date ?? t.createdAt),
        }))
      : [],
  };
}

function formatStaffRow(row: any): any {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    username: row.username ?? '',
    email: row.email ?? row.username ?? '',
    role: String(row.role || 'TECHNICIAN'),
    phone: row.phone ?? null,
    active: row.active !== false,
    createdAt: toIsoString(row.createdAt) || new Date().toISOString(),
  };
}

function parseOptionalDate(v: unknown): Date | null {
  if (!v) return null;
  const ms = Date.parse(String(v));
  return Number.isFinite(ms) ? new Date(ms) : null;
}

async function refreshGlobalInventoryStaffCache(): Promise<void> {
  const g = globalThis as any;
  if (!g.__labStore || typeof g.__labStore !== 'object' || !isSqlitePrimaryEnabled()) return;
  try {
    const [items, staff] = await Promise.all([listInventoryItemsSql(), listStaffSql()]);
    g.__labStore.inventoryItems = items;
    g.__labStore.staff = staff;
  } catch {
    // Best-effort cache sync only
  }
}

export async function listInventoryItemsSql(): Promise<any[]> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.getInventoryItems();
  }

  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.inventoryItem.findMany({
        include: {
          transactions: {
            orderBy: { date: 'desc' },
            take: 20,
          },
        },
        orderBy: [{ name: 'asc' }],
      }),
    'inventory-list'
  );

  return rows.map(formatInventoryItem);
}

export async function getInventoryAlertsSql(): Promise<InventoryAlertsSummary> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const legacy = mod.getInventoryAlerts();
    const expiredCount = Number(legacy.expiredCount ?? legacy.expired?.length ?? 0);
    const expiringSoonCount = Number(
      legacy.expiringSoonCount ?? legacy.expiringCount ?? legacy.expiring?.length ?? 0
    );
    const lowStockCount = Number(legacy.lowStockCount ?? legacy.lowStock?.length ?? 0);
    return {
      summary: {
        lowStockCount,
        expiredCount,
        expiringSoonCount,
        openVialExpiredCount: 0,
        totalAlertsCount: lowStockCount + expiredCount + expiringSoonCount,
      },
      lowStock: legacy.lowStock || [],
      expired: legacy.expired || [],
      expiringSoon: legacy.expiring || [],
      openVialExpired: [],
    };
  }

  const items = await listInventoryItemsSql();
  const now = Date.now();
  const lowStock: any[] = [];
  const expired: any[] = [];
  const expiringSoon: any[] = [];
  const openVialExpired: any[] = [];

  for (const item of items) {
    if (item.isActive === false) continue;

    if (item.quantity <= item.reorderThreshold) {
      lowStock.push(item);
    }

    if (item.expiryDate) {
      const expMs = Date.parse(item.expiryDate);
      if (Number.isFinite(expMs)) {
        const thresholdMs = (item.alertThresholdDays || 30) * 86_400_000;
        if (expMs <= now) {
          expired.push(item);
        } else if (expMs <= now + thresholdMs) {
          expiringSoon.push(item);
        }
      }
    }

    if (item.calculatedStabilityExpiry) {
      const stabMs = Date.parse(item.calculatedStabilityExpiry);
      if (Number.isFinite(stabMs) && stabMs <= now) {
        openVialExpired.push(item);
      }
    }
  }

  const distinctIds = new Set([
    ...lowStock.map((i) => i.id),
    ...expired.map((i) => i.id),
    ...expiringSoon.map((i) => i.id),
    ...openVialExpired.map((i) => i.id),
  ]);

  return {
    summary: {
      lowStockCount: lowStock.length,
      expiredCount: expired.length,
      expiringSoonCount: expiringSoon.length,
      openVialExpiredCount: openVialExpired.length,
      totalAlertsCount: distinctIds.size,
    },
    lowStock,
    expired,
    expiringSoon,
    openVialExpired,
  };
}

export async function addInventoryItemSql(data: Record<string, any>): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.addInventoryItem(data);
  }

  const name = String(data?.name || '').trim();
  if (!name) throw new Error('اسم المادة أو الكاشف مطلوب');

  const openVialDays =
    data.openVialDays != null
      ? Math.trunc(Number(data.openVialDays))
      : data.onBoardStabilityDays != null
      ? Math.trunc(Number(data.onBoardStabilityDays))
      : null;

  const client = await ensureDbReady();
  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const item = await tx.inventoryItem.create({
          data: {
            id: data.id ? String(data.id) : `inv-${crypto.randomUUID()}`,
            catalogCode: data.catalogCode ?? data.code ?? null,
            name,
            category: String(data.category || 'REAGENT'),
            unit: String(data.unit || 'فحص'),
            quantity: Number(data.quantity ?? 0),
            reorderThreshold: Number(data.reorderThreshold ?? data.minStockLevel ?? 5),
            expiryDate: parseOptionalDate(data.expiryDate),
            receivedDate: parseOptionalDate(data.receivedDate) ?? new Date(),
            openVialDays,
            openedAt: parseOptionalDate(data.openedAt),
            alertThresholdDays: Math.trunc(Number(data.alertThresholdDays ?? 30)),
            storageCondition: data.storageCondition ?? '2-8°C',
            supplier: data.supplier ?? data.supplierName ?? null,
            costPerUnit: Number(data.costPerUnit ?? 0),
            lotNumber: data.lotNumber ?? null,
            isActive: data.isActive !== false,
            calculatedStabilityExpiry: parseOptionalDate(data.calculatedStabilityExpiry),
          },
        });

        if (Number(data.quantity ?? 0) > 0) {
          await tx.inventoryTransaction.create({
            data: {
              itemId: item.id,
              type: 'IN',
              quantity: Number(data.quantity),
              notes: 'إدخال رصيد افتتاحي',
            },
          });
        }

        return tx.inventoryItem.findUniqueOrThrow({
          where: { id: item.id },
          include: { transactions: { orderBy: { date: 'desc' }, take: 20 } },
        });
      }),
    'inventory-create'
  );

  await refreshGlobalInventoryStaffCache();
  return formatInventoryItem(created);
}

export async function openInventoryVialSql(id: string): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.openInventoryVial(id);
  }

  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    async () => {
      const existing = await client.inventoryItem.findUnique({ where: { id } });
      if (!existing) throw new Error('الصنف المخزني غير موجود');
      const now = new Date();
      const stabilityExpiry =
        existing.openVialDays && existing.openVialDays > 0
          ? new Date(now.getTime() + existing.openVialDays * 86_400_000)
          : null;

      return client.inventoryItem.update({
        where: { id },
        data: {
          openedAt: now,
          calculatedStabilityExpiry: stabilityExpiry,
        },
        include: { transactions: { orderBy: { date: 'desc' }, take: 20 } },
      });
    },
    'inventory-open-vial'
  );

  await refreshGlobalInventoryStaffCache();
  return formatInventoryItem(updated);
}

export async function updateInventoryItemSql(id: string, data: Record<string, any>): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.updateInventoryItem(id, data);
  }

  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.inventoryItem.findUnique({ where: { id } });
        if (!existing) throw new Error('الصنف المخزني غير موجود');

        const patch: Record<string, any> = {};
        if (data.name !== undefined) patch.name = String(data.name).trim();
        if (data.catalogCode !== undefined || data.code !== undefined) {
          patch.catalogCode = data.catalogCode ?? data.code ?? null;
        }
        if (data.category !== undefined) patch.category = String(data.category);
        if (data.unit !== undefined) patch.unit = String(data.unit);
        if (data.reorderThreshold !== undefined || data.minStockLevel !== undefined) {
          patch.reorderThreshold = Number(data.reorderThreshold ?? data.minStockLevel);
        }
        if (data.expiryDate !== undefined) patch.expiryDate = parseOptionalDate(data.expiryDate);
        if (data.openVialDays !== undefined || data.onBoardStabilityDays !== undefined) {
          const days = data.openVialDays ?? data.onBoardStabilityDays;
          patch.openVialDays = days != null ? Math.trunc(Number(days)) : null;
        }
        if (data.alertThresholdDays !== undefined) {
          patch.alertThresholdDays = Math.trunc(Number(data.alertThresholdDays));
        }
        if (data.storageCondition !== undefined) patch.storageCondition = data.storageCondition ?? '2-8°C';
        if (data.supplier !== undefined || data.supplierName !== undefined) {
          patch.supplier = data.supplier ?? data.supplierName ?? null;
        }
        if (data.costPerUnit !== undefined) patch.costPerUnit = Number(data.costPerUnit);
        if (data.lotNumber !== undefined) patch.lotNumber = data.lotNumber ?? null;
        if (data.isActive !== undefined) patch.isActive = Boolean(data.isActive);

        let nextQuantity = existing.quantity;
        if (typeof data.quantity === 'number' && Number.isFinite(data.quantity)) {
          nextQuantity = Number(data.quantity);
          patch.quantity = nextQuantity;
          const delta = nextQuantity - existing.quantity;
          if (delta !== 0) {
            await tx.inventoryTransaction.create({
              data: {
                itemId: id,
                type: delta > 0 ? 'IN' : 'OUT',
                quantity: Math.abs(delta),
                notes: data.notes || 'تعديل رصيد المخزون',
              },
            });
          }
        } else if (typeof data.adjustQuantity === 'number' && Number.isFinite(data.adjustQuantity) && data.adjustQuantity !== 0) {
          nextQuantity = Math.max(0, existing.quantity + Number(data.adjustQuantity));
          patch.quantity = nextQuantity;
          await tx.inventoryTransaction.create({
            data: {
              itemId: id,
              type: data.adjustQuantity > 0 ? 'IN' : 'OUT',
              quantity: Math.abs(Number(data.adjustQuantity)),
              notes: data.notes || (data.adjustQuantity > 0 ? 'توريد مخزني' : 'صرف مخزني'),
            },
          });
        }

        return tx.inventoryItem.update({
          where: { id },
          data: patch,
          include: { transactions: { orderBy: { date: 'desc' }, take: 20 } },
        });
      }),
    'inventory-update'
  );

  await refreshGlobalInventoryStaffCache();
  return formatInventoryItem(updated);
}

export async function deleteInventoryItemSql(id: string): Promise<boolean> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.deleteInventoryItem(id);
  }

  const client = await ensureDbReady();
  const removed = await withSqliteRetry(
    async () => {
      const existing = await client.inventoryItem.findUnique({ where: { id }, select: { id: true } });
      if (!existing) return false;
      await client.inventoryItem.delete({ where: { id } });
      return true;
    },
    'inventory-delete'
  );

  if (removed) await refreshGlobalInventoryStaffCache();
  return removed;
}

/**
 * Deducts reagent units atomically inside an existing Prisma transaction for ordered tests
 * matching InventoryItem.catalogCode and returns low-stock reagent alerts.
 */
export async function deductReagentsInTx(
  tx: Prisma.TransactionClient,
  sampleId: string,
  orderedTests: Array<{ sampleTestId?: string; code?: string | null }>
): Promise<Array<{ itemId: string; name: string; remainingQuantity: number; minStockLevel: number; unit: string }>> {
  const alerts: Array<{ itemId: string; name: string; remainingQuantity: number; minStockLevel: number; unit: string }> = [];
  const codes = Array.from(
    new Set(
      orderedTests
        .map((t) => (t.code ? String(t.code).trim().toUpperCase() : ''))
        .filter(Boolean)
    )
  );
  if (codes.length === 0) return alerts;

  const matchingItems = await tx.inventoryItem.findMany({
    where: {
      isActive: true,
      catalogCode: { not: null },
    },
  });

  const codeToItems = new Map<string, typeof matchingItems>();
  for (const item of matchingItems) {
    const c = item.catalogCode ? item.catalogCode.trim().toUpperCase() : '';
    if (!c) continue;
    const arr = codeToItems.get(c) || [];
    arr.push(item);
    codeToItems.set(c, arr);
  }

  for (const ot of orderedTests) {
    const c = ot.code ? String(ot.code).trim().toUpperCase() : '';
    if (!c) continue;
    const candidates = codeToItems.get(c);
    if (!candidates || candidates.length === 0) continue;

    // Pick first available active lot with stock > 0, or the first lot otherwise
    const target = candidates.find((item) => item.quantity > 0) || candidates[0];
    const nextQty = Math.max(0, target.quantity - 1);
    target.quantity = nextQty;

    await tx.inventoryItem.update({
      where: { id: target.id },
      data: { quantity: nextQty },
    });

    await tx.inventoryTransaction.create({
      data: {
        itemId: target.id,
        type: 'DEDUCTION',
        quantity: 1,
        notes: `خصم تلقائي لفحص العينة ${sampleId}`,
        relatedSampleTestId: ot.sampleTestId ?? null,
      },
    });

    if (nextQty <= target.reorderThreshold) {
      alerts.push({
        itemId: target.id,
        name: target.name,
        remainingQuantity: nextQty,
        minStockLevel: target.reorderThreshold,
        unit: target.unit,
      });
    }
  }

  return alerts;
}

export async function listStaffSql(): Promise<any[]> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.getStaffList();
  }

  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () => client.staff.findMany({ orderBy: { createdAt: 'asc' } }),
    'staff-list'
  );
  return rows.map(formatStaffRow);
}

export async function addStaffMemberSql(data: {
  name: string;
  username?: string;
  email?: string;
  passwordHash?: string;
  role?: string;
  phone?: string;
}): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.addStaffMember(data);
  }

  const name = String(data?.name || '').trim();
  if (!name) throw new Error('اسم الموظف مطلوب');

  const client = await ensureDbReady();
  const usernameBase = (data.username || data.email || name.replace(/\s+/g, '_')).trim();
  const username = usernameBase || `staff_${crypto.randomBytes(4).toString('hex')}`;

  const created = await withSqliteRetry(
    async () => {
      const existingByUsername = await client.staff.findUnique({ where: { username }, select: { id: true } });
      const finalUsername = existingByUsername
        ? `${username}_${crypto.randomBytes(2).toString('hex')}`
        : username;

      return client.staff.create({
        data: {
          id: `staff-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          name,
          username: finalUsername,
          email: data.email ?? null,
          passwordHash: data.passwordHash || '',
          role: String(data.role || 'TECHNICIAN'),
          phone: data.phone ?? null,
          active: true,
        },
      });
    },
    'staff-create'
  );

  await refreshGlobalInventoryStaffCache();
  return formatStaffRow(created);
}

export async function updateStaffMemberSql(
  id: string,
  data: Partial<{ name: string; username: string; email: string; role: string; phone: string; active: boolean; passwordHash: string }>
): Promise<any | null> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.updateStaffMember(id, data as any);
  }

  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    async () => {
      const existing = await client.staff.findUnique({ where: { id } });
      if (!existing) return null;

      return client.staff.update({
        where: { id },
        data: {
          name: data.name !== undefined ? String(data.name).trim() : existing.name,
          username: data.username !== undefined ? String(data.username).trim() : existing.username,
          email: data.email !== undefined ? (data.email ?? null) : existing.email,
          role: data.role !== undefined ? String(data.role) : existing.role,
          phone: data.phone !== undefined ? (data.phone ?? null) : existing.phone,
          active: data.active !== undefined ? Boolean(data.active) : existing.active,
          passwordHash: data.passwordHash !== undefined ? data.passwordHash : existing.passwordHash,
        },
      });
    },
    'staff-update'
  );

  if (!updated) return null;
  await refreshGlobalInventoryStaffCache();
  return formatStaffRow(updated);
}

export async function deleteStaffMemberSql(id: string): Promise<boolean> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.deleteStaffMember(id);
  }

  const client = await ensureDbReady();
  const removed = await withSqliteRetry(
    async () => {
      const existing = await client.staff.findUnique({ where: { id }, select: { id: true } });
      if (!existing) return false;
      await client.staff.delete({ where: { id } });
      return true;
    },
    'staff-delete'
  );

  if (removed) await refreshGlobalInventoryStaffCache();
  return removed;
}
