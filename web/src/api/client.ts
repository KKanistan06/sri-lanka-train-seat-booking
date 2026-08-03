const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface SessionUser {
  id: string;
  email: string;
  role: 'passenger' | 'admin';
  firstName: string | null;
  lastName: string | null;
}

interface SessionResponse {
  accessToken: string;
  user: SessionUser;
}

let accessToken: string | null = null;
let refreshInFlight: Promise<SessionResponse | null> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

async function responseError(response: Response): Promise<ApiError> {
  let message = response.statusText || 'Request failed';
  try {
    const body = await response.json();
    message = Array.isArray(body.message) ? body.message.join(', ') : body.message || message;
  } catch {
    // Non-JSON response: retain the HTTP status text.
  }
  return new ApiError(response.status, message);
}

/** Restores/rotates the server-side session using the HttpOnly refresh cookie. */
export function refreshSession(): Promise<SessionResponse | null> {
  if (refreshInFlight) return refreshInFlight;

  const performRefresh = () =>
    fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
      .then(async (response) => {
        if (!response.ok) {
          accessToken = null;
          return null;
        }
        const session = (await response.json()) as SessionResponse;
        accessToken = session.accessToken;
        return session;
      })
      .catch(() => {
        accessToken = null;
        return null;
      });

  // Refresh cookies are shared by tabs. The browser lock prevents two tabs
  // from concurrently presenting the same one-time token and triggering
  // legitimate reuse detection against each other.
  let guardedRefresh: Promise<SessionResponse | null>;
  if (typeof navigator !== 'undefined' && navigator.locks) {
    const locked = navigator.locks.request<Promise<SessionResponse | null>>(
      'rail-auth-refresh',
      performRefresh,
    );
    guardedRefresh = locked.then((session) => session);
  } else {
    guardedRefresh = performRefresh();
  }

  const result = guardedRefresh.finally(() => {
    refreshInFlight = null;
  });
  refreshInFlight = result;

  return result;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE' | 'PATCH' | 'PUT';
  body?: unknown;
  auth?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true } = options;

  const doFetch = () => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return fetch(`${API_URL}${path}`, {
      method,
      credentials: 'include',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  };

  let response = await doFetch();
  if (response.status === 401 && auth) {
    const session = await refreshSession();
    if (session) response = await doFetch();
  }

  if (!response.ok) throw await responseError(response);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
