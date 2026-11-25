import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { withSqliteRetry } from '../sqliteLock';
import { ensureDbReady, toIsoString } from './dbMode';
import { setKvValueSql } from './settingsLicenseRepo';
import {
  hashPassword,
  isHashedPassword,
  isRoleDowngrade,
  isValidPinFormat,
  normalizeStaffRole,
  revokeAllSessionsForUserSql,
  STAFF_PIN_KV_PREFIX,
} from '../authSession';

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

/**
 * Formats a Staff database row for API responses using a strict allowlist.
 * NEVER exposes `passwordHash` or PIN hashes.
 */
function formatStaffRow(row: any, hasPin?: boolean): any {
  const safe: Record<string, any> = {
    id: String(row.id),
    name: String(row.name || ''),
    username: String(row.username ?? ''),
    email: row.email ?? null,
    role: normalizeStaffRole(row.role),
    phone: row.phone ?? null,
    active: row.active !== false,
    createdAt: toIsoString(row.createdAt) || new Date().toISOString(),
  };
  if (hasPin !== undefined) {
    safe.hasPin = hasPin;
  }
  return safe;
}

function parseOptionalDate(v: unknown): Date | null {
  if (!v) return null;
  const ms = Date.parse(String(v));
  return Number.isFinite(ms) ? new Date(ms) : null;
}

async function deleteStaffPinKv(client: Awaited<ReturnType<typeof ensureDbReady>>, staffId: string): Promise<void> {
  try {
    await withSqliteRetry(
      () =>
        client.$executeRawUnsafe(
          'DELETE FROM "SystemKV" WHERE "key" = ?;',
          `${STAFF_PIN_KV_PREFIX}${staffId}`
        ),
      'staff-pin-kv-delete'
    );
  } catch {
    // Ignore if SystemKV entry does not exist
  }
}

async function listStaffIdsWithPins(client: Awaited<ReturnType<typeof ensureDbReady>>): Promise<Set<string>> {
  const ids = new Set<string>();
  try {
    const rows: Array<{ key: string }> = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe(
          'SELECT "key" FROM "SystemKV" WHERE "key" LIKE ?;',
          `${STAFF_PIN_KV_PREFIX}%`
        ),
      'staff-pin-kv-list'
    );
    for (const row of rows || []) {
      const id = String(row.key || '').slice(STAFF_PIN_KV_PREFIX.length);
      if (id) ids.add(id);
    }
  } catch {
    // Best-effort lookup only
  }
  return ids;
}

export async function listInventoryItemsSql(): Promise<any[]> {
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

  return formatInventoryItem(created);
}

export async function openInventoryVialSql(id: string): Promise<any> {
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

  return formatInventoryItem(updated);
}

export async function updateInventoryItemSql(id: string, data: Record<string, any>): Promise<any> {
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

  return formatInventoryItem(updated);
}

export async function deleteInventoryItemSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  return withSqliteRetry(
    async () => {
      const existing = await client.inventoryItem.findUnique({ where: { id }, select: { id: true } });
      if (!existing) return false;
      await client.inventoryItem.delete({ where: { id } });
      return true;
    },
    'inventory-delete'
  );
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
  const client = await ensureDbReady();
  const [rows, pinIds] = await Promise.all([
    withSqliteRetry(
      () =>
        client.staff.findMany({
          select: {
            id: true,
            name: true,
            username: true,
            email: true,
            role: true,
            phone: true,
            active: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        }),
      'staff-list'
    ),
    listStaffIdsWithPins(client),
  ]);
  return rows.map((row) => formatStaffRow(row, pinIds.has(row.id)));
}

export async function addStaffMemberSql(data: {
  name: string;
  username?: string;
  email?: string;
  password?: string;
  pin?: string;
  passwordHash?: string;
  role?: string;
  phone?: string;
}): Promise<any> {
  const name = String(data?.name || '').trim();
  if (!name) throw new Error('اسم الموظف مطلوب');

  let hashedPin: string | null = null;
  if (data.pin !== undefined && String(data.pin).trim().length > 0) {
    const cleanPin = String(data.pin).trim();
    if (!isValidPinFormat(cleanPin)) {
      throw new Error('رمز الدخول السريع (PIN) يجب أن يتكون من 4 إلى 6 أرقام');
    }
    hashedPin = hashPassword(cleanPin);
  }

  let storedPasswordHash = '';
  if (typeof data.password === 'string' && data.password.length > 0) {
    storedPasswordHash = hashPassword(data.password);
  } else if (typeof data.passwordHash === 'string' && data.passwordHash.trim().length > 0) {
    // Never persist raw plaintext passed via legacy passwordHash field
    storedPasswordHash = isHashedPassword(data.passwordHash)
      ? data.passwordHash.trim()
      : hashPassword(data.passwordHash);
  } else if (hashedPin) {
    storedPasswordHash = hashedPin;
  }

  const client = await ensureDbReady();
  const usernameBase = (data.username || data.email || name.replace(/\s+/g, '_')).trim();
  const username = usernameBase || `staff_${crypto.randomBytes(4).toString('hex')}`;
  const normalizedRole = normalizeStaffRole(data.role || 'TECHNICIAN');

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
          passwordHash: storedPasswordHash,
          role: normalizedRole,
          phone: data.phone ?? null,
          active: true,
        },
        select: {
          id: true,
          name: true,
          username: true,
          email: true,
          role: true,
          phone: true,
          active: true,
          createdAt: true,
        },
      });
    },
    'staff-create'
  );

  if (hashedPin) {
    await setKvValueSql(`${STAFF_PIN_KV_PREFIX}${created.id}`, hashedPin, client);
  }

  return formatStaffRow(created, Boolean(hashedPin));
}

export async function updateStaffMemberSql(
  id: string,
  data: Partial<{
    name: string;
    username: string;
    email: string | null;
    role: string;
    phone: string | null;
    active: boolean;
    password: string;
    pin: string | null;
    passwordHash: string;
  }>
): Promise<any | null> {
  const client = await ensureDbReady();

  let pinUpdateMode: 'UNCHANGED' | 'SET' | 'CLEAR' = 'UNCHANGED';
  let hashedPin: string | null = null;
  if (data.pin !== undefined) {
    if (data.pin === null || String(data.pin).trim() === '') {
      pinUpdateMode = 'CLEAR';
    } else {
      const cleanPin = String(data.pin).trim();
      if (!isValidPinFormat(cleanPin)) {
        throw new Error('رمز الدخول السريع (PIN) يجب أن يتكون من 4 إلى 6 أرقام');
      }
      hashedPin = hashPassword(cleanPin);
      pinUpdateMode = 'SET';
    }
  }

  let shouldRevokeSessions = false;

  const updated = await withSqliteRetry(
    async () => {
      const existing = await client.staff.findUnique({ where: { id } });
      if (!existing) return null;

      let nextPasswordHash = existing.passwordHash;
      let credentialChanged = false;

      if (typeof data.password === 'string' && data.password.length > 0) {
        nextPasswordHash = hashPassword(data.password);
        credentialChanged = true;
      } else if (typeof data.passwordHash === 'string') {
        const trimmedHash = data.passwordHash.trim();
        nextPasswordHash =
          trimmedHash.length === 0
            ? ''
            : isHashedPassword(trimmedHash)
            ? trimmedHash
            : hashPassword(trimmedHash);
        credentialChanged = true;
      } else if (pinUpdateMode === 'SET' && hashedPin && !existing.passwordHash) {
        nextPasswordHash = hashedPin;
      }

      const nextRole =
        data.role !== undefined ? normalizeStaffRole(data.role) : normalizeStaffRole(existing.role);
      const nextActive = data.active !== undefined ? Boolean(data.active) : existing.active;

      const deactivated = nextActive === false && existing.active !== false;
      const roleDowngraded = data.role !== undefined && isRoleDowngrade(existing.role, nextRole);
      const roleChanged = data.role !== undefined && nextRole !== normalizeStaffRole(existing.role);

      shouldRevokeSessions =
        credentialChanged || pinUpdateMode !== 'UNCHANGED' || deactivated || roleDowngraded || roleChanged;

      return client.staff.update({
        where: { id },
        data: {
          name: data.name !== undefined ? String(data.name).trim() : existing.name,
          username: data.username !== undefined ? String(data.username).trim() : existing.username,
          email: data.email !== undefined ? (data.email ?? null) : existing.email,
          role: nextRole,
          phone: data.phone !== undefined ? (data.phone ?? null) : existing.phone,
          active: nextActive,
          passwordHash: nextPasswordHash,
        },
        select: {
          id: true,
          name: true,
          username: true,
          email: true,
          role: true,
          phone: true,
          active: true,
          createdAt: true,
        },
      });
    },
    'staff-update'
  );

  if (!updated) return null;

  if (pinUpdateMode === 'SET' && hashedPin) {
    await setKvValueSql(`${STAFF_PIN_KV_PREFIX}${id}`, hashedPin, client);
  } else if (pinUpdateMode === 'CLEAR') {
    await deleteStaffPinKv(client, id);
  }

  if (shouldRevokeSessions) {
    await revokeAllSessionsForUserSql(id);
  }

  const pinIds = await listStaffIdsWithPins(client);
  return formatStaffRow(updated, pinIds.has(id));
}

export async function deleteStaffMemberSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  const existing = await withSqliteRetry(
    () => client.staff.findUnique({ where: { id }, select: { id: true } }),
    'staff-delete-lookup'
  );
  if (!existing) return false;

  await revokeAllSessionsForUserSql(id);
  await deleteStaffPinKv(client, id);

  await withSqliteRetry(() => client.staff.delete({ where: { id } }), 'staff-delete');
  return true;
}
