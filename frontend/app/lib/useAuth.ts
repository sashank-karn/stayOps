"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, AuthUser, clearStoredAuth, getStoredUser, logoutSession, setStoredAuth } from "./api";

export function routeForRole(role?: string): string {
  if (role === "admin") return "/admin";
  if (role === "tenant") return "/resident";
  return "/manager";
}

export function useAuth(allowedRoles?: string[]) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);

  const verifySession = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/auth/me");
      if (!res.ok) {
        clearStoredAuth();
        setUser(null);
        router.replace("/login");
        return;
      }
      const data: AuthUser = await res.json();
      if (!data.authenticated) {
        clearStoredAuth();
        setUser(null);
        router.replace("/login");
        return;
      }
      setStoredAuth(data);
      setUser(data);
      if (allowedRoles && !allowedRoles.includes(data.role)) {
        setUnauthorized(true);
      } else {
        setUnauthorized(false);
      }
    } catch {
      const cached = getStoredUser();
      if (!cached) {
        router.replace("/login");
      } else {
        setUser(cached);
        if (allowedRoles && !allowedRoles.includes(cached.role)) {
          setUnauthorized(true);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [allowedRoles?.join(","), router]);

  useEffect(() => {
    verifySession();
  }, [verifySession]);

  const logout = useCallback(async () => {
    await logoutSession();
    setUser(null);
    router.push("/login");
  }, [router]);

  return { user, setUser, loading, unauthorized, logout, refreshUser: verifySession };
}
