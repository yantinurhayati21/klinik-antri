import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { api, hasToken, setToken, setUnauthorizedHandler } from "./api";
import type { AuthResponse, Role, User } from "./types";

interface AuthState {
  user: User | null;
  loading: boolean;
  /** True right after the user pressed "Keluar" (not when a session expired). */
  signedOut: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (u: { name: string; email: string; phone: string; password: string }) => Promise<User>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(hasToken());
  const [signedOut, setSignedOut] = useState(false);
  const { pathname } = useLocation();

  // The flag only steers the redirect right after "Keluar"; later visits to a
  // protected page ask the guest to sign in as usual.
  useEffect(() => {
    if (signedOut && pathname === "/") setSignedOut(false);
  }, [signedOut, pathname]);

  const clear = useCallback(() => {
    setToken(null);
    setUser(null);
    qc.clear();
  }, [qc]);

  const logout = useCallback(() => {
    setSignedOut(true);
    clear();
  }, [clear]);

  useEffect(() => {
    // An expired session is not a sign-out: protected pages send the user to sign in again.
    setUnauthorizedHandler(clear);
    if (!hasToken()) return;
    api
      .me()
      .then(setUser)
      .catch(() => clear())
      .finally(() => setLoading(false));
  }, [clear]);

  const value = useMemo<AuthState>(() => {
    const signIn = (res: AuthResponse) => {
      setToken(res.token);
      setSignedOut(false);
      qc.invalidateQueries();
      setUser(res.user);
      return res.user;
    };
    return {
      user,
      loading,
      signedOut,
      logout,
      login: async (email, password) => signIn(await api.login(email, password)),
      register: async (u) => signIn(await api.register(u)),
    };
  }, [user, loading, signedOut, logout, qc]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

/** Each role's home page. */
export const homeFor = (role: Role) => (role === "receptionist" ? "/petugas" : role === "doctor" ? "/ruang" : "/");

const areas: { prefix: string; role: Role }[] = [
  { prefix: "/petugas", role: "receptionist" },
  { prefix: "/ruang", role: "doctor" },
  { prefix: "/antrean", role: "patient" },
];

/** After sign-in: back to the page the user came from, if their role may open it; otherwise their home. */
export function afterLogin(u: User, from?: string) {
  if (!from || from.startsWith("/masuk") || from.startsWith("/daftar")) return homeFor(u.role);
  const area = areas.find((a) => from.startsWith(a.prefix));
  if (area && area.role !== u.role) return homeFor(u.role);
  if (from === "/" && u.role !== "patient") return homeFor(u.role);
  return from;
}
