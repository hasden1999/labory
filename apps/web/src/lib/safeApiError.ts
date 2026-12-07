import { NextResponse } from 'next/server';
import { isDiskFullError } from './atomicFile';

const SENSITIVE_ERROR_PATTERNS = [
  /prisma/i,
  /sqlite/i,
  /sql\s*error/i,
  /unique constraint/i,
  /foreign key constraint/i,
  /invalid\s+`?prisma\./i,
  /ENOENT|EACCES|EPERM|EISDIR|EBUSY|EMFILE/i,
  /[A-Za-z]:\\[^\s]+/,
  /\/(?:Users|home|var|etc|app|opt)\/[^\s]+/,
  /\bat\s+[^\n]+\([^)]+:\d+:\d+\)/,
];

/**
 * Checks whether an error message contains raw internal database/filesystem/stack details
 * that must never be exposed to HTTP clients (AUD-92).
 */
export function isInternalErrorMessage(msg: string): boolean {
  if (!msg || typeof msg !== 'string') return false;
  if (msg.length > 320 || msg.includes('\n')) return true;
  return SENSITIVE_ERROR_PATTERNS.some((re) => re.test(msg));
}

/**
 * Redacts obvious sensitive fragments (tokens, keys, paths, stack lines) before server logging.
 */
export function sanitizeServerLogError(err: unknown): string {
  const raw =
    err instanceof Error
      ? `${err.name}: ${err.message}`
      : typeof err === 'string'
        ? err
        : String(err ?? 'Unknown error');
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/ls1\.[0-9a-f]+\.[0-9a-f]+/gi, 'ls1.[REDACTED]')
    .replace(/lab_[0-9a-f]{20,}/gi, 'lab_[REDACTED]')
    .replace(/scrypt\$[0-9a-f]+\$[0-9a-f]+/gi, 'scrypt$[REDACTED]')
    .slice(0, 600);
}

export interface SafeApiErrorOptions {
  status?: number;
  code?: string;
  logTag?: string;
  /**
   * When true, allows passing through short, non-internal Arabic/domain error messages
   * (e.g. validation or business rule errors thrown by repos) while still blocking any
   * Prisma/SQLite/filesystem/stack leak.
   */
  allowSafeMessage?: boolean;
  headers?: Record<string, string>;
}

/**
 * Returns a clean, user-safe JSON error response without leaking Prisma, SQLite,
 * filesystem paths, or stack traces to API callers (AUD-92).
 */
export function safeApiErrorResponse(
  err: unknown,
  fallbackMessage: string,
  options: SafeApiErrorOptions = {}
): NextResponse {
  const tag = options.logTag ? `[${options.logTag}]` : '[API Error]';
  console.error(tag, sanitizeServerLogError(err));

  if (isDiskFullError(err)) {
    const rawMsg = err instanceof Error ? err.message : '';
    const safeDiskMsg =
      rawMsg && !isInternalErrorMessage(rawMsg)
        ? rawMsg
        : 'مساحة القرص ممتلئة — يرجى تفريغ مساحة كافية على القرص والمحاولة مجدداً.';
    return NextResponse.json(
      {
        success: false,
        error: 'DISK_FULL_ERROR',
        message: safeDiskMsg,
      },
      {
        status: 507,
        headers: {
          'Cache-Control': 'no-store',
          ...(options.headers || {}),
        },
      }
    );
  }

  // Batch 7B (AUD-31 / AUD-123): Typed clinical post-print lock & amendment validation errors
  const errCode = typeof (err as any)?.code === 'string' ? String((err as any).code) : '';
  if (errCode === 'LOCKED_AFTER_PRINT') {
    const rawMsg = err instanceof Error ? err.message : '';
    const safeLockMsg =
      rawMsg && !isInternalErrorMessage(rawMsg)
        ? rawMsg
        : 'التقرير الطبي مقفل بعد الطباعة أو الاعتماد. لتعديل النتائج يرجى استخدام التعديل الرسمي (إصدار تقرير منقّح) مع ذكر السبب.';
    return NextResponse.json(
      {
        success: false,
        code: 'LOCKED_AFTER_PRINT',
        error: 'LOCKED_AFTER_PRINT',
        message: safeLockMsg,
      },
      {
        status: 409,
        headers: {
          'Cache-Control': 'no-store',
          ...(options.headers || {}),
        },
      }
    );
  }
  if (errCode === 'INVALID_AMENDMENT_REASON' || errCode === 'EMPTY_AMENDMENT') {
    const rawMsg = err instanceof Error ? err.message : '';
    const safeMsg =
      rawMsg && !isInternalErrorMessage(rawMsg) ? rawMsg : fallbackMessage;
    return NextResponse.json(
      {
        success: false,
        code: errCode,
        error: errCode,
        message: safeMsg,
      },
      {
        status: 400,
        headers: {
          'Cache-Control': 'no-store',
          ...(options.headers || {}),
        },
      }
    );
  }

  const status = options.status ?? 500;

  let clientMessage = fallbackMessage;
  if (options.allowSafeMessage) {
    const rawMsg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
    const trimmed = rawMsg.trim();
    if (trimmed.length > 0 && !isInternalErrorMessage(trimmed)) {
      clientMessage = trimmed;
    }
  }

  return NextResponse.json(
    {
      success: false,
      ...(options.code ? { error: options.code } : {}),
      message: clientMessage,
    },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        ...(options.headers || {}),
      },
    }
  );
}
