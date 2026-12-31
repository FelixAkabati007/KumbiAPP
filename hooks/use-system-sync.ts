import { useState, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useOptionalAuth } from "@/components/auth-provider";
import { useOptionalRealtime } from "@/components/realtime-provider";
import { isPublicUnauthenticatedPath } from "@/lib/public-routes";

interface SystemState {
  [key: string]: string;
}

const POLL_INTERVAL = 180_000; // SSE handles instant updates; 3m fallback conserves Neon compute hours
const FETCH_DEDUPE_MS = 5_000;

type SyncListener = (versions: SystemState, lastChecked: Date) => void;

const listeners = new Set<SyncListener>();
let sharedVersions: SystemState = {};
let sharedLastChecked = new Date();
let sharedInterval: ReturnType<typeof setInterval> | null = null;
let sharedInFlight: Promise<void> | null = null;
let lastFetchedAt = 0;
let sseConnectedFlag = false;
let listenersAttached = false;

async function fetchSharedSystemSync(force = false, isIntervalPoll = false) {
  if (typeof window === "undefined") return;
  if (document.hidden || !navigator.onLine) return;
  if (isIntervalPoll && sseConnectedFlag) return;
  if (!force && sharedInFlight) return sharedInFlight;
  if (!force && lastFetchedAt > 0 && Date.now() - lastFetchedAt < FETCH_DEDUPE_MS) return;

  sharedInFlight = (async () => {
    try {
      const res = await fetch("/api/system/sync", { cache: "no-store" });
      if (!res.ok) return;
      const newState = (await res.json()) as SystemState;
      lastFetchedAt = Date.now();
      const hasChanges = Object.keys(newState).some((key) => newState[key] !== sharedVersions[key]);
      if (hasChanges) {
        sharedVersions = newState;
      }
      sharedLastChecked = new Date();
      if (hasChanges) {
        listeners.forEach((cb) => cb(sharedVersions, sharedLastChecked));
      }
    } catch {
      // ignore transient network errors cleanly
    } finally {
      sharedInFlight = null;
    }
  })();

  return sharedInFlight;
}

const handleVisibilityChange = () => {
  if (!document.hidden && listeners.size > 0) void fetchSharedSystemSync(false, false);
};

const handleOnline = () => {
  if (listeners.size > 0) void fetchSharedSystemSync(false, false);
};

function startSharedSyncIfNeeded() {
  if (typeof window === "undefined") return;
  if (!sharedInterval) {
    sharedInterval = setInterval(() => {
      void fetchSharedSystemSync(true, true);
    }, POLL_INTERVAL);
  }
  if (!listenersAttached) {
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);
    listenersAttached = true;
  }
}

function stopSharedSyncIfIdle() {
  if (listeners.size > 0) return;
  if (sharedInterval) {
    clearInterval(sharedInterval);
    sharedInterval = null;
  }
  if (listenersAttached && typeof window !== "undefined") {
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("online", handleOnline);
    listenersAttached = false;
  }
}

export function useSystemSync() {
  const pathname = usePathname();
  const auth = useOptionalAuth();
  const isAuthenticatedWorkspace = Boolean(auth?.user) && !isPublicUnauthenticatedPath(pathname);
  const realtime = useOptionalRealtime();
  sseConnectedFlag = Boolean(realtime?.connected);

  const [versions, setVersions] = useState<SystemState>(sharedVersions);
  const [lastChecked, setLastChecked] = useState<Date>(sharedLastChecked);
  const isMounted = useRef(true);

  useEffect(() => {
    if (!isAuthenticatedWorkspace) return;
    isMounted.current = true;
    const listener: SyncListener = (nextVersions, nextChecked) => {
      if (!isMounted.current) return;
      setVersions(nextVersions);
      setLastChecked(nextChecked);
    };
    listeners.add(listener);
    startSharedSyncIfNeeded();
    void fetchSharedSystemSync(false, false);

    return () => {
      isMounted.current = false;
      listeners.delete(listener);
      stopSharedSyncIfIdle();
    };
  }, [isAuthenticatedWorkspace]);

  return { versions, lastChecked };
}
