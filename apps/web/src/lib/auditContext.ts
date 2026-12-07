import { AsyncLocalStorage } from 'async_hooks';
import { Prisma } from '@prisma/client';
import {
  extractCookieFromHeader,
  getAuthModeSql,
  getCurrentSessionUser,
  isInternalAuthorizedRequest,
  isRequestFromLoopback,
} from './authSession';
import { getVerifiedClientIpSync } from './trustedPeerIpNode';
import { isDeviceTokenActive } from './networkDeviceManager';
import { createChainedAuditLogInTx } from './auditHashChain';

/**
 * Request-scoped verified audit identity (AUD-32).
 *
 * Route handlers run store mutations that record audit rows deep inside the
 * domain layer. Instead of threading a user object through every function
 * signature, the handler runs inside an AsyncLocalStorage scope populated
 * exclusively from verified SQLite sessions, verified loopback in SINGLE_USER,
 * or verified paired device tokens — NEVER from unsigned JWT payloads or
 * spoofable client forwarding headers.
 */
export interface AuditActor {
  userId?: string | null;
  userName?: string | null;
  ipAddress?: string | null;
}

const auditStorage = new AsyncLocalStorage<AuditActor>();

export function getAuditActor(): AuditActor {
  return auditStorage.getStore() || {};
}

export function hasActiveAuditActorScope(): boolean {
  return auditStorage.getStore() !== undefined;
}

export function runWithAuditActor<T>(actor: AuditActor, fn: () => T): T {
  return auditStorage.run(actor, fn);
}

/**
 * Resolves the verified audit actor for an incoming HTTP request (AUD-32).
 *
 * - Always verifies the signed `labryo_session` cookie against SQLite `Session` & `Staff`.
 * - Never decodes unsigned `Authorization: Bearer` base64 tokens.
 * - Uses `getVerifiedClientIpSync(request)` (HMAC trusted proxy / real socket IP).
 * - Only falls back to `single_operator` on verified loopback when `authMode === 'SINGLE_USER'`.
 */
export async function auditActorFromRequest(request: Request): Promise<AuditActor> {
  const peerIp = getVerifiedClientIpSync(request);

  if (isInternalAuthorizedRequest(request)) {
    return {
      userId: 'internal_renderer',
      userName: 'النظام الداخلي',
      ipAddress: '127.0.0.1',
    };
  }

  const sessionUser = await getCurrentSessionUser(request);
  if (sessionUser) {
    return {
      userId: sessionUser.id,
      userName: sessionUser.name || sessionUser.username,
      ipAddress: peerIp,
    };
  }

  const authMode = await getAuthModeSql();
  if (authMode === 'SINGLE_USER') {
    if (isRequestFromLoopback(request)) {
      return {
        userId: 'single_operator',
        userName: 'مدير المختبر',
        ipAddress: peerIp,
      };
    }

    const deviceToken =
      request.headers.get('x-device-token') ||
      extractCookieFromHeader(request.headers.get('cookie'), 'labryo_device_token');
    const deviceCheck = isDeviceTokenActive(deviceToken);
    if (deviceCheck.active && deviceCheck.device) {
      return {
        userId: `device:${deviceCheck.device.id}`,
        userName: deviceCheck.device.name,
        ipAddress: peerIp,
      };
    }
  }

  // Unauthenticated or forged-header request: explicit null identity (never spoofed or defaulted).
  return {
    userId: null,
    userName: null,
    ipAddress: peerIp,
  };
}

/**
 * Runs `fn` with the verified identity extracted from `request` (AUD-32).
 */
export async function withAuditActor<T>(
  request: Request,
  fn: () => Promise<T> | T
): Promise<T> {
  const actor = await auditActorFromRequest(request);
  return await auditStorage.run(actor, fn);
}

export interface ClinicalAuditTxInput {
  action: string;
  entity: string;
  entityId: string;
  details?: string | Record<string, any> | null;
  userId?: string | null;
  userName?: string | null;
  ipAddress?: string | null;
}

function serializeClinicalAuditDetails(
  details: string | Record<string, any> | null | undefined
): string | null {
  if (details == null) return null;
  if (typeof details === 'string') return details;
  try {
    return JSON.stringify(details);
  } catch {
    return String(details);
  }
}

/**
 * Mandatory atomic clinical audit log writer inside an active Prisma transaction (AUD-80).
 *
 * Unlike the best-effort `recordAuditLogInTx`, this helper does NOT swallow write errors:
 * if inserting the audit record fails, the surrounding clinical transaction rolls back so
 * no un-audited clinical mutation can commit silently.
 */
export async function requireClinicalAuditInTx(
  tx: Prisma.TransactionClient,
  input: ClinicalAuditTxInput
): Promise<void> {
  const inScope = hasActiveAuditActorScope();
  const actor = getAuditActor();
  const userId =
    input.userId !== undefined
      ? input.userId
      : inScope
        ? (actor.userId ?? null)
        : 'single_operator';
  const userName =
    input.userName !== undefined
      ? input.userName
      : inScope
        ? (actor.userName ?? null)
        : 'مدير المختبر';
  const ipAddress =
    input.ipAddress !== undefined
      ? input.ipAddress
      : inScope
        ? (actor.ipAddress ?? null)
        : '127.0.0.1';

  await createChainedAuditLogInTx(tx, {
    action: String(input.action),
    entity: String(input.entity),
    entityId: String(input.entityId),
    details: serializeClinicalAuditDetails(input.details),
    userId: userId ?? null,
    userName: userName ?? null,
    ipAddress: ipAddress ?? null,
  });
}
