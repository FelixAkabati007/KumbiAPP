"use client";

import { useState, useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SyncSelect } from "@/components/ui/sync-select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Archive,
  ArrowLeft,
  BookOpen,
  ChefHat,
  Columns2,
  Filter,
  Flame,
  RefreshCw,
  Search,
  SortAsc,
  SortDesc,
  StickyNote,
  Users,
  Utensils,
  CheckCircle,
  Circle,
  Play,
  Clock,
  Grid3X3,
  Package,
  UtensilsCrossed,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { LogoDisplay } from "@/components/logo-display";
import { PropertyClock } from "@/components/property-clock";
import { isKitchenFoodCategory } from "@/lib/kitchen-prep";

const OrderPrepSheetDialog = dynamic(
  () => import("@/components/kitchen/order-prep-sheet-dialog").then((m) => m.OrderPrepSheetDialog),
  { ssr: false },
);
import {
  OrderProvider,
  useOrders,
  type KitchenOrder,
} from "@/lib/order-context";
import type { OrderItem } from "@/lib/types";
import { playNotificationSound } from "@/lib/notifications";
import { RoleGuard } from "@/components/role-guard";
import { useFeatureToggles } from "@/hooks/use-feature-toggles";
import { FeatureDisabledBanner } from "@/components/feature-disabled-banner";
import { useAuth } from "@/components/auth-provider";
import { useRealtime } from "@/components/realtime-provider";
import { canAccessPageRoute } from "@/lib/roles";

function WaitTimer({ createdAt }: { createdAt: string }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const update = () => {
      if (!createdAt) {
        setElapsed(0);
        return;
      }
      const start = new Date(createdAt).getTime();
      const now = new Date().getTime();
      const diff = Math.floor((now - start) / 60000);
      setElapsed(isNaN(diff) ? 0 : diff);
    };
    update();
    const interval = setInterval(update, 60000);
    return () => clearInterval(interval);
  }, [createdAt]);

  let colorClass =
    "text-green-600 bg-green-100 border-green-200 dark:bg-green-900/20 dark:border-green-800 dark:text-green-400";
  if (elapsed > 20)
    colorClass =
      "text-red-600 bg-red-100 border-red-200 dark:bg-red-900/20 dark:border-red-800 dark:text-red-400";
  else if (elapsed > 10)
    colorClass =
      "text-yellow-600 bg-yellow-100 border-yellow-200 dark:bg-yellow-900/20 dark:border-yellow-800 dark:text-yellow-400";

  return (
    <Badge
      variant="outline"
      className={`${colorClass} ml-auto flex items-center gap-1`}
    >
      <Clock className="h-3 w-3" />
      {elapsed}m
    </Badge>
  );
}

function KitchenContent() {
  const { toast } = useToast();
  const { user } = useAuth();
  const {
    orders,
    loadError,
    updateOrderItemStatus,
    updateOrderBatchItemStatus,
    updateOrderNotes,
    getOrdersByClient,
    refreshOrders,
  } = useOrders();

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [sortBy, setSortBy] = useState("createdAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [foodOnlyMode, setFoodOnlyMode] = useState(true);
  const [hideCompleted, setHideCompleted] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [selectedPrepOrderId, setSelectedPrepOrderId] = useState<string | null>(null);

  const [previousOrderCount, setPreviousOrderCount] = useState(0);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isClosingDay, setIsClosingDay] = useState(false);
  const canCloseKitchenDay = user?.role === "manager" || user?.role === "restaurantManager";
  const { lastEvent } = useRealtime();

  // Real-time updates
  useEffect(() => {
    const handleOrdersUpdate = () => {
      refreshOrders();
    };

    window.addEventListener("ordersUpdated", handleOrdersUpdate);
    return () =>
      window.removeEventListener("ordersUpdated", handleOrdersUpdate);
  }, [refreshOrders]);

  useEffect(() => {
    if (lastEvent?.topic?.startsWith("orders.")) {
      refreshOrders();
    }
  }, [lastEvent, refreshOrders]);

  // Handle manual refresh
  const handleRefresh = async () => {
    if (isRefreshing) return;

    setIsRefreshing(true);
    try {
      const success = await refreshOrders();
      if (success) {
        toast({
          title: "Kitchen Updated",
          description: "Order display synchronized successfully",
          duration: 2000,
        });
      } else {
        throw new Error("Failed to fetch orders");
      }
    } catch (error) {
      console.error("Refresh failed:", error);
      toast({
        title: "Refresh Failed",
        description: "Could not synchronize orders. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  // Realtime events drive updates; use a slower visible-tab fallback only when needed.
  useEffect(() => {
    let inFlight = false;
    const refreshWhenVisible = async () => {
      if (document.hidden || !navigator.onLine || inFlight) return;
      inFlight = true;
      try {
        await refreshOrders();
      } finally {
        inFlight = false;
      }
    };
    const interval = setInterval(refreshWhenVisible, 30000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("online", refreshWhenVisible);
    window.addEventListener("kumbi:offline-synced", refreshWhenVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("online", refreshWhenVisible);
      window.removeEventListener("kumbi:offline-synced", refreshWhenVisible);
    };
  }, [refreshOrders]);

  // Detect new orders and play notifications
  useEffect(() => {
    if (orders.length > previousOrderCount && previousOrderCount > 0) {
      const newOrders = orders.length - previousOrderCount;
      if (soundEnabled) playNotificationSound();
      toast({
        title: "New Order(s) Received",
        description: `${newOrders} new order${
          newOrders > 1 ? "s" : ""
        } added to kitchen`,
      });
    }
    setPreviousOrderCount(orders.length);
  }, [orders.length, previousOrderCount, soundEnabled, toast]);

  const orderHasFoodItems = (order: KitchenOrder) =>
    order.items.some((item) => isKitchenFoodCategory(item.category, item.inventoryMode));

  const formatOrderDestination = (order: KitchenOrder) => {
    if (order.orderType === "room-service") {
      return `Room ${order.tableNumber || "Service"}`;
    }
    if (order.orderType === "takeout") return "Takeout";
    if (order.orderType === "delivery") return "Delivery";
    return order.tableNumber ? `Table ${order.tableNumber}` : "Dine-In";
  };

  // Aggregate active food portions needed across open tickets so chef can batch prep cleanly
  const batchPrepDishes = useMemo(() => {
    const map = new Map<string, { name: string; totalPortions: number; ticketCount: number; sampleOrderId: string; hasRecipe: boolean }>();
    for (const order of orders) {
      if (order.status === "completed" || order.status === "ready") continue;
      for (const item of order.items) {
        if (item.status === "ready" || item.status === "served") continue;
        if (!isKitchenFoodCategory(item.category, item.inventoryMode)) continue;
        const key = item.name.trim().toLowerCase();
        const existing = map.get(key);
        const qty = Number(item.quantity || 1);
        if (existing) {
          existing.totalPortions += qty;
          existing.ticketCount += 1;
        } else {
          map.set(key, {
            name: item.name,
            totalPortions: qty,
            ticketCount: 1,
            sampleOrderId: order.id,
            hasRecipe: (item.recipeIngredientCount ?? 0) > 0,
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalPortions - a.totalPortions);
  }, [orders]);

  // Filter and sort orders
  const filteredAndSortedOrders = useMemo(() => {
    let filtered = [...orders];

    if (foodOnlyMode) {
      filtered = filtered.filter((order) =>
        order.items.some((item) => isKitchenFoodCategory(item.category, item.inventoryMode)),
      );
    }

    if (hideCompleted) {
      filtered = filtered.filter((order) => order.status !== "completed" && order.status !== "ready");
    }

    // Apply search filter
    if (searchQuery) {
      filtered = filtered.filter(
        (order) =>
          order.orderNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
          order.customerName
            ?.toLowerCase()
            .includes(searchQuery.toLowerCase()) ||
          order.tableNumber
            ?.toLowerCase()
            .includes(searchQuery.toLowerCase()) ||
          order.items.some((item) =>
            item.name.toLowerCase().includes(searchQuery.toLowerCase())
          )
      );
    }

    // Apply status filter
    if (statusFilter !== "all") {
      filtered = filtered.filter((order) => order.status === statusFilter);
    }

    // Apply priority filter
    if (priorityFilter !== "all") {
      filtered = filtered.filter((order) => order.priority === priorityFilter);
    }

    // Sort orders
    filtered.sort((a, b) => {
      let aValue: number | string;
      let bValue: number | string;

      switch (sortBy) {
        case "createdAt": {
          aValue = new Date(a.createdAt).getTime();
          bValue = new Date(b.createdAt).getTime();
          break;
        }
        case "priority": {
          const priorityOrder: Record<KitchenOrder["priority"], number> = {
            urgent: 4,
            high: 3,
            normal: 2,
            low: 1,
          };
          aValue = priorityOrder[a.priority];
          bValue = priorityOrder[b.priority];
          break;
        }
        case "estimatedTime": {
          aValue = a.estimatedTime ?? 0;
          bValue = b.estimatedTime ?? 0;
          break;
        }
        default: {
          const aRaw = a[sortBy as keyof KitchenOrder];
          const bRaw = b[sortBy as keyof KitchenOrder];
          aValue = typeof aRaw === "number" ? aRaw : String(aRaw ?? "");
          bValue = typeof bRaw === "number" ? bRaw : String(bRaw ?? "");
        }
      }

      let result: number;
      if (typeof aValue === "number" && typeof bValue === "number") {
        result = aValue - bValue;
      } else {
        result = String(aValue).localeCompare(String(bValue));
      }

      return sortOrder === "asc" ? result : -result;
    });

    return filtered;
  }, [orders, searchQuery, statusFilter, priorityFilter, sortBy, sortOrder, foodOnlyMode, hideCompleted]);

  // Get client statistics
  const clientStats = useMemo(() => {
    const clientGroups = getOrdersByClient();
    const stats = Object.entries(clientGroups).map(
      ([client, clientOrders]) => ({
        client,
        totalOrders: clientOrders.length,
        pendingOrders: clientOrders.filter(
          (order) => order.status === "pending"
        ).length,
        inProgressOrders: clientOrders.filter(
          (order) => order.status === "in-progress"
        ).length,
        readyOrders: clientOrders.filter((order) => order.status === "ready")
          .length,
      })
    );

    return stats.sort((a, b) => b.totalOrders - a.totalOrders);
  }, [getOrdersByClient]);

  const statusCounts = useMemo(
    () => ({
      pending: orders.filter((o) => o.status === "pending").length,
      "in-progress": orders.filter((o) => o.status === "in-progress").length,
      ready: orders.filter((o) => o.status === "ready").length,
      completed: orders.filter((o) => o.status === "completed").length,
      all: orders.length,
    }),
    [orders]
  );

  const handleItemStatusChange = async (
    orderId: string,
    itemId: string,
    status: OrderItem["status"]
  ) => {
    // Play sound for specific statuses immediately (optimistic)
    if (status === "ready" || status === "served") {
      playNotificationSound();
    }

    // Call update (optimistic UI update happens inside)
    const success = await updateOrderItemStatus(orderId, itemId, status);

    if (success) {
      // Toast notification on success
      toast({
        title: "Item Status Updated",
        description: `Item status changed to ${status}`,
      });
    } else {
      // Error notification on failure
      toast({
        title: "Update Failed",
        description: "Failed to sync status with database. Changes reverted.",
        variant: "destructive",
      });
    }

    return success;
  };

  const handleOrderBatchStatus = async (
    order: KitchenOrder,
    targetStatus: "preparing" | "ready",
  ): Promise<boolean> => {
    const itemsToUpdate = order.items.filter((item) =>
      targetStatus === "preparing"
        ? !item.status || item.status === "pending"
        : !item.status || item.status === "pending" || item.status === "preparing",
    );
    if (itemsToUpdate.length === 0) return false;
    if (targetStatus === "ready" && soundEnabled) {
      playNotificationSound();
    }
    const ok = await updateOrderBatchItemStatus(order.id, targetStatus);
    if (ok) {
      toast({
        title: `Order #${order.orderNumber} Updated`,
        description: `${itemsToUpdate.length} item${itemsToUpdate.length === 1 ? "" : "s"} marked ${targetStatus}.`,
      });
      return true;
    }
    toast({
      title: "Update Failed",
      description: "Could not sync kitchen status. Refreshing latest kitchen state.",
      variant: "destructive",
    });
    return false;
  };

  const getStatusIcon = (status: OrderItem["status"]) => {
    switch (status) {
      case "pending":
        return <Circle className="h-4 w-4 text-orange-500" />;
      case "preparing":
        return <Play className="h-4 w-4 text-blue-500" />;
      case "ready":
        return <CheckCircle className="h-4 w-4 text-green-500" />;
      case "served":
        return <CheckCircle className="h-4 w-4 text-gray-500" />;
      default:
        return <Circle className="h-4 w-4 text-gray-400" />;
    }
  };

  const getStatusColor = (status: OrderItem["status"]) => {
    switch (status) {
      case "pending":
        return "bg-orange-100 text-orange-800 border-orange-200";
      case "preparing":
        return "bg-blue-100 text-blue-800 border-blue-200";
      case "ready":
        return "bg-green-100 text-green-800 border-green-200";
      case "served":
        return "bg-gray-100 text-gray-800 border-gray-200";
      default:
        return "bg-gray-100 text-gray-800 border-gray-200";
    }
  };

  const handleCloseKitchenDay = async () => {
    if (isClosingDay) return;

    setIsClosingDay(true);
    try {
      const response = await fetch("/api/kitchen/close-day", { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Close failed");

      await refreshOrders();
      setResetDialogOpen(false);
      toast({
        title: "Kitchen Day Closed",
        description: `${result.closedOrders} order${result.closedOrders === 1 ? "" : "s"} archived from the display. Order history was preserved.`,
      });
    } catch (error) {
      console.error("Failed to close kitchen day:", error);
      toast({
        title: "Close Failed",
        description: "The kitchen day could not be closed. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsClosingDay(false);
    }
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
              <ChefHat className="hidden h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400 sm:block" />
              <h1 className="truncate text-base font-semibold text-gray-800 dark:text-gray-200 sm:text-lg md:text-xl">
                Kitchen Display
              </h1>
            </Link>
          </div>
          <div className="workspace-navbar-actions">
            <PropertyClock compact />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) playNotificationSound();
              }}
              aria-label={soundEnabled ? "Mute new order alerts" : "Enable new order sound alerts"}
              className="h-9 rounded-2xl border-orange-200 bg-transparent px-2.5 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20"
            >
              {soundEnabled ? <Volume2 className="mr-1.5 h-4 w-4 shrink-0" /> : <VolumeX className="mr-1.5 h-4 w-4 shrink-0" />}
              <span className="hidden sm:inline">{soundEnabled ? "Alerts On" : "Muted"}</span>
            </Button>
            {canAccessPageRoute(user?.role, "/order-display") && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-9 rounded-2xl border-orange-200 bg-transparent px-2.5 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20 sm:px-3"
              >
                <Link href="/split-workspace">
                  <Columns2 className="mr-1.5 h-4 w-4 shrink-0" />
                  Split View
                </Link>
              </Button>
            )}
            {canAccessPageRoute(user?.role, "/order-display") && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-9 rounded-2xl border-orange-200 bg-transparent px-2.5 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20 sm:px-3"
              >
                <Link href="/order-display">
                  <Grid3X3 className="mr-1.5 h-4 w-4 shrink-0" />
                  Order Board
                </Link>
              </Button>
            )}
            {canAccessPageRoute(user?.role, "/menu") && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-9 rounded-2xl border-orange-200 bg-transparent px-2.5 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20 sm:px-3"
              >
                <Link href="/menu">
                  <UtensilsCrossed className="mr-1.5 h-4 w-4 shrink-0" />
                  Recipes
                </Link>
              </Button>
            )}
            {canAccessPageRoute(user?.role, "/inventory") && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-9 rounded-2xl border-orange-200 bg-transparent px-2.5 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20 sm:px-3"
              >
                <Link href="/inventory">
                  <Package className="mr-1.5 h-4 w-4 shrink-0" />
                  Inventory
                </Link>
              </Button>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant="outline"
                className="border-orange-200 text-xs text-orange-600 dark:border-orange-700 dark:text-orange-400"
              >
                {orders.filter((o) => o.status === "pending").length} Pending
              </Badge>
              <Badge
                variant="outline"
                className="border-blue-200 text-xs text-blue-600 dark:border-blue-700 dark:text-blue-400"
              >
                {orders.filter((o) => o.status === "in-progress").length} In Progress
              </Badge>
              <Badge
                variant="outline"
                className="border-green-200 text-xs text-green-600 dark:border-green-700 dark:text-green-400"
              >
                {orders.filter((o) => o.status === "ready").length} Ready
              </Badge>
              <Badge
                variant="outline"
                className="hidden border-orange-200 text-xs text-orange-700 dark:border-orange-700 dark:text-orange-300 sm:inline-flex"
              >
                {filteredAndSortedOrders.length} Orders
              </Badge>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefresh}
              disabled={isRefreshing}
              aria-label="Refresh Orders"
              className="h-9 rounded-2xl border-orange-200 bg-transparent text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20"
            >
              <RefreshCw
                className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
              />
              <span className="sr-only">Refresh Orders</span>
            </Button>
            {canCloseKitchenDay && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setResetDialogOpen(true)}
                className="h-9 rounded-2xl border-orange-200 bg-transparent px-2.5 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20 sm:px-3"
              >
                <Archive className="mr-1.5 h-4 w-4 shrink-0" />
                <span>Close Day</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      <div className="px-3 pt-3 sm:px-4 md:px-6">
        <Dialog open={resetDialogOpen} onOpenChange={setResetDialogOpen}>
            <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-md bg-white/90 dark:bg-gray-800/90 backdrop-blur-md border border-orange-200 dark:border-orange-700 rounded-2xl sm:rounded-3xl p-4 sm:p-6">
              <DialogHeader>
                <DialogTitle>Close Kitchen Day?</DialogTitle>
                <DialogDescription className="space-y-2">
                  <p>This will remove all current orders from the Kitchen Display.</p>
                  <p>Orders will not be deleted. They will be archived with the closing manager and remain available in reports and history.</p>
                  <p className="text-sm font-medium text-orange-600 dark:text-orange-400">
                    Only the Restaurant Manager or General Manager can perform this action.
                  </p>
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setResetDialogOpen(false)}
                  className="rounded-2xl border-orange-200 dark:border-orange-700"
                  disabled={isClosingDay}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleCloseKitchenDay}
                  className="rounded-2xl"
                  disabled={isClosingDay}
                >
                  {isClosingDay ? "Closing..." : "Close Kitchen Day"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
      </div>

      <div className="flex min-w-0 flex-1 flex-col overflow-visible lg:flex-row lg:overflow-hidden">
        {/* Client Statistics Sidebar */}
        <div className="w-full shrink-0 border-b border-orange-200 dark:border-orange-700 bg-gradient-to-b from-orange-50/30 via-amber-50/30 to-yellow-50/30 dark:from-orange-900/10 dark:via-amber-900/10 dark:to-yellow-900/10 lg:w-80 lg:border-b-0 lg:border-r">
          <div className="p-4 border-b border-orange-200 dark:border-orange-700">
            <h2 className="font-semibold text-lg mb-2 text-orange-800 dark:text-orange-200 flex items-center gap-2">
              <Users className="h-5 w-5" />
              Client Overview
            </h2>
            <p className="text-sm text-muted-foreground">
              Orders grouped by client
            </p>
          </div>

          <ScrollArea className="max-h-[18rem] lg:max-h-none flex-1 p-4">
            <div className="space-y-3">
              {clientStats.map((stat) => (
                <Card
                  key={stat.client}
                  className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-2xl shadow-sm relative overflow-hidden"
                >
                  <div className="absolute inset-0 bg-gradient-to-r from-orange-50/30 via-amber-50/30 to-yellow-50/30 dark:from-orange-900/10 dark:via-amber-900/10 dark:to-yellow-900/10"></div>
                  <CardHeader className="p-3 relative z-10">
                    <CardTitle className="text-sm font-medium">
                      {stat.client}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-3 pt-0 relative z-10">
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Total:</span>
                        <span className="font-medium">{stat.totalOrders}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-orange-600">Pending:</span>
                        <span className="font-medium text-orange-600">
                          {stat.pendingOrders}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-blue-600">In Progress:</span>
                        <span className="font-medium text-blue-600">
                          {stat.inProgressOrders}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-green-600">Ready:</span>
                        <span className="font-medium text-green-600">
                          {stat.readyOrders}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}

              {clientStats.length === 0 && (
                <div className="text-center py-8">
                  <p className="text-muted-foreground">No active orders</p>
                </div>
              )}
            </div>
          </ScrollArea>
        </div>

        {/* Main Orders Section */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Filters and Search */}
          <div className="p-4 border-b border-orange-200 dark:border-orange-700 bg-gradient-to-r from-orange-50/50 via-amber-50/50 to-yellow-50/50 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20">
            <div className="flex flex-wrap items-center gap-4">
              <div className="relative flex-1 w-full md:min-w-64">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  type="search"
                  placeholder="Search orders, items, or customers..."
                  className="pl-8 rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <div className="grid w-full grid-cols-2 items-center gap-2 sm:flex sm:w-auto sm:flex-wrap">
                <div className="col-span-2 flex items-center gap-2 sm:col-span-1 sm:w-auto">
                  <Filter className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-full rounded-2xl border-orange-200 bg-white/50 focus:border-orange-500 dark:border-orange-700 dark:bg-gray-800/50 dark:focus:border-orange-400 sm:w-44">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent className="rounded-2xl border-orange-200 dark:border-orange-700">
                      <SelectItem value="all">
                        <div className="flex w-full items-center gap-2 whitespace-nowrap">
                          <span>All Status</span>
                          <Badge
                            variant="secondary"
                            className="ml-2 h-5 min-w-[1.5rem] justify-center px-1.5 text-xs"
                          >
                            {statusCounts.all}
                          </Badge>
                        </div>
                      </SelectItem>
                      <SelectItem value="pending">
                        <div className="flex w-full items-center gap-2 whitespace-nowrap">
                          <Circle className="h-2 w-2 fill-orange-500 text-orange-500" />
                          <span>Pending</span>
                          <Badge
                            variant="secondary"
                            className="ml-2 h-5 min-w-[1.5rem] justify-center bg-orange-100 px-1.5 text-xs text-orange-700 dark:bg-orange-900/30 dark:text-orange-400"
                          >
                            {statusCounts.pending}
                          </Badge>
                        </div>
                      </SelectItem>
                      <SelectItem value="in-progress">
                        <div className="flex w-full items-center gap-2 whitespace-nowrap">
                          <Play className="h-2 w-2 fill-blue-500 text-blue-500" />
                          <span>In Progress</span>
                          <Badge
                            variant="secondary"
                            className="ml-2 h-5 min-w-[1.5rem] justify-center bg-blue-100 px-1.5 text-xs text-blue-700 dark:bg-blue-900/30 dark:text-blue-400"
                          >
                            {statusCounts["in-progress"]}
                          </Badge>
                        </div>
                      </SelectItem>
                      <SelectItem value="ready">
                        <div className="flex w-full items-center gap-2 whitespace-nowrap">
                          <CheckCircle className="h-2 w-2 fill-green-500 text-green-500" />
                          <span>Ready</span>
                          <Badge
                            variant="secondary"
                            className="ml-2 h-5 min-w-[1.5rem] justify-center bg-green-100 px-1.5 text-xs text-green-700 dark:bg-green-900/30 dark:text-green-400"
                          >
                            {statusCounts.ready}
                          </Badge>
                        </div>
                      </SelectItem>
                      <SelectItem value="completed">
                        <div className="flex w-full items-center gap-2 whitespace-nowrap">
                          <CheckCircle className="h-2 w-2 text-gray-500" />
                          <span>Completed</span>
                          <Badge
                            variant="secondary"
                            className="ml-2 h-5 min-w-[1.5rem] justify-center bg-gray-100 px-1.5 text-xs text-gray-700 dark:bg-gray-900/30 dark:text-gray-400"
                          >
                            {statusCounts.completed}
                          </Badge>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <Select
                  value={priorityFilter}
                  onValueChange={setPriorityFilter}
                >
                  <SelectTrigger className="w-full rounded-2xl border-orange-200 bg-white/50 focus:border-orange-500 dark:border-orange-700 dark:bg-gray-800/50 dark:focus:border-orange-400 sm:w-36">
                    <SelectValue placeholder="Priority" />
                  </SelectTrigger>
                  <SelectContent className="rounded-2xl border-orange-200 dark:border-orange-700">
                    <SelectItem value="all">All Priority</SelectItem>
                    <SelectItem value="urgent">Urgent</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="low">Low</SelectItem>
                  </SelectContent>
                </Select>

                <div className="flex items-center gap-1.5">
                  <Select value={sortBy} onValueChange={setSortBy}>
                    <SelectTrigger className="w-full rounded-2xl border-orange-200 bg-white/50 focus:border-orange-500 dark:border-orange-700 dark:bg-gray-800/50 dark:focus:border-orange-400 sm:w-40">
                      <SelectValue placeholder="Sort by" />
                    </SelectTrigger>
                    <SelectContent className="rounded-2xl border-orange-200 dark:border-orange-700">
                      <SelectItem value="createdAt">Order Time</SelectItem>
                      <SelectItem value="priority">Priority</SelectItem>
                      <SelectItem value="estimatedTime">Est. Time</SelectItem>
                    </SelectContent>
                  </Select>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setSortOrder(sortOrder === "asc" ? "desc" : "asc")
                    }
                    aria-label={sortOrder === "asc" ? "Sort ascending" : "Sort descending"}
                    className="h-9 shrink-0 rounded-2xl border-orange-200 bg-transparent text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20"
                  >
                    {sortOrder === "asc" ? (
                      <SortAsc className="h-4 w-4" />
                    ) : (
                      <SortDesc className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <Button
                  type="button"
                  size="sm"
                  variant={foodOnlyMode ? "default" : "outline"}
                  onClick={() => setFoodOnlyMode((v) => !v)}
                  className="h-8 rounded-full text-xs"
                >
                  <Utensils className="mr-1.5 h-3.5 w-3.5" />
                  {foodOnlyMode ? "Food Kitchen Only" : "All Items (incl. Drinks)"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={hideCompleted ? "default" : "outline"}
                  onClick={() => setHideCompleted((v) => !v)}
                  className="h-8 rounded-full text-xs"
                >
                  {hideCompleted ? "Showing Active Queue Only" : "Hide Ready & Completed"}
                </Button>
                <span className="ml-auto text-xs text-muted-foreground">
                  Click any order or dish to inspect its scaled recipe &amp; stock deductions
                </span>
              </div>
            </div>

            {batchPrepDishes.length > 0 && (
              <div className="mt-3 rounded-2xl border border-orange-200/80 bg-white/80 p-3 dark:border-orange-800 dark:bg-gray-900/60">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-orange-800 dark:text-orange-200">
                  <Flame className="h-3.5 w-3.5 text-orange-600" />
                  Active Shift Batch Prep Totals (Open Tickets)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {batchPrepDishes.map((dish) => (
                    <button
                      key={dish.name}
                      type="button"
                      onClick={() => setSelectedPrepOrderId(dish.sampleOrderId)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50/70 px-2.5 py-1 text-xs font-medium text-orange-950 transition hover:bg-orange-100 dark:border-orange-800 dark:bg-orange-950/30 dark:text-orange-100"
                    >
                      <Badge className="h-5 bg-orange-600 px-1.5 text-[11px] font-bold text-white hover:bg-orange-600">
                        {dish.totalPortions}×
                      </Badge>
                      <span>{dish.name}</span>
                      <span className="text-[11px] text-muted-foreground">({dish.ticketCount} ticket{dish.ticketCount === 1 ? "" : "s"})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Orders List */}
          <ScrollArea className="min-h-[24rem] flex-1 p-4">
            {loadError && (
              <div
                role="alert"
                className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100"
              >
                <span>
                  {loadError.code === "ATTENDANCE_APPROVAL_REQUIRED"
                    ? "Shift attendance check-in and manager approval are required before live kitchen orders can be accessed."
                    : `Unable to load kitchen orders: ${loadError.message}`}
                </span>
                <div className="flex items-center gap-2">
                  {loadError.code === "ATTENDANCE_APPROVAL_REQUIRED" && (
                    <Button asChild size="sm" variant="outline" className="rounded-xl border-amber-400 bg-white/80 dark:bg-gray-900">
                      <Link href="/staff/attendance">Open Attendance</Link>
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => void handleRefresh()} className="rounded-xl">
                    Retry
                  </Button>
                </div>
              </div>
            )}
            <div className="space-y-4">
              {filteredAndSortedOrders.map((order) => {
                const visibleItems = foodOnlyMode && orderHasFoodItems(order)
                  ? order.items.filter((item) => isKitchenFoodCategory(item.category, item.inventoryMode))
                  : order.items;
                const hiddenDrinkCount = order.items.length - visibleItems.length;
                const totalFoodPortions = visibleItems.reduce((sum, item) => sum + Number(item.quantity || 1), 0);
                return (
                <Card
                  key={order.id}
                  className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-sm relative overflow-hidden"
                >
                  <div className="absolute inset-0 bg-gradient-to-r from-orange-50/30 via-amber-50/30 to-yellow-50/30 dark:from-orange-900/10 dark:via-amber-900/10 dark:to-yellow-900/10"></div>

                  <CardContent className="p-4 relative z-10">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-2 border-b border-orange-100 dark:border-orange-800">
                      <button
                        type="button"
                        onClick={() => setSelectedPrepOrderId(order.id)}
                        className="text-left transition-opacity hover:opacity-80"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-lg text-orange-900 dark:text-orange-100">
                            Order #{order.orderNumber}
                          </h3>
                          <Badge variant="outline" className="border-orange-300 bg-orange-50 text-xs text-orange-800 dark:border-orange-700 dark:bg-orange-950/30 dark:text-orange-200">
                            {totalFoodPortions} portion{totalFoodPortions === 1 ? "" : "s"}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                          <span className="font-medium text-orange-700 dark:text-orange-300">
                            {formatOrderDestination(order)}
                          </span>
                          {order.customerName && (
                            <>
                              <span>•</span>
                              <span>{order.customerName}</span>
                            </>
                          )}
                          <span>•</span>
                          <span>
                            {new Date(order.createdAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                          {hiddenDrinkCount > 0 && (
                            <span className="text-xs italic">
                              (+{hiddenDrinkCount} drink item{hiddenDrinkCount === 1 ? "" : "s"})
                            </span>
                          )}
                        </div>
                      </button>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setSelectedPrepOrderId(order.id)}
                          className="h-8 rounded-full border-orange-300 bg-orange-50/80 px-3 text-xs font-semibold text-orange-900 hover:bg-orange-100 dark:border-orange-700 dark:bg-orange-950/40 dark:text-orange-100"
                        >
                          <BookOpen className="mr-1.5 h-3.5 w-3.5" />
                          Recipe &amp; Deductions
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setSelectedPrepOrderId(order.id)}
                          className="h-8 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
                          title="Add or edit chef notes"
                        >
                          <StickyNote className="mr-1 h-3.5 w-3.5" />
                          Note
                        </Button>
                        {order.items.some((i) => !i.status || i.status === "pending") && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleOrderBatchStatus(order, "preparing")}
                            className="h-8 rounded-full border-blue-200 bg-blue-50/70 px-2.5 text-xs text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-300"
                          >
                            <Play className="mr-1 h-3 w-3" />
                            Start All
                          </Button>
                        )}
                        {order.items.some((i) => !i.status || i.status === "pending" || i.status === "preparing") && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleOrderBatchStatus(order, "ready")}
                            className="h-8 rounded-full border-emerald-200 bg-emerald-50/70 px-2.5 text-xs text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
                          >
                            <CheckCircle className="mr-1 h-3 w-3" />
                            Mark All Ready
                          </Button>
                        )}
                        {order.priority === "urgent" && (
                          <Badge
                            variant="destructive"
                            className="animate-pulse"
                          >
                            Urgent
                          </Badge>
                        )}
                        {order.priority === "high" && (
                          <Badge className="bg-orange-500 hover:bg-orange-600">
                            High
                          </Badge>
                        )}
                        <WaitTimer createdAt={order.createdAt} />
                      </div>
                    </div>

                    <div className="space-y-3">
                      {visibleItems.map((item) => (
                        <div
                          key={`${order.id}-${item.id}`}
                          className="flex flex-wrap items-center justify-between gap-2 p-3 bg-white/50 dark:bg-gray-800/50 rounded-2xl border border-orange-100 dark:border-orange-800"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedPrepOrderId(order.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left transition-opacity hover:opacity-80"
                          >
                            {getStatusIcon(item.status)}
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="font-semibold text-sm sm:text-base">
                                  {item.quantity}× {item.name}
                                </p>
                                {isKitchenFoodCategory(item.category, item.inventoryMode) && (
                                  <Badge
                                    variant="outline"
                                    className={
                                      (item.recipeIngredientCount ?? 0) > 0
                                        ? "border-emerald-300 bg-emerald-50 text-[11px] text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
                                        : "border-amber-300 bg-amber-50 text-[11px] text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
                                    }
                                  >
                                    {(item.recipeIngredientCount ?? 0) > 0 ? "Recipe Ready" : "No Recipe"}
                                  </Badge>
                                )}
                              </div>
                              {item.notes && (
                                <p className="text-xs text-muted-foreground italic">
                                  {item.notes}
                                </p>
                              )}
                              {item.prepTime ? (
                                <p className="text-xs text-orange-600 dark:text-orange-400">
                                  ~{item.prepTime} min prep time
                                </p>
                              ) : null}
                            </div>
                          </button>

                          <div className="flex items-center gap-2">
                            <Badge
                              className={`rounded-full text-xs ${getStatusColor(
                                item.status
                              )}`}
                            >
                              {item.status || "pending"}
                            </Badge>
                            <SyncSelect
                              value={item.status || "pending"}
                              onValueChange={(value) =>
                                handleItemStatusChange(
                                  order.id,
                                  item.id,
                                  value as OrderItem["status"]
                                )
                              }
                              options={[
                                { value: "pending", label: "Pending" },
                                { value: "preparing", label: "Preparing" },
                                { value: "ready", label: "Ready" },
                                { value: "served", label: "Served" },
                              ]}
                              className="w-32 h-8 rounded-full border-orange-200 dark:border-orange-700 bg-white/50 dark:bg-gray-800/50"
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {order.chefNotes && (
                      <div className="mt-3 p-3 bg-yellow-50 dark:bg-yellow-900/20 rounded-2xl border border-yellow-200 dark:border-yellow-800">
                        <p className="text-sm text-yellow-800 dark:text-yellow-200">
                          <strong>Chef Notes:</strong> {order.chefNotes}
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>
                );
              })}

              {filteredAndSortedOrders.length === 0 && (
                <div className="flex flex-col items-center justify-center h-40">
                  <div className="p-4 bg-gradient-to-br from-orange-100 via-amber-100 to-yellow-100 dark:from-orange-900/30 dark:via-amber-900/30 dark:to-yellow-900/30 rounded-full mb-4">
                    <Utensils className="h-8 w-8 text-orange-600 dark:text-orange-400" />
                  </div>
                  <p className="text-muted-foreground font-medium">
                    No orders found
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Orders will appear here when they&rsquo;re placed
                  </p>
                </div>
              )}
            </div>
          </ScrollArea>
        </div>
      </div>

      <OrderPrepSheetDialog
        orderId={selectedPrepOrderId}
        open={Boolean(selectedPrepOrderId)}
        onOpenChange={(open) => {
          if (!open) setSelectedPrepOrderId(null);
        }}
        onBatchStatus={async (id, targetStatus) => {
          const targetOrder = orders.find((o) => o.id === id);
          if (!targetOrder) return false;
          return handleOrderBatchStatus(targetOrder, targetStatus);
        }}
        onItemStatusChange={(id, itemId, targetStatus) => handleItemStatusChange(id, itemId, targetStatus)}
        onSaveChefNotes={updateOrderNotes}
      />
    </div>
  );
}

export default function KitchenPage() {
  const { toggles, loading } = useFeatureToggles();

  if (loading) {
    return null;
  }

  if (!toggles.kitchen_display) {
    return <FeatureDisabledBanner featureKey="kitchen_display" featureName="Kitchen Display" />;
  }

  return (
    <OrderProvider>
      <RoleGuard section="kitchen">
        <KitchenContent />
      </RoleGuard>
    </OrderProvider>
  );
}
