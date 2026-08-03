import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import * as authApi from '../api/auth';

interface AuthContextValue {
  user: authApi.CurrentUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<authApi.CurrentUser>;
  requestRegistration: (input: authApi.RegistrationInput) => Promise<authApi.RegistrationPending>;
  verifyEmail: (email: string, otp: string) => Promise<authApi.CurrentUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<authApi.CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    authApi
      .restoreSession()
      .then((restored) => {
        if (active) setUser(restored);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const login = async (email: string, password: string) => {
    const authenticated = await authApi.login(email, password);
    setUser(authenticated);
    return authenticated;
  };

  const requestRegistration = (input: authApi.RegistrationInput) =>
    authApi.requestRegistration(input);

  const verifyEmail = async (email: string, otp: string) => {
    const authenticated = await authApi.verifyEmail(email, otp);
    setUser(authenticated);
    return authenticated;
  };

  const logout = async () => {
    await authApi.logout();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{ user, loading, login, requestRegistration, verifyEmail, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
