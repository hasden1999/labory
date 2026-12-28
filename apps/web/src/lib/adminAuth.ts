import { apiRequest } from './api';

export interface AdminUser {
  id: string;
  name: string;
  username: string;
  role: string;
  isAdmin?: boolean;
  virtual?: boolean;
  deviceRole?: string;
}

export interface AuthMeResponse {
  authenticated: boolean;
  authMode: 'SINGLE_USER' | 'MULTI_USER';
  user: AdminUser | null;
  permissions: string[];
}

function isOwnerRole(role?: string | null): boolean {
  const upper = String(role || '').trim().toUpperCase();
  return upper === 'OWNER' || upper === 'ADMIN' || upper === 'SUPER_ADMIN';
}

function clearLocalAuthCache(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem('admin_token');
    localStorage.removeItem('admin_user');
    localStorage.removeItem('lab_token');
    localStorage.removeItem('lab_user');
    localStorage.removeItem('user_role');
    localStorage.removeItem('user_profile');
  } catch {}
}

const SINGLE_USER_AUTH_CACHE_TTL_MS = 60 * 1000;
const MULTI_USER_AUTH_CACHE_TTL_MS = 15 * 1000;
let _authSessionCache: { value: AuthMeResponse; expiresAt: number } | null = null;
let _authSessionInflight: Promise<AuthMeResponse> | null = null;

export function invalidateAuthSessionCache(): void {
  _authSessionCache = null;
}

export function notifyAuthStateChanged(user: AdminUser | null = null): void {
  invalidateAuthSessionCache();
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('labryo:auth-changed', { detail: { user } }));
  } catch {}
}

export function getAdminToken(): string | null {
  // AUD-05: Auth sessions live exclusively in the HttpOnly `labryo_session` cookie, never in localStorage.
  return null;
}

export function setAdminAuth(_token: string, user: AdminUser): void {
  if (typeof window === 'undefined') return;
  try {
    // Purge any legacy JS-readable tokens left over from pre-hardening builds
    localStorage.removeItem('admin_token');
    localStorage.removeItem('lab_token');
    localStorage.setItem('admin_user', JSON.stringify(user));
    localStorage.setItem('lab_user', JSON.stringify(user));
    localStorage.setItem('user_role', user.role);
    localStorage.setItem('user_profile', JSON.stringify(user));
    notifyAuthStateChanged(user);
  } catch {}
}

export function removeAdminAuth(): void {
  if (typeof window === 'undefined') return;
  const hadSession = Boolean(
    localStorage.getItem('admin_token') ||
      localStorage.getItem('lab_token') ||
      localStorage.getItem('admin_user') ||
      localStorage.getItem('lab_user')
  );
  clearLocalAuthCache();
  notifyAuthStateChanged(null);
  if (hadSession) {
    void fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
    }).catch(() => {});
  }
}

export function getAdminUser(): AdminUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('admin_user') || localStorage.getItem('lab_user');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && isOwnerRole(parsed.role)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function isAdminAuthenticated(): boolean {
  const user = getAdminUser();
  if (!user) return false;
  return isOwnerRole(user.role);
}

/**
 * Queries the authoritative server-side session state via `GET /api/auth/me`
 * (backed by the HttpOnly `labryo_session` cookie and SQLite `Session` table).
 * Caches SINGLE_USER responses briefly in memory (invalidated on auth/setting events)
 * to eliminate redundant `/api/auth/me` fetches on every sidebar route switch.
 */
export async function fetchCurrentAuthSession(options?: { force?: boolean }): Promise<AuthMeResponse> {
  if (typeof window === 'undefined') {
    return {
      authenticated: false,
      authMode: 'SINGLE_USER',
      user: null,
      permissions: [],
    };
  }

  const force = options?.force === true;
  if (!force && _authSessionCache && Date.now() < _authSessionCache.expiresAt) {
    return _authSessionCache.value;
  }
  if (!force && _authSessionInflight) {
    return _authSessionInflight;
  }

  const runFetch = async (): Promise<AuthMeResponse> => {
    try {
      const res = await fetch('/api/auth/me', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });

      if (!res.ok) {
        return {
          authenticated: false,
          authMode: 'SINGLE_USER',
          user: null,
          permissions: [],
        };
      }

      const data = (await res.json()) as Partial<AuthMeResponse>;
      const authMode: 'SINGLE_USER' | 'MULTI_USER' =
        data.authMode === 'MULTI_USER' ? 'MULTI_USER' : 'SINGLE_USER';
      const authenticated = data.authenticated === true && Boolean(data.user);
      const user = authenticated && data.user ? data.user : null;
      const permissions = Array.isArray(data.permissions) ? data.permissions : [];

      if (authenticated && user && !user.virtual) {
        try {
          localStorage.setItem('lab_user', JSON.stringify(user));
          localStorage.setItem('user_role', user.role);
          if (isOwnerRole(user.role)) {
            localStorage.setItem('admin_user', JSON.stringify(user));
          } else {
            localStorage.removeItem('admin_user');
          }
        } catch {}
      } else if (!authenticated && authMode === 'MULTI_USER') {
        clearLocalAuthCache();
      }

      const result: AuthMeResponse = { authenticated, authMode, user, permissions };
      // Only cache SINGLE_USER or authenticated MULTI_USER sessions; never cache unauthenticated MULTI_USER
      if (authMode === 'SINGLE_USER') {
        _authSessionCache = { value: result, expiresAt: Date.now() + SINGLE_USER_AUTH_CACHE_TTL_MS };
      } else if (authenticated) {
        _authSessionCache = { value: result, expiresAt: Date.now() + MULTI_USER_AUTH_CACHE_TTL_MS };
      } else {
        _authSessionCache = null;
      }
      return result;
    } catch {
      return {
        authenticated: false,
        authMode: 'SINGLE_USER',
        user: null,
        permissions: [],
      };
    }
  };

  const promise = runFetch().finally(() => {
    if (_authSessionInflight === promise) {
      _authSessionInflight = null;
    }
  });
  _authSessionInflight = promise;
  return promise;
}

/**
 * Verifies with the server (`/api/auth/me`) that the current session belongs to an OWNER.
 */
export async function verifyAdminSession(): Promise<AdminUser | null> {
  const session = await fetchCurrentAuthSession({ force: true });
  if (session.authenticated && session.user && isOwnerRole(session.user.role)) {
    return session.user;
  }
  clearLocalAuthCache();
  return null;
}

/**
 * Revokes the active server-side SQLite session via `POST /api/auth/logout`,
 * clears the HttpOnly cookie and client display cache, and notifies listeners.
 */
export async function logoutAuthSession(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // Best-effort network call; always clear client state
  }
  clearLocalAuthCache();
  notifyAuthStateChanged(null);
}

export async function adminApiRequest<T = any>(
  endpoint: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET',
  body?: any
): Promise<T> {
  return apiRequest<T>(endpoint, method, body);
}
