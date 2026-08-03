import { apiRequest, refreshSession, SessionUser, setAccessToken } from './client';

interface AuthResponse {
  accessToken: string;
  user: SessionUser;
}

async function startSession(path: string, email: string, password: string): Promise<SessionUser> {
  const session = await apiRequest<AuthResponse>(path, {
    method: 'POST',
    body: { email, password },
    auth: false,
  });
  setAccessToken(session.accessToken);
  return session.user;
}

export const register = (email: string, password: string) =>
  startSession('/auth/register', email, password);

export const login = (email: string, password: string) =>
  startSession('/auth/login', email, password);

export async function restoreSession(): Promise<SessionUser | null> {
  return (await refreshSession())?.user ?? null;
}

export async function logout(): Promise<void> {
  try {
    await apiRequest<void>('/auth/logout', { method: 'POST', auth: false });
  } finally {
    setAccessToken(null);
  }
}

export type CurrentUser = SessionUser;
