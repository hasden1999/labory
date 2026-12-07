import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { closeSharedBrowser } from '@/lib/puppeteerLauncher';
import { isVerifiedLoopbackRequestSync } from '@/lib/trustedPeerIpNode';
import { isTrustedProxyEnforced } from '@/lib/trustedPeerIp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeSecretEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAuthorizedShutdownRequest(request: Request): boolean {
  if (!isVerifiedLoopbackRequestSync(request)) {
    return false;
  }

  const expectedSecret = String(process.env.LABRYO_DEVICE_SECRET || '').trim();
  const providedSecret = String(request.headers.get('x-labryo-bridge-secret') || '').trim();

  // Fail closed when bridge secret is configured, proxy is active, or running in production
  if (expectedSecret) {
    return safeSecretEquals(providedSecret, expectedSecret);
  }
  if (isTrustedProxyEnforced() || process.env.NODE_ENV === 'production') {
    return false;
  }
  // In isolated unit/dev tests without LABRYO_DEVICE_SECRET, still reject arbitrary non-empty secret headers
  if (providedSecret) {
    return false;
  }
  return true;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, timeoutMs);

    promise
      .then((value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

function closeActiveGlobalSockets(): void {
  const g = globalThis as any;

  // 1. Embedded analyzer TCP fallback clients & timer (if active)
  if (g.__webTcpClientTimer) {
    try {
      clearInterval(g.__webTcpClientTimer);
    } catch {}
    g.__webTcpClientTimer = undefined;
  }
  if (g.__webTcpClients && typeof g.__webTcpClients.values === 'function') {
    for (const conn of Array.from(g.__webTcpClients.values()) as any[]) {
      try {
        conn?.socket?.destroy?.();
      } catch {}
    }
    try {
      g.__webTcpClients.clear?.();
    } catch {}
  }

  // 2. WhatsApp Baileys socket & ALL reconnect/slowRecovery timers if active (AUD-108)
  const waEngine = g.__labryoWhatsAppWebEngine;
  if (waEngine) {
    try {
      if (typeof waEngine.shutdown === 'function') {
        waEngine.shutdown();
      } else {
        waEngine.socketGeneration = (waEngine.socketGeneration || 0) + 1;
        if (waEngine.reconnectTimer) {
          clearTimeout(waEngine.reconnectTimer);
          waEngine.reconnectTimer = null;
        }
        if (waEngine.stableOpenTimer) {
          clearTimeout(waEngine.stableOpenTimer);
          waEngine.stableOpenTimer = null;
        }
        if (waEngine.slowRecoveryTimer) {
          clearTimeout(waEngine.slowRecoveryTimer);
          waEngine.slowRecoveryTimer = null;
        }
        if (waEngine.sock) {
          waEngine.sock.ev?.removeAllListeners?.('connection.update');
          waEngine.sock.ev?.removeAllListeners?.('creds.update');
          waEngine.sock.end?.(undefined);
          waEngine.sock = null;
        }
      }
    } catch {}
  }

  // 3. Actively close & clear all SSE client streams/heartbeat timers (AUD-107)
  if (g.__labryoNetworkState?.sseClosers && typeof g.__labryoNetworkState.sseClosers.values === 'function') {
    for (const closeFn of Array.from(g.__labryoNetworkState.sseClosers.values()) as Array<() => void>) {
      try {
        closeFn();
      } catch {}
    }
    try {
      g.__labryoNetworkState.sseClosers.clear?.();
    } catch {}
  }
  if (g.__labryoNetworkState?.sseClients) {
    try {
      g.__labryoNetworkState.sseClients.clear?.();
    } catch {}
  }
}

interface ShutdownSummary {
  flushedStore: boolean;
  dbClosed: boolean;
  socketsClosed: boolean;
}

async function performGracefulShutdown(): Promise<ShutdownSummary> {
  const summary: ShutdownSummary = {
    flushedStore: false,
    dbClosed: false,
    socketsClosed: false,
  };

  const g = globalThis as any;

  // 1. Close active sockets & shared headless browser within 2000ms budget with SIGKILL fallback (AUD-67)
  closeActiveGlobalSockets();
  await withTimeout(
    closeSharedBrowser({ waitForIdleMs: 300, forceKillAfterMs: 1400 }),
    2000,
    undefined
  );
  summary.socketsClosed = true;

  // 2. Checkpoint SQLite WAL (TRUNCATE) and disconnect / release writer lock cleanly if initialized
  if (g.prisma || g.walInitialized || g.__labryoSqliteLockState) {
    await withTimeout(
      (async () => {
        try {
          const prismaMod = (await import('@/lib/prisma')) as {
            shutdownDbCleanly?: () => Promise<void>;
            checkpointDbWAL?: (mode?: 'PASSIVE' | 'TRUNCATE') => Promise<void>;
          };
          if (typeof prismaMod.shutdownDbCleanly === 'function') {
            await prismaMod.shutdownDbCleanly();
            summary.dbClosed = true;
          } else if (typeof prismaMod.checkpointDbWAL === 'function') {
            await prismaMod.checkpointDbWAL('TRUNCATE');
            summary.dbClosed = true;
          }
        } catch (err) {
          console.warn('[Internal Shutdown] DB shutdown warning:', err);
        }
      })(),
      3000,
      undefined
    );
  }

  return summary;
}

export async function POST(request: Request) {
  if (!isAuthorizedShutdownRequest(request)) {
    return NextResponse.json(
      { ok: false, error: 'Forbidden: loopback + internal bridge secret required' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let body: { exit?: boolean; source?: string } | null = null;
  try {
    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      body = await request.json();
    }
  } catch {
    body = null;
  }

  const g = globalThis as any;
  if (!g.__labInternalShutdownPromise) {
    g.__labInternalShutdownPromise = performGracefulShutdown().finally(() => {
      // Allow re-invocation in tests or if process remains alive
      setTimeout(() => {
        if (g.__labInternalShutdownPromise) {
          g.__labInternalShutdownPromise = null;
        }
      }, 200).unref?.();
    });
  }

  const summary = await withTimeout<ShutdownSummary>(
    g.__labInternalShutdownPromise,
    5000,
    { flushedStore: false, dbClosed: false, socketsClosed: true }
  );

  let shouldExitProcess = request.headers.get('x-labryo-exit') === '1' || body?.exit === true;
  if (!shouldExitProcess) {
    try {
      shouldExitProcess = new URL(request.url).searchParams.get('exit') === '1';
    } catch {}
  }

  if (shouldExitProcess && typeof process !== 'undefined' && typeof process.exit === 'function') {
    setTimeout(() => {
      try {
        process.exit(0);
      } catch {}
    }, 40);
  }

  return NextResponse.json(
    { ok: true, ...summary },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
