"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import {
  getOfflineCachedUser,
  setOfflineCachedUser,
  clearOfflineCachedUser,
  initOfflineSyncListeners,
  setOfflineSyncToken,
} from "@/lib/offline-storage";
import { isPublicUnauthenticatedPath } from "@/lib/public-routes";
import { unsubscribeDevicePushOnLogout } from "@/lib/notifications";

interface AppUser {
  id: string;
  role: string;
  name: string;
  email: string;
  avatar_url?: string;
}

interface AuthContextType {
  user: AppUser | null;
  login: (
    email: string,
    password: string
  ) => Promise<{ success: boolean; error?: string; code?: string }>;
  signup: (
    email: string,
    password: string,
    name: string,
    role: string,
    honeypot?: string
  ) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  switchRole: (role: string) => void;
  refreshUser: () => Promise<void>;
  isLoading: boolean;
  authLoading: boolean;
  isDatabaseReady: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [user, setUser] = useState<AppUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isDatabaseReady] = useState(true);
  const authRequestRef = React.useRef<Promise<void> | null>(null);
  const hasVerifiedSessionRef = React.useRef(false);
  const userIdRef = React.useRef<string | null>(null);
  userIdRef.current = user?.id ?? null;

  const checkAuth = useCallback(async () => {
    if (authRequestRef.current) return authRequestRef.current;
    const request = (async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          setUser(data.user);
          hasVerifiedSessionRef.current = Boolean(data.user);
          if (data.user) {
            setOfflineCachedUser(data.user);
            if (typeof data.offlineSyncToken === "string") {
              setOfflineSyncToken(data.offlineSyncToken);
            }
          }
        } else {
          // If explicit unauthorized (401/403), invalidate cached session
          if (res.status === 401 || res.status === 403) {
            hasVerifiedSessionRef.current = false;
            clearOfflineCachedUser();
            setUser(null);
          } else {
            // Server error or non-auth 5xx - fallback to cached session if available
            const cached = getOfflineCachedUser();
            if (cached) {
              setUser(cached);
              hasVerifiedSessionRef.current = true;
            } else {
              setUser(null);
            }
          }
        }
      } catch (error) {
        // Network error / offline mode
        const cached = getOfflineCachedUser();
        if (cached) {
          setUser(cached);
        } else {
          console.error("Auth check failed:", error);
          setUser(null);
        }
      }
    })();
    authRequestRef.current = request;
    try {
      await request;
    } finally {
      authRequestRef.current = null;
    }
  }, []);

  // Initialize offline sync listeners once on client mount and re-validate auth upon reconnection
  useEffect(() => {
    initOfflineSyncListeners();
    const handleOnline = () => {
      void checkAuth();
    };
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
    };
  }, [checkAuth]);

  useEffect(() => {
    if (isPublicUnauthenticatedPath(pathname)) {
      hasVerifiedSessionRef.current = false;
      setUser(null);
      setIsLoading(false);
      return;
    }

    // Once authenticated & verified in this client session, avoid re-fetching
    // /api/auth/me and flashing loading states on every route transition.
    if (hasVerifiedSessionRef.current && userIdRef.current) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    checkAuth().finally(() => setIsLoading(false));
  }, [checkAuth, pathname]);

  // Re-fetches the current user (e.g. after avatar/profile updates) so
  // context consumers stay in sync without requiring a full page reload.
  const refreshUser = useCallback(async (): Promise<void> => {
    await checkAuth();
  }, [checkAuth]);

  const login = useCallback(
    async (
      email: string,
      password: string
    ): Promise<{ success: boolean; error?: string; code?: string }> => {
      setIsLoading(true);
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          cache: "no-store",
          body: JSON.stringify({ email, password }),
        });

        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          setUser(data.user);
          hasVerifiedSessionRef.current = Boolean(data.user);
          if (data.user) {
            setOfflineCachedUser(data.user);
            if (typeof data.offlineSyncToken === "string") {
              setOfflineSyncToken(data.offlineSyncToken);
            }
          }
          return { success: true };
        }
        return {
          success: false,
          error: data.error || "Invalid email or password. Please try again.",
          code: typeof data.code === "string" ? data.code : undefined,
        };
      } catch (error) {
        console.error("Login failed:", error);
        return {
          success: false,
          error: "Sign in is temporarily unavailable. Please check your network connection and try again.",
          code: "network_error",
        };
      } finally {
        setIsLoading(false);
      }
    },
    []
  );

  const signup = useCallback(async (
    email: string,
    password: string,
    name: string,
    role: string,
    honeypot?: string
  ): Promise<{ success: boolean; error?: string }> => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          name,
          role,
          confirm_email_address: honeypot,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        // Do not set user here; account is created but not verified yet
        return { success: true };
      }
      return { success: false, error: data.error || "Signup failed" };
    } catch (error) {
      console.error("Signup failed:", error);
      return { success: false, error: "Network error during signup" };
    } finally {
      setIsLoading(false);
    }
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      await unsubscribeDevicePushOnLogout().catch(() => {});
      await fetch("/api/auth/logout", { method: "POST" });
    } catch (error) {
      console.error("Logout failed:", error);
    } finally {
      clearOfflineCachedUser();
      hasVerifiedSessionRef.current = false;
      setUser(null);
      setIsLoading(false);
    }
  }, []);

  const switchRole = useCallback((role: string) => {
    // Role switching is not supported in real auth without admin privileges or re-login
    // For now, we'll just log it or we could implement an impersonation feature later
    console.warn(
      "Switching role is not supported in production mode yet.",
      role
    );
  }, []);

  const value = useMemo(() => ({
    user,
    login,
    signup,
    logout,
    switchRole,
    refreshUser,
    isLoading,
    authLoading: isLoading,
    isDatabaseReady,
  }), [user, login, signup, logout, switchRole, refreshUser, isLoading, isDatabaseReady]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

export function useOptionalAuth() {
  return useContext(AuthContext) ?? null;
}
