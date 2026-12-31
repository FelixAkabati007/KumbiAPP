"use client";

import { RefreshCw, Wifi, WifiOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalRealtime } from "@/components/realtime-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const HOTEL_TOPICS = new Set(["hotel.updated", "housekeeping.updated", "vip.updated", "dashboard.updated"]);

export function useHotelLiveSync(onChange: () => Promise<void> | void) {
  const realtime = useOptionalRealtime();
  const connected = Boolean(realtime?.connected);
  const [refreshing, setRefreshing] = useState(false);
  const callback = useRef(onChange);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshInFlight = useRef<Promise<void> | null>(null);
  callback.current = onChange;

  const refresh = useCallback(async () => {
    if (refreshInFlight.current) return refreshInFlight.current;
    const run = (async () => {
      setRefreshing(true);
      try { await callback.current(); }
      finally { setRefreshing(false); refreshInFlight.current = null; }
    })();
    refreshInFlight.current = run;
    return run;
  }, []);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => { void refresh(); }, 150);
  }, [refresh]);

  // Trigger hotel refresh from unified /api/realtime SSE events instead of opening a second DB-polling SSE stream
  useEffect(() => {
    const topic = realtime?.lastEvent?.topic;
    if (topic && HOTEL_TOPICS.has(topic)) {
      scheduleRefresh();
      window.dispatchEvent(new Event("hotelDataUpdated"));
    }
  }, [realtime?.lastEvent, scheduleRefresh]);

  // Lightweight fallback poll only when SSE is disconnected and tab is visible
  useEffect(() => {
    if (connected) return;
    const poll = () => {
      if (!document.hidden && navigator.onLine) scheduleRefresh();
    };
    const interval = setInterval(poll, 30_000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [connected, scheduleRefresh]);

  useEffect(() => () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
  }, []);

  return { connected, refreshing, refresh };
}

export function LiveSyncToolbar({ connected, refreshing, onRefresh }: { connected: boolean; refreshing: boolean; onRefresh: () => void }) {
  return <div className="flex items-center gap-2">
    <Badge variant={connected ? "secondary" : "destructive"} className="hidden sm:inline-flex gap-1">
      {connected ? <Wifi data-icon="inline-start" /> : <WifiOff data-icon="inline-start" />}
      {connected ? "Live sync" : "Sync reconnecting"}
    </Badge>
    <Button type="button" variant="outline" onClick={onRefresh} disabled={refreshing} aria-label="Refresh hotel data">
      <RefreshCw data-icon="inline-start" className={refreshing ? "animate-spin" : undefined} />
      {refreshing ? "Refreshing" : "Refresh"}
    </Button>
  </div>;
}
