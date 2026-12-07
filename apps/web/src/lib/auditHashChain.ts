import crypto from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';

export const AUDIT_CHAIN_GENESIS = 'GENESIS';

export interface AuditHashFields {
  prevHash: string;
  action: string;
  entity: string;
  entityId: string;
  details: string | null;
  userId: string | null;
  userName: string | null;
  ipAddress: string | null;
  createdAtIso: string;
}

export interface AuditChainVerificationResult {
  valid: boolean;
  totalRows: number;
  chainedRows: number;
  legacyUnchainedRows: number;
  firstBrokenId: string | null;
  firstBrokenReason: 'PREV_HASH_MISMATCH' | 'ROW_HASH_MISMATCH' | 'UNCHAINED_GAP' | null;
}

function toCanonicalIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'bigint') {
    return new Date(Number(value)).toISOString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{10,16}$/.test(trimmed)) {
      const n = Number(trimmed);
      return new Date(n < 1e11 ? n * 1000 : n).toISOString();
    }
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
    return trimmed;
  }
  return '';
}

/**
 * Computes the canonical SHA-256 tamper-evident hash for an AuditLog row (Batch 3B / AUD-80).
 */
export function computeAuditRowHash(fields: AuditHashFields): string {
  const payload = JSON.stringify([
    'labryo-audit-v1',
    fields.prevHash,
    fields.action,
    fields.entity,
    fields.entityId,
    fields.details ?? '',
    fields.userId ?? '',
    fields.userName ?? '',
    fields.ipAddress ?? '',
    fields.createdAtIso,
  ]);
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

/**
 * Resolves the latest chained AuditLog `rowHash` ordered strictly by SQLite `rowid DESC`
 * so concurrent / same-millisecond writes always chain linearly without forks.
 */
export async function getLatestAuditRowHashInTx(
  tx: Pick<Prisma.TransactionClient, '$queryRawUnsafe'>
): Promise<string> {
  const rows = await tx.$queryRawUnsafe<Array<{ rowHash: string | null }>>(
    'SELECT "rowHash" FROM "AuditLog" WHERE "rowHash" IS NOT NULL ORDER BY rowid DESC LIMIT 1;'
  );
  if (Array.isArray(rows) && rows.length > 0 && rows[0]?.rowHash) {
    return String(rows[0].rowHash);
  }
  return AUDIT_CHAIN_GENESIS;
}

export interface ChainedAuditRowPayload {
  action: string;
  entity: string;
  entityId: string;
  details: string | null;
  userId: string | null;
  userName: string | null;
  ipAddress: string | null;
}

/**
 * Inserts a new AuditLog row chained cryptographically to the previous row inside an active
 * Prisma transaction (or client). Always passes an explicit millisecond `createdAt` so the
 * stored timestamp and hashed `createdAtIso` match bit-for-bit on verification.
 */
export async function createChainedAuditLogInTx(
  tx: Prisma.TransactionClient,
  payload: ChainedAuditRowPayload
) {
  const prevHash = await getLatestAuditRowHashInTx(tx);
  const createdAt = new Date(Date.now());
  const rowHash = computeAuditRowHash({
    prevHash,
    action: payload.action,
    entity: payload.entity,
    entityId: payload.entityId,
    details: payload.details,
    userId: payload.userId,
    userName: payload.userName,
    ipAddress: payload.ipAddress,
    createdAtIso: createdAt.toISOString(),
  });

  return tx.auditLog.create({
    data: {
      action: payload.action,
      entity: payload.entity,
      entityId: payload.entityId,
      details: payload.details,
      userId: payload.userId,
      userName: payload.userName,
      ipAddress: payload.ipAddress,
      prevHash,
      rowHash,
      createdAt,
    },
  });
}

/**
 * Verifies the cryptographic SHA-256 hash chain across all AuditLog rows in strict SQLite
 * insertion (`rowid ASC`) order.
 *
 * - Legacy pre-v151 rows (both `prevHash` and `rowHash` NULL) before the first chained row
 *   are counted in `legacyUnchainedRows` without invalidating the chain.
 * - Any tampering (modified details/actor/timestamp, deleted row breaking `prevHash`, or
 *   injected unchained row after chain start) sets `valid: false` and reports the exact row.
 */
export async function verifyAuditLogChainInDb(
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  options?: { batchSize?: number }
): Promise<AuditChainVerificationResult> {
  const batchSize = Math.max(100, Math.min(options?.batchSize ?? 1000, 5000));
  let cursorRowId = 0;
  let totalRows = 0;
  let chainedRows = 0;
  let legacyUnchainedRows = 0;
  let chainStarted = false;
  let expectedPrevHash = AUDIT_CHAIN_GENESIS;

  while (true) {
    const rows = await client.$queryRawUnsafe<
      Array<{
        _rowid: number | bigint;
        id: string;
        action: string;
        entity: string;
        entityId: string;
        details: string | null;
        userId: string | null;
        userName: string | null;
        ipAddress: string | null;
        prevHash: string | null;
        rowHash: string | null;
        createdAt: unknown;
      }>
    >(
      `SELECT rowid AS _rowid, "id", "action", "entity", "entityId", "details",
              "userId", "userName", "ipAddress", "prevHash", "rowHash", "createdAt"
       FROM "AuditLog"
       WHERE rowid > ?
       ORDER BY rowid ASC
       LIMIT ?;`,
      cursorRowId,
      batchSize
    );

    if (!Array.isArray(rows) || rows.length === 0) break;

    for (const row of rows) {
      cursorRowId = Number(row._rowid);
      totalRows += 1;

      const hasPrev = row.prevHash !== null && row.prevHash !== undefined && String(row.prevHash) !== '';
      const hasRow = row.rowHash !== null && row.rowHash !== undefined && String(row.rowHash) !== '';

      if (!hasPrev && !hasRow) {
        if (!chainStarted) {
          legacyUnchainedRows += 1;
          continue;
        }
        return {
          valid: false,
          totalRows,
          chainedRows,
          legacyUnchainedRows,
          firstBrokenId: String(row.id),
          firstBrokenReason: 'UNCHAINED_GAP',
        };
      }

      chainStarted = true;
      chainedRows += 1;

      if (!hasPrev || String(row.prevHash) !== expectedPrevHash) {
        return {
          valid: false,
          totalRows,
          chainedRows,
          legacyUnchainedRows,
          firstBrokenId: String(row.id),
          firstBrokenReason: 'PREV_HASH_MISMATCH',
        };
      }

      const recomputed = computeAuditRowHash({
        prevHash: String(row.prevHash),
        action: String(row.action || ''),
        entity: String(row.entity || ''),
        entityId: String(row.entityId || ''),
        details: row.details != null ? String(row.details) : null,
        userId: row.userId != null ? String(row.userId) : null,
        userName: row.userName != null ? String(row.userName) : null,
        ipAddress: row.ipAddress != null ? String(row.ipAddress) : null,
        createdAtIso: toCanonicalIso(row.createdAt),
      });

      if (!hasRow || recomputed !== String(row.rowHash)) {
        return {
          valid: false,
          totalRows,
          chainedRows,
          legacyUnchainedRows,
          firstBrokenId: String(row.id),
          firstBrokenReason: 'ROW_HASH_MISMATCH',
        };
      }

      expectedPrevHash = String(row.rowHash);
    }

    if (rows.length < batchSize) break;
  }

  return {
    valid: true,
    totalRows,
    chainedRows,
    legacyUnchainedRows,
    firstBrokenId: null,
    firstBrokenReason: null,
  };
}
