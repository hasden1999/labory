/**
 * Batch 6 (AUD-26): Global Node.js process error guards for Next.js runtime.
 * Prevents unhandled Promise rejections (e.g. transient Baileys/WhatsApp, network,
 * or timer errors) from crashing the entire Next.js server process in Node 18/20+.
 */

const HANDLERS_SYMBOL = Symbol.for('labryo.globalProcessErrorHandlersInstalled');

function sanitizeErrorSummary(err: unknown): string {
  try {
    if (err instanceof Error) {
      const firstLine = String(err.message || err.name || 'Error').split(/\r?\n/)[0].slice(0, 260);
      return `${err.name}: ${firstLine}`;
    }
    return String(err ?? 'Unknown error').split(/\r?\n/)[0].slice(0, 260);
  } catch {
    return 'Unserializable error';
  }
}

export function registerGlobalProcessErrorHandlers(): boolean {
  if (typeof process === 'undefined' || typeof process.on !== 'function') {
    return false;
  }
  const g = globalThis as Record<PropertyKey, unknown>;
  if (g[HANDLERS_SYMBOL]) {
    return true;
  }
  g[HANDLERS_SYMBOL] = true;

  process.on('unhandledRejection', (reason) => {
    // Log sanitized summary without crashing the lab server process on transient rejections
    console.error('[Labryo Runtime] Unhandled Promise Rejection caught:', sanitizeErrorSummary(reason));
  });

  process.on('uncaughtExceptionMonitor', (err, origin) => {
    console.error(
      `[Labryo Runtime] Uncaught Exception (${String(origin || 'uncaughtException')}):`,
      sanitizeErrorSummary(err)
    );
  });

  return true;
}

export function areGlobalProcessErrorHandlersRegistered(): boolean {
  const g = globalThis as Record<PropertyKey, unknown>;
  return Boolean(g[HANDLERS_SYMBOL]);
}
