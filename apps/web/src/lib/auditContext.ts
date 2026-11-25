import { AsyncLocalStorage } from 'async_hooks';

/**
 * Request-scoped audit identity.
 *
 * Route handlers run store mutations that record audit rows deep inside the
 * domain layer. Instead of threading a user object through every function
 * signature (and breaking the existing contracts), the handler runs inside an
 * AsyncLocalStorage scope and the audit recorder reads the actor from there.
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

export function runWithAuditActor<T>(actor: AuditActor, fn: () => T): T {
  return auditStorage.run(actor, fn);
}

function decodeJwtPayload(token: string): any | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = Buffer.from(padded, 'base64').toString('utf-8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(',')[0].trim();
  return first || null;
}

/**
 * Builds the audit actor from the incoming request. The API already sends the
 * JWT in `Authorization: Bearer <token>`, so no contract change is required.
 */
export function auditActorFromRequest(request: Request): AuditActor {
  const auth = request.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  const payload = decodeJwtPayload(token);

  const ipAddress =
    firstHeaderValue(request.headers.get('x-forwarded-for')) ||
    firstHeaderValue(request.headers.get('x-real-ip')) ||
    null;

  return {
    userId: payload?.id || payload?.userId || payload?.sub || null,
    userName: payload?.name || payload?.username || payload?.userName || null,
    ipAddress,
  };
}

/** Runs `fn` with the identity extracted from `request`. */
export function withAuditActor<T>(request: Request, fn: () => T): T {
  return runWithAuditActor(auditActorFromRequest(request), fn);
}
