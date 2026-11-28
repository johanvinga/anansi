import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { queryClient } from "../api/query-client";
import { apiRequest } from "../api/client";
import type { CurrentUser } from "../api/types";
import { AuthContext } from "./auth-state";
import { sessionErrorAction } from "./session-recovery";

interface AuthProviderProps {
  children: ReactNode;
}

type SessionState =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | { status: "anonymous"; signedOut: boolean }
  | { status: "authenticated"; user: CurrentUser };

export function AuthProvider({ children }: AuthProviderProps) {
  const [session, setSession] = useState<SessionState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    apiRequest<{ user: CurrentUser }>("GET", "/auth/me")
      .then((result) => {
        if (active) setSession({ status: "authenticated", user: result.user });
      })
      .catch((error: unknown) => {
        if (!active) return;
        const action = sessionErrorAction(error);
        if (action === "signIn") {
          setSession({ status: "anonymous", signedOut: false });
          return;
        }
        setSession({ status: "error", error: error ?? new Error("Session check failed.") });
        if (action === "retry") {
          retryTimer = setTimeout(() => setAttempt((value) => value + 1), 5000);
        }
      });
    return () => {
      active = false;
      clearTimeout(retryTimer);
    };
  }, [attempt]);

  const retrySession = useCallback(() => setAttempt((value) => value + 1), []);
  const setUser = useCallback((user: CurrentUser) => setSession({ status: "authenticated", user }), []);

  const login = useCallback(async (email: string, password: string) => {
    const result = await apiRequest<{ user: CurrentUser }>("POST", "/auth/login", { email, password });
    queryClient.clear();
    setUser(result.user);
  }, [setUser]);

  const logout = useCallback(async () => {
    try {
      await apiRequest<void>("POST", "/auth/logout");
    } finally {
      queryClient.clear();
      setSession({ status: "anonymous", signedOut: true });
    }
  }, []);

  const value = useMemo(
    () => ({
      user: session.status === "authenticated" ? session.user : null,
      isLoading: session.status === "loading",
      sessionError: session.status === "error" ? session.error : null,
      signedOut: session.status === "anonymous" && session.signedOut,
      retrySession,
      login,
      logout,
      setUser,
    }),
    [session, retrySession, login, logout, setUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
