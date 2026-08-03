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

export const login = (email: string, password: string) =>
  startSession('/auth/login', email, password);

export interface RegistrationInput {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  phone?: string;
}

export interface RegistrationPending {
  email: string;
  expiresInSeconds: number;
  delivery: {
    status: 'accepted';
    mode: 'capture' | 'smtp';
  };
}

export const requestRegistration = (input: RegistrationInput) =>
  apiRequest<RegistrationPending>('/auth/register', {
    method: 'POST',
    body: input,
    auth: false,
  });

export async function verifyEmail(email: string, otp: string): Promise<SessionUser> {
  const session = await apiRequest<AuthResponse>('/auth/verify-email', {
    method: 'POST',
    body: { email, otp },
    auth: false,
  });
  setAccessToken(session.accessToken);
  return session.user;
}

export const resendVerification = (email: string) =>
  apiRequest<Omit<RegistrationPending, 'email'>>('/auth/resend-verification', {
    method: 'POST',
    body: { email },
    auth: false,
  });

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
