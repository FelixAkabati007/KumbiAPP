"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useOptionalAuth } from "@/components/auth-provider";
import { isPublicUnauthenticatedPath } from "@/lib/public-routes";

type RealtimeEvent = { topic: string; resource?: string | null; at?: string };
type RealtimeContextValue = { connected: boolean; lastEvent: RealtimeEvent | null; publish: (event: RealtimeEvent) => Promise<void> };

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const auth = useOptionalAuth();
  const isAuthenticatedWorkspace = Boolean(auth?.user) && !isPublicUnauthenticatedPath(pathname);
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<RealtimeEvent | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) return;
    refreshTimer.current = setTimeout(() => { refreshTimer.current = null; router.refresh(); }, 150);
  }, [router]);

  useEffect(() => {
    if (!isAuthenticatedWorkspace) {
      setConnected(false);
      return;
    }
    let source: EventSource | null = null;
    let fallback: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let reconnectDelay = 3000;
    const connect = () => {
      if (stopped || document.hidden || !navigator.onLine) return;
      source?.close();
      source = new EventSource("/api/realtime");
      source.onopen = () => { setConnected(true); reconnectDelay = 3000; if (fallback) { clearInterval(fallback); fallback = null; } };
      const handleEvent = (message: MessageEvent<string>) => {
        if (document.hidden) return;
        try {
          const event = JSON.parse(message.data) as RealtimeEvent;
          setLastEvent(event);
          scheduleRefresh();
        } catch {
          // Ignore malformed realtime payloads without interrupting the stream.
        }
      };
      source.onmessage = handleEvent;
      ["attendance.updated", "dashboard.updated", "hotel.updated", "pos.updated", "orders.updated", "menu.updated", "inventory.updated", "finance.updated", "payments.updated", "refunds.updated", "staff.updated", "housekeeping.updated", "events.updated", "notifications.updated", "announcements.updated", "vip.updated", "feature_toggles.updated", "performance.updated", "gym.updated"].forEach((topic) => source?.addEventListener(topic, handleEvent));
      source.onerror = () => {
        setConnected(false);
        source?.close();
        if (!fallback) fallback = setInterval(() => { if (!document.hidden && navigator.onLine) router.refresh(); }, 60_000);
        if (!stopped && !reconnectTimer) {
          reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, reconnectDelay);
          reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
        }
      };
    };
    connect();
    const handleVisibilityChange = () => {
      if (!document.hidden && (!source || source.readyState === EventSource.CLOSED)) connect();
    };
    const handleOnline = () => {
      reconnectDelay = 1000;
      if (!source || source.readyState === EventSource.CLOSED) connect();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);
    return () => {
      stopped = true;
      source?.close();
      if (fallback) clearInterval(fallback);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
    };
  }, [router, scheduleRefresh, isAuthenticatedWorkspace]);

  const publish = useCallback(async (event: RealtimeEvent) => {
    if (!isAuthenticatedWorkspace) return;
    await fetch("/api/realtime", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(event) });
  }, [isAuthenticatedWorkspace]);
  const value = useMemo(() => ({ connected, lastEvent, publish }), [connected, lastEvent, publish]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime() {
  const value = useContext(RealtimeContext);
  if (!value) throw new Error("useRealtime must be used inside RealtimeProvider");
  return value;
}

export function useOptionalRealtime() {
  return useContext(RealtimeContext);
}
