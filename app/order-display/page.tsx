"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ArrowLeft,
  Clock,
  RefreshCw,
  Sparkles,
  CheckCircle,
  PlayCircle,
  Package,
  AlertTriangle,
  Users,
  Utensils,
  Timer,
  StickyNote,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { LogoDisplay } from "@/components/logo-display";
import { PropertyClock } from "@/components/property-clock";
import {
  OrderProvider,
  useOrders,
  type KitchenOrder,
} from "@/lib/order-context";
import type { OrderItem } from "@/lib/types";
import { useAuth } from "@/components/auth-provider";
import { canPerformAction, hasPermission } from "@/lib/roles";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { RoleGuard } from "@/components/role-guard";
import { useFeatureToggles } from "@/hooks/use-feature-toggles";
import { FeatureDisabledBanner } from "@/components/feature-disabled-banner";
import { useRealtime } from "@/components/realtime-provider";

type OrderStatus = KitchenOrder["status"] | OrderItem["status"];
type Priority = KitchenOrder["priority"];

function OrderDisplayContent() {
  const { user } = useAuth();
  const { orders, loadError, refreshOrders } = useOrders();
  const { lastEvent } = useRealtime();
  const [currentTime, setCurrentTime] = useState<Date | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "preparing" | "ready">("all");
  const [myOrdersOnly, setMyOrdersOnly] = useState(false);
  const [servingOrderId, setServingOrderId] = useState<string | null>(null);

  const canPos = Boolean(user?.role && hasPermission(user.role, "pos"));
  const canPayments = Boolean(user?.role && hasPermission(user.role, "payments"));
  const canReceipt = Boolean(user?.role && hasPermission(user.role, "receipt"));
  const canMarkServed = Boolean(user?.role && canPerformAction(user.role, "orderBoard", "edit"));

  useEffect(() => {
    setCurrentTime(new Date());
    const handleOrdersUpdate = () => {
      refreshOrders();
      setCurrentTime(new Date());
    };
    window.addEventListener("ordersUpdated", handleOrdersUpdate);
    const interval = setInterval(() => {
      if (!document.hidden && navigator.onLine) {
        refreshOrders();
      }
      setCurrentTime(new Date());
    }, 15000);

    return () => {
      window.removeEventListener("ordersUpdated", handleOrdersUpdate);
      clearInterval(interval);
    };
  }, [refreshOrders]);

  useEffect(() => {
    if (lastEvent?.topic?.startsWith("orders.")) {
      refreshOrders();
      setCurrentTime(new Date());
    }
  }, [lastEvent, refreshOrders]);

  // The board is a read-only canonical-ledger view: arrival time is the queue authority.
  const activeOrders = useMemo(() => {
    return orders
      .filter((order) => {
        // Filter out completed orders
        if (order.status === "completed") return false;

        // Order Visibility Rules:
        // 1. Single-item orders disappear when marked "served"
        // 2. Multi-item orders remain visible until all items are "served"
        // 3. Entire order disappears when all items are "served"

        // Check if all items are served
        const allItemsServed = order.items.every(
          (item) => item.status === "served"
        );

        // If all items are served, hide the order immediately
        if (allItemsServed && order.items.length > 0) return false;

        return true;
      })
      .sort((a, b) => {
        const arrivalOrder = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        if (arrivalOrder !== 0) return arrivalOrder;
        return a.id.localeCompare(b.id);
      });
  }, [orders]);

  const statusCounts = useMemo(() => {
    const counts = { all: activeOrders.length, pending: 0, preparing: 0, ready: 0 };
    for (const order of activeOrders) {
      const normalized = (order.status || "pending").toLowerCase();
      if (normalized === "pending") counts.pending += 1;
      else if (normalized === "preparing" || normalized === "in-progress") counts.preparing += 1;
      else if (normalized === "ready") counts.ready += 1;
    }
    return counts;
  }, [activeOrders]);

  const filteredOrders = useMemo(() => {
    const scopeList = myOrdersOnly && user?.id
      ? activeOrders.filter((order) => order.performedBy?.id === user.id)
      : activeOrders;
    if (statusFilter === "all") return scopeList;
    return scopeList.filter((order) => {
      const normalized = (order.status || "pending").toLowerCase();
      if (statusFilter === "preparing") {
        return normalized === "preparing" || normalized === "in-progress";
      }
      return normalized === statusFilter;
    });
  }, [activeOrders, statusFilter, myOrdersOnly, user?.id]);

  const handleMarkOrderServed = async (order: KitchenOrder) => {
    setServingOrderId(order.id);
    try {
      const res = await fetch(`/api/orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "completed" }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || "Unable to mark order served");
      }
      toast.success(`Order #${order.orderNumber} marked served`);
      refreshOrders();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update order status");
    } finally {
      setServingOrderId(null);
    }
  };

  const getStatusColor = (status: OrderStatus) => {
    const statusStyles: Record<Exclude<OrderStatus, undefined>, string> = {
      pending:
        "bg-gradient-to-r from-yellow-100 to-yellow-200 text-yellow-800 border-yellow-300 dark:from-yellow-900/30 dark:to-yellow-800/30 dark:text-yellow-300 dark:border-yellow-700",
      preparing:
        "bg-gradient-to-r from-blue-100 to-blue-200 text-blue-800 border-blue-300 dark:from-blue-900/30 dark:to-blue-800/30 dark:text-blue-300 dark:border-blue-700",
      "in-progress":
        "bg-gradient-to-r from-blue-100 to-blue-200 text-blue-800 border-blue-300 dark:from-blue-900/30 dark:to-blue-800/30 dark:text-blue-300 dark:border-blue-700",
      ready:
        "bg-gradient-to-r from-green-100 to-green-200 text-green-800 border-green-300 dark:from-green-900/30 dark:to-green-800/30 dark:text-green-300 dark:border-green-700",
      served:
        "bg-gradient-to-r from-gray-100 to-gray-200 text-gray-800 border-gray-300 dark:from-gray-900/30 dark:to-gray-800/30 dark:text-gray-300 dark:border-gray-700",
      completed:
        "bg-gradient-to-r from-gray-100 to-gray-200 text-gray-800 border-gray-300 dark:from-gray-900/30 dark:to-gray-800/30 dark:text-gray-300 dark:border-gray-700",
    };
    // fallback to 'pending' if status is undefined or not a valid key
    return status
      ? (statusStyles[status as Exclude<OrderStatus, undefined>] ??
          statusStyles["pending"])
      : statusStyles["pending"];
  };

  const getPriorityColor = (priority: Priority) => {
    switch (priority) {
      case "urgent":
        return "bg-gradient-to-r from-red-500 to-red-600 text-white shadow-lg animate-pulse";
      case "high":
        return "bg-gradient-to-r from-orange-500 to-orange-600 text-white shadow-md";
      case "normal":
        return "bg-gradient-to-r from-blue-500 to-blue-600 text-white";
      case "low":
      default:
        return "bg-gradient-to-r from-gray-500 to-gray-600 text-white";
    }
  };

  const getStatusIcon = (status: OrderStatus) => {
    switch (status) {
      case "pending":
        return <Clock className="h-4 w-4" aria-label="Pending" />;
      case "preparing":
      case "in-progress":
        return <PlayCircle className="h-4 w-4" aria-label="Preparing" />;
      case "ready":
        return <CheckCircle className="h-4 w-4" aria-label="Ready" />;
      case "served":
      case "completed":
        return <Package className="h-4 w-4" aria-label="Served" />;
      default:
        return <Clock className="h-4 w-4" aria-label="Unknown" />;
    }
  };

  const getElapsedTime = (createdAt: string | Date) => {
    if (!currentTime) return 0;
    const created = new Date(createdAt);
    if (isNaN(created.getTime())) return 0;
    return Math.max(
      0,
      Math.floor((currentTime.getTime() - created.getTime()) / 60000)
    );
  };

  const getOrderProgress = (order: KitchenOrder): number => {
    const total = order.items.length;
    const completed = order.items.filter(
      (item) => item.status && ["ready", "served"].includes(item.status)
    ).length;
    return total ? Math.round((completed / total) * 100) : 0;
  };

  return (
    <div className="flex min-h-screen w-full flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <header className="workspace-navbar border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/90">
        <div className="workspace-navbar-inner">
          <div className="workspace-navbar-brand">
            <Link
              href="/"
              className="flex min-w-0 items-center gap-2 transition-opacity hover:opacity-80"
            >
              <ArrowLeft className="h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400" />
              <LogoDisplay size="sm" />
              <Users className="hidden h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400 sm:block" />
              <h1 className="truncate text-base font-semibold text-gray-800 dark:text-gray-200 sm:text-lg">
                Order Display Board
              </h1>
            </Link>
          </div>
          <div className="workspace-navbar-actions">
            {canPos && (
              <Button asChild variant="outline" size="sm" className="h-9 rounded-2xl border-orange-200 px-2.5 text-xs dark:border-orange-700 sm:px-3">
                <Link href="/pos">POS Terminal</Link>
              </Button>
            )}
            {canPayments && (
              <Button asChild variant="outline" size="sm" className="h-9 rounded-2xl border-orange-200 px-2.5 text-xs dark:border-orange-700 sm:px-3">
                <Link href="/payments">Payments</Link>
              </Button>
            )}
            {canReceipt && (
              <Button asChild variant="outline" size="sm" className="h-9 rounded-2xl border-orange-200 px-2.5 text-xs dark:border-orange-700 sm:px-3">
                <Link href="/receipt">Receipts</Link>
              </Button>
            )}
            <div className="flex items-center gap-1.5 rounded-full border border-orange-200 bg-gradient-to-r from-orange-50 via-amber-50 to-yellow-50 px-2.5 py-1 dark:border-orange-700 dark:from-orange-900/30 dark:via-amber-900/30 dark:to-yellow-900/30 sm:px-3">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-orange-600 dark:text-orange-400" />
              <span className="whitespace-nowrap text-xs font-medium text-orange-700 dark:text-orange-300 sm:text-sm">
                {activeOrders.length} Active
              </span>
            </div>
            <PropertyClock compact />
            <Button
              variant="outline"
              size="sm"
              onClick={refreshOrders}
              aria-label="Refresh Orders"
              className="h-9 rounded-2xl border-orange-200 bg-transparent text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20"
            >
              <RefreshCw className="h-4 w-4" aria-label="Refresh Icon" />
            </Button>
          </div>
        </div>
      </header>

      <main className="flex flex-1 flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 p-4 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950 md:p-6">
        {loadError && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100"
          >
            <span>
              {loadError.code === "ATTENDANCE_APPROVAL_REQUIRED"
                ? "Shift attendance check-in and manager approval are required before the live order board is unlocked."
                : `Unable to load order board: ${loadError.message}`}
            </span>
            <Button size="sm" variant="outline" onClick={() => void refreshOrders()} className="rounded-xl">
              Retry
            </Button>
          </div>
        )}
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-orange-800 dark:text-orange-200 mb-1">
              Live Order Board
            </h2>
            <p className="text-orange-600 dark:text-orange-400">
              Real-time order status updates from the kitchen
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter order board by status">
            <Button
              type="button"
              size="sm"
              variant={myOrdersOnly ? "default" : "outline"}
              onClick={() => setMyOrdersOnly((prev) => !prev)}
              className="h-8 rounded-full text-xs"
            >
              My Orders
            </Button>
            {(
              [
                { key: "all", label: `All (${statusCounts.all})` },
                { key: "pending", label: `Pending (${statusCounts.pending})` },
                { key: "preparing", label: `Preparing (${statusCounts.preparing})` },
                { key: "ready", label: `Ready (${statusCounts.ready})` },
              ] as const
            ).map((tab) => (
              <Button
                key={tab.key}
                type="button"
                size="sm"
                variant={statusFilter === tab.key ? "default" : "outline"}
                onClick={() => setStatusFilter(tab.key)}
                className="h-8 rounded-full text-xs"
              >
                {tab.label}
              </Button>
            ))}
          </div>
        </div>

        <ScrollArea className="h-[calc(100dvh-10.5rem)] min-h-[24rem]">
          {filteredOrders.length > 0 ? (
            <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
{filteredOrders.map((order, index) => (
  <Card
                  key={order.id}
                  className="bg-white/80 dark:bg-gray-800/80 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-lg shadow-sm relative overflow-hidden hover:shadow-md transition-shadow duration-200"
                >
                  {/* Animated background gradient */}
                  <div className="absolute inset-0 bg-gradient-to-br from-orange-100/30 via-amber-100/30 to-yellow-100/30 dark:from-orange-900/30 dark:via-amber-900/30 dark:to-yellow-900/30 animate-pulse"></div>

                  {/* Priority indicator stripe */}
                  <div
                    className={`absolute top-0 left-0 right-0 h-1.5 ${getPriorityColor(
                      order.priority
                    )}`}
                  ></div>

                  <CardHeader className="relative z-10 p-3 pb-1.5">
                    <div className="flex items-center justify-between">
<CardTitle className="text-sm font-bold text-orange-800 dark:text-orange-200 flex items-center gap-1.5">
  <Badge variant="outline" className="px-1.5 py-0 text-[10px]">#{index + 1}</Badge>
  <Utensils className="h-3.5 w-3.5" />
  {order.orderNumber}
                      </CardTitle>
                      <div className="flex items-center gap-2">
                        <Badge
                          className={`rounded-full text-[10px] font-bold px-2 py-0.5 ${getPriorityColor(
                            order.priority
                          )}`}
                        >
                          {order.priority.toUpperCase()}
                        </Badge>
                        {order.priority === "urgent" && (
                          <AlertTriangle className="h-4 w-4 text-red-500 animate-bounce" />
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs mt-1.5">
                      <div className="flex items-center gap-1.5 text-gray-700 dark:text-gray-300 font-medium">
                        <Users className="h-3.5 w-3.5" />
                        {order.orderType === "dine-in"
                          ? `Table ${order.tableNumber}`
                          : order.customerName}
                      </div>
                      <div className="flex items-center gap-1 text-orange-600 dark:text-orange-400 font-medium">
                        <Timer className="h-3.5 w-3.5" />
                        {getElapsedTime(order.createdAt)}min ago
                      </div>
                    </div>

                    {/* Order Progress Bar */}
                    <div className="mt-2">
                      {(() => {
                        const percent = getOrderProgress(order);
                        return (
                          <>
                            <div className="flex justify-between items-center mb-0.5">
                              <span className="text-[10px] font-medium text-gray-600 dark:text-gray-400">
                                Progress
                              </span>
                              <span className="text-[10px] font-bold text-orange-600 dark:text-orange-400">
                                {percent}%
                              </span>
                            </div>
                            <div
                              className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5"
                              role="progressbar"
                              aria-valuenow={isNaN(percent) ? 0 : percent}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-label="Order progress"
                            >
                              <div
                                className="bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 h-1.5 rounded-full transition-all duration-500"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-3 p-4 pt-0 relative z-10">
                    {/* Order Status Badge */}
                    <div className="flex justify-center">
                      <Badge
                        className={`rounded-full px-3 py-1 text-xs font-bold ${getStatusColor(
                          order.status
                        )} flex items-center gap-1.5 shadow-md`}
                      >
                        {getStatusIcon(order.status)}
                        {order.status
                          ? order.status.replace("-", " ").toUpperCase()
                          : "PENDING"}
                      </Badge>
                    </div>

                    {/* Order Items Grid */}
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-orange-700 dark:text-orange-300 flex items-center gap-1.5 border-b border-orange-200 dark:border-orange-700 pb-0.5">
                        <Package className="h-3.5 w-3.5" />
                        Items ({order.items.length})
                      </h4>
                      <div className="grid gap-1.5">
                        {order.items.map((item) => (
                          <div
                            key={item.id}
                            className="p-2 bg-gradient-to-r from-white/60 via-orange-50/60 to-amber-50/60 dark:from-gray-800/60 dark:via-orange-900/20 dark:to-amber-900/20 rounded-xl border border-orange-200 dark:border-orange-700 backdrop-blur-sm"
                          >
                            <div className="flex justify-between items-start mb-1.5">
                              <div className="flex-1">
                                <p className="font-semibold text-xs text-gray-800 dark:text-gray-200">
                                  {item.name}
                                </p>
                                <div className="flex items-center gap-2 mt-0.5">
                                  <span className="text-[10px] text-gray-600 dark:text-gray-400 bg-gray-100 dark:bg-gray-700 px-1.5 py-0.5 rounded-full">
                                    Qty: {item.quantity}
                                  </span>
                                  {item.prepTime !== undefined &&
                                    item.prepTime > 0 && (
                                      <div className="flex items-center gap-0.5 text-[10px] text-orange-600 dark:text-orange-400">
                                        <Timer className="h-3 w-3" />
                                        {item.prepTime}m
                                      </div>
                                    )}
                                </div>
                                {item.notes && (
                                  <div className="flex items-center gap-1 text-[10px] text-blue-600 dark:text-blue-400 mt-0.5 bg-blue-50 dark:bg-blue-900/20 px-1.5 py-0.5 rounded-full">
                                    <StickyNote className="h-3 w-3" />
                                    {item.notes}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex justify-center">
                              <Badge
                                className={`rounded-full text-[10px] font-bold ${getStatusColor(
                                  item.status
                                )} flex items-center gap-1 px-2 py-0.5`}
                              >
                                {getStatusIcon(item.status)}
                                {(item.status || "pending").toUpperCase()}
                              </Badge>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Chef Notes */}
                    {order.chefNotes && (
                      <div className="p-2 bg-gradient-to-r from-blue-50 via-indigo-50 to-purple-50 dark:from-blue-900/30 dark:via-indigo-900/30 dark:to-purple-900/30 rounded-xl border border-blue-200 dark:border-blue-700">
                        <p className="text-[10px] font-bold text-blue-700 dark:text-blue-300 mb-0.5 flex items-center gap-1">
                          <StickyNote className="h-3 w-3" />
                          Chef Notes:
                        </p>
                        <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                          {order.chefNotes}
                        </p>
                      </div>
                    )}

                    {/* Estimated Time */}
                    {order.estimatedTime && order.estimatedTime > 0 && (
                      <div className="flex justify-center">
                        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-orange-100 to-amber-100 dark:from-orange-900/30 dark:to-amber-900/30 rounded-full border border-orange-200 dark:border-orange-700">
                          <Clock className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
                          <span className="text-xs font-bold text-orange-700 dark:text-orange-300">
                            Est. {order.estimatedTime} min remaining
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Service Handoff: Mark Ready Orders Served */}
                    {canMarkServed &&
                      (order.status === "ready" || getOrderProgress(order) === 100) && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={servingOrderId === order.id}
                          onClick={() => void handleMarkOrderServed(order)}
                          className="w-full rounded-xl bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                        >
                          <CheckCircle className="mr-1.5 h-3.5 w-3.5" />
                          {servingOrderId === order.id ? "Marking Served…" : "Mark Served"}
                        </Button>
                      )}
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-96">
              <div className="p-8 bg-gradient-to-br from-orange-100 via-amber-100 to-yellow-100 dark:from-orange-900/30 dark:via-amber-900/30 dark:to-yellow-900/30 rounded-full mb-6 shadow-xl">
                <Sparkles className="h-16 w-16 text-orange-600 dark:text-orange-400 animate-pulse" />
              </div>
              <h3 className="text-2xl font-bold text-orange-800 dark:text-orange-200 mb-2">
                All Caught Up!
              </h3>
              <p className="text-lg text-orange-600 dark:text-orange-400 text-center max-w-md">
                No active orders at the moment. New orders will appear here in
                real-time.
              </p>
            </div>
          )}
        </ScrollArea>
      </main>
    </div>
  );
}

export default function OrderDisplayPage() {
  const { toggles, loading } = useFeatureToggles();

  if (loading) {
    return null;
  }

  if (!toggles.order_board) {
    return <FeatureDisabledBanner featureKey="order_board" featureName="Order Board" />;
  }

  return (
    <OrderProvider>
      <RoleGuard section="orderBoard">
        <OrderDisplayContent />
      </RoleGuard>
    </OrderProvider>
  );
}

export const dynamic = "force-dynamic";
