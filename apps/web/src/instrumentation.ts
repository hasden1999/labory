import { registerGlobalProcessErrorHandlers } from './lib/processErrorHandlers';

/**
 * Next.js Instrumentation hook (AUD-26).
 * Registers Node.js runtime error guards on server startup.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs' || !process.env.NEXT_RUNTIME) {
    registerGlobalProcessErrorHandlers();
  }
}
