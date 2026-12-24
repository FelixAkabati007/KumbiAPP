"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface OperationsOverviewMetrics {
  openTickets: number;
  urgentTickets: number;
  pendingVerificationTickets: number;
  pendingRepairExpenses: number;
  approvedUnpaidExpenses: number;
  upcomingEvents: number;
  todaysGymSessions: number;
  pendingOpsAttendance: number;
  lowStockOpsSupplies: number;
}

export function OperationsManagerOverview({ userRole }: { userRole: string }) {
  const isOpsLead = userRole === "operationsManager";
  const [metrics, setMetrics] = useState<OperationsOverviewMetrics | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!isOpsLead) return;
    setLoading(true);
    try {
      const res = await fetch("/api/operations/overview", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setMetrics(data.metrics ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [isOpsLead]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isOpsLead) return null;

  const cards: Array<{ label: string; value: string | number; href: string; urgent?: boolean }> = metrics
    ? [
        { label: "Open Maintenance Tickets", value: metrics.openTickets, href: "/operations", urgent: metrics.openTickets > 0 },
        { label: "Urgent / High Priority", value: metrics.urgentTickets, href: "/hotels/maintenance", urgent: metrics.urgentTickets > 0 },
        { label: "Awaiting Verification", value: metrics.pendingVerificationTickets, href: "/operations", urgent: metrics.pendingVerificationTickets > 0 },
        { label: "Pending Repair Claims", value: metrics.pendingRepairExpenses, href: "/operations", urgent: metrics.pendingRepairExpenses > 0 },
        { label: "Committed / Unpaid Repairs", value: `GHS ${metrics.approvedUnpaidExpenses.toFixed(2)}`, href: "/operations" },
        { label: "Low-Stock Ops Supplies", value: metrics.lowStockOpsSupplies, href: "/operations", urgent: metrics.lowStockOpsSupplies > 0 },
        { label: "Active & Planned Events", value: metrics.upcomingEvents, href: "/events" },
        { label: "Today's Gym Sessions", value: metrics.todaysGymSessions, href: "/gym" },
        { label: "Ops / Security Check-Ins Pending", value: metrics.pendingOpsAttendance, href: "/attendance", urgent: metrics.pendingOpsAttendance > 0 },
      ]
    : [];

  return (
    <Card className="mb-6 rounded-3xl border border-orange-200 bg-white/80 shadow-md backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/80">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-gray-100">
            <Wrench className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            Operations, Maintenance &amp; Facilities Pulse
          </CardTitle>
          <CardDescription>
            Live repair queue, vendor spend pipeline, spare-parts alerts, events, gym floor, and shift readiness
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </CardHeader>
      <CardContent>
        {!metrics ? (
          <p className="text-sm text-muted-foreground">{loading ? "Loading operations metrics..." : "Metrics unavailable."}</p>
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
