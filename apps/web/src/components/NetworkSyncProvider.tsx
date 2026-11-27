'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { WifiOff, RefreshCw } from 'lucide-react';
import { invalidateApiCache } from '../lib/api';
import { catalogCache } from '../lib/catalogCache';

interface NetworkSyncContextType {
  status: 'CONNECTED' | 'CONNECTING' | 'OFFLINE';
  isOnline: boolean;
  lastEventId: number;
  reconnect: () => void;
}

const NetworkSyncContext = createContext<NetworkSyncContextType>({
  status: 'CONNECTED',
  isOnline: true,
  lastEventId: 0,
  reconnect: () => {},
});

export const useNetworkSync = () => useContext(NetworkSyncContext);

function isLocalhostRuntime(): boolean {
  if (typeof window === 'undefined') return true;
  return (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '[::1]'
  );
}

export default function NetworkSyncProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [status, setStatus] = useState<'CONNECTED' | 'CONNECTING' | 'OFFLINE'>('CONNECTED');

  // Stored in a ref instead of React state so high-frequency SSE bursts never re-render the app tree
  const lastEventIdRef = useRef<number>(0);
  const backoffRef = useRef<number>(1000);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const wasDisconnectedRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const connectSeqRef = useRef<number>(0);
  const consecutiveReachFailRef = useRef<number>(0);

  const ensureClientPairedIfNeeded = useCallback(async (): Promise<string> => {
    if (typeof window === 'undefined') return '';
    let token = localStorage.getItem('labryo_device_token') || '';
    const isClientDevice = !isLocalhostRuntime();

    if (token && !document.cookie.includes('labryo_device_token=')) {
      document.cookie = `labryo_device_token=${token}; path=/; max-age=31536000; SameSite=Lax`;
    }

    if (!isClientDevice) return token;

    // Verify existing token or auto-pair on local LAN seamlessly
    try {
      if (token) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3000);
          const verifyRes = await fetch('/api/network/pair', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'verify', token }),
            signal: controller.signal,
          });
          clearTimeout(timer);
          const verifyData = await verifyRes.json();
          if (verifyData?.valid) {
            const activeToken = verifyData?.device?.token || token;
            if (activeToken !== token) {
              localStorage.setItem('labryo_device_token', activeToken);
            }
            document.cookie = `labryo_device_token=${activeToken}; path=/; max-age=31536000; SameSite=Lax`;
            return activeToken;
          }
          // Only fall back to re-pairing if server explicitly rejected the token (revoked/invalid)
          if (verifyData && verifyData.valid === false && verifyRes.ok) {
            // Fall through to auto_pair check below
          } else {
            return token;
          }
        } catch {
          // Transient network outage (e.g. router reboot): keep existing token intact for instant recovery
          return token;
        }
      }

      const ua = navigator.userAgent.toLowerCase();
      const platform = ua.includes('windows')
        ? 'windows'
        : ua.includes('android')
        ? 'android'
        : ua.includes('iphone') || ua.includes('ipad')
        ? 'ios'
        : 'other';
      const defaultName = ua.includes('windows')
        ? 'كمبيوتر فرعي (Windows)'
        : ua.includes('android')
        ? 'هاتف أندرويد (Android)'
        : ua.includes('iphone')
        ? 'هاتف آيفون (iPhone)'
        : ua.includes('ipad')
        ? 'جهاز آيباد (iPad)'
        : 'جهاز فرعي بالشبكة';

      const pairRes = await fetch('/api/network/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'auto_pair',
          name: defaultName,
          platform,
        }),
      });
      if (!pairRes.ok) {
        return token;
      }
      const pairData = await pairRes.json();
      if (pairData?.success && pairData?.device?.token) {
        token = pairData.device.token;
        localStorage.setItem('labryo_device_token', token);
        document.cookie = `labryo_device_token=${token}; path=/; max-age=31536000; SameSite=Lax`;
        window.dispatchEvent(new CustomEvent('labryo:device-paired', { detail: pairData.device }));
      }
    } catch {}

    return token;
  }, []);

  const verifyServerHttpReachability = useCallback(async (): Promise<boolean> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch('/api/network/status', {
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }, []);

  const connectSSE = useCallback(async () => {
    if (typeof window === 'undefined' || !isMountedRef.current) return;

    const seq = ++connectSeqRef.current;
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    // Clean existing EventSource before opening a new one
    if (eventSourceRef.current) {
      try {
        eventSourceRef.current.close();
      } catch {}
      eventSourceRef.current = null;
    }

    const token = await ensureClientPairedIfNeeded();
    if (!isMountedRef.current || seq !== connectSeqRef.current) return;

    const lastId = lastEventIdRef.current || 0;
    const url = `/api/network/events?token=${encodeURIComponent(token)}&lastEventId=${lastId}`;

    try {
      const es = new EventSource(url);
      eventSourceRef.current = es;

      const notifyReconnectIfNeeded = () => {
        if (wasDisconnectedRef.current) {
          wasDisconnectedRef.current = false;
          window.dispatchEvent(new CustomEvent('labryo:sync-reconnect'));
        }
      };

      es.onopen = () => {
        if (!isMountedRef.current || seq !== connectSeqRef.current) return;
        consecutiveReachFailRef.current = 0;
        setStatus('CONNECTED');
        backoffRef.current = 1000;
        if (wasDisconnectedRef.current) {
          ensureClientPairedIfNeeded();
        }
        notifyReconnectIfNeeded();
      };

      es.addEventListener('connected', () => {
        if (!isMountedRef.current || seq !== connectSeqRef.current) return;
        consecutiveReachFailRef.current = 0;
        setStatus('CONNECTED');
        backoffRef.current = 1000;
        notifyReconnectIfNeeded();
      });

      es.addEventListener('message', (e) => {
        if (!isMountedRef.current || seq !== connectSeqRef.current) return;
        try {
          const parsed = JSON.parse(e.data);
          if (typeof parsed.eventId === 'number' && parsed.eventId > lastEventIdRef.current) {
            lastEventIdRef.current = parsed.eventId;
          }
          // Dispatch global window event so any screen/hook can react to specific updates
          window.dispatchEvent(new CustomEvent('labryo:event', { detail: parsed }));
          if (parsed.type) {
            const evtType = String(parsed.type).toLowerCase();
            if (evtType === 'sample' || evtType === 'patient' || evtType === 'result') {
              invalidateApiCache('/samples');
              invalidateApiCache('/patients');
              invalidateApiCache('/financials');
              invalidateApiCache('/doctors');
            } else if (evtType === 'financial' || evtType === 'expense' || evtType === 'debt') {
              invalidateApiCache('/financials');
              invalidateApiCache('/expenses');
              invalidateApiCache('/debts');
              invalidateApiCache('/samples');
            } else if (evtType === 'device' || evtType === 'inventory') {
              invalidateApiCache('/devices');
              invalidateApiCache('/inventory');
            } else if (evtType === 'setting') {
              invalidateApiCache('/settings');
              invalidateApiCache('/doctors');
              invalidateApiCache('/tests');
              invalidateApiCache('/specialties');
              invalidateApiCache('/panels');
              void catalogCache.invalidate().catch(() => {});
            }
            window.dispatchEvent(new CustomEvent(`labryo:${evtType}`, { detail: parsed }));
          }
        } catch {}
      });

      es.onerror = async () => {
        if (!isMountedRef.current || seq !== connectSeqRef.current) return;
        wasDisconnectedRef.current = true;
        try {
          es.close();
        } catch {}
        if (eventSourceRef.current === es) {
          eventSourceRef.current = null;
        }

        // Check if Central Server HTTP is still reachable before marking OFFLINE
        const reachable = await verifyServerHttpReachability();
        if (!isMountedRef.current || seq !== connectSeqRef.current) return;

        if (reachable) {
          consecutiveReachFailRef.current = 0;
          setStatus('CONNECTED');
        } else {
          consecutiveReachFailRef.current += 1;
          // On desktop localhost mode, avoid flashing OFFLINE on a single transient sleep/wake hiccup
          if (isLocalhostRuntime() && consecutiveReachFailRef.current < 2) {
            setStatus('CONNECTING');
          } else {
            setStatus('OFFLINE');
          }
        }

        // Fast bounded reconnect (max 5s) so recovery after daily router reboot is near-instant
        const nextDelay = Math.min(backoffRef.current * 1.4, 5000);
        backoffRef.current = nextDelay;

        if (reconnectTimeoutRef.current) {
          clearTimeout(reconnectTimeoutRef.current);
        }
        reconnectTimeoutRef.current = setTimeout(() => {
          if (isMountedRef.current && seq === connectSeqRef.current) {
            connectSSE();
          }
        }, nextDelay);
      };
    } catch {
      if (!isMountedRef.current || seq !== connectSeqRef.current) return;
      wasDisconnectedRef.current = true;
      const reachable = await verifyServerHttpReachability();
      if (!isMountedRef.current || seq !== connectSeqRef.current) return;

      if (reachable) {
        consecutiveReachFailRef.current = 0;
        setStatus('CONNECTED');
      } else {
        consecutiveReachFailRef.current += 1;
        setStatus(isLocalhostRuntime() && consecutiveReachFailRef.current < 2 ? 'CONNECTING' : 'OFFLINE');
      }

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      reconnectTimeoutRef.current = setTimeout(() => {
        if (isMountedRef.current && seq === connectSeqRef.current) {
          connectSSE();
        }
      }, 3500);
    }
  }, [ensureClientPairedIfNeeded, verifyServerHttpReachability]);

  useEffect(() => {
    isMountedRef.current = true;
    connectSSE();

    const handleOnline = () => {
      wasDisconnectedRef.current = true;
      backoffRef.current = 1000;
      consecutiveReachFailRef.current = 0;
      connectSSE();
    };

    const handleOffline = () => {
      // On desktop localhost mode, browser navigator.onLine can report false when Wi-Fi disconnects even though 127.0.0.1 is alive
      if (isLocalhostRuntime()) {
        return;
      }
      wasDisconnectedRef.current = true;
      setStatus('OFFLINE');
      if (eventSourceRef.current) {
        try {
          eventSourceRef.current.close();
        } catch {}
        eventSourceRef.current = null;
      }
    };

    const handleDevicePaired = () => {
      backoffRef.current = 1000;
      connectSSE();
    };

    const handlePowerResume = () => {
      backoffRef.current = 1000;
      consecutiveReachFailRef.current = 0;
      connectSSE();
    };

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        (!eventSourceRef.current || eventSourceRef.current.readyState === EventSource.CLOSED)
      ) {
        backoffRef.current = 1000;
        connectSSE();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('labryo:device-paired', handleDevicePaired);
    window.addEventListener('labryo:power-resume', handlePowerResume);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isMountedRef.current = false;
      connectSeqRef.current += 1;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('labryo:device-paired', handleDevicePaired);
      window.removeEventListener('labryo:power-resume', handlePowerResume);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (eventSourceRef.current) {
        try {
          eventSourceRef.current.close();
        } catch {}
        eventSourceRef.current = null;
      }
    };
  }, [connectSSE]);

  const isOnline = status === 'CONNECTED';
  const hideOfflineBanner =
    pathname?.startsWith('/connect') ||
    pathname?.startsWith('/verify') ||
    pathname === '/ready' ||
    pathname === '/health';

  const contextValue = useMemo<NetworkSyncContextType>(
    () => ({
      status,
      isOnline,
      get lastEventId() {
        return lastEventIdRef.current;
      },
      reconnect: connectSSE,
    }),
    [status, isOnline, connectSSE]
  );

  return (
    <NetworkSyncContext.Provider value={contextValue}>
      {/* Non-blocking Reconnect Alert Banner (never freezes buttons with global pointer-events: none) */}
      {status === 'OFFLINE' && !hideOfflineBanner && (
        <div
          dir="rtl"
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            zIndex: 9999,
            background: 'linear-gradient(90deg, rgba(220, 38, 38, 0.96) 0%, rgba(185, 28, 28, 0.96) 100%)',
            color: '#fff',
            padding: '8px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 4px 14px rgba(0, 0, 0, 0.35)',
            fontSize: '12.5px',
            fontWeight: 800,
            pointerEvents: 'none',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <WifiOff size={17} />
            <span>انقطع الاتصال اللحظي بالسيرفر المركزي — جاري محاولة إعادة الاتصال تلقائياً...</span>
          </div>

          <button
            type="button"
            onClick={connectSSE}
            style={{
              background: 'rgba(255, 255, 255, 0.22)',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              padding: '4px 12px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              pointerEvents: 'auto',
            }}
          >
            <RefreshCw size={13} />
            <span>إعادة المحاولة الآن</span>
          </button>
        </div>
      )}

      {children}
    </NetworkSyncContext.Provider>
  );
}
