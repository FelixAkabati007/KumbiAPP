"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { PropertyClock, usePropertyTime } from "@/components/property-clock";

const PosReceiptDateTimeRows = React.memo(function PosReceiptDateTimeRows() {
  const { formattedDate, formattedTime } = usePropertyTime();
  return (
    <>
      <div className="flex justify-between">
        <span className="font-semibold">Date:</span>
        <span>{formattedDate || new Date().toLocaleDateString()}</span>
      </div>
      <div className="flex justify-between">
        <span className="font-semibold">Time:</span>
        <span>{formattedTime || new Date().toLocaleTimeString()}</span>
      </div>
    </>
  );
});
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ArrowLeft,
  Banknote,
  CreditCard,
  Delete,
  LayoutGrid,
  LogOut,
  Minus,
  PhoneIcon as MobilePhone,
  Plus,
  QrCode,
  Receipt,
  Save,
  Search,
  ShoppingCart,
  PanelRight,
  Trash,
  User,
  Utensils,
  Wallet,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  getMenuItems,
  getOrderNumber,
  generateOrderId,
  generateProductOrderId,
  generateProductOrderNumber,
} from "@/lib/data";
import type { MenuItem, OrderItem, ReceiptData } from "@/lib/types";
import { isInventoryAvailable } from "@/lib/inventory-availability";
import { MenuItemImage } from "@/components/menu-item-image";
import { LogoDisplay } from "@/components/logo-display";
import { useAuth } from "@/components/auth-provider";
import { useSettings } from "@/components/settings-provider";
import { OrderProvider } from "@/lib/order-context";
import { useReceiptSettings } from "@/components/receipt-settings-provider";
import { useRealtime } from "@/components/realtime-provider";
import {
  processPaymentWithIntegration,
  processBarcodeWithIntegration,
} from "@/lib/integration-service";
import { hasPermission, UserRole } from "@/lib/roles";
import { cacheRecentReceipt, enqueueOfflineOrder, getOfflineInventory, setOfflineInventory } from "@/lib/offline-storage";
import { calculateTaxes } from "@/lib/tax-calc";
import {
  levyRows,
  levyRowsHtml,
  graFiscalHeaderHtml,
  graFiscalFooterHtml,
  STATUTORY_LEVIES_HEADER,
} from "@/lib/levy-presentation";
import { RoleGuard } from "@/components/role-guard";
import type { DiscountConfig } from "@/components/pos/discount-modal";
import { Tag } from "lucide-react";

const DiscountModal = dynamic(
  () => import("@/components/pos/discount-modal").then((mod) => mod.DiscountModal),
  { ssr: false },
);
import {
  PaymentCompletionConfirmation,
  usePaymentCompletionConfirmation,
} from "@/components/payment/payment-completion-confirmation";

function POSContent() {
  const { settings: appSettings } = useSettings();
  const receiptRef = useRef<HTMLDivElement>(null);

  // Settings are now managed via context or server-side if migrated.
  // For now, getSettings() reads from env/constants.

  const { toast } = useToast();
  const { user, logout } = useAuth();
  const { settings } = useReceiptSettings();
  const { connected: realtimeConnected, lastEvent } = useRealtime();
  const realtimeConnectedRef = useRef(realtimeConnected);
  realtimeConnectedRef.current = realtimeConnected;
  const [activeTab, setActiveTab] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);

  const [menuLoading, setMenuLoading] = useState(true);
  const [menuView, setMenuView] = useState<"auto" | "two" | "compact" | "comfortable" | "large">("auto");
  const [cartPanelOpen, setCartPanelOpen] = useState(false);
  const [orderTypeSelectOpen, setOrderTypeSelectOpen] = useState(false);
  const orderTypeSelectOpenRef = useRef(false);
  const cartCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [inventoryAvailability, setInventoryAvailability] = useState<Record<string, number>>({});
  const [inventoryCategories, setInventoryCategories] = useState<Record<string, string>>({});
  const [currentOrder, setCurrentOrder] = useState<OrderItem[]>([]);
  const [orderDiscount, setOrderDiscount] = useState<DiscountConfig | null>(null);
  const [discountModalState, setDiscountModalState] = useState<{
    isOpen: boolean;
    target: "order" | { itemId: string; name: string; price: number };
  }>({ isOpen: false, target: "order" });
  const [sessionItemQuantities, setSessionItemQuantities] = useState<Record<string, number>>({});
const ORDER_TYPES = ["dine-in", "takeout", "delivery"] as const;
  type OrderType = (typeof ORDER_TYPES)[number];
  const [orderType, setOrderType] = useState<OrderType>("dine-in");
  const handleOrderTypeChange = useCallback((value: string) => {
    if (!ORDER_TYPES.includes(value as OrderType)) return;
    setOrderType((current) => (current === value ? current : (value as OrderType)));
  }, []);
  const keepCartPanelOpen = useCallback(() => {
    if (cartCloseTimerRef.current) clearTimeout(cartCloseTimerRef.current);
    setCartPanelOpen(true);
  }, []);
  const scheduleCartPanelClose = useCallback(() => {
    if (cartCloseTimerRef.current) clearTimeout(cartCloseTimerRef.current);
    cartCloseTimerRef.current = setTimeout(() => {
      if (!orderTypeSelectOpenRef.current) setCartPanelOpen(false);
    }, 220);
  }, []);

  // Moving the active mouse pointer to the right side of the desktop must preview the floating desktop checkout pane
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (typeof window === "undefined" || window.innerWidth < 1024) return;
      // When the mouse pointer reaches the right side (within 40px of the viewport edge), preview the checkout pane
      if (e.clientX >= window.innerWidth - 40) {
        keepCartPanelOpen();
      }
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
    };
  }, [keepCartPanelOpen]);
  const [tableNumber, setTableNumber] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerNameRefused, setCustomerNameRefused] = useState(false);
  const [customerNameError, setCustomerNameError] = useState<string | null>(
    null
  );
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [orderNumber, setOrderNumber] = useState("");
  const [orderId, setOrderId] = useState("");
  const [isPrinting, setIsPrinting] = useState(false);
  const [shiftSummaryOpen, setShiftSummaryOpen] = useState(false);
  const [shiftSummaryLoading, setShiftSummaryLoading] = useState(false);
  const [shiftSummary, setShiftSummary] = useState<{
    total: number;
    count: number;
    myTotal: number;
    myCount: number;
    byMethod: { cash: number; card: number; mobile: number; other: number };
  } | null>(null);
  const [myTablesOpen, setMyTablesOpen] = useState(false);
  const [myTablesLoading, setMyTablesLoading] = useState(false);
  const [myTablesOrders, setMyTablesOrders] = useState<
    Array<{
      id: string;
      orderNumber: string;
      tableNumber?: string | null;
      orderType?: string;
      status: string;
      total: number;
      createdAt: string;
      performedBy?: { id?: string; email?: string; name?: string };
    }>
  >([]);
  const paymentConfirmation = usePaymentCompletionConfirmation();

  const loadMyTables = useCallback(async () => {
    setMyTablesLoading(true);
    try {
      const res = await fetch("/api/orders", { cache: "no-store" });
      if (!res.ok) throw new Error("Unable to load active table orders");
      const allOrders = (await res.json()) as Array<{
        id: string;
        orderNumber: string;
        tableNumber?: string | null;
        orderType?: string;
        status: string;
        total: number;
        createdAt: string;
        performedBy?: { id?: string; email?: string; name?: string };
      }>;
      const active = allOrders.filter(
        (o) => !["completed", "cancelled", "served"].includes(String(o.status || "").toLowerCase()),
      );
      setMyTablesOrders(active);
    } catch (err) {
      toast({
        title: "Floor Tables Error",
        description: err instanceof Error ? err.message : "Could not load active orders",
        variant: "destructive",
      });
    } finally {
      setMyTablesLoading(false);
    }
  }, [toast]);

  const loadShiftSummary = useCallback(async () => {
    setShiftSummaryLoading(true);
    try {
      const res = await fetch("/api/transactions?source=restaurant&limit=500", { cache: "no-store" });
      if (!res.ok) throw new Error("Unable to load today's collections");
      const rows = (await res.json()) as Array<{
        amount?: string | number;
        payment_method?: string | null;
        journal_type?: string | null;
        direction?: string | null;
        status?: string | null;
        source?: string | null;
        created_at?: string;
        metadata?: { performedBy?: { id?: string; email?: string }; staff_id?: string };
      }>;
      const todayKey = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Accra",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      let total = 0;
      let count = 0;
      let myTotal = 0;
      let myCount = 0;
      const byMethod = { cash: 0, card: 0, mobile: 0, other: 0 };
      for (const row of rows) {
        if (!row.created_at) continue;
        const rowDate = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Africa/Accra",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(row.created_at));
        if (rowDate !== todayKey) continue;
        const st = String(row.status || "").toLowerCase();
        const jt = String(row.journal_type || "").toLowerCase();
        if (["failed", "cancelled", "void", "refund", "refunded"].includes(st)) continue;
        if (["expense", "payroll", "refund"].includes(jt)) continue;
        if (String(row.direction || "").toLowerCase() === "debit") continue;
        const amt = Number(row.amount || 0);
        if (!Number.isFinite(amt) || amt <= 0) continue;
        total += amt;
        count += 1;
        const method = String(row.payment_method || "cash").toLowerCase();
        if (method === "cash") byMethod.cash += amt;
        else if (method === "card") byMethod.card += amt;
        else if (method.includes("mobile") || method === "momo") byMethod.mobile += amt;
        else byMethod.other += amt;
        const actorId = row.metadata?.performedBy?.id || row.metadata?.staff_id;
        const actorEmail = row.metadata?.performedBy?.email;
        if ((user?.id && actorId === user.id) || (user?.email && actorEmail === user.email)) {
          myTotal += amt;
          myCount += 1;
        }
      }
      setShiftSummary({ total, count, myTotal, myCount, byMethod });
    } catch (err) {
      toast({
        title: "Shift Summary Error",
        description: err instanceof Error ? err.message : "Could not load collections",
        variant: "destructive",
      });
    } finally {
      setShiftSummaryLoading(false);
    }
  }, [toast, user?.email, user?.id]);

  // Background menu stock refresh when returning to tab or periodic fallback when SSE is disconnected
  useEffect(() => {
    const refreshMenuStock = (isIntervalPoll = false) => {
      if (document.hidden || !navigator.onLine) return;
      if (isIntervalPoll && realtimeConnectedRef.current) return;
      void getMenuItems().then((items) => {
        if (items.length > 0) setMenuItems(items);
      });
    };
    const handleVisibility = () => refreshMenuStock(false);
    const interval = setInterval(() => refreshMenuStock(true), 30000);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  // Load menu items with a short retry window so the POS does not render a false empty state while auth/API hydration settles.
  useEffect(() => {
    let cancelled = false;
    const loadMenu = async () => {
      setMenuLoading(true);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const items = await getMenuItems();
        if (items.length > 0 || attempt === 2) {
          if (!cancelled) {
            setMenuItems(items);
            setMenuLoading(false);
          }
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    };
    void loadMenu();

    // For order numbers, we use the async getter or generate a temp one
    getOrderNumber().then((num) => setOrderNumber(num));

    setOrderId(
      generateOrderId && typeof generateOrderId === "function"
        ? generateOrderId()
        : ""
    );
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (lastEvent?.topic === "menu.updated" || lastEvent?.topic === "inventory.updated") {
      setMenuLoading(true);
      void getMenuItems().then((items) => { setMenuItems(items); setMenuLoading(false); });
    }
  }, [lastEvent]);

  // Re-fetch menu items and next order number whenever the app returns online
  useEffect(() => {
    const handleReconnected = () => {
      void getMenuItems().then((items) => {
        if (items.length > 0) {
          setMenuItems(items);
          setMenuLoading(false);
        }
      });
      getOrderNumber().then((num) => setOrderNumber(num));
    };

    window.addEventListener("online", handleReconnected);
    window.addEventListener("kumbi:offline-synced", handleReconnected);
    return () => {
      window.removeEventListener("online", handleReconnected);
      window.removeEventListener("kumbi:offline-synced", handleReconnected);
    };
  }, []);

  useEffect(() => {
    if (!user || !hasPermission(user.role as UserRole, "inventory")) {
      return;
    }
    let cancelled = false;
    let inFlight = false;
    const controller = new AbortController();
    const loadAvailability = async (isIntervalPoll = false) => {
      if (cancelled || inFlight || document.hidden || !navigator.onLine) return;
      if (isIntervalPoll && realtimeConnectedRef.current) return;
      inFlight = true;
      try {
        const response = await fetch("/api/inventory", { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const items = await response.json();
        if (cancelled) return;
        setInventoryAvailability(
          Object.fromEntries(
              items
              .filter((item: { id?: string; menuItemId?: string; category?: string }) => item.id && ["ingredient", "beverage", "beverages", "supply", "supplies"].includes(String(item.category ?? "").toLowerCase()))
              .map((item: { id: string; menuItemId?: string; quantity: string }) => [item.menuItemId ?? item.id, Number(item.quantity) || 0])
          )
        );
        setInventoryCategories(
          Object.fromEntries(
              items
              .filter((item: { id?: string; menuItemId?: string; category?: string }) => item.id && ["ingredient", "beverage", "beverages", "supply", "supplies"].includes(String(item.category ?? "").toLowerCase()))
              .map((item: { id: string; menuItemId?: string; category: string }) => [item.menuItemId ?? item.id, item.category])
          )
        );
      } catch {
        // Keep the last known availability if inventory polling is unavailable.
      } finally {
        inFlight = false;
      }
    };
    const handleImmediateRefresh = () => {
      void loadAvailability(false);
    };
    void loadAvailability(false);
    const interval = window.setInterval(() => {
      void loadAvailability(true);
    }, 30000);
    document.addEventListener("visibilitychange", handleImmediateRefresh);
    window.addEventListener("online", handleImmediateRefresh);
    window.addEventListener("kumbi:offline-synced", handleImmediateRefresh);
    window.addEventListener("kumbi:pos-inventory-refresh", handleImmediateRefresh);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleImmediateRefresh);
      window.removeEventListener("online", handleImmediateRefresh);
      window.removeEventListener("kumbi:offline-synced", handleImmediateRefresh);
      window.removeEventListener("kumbi:pos-inventory-refresh", handleImmediateRefresh);
    };
  }, [user]);

  // Reload menu items periodically or when triggered (via polling if needed)
  // We can add a refresh button or poll. For now, initial load is enough.

  const cartQtyById = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ci of currentOrder) {
      map[ci.id] = (map[ci.id] ?? 0) + ci.quantity;
    }
    return map;
  }, [currentOrder]);

  const filteredItems = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      const matchesSearch = !normalizedSearch || item.name.toLowerCase().includes(normalizedSearch);
      const matchesCategory = activeTab === "all" || item.category === activeTab;
      return matchesSearch && matchesCategory;
    });
  }, [activeTab, menuItems, searchQuery]);

  // Handle barcode scan
  const handleBarcodeScan = async () => {
    if (!barcodeInput.trim()) {
      toast({
        title: "Error",
        description: "Please enter a barcode",
        variant: "destructive",
      });
      return;
    }

    try {
      // Use integrated barcode processing
      const menuItem = await processBarcodeWithIntegration(barcodeInput);

      if (menuItem) {
        addItemToOrder(menuItem);
        toast({
          title: "Item Added",
          description: `${menuItem.name} added to order`,
        });
      } else {
        toast({
          title: "Item Not Found",
          description: "No item found with that barcode",
          variant: "destructive",
        });
      }
    } catch {
      toast({
        title: "Scan Error",
        description: "Failed to process barcode scan",
        variant: "destructive",
      });
    }

    setBarcodeInput("");
  };

  const getItemUnitsLeft = (item: MenuItem): number | null => {
    const perSale = Number(item.directUnitsPerSale ?? 1) > 0 ? Number(item.directUnitsPerSale ?? 1) : 1;
    if (
      item.inventoryMode === "direct" &&
      item.directInventoryId &&
      inventoryAvailability[item.directInventoryId] !== undefined
    ) {
      const liveQty = Math.max(0, Number(inventoryAvailability[item.directInventoryId]) || 0);
      return Math.max(0, Math.floor((liveQty + 1e-9) / perSale));
    }
    if (typeof item.availableUnits === "number" && Number.isFinite(item.availableUnits)) {
      return Math.max(0, Math.floor(item.availableUnits));
    }
    if (typeof item.directInventoryQuantity === "number" && Number.isFinite(item.directInventoryQuantity)) {
      return Math.max(0, Math.floor((Math.max(0, item.directInventoryQuantity) + 1e-9) / perSale));
    }
    return item.inStock === false ? 0 : null;
  };

  // Add item to current order
  const isItemAvailable = (item: MenuItem) => {
    if (item.isAvailable === false) return false;
    const unitsLeft = getItemUnitsLeft(item);
    if (unitsLeft !== null && unitsLeft <= 0) return false;
    // Recipe items: the menu API evaluates every ingredient with the shared unit engine,
    // so its verdict is authoritative for all roles (cashiers and managers alike).
    if (item.inventoryMode !== "direct" || !item.directInventoryId) return item.inStock !== false;
    // Direct-stock items: prefer the live polled quantity when available.
    const quantity = inventoryAvailability[item.directInventoryId];
    if (quantity === undefined) return item.inStock !== false;
    return isInventoryAvailable({ quantity, category: inventoryCategories[item.directInventoryId] })
      && Number(quantity) >= Number(item.directUnitsPerSale ?? 1);
  };

  const addItemToOrder = (item: MenuItem) => {
    if (!isItemAvailable(item)) {
      toast({ title: "Out of Stock", description: `${item.name} is unavailable until it is restocked.`, variant: "destructive" });
      return;
    }
    const unitsLeft = getItemUnitsLeft(item);
    const inCartQty = currentOrder.find((orderItem) => orderItem.id === item.id)?.quantity ?? 0;
    if (unitsLeft !== null && inCartQty >= unitsLeft) {
      toast({
        title: "Stock Limit Reached",
        description: `Only ${unitsLeft} ${unitsLeft === 1 ? "unit" : "units"} of ${item.name} available in inventory.`,
        variant: "destructive",
      });
      return;
    }
    // Do not automatically display the checkout pane on item addition.
    // It displays manually via the mobile floating button or when the user moves the active mouse pointer to the right side on desktop.
    setSessionItemQuantities((prev) => ({ ...prev, [item.id]: (prev[item.id] ?? 0) + 1 }));
    setCurrentOrder((prev) => {
  const existingItem = prev.find((orderItem) => orderItem.id === item.id);

      if (existingItem) {
        return prev.map((orderItem) =>
          orderItem.id === item.id
            ? { ...orderItem, quantity: orderItem.quantity + 1 }
            : orderItem
        );
      } else {
        // Generate unique order ID and order number for this product
        const productOrderId = generateProductOrderId();
        const productOrderNumber = generateProductOrderNumber();

        return [
          ...prev,
          {
            ...item,
            quantity: 1,
            orderId: productOrderId,
            orderNumber: productOrderNumber,
          },
        ];
      }
    });
  };

  // Update item quantity in order
  const updateItemQuantity = (itemId: string, newQuantity: number) => {
    const orderItem = currentOrder.find((item) => item.id === itemId);
    if (orderItem && newQuantity > 0) {
      if (!isItemAvailable(orderItem)) {
        toast({ title: "Out of Stock", description: `${orderItem.name} is no longer available.`, variant: "destructive" });
        return;
      }
      const menuSource = menuItems.find((m) => m.id === itemId) ?? orderItem;
      const unitsLeft = getItemUnitsLeft(menuSource);
      if (unitsLeft !== null && newQuantity > unitsLeft) {
        toast({
          title: "Stock Limit Reached",
          description: `Only ${unitsLeft} ${unitsLeft === 1 ? "unit" : "units"} of ${orderItem.name} available in inventory.`,
          variant: "destructive",
        });
        return;
      }
    }
  setSessionItemQuantities((prev) => {
    const next = { ...prev };
    if (newQuantity <= 0) delete next[itemId];
    else next[itemId] = newQuantity;
    return next;
  });
  if (newQuantity <= 0) {
  setCurrentOrder((prev) => prev.filter((item) => item.id !== itemId));
  } else {
  setCurrentOrder((prev) =>
        prev.map((item) =>
          item.id === itemId ? { ...item, quantity: newQuantity } : item
        )
      );
    }
  };

  // Remove item from order
  const removeItemFromOrder = (itemId: string) => {
    setCurrentOrder((prev) => prev.filter((item) => item.id !== itemId));
  };

  // Calculate item and order concession pricing
  const getItemDiscountPercent = (item: OrderItem): number => {
    if (item.discountPercent && item.discountPercent > 0) {
      return Math.min(100, Math.max(0, Number(item.discountPercent)));
    }
    if (orderDiscount && orderDiscount.type === "percent") {
      return Math.min(100, Math.max(0, Number(orderDiscount.value)));
    }
    return 0;
  };

  const getDiscountedUnitPrice = (item: OrderItem): number => {
    const percent = getItemDiscountPercent(item);
    return item.price * (1 - percent / 100);
  };

  const calculateGrossSubtotal = (): number => {
    return currentOrder.reduce((sum, item) => sum + item.price * item.quantity, 0);
  };

  const calculateTotalDiscount = (): number => {
    const gross = calculateGrossSubtotal();
    const itemDiscountSum = currentOrder.reduce((sum, item) => {
      const pct = getItemDiscountPercent(item);
      return sum + (item.price * (pct / 100)) * item.quantity;
    }, 0);
    if (orderDiscount && orderDiscount.type === "fixed") {
      const remaining = Math.max(0, gross - itemDiscountSum);
      return itemDiscountSum + Math.min(remaining, Number(orderDiscount.value) || 0);
    }
    return itemDiscountSum;
  };

  const calculateTotal = (): number => {
    const gross = calculateGrossSubtotal();
    const discount = calculateTotalDiscount();
    return Math.max(0, gross - discount);
  };

  // Get prep time for item category
  const getPrepTimeForItem = (category: string): number => {
    switch (category) {
      case "ghanaian":
        return 20;
      case "continental":
        return 25;
      case "beverages":
        return 3;
      case "desserts":
        return 10;
      case "sides":
        return 8;
      default:
        return 15;
    }
  };

  // Calculate estimated time for order
  const calculateEstimatedTime = (items: OrderItem[]): number => {
    if (items.length === 0) return 0;

    const maxPrepTime = Math.max(
      ...items.map((item) => getPrepTimeForItem(item.category))
    );
    const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);

    // Base time + additional time for multiple items
    return Math.min(maxPrepTime + Math.floor(totalItems / 2) * 5, 45);
  };

  // Validate customer name (optional, unless refused)
  const validateCustomerName = (name: string, refused: boolean): boolean => {
    if (refused) {
      setCustomerNameError(null);
      return true;
    }
    const trimmed = name.trim();
    if (!trimmed) {
      setCustomerNameError(null);
      return true; // optional field
    }
    const valid = /^[A-Za-z][A-Za-z '\-]{1,59}$/.test(trimmed);
    setCustomerNameError(valid ? null : "Enter a valid name (letters, spaces)");
    return valid;
  };

  // Process payment
  const processPayment = async () => {
    try {
      if (orderType === "dine-in" && !tableNumber.trim()) {
        toast({
          title: "Table Number Required",
          description: "Enter the table number before submitting a dine-in order.",
          variant: "destructive",
        });
        return;
      }
      // Validate optional customer name before processing
      const ok = validateCustomerName(customerName, customerNameRefused);
      if (!ok) {
        toast({
          title: "Validation Error",
          description: customerNameError || "Invalid customer name",
          variant: "destructive",
        });
        return;
      }
      const taxableSubtotal = calculateTotal();
      const taxResult = calculateTaxes(taxableSubtotal, appSettings.system.taxConfiguration, "pos");
      const finalPayableTotal = taxResult.total;

      const clientOrderKey = `pos-${orderId || Date.now()}-${orderNumber}`;
      const menuBarcodeById = new Map(
        menuItems.map((mi) => [String(mi.id), mi.barcode]),
      );

      const orderPayload = {
        orderNumber,
        total: finalPayableTotal,
        tax: taxResult.tax,
        orderType,
        tableNumber,
        customerName,
        paymentMethod,
        orderDiscount: orderDiscount || undefined,
        discountApprovalToken: orderDiscount?.approvalToken || undefined,
        items: currentOrder.map((item) => ({
          id: item.id,
          name: item.name,
          price: item.price,
          originalPrice: item.price,
          barcode: menuBarcodeById.get(String(item.id)) || undefined,
          category: item.category,
          quantity: item.quantity,
          discountPercent: getItemDiscountPercent(item),
          discountReason: item.discountReason || orderDiscount?.reason || undefined,
          approvedBy: item.approvedBy || orderDiscount?.approvedBy || undefined,
          approvalToken: item.approvalToken || undefined,
          notes: item.notes,
          prepTime: getPrepTimeForItem(item.category),
        })),
        estimatedTime: calculateEstimatedTime(currentOrder),
      };

      // 1. Validate stock & persist order first before logging payment/sale
      let savedRemotely = false;
      let remoteOrderId: string | undefined;
      let remoteOrderNumber: string | undefined;
      try {
        if (typeof navigator === "undefined" || navigator.onLine) {
          const completionResponse = await fetch("/api/orders/complete", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": clientOrderKey,
            },
            body: JSON.stringify(orderPayload),
          });
          if (completionResponse.ok) {
            const completionData = await completionResponse.json().catch(() => null);
            remoteOrderId = completionData?.orderId ? String(completionData.orderId) : undefined;
            remoteOrderNumber = completionData?.orderNumber ? String(completionData.orderNumber) : undefined;
            savedRemotely = true;
          } else {
            const completionError = await completionResponse.json().catch(() => null);
            const isGatewayOutage = [502, 503, 504].includes(completionResponse.status);
            if (isGatewayOutage || (typeof navigator !== "undefined" && !navigator.onLine)) {
              // Transient gateway outage or lost connectivity — fallback to local offline queue
              savedRemotely = false;
            } else {
              throw new Error(
                completionError?.error || `Order could not be completed (HTTP ${completionResponse.status})`,
              );
            }
          }
        }
      } catch (netErr: unknown) {
        const errName = netErr instanceof Error ? netErr.name : "";
        const errMsg = netErr instanceof Error ? netErr.message : String(netErr);
        if ((typeof navigator !== "undefined" && !navigator.onLine) || errName === "TypeError" || errMsg.toLowerCase().includes("failed to fetch") || errMsg.toLowerCase().includes("networkerror")) {
          savedRemotely = false;
        } else {
          throw netErr;
        }
      }

      // 2. Run integrated payment & receipt notification
      const paymentData = {
        amount: finalPayableTotal,
        subtotal: taxableSubtotal,
        tax: taxResult.tax,
        method: paymentMethod,
        orderNumber: remoteOrderNumber || orderNumber,
        orderId: remoteOrderId || orderId,
        items: currentOrder,
        customerName,
        customerRefused: customerNameRefused,
        orderType,
        tableNumber,
        canOpenCashDrawer: Boolean(user && hasPermission(user.role as UserRole, "payments")),
      };

      const success = await processPaymentWithIntegration(paymentData);

      if (success || savedRemotely) {
        if (!savedRemotely) {
          enqueueOfflineOrder({
            id: clientOrderKey,
            orderNumber,
            payload: orderPayload,
            createdAt: new Date().toISOString(),
            status: "pending",
            retryCount: 0,
          });
          const soldQtyById = new Map(currentOrder.map((ci) => [String(ci.id), ci.quantity]));
          setMenuItems((prev) =>
            prev.map((mi) => {
              const sold = soldQtyById.get(String(mi.id));
              if (!sold) return mi;
              const perSale = Number(mi.directUnitsPerSale ?? 1) > 0 ? Number(mi.directUnitsPerSale ?? 1) : 1;
              const nextUnits =
                typeof mi.availableUnits === "number"
                  ? Math.max(0, mi.availableUnits - sold)
                  : mi.availableUnits;
              const nextDirectQty =
                typeof mi.directInventoryQuantity === "number"
                  ? Math.max(0, mi.directInventoryQuantity - sold * perSale)
                  : mi.directInventoryQuantity;
              return {
                ...mi,
                availableUnits: nextUnits,
                directInventoryQuantity: nextDirectQty,
                inStock: typeof nextUnits === "number" ? nextUnits > 0 : mi.inStock,
              };
            }),
          );
          setInventoryAvailability((prev) => {
            const next = { ...prev };
            for (const ci of currentOrder) {
              if (ci.directInventoryId && next[ci.directInventoryId] !== undefined) {
                const perSale = Number(ci.directUnitsPerSale ?? 1) > 0 ? Number(ci.directUnitsPerSale ?? 1) : 1;
                next[ci.directInventoryId] = Math.max(0, Number(next[ci.directInventoryId]) - ci.quantity * perSale);
              }
            }
            return next;
          });
          toast({
            title: "Saved Offline",
            description: `Order #${orderNumber} queued locally and will sync when online.`,
          });
        } else {
          cacheRecentReceipt({
            id: remoteOrderId || orderId || remoteOrderNumber || orderNumber,
            orderId: remoteOrderId || orderId,
            orderNumber: remoteOrderNumber || orderNumber,
            date: new Date().toISOString(),
            items: currentOrder,
            subtotal: taxableSubtotal,
            tax: taxResult.tax,
            total: finalPayableTotal,
            orderType,
            tableNumber: tableNumber || undefined,
            customerName: customerNameRefused ? undefined : customerName || undefined,
            customerRefused: customerNameRefused,
            paymentMethod,
            source: "restaurant",
            performedBy: user
              ? { id: user.id, name: user.name, email: user.email, role: user.role }
              : undefined,
          });
          // Refresh menu & inventory stock state immediately after remote checkout
          void getMenuItems().then((items) => {
            if (items.length > 0) setMenuItems(items);
          });
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("kumbi:pos-inventory-refresh"));
          }
          if (!success) {
            toast({
              title: "Order Saved — Printer Warning",
              description: `Order #${remoteOrderNumber || orderNumber} was recorded, but thermal printer/cash drawer reported an error.`,
            });
          }
        }

        // Keep payment completion independent from printing, then open the browser
        // print dialog while the completed receipt data is still available.
        await openReceiptPrintDialog();

        // Start a fresh order after remote save or offline queue persistence.
        setCurrentOrder([]);
        setOrderDiscount(null);
        setSessionItemQuantities({});
        setCustomerName("");
        setCustomerNameRefused(false);
        setTableNumber("");
        setPaymentMethod("cash");

        paymentConfirmation.trigger();

        // Fetch next order number asynchronously
        getOrderNumber().then((num) => setOrderNumber(num));

        setOrderId(
          generateOrderId && typeof generateOrderId === "function"
            ? generateOrderId()
            : ""
        );
      } else {
        if (paymentMethod === "mobile") {
          toast({
            title: "Mobile Payment Failed",
            description:
              "Transaction failed. Switched to Cash mode for fallback.",
            variant: "destructive",
          });
          setPaymentMethod("cash");
        } else {
          toast({
            title: "Payment Failed",
            description: "Failed to process payment. Please try again.",
            variant: "destructive",
          });
        }
      }
    } catch (error) {
      console.error("Payment processing error:", error);
      toast({
        title: "Payment Error",
        description:
          error instanceof Error && error.message
            ? error.message
            : "An error occurred during payment processing",
        variant: "destructive",
      });
    }
  };

  const openReceiptPrintDialog = async () => {
    if (isPrinting) return;
    if (!orderNumber || currentOrder.length === 0) return;

    setIsPrinting(true);
    try {
      const printWindow = window.open("", "kumbiapp-receipt-print", "width=420,height=720");
      if (!printWindow) {
        throw new Error("The print dialog was blocked. Allow pop-ups for KumbiAPP and try again.");
      }

      const receiptHtml = _generateReceiptContent();
      printWindow.document.write(`<!doctype html><html><head><title>Receipt ${orderNumber}</title><style>
        @page { size: 80mm auto; margin: 4mm; }
        * { box-sizing: border-box; }
        body { margin: 0; color: #111; background: #fff; font: 12px/1.4 Arial, sans-serif; }
        .receipt { width: 72mm; margin: 0 auto; }
        .header, .footer { text-align: center; }
        .header h2 { margin: 0 0 4px; font-size: 17px; }
        .header p, .footer p { margin: 2px 0; }
        .header img { display: block; width: 42px; height: 42px; object-fit: contain; margin: 0 auto 6px; }
        .meta p { display: flex; justify-content: space-between; gap: 8px; margin: 3px 0; }
        .meta strong { white-space: nowrap; }
        .items-head, .item { display: grid; grid-template-columns: minmax(0, 1fr) 24px 54px 60px; gap: 4px; align-items: baseline; }
        .items-head { font-weight: 700; border-bottom: 1px solid #111; padding-bottom: 3px; }
        .items-head span:not(:first-child), .item span:not(:first-child) { text-align: right; }
        .item { margin: 4px 0; }
        .item .name { overflow-wrap: anywhere; }
        .item .price, .item .line-total { white-space: nowrap; }
        .receipt hr { border: 0; border-top: 1px solid #111; margin: 8px 0; }
        .item { display: flex; justify-content: space-between; gap: 8px; margin: 4px 0; }
        .total { border-top: 1px solid #111; margin-top: 8px; padding-top: 6px; }
        @media print { body { width: var(--receipt-width, 72mm); margin: 3mm auto; font-size: 11px; } .receipt { width: 100%; max-width: none; padding: 3mm; } body { width: 72mm; } }
      </style></head><body>${receiptHtml}</body></html>`);
      printWindow.document.close();
      await new Promise<void>((resolve) => {
        const print = () => {
          printWindow.focus();
          printWindow.print();
          window.setTimeout(() => {
            if (!printWindow.closed) printWindow.close();
            resolve();
          }, 1000);
        };
        printWindow.addEventListener("afterprint", () => {
          printWindow.close();
          resolve();
        }, { once: true });
        if (printWindow.document.readyState === "complete") {
          window.setTimeout(print, 150);
        } else {
          printWindow.addEventListener("load", () => window.setTimeout(print, 150), { once: true });
        }
      });
    } catch (error) {
      console.error("Print dialog error:", error);
      toast({
        title: "Payment completed; print dialog unavailable",
        description: error instanceof Error ? error.message : "Allow pop-ups and try again.",
        variant: "destructive",
      });
    } finally {
      setIsPrinting(false);
    }
  };

  // Generate receipt content
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const _generateReceiptContent = () => {
    const date = new Date();
    const subtotal = calculateTotal();
    const levyResult = calculateTaxes(subtotal, appSettings.system.taxConfiguration, "pos");
    const tax = levyResult.tax;
    const total = levyResult.total;
    const isTaxEnabled =
      Boolean(appSettings.system.taxConfiguration?.enabled) &&
      Boolean(appSettings.system.taxConfiguration?.appliesToPos);
    const isFiscal = isTaxEnabled && appSettings.system.taxConfiguration?.graEVatEnabled !== false;
    const fiscalHeader = isFiscal
      ? graFiscalHeaderHtml({
          tin: appSettings.system.taxConfiguration?.tin,
          orderNumber: orderNumber || "N/A",
          total,
          date: date.toISOString().slice(0, 10),
        })
      : "";
    const fiscalFooter = isFiscal
      ? graFiscalFooterHtml({
          tin: appSettings.system.taxConfiguration?.tin,
          orderNumber: orderNumber || "N/A",
          total,
          date: date.toISOString().slice(0, 10),
        })
      : "";

    const businessName =
      appSettings.account.restaurantName ||
      appSettings.businessName ||
      "Kumbisaly Heritage Restaurant";
    const businessAddress =
      appSettings.account.address ||
      appSettings.businessAddress ||
      "Offinso - Abofour, Ashanti, Ghana.";
    const businessPhone =
      appSettings.account.phone || appSettings.businessPhone || "0535975442";

    return `
      <div class="receipt">
        <div class="header">
          ${settings?.includeLogo !== false ? `<img src="${appSettings.account.logo || "/logo.svg"}" alt="Company logo">` : ""}
          <h2>${businessName}</h2>
          <p>${businessAddress}</p>
          <p>Tel: ${businessPhone}</p>
          <p>${appSettings.account.email || appSettings.businessEmail || "info.kumbisalyheritagehotel@gmail.com"}</p>
        </div>
        
        <div class="meta">
          <p><strong>Order #:</strong><span>${orderNumber || "N/A"}</span></p>
          ${orderId ? `<p><strong>Order ID:</strong><span>${orderId}</span></p>` : ""}
          <p><strong>Date:</strong><span>${date.toLocaleDateString()}</span></p>
          <p><strong>Time:</strong><span>${date.toLocaleTimeString()}</span></p>
          <p><strong>Type:</strong><span>${orderType.toUpperCase()}</span></p>
          ${tableNumber ? `<p><strong>Table:</strong><span>${tableNumber}</span></p>` : ""}
          <p><strong>Account:</strong><span>${user?.name || user?.email || "Unknown account"}</span></p>
          ${customerNameRefused ? `<p><strong>Customer:</strong><span>Refused</span></p>` : customerName ? `<p><strong>Customer:</strong><span>${customerName}</span></p>` : ""}
        </div>
        ${fiscalHeader}
        
        <hr>
        
        <div class="items-head"><span>ITEM</span><span>QTY</span><span>PRICE</span><span>TOTAL</span></div>
        <div>
          ${currentOrder
            .map((item) => {
              const pct = getItemDiscountPercent(item);
              const unitPrice = getDiscountedUnitPrice(item);
              const lineTotal = unitPrice * item.quantity;
              return `
            <div class="item">
              <span class="name">${item.name}</span>
              <span>${item.quantity}</span>
              <span class="price">₵${unitPrice.toFixed(2)}</span>
              <span class="line-total">₵${lineTotal.toFixed(2)}</span>
            </div>
            ${pct > 0 ? `
            <div class="item" style="font-size: 10px; color: #c2410c; margin-top: -3px; margin-bottom: 3px;">
              <span style="grid-column: span 3;">Original ₵${item.price.toFixed(2)} (- ${pct}% concession)</span>
              <span class="line-total">-₵${((item.price - unitPrice) * item.quantity).toFixed(2)}</span>
            </div>
            ` : ""}
          `;
            })
            .join("")}
        </div>
        
        <div class="total">
          <div class="item"><span>Gross Subtotal:</span><span></span><span></span><span>₵${calculateGrossSubtotal().toFixed(2)}</span></div>
          ${calculateTotalDiscount() > 0 ? `<div class="item" style="color: #c2410c;"><span>Concessions / Discounts:</span><span></span><span></span><span>-₵${calculateTotalDiscount().toFixed(2)}</span></div>` : ""}
          <div class="item"><span>Taxable Subtotal:</span><span></span><span></span><span>₵${subtotal.toFixed(2)}</span></div>
${levyRowsHtml(levyResult.breakdown, appSettings.system.taxConfiguration, subtotal, "GHS ") ? `<div class="levy-header">${STATUTORY_LEVIES_HEADER}</div>${levyRowsHtml(levyResult.breakdown, appSettings.system.taxConfiguration, subtotal, "GHS ")}` : ""}
          <div class="item"><strong>TOTAL:</strong><span></span><span></span><strong>₵${total.toFixed(2)}</strong></div>
          <div class="item"><span>Payment:</span><span></span><span></span><span>${paymentMethod}</span></div>
        </div>
        
        ${fiscalFooter}
        <div class="footer">
          <p>${
            appSettings.system.thermalPrinter.footerText ||
            "Thank you for your visit!"
          }</p>
          <p>Please come again</p>
        </div>
      </div>
    `;
  };

  const handleLogout = () => {
    logout();
    toast({
      title: "Signed Out",
      description: "You have been successfully signed out",
    });
  };

  if (!user || !hasPermission(user.role as UserRole, "pos")) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen">
        <h2 className="text-2xl font-bold text-red-600 mb-4">Access Denied</h2>
        <p className="text-gray-700 dark:text-gray-300">
          You do not have permission to access the POS Terminal.
        </p>
      </div>
    );
  }

  const taxableSubtotal = calculateTotal();
  const isPosTaxEnabled =
    Boolean(appSettings.system.taxConfiguration?.enabled) &&
    Boolean(appSettings.system.taxConfiguration?.appliesToPos);
  const isGraEVatFiscal =
    isPosTaxEnabled && appSettings.system.taxConfiguration?.graEVatEnabled !== false;
  const posTaxResult = calculateTaxes(taxableSubtotal, appSettings.system.taxConfiguration, "pos");

  return (
    <div className="flex h-[100dvh] max-h-[100dvh] w-full min-w-0 flex-col overflow-hidden bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <header className="workspace-navbar shrink-0 border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/90">
        <div className="workspace-navbar-inner">
          <div className="workspace-navbar-brand">
            <Link
              href="/"
              className="flex min-w-0 items-center gap-2 transition-opacity hover:opacity-80"
            >
              <ArrowLeft className="h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400" />
              <LogoDisplay size="sm" />
              <Utensils className="hidden h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400 sm:block" />
              <h1 className="truncate text-base font-semibold text-gray-800 dark:text-gray-200 sm:text-lg">
                <span className="sm:hidden">Sales</span>
                <span className="hidden sm:inline">Sales Terminal</span>
              </h1>
            </Link>
          </div>
          <div className="workspace-navbar-actions">
            {hasPermission(user.role as UserRole, "orderBoard") && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setMyTablesOpen(true);
                  void loadMyTables();
                }}
                className="h-9 rounded-2xl border-orange-200 bg-transparent px-2.5 text-xs text-orange-700 dark:border-orange-700 dark:text-orange-300 sm:px-3"
              >
                <Utensils className="mr-1 h-3.5 w-3.5 shrink-0" />
                <span>Tables</span>
              </Button>
            )}
            {hasPermission(user.role as UserRole, "orderBoard") && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-9 rounded-2xl border-orange-200 px-2.5 text-xs text-orange-700 dark:border-orange-700 dark:text-orange-300 sm:px-3"
              >
                <Link href="/order-display">Order Board</Link>
              </Button>
            )}
            {hasPermission(user.role as UserRole, "orderBoard") && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="hidden h-9 rounded-2xl border-orange-200 px-2.5 text-xs text-orange-700 dark:border-orange-700 dark:text-orange-300 md:inline-flex sm:px-3"
              >
                <Link href="/split-workspace">
                  <LayoutGrid className="mr-1 h-3.5 w-3.5 shrink-0" />
                  Split
                </Link>
              </Button>
            )}
            {hasPermission(user.role as UserRole, "payments") && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setShiftSummaryOpen(true);
                    void loadShiftSummary();
                  }}
                  className="h-9 rounded-2xl border-orange-200 bg-transparent px-2.5 text-xs text-orange-700 dark:border-orange-700 dark:text-orange-300 sm:px-3"
                >
                  <Wallet className="mr-1 h-3.5 w-3.5 shrink-0" />
                  <span>Shift Cash</span>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="h-9 rounded-2xl border-orange-200 px-2.5 text-xs text-orange-700 dark:border-orange-700 dark:text-orange-300 sm:px-3"
                >
                  <Link href="/payments">Payments</Link>
                </Button>
              </>
            )}
            {hasPermission(user.role as UserRole, "receipt") && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-9 rounded-2xl border-orange-200 px-2.5 text-xs text-orange-700 dark:border-orange-700 dark:text-orange-300 sm:px-3"
              >
                <Link href="/receipt?source=restaurant">
                  <Receipt className="mr-1 h-3.5 w-3.5 shrink-0" />
                  Receipts
                </Link>
              </Button>
            )}
            <PropertyClock compact />
            <div className="hidden items-center gap-2 rounded-full border border-orange-200 bg-gradient-to-r from-orange-50 via-amber-50 to-yellow-50 px-3 py-1 dark:border-orange-700 dark:from-orange-900/30 dark:via-amber-900/30 dark:to-yellow-900/30 xl:flex">
              <User className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
              <span className="max-w-[10rem] truncate text-sm font-medium text-orange-700 dark:text-orange-300">
                {user.name}
              </span>
              <Badge
                variant="outline"
                className="border-orange-300 text-xs text-orange-600 dark:border-orange-600 dark:text-orange-400"
              >
                {user.role}
              </Badge>
            </div>
            <Badge
              variant="outline"
              className="hidden border-orange-200 text-xs text-orange-700 dark:border-orange-700 dark:text-orange-300 sm:inline-flex"
            >
              Order #{orderNumber}
            </Badge>
            {orderId && (
              <Badge
                variant="outline"
                className="border-orange-200 text-xs text-orange-700 dark:border-orange-700 dark:text-orange-300"
              >
                ID {orderId.slice(-8)}
              </Badge>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={handleLogout}
              aria-label="Sign out"
              className="h-9 rounded-2xl border-orange-200 bg-transparent text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </header>

      <main className="flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950 lg:flex-row">
        {/* Menu Items Section */}
        <div className="flex min-w-0 min-h-0 w-full flex-1 flex-col">
          <div className="p-2.5 sm:p-3 shrink-0 border-b border-orange-200 dark:border-orange-700 bg-gradient-to-r from-orange-50/50 via-amber-50/50 to-yellow-50/50 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20">
            <div className="flex flex-wrap items-center gap-2 mb-2 sm:mb-3">
              <div className="relative min-w-[160px] flex-1">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  type="search"
                  placeholder="Search menu items..."
                  className="pl-8 rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <div className="flex items-center gap-1 sm:gap-2">
                <Input
                  id="barcode"
                  placeholder="Scan barcode..."
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  className="w-28 sm:w-36 rounded-l-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                />
                <Button
                  variant="secondary"
                  onClick={handleBarcodeScan}
                  className="-ml-2 rounded-l-none rounded-r-2xl bg-gradient-to-r from-orange-100 via-amber-100 to-yellow-100 dark:from-orange-800/50 dark:via-amber-800/50 dark:to-yellow-800/50 border-orange-200 dark:border-orange-700 hover:from-orange-200 hover:via-amber-200 hover:to-yellow-200 dark:hover:from-orange-700/50 dark:hover:via-amber-700/50 dark:hover:to-yellow-700/50"
                >
                  <QrCode className="h-4 w-4 mr-1 text-orange-600 dark:text-orange-400" />
                  <span className="hidden sm:inline">Scan</span>
                </Button>
              </div>
              <div className="flex items-center gap-1.5 ml-auto">
                <Select value={menuView} onValueChange={(value) => setMenuView(value as typeof menuView)}>
                  <SelectTrigger id="menu-view" className="h-9 w-32 sm:w-40 rounded-xl bg-white/70 dark:bg-gray-800/70 border-orange-200 dark:border-orange-700 text-xs sm:text-sm">
                    <SelectValue placeholder="Auto grid" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Auto optimized</SelectItem>
                    <SelectItem value="two">Focused · 2 × 2</SelectItem>
                    <SelectItem value="compact">Compact · 5 × 3</SelectItem>
                    <SelectItem value="comfortable">Comfortable · 4 × 3</SelectItem>
                    <SelectItem value="large">Large images · 3 × 3</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="flex w-full justify-start gap-1 overflow-x-auto scrollbar-none bg-white/70 p-1 backdrop-blur-sm border border-orange-200 dark:bg-gray-800/70 dark:border-orange-700 rounded-full sm:grid sm:grid-cols-6">
                <TabsTrigger
                  value="all"
                  className="shrink-0 rounded-full data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white"
                >
                  All
                </TabsTrigger>
                <TabsTrigger
                  value="ghanaian"
                  className="shrink-0 rounded-full data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white"
                >
                  Ghanaian
                </TabsTrigger>
                <TabsTrigger
                  value="continental"
                  className="shrink-0 rounded-full data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white"
                >
                  Continental
                </TabsTrigger>
                <TabsTrigger
                  value="beverages"
                  className="shrink-0 rounded-full data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white"
                >
                  Beverages
                </TabsTrigger>
                <TabsTrigger
                  value="desserts"
                  className="shrink-0 rounded-full data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white"
                >
                  Desserts
                </TabsTrigger>
                <TabsTrigger
                  value="sides"
                  className="shrink-0 rounded-full data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white"
                >
                  Sides
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

  <ScrollArea className="h-full min-h-0 flex-1 p-2 sm:p-3">
  <div className={`grid auto-rows-max gap-2 pb-24 sm:gap-3 lg:pb-8 ${menuView === "two" ? "grid-cols-2" : menuView === "compact" ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5" : menuView === "comfortable" ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4" : menuView === "large" ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5"}`}>
              {menuLoading && <div className="col-span-full flex min-h-48 items-center justify-center rounded-2xl border border-orange-200 bg-white/50 p-6 text-sm text-muted-foreground">Loading published menu…</div>}
              {!menuLoading && filteredItems.map((item) => (
                <Card
                  key={item.id}
  className={`group relative flex h-full flex-col overflow-hidden rounded-2xl border border-orange-200 bg-white/70 backdrop-blur-sm card-hover-lift interactive-tap active:scale-[0.98] transition-all duration-150 dark:border-orange-700 dark:bg-gray-800/70 sm:rounded-3xl ${isItemAvailable(item) ? "cursor-pointer hover:border-orange-400 hover:shadow-lg sm:hover:scale-[1.02]" : "cursor-not-allowed opacity-60"}`}
  onClick={() => addItemToOrder(item)}
  aria-disabled={!isItemAvailable(item)}
                >
                  <div className="absolute inset-0 bg-gradient-to-br from-orange-100/20 via-amber-100/20 to-yellow-100/20 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20"></div>
                  <div className="relative aspect-[16/10] w-full shrink-0 overflow-hidden rounded-t-2xl bg-muted sm:rounded-t-3xl">
                    <MenuItemImage
                      src={item.image}
                      alt={item.name}
                      grayscale={!isItemAvailable(item)}
                      className="object-contain p-1"
                      sizes="(max-width: 768px) 50vw, (max-width: 1200px) 33vw, 25vw"
                    />
  {(sessionItemQuantities[item.id] ?? 0) > 0 && (
    <button
      type="button"
      aria-label={`Decrease ${item.name} quantity`}
      className="absolute right-2 top-2 z-20 flex h-8 min-w-8 items-center justify-center rounded-full border-2 border-background bg-orange-600 px-2 text-sm font-bold text-white shadow-md transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
      onClick={(event) => {
        event.stopPropagation();
        updateItemQuantity(item.id, (sessionItemQuantities[item.id] ?? 1) - 1);
      }}
    >
      {sessionItemQuantities[item.id]}
    </button>
  )}
  {!isItemAvailable(item) && (
  <div className="absolute inset-0 flex items-center justify-center bg-black/45">
  <Badge variant="destructive" className="rounded-full px-3 py-1 text-sm">Out of Stock</Badge>
  </div>
  )}
  </div>
                  <CardHeader className="relative z-10 p-2 pb-1 sm:p-3 sm:pb-1">
                    <CardTitle className="text-sm line-clamp-2">
                      {item.name}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="relative z-10 hidden px-2 py-1 sm:block sm:px-3 sm:py-1">
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      {item.description}
                    </p>
                  </CardContent>
                  <CardFooter className="p-2.5 pt-0 sm:p-3 sm:pt-0 flex flex-col items-stretch gap-1.5 relative z-10 mt-auto">
                    <div className="flex flex-wrap justify-between items-center gap-1 w-full">
                      <Badge
                        variant="secondary"
                        className="text-xs rounded-full bg-gradient-to-r from-orange-100 via-amber-100 to-yellow-100 dark:from-orange-800/50 dark:via-amber-800/50 dark:to-yellow-800/50 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-700"
                      >
                        {item.category}
                      </Badge>
                      <span className="font-bold text-lg text-orange-600 dark:text-orange-400">
                        ₵{item.price.toFixed(2)}
                      </span>
                    </div>
                    {(() => {
                      const unitsLeft = getItemUnitsLeft(item);
                      const displayUnits = unitsLeft ?? 0;
                      const inCart = cartQtyById[item.id] ?? 0;
                      const remainingAfterCart = Math.max(0, displayUnits - inCart);
                      return (
                        <div
                          data-testid={`pos-item-units-${item.id}`}
                          className={`flex items-center justify-between rounded-lg border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                            unitsLeft === null
                              ? "border-orange-200/70 bg-orange-50/60 text-orange-800 dark:border-orange-800/50 dark:bg-orange-950/30 dark:text-orange-200"
                              : remainingAfterCart <= 0
                                ? "border-red-200 bg-red-50/90 text-red-700 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-300"
                                : remainingAfterCart <= 5
                                  ? "border-amber-200 bg-amber-50/90 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                                  : "border-emerald-200 bg-emerald-50/90 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                          }`}
                        >
                          <span>
                            {unitsLeft === null
                              ? "In stock"
                              : `${remainingAfterCart} ${remainingAfterCart === 1 ? "unit" : "units"} left`}
                          </span>
                          {inCart > 0 && unitsLeft !== null && (
                            <span className="text-[10px] opacity-80">({inCart} in cart)</span>
                          )}
                        </div>
                      );
                    })()}
                  </CardFooter>
                </Card>
              ))}

              {filteredItems.length === 0 && (
                <div className="col-span-full flex min-h-48 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-orange-300 bg-white/50 p-6 text-center dark:border-orange-700 dark:bg-gray-800/40">
                  <p className="font-semibold text-foreground">{menuItems.length === 0 ? "Menu unavailable" : "No matching items"}</p>
                  <p className="max-w-sm text-sm text-muted-foreground">{menuItems.length === 0 ? "No published menu items are available for this till. Ask Menu Management to publish an item, then refresh this page." : "Try another search term or category."}</p>
                  {menuItems.length === 0 && <Button type="button" variant="outline" onClick={() => window.location.reload()}>Retry menu</Button>}
                </div>
              )}
            </div>
          </ScrollArea>
        </div>

        {/* Desktop right-edge trigger zone */}
        <div
          aria-hidden="true"
          onMouseEnter={keepCartPanelOpen}
          className="fixed inset-y-0 right-0 z-40 hidden w-8 cursor-pointer lg:block"
        />

        {/* Floating Desktop Checkout Preview Tab (visible on desktop when pane is closed) */}
        {!cartPanelOpen && (
          <div
            onMouseEnter={keepCartPanelOpen}
            onClick={keepCartPanelOpen}
            className="fixed right-0 top-1/2 -translate-y-1/2 z-30 hidden lg:flex flex-col items-center justify-center gap-2 py-4 px-2 rounded-l-2xl bg-gradient-to-b from-orange-500 via-amber-500 to-yellow-500 text-white shadow-2xl cursor-pointer hover:px-3 hover:shadow-orange-500/25 transition-all duration-200 border-l border-y border-orange-200/40 select-none"
            title="Move mouse here to preview Checkout pane"
            aria-label="Preview checkout pane"
          >
            <ShoppingCart className="h-5 w-5" />
            {currentOrder.length > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-white text-orange-600 px-1 text-xs font-bold tabular-nums shadow-sm">
                {currentOrder.reduce((sum, item) => sum + item.quantity, 0)}
              </span>
            )}
            <span className="text-[11px] font-bold tracking-wider [writing-mode:vertical-rl] rotate-180 uppercase">
              Checkout
            </span>
            <PanelRight className="h-4 w-4 opacity-80" />
          </div>
        )}

        {/* Mobile floating checkout button */}
        <div className="fixed bottom-4 right-4 z-40 lg:hidden">
          <Button
            type="button"
            aria-label={cartPanelOpen ? "Hide cart and receipt" : "Show cart and receipt"}
            onClick={() => setCartPanelOpen((open) => !open)}
            className="h-12 px-4 rounded-full bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 text-white shadow-2xl hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 flex items-center gap-2 font-semibold text-sm border border-orange-200/40"
          >
            <ShoppingCart className="h-5 w-5" />
            <span>Checkout</span>
            {currentOrder.length > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-white text-orange-600 px-1 text-xs font-bold tabular-nums shadow-sm">
                {currentOrder.reduce((sum, item) => sum + item.quantity, 0)}
              </span>
            )}
            <PanelRight className="h-4 w-4 opacity-80" />
          </Button>
        </div>
        <div
          onMouseEnter={keepCartPanelOpen}
          onMouseLeave={scheduleCartPanelClose}
          className={`scrollbar-hide fixed inset-y-0 right-0 z-40 flex h-dvh max-h-dvh w-[min(92vw,28rem)] min-w-0 flex-col overflow-y-auto border-l border-orange-200 bg-gradient-to-b from-orange-50/95 via-amber-50/95 to-yellow-50/95 shadow-2xl backdrop-blur-xl transition-transform duration-300 ease-out dark:border-orange-700 dark:from-orange-950/95 dark:via-amber-950/95 dark:to-yellow-950/95 ${cartPanelOpen ? "translate-x-0" : "translate-x-full"}`}>
          <div className="flex items-center justify-between border-b border-orange-200 p-4 dark:border-orange-700">
            <span className="text-sm font-semibold text-orange-800 dark:text-orange-200">Cart &amp; receipt</span>
            <Button type="button" variant="ghost" size="icon" aria-label="Hide cart and receipt" onClick={() => setCartPanelOpen(false)}>
              <PanelRight className="h-4 w-4" />
            </Button>
          </div>
          <div className="min-h-0 shrink-0 border-b border-orange-200 p-3 dark:border-orange-700 sm:p-4">
            <h2 className="font-semibold text-lg mb-2 text-orange-800 dark:text-orange-200">
              Current Order
            </h2>
            <div className="grid grid-cols-2 gap-2 mb-4">
              <div>
                <Label
                  htmlFor="order-type"
                  className="text-sm font-medium text-orange-700 dark:text-orange-300"
                >
                  Order Type
                </Label>
                <Select
                  value={orderType}
                  open={orderTypeSelectOpen}
                  onOpenChange={(open) => {
                    orderTypeSelectOpenRef.current = open;
                    setOrderTypeSelectOpen(open);
                    if (open) keepCartPanelOpen();
                  }}
                  onValueChange={handleOrderTypeChange}
                >
                  <SelectTrigger
                    id="order-type"
                    className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                  >
                    <SelectValue placeholder="Select order type" />
                  </SelectTrigger>
                  <SelectContent className="rounded-2xl border-orange-200 dark:border-orange-700">
                    <SelectItem value="dine-in">Dine In</SelectItem>
                    <SelectItem value="takeout">Takeout</SelectItem>
                    <SelectItem value="delivery">Delivery</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {orderType === "dine-in" ? (
                <div>
                  <Label
                    htmlFor="table-number"
                    className="text-sm font-medium text-orange-700 dark:text-orange-300"
                  >
                    Table Number
                  </Label>
                  <Input
                    id="table-number"
                    placeholder="Enter table #"
                    value={tableNumber}
                    onChange={(e) => setTableNumber(e.target.value)}
                    className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                  />
                </div>
              ) : (
                <div>
                  <Label
                    htmlFor="customer-name"
                    className="text-sm font-medium text-orange-700 dark:text-orange-300"
                  >
                    Customer Name (optional)
                  </Label>
                  <Input
                    id="customer-name"
                    placeholder={
                      customerNameRefused ? "Not provided" : "Enter name"
                    }
                    value={customerName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomerName(val);
                      validateCustomerName(val, customerNameRefused);
                    }}
                    disabled={customerNameRefused}
                    aria-invalid={!!customerNameError}
                    aria-errormessage={
                      customerNameError ? "customer-name-error" : undefined
                    }
                    className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                  />
                  {customerNameError && (
                    <p
                      id="customer-name-error"
                      className="mt-1 text-xs text-red-600"
                    >
                      {customerNameError}
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-2">
                    <Checkbox
                      id="customer-refused"
                      checked={customerNameRefused}
                      onCheckedChange={(checked) => {
                        const isChecked = !!checked;
                        setCustomerNameRefused(isChecked);
                        if (isChecked) {
                          setCustomerName("");
                          setCustomerNameError(null);
                        }
                      }}
                    />
                    <Label
                      htmlFor="customer-refused"
                      className="text-xs text-gray-600 dark:text-gray-400"
                    >
                      Customer refused to provide name
                    </Label>
                  </div>
                </div>
              )}
            </div>
          </div>

          <ScrollArea className="list-scroll-container min-h-0 flex-1 p-4">
            {/* Whole Order Ticket Concession Action */}
            {currentOrder.length > 0 && (
              <div className="mb-3 flex items-center justify-between p-2.5 rounded-2xl bg-orange-100/60 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800 text-xs">
                <div className="flex items-center gap-1.5 min-w-0 pr-2">
                  <Tag className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400 shrink-0" />
                  <span className="truncate text-gray-800 dark:text-gray-200">
                    {orderDiscount ? (
                      <span>
                        Ticket Concession: <strong className="text-orange-700 dark:text-orange-300">
                          {orderDiscount.type === "percent" ? `${orderDiscount.value}%` : `₵${orderDiscount.value}`} off
                        </strong> {orderDiscount.reason ? `(${orderDiscount.reason})` : ""}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Standard ticket pricing</span>
                    )}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDiscountModalState({ isOpen: true, target: "order" })}
                  className="h-7 text-xs px-2.5 rounded-xl border-orange-300 dark:border-orange-700 text-orange-700 dark:text-orange-300 hover:bg-orange-200/50 dark:hover:bg-orange-900/40 shrink-0"
                >
                  {orderDiscount ? "Edit Concession" : "Ticket Concession"}
                </Button>
              </div>
            )}
            {currentOrder.length > 0 ? (
              <div className="space-y-4">
                {currentOrder.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between p-3 bg-white/50 dark:bg-gray-800/50 rounded-2xl border border-orange-200 dark:border-orange-700"
                  >
                    <div className="flex-1">
                      <div className="flex items-center justify-between mb-1">
                        <h3 className="font-semibold text-orange-800 dark:text-orange-200">
                          {item.name}
                        </h3>
                        <div className="text-xs text-gray-500 dark:text-gray-400">
                          {item.orderNumber && (
                            <span className="block">#{item.orderNumber}</span>
                          )}
                          {item.orderId && (
                            <span className="block text-xs">
                              ID: {item.orderId.slice(-8)}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
                        {item.description}
                      </p>
                      <div className="mb-2 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() =>
                            setDiscountModalState({
                              isOpen: true,
                              target: { itemId: item.id, name: item.name, price: item.price },
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium border border-orange-200 dark:border-orange-800 bg-orange-50/60 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 hover:bg-orange-100 transition-colors"
                        >
                          <Tag className="h-3 w-3" />
                          {item.discountPercent && item.discountPercent > 0 ? (
                            <span className="font-semibold text-orange-800 dark:text-orange-200">
                              -{item.discountPercent}% off {item.discountReason ? `(${item.discountReason})` : ""}
                            </span>
                          ) : (
                            <span>+ Add Concession</span>
                          )}
                        </button>
                        {item.discountPercent && item.discountPercent > 0 && (
                          <span className="text-[11px] text-orange-600 dark:text-orange-400 font-mono">
                            Saved ₵{((item.price * (item.discountPercent / 100)) * item.quantity).toFixed(2)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              updateItemQuantity(item.id, item.quantity - 1)
                            }
                            className="h-6 w-6 p-0 rounded-full border-orange-200 dark:border-orange-700 text-orange-700 dark:text-orange-300 hover:bg-orange-50 dark:hover:bg-orange-900/20"
                          >
                            <Minus className="h-3 w-3" />
                          </Button>
                          <span className="text-sm font-medium text-orange-800 dark:text-orange-200 min-w-[20px] text-center">
                            {item.quantity}
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              updateItemQuantity(item.id, item.quantity + 1)
                            }
                            className="h-6 w-6 p-0 rounded-full border-orange-200 dark:border-orange-700 text-orange-700 dark:text-orange-300 hover:bg-orange-50 dark:hover:bg-orange-900/20"
                          >
                            <Plus className="h-3 w-3" />
                          </Button>
                        </div>
                        <div className="text-right">
                          {getItemDiscountPercent(item) > 0 ? (
                            <div>
                              <span className="text-xs text-muted-foreground line-through mr-1 font-mono">
                                ₵{(item.price * item.quantity).toFixed(2)}
                              </span>
                              <span className="text-sm font-bold text-orange-800 dark:text-orange-200 font-mono">
                                ₵{(getDiscountedUnitPrice(item) * item.quantity).toFixed(2)}
                              </span>
                            </div>
                          ) : (
                            <p className="text-sm font-semibold text-orange-800 dark:text-orange-200 font-mono">
                              ₵{(item.price * item.quantity).toFixed(2)}
                            </p>
                          )}
                          <p className="text-xs text-gray-500 dark:text-gray-400 font-mono">
                            ₵{getDiscountedUnitPrice(item).toFixed(2)} each
                          </p>
                        </div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => removeItemFromOrder(item.id)}
                      className="ml-2 h-8 w-8 p-0 rounded-full border-red-200 dark:border-red-700 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/20"
                    >
                      <Trash className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-40">
                <div className="p-4 bg-gradient-to-br from-orange-100 via-amber-100 to-yellow-100 dark:from-orange-900/30 dark:via-amber-900/30 dark:to-yellow-900/30 rounded-full mb-4">
                  <ShoppingCart className="h-8 w-8 text-orange-600 dark:text-orange-400" aria-hidden="true" />
                </div>
                <p className="text-muted-foreground font-medium">
                  No items in order
                </p>
                <p className="text-sm text-muted-foreground">
                  Click on menu items to add them
                </p>
              </div>
            )}
          </ScrollArea>

          {/* Process Payment Section */}
          <div className="p-4 border-t border-orange-200 dark:border-orange-700 bg-gradient-to-r from-orange-50/30 via-amber-50/30 to-yellow-50/30 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20">
            <div className="mb-4">
              <h3 className="font-semibold text-lg mb-3 text-orange-800 dark:text-orange-200">
                Process Payment
              </h3>

              {/* Payment Method Selection */}
              <Card className="bg-white/90 dark:bg-gray-800/90 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-2xl p-4 mb-4 relative overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-r from-orange-50/20 via-amber-50/20 to-yellow-50/20 dark:from-orange-900/10 dark:via-amber-900/10 dark:to-yellow-900/10"></div>
                <div className="relative z-10">
                  <h4 className="font-semibold text-sm mb-3 text-orange-700 dark:text-orange-300">
                    Select Payment Method
                  </h4>

                  <RadioGroup
                    value={paymentMethod}
                    onValueChange={setPaymentMethod}
                    className="space-y-3"
                  >
                    <div className="flex items-center space-x-3 p-3 rounded-2xl bg-gradient-to-r from-orange-50 via-amber-50 to-yellow-50 dark:from-orange-900/30 dark:via-amber-900/30 dark:to-yellow-900/30 border border-orange-200 dark:border-orange-700 hover:bg-orange-100 dark:hover:bg-orange-900/50 transition-colors">
                      <RadioGroupItem
                        value="cash"
                        id="cash"
                        className="border-orange-400 text-orange-600"
                      />
                      <Label
                        htmlFor="cash"
                        className="flex items-center text-orange-700 dark:text-orange-300 cursor-pointer flex-1"
                      >
                        <Banknote className="mr-2 h-4 w-4" />
                        Cash Payment
                      </Label>
                    </div>

                    <div className="flex items-center space-x-3 p-3 rounded-2xl bg-gradient-to-r from-orange-50 via-amber-50 to-yellow-50 dark:from-orange-900/30 dark:via-amber-900/30 dark:to-yellow-900/30 border border-orange-200 dark:border-orange-700 hover:bg-orange-100 dark:hover:bg-orange-900/50 transition-colors">
                      <RadioGroupItem
                        value="card"
                        id="card"
                        className="border-orange-400 text-orange-600"
                      />
                      <Label
                        htmlFor="card"
                        className="flex items-center text-orange-700 dark:text-orange-300 cursor-pointer flex-1"
                      >
                        <CreditCard className="mr-2 h-4 w-4" />
                        Card Payment
                      </Label>
                    </div>

                    <div className="flex flex-col space-y-3 p-3 rounded-2xl bg-gradient-to-r from-orange-50 via-amber-50 to-yellow-50 dark:from-orange-900/30 dark:via-amber-900/30 dark:to-yellow-900/30 border border-orange-200 dark:border-orange-700 hover:bg-orange-100 dark:hover:bg-orange-900/50 transition-colors">
                      <div className="flex items-center space-x-3">
                        <RadioGroupItem
                          value="mobile"
                          id="mobile"
                          className="border-orange-400 text-orange-600"
                        />
                        <Label
                          htmlFor="mobile"
                          className="flex items-center text-orange-700 dark:text-orange-300 cursor-pointer flex-1"
                        >
                          <MobilePhone className="mr-2 h-4 w-4" />
                          Mobile Money
                        </Label>
                      </div>
                    </div>
                  </RadioGroup>
                </div>
              </Card>

              {/* Payment Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Button
                  variant="outline"
                  onClick={() => {
                    setCurrentOrder([]);
                    setOrderDiscount(null);
                    setSessionItemQuantities({});
                    setPaymentMethod("cash");
                    setTableNumber("");
                    setCustomerName("");
                    setCustomerNameRefused(false);
                    setOrderType("dine-in");
                  }}
                  disabled={currentOrder.length === 0}
                  className="rounded-2xl border-orange-200 dark:border-orange-700 hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-700 dark:text-orange-300 bg-transparent h-12 text-base font-medium"
                >
                  <Delete className="mr-2 h-5 w-5" />
                  Cancel Order
                </Button>

                <Button
                  onClick={processPayment}
                  disabled={currentOrder.length === 0}
                  className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-lg relative overflow-hidden h-12 text-base font-medium"
                >
                  <div className="absolute inset-0 bg-gradient-to-r from-orange-400/20 via-amber-400/20 to-yellow-400/20 animate-pulse"></div>
                  <Save className="mr-2 h-5 w-5 relative z-10" />
                  <span className="relative z-10">Complete Payment</span>
                </Button>
              </div>

              {/* Payment Summary */}
              {currentOrder.length > 0 && (
                <div className="mt-4 p-3.5 bg-gradient-to-r from-orange-50 via-amber-50 to-yellow-50 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20 rounded-2xl border border-orange-200 dark:border-orange-700 space-y-1.5 text-xs">
                  <div className="flex justify-between items-center text-gray-600 dark:text-gray-400">
                    <span>Gross Subtotal:</span>
                    <span className="font-mono">₵{calculateGrossSubtotal().toFixed(2)}</span>
                  </div>

                  {calculateTotalDiscount() > 0 && (
                    <div className="flex justify-between items-center text-orange-700 dark:text-orange-300 font-semibold">
                      <span>Total Concessions / Discounts:</span>
                      <span className="font-mono">-₵{calculateTotalDiscount().toFixed(2)}</span>
                    </div>
                  )}

                  <div className="flex justify-between items-center text-gray-700 dark:text-gray-300">
                    <span>Taxable Subtotal:</span>
                    <span className="font-mono">₵{taxableSubtotal.toFixed(2)}</span>
                  </div>

                  {isPosTaxEnabled && posTaxResult.tax > 0 && (
                    <div className="space-y-1 pt-1.5 border-t border-dashed border-orange-200 dark:border-orange-700/60">
                      <div className="flex justify-between items-center text-gray-700 dark:text-gray-300 font-semibold">
                        <span>{STATUTORY_LEVIES_HEADER}</span>
                        <span className="font-mono">₵{posTaxResult.tax.toFixed(2)}</span>
                      </div>
                      {levyRows(posTaxResult.breakdown, appSettings.system.taxConfiguration, taxableSubtotal, "₵").map((levy) => (
                        <div key={levy.key} className="flex justify-between items-center text-[11px] text-gray-500 dark:text-gray-400 pl-2">
                          <span>{levy.label}:</span>
                          <span className="font-mono">{levy.formatted}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex justify-between items-center pt-2 border-t border-orange-200 dark:border-orange-700">
                    <span className="text-sm font-bold text-orange-900 dark:text-orange-100">
                      Total Payable:
                    </span>
                    <span className="text-lg font-bold text-orange-800 dark:text-orange-200 font-mono">
                      ₵{posTaxResult.total.toFixed(2)}
                    </span>
                  </div>

                  <div className="flex justify-between items-center pt-1 text-[11px] text-gray-500 dark:text-gray-400">
                    <span>Payment Method:</span>
                    <span className="font-medium capitalize text-orange-700 dark:text-orange-300">
                      {paymentMethod}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Receipt Preview Section */}
          <div className="p-4 border-t border-orange-200 dark:border-orange-700 bg-gradient-to-r from-orange-50/30 via-amber-50/30 to-yellow-50/30 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20">
            <div className="mb-4">
              <h3 className="font-semibold text-lg mb-3 text-orange-800 dark:text-orange-200">
                Receipt Preview{" "}
                {currentOrder.length > 0
                  ? `(${currentOrder.length} items)`
                  : "(No items)"}
                <span className="text-xs text-gray-500 ml-2">
                  (Logo: {settings?.includeLogo ? "ON" : "OFF"})
                </span>
              </h3>

              {/* Auto-generation notice */}
              {currentOrder.length > 0 && (
                <div className="mb-4 p-3 bg-gradient-to-r from-blue-50 via-cyan-50 to-blue-50 dark:from-blue-900/20 dark:via-cyan-900/20 dark:to-blue-900/20 rounded-2xl border border-blue-200 dark:border-blue-700">
                  <div className="flex items-center">
                    <div className="p-2 bg-blue-100 dark:bg-blue-900/50 rounded-full mr-3">
                      <Save className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-blue-800 dark:text-blue-200">
                        Auto-Generation Enabled
                      </p>
                      <p className="text-xs text-blue-600 dark:text-blue-400">
                        Receipt will be printed when payment is completed
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Receipt Content */}
              <Card className="list-scroll-container receipt-print-area max-h-[28rem] bg-white/90 dark:bg-gray-800/90 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-2xl p-4 mb-4 relative overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-r from-orange-50/20 via-amber-50/20 to-yellow-50/20 dark:from-orange-900/10 dark:via-amber-900/10 dark:to-yellow-900/10"></div>
                <div
                  ref={receiptRef}
                  className="relative z-10 font-mono text-sm"
                >
                  {/* Receipt Header */}
                  <div className="text-center border-b-2 border-orange-300 dark:border-orange-600 pb-3 mb-4">
                    {settings?.includeLogo !== false && (
                      <div className="flex justify-center mb-3">
                        <LogoDisplay size="sm" />
                      </div>
                    )}
                    <h4 className="font-bold text-lg text-orange-800 dark:text-orange-200">
                      <span suppressHydrationWarning>
                        {appSettings.account.restaurantName ||
                          "Kumbisaly Heritage Restaurant"}
                      </span>
                    </h4>
                    <p className="text-xs text-gray-600 dark:text-gray-400">
                      {appSettings.account.address ||
                        "Offinso - Abofour, Ashanti, Ghana."}
                    </p>
                    <p className="text-xs text-gray-600 dark:text-gray-400">
                      Tel: {appSettings.account.phone || "0535975442"}
                    </p>
                    <p className="text-xs text-gray-600 dark:text-gray-400">
                      {appSettings.account.email ||
                        "info.kumbisalyheritagehotel@gmail.com"}
                    </p>
                  </div>

                  {/* Order Info */}
                  <div className="mb-4 space-y-1">
                    <div className="flex justify-between">
                      <span className="font-semibold">Order #:</span>
                      <span>{orderNumber || "N/A"}</span>
                    </div>
                    {orderId && (
                      <div className="flex justify-between">
                        <span className="font-semibold">Order ID:</span>
                        <span>{orderId}</span>
                      </div>
                    )}
                    <PosReceiptDateTimeRows />
                    <div className="flex justify-between">
                      <span className="font-semibold">Type:</span>
                      <span>{orderType.toUpperCase()}</span>
                    </div>
                    {tableNumber && (
                      <div className="flex justify-between">
                        <span className="font-semibold">Table:</span>
                        <span>{tableNumber}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="font-semibold">Account:</span>
                      <span>{user?.name || user?.email || "Unknown account"}</span>
                    </div>
                    {customerName && (
                      <div className="flex justify-between">
                        <span className="font-semibold">Customer:</span>
                        <span>{customerName}</span>
                      </div>
                    )}
                  </div>

                  {/* GRA E-VAT Fiscal Compliance Header */}
                  {isGraEVatFiscal && (
                    <div className="my-2 border-y border-dashed border-gray-400 py-1.5 text-center font-mono text-[11px] text-gray-700 dark:text-gray-300">
                      <div className="font-bold tracking-wider">* GRA E-VAT FISCAL RECEIPT *</div>
                      <div>TIN: {appSettings.system.taxConfiguration?.tin || "C0029384756"}</div>
                      <div>SDC ID: SDC-KMB-{(orderNumber || "000000").replace(/[^0-9A-Z]/gi, "").slice(-6)} | INVOICE: {orderNumber || "N/A"}</div>
                    </div>
                  )}

                  {/* Items */}
                  <div className="border-t border-orange-200 dark:border-orange-600 pt-3 mb-4">
                    <div className="text-center text-xs text-gray-600 dark:text-gray-400 mb-2">
                      ITEM QTY PRICE TOTAL
                    </div>
                    <div className="space-y-1">
                      {currentOrder.length > 0 ? (
                        currentOrder.map((item) => {
                          const pct = getItemDiscountPercent(item);
                          const unitPrice = getDiscountedUnitPrice(item);
                          const lineTotal = unitPrice * item.quantity;
                          return (
                            <div key={item.id} className="space-y-0.5">
                              <div className="flex justify-between text-xs">
                                <span className="flex-1 truncate mr-2">{item.name}</span>
                                <span className="w-8 text-center">{item.quantity}</span>
                                <span className="w-12 text-right">₵{unitPrice.toFixed(2)}</span>
                                <span className="w-16 text-right font-semibold font-mono">₵{lineTotal.toFixed(2)}</span>
                              </div>
                              {pct > 0 && (
                                <div className="flex justify-between text-[10px] text-orange-600 dark:text-orange-400 pl-2 font-mono">
                                  <span>Original ₵{item.price.toFixed(2)} (-{pct}% off)</span>
                                  <span>Save ₵{((item.price - unitPrice) * item.quantity).toFixed(2)}</span>
                                </div>
                              )}
                            </div>
                          );
                        })
                      ) : (
                        <div className="text-center text-xs text-gray-500 dark:text-gray-400 py-4">
                          No items in order
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Totals */}
                  <div className="border-t-2 border-orange-300 dark:border-orange-600 pt-3 space-y-1">
                    <div className="flex justify-between">
                      <span>Gross Subtotal:</span>
                      <span className="font-mono">₵{calculateGrossSubtotal().toFixed(2)}</span>
                    </div>
                    {calculateTotalDiscount() > 0 && (
                      <div className="flex justify-between text-orange-700 dark:text-orange-400 font-medium">
                        <span>Concessions / Discounts:</span>
                        <span className="font-mono">-₵{calculateTotalDiscount().toFixed(2)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>Taxable Subtotal:</span>
                      <span className="font-mono">₵{taxableSubtotal.toFixed(2)}</span>
                    </div>
                    {isPosTaxEnabled && posTaxResult.tax > 0 && (
                      <div className="space-y-0.5 pt-1.5 border-t border-dashed border-orange-200 dark:border-orange-700">
                        <div className="flex justify-between font-semibold text-xs text-orange-950 dark:text-orange-200">
                          <span>{STATUTORY_LEVIES_HEADER}</span>
                          <span className="font-mono">₵{posTaxResult.tax.toFixed(2)}</span>
                        </div>
                        {levyRows(posTaxResult.breakdown, appSettings.system.taxConfiguration, taxableSubtotal, "₵").map((levy) => (
                          <div key={levy.key} className="flex justify-between pl-2 text-[11px] text-gray-600 dark:text-gray-400">
                            <span>{levy.label}:</span>
                            <span className="font-mono">{levy.formatted}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-lg text-orange-700 dark:text-orange-300 border-t border-orange-200 dark:border-orange-600 pt-2">
                      <span>TOTAL:</span>
                      <span className="font-mono">₵{posTaxResult.total.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-xs text-gray-600 dark:text-gray-400 pt-1">
                      <span>Payment:</span>
                      <span className="capitalize">{paymentMethod}</span>
                    </div>
                  </div>

                  {/* GRA E-VAT Verification Footer */}
                  {isGraEVatFiscal && (
                    <div className="mt-3 border-t border-dashed border-gray-300 dark:border-gray-600 pt-2 text-center font-mono text-[9px] text-gray-500">
                      <div className="font-bold text-[10px] text-gray-700 dark:text-gray-300">[ GRA E-VAT VERIFIED FISCAL RECEIPT ]</div>
                      <div className="truncate text-[8px] text-gray-500">
                        https://efiscal.gra.gov.gh/verify?tin={appSettings.system.taxConfiguration?.tin || "C0029384756"}&inv={orderNumber || "ORD-POS"}&tot={posTaxResult.total.toFixed(2)}
                      </div>
                      <div className="mt-1 text-[8px]">Powered by KumbiAPP · Certified Fiscal Channel</div>
                    </div>
                  )}

                  {/* Footer */}
                  <div className="text-center mt-4 pt-3 border-t border-orange-200 dark:border-orange-600">
                    <p className="text-xs text-gray-600 dark:text-gray-400">
                      Thank you for your visit!
                    </p>
                    <p className="text-xs text-gray-600 dark:text-gray-400">
                      Please come again
                    </p>
                  </div>
                </div>
              </Card>


            </div>
          </div>
        </div>
        {/* Ticket & Item Concession Modal */}
        <DiscountModal
          isOpen={discountModalState.isOpen}
          onClose={() => setDiscountModalState((prev) => ({ ...prev, isOpen: false }))}
          targetName={discountModalState.target === "order" ? "Entire Ticket / Order" : discountModalState.target.name}
          originalPrice={discountModalState.target === "order" ? calculateGrossSubtotal() : discountModalState.target.price}
          currentDiscount={
            discountModalState.target === "order"
              ? orderDiscount
              : (() => {
                  const it = currentOrder.find((i) => i.id === (discountModalState.target as { itemId: string }).itemId);
                  if (!it || !it.discountPercent) return null;
                  return {
                    type: "percent" as const,
                    value: it.discountPercent,
                    reason: it.discountReason || "Item concession",
                    approvedBy: it.approvedBy,
                  };
                })()
          }
          currentUserRole={user?.role || "staff"}
          currentUserName={user?.name || user?.email || "Staff"}
          onApply={(discount) => {
            if (discountModalState.target === "order") {
              setOrderDiscount(discount);
            } else {
              const targetId = (discountModalState.target as { itemId: string }).itemId;
              setCurrentOrder((prev) =>
                prev.map((it) =>
                  it.id === targetId
                    ? {
                        ...it,
                        discountPercent: discount ? (discount.type === "percent" ? discount.value : Number(((discount.value / (it.price || 1)) * 100).toFixed(2))) : 0,
                        discountAmount: discount ? (discount.type === "fixed" ? discount.value : (it.price * discount.value) / 100) : 0,
                        discountReason: discount?.reason,
                        approvedBy: discount?.approvedBy,
                        approvalToken: discount?.approvalToken,
                      }
                    : it
                )
              );
            }
          }}
        />
        <Dialog open={shiftSummaryOpen} onOpenChange={setShiftSummaryOpen}>
          <DialogContent className="sm:max-w-md rounded-3xl border-orange-200 dark:border-orange-800">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-orange-900 dark:text-orange-100">
                <Wallet className="h-5 w-5 text-orange-600" />
                Today&apos;s Restaurant Shift Collections
              </DialogTitle>
              <DialogDescription>
                Live collections across restaurant orders today for shift reconciliation.
              </DialogDescription>
            </DialogHeader>
            {shiftSummaryLoading ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Calculating shift collections…
              </p>
            ) : shiftSummary ? (
              <div className="space-y-3 text-sm">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-2xl border border-orange-200 bg-orange-50/70 p-3 dark:border-orange-800 dark:bg-orange-950/30">
                    <p className="text-xs text-muted-foreground">Restaurant Total Today</p>
                    <p className="mt-1 text-lg font-bold font-mono text-orange-900 dark:text-orange-100">
                      ₵{shiftSummary.total.toFixed(2)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{shiftSummary.count} orders</p>
                  </div>
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-800 dark:bg-emerald-950/30">
                    <p className="text-xs text-muted-foreground">My Cashier Total</p>
                    <p className="mt-1 text-lg font-bold font-mono text-emerald-800 dark:text-emerald-200">
                      ₵{shiftSummary.myTotal.toFixed(2)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{shiftSummary.myCount} orders</p>
                  </div>
                </div>
                <div className="space-y-1.5 rounded-2xl border border-border bg-muted/30 p-3 text-xs">
                  <div className="flex justify-between">
                    <span>Cash in Drawer</span>
                    <span className="font-mono font-semibold">₵{shiftSummary.byMethod.cash.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Card Terminal</span>
                    <span className="font-mono font-semibold">₵{shiftSummary.byMethod.card.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Mobile Money</span>
                    <span className="font-mono font-semibold">₵{shiftSummary.byMethod.mobile.toFixed(2)}</span>
                  </div>
                  {shiftSummary.byMethod.other > 0 && (
                    <div className="flex justify-between">
                      <span>Other</span>
                      <span className="font-mono font-semibold">₵{shiftSummary.byMethod.other.toFixed(2)}</span>
                    </div>
                  )}
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <Button variant="outline" size="sm" onClick={() => void loadShiftSummary()} className="rounded-xl">
                    Refresh
                  </Button>
                  <Button asChild size="sm" className="rounded-xl">
                    <Link href="/payments">Open Payments Ledger</Link>
                  </Button>
                </div>
              </div>
            ) : null}
          </DialogContent>
        </Dialog>
        <Dialog open={myTablesOpen} onOpenChange={setMyTablesOpen}>
          <DialogContent className="vertical-scroll-panel sm:max-w-lg rounded-3xl border-orange-200 dark:border-orange-800 max-h-[85dvh]">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-orange-900 dark:text-orange-100">
                <Utensils className="h-5 w-5 text-orange-600" />
                Active Floor &amp; Table Orders
              </DialogTitle>
              <DialogDescription>
                Live kitchen queue status for your active tables and floor service.
              </DialogDescription>
            </DialogHeader>
            {myTablesLoading ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Loading active table orders…
              </p>
            ) : myTablesOrders.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No active orders in kitchen queue right now.
              </p>
            ) : (
              <div className="space-y-2.5 text-sm">
                {myTablesOrders.slice(0, 20).map((ord) => {
                  const isMine = Boolean(user?.id && ord.performedBy?.id === user.id);
                  return (
                    <div
                      key={ord.id}
                      className="flex items-center justify-between gap-2 rounded-2xl border border-orange-200/80 bg-orange-50/50 px-3 py-2 dark:border-orange-800 dark:bg-orange-950/30"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate">
                          {ord.orderNumber}
                          {ord.tableNumber ? ` · Table ${ord.tableNumber}` : ord.orderType ? ` · ${ord.orderType}` : ""}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {isMine ? "My Order" : ord.performedBy?.name || "Floor Staff"} · ₵{Number(ord.total || 0).toFixed(2)}
                        </p>
                      </div>
                      <Badge variant="outline" className="capitalize shrink-0 text-xs">
                        {ord.status.replace("-", " ")}
                      </Badge>
                    </div>
                  );
                })}
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" size="sm" onClick={() => void loadMyTables()} className="rounded-xl">
                    Refresh
                  </Button>
                  <Button asChild size="sm" className="rounded-xl">
                    <Link href="/order-display">Open Live Order Board</Link>
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </main>
      <PaymentCompletionConfirmation
        mounted={paymentConfirmation.mounted}
        visible={paymentConfirmation.visible}
        success={paymentConfirmation.success}
        message={paymentConfirmation.message}
      />
    </div>
  );
}

export default function POSPage() {
  return (
    <RoleGuard section="pos">
      <OrderProvider>
        <POSContent />
      </OrderProvider>
    </RoleGuard>
  );
}
