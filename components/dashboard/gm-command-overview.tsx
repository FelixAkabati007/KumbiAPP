"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface ManagerOverviewMetrics {
  pendingAttendance: number;
  pendingRefunds: number;
  pendingInventoryReviews: number;
  pendingTopUps: number;
  pendingVariances: number;
  openMaintenanceTickets: number;
  submittedExpenses: number;
  pendingEventRefunds: number;
  unresolvedComplaints: number;
  activeCheckedInGuests: number;
  openTerminations: number;
}

export function GmCommandOverview({ userRole }: { userRole: string }) {
  const isCommandRole = userRole === "admin" || userRole === "manager";
  const [metrics, setMetrics] = useState<ManagerOverviewMetrics | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!isCommandRole) return;
    setLoading(true);
    try {
      const res = await fetch("/api/manager/overview", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setMetrics(data.metrics ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [isCommandRole]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isCommandRole) return null;

  const items: Array<{ label: string; count: number; href: string; urgent?: boolean }> = metrics
    ? [
        { label: "Shift Check-Ins Pending", count: metrics.pendingAttendance, href: "/attendance", urgent: metrics.pendingAttendance > 0 },
        { label: "Refund Confirmations", count: metrics.pendingRefunds + metrics.pendingEventRefunds, href: "/refunds", urgent: metrics.pendingRefunds + metrics.pendingEventRefunds > 0 },
        { label: "Inventory Stock Reviews", count: metrics.pendingInventoryReviews, href: "/inventory", urgent: metrics.pendingInventoryReviews > 0 },
        { label: "Maintenance Tickets", count: metrics.openMaintenanceTickets, href: "/operations", urgent: metrics.openMaintenanceTickets > 0 },
        { label: "Expense Approvals", count: metrics.submittedExpenses, href: "/expenses", urgent: metrics.submittedExpenses > 0 },
        { label: "Open Complaints", count: metrics.unresolvedComplaints, href: "/complaints", urgent: metrics.unresolvedComplaints > 0 },
        { label: "In-House Guests", count: metrics.activeCheckedInGuests, href: "/hotels/check-in" },
        { label: "HR Termination Cases", count: metrics.openTerminations, href: "/settings?tab=staff", urgent: metrics.openTerminations > 0 },
      ]
    : [];

  return (
    <Card className="relative mb-6 overflow-hidden rounded-3xl border border-orange-200 bg-white/75 shadow-md backdrop-blur-sm transition-all duration-300 hover:shadow-xl dark:border-orange-700 dark:bg-gray-800/75">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-orange-100/25 via-amber-100/20 to-yellow-100/25 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20" />
      <CardHeader className="relative z-10 flex flex-row flex-wrap items-center justify-between gap-3 rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-3 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 text-white shadow-sm">
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
              Executive Approvals &amp; Property Pulse
            </CardTitle>
            <CardDescription className="text-xs sm:text-sm text-orange-900/75 dark:text-orange-200/80">
              Live cross-department queues requiring General Manager or Administrator attention
            </CardDescription>
          </div>
        </div>
        <Button
          size="sm"
          onClick={() => void load()}
          disabled={loading}
          className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 font-semibold text-white shadow-sm hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600"
        >
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="relative z-10 pt-4">
        {!metrics ? (
          <p className="text-sm text-muted-foreground">{loading ? "Loading department queues..." : "Queue summary unavailable."}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
            {items.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className={`group flex flex-col justify-between rounded-2xl border p-3 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                  item.urgent
                    ? "border-orange-300 bg-gradient-to-br from-orange-50/90 via-amber-50/80 to-yellow-50/75 shadow-sm ring-1 ring-orange-400/50 hover:border-orange-500 dark:border-orange-600 dark:from-orange-950/45 dark:via-amber-950/35 dark:to-yellow-950/30 dark:ring-orange-500/40"
                    : "border-orange-200/80 bg-gradient-to-br from-orange-50/55 via-amber-50/40 to-yellow-50/40 hover:border-orange-400 hover:from-orange-50/85 hover:to-amber-50/75 dark:border-orange-800/60 dark:from-orange-950/25 dark:via-amber-950/20 dark:to-yellow-950/15 dark:hover:border-orange-600"
                }`}
              >
                <span className="text-xs font-medium leading-snug text-orange-950/80 dark:text-orange-100/80">
                  {item.label}
                </span>
                <div className="mt-2 flex items-center justify-between gap-1">
                  <span className="text-xl font-bold tabular-nums text-orange-700 dark:text-orange-300">
                    {item.count}
                  </span>
                  {item.urgent && (
                    <Badge className="border-0 bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 px-1.5 py-0 text-[10px] font-semibold text-white shadow-sm">
                      Action
                    </Badge>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
