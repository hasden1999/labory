const DEFAULT_SETTINGS = {
  labName: '',
  labSubtitle: 'فحوصات مرضية وتطبيقية دقيقة - تشخيص إلكتروني متكامل',
  doctorName: '',
  doctorTitle: 'استشاري التحليلات المرضية والمخبرية',
  labLicense: '',
  currency: 'د.ع',
  address: '',
  phone: '',
  whatsappNumber: '',
  whatsappAutoSendEnabled: false,
  autoUpdateEnabled: true,
  isConfigured: false,
};

async function handleClientFallback(endpoint: string) {
  const clean = endpoint.toLowerCase();

  if (clean.includes('/tests')) {
    const { INITIAL_TESTS_CATALOG, INITIAL_PANELS } = await import('./catalogData');
    return {
      tests: INITIAL_TESTS_CATALOG,
      panels: INITIAL_PANELS,
    };
  }

  if (clean.includes('/doctors')) {
    const { INITIAL_DOCTORS } = await import('./catalogData');
    return INITIAL_DOCTORS;
  }

  if (clean.includes('/settings')) {
    return DEFAULT_SETTINGS;
  }

  if (clean.includes('/reports/dashboard')) {
    return {
      summary: {
        totalSamplesCount: 0,
        todaySamplesCount: 0,
        totalRevenue: 0,
        todayRevenue: 0,
        totalPaidCash: 0,
        todayPaidCash: 0,
        totalRemainingDebts: 0,
        totalExpenses: 0,
        totalDoctorCommissions: 0,
        netProfit: 0,
        urgentPendingCount: 0,
        criticalCount: 0,
      },
      statusBreakdown: { RECEIVED: 0, IN_PROGRESS: 0, READY: 0, DELIVERED: 0 },
      departmentCounts: {},
      doctorCommissionsSummary: [],
      inventoryAlerts: { expiredCount: 0, expiringCount: 0, lowStockCount: 0 },
      recentExpenses: [],
    };
  }

  if (clean.includes('/patients/search')) {
    return [];
  }

  if (clean.includes('/financials/summary')) {
    return {
      totalRevenue: 0,
      totalPaid: 0,
      totalExpenses: 0,
      totalDoctorCommissions: 0,
      netProfit: 0,
      todayRevenue: 0,
      totalDiscounts: 0,
      totalRemainingDebts: 0,
      recentExpenses: [],
      expensesList: [],
    };
  }

  if (clean.includes('/financials/test-profitability')) {
    return [];
  }

  return null;
}

export function getAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('lab_token');
}

export function setAuthToken(token: string) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('lab_token', token);
  }
}

export function removeAuthToken() {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('lab_token');
    localStorage.removeItem('lab_user');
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

// Ultra-fast client-side SWR in-memory cache for instant page transitions
const _apiGetCache = new Map<string, { data: any; timestamp: number }>();
const _apiInflight = new Map<string, Promise<any>>();
const SWR_FRESH_TTL_MS = 4000;
const SWR_MAX_STALE_MS = 30000;

export function invalidateApiCache(prefix?: string) {
  if (!prefix) {
    _apiGetCache.clear();
    return;
  }
  for (const key of Array.from(_apiGetCache.keys())) {
    if (key.includes(prefix)) {
      _apiGetCache.delete(key);
    }
  }
}

function getCurrentUser_unused() {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('lab_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export interface ApiRequestOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_API_TIMEOUT_MS = 20_000;
const HEAVY_API_TIMEOUT_MS = 90_000;

function resolveTimeoutMs(cleanEndpoint: string, options?: ApiRequestOptions): number {
  if (typeof options?.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)) {
    return Math.max(0, options.timeoutMs);
  }
  if (/\/backup\b|\/print\b|\/pdf\b|\/images\b|\/receipt\b|\/whatsapp\b|\/archive\/restore\b/i.test(cleanEndpoint)) {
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
  const token = getAuthToken();
  const headers: Record<string, string> = {};

  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  if (token) {
    headers['Authorization'] = 'Bearer ' + token;
  }

  if (typeof window !== 'undefined') {
    const deviceToken = localStorage.getItem('labryo_device_token');
    if (deviceToken) {
      headers['x-device-token'] = deviceToken;
    }
  }

  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : '/' + endpoint;
  const baseUrl = process.env.NEXT_PUBLIC_API_URL || '/api';
  const url = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) + cleanEndpoint : baseUrl + cleanEndpoint;

  // Invalidate cache on any write/mutation operation
  if (method !== 'GET') {
    _apiGetCache.clear();
  } else if (typeof window !== 'undefined') {
    const cached = _apiGetCache.get(cleanEndpoint);
    const now = Date.now();
    if (cached && now - cached.timestamp < SWR_FRESH_TTL_MS) {
      return cached.data as T;
    }
    const existingInflight = _apiInflight.get(cleanEndpoint);
    if (existingInflight && !cached) {
      return existingInflight as Promise<T>;
    }
  }

  const timeoutMs = resolveTimeoutMs(cleanEndpoint, options);
  const controller = new AbortController();
  let didTimeout = false;
  const externalSignal = options?.signal;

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
    const response = await fetch(url, {
      method,
      headers,
      cache: 'no-store',
      signal: controller.signal,
      body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
    });

    if (!response.ok) {
      if (method === 'GET') {
        const fallback = await handleClientFallback(cleanEndpoint);
        if (fallback !== null) return fallback as unknown as T;
      }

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
      } catch (parseErr) {
        console.warn(`[API] Invalid JSON response from ${cleanEndpoint}:`, rawBody);
        return null as unknown as T;
      }
      if (method === 'GET' && cleanEndpoint.includes('/tests') && (!jsonRes?.tests || jsonRes.tests.length === 0)) {
        return (await handleClientFallback(cleanEndpoint)) as unknown as T;
      }
      if (method === 'GET' && typeof window !== 'undefined') {
        _apiGetCache.set(cleanEndpoint, { data: jsonRes, timestamp: Date.now() });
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
      if (method === 'GET') {
        const fallback = await handleClientFallback(cleanEndpoint);
        if (fallback !== null) return fallback as unknown as T;
      }
      console.error(`[API Timeout] ${method} ${cleanEndpoint} (${timeoutMs}ms)`);
      throw timeoutErr;
    }
    if (method === 'GET' && !externalSignal?.aborted) {
      const fallback = await handleClientFallback(cleanEndpoint);
      if (fallback !== null) return fallback as unknown as T;
    }
    console.error(`[API Network Error] ${method} ${cleanEndpoint}:`, err?.message || err);
    throw err;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
