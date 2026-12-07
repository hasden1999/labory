import crypto from 'crypto';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../sqliteLock';
import { recordAuditLogInTx } from './auditRepo';
import { ensureDbReady, toIsoString } from './dbMode';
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

async function upsertStaffPinKvInTx(tx: any, staffId: string, hashedPin: string): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
     ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
    `${STAFF_PIN_KV_PREFIX}${staffId}`,
    JSON.stringify(hashedPin),
    Date.now()
  );
}

async function deleteStaffPinKvInTx(tx: any, staffId: string): Promise<void> {
  await tx.$executeRawUnsafe(
    'DELETE FROM "SystemKV" WHERE "key" = ?;',
    `${STAFF_PIN_KV_PREFIX}${staffId}`
  );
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

  // AUD-97 / AUD-99: Atomic Staff + SystemKV PIN + AuditLog in ONE transaction
  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existingByUsername = await tx.staff.findUnique({ where: { username }, select: { id: true } });
        const finalUsername = existingByUsername
          ? `${username}_${crypto.randomBytes(2).toString('hex')}`
          : username;

        const row = await tx.staff.create({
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

        if (hashedPin) {
          await upsertStaffPinKvInTx(tx, row.id, hashedPin);
        }

        await recordAuditLogInTx(tx, {
          action: 'CREATE',
          entity: 'STAFF',
          entityId: row.id,
          details: `إضافة موظف جديد: ${row.name} (${row.username}) بصلاحية ${row.role}`,
        });

        return row;
      }, SQLITE_TX_OPTIONS),
    'staff-create'
  );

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

  // AUD-97 / AUD-99: Atomic Staff update + SystemKV PIN + Session revocation + AuditLog in ONE transaction
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.staff.findUnique({ where: { id } });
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

        const shouldRevokeSessions =
          credentialChanged || pinUpdateMode !== 'UNCHANGED' || deactivated || roleDowngraded || roleChanged;

        const saved = await tx.staff.update({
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

        if (pinUpdateMode === 'SET' && hashedPin) {
          await upsertStaffPinKvInTx(tx, id, hashedPin);
        } else if (pinUpdateMode === 'CLEAR') {
          await deleteStaffPinKvInTx(tx, id);
        }

        if (shouldRevokeSessions) {
          await revokeAllSessionsForUserSql(id, tx);
        }

        await recordAuditLogInTx(tx, {
          action: 'UPDATE',
          entity: 'STAFF',
          entityId: saved.id,
          details: `تحديث بيانات الموظف: ${saved.name} (${saved.role}، نشط: ${saved.active ? 'نعم' : 'لا'})`,
        });

        return saved;
      }, SQLITE_TX_OPTIONS),
    'staff-update'
  );

  if (!updated) return null;

  const pinIds = await listStaffIdsWithPins(client);
  return formatStaffRow(updated, pinIds.has(id));
}

/**
 * AUD-20 / AUD-97: Soft-disables a staff account (`active = false`) instead of hard-deleting it,
 * atomically revoking all sessions, removing its PIN hash, and logging the deactivation to AuditLog.
 * Preserves historical audit attribution (SampleTest.enteredById / verifiedById / AuditLog.userId).
 */
export async function deleteStaffMemberSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  return withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.staff.findFirst({
          where: { id: String(id), active: true },
          select: { id: true, name: true, username: true, role: true },
        });
        if (!existing) return false;

        await revokeAllSessionsForUserSql(existing.id, tx);
        await deleteStaffPinKvInTx(tx, existing.id);
        await tx.staff.update({
          where: { id: existing.id },
          data: { active: false },
        });
        await recordAuditLogInTx(tx, {
          action: 'DELETE',
          entity: 'STAFF',
          entityId: existing.id,
          details: `تعطيل/أرشفة حساب الموظف: ${existing.name} (${existing.username})`,
        });
        return true;
      }, SQLITE_TX_OPTIONS),
    'staff-soft-disable'
  );
}
