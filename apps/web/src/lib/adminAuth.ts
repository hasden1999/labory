import { apiRequest } from './api';

export interface AdminUser {
  id: string;
  name: string;
  username: string;
  role: string;
  isAdmin?: boolean;
  virtual?: boolean;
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

export function notifyAuthStateChanged(user: AdminUser | null = null): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('labryo:auth-changed', { detail: { user } }));
  } catch {}
}

export function getAdminToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem('admin_token') || localStorage.getItem('lab_token');
  } catch {
    return null;
  }
}

export function setAdminAuth(token: string, user: AdminUser): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      localStorage.setItem('admin_token', token);
      localStorage.setItem('lab_token', token);
    }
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
 */
export async function fetchCurrentAuthSession(): Promise<AuthMeResponse> {
  if (typeof window === 'undefined') {
    return {
      authenticated: false,
      authMode: 'SINGLE_USER',
      user: null,
      permissions: [],
    };
  }

  try {
    const token = getAdminToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers,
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

    return { authenticated, authMode, user, permissions };
  } catch {
    return {
      authenticated: false,
      authMode: 'SINGLE_USER',
      user: null,
      permissions: [],
    };
  }
}

/**
 * Verifies with the server (`/api/auth/me`) that the current session belongs to an OWNER.
 */
export async function verifyAdminSession(): Promise<AdminUser | null> {
  const session = await fetchCurrentAuthSession();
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
  const token = getAdminToken();
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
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
