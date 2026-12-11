"use client";

import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { setActiveRecordOwner } from "@/lib/sync/account-ownership";

/**
 * Signed-in state for the browser. The session itself is an httpOnly
 * `sb_session` cookie set by `/api/auth/login`; the browser never holds a
 * token. `session.access_token` stays an empty string so existing callers that
 * still add an `Authorization` header keep working (the server reads the
 * cookie and ignores the header).
 */
export type AuthUser = {
  id: string;
  /** Login name; exposed as `email` for components written for e-mail login. */
  email: string;
  username: string;
  displayName: string | null;
};

export type AuthSession = {
  user: AuthUser;
  access_token: "";
};

export type AuthQuota = { limit: number; used: number; remaining: number };

/**
 * Stand-in for the hosted Supabase client. Components still pass `supabase` to
 * repository functions and guard on it being present; the local repositories
 * ignore it and talk to the same-origin API with the session cookie.
 */
export const LOCAL_DATA_CLIENT = Object.freeze({ kind: "local" as const });
export type LocalDataClient = typeof LOCAL_DATA_CLIENT;

export type AuthContextValue = {
  /** Present while signed in; see LOCAL_DATA_CLIENT. */
  supabase: LocalDataClient | null;
  session: AuthSession | null;
  user: AuthUser | null;
  quota: AuthQuota | null;
  loading: boolean;
  error: string | null;
  signInWithPassword: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
};

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

type MeResponse = {
  user: { id: string; username: string; displayName: string | null } | null;
  quota: AuthQuota | null;
};

function toSession(user: NonNullable<MeResponse["user"]>): AuthSession {
  return {
    user: {
      id: user.id,
      email: user.username,
      username: user.username,
      displayName: user.displayName,
    },
    access_token: "",
  };
}

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [quota, setQuota] = useState<AuthQuota | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/me", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const body = (await response.json()) as MeResponse;
      const next = body.user ? toSession(body.user) : null;
      setActiveRecordOwner(next?.user.id || null);
      setSession(next);
      setQuota(body.quota);
      setError(null);
    } catch {
      setError("账户状态暂时无法读取，请检查网络后刷新。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signInWithPassword = useCallback(
    async (username: string, password: string) => {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || "登录失败，请稍后再试。");
      }
      await refresh();
    },
    [refresh],
  );

  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    setActiveRecordOwner(null);
    setSession(null);
    setQuota(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      supabase: session ? LOCAL_DATA_CLIENT : null,
      session,
      user: session?.user || null,
      quota,
      loading,
      error,
      signInWithPassword,
      signOut,
      refresh,
    }),
    [error, loading, quota, refresh, session, signInWithPassword, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}