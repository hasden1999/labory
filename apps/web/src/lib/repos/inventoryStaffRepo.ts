import crypto from 'crypto';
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

export {
  addInventoryItemSql,
  computeTestRecipeCostMapInTx,
  deductReagentsForCompletedTestsInTx,
  deductReagentsInTx,
  deleteInventoryItemSql,
  deleteTestReagentRecipeSql,
  dispenseInventorySql,
  disposeExpiredLotSql,
  getInventoryAlertsSql,
  listInventoryItemsSql,
  listInventoryLotsSql,
  listInventoryTransactionsSql,
  listTestReagentRecipesSql,
  openInventoryVialSql,
  receiveInventoryLotSql,
  refundReagentsForSampleTestsInTx,
  updateInventoryItemSql,
  upsertTestReagentRecipeSql,
  type InventoryAlertsSummary,
  type InventoryAlertSeverity,
  type InventoryDispenseReason,
  type InventoryFinanceMode,
  type ReagentDeductionAlert,
} from './inventoryRepo';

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
