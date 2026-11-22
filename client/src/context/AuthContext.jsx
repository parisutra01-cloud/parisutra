import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { api } from '../api/client.js';
import { firebaseAuth, googleAuthProvider, isFirebaseConfigured } from '../lib/firebase.js';
import { SESSION_CHECK_TIMEOUT_MS, describeSessionFailure, isSessionRejected } from '../utils/sessionCheck.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // Set when the stored session couldn't be verified for a temporary reason (QA-12). The token is kept.
  const [sessionError, setSessionError] = useState(null);
  // Every session check, login and logout gets a new number, so a late answer to an older check
  // (React StrictMode runs the start-up effect twice in development, or a retry) is ignored.
  const checkId = useRef(0);

  const persist = useCallback((token, nextUser) => {
    checkId.current += 1;
    localStorage.setItem('arc_token', token);
    setSessionError(null);
    setLoading(false);
    setUser(nextUser);
  }, []);

  const logout = useCallback(() => {
    checkId.current += 1;
    localStorage.removeItem('arc_token');
    setSessionError(null);
    setLoading(false);
    setUser(null);
    if (firebaseAuth) {
      signOut(firebaseAuth).catch(() => {});
    }
  }, []);

  /**
   * Verifies the stored token with GET /auth/me. Only a definite rejection (400/401/404) signs the user
   * out; temporary failures keep the token and set sessionError so the UI can offer a retry.
   * There is no automatic retry.
   */
  const checkSession = useCallback(async () => {
    const token = localStorage.getItem('arc_token');
    const id = ++checkId.current;
    if (!token) {
      setSessionError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setSessionError(null);
    try {
      const data = await api('/auth/me', { signal: AbortSignal.timeout(SESSION_CHECK_TIMEOUT_MS) });
      if (id !== checkId.current) return;
      setUser(data.user);
    } catch (err) {
      if (id !== checkId.current) return;
      // Only clear the token that was actually checked (never a newer one from a later sign-in).
      if (isSessionRejected(err)) {
        if (localStorage.getItem('arc_token') === token) logout();
      } else {
        setSessionError(describeSessionFailure(err));
      }
    } finally {
      if (id === checkId.current) setLoading(false);
    }
  }, [logout]);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  const login = useCallback(async (email, password) => {
    const data = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    persist(data.token, data.user);
    return data.user;
  }, [persist]);

  const register = useCallback(async (payload) => {
    const data = await api('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    persist(data.token, data.user);
    return data.user;
  }, [persist]);

  const loginWithGoogle = useCallback(async () => {
    if (!isFirebaseConfigured || !firebaseAuth) {
      throw new Error('Google sign-in is not configured. Add the VITE_FIREBASE_* keys to server/.env and restart the client.');
    }
    const result = await signInWithPopup(firebaseAuth, googleAuthProvider);
    const idToken = await result.user.getIdToken();
    const data = await api('/auth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
    persist(data.token, data.user);
    return data.user;
  }, [persist]);

  const refreshUser = useCallback(async () => {
    const data = await api('/auth/me');
    setUser(data.user);
    return data.user;
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      login,
      register,
      loginWithGoogle,
      logout,
      refreshUser,
      sessionError,
      retrySession: checkSession,
      isAdmin: user?.role === 'admin',
      googleAuthEnabled: isFirebaseConfigured,
    }),
    [user, loading, login, register, loginWithGoogle, logout, refreshUser, sessionError, checkSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
