import { isInSuperApp, requestTelebirrAuthToken, waitForSuperApp } from './telebirr-bridge';
import type { User } from './types';

export const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type Options = { method?: string; body?: unknown; raw?: boolean };

// In a normal browser the session lives only in an httpOnly cookie the backend sets on
// login (see POST /auth/* and /auth/logout); `credentials: 'include'` attaches it
// cross-origin. Inside the telebirr SuperApp the WebView may drop that cookie, so the
// token from /auth/telebirr is also kept here — in memory only, never in localStorage —
// and sent as a Bearer header. A reload simply signs in through telebirr again.
let bearer: string | null = null;

export function authHeaders(): Record<string, string> {
  return bearer ? { Authorization: `Bearer ${bearer}` } : {};
}

export function clearSession() {
  bearer = null;
}

/** Keeps a login's token for the Bearer header (WebViews that drop the session cookie). */
export function setSessionToken(token: string | null | undefined) {
  bearer = token ?? null;
}

async function request<T>(path: string, opts: Options): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      credentials: 'include',
      headers: {
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...authHeaders(),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError('Cannot reach the Game Center. Check your connection and try again.', 0);
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      message = Array.isArray(data.message) ? data.message.join(', ') : (data.message ?? message);
    } catch {
      /* non-JSON error */
    }
    throw new ApiError(message, res.status);
  }
  if (opts.raw) return (await res.blob()) as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

let pendingSignIn: Promise<User | null> | null = null;

/**
 * Signs in with the telebirr SuperApp's own token (POST /auth/telebirr). Concurrent
 * callers share one attempt. Resolves null outside the SuperApp or if the host app
 * gives no token.
 */
export function telebirrSignIn(): Promise<User | null> {
  pendingSignIn ??= (async () => {
    const authToken = await requestTelebirrAuthToken();
    if (!authToken) return null;
    const s = await request<{ user: User; accessToken?: string }>('/auth/telebirr', {
      body: { authToken },
    });
    bearer = s.accessToken ?? null;
    return s.user;
  })().finally(() => {
    pendingSignIn = null;
  });
  return pendingSignIn;
}

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  try {
    return await request<T>(path, opts);
  } catch (e) {
    // Inside the SuperApp a lost/expired session is renewed through telebirr and the call
    // retried once — the customer is never sent to the phone/OTP login there. Login and
    // logout routes themselves are left alone (except /auth/me, the session check).
    const isAuthRoute = path.startsWith('/auth/') && path !== '/auth/me';
    if (!(e instanceof ApiError) || e.status !== 401 || isAuthRoute) throw e;
    if (!isInSuperApp() && !(await waitForSuperApp())) throw e;
    const user = await telebirrSignIn().catch(() => null);
    if (!user) throw e;
    return request<T>(path, opts);
  }
}
