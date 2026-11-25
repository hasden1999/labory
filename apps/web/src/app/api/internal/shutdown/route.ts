import { NextResponse } from 'next/server';
import { closeSharedBrowser } from '@/lib/puppeteerLauncher';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost']);
const STRICT_PROXY_HEADERS = [
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
];
const NEXT_HDR_XFF = 'x-forwarded-for';
const NEXT_HDR_XFH = 'x-forwarded-host';
const NEXT_HDR_XFP = 'x-forwarded-port';
const NEXT_HDR_XFPR = 'x-forwarded-proto';

function hasDisallowedForwardingHeaders(headers: Headers, rawHost: string | null): boolean {
  for (const headerName of STRICT_PROXY_HEADERS) {
    const val = headers.get(headerName);
    if (val && val.trim().length > 0) return true;
  }
  const xff = (headers.get(NEXT_HDR_XFF) || '').trim().toLowerCase();
  const xfh = (headers.get(NEXT_HDR_XFH) || '').trim().toLowerCase();
  if (!xff && !xfh) return false;

  const xfp = (headers.get(NEXT_HDR_XFP) || '').trim();
  const xfpr = (headers.get(NEXT_HDR_XFPR) || '').trim().toLowerCase();
  if (!xff || !xfh || !xfp || !xfpr) return true;
  if (!/^\d+$/.test(xfp)) return true;
  if (xfpr !== 'http' && xfpr !== 'https') return true;
  if (xfh !== (rawHost || '').trim().toLowerCase()) return true;
  if (!LOOPBACK_IPS.has(xff)) return true;
  return false;
}

function extractHostname(rawHost: string | null): string | null {
  const trimmed = (rawHost || '').trim();
  if (!trimmed) return null;
  if (trimmed === '::1') return '::1';
  try {
    return new URL(`http://${trimmed}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function extractOriginHostname(rawUrl: string | null): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isStrictLoopbackShutdownRequest(request: Request): boolean {
  const rawHost = request.headers.get('host');
  if (hasDisallowedForwardingHeaders(request.headers, rawHost)) {
    return false;
  }

  // Enforce strict loopback Host header
  const hostName = extractHostname(rawHost);
  if (!hostName || !LOOPBACK_HOSTS.has(hostName)) {
    return false;
  }

  // Enforce strict loopback URL hostname
  try {
    const urlHost = new URL(request.url).hostname.toLowerCase();
    if (!urlHost || !LOOPBACK_HOSTS.has(urlHost)) {
      return false;
    }
  } catch {
    return false;
  }

  // Enforce strict loopback Origin if supplied
  const origin = request.headers.get('origin');
  if (origin !== null) {
    const originHost = extractOriginHostname(origin);
    if (!originHost || !LOOPBACK_HOSTS.has(originHost)) {
      return false;
    }
  }

  // Enforce strict loopback Referer if supplied
  const referer = request.headers.get('referer');
  if (referer !== null) {
    const refererHost = extractOriginHostname(referer);
    if (!refererHost || !LOOPBACK_HOSTS.has(refererHost)) {
      return false;
    }
  }

  // Verify socket-level IP when exposed by the runtime
  const socketIp = ((request as any).ip || '').trim().toLowerCase();
  if (socketIp && !LOOPBACK_IPS.has(socketIp)) {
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

  // 1. Embedded analyzer TCP fallback clients & timer (from serverStore)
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

  // 2. WhatsApp Baileys socket & reconnect timers if active
  const waEngine = g.__labryoWhatsAppWebEngine;
  if (waEngine) {
    try {
      waEngine.socketGeneration = (waEngine.socketGeneration || 0) + 1;
      if (waEngine.reconnectTimer) {
        clearTimeout(waEngine.reconnectTimer);
        waEngine.reconnectTimer = null;
      }
      if (waEngine.stableOpenTimer) {
        clearTimeout(waEngine.stableOpenTimer);
        waEngine.stableOpenTimer = null;
      }
      if (waEngine.sock) {
        waEngine.sock.ev?.removeAllListeners?.('connection.update');
        waEngine.sock.ev?.removeAllListeners?.('creds.update');
        waEngine.sock.end?.(undefined);
        waEngine.sock = null;
      }
    } catch {}
  }

  // 3. Release SSE client references cleanly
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

  // 1. Flush pending serverStore saves if the in-memory store was initialized
  if (g.__labStore) {
    await withTimeout(
      (async () => {
        try {
          const storeMod = await import('@/lib/serverStore');
          if (typeof storeMod.markExternalBridgeActive === 'function') {
            storeMod.markExternalBridgeActive();
          }
          if (typeof storeMod.flushStoreSync === 'function') {
            storeMod.flushStoreSync();
            summary.flushedStore = true;
          }
        } catch (err) {
          console.warn('[Internal Shutdown] serverStore flush warning:', err);
        }
      })(),
      250,
      undefined
    );
  }

  // 2. Close active sockets & shared headless browser within budget
  closeActiveGlobalSockets();
  await withTimeout(closeSharedBrowser(), 150, undefined);
  summary.socketsClosed = true;

  // 3. Checkpoint SQLite WAL (TRUNCATE) and disconnect / release writer lock cleanly if initialized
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
      400,
      undefined
    );
  }

  return summary;
}

export async function POST(request: Request) {
  if (!isStrictLoopbackShutdownRequest(request)) {
    return NextResponse.json(
      { ok: false, error: 'Forbidden: loopback only' },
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
    650,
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
