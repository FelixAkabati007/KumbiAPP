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
    <Card className="mb-6 rounded-3xl border border-orange-200 bg-white/80 shadow-md backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/80">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-gray-100">
            <ShieldAlert className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            Executive Approvals &amp; Property Pulse
          </CardTitle>
          <CardDescription>
            Live cross-department queues requiring General Manager or Administrator attention
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </CardHeader>
      <CardContent>
        {!metrics ? (
          <p className="text-sm text-muted-foreground">{loading ? "Loading department queues..." : "Queue summary unavailable."}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
            {items.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className="flex flex-col justify-between rounded-2xl border border-orange-200/80 bg-orange-50/40 p-3 transition hover:border-orange-400 hover:bg-orange-50 dark:border-orange-800/70 dark:bg-orange-950/20 dark:hover:border-orange-600"
              >
                <span className="text-xs font-medium text-muted-foreground leading-snug">{item.label}</span>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-xl font-bold text-gray-900 dark:text-gray-100">{item.count}</span>
                  {item.urgent && <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Action</Badge>}
                </div>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
