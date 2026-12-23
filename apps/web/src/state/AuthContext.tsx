import type { PublicUser, RegisterRequest } from "@autrilo/contracts";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { api, ApiClientError } from "../api.js";

interface AuthContextValue {
  status: "checking" | "authenticated" | "anonymous";
  user: PublicUser | null;
  error: string;
  login: (email: string, password: string) => Promise<boolean>;
  register: (input: RegisterRequest) => Promise<boolean>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthContextValue["status"]>("checking");
  const [user, setUser] = useState<PublicUser | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api
      .session()
      .then((session) => {
        if (!active) return;
        setUser(session.user);
        setStatus("authenticated");
      })
      .catch(() => active && setStatus("anonymous"));
    return () => {
      active = false;
    };
  }, []);

  const runAuth = useCallback(async (operation: () => Promise<{ user: PublicUser }>) => {
    setError("");
    try {
      const result = await operation();
      setUser(result.user);
      setStatus("authenticated");
      return true;
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : "Authentication failed");
      return false;
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      error,
      login: (email, password) => runAuth(() => api.login(email, password)),
      register: (input) => runAuth(() => api.register(input)),
      logout: async () => {
        try {
          await api.logout();
        } finally {
          setUser(null);
          setStatus("anonymous");
        }
      },
    }),
    [error, runAuth, status, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}
