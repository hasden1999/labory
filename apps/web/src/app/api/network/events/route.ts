import { NextRequest } from 'next/server';
import {
  registerSSEClient,
  getEventsSince,
  getServerBootId,
  recordDevicePing,
  isDeviceTokenActive,
  NetworkEvent,
  PairedDevice,
} from '@/lib/networkDeviceManager';
import { isStrictLoopbackAccessRequest } from '@/lib/backupSecurity';
import { APP_RUNTIME_VERSION } from '@/lib/appVersion';
import { enforceApiRbac } from '@/lib/rbacPolicy';

export const dynamic = 'force-dynamic';

const STRICT_SPOOFED_PROXY_HEADERS = [
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
] as const;

function hasSpoofedProxyHeader(req: NextRequest): boolean {
  for (const name of STRICT_SPOOFED_PROXY_HEADERS) {
    const val = req.headers.get(name);
    if (val && val.trim().length > 0) return true;
  }
  return false;
}

export async function GET(req: NextRequest) {
  // Reject spoofed reverse-proxy headers immediately
  if (hasSpoofedProxyHeader(req)) {
    return new Response(JSON.stringify({ success: false, error: 'غير مصرح للوصول للبث المباشر' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const token =
    req.headers.get('x-device-token') ||
    req.cookies.get('labryo_device_token')?.value ||
    req.nextUrl.searchParams.get('token') ||
    null;

  const isLoopback = isStrictLoopbackAccessRequest(req);
  let activeDevice: PairedDevice | undefined;

  if (token) {
    const check = isDeviceTokenActive(token);
    if (check.active && check.device) {
      activeDevice = check.device;
    } else if (!isLoopback) {
      return new Response(JSON.stringify({ success: false, error: 'غير مصرح للوصول للبث المباشر' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  } else if (!isLoopback) {
    return new Response(JSON.stringify({ success: false, error: 'غير مصرح للوصول للبث المباشر' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // AUD-02: In MULTI_USER mode, SSE stream also requires an authenticated staff session
  const rbac = await enforceApiRbac(req, {
    routePath: '/api/network/events',
    method: 'GET',
    allowViewerDevice: true,
  });
  if (!rbac.ok) return rbac.response;

  const clientId = `${activeDevice ? activeDevice.id : 'loopback'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const lastEventIdHeader = req.headers.get('Last-Event-ID') || req.nextUrl.searchParams.get('lastEventId');
  const lastEventId = lastEventIdHeader ? parseInt(lastEventIdHeader, 10) : 0;

  const encoder = new TextEncoder();

  let closeStreamRef: (() => void) | null = null;

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
      let unregister: (() => void) | null = null;

      const closeStream = () => {
        if (closed) return;
        closed = true;
        if (heartbeatInterval) {
          clearInterval(heartbeatInterval);
          heartbeatInterval = null;
        }
        if (unregister) {
          const fn = unregister;
          unregister = null;
          fn();
        }
        try {
          controller.close();
        } catch {}
      };
      closeStreamRef = closeStream;

      // 1. Helper to push SSE message
      const pushEvent = (event: NetworkEvent) => {
        if (closed) return;
        try {
          const payload = `id: ${event.eventId}\nevent: message\ndata: ${JSON.stringify(event)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        } catch {
          closeStream();
        }
      };

      // 2. Initial Connected Message (includes additive serverBootId & serverVersion for upgrade/restore handoff)
      const initPayload = `id: 0\nevent: connected\ndata: ${JSON.stringify({
        status: 'CONNECTED',
        clientId,
        timestamp: Date.now(),
        serverBootId: getServerBootId(),
        serverVersion: (process.env.LABRYO_APP_VERSION || APP_RUNTIME_VERSION).trim(),
      })}\n\n`;
      controller.enqueue(encoder.encode(initPayload));

      // 3. Replay missed events if client reconnected after drop
      if (lastEventId > 0) {
        const missedEvents = getEventsSince(lastEventId);
        for (const ev of missedEvents) {
          pushEvent(ev);
        }
      }

      // 4. Register client in manager (with active close callback for instant revocation disconnect)
      unregister = registerSSEClient(
        clientId,
        (ev) => {
          pushEvent(ev);
        },
        closeStream
      );

      // 5. Periodic Heartbeat (every 15 seconds) + live revocation re-check
      heartbeatInterval = setInterval(() => {
        if (closed) return;
        try {
          if (activeDevice && token) {
            const recheck = isDeviceTokenActive(token);
            if (!recheck.active) {
              closeStream();
              return;
            }
            recordDevicePing(activeDevice.id);
          }
          const pingPayload = `: heartbeat ${Date.now()}\n\n`;
          controller.enqueue(encoder.encode(pingPayload));
        } catch {
          closeStream();
        }
      }, 15000);
      if (typeof (heartbeatInterval as any)?.unref === 'function') {
        (heartbeatInterval as any).unref();
      }

      // 6. Handle abort/close
      req.signal.addEventListener('abort', () => {
        closeStream();
      });
    },
    cancel() {
      // AUD-107: Ensure heartbeat timer & SSE maps are cleaned when consumer cancels stream
      if (closeStreamRef) {
        closeStreamRef();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform, no-store',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
