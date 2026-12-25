"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Building2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface HotelOverviewMetrics {
  availableRooms: number;
  occupiedRooms: number;
  dirtyOrCleaningRooms: number;
  pendingReservations: number;
  activeInHouseGuests: number;
  pendingHousekeepingTasks: number;
  openMaintenanceTickets: number;
  pendingHotelRefunds: number;
  pendingHotelAttendance: number;
  outstandingFolioBalance: number;
  todayHotelCollections: number;
  lowStockHotelSupplies?: number;
  pendingHotelExpenses?: number;
}

export function HotelManagerOverview({ userRole }: { userRole: string }) {
  const isHotelLead = userRole === "hotelManager";
  const [metrics, setMetrics] = useState<HotelOverviewMetrics | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!isHotelLead) return;
    setLoading(true);
    try {
      const res = await fetch("/api/hotel/overview", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setMetrics(data.metrics ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [isHotelLead]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isHotelLead) return null;

  const cards: Array<{ label: string; value: string | number; href: string; urgent?: boolean }> = metrics
    ? [
        { label: "Available Rooms", value: metrics.availableRooms, href: "/hotels/rooms" },
        { label: "Occupied / In-House", value: `${metrics.occupiedRooms} (${metrics.activeInHouseGuests})`, href: "/hotels/check-in" },
        { label: "Dirty / Cleaning Rooms", value: metrics.dirtyOrCleaningRooms, href: "/hotels/housekeeping", urgent: metrics.dirtyOrCleaningRooms > 0 },
        { label: "Upcoming Reservations", value: metrics.pendingReservations, href: "/hotels/reservations" },
        { label: "Open Housekeeping", value: metrics.pendingHousekeepingTasks, href: "/hotels/housekeeping", urgent: metrics.pendingHousekeepingTasks > 0 },
        { label: "Maintenance Tickets", value: metrics.openMaintenanceTickets, href: "/hotels/maintenance", urgent: metrics.openMaintenanceTickets > 0 },
        { label: "Hotel Refunds", value: metrics.pendingHotelRefunds, href: "/refunds", urgent: metrics.pendingHotelRefunds > 0 },
        { label: "Shift Check-Ins Pending", value: metrics.pendingHotelAttendance, href: "/attendance", urgent: metrics.pendingHotelAttendance > 0 },
        { label: "Low-Stock Hotel Supplies", value: metrics.lowStockHotelSupplies ?? 0, href: "/hotels/housekeeping", urgent: (metrics.lowStockHotelSupplies ?? 0) > 0 },
        { label: "Hotel / Repair Claims", value: metrics.pendingHotelExpenses ?? 0, href: "/operations", urgent: (metrics.pendingHotelExpenses ?? 0) > 0 },
        { label: "Open Folio Balance", value: `GHS ${metrics.outstandingFolioBalance.toFixed(2)}`, href: "/hotels/check-in", urgent: metrics.outstandingFolioBalance > 0 },
        { label: "Today's Hotel Revenue", value: `GHS ${metrics.todayHotelCollections.toFixed(2)}`, href: "/reports" },
      ]
    : [];

  return (
    <Card className="mb-6 rounded-3xl border border-orange-200 bg-white/80 shadow-md backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/80">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-gray-100">
            <Building2 className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            Hotel Occupancy &amp; Guest Operations Pulse
          </CardTitle>
          <CardDescription>
            Live room inventory, arrivals, housekeeping queue, guest folios, hotel refunds, and shift readiness
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </CardHeader>
      <CardContent>
        {!metrics ? (
          <p className="text-sm text-muted-foreground">{loading ? "Loading hotel metrics..." : "Metrics unavailable."}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            {cards.map((card) => (
              <Link
                key={card.label}
                href={card.href}
                className="flex flex-col justify-between rounded-2xl border border-orange-200/80 bg-orange-50/40 p-3 transition hover:border-orange-400 hover:bg-orange-50 dark:border-orange-800/70 dark:bg-orange-950/20 dark:hover:border-orange-600"
              >
                <span className="text-xs font-medium text-muted-foreground leading-snug">{card.label}</span>
                <div className="mt-2 flex items-center justify-between gap-1">
                  <span className="text-lg font-bold text-gray-900 dark:text-gray-100 truncate">{card.value}</span>
                  {card.urgent && <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Action</Badge>}
                </div>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
