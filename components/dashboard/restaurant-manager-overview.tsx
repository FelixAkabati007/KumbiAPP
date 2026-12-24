"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChefHat, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface RestaurantOverviewMetrics {
  activeKitchenOrders: number;
  pendingTopUps: number;
  pendingVariances: number;
  lowStockRestaurantItems: number;
  pendingRestaurantRefunds: number;
  pendingRestaurantAttendance: number;
  todayRestaurantOrders: number;
  todayRestaurantSales: number;
}

export function RestaurantManagerOverview({ userRole }: { userRole: string }) {
  const isRestaurantLead = userRole === "restaurantManager";
  const [metrics, setMetrics] = useState<RestaurantOverviewMetrics | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!isRestaurantLead) return;
    setLoading(true);
    try {
      const res = await fetch("/api/restaurant/overview", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setMetrics(data.metrics ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [isRestaurantLead]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isRestaurantLead) return null;

  const cards: Array<{ label: string; value: string | number; href: string; urgent?: boolean }> = metrics
    ? [
        { label: "Active Kitchen Queue", value: metrics.activeKitchenOrders, href: "/kitchen", urgent: metrics.activeKitchenOrders > 0 },
        { label: "Low-Stock Kitchen/Bar", value: metrics.lowStockRestaurantItems, href: "/inventory", urgent: metrics.lowStockRestaurantItems > 0 },
        { label: "Top-Up Reviews Pending", value: metrics.pendingTopUps, href: "/inventory", urgent: metrics.pendingTopUps > 0 },
        { label: "Variance Write-Offs", value: metrics.pendingVariances, href: "/inventory", urgent: metrics.pendingVariances > 0 },
        { label: "Restaurant Refunds", value: metrics.pendingRestaurantRefunds, href: "/refunds", urgent: metrics.pendingRestaurantRefunds > 0 },
        { label: "Shift Check-Ins Pending", value: metrics.pendingRestaurantAttendance, href: "/attendance", urgent: metrics.pendingRestaurantAttendance > 0 },
        { label: "Today's Orders", value: metrics.todayRestaurantOrders, href: "/reports" },
        { label: "Today's Restaurant Sales", value: `GHS ${metrics.todayRestaurantSales.toFixed(2)}`, href: "/reports" },
      ]
    : [];

  return (
    <Card className="mb-6 rounded-3xl border border-orange-200 bg-white/80 shadow-md backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/80">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-gray-100">
            <ChefHat className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            Restaurant Service &amp; Stock Pulse
          </CardTitle>
          <CardDescription>
            Live kitchen production, inventory reviews, restaurant refunds, and front-of-house shift readiness
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </CardHeader>
      <CardContent>
        {!metrics ? (
          <p className="text-sm text-muted-foreground">{loading ? "Loading restaurant shift metrics..." : "Metrics unavailable."}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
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
