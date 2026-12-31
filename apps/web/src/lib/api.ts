import {
  inspectServerVersionHeaders,
  registerInMemoryCacheClearer,
} from './versionHandshake';

export function getAuthToken(): string | null {
  // AUD-05: Session credentials are stored strictly in HttpOnly `labryo_session` cookies, never localStorage.
  return null;
}

export function setAuthToken(_token?: string) {
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem('lab_token');
      localStorage.removeItem('admin_token');
    } catch {}
    invalidateApiCache();
  }
}

export function removeAuthToken() {
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem('lab_token');
      localStorage.removeItem('admin_token');
      localStorage.removeItem('lab_user');
    } catch {}
    invalidateApiCache();
  }
}

export function getCurrentUser() {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('lab_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// Client-side GET cache with in-flight deduplication, ETag/304 revalidation,
// and targeted prefix invalidation on mutations.
interface ApiCacheEntry {
  data: any;
  timestamp: number;
  etag?: string;
}

const _apiGetCache = new Map<string, ApiCacheEntry>();
const _apiInflight = new Map<string, Promise<any>>();
const SWR_FRESH_TTL_MS = 15_000;
const MAX_CACHE_ENTRIES = 160;

const STATIC_CATALOG_PREFIXES = ['/tests', '/panels', '/catalog'];

function setCacheEntry(key: string, entry: ApiCacheEntry) {
  if (_apiGetCache.has(key)) {
    _apiGetCache.delete(key);
  } else if (_apiGetCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = _apiGetCache.keys().next().value;
    if (oldestKey !== undefined) {
      _apiGetCache.delete(oldestKey);
    }
  }
  _apiGetCache.set(key, entry);
}

export function invalidateApiCache(prefix?: string) {
  if (!prefix) {
    _apiGetCache.clear();
    return;
  }
  const normalizedPrefix = prefix.toLowerCase();
  for (const key of Array.from(_apiGetCache.keys())) {
    if (key.toLowerCase().includes(normalizedPrefix)) {
      _apiGetCache.delete(key);
    }
  }
}

registerInMemoryCacheClearer(() => {
  _apiGetCache.clear();
});

function getInvalidationPrefixesForMutation(cleanEndpoint: string): string[] | 'ALL' | 'NON_STATIC' {
  const pathOnly = cleanEndpoint.split('?')[0].toLowerCase();

  if (pathOnly.startsWith('/backup') || pathOnly.startsWith('/archive')) {
    return 'ALL';
  }
  if (pathOnly.startsWith('/samples')) {
    return ['/samples', '/patients', '/financials', '/reports', '/debts'];
  }
  if (pathOnly.startsWith('/patients')) {
    return ['/patients', '/samples', '/financials', '/reports', '/debts'];
  }
  if (
    pathOnly.startsWith('/financials') ||
    pathOnly.startsWith('/expenses') ||
    pathOnly.startsWith('/debts')
  ) {
    return ['/financials', '/expenses', '/debts', '/reports', '/samples'];
  }
  if (
    pathOnly.startsWith('/tests') ||
    pathOnly.startsWith('/panels') ||
    pathOnly.startsWith('/catalog') ||
    pathOnly.startsWith('/specialties')
  ) {
    return ['/tests', '/panels', '/catalog', '/specialties'];
  }
  if (pathOnly.startsWith('/settings')) {
    return ['/settings'];
  }
  if (pathOnly.startsWith('/doctors')) {
    return ['/doctors', '/samples', '/financials', '/reports'];
  }
  if (pathOnly.startsWith('/inventory')) {
    return ['/inventory', '/reports'];
  }
  if (pathOnly.startsWith('/staff') || pathOnly.startsWith('/auth')) {
    return ['/staff', '/auth', '/audit-logs'];
  }
  if (pathOnly.startsWith('/devices')) {
    return ['/devices', '/samples'];
  }
  if (pathOnly.startsWith('/license')) {
    return ['/license'];
  }
  if (pathOnly.startsWith('/network')) {
    return ['/network'];
  }
  if (pathOnly.startsWith('/whatsapp')) {
    return ['/whatsapp'];
  }

  return 'NON_STATIC';
}

function invalidateCacheForMutation(cleanEndpoint: string) {
  const target = getInvalidationPrefixesForMutation(cleanEndpoint);
  if (target === 'ALL') {
    _apiGetCache.clear();
    return;
  }
  if (target === 'NON_STATIC') {
    for (const key of Array.from(_apiGetCache.keys())) {
      const lower = key.toLowerCase();
      const isStatic = STATIC_CATALOG_PREFIXES.some((prefix) => lower.startsWith(prefix));
      if (!isStatic) {
        _apiGetCache.delete(key);
      }
    }
    return;
  }
  for (const prefix of target) {
    invalidateApiCache(prefix);
  }
}

export interface ApiRequestOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  forceRevalidate?: boolean;
  ifMatch?: string;
}

const DEFAULT_API_TIMEOUT_MS = 20_000;
const HEAVY_API_TIMEOUT_MS = 90_000;

function resolveTimeoutMs(cleanEndpoint: string, options?: ApiRequestOptions): number {
  if (typeof options?.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)) {
    return Math.max(0, options.timeoutMs);
  }
  if (/\/backup\b|\/print\b|\/pdf\b|\/images\b|\/receipt\b|\/pos-receipt\b|\/whatsapp\b|\/archive\/restore\b/i.test(cleanEndpoint)) {
    return HEAVY_API_TIMEOUT_MS;
  }
  return DEFAULT_API_TIMEOUT_MS;
}

export async function apiRequest<T = any>(
  endpoint: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET',
  body?: any,
  options?: ApiRequestOptions
): Promise<T> {
  const headers: Record<string, string> = {};

  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  if (typeof window !== 'undefined') {
    const deviceToken = localStorage.getItem('labryo_device_token');
    if (deviceToken) {
      headers['x-device-token'] = deviceToken;
    }
    try {
      let wsId = localStorage.getItem('labryo_workstation_id');
      if (!wsId) {
        wsId = `ws-${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem('labryo_workstation_id', wsId);
      }
      if (wsId) {
        headers['x-workstation-id'] = wsId;
      }
    } catch {}
  }

  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : '/' + endpoint;
  if (method !== 'GET' && /^\/samples\/[^/]+\/(results|amend)$/.test(cleanEndpoint) &&
      options && 'ifMatch' in options && typeof options.ifMatch === 'string') {
    headers['If-Match'] = options.ifMatch;
  }
  const baseUrl = process.env.NEXT_PUBLIC_API_URL || '/api';
  const url = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) + cleanEndpoint : baseUrl + cleanEndpoint;
  const isBrowser = typeof window !== 'undefined';
  const externalSignal = options?.signal;
  let cachedEntry: ApiCacheEntry | undefined;

  if (method !== 'GET') {
    invalidateCacheForMutation(cleanEndpoint);
  } else if (isBrowser) {
    cachedEntry = _apiGetCache.get(cleanEndpoint);
    const now = Date.now();
    if (!options?.forceRevalidate && cachedEntry && now - cachedEntry.timestamp < SWR_FRESH_TTL_MS) {
      return cachedEntry.data as T;
    }
    if (!externalSignal) {
      const existingInflight = _apiInflight.get(cleanEndpoint);
      if (existingInflight) {
        return existingInflight as Promise<T>;
      }
    }
    if (cachedEntry?.etag) {
      headers['If-None-Match'] = cachedEntry.etag;
    }
  }

  const executeRequest = async (): Promise<T> => {
    const timeoutMs = resolveTimeoutMs(cleanEndpoint, options);
    const controller = new AbortController();
    let didTimeout = false;

    const onExternalAbort = () => {
      try {
        controller.abort((externalSignal as any)?.reason);
      } catch {
        controller.abort();
      }
    };

    if (externalSignal) {
      if (externalSignal.aborted) {
        onExternalAbort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timeoutId =
      timeoutMs > 0
        ? setTimeout(() => {
            didTimeout = true;
            try {
              controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
            } catch {
              controller.abort();
            }
          }, timeoutMs)
        : null;

    try {
      let response = await fetch(url, {
        method,
        headers,
        credentials: 'same-origin',
        cache: method === 'GET' ? 'no-cache' : 'no-store',
        signal: controller.signal,
        body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
      });

      if (isBrowser) {
        inspectServerVersionHeaders(response.headers);
      }

      // Handle HTTP 304 Not Modified via cached ETag payload
      if (method === 'GET' && response.status === 304) {
        if (cachedEntry) {
          const refreshedEtag = response.headers.get('etag') || cachedEntry.etag;
          if (isBrowser) {
            setCacheEntry(cleanEndpoint, {
              data: cachedEntry.data,
              timestamp: Date.now(),
              etag: refreshedEtag,
            });
          }
          return cachedEntry.data as T;
        }
        // Edge case: 304 without cached body -> retry once unconditionally without If-None-Match
        const retryHeaders = { ...headers };
        delete retryHeaders['If-None-Match'];
        response = await fetch(url, {
          method,
          headers: retryHeaders,
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (isBrowser) {
          inspectServerVersionHeaders(response.headers);
        }
      }

      if (!response.ok) {
        let errMessage = '';
        let errJson: any = null;
        try {
          const rawText = await response.text();
          try {
            errJson = JSON.parse(rawText);
            errMessage = errJson.message || errJson.error || errJson.details || errJson.detail || '';
            if (typeof errMessage !== 'string') {
              errMessage = JSON.stringify(errMessage);
            }
          } catch {
            if (rawText && rawText.length < 500 && !rawText.trim().startsWith('<')) {
              errMessage = rawText.trim();
            }
          }
        } catch {}

        if (!errMessage) {
          if (response.status === 404) {
            errMessage = `المسار المطلوب غير موجود على الخادم (${cleanEndpoint})`;
          } else if (response.status === 409) {
            errMessage = 'تعارض في البيانات: السجل أو الفحص مسجل مسبقاً لهذا المريض';
          } else if (response.status === 400) {
            errMessage = 'البيانات المرسلة غير مكتملة أو غير صالحة';
          } else if (response.status === 403 || response.status === 401) {
            errMessage = 'غير مصرح بتنفيذ هذه العملية';
          } else if (response.status >= 500) {
            errMessage = `خطأ في معالجة الطلب على الخادم (${response.status})`;
          } else {
            errMessage = `فشل الطلب برمز حالة ${response.status}`;
          }
        }

        const errObj: any = new Error(errMessage);
        errObj.status = response.status;
        if (errJson && typeof errJson === 'object') {
          Object.assign(errObj, errJson);
        }
        console.error(`[API Error] ${method} ${cleanEndpoint} -> ${response.status}:`, errMessage);
        throw errObj;
      }

      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const rawBody = await response.text();
        if (!rawBody || !rawBody.trim()) {
          return null as unknown as T;
        }
        let jsonRes: any;
        try {
          jsonRes = JSON.parse(rawBody);
        } catch {
          console.warn(`[API] Invalid JSON response from ${cleanEndpoint}:`, rawBody);
          return null as unknown as T;
        }
        if (method === 'GET' && isBrowser) {
          const responseEtag = response.headers.get('etag') || undefined;
          setCacheEntry(cleanEndpoint, {
            data: jsonRes,
            timestamp: Date.now(),
            etag: responseEtag,
          });
        }
        return jsonRes as T;
      }
      return (await response.text()) as unknown as T;
    } catch (err: any) {
      if (didTimeout) {
        const timeoutErr: any = new Error('انتهت مهلة الاتصال بالخادم. يرجى المحاولة مرة أخرى.');
        timeoutErr.name = 'TimeoutError';
        timeoutErr.isTimeout = true;
        timeoutErr.status = 408;
        console.error(`[API Timeout] ${method} ${cleanEndpoint} (${timeoutMs}ms)`);
        throw timeoutErr;
      }
      if (typeof err?.status !== 'number') {
        console.error(`[API Network Error] ${method} ${cleanEndpoint}:`, err?.message || err);
      }
      throw err;
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  };

  if (method === 'GET' && isBrowser && !externalSignal) {
    const inflightPromise = executeRequest().finally(() => {
      if (_apiInflight.get(cleanEndpoint) === inflightPromise) {
        _apiInflight.delete(cleanEndpoint);
      }
    });
    _apiInflight.set(cleanEndpoint, inflightPromise);
    return inflightPromise;
  }

  return executeRequest();
}
