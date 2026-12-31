import type { MenuItem, OrderItem, SalesData } from "@/lib/types";

export interface CachedAuthUser {
  id: string;
  role: string;
  name: string;
  email: string;
  avatar_url?: string;
  cachedAt: number;
}

export interface QueuedOfflineOrder {
  id: string; // client UUID / idempotency key
  orderNumber: string;
  payload: {
    orderNumber: string;
    total: number;
    tax?: number;
    orderType: string;
    tableNumber?: string;
    customerName?: string;
    paymentMethod: string;
    priority?: string;
    orderDiscount?: {
      type: "percent" | "fixed";
      value: number;
      reason: string;
      approvedBy?: string;
    };
    items: Array<{
      id?: string;
      name: string;
      price: number;
      originalPrice?: number;
      barcode?: string;
      category?: string;
      quantity: number;
      discountPercent?: number;
      discountReason?: string;
      approvedBy?: string;
      notes?: string;
      prepTime?: number;
    }>;
    estimatedTime?: number;
    offlineSync?: boolean;
  };
  createdAt: string;
  status: "pending" | "syncing" | "failed";
  retryCount: number;
  lastError?: string;
}

export interface QueuedOfflineAttendance {
  id: string;
  payload: {
    action: "check_in" | "check_out" | "clock_in" | "clock_out";
    attendanceId?: string;
    latitude?: number | null;
    longitude?: number | null;
    notes?: string;
  };
  createdAt: string;
  status: "pending" | "syncing" | "failed";
  retryCount: number;
  lastError?: string;
}

export interface QueuedOfflineMutation {
  id: string;
  type: string;
  url: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  payload: unknown;
  createdAt: string;
  status: "pending" | "syncing" | "failed";
  retryCount: number;
  lastError?: string;
}

export interface OfflineQueueStats {
  orders: number;
  attendance: number;
  mutations: number;
  total: number;
  isOnline: boolean;
  isSyncing: boolean;
  lastSyncedAt?: string;
}

const STORAGE_KEYS = {
  AUTH_USER: "kumbi_offline_auth_user",
  OFFLINE_SYNC_TOKEN: "kumbi_offline_sync_token",
  MENU_CATALOG: "kumbi_offline_menu_catalog",
  INVENTORY_SNAPSHOT: "kumbi_offline_inventory_snapshot",
  ORDERS_QUEUE: "kumbi_offline_orders_queue",
  ATTENDANCE_QUEUE: "kumbi_offline_attendance_queue",
  MUTATIONS_QUEUE: "kumbi_offline_mutations_queue",
  LAST_SYNC: "kumbi_offline_last_sync",
  RECENT_RECEIPTS: "kumbi_offline_recent_receipts_v1",
  RECEIPT_STATS_SNAPSHOT: "kumbi_offline_receipt_stats_v1",
} as const;

// In-memory fallback if localStorage is disabled or fails
const memoryStore = new Map<string, string>();

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function safeGetItem(key: string): string | null {
  if (!isBrowser()) return memoryStore.get(key) ?? null;
  try {
    return window.localStorage.getItem(key) ?? memoryStore.get(key) ?? null;
  } catch {
    return memoryStore.get(key) ?? null;
  }
}

function safeSetItem(key: string, value: string): void {
  if (!isBrowser()) {
    memoryStore.set(key, value);
    return;
  }
  try {
    window.localStorage.setItem(key, value);
    memoryStore.set(key, value);
  } catch (err) {
    console.warn(`[OfflineStorage] Failed to write to localStorage for key ${key}:`, err);
    memoryStore.set(key, value);
  }
}

function safeRemoveItem(key: string): void {
  if (!isBrowser()) {
    memoryStore.delete(key);
    return;
  }
  try {
    window.localStorage.removeItem(key);
    memoryStore.delete(key);
  } catch {
    memoryStore.delete(key);
  }
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// Global broadcast channel for cross-tab sync
let offlineChannel: BroadcastChannel | null = null;
if (typeof window !== "undefined" && "BroadcastChannel" in window) {
  try {
    offlineChannel = new BroadcastChannel("kumbi-offline-storage");
    offlineChannel.onmessage = (event) => {
      if (event.data?.type === "queue_changed") {
        notifySubscribers();
      }
    };
  } catch {
    offlineChannel = null;
  }
}

type QueueListener = (stats: OfflineQueueStats) => void;
const subscribers = new Set<QueueListener>();

let isCurrentlySyncing = false;

function notifySubscribers(): void {
  const stats = getOfflineQueueStats();
  subscribers.forEach((cb) => {
    try {
      cb(stats);
    } catch (e) {
      console.error("[OfflineStorage] Subscriber notification error:", e);
    }
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("kumbi:offline-queue-changed", { detail: stats })
    );
  }
}

function broadcastQueueChanged(): void {
  notifySubscribers();
  if (offlineChannel) {
    try {
      offlineChannel.postMessage({ type: "queue_changed", timestamp: Date.now() });
    } catch {
      // ignore
    }
  }
}

export function subscribeOfflineQueue(listener: QueueListener): () => void {
  subscribers.add(listener);
  // Send initial stats
  listener(getOfflineQueueStats());
  return () => {
    subscribers.delete(listener);
  };
}

/* =======================================================================
   1. AUTH SESSION CACHE
   ======================================================================= */

export function getOfflineCachedUser(): CachedAuthUser | null {
  const raw = safeGetItem(STORAGE_KEYS.AUTH_USER);
  const cached = parseJson<CachedAuthUser | null>(raw, null);
  if (!cached) return null;

  // Max offline session duration: 72 hours
  const MAX_OFFLINE_SESSION_MS = 72 * 60 * 60 * 1000;
  if (Date.now() - cached.cachedAt > MAX_OFFLINE_SESSION_MS) {
    safeRemoveItem(STORAGE_KEYS.AUTH_USER);
    return null;
  }
  return cached;
}

export function setOfflineCachedUser(
  user: { id: string; role: string; name: string; email: string; avatar_url?: string } | null
): void {
  if (!user) {
    safeRemoveItem(STORAGE_KEYS.AUTH_USER);
    return;
  }
  const cached: CachedAuthUser = {
    ...user,
    cachedAt: Date.now(),
  };
  safeSetItem(STORAGE_KEYS.AUTH_USER, JSON.stringify(cached));
}

export function clearOfflineCachedUser(): void {
  safeRemoveItem(STORAGE_KEYS.AUTH_USER);
  safeRemoveItem(STORAGE_KEYS.OFFLINE_SYNC_TOKEN);
}

export function getOfflineSyncToken(): string | null {
  return safeGetItem(STORAGE_KEYS.OFFLINE_SYNC_TOKEN);
}

export function setOfflineSyncToken(token: string | null): void {
  if (!token) {
    safeRemoveItem(STORAGE_KEYS.OFFLINE_SYNC_TOKEN);
    return;
  }
  safeSetItem(STORAGE_KEYS.OFFLINE_SYNC_TOKEN, token);
}

/* =======================================================================
   2. CATALOG & INVENTORY SNAPSHOTS
   ======================================================================= */

export function getOfflineMenuCatalog(): MenuItem[] {
  const raw = safeGetItem(STORAGE_KEYS.MENU_CATALOG);
  return parseJson<MenuItem[]>(raw, []);
}

export function setOfflineMenuCatalog(items: MenuItem[]): void {
  if (!Array.isArray(items)) return;
  safeSetItem(STORAGE_KEYS.MENU_CATALOG, JSON.stringify(items));
}

export function getOfflineInventory<T = unknown>(): T[] {
  const raw = safeGetItem(STORAGE_KEYS.INVENTORY_SNAPSHOT);
  return parseJson<T[]>(raw, []);
}

export function setOfflineInventory<T = unknown>(items: T[]): void {
  if (!Array.isArray(items)) return;
  safeSetItem(STORAGE_KEYS.INVENTORY_SNAPSHOT, JSON.stringify(items));
}

/* =======================================================================
   3. QUEUED ORDERS (POS CHECKOUT)
   ======================================================================= */

export function getQueuedOrders(): QueuedOfflineOrder[] {
  const raw = safeGetItem(STORAGE_KEYS.ORDERS_QUEUE);
  return parseJson<QueuedOfflineOrder[]>(raw, []);
}

export function enqueueOfflineOrder(order: QueuedOfflineOrder): void {
  const orders = getQueuedOrders();
  // Deduplicate by id or orderNumber
  const existingIdx = orders.findIndex(
    (o) => o.id === order.id || o.orderNumber === order.orderNumber
  );
  if (existingIdx >= 0) {
    orders[existingIdx] = order;
  } else {
    orders.push(order);
  }
  safeSetItem(STORAGE_KEYS.ORDERS_QUEUE, JSON.stringify(orders));
  cacheRecentReceipt(queuedOrderToSalesData(order), false);
  broadcastQueueChanged();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kumbi:receipts-updated"));
  }
}

export function removeQueuedOrder(id: string): void {
  const orders = getQueuedOrders().filter((o) => o.id !== id && o.orderNumber !== id);
  safeSetItem(STORAGE_KEYS.ORDERS_QUEUE, JSON.stringify(orders));
  broadcastQueueChanged();
}

export function updateQueuedOrder(id: string, updates: Partial<QueuedOfflineOrder>): void {
  const orders = getQueuedOrders().map((o) =>
    o.id === id || o.orderNumber === id ? { ...o, ...updates } : o
  );
  safeSetItem(STORAGE_KEYS.ORDERS_QUEUE, JSON.stringify(orders));
  broadcastQueueChanged();
}

/* =======================================================================
   4. QUEUED ATTENDANCE PUNCHES
   ======================================================================= */

export function getQueuedAttendance(): QueuedOfflineAttendance[] {
  const raw = safeGetItem(STORAGE_KEYS.ATTENDANCE_QUEUE);
  return parseJson<QueuedOfflineAttendance[]>(raw, []);
}

export function enqueueOfflineAttendance(attendance: QueuedOfflineAttendance): void {
  const queue = getQueuedAttendance();
  const existingIdx = queue.findIndex((a) => a.id === attendance.id);
  if (existingIdx >= 0) {
    queue[existingIdx] = attendance;
  } else {
    queue.push(attendance);
  }
  safeSetItem(STORAGE_KEYS.ATTENDANCE_QUEUE, JSON.stringify(queue));
  broadcastQueueChanged();
}

export function removeQueuedAttendance(id: string): void {
  const queue = getQueuedAttendance().filter((a) => a.id !== id);
  safeSetItem(STORAGE_KEYS.ATTENDANCE_QUEUE, JSON.stringify(queue));
  broadcastQueueChanged();
}

/* =======================================================================
   5. QUEUED GENERAL MUTATIONS
   ======================================================================= */

export function getQueuedMutations(): QueuedOfflineMutation[] {
  const raw = safeGetItem(STORAGE_KEYS.MUTATIONS_QUEUE);
  return parseJson<QueuedOfflineMutation[]>(raw, []);
}

export function enqueueOfflineMutation(mutation: QueuedOfflineMutation): void {
  const queue = getQueuedMutations();
  const existingIdx = queue.findIndex((m) => m.id === mutation.id);
  if (existingIdx >= 0) {
    queue[existingIdx] = mutation;
  } else {
    queue.push(mutation);
  }
  safeSetItem(STORAGE_KEYS.MUTATIONS_QUEUE, JSON.stringify(queue));
  broadcastQueueChanged();
}

export function removeQueuedMutation(id: string): void {
  const queue = getQueuedMutations().filter((m) => m.id !== id);
  safeSetItem(STORAGE_KEYS.MUTATIONS_QUEUE, JSON.stringify(queue));
  broadcastQueueChanged();
}

/* =======================================================================
   6. QUEUE METRICS & OVERVIEW
   ======================================================================= */

export function getOfflineQueueStats(): OfflineQueueStats {
  const orders = getQueuedOrders();
  const attendance = getQueuedAttendance();
  const mutations = getQueuedMutations();
  const isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  const lastSyncedAt = safeGetItem(STORAGE_KEYS.LAST_SYNC) || undefined;

  return {
    orders: orders.length,
    attendance: attendance.length,
    mutations: mutations.length,
    total: orders.length + attendance.length + mutations.length,
    isOnline,
    isSyncing: isCurrentlySyncing,
    lastSyncedAt,
  };
}

export interface LocalRecentReceiptSummary {
  id: string;
  label: string;
  amount: number;
  source: string;
  date: string;
  isOfflinePending?: boolean;
}

export interface CachedReceiptStatsSnapshot {
  today: number;
  week: number;
  month: number;
  total: number;
  cachedAt: string;
}

export function queuedOrderToSalesData(order: QueuedOfflineOrder): SalesData {
  const payload = order.payload;
  const cachedUser = getOfflineCachedUser();
  const items: OrderItem[] = Array.isArray(payload?.items)
    ? payload.items.map((item, idx) => ({
        id: String(item.id || `offline-item-${idx}`),
        name: String(item.name || `Item ${idx + 1}`),
        description: String(item.name || `Item ${idx + 1}`),
        price: Number(item.originalPrice ?? item.price ?? 0),
        discountPercent:
          Number(item.discountPercent ?? 0) > 0 ? Number(item.discountPercent) : undefined,
        discountReason: item.discountReason,
        approvedBy: item.approvedBy,
        barcode: item.barcode,
        quantity: Number(item.quantity || 1),
        category: (item.category as OrderItem["category"]) || "beverages",
        inStock: true,
        notes: item.notes,
      }))
    : [];

  let computedSubtotal = items.reduce((sum, item) => {
    const pct = Number(item.discountPercent || 0);
    const unit = pct > 0 ? item.price * (1 - pct / 100) : item.price;
    return sum + unit * item.quantity;
  }, 0);

  if (payload?.orderDiscount && Number(payload.orderDiscount.value) > 0) {
    if (payload.orderDiscount.type === "fixed") {
      computedSubtotal = Math.max(0, computedSubtotal - Number(payload.orderDiscount.value));
    } else if (payload.orderDiscount.type === "percent") {
      computedSubtotal = Math.max(
        0,
        computedSubtotal * (1 - Math.min(100, Number(payload.orderDiscount.value)) / 100),
      );
    }
  }

  const total = Number(payload?.total ?? computedSubtotal);
  const tax =
    payload?.tax !== undefined && Number.isFinite(Number(payload.tax))
      ? Number(payload.tax)
      : Math.max(0, total - computedSubtotal);

  return {
    id: order.id,
    orderNumber: order.orderNumber || payload?.orderNumber || order.id,
    orderId: order.id,
    date: order.createdAt || new Date().toISOString(),
    items,
    subtotal: computedSubtotal || total,
    tax,
    total,
    orderType: payload?.orderType || "dine-in",
    tableNumber: payload?.tableNumber || undefined,
    customerName: payload?.customerName || undefined,
    customerRefused: !payload?.customerName,
    paymentMethod: payload?.paymentMethod || "cash",
    source: "restaurant",
    performedBy: cachedUser
      ? {
          id: cachedUser.id,
          name: cachedUser.name,
          email: cachedUser.email,
          role: cachedUser.role,
        }
      : undefined,
  };
}

export function getCachedRecentReceipts(): SalesData[] {
  const raw = safeGetItem(STORAGE_KEYS.RECENT_RECEIPTS);
  return parseJson<SalesData[]>(raw, []);
}

export function cacheRecentReceipt(sale: SalesData, emitEvent = true): void {
  if (!sale || !sale.orderNumber) return;
  const normalizedSource = sale.source || "restaurant";
  const normalizedSale: SalesData = {
    ...sale,
    source: normalizedSource,
    date: sale.date || new Date().toISOString(),
  };

  const existing = getCachedRecentReceipts();
  const key = `${normalizedSource}:${String(normalizedSale.orderNumber).trim().toUpperCase()}`;
  const filtered = existing.filter(
    (r) => `${r.source || "restaurant"}:${String(r.orderNumber || "").trim().toUpperCase()}` !== key,
  );
  const next = [normalizedSale, ...filtered].slice(0, 50);
  safeSetItem(STORAGE_KEYS.RECENT_RECEIPTS, JSON.stringify(next));

  if (emitEvent && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kumbi:receipts-updated"));
  }
}

export function getLocalRecentReceiptSummaries(
  source = "all",
  limit = 8,
): LocalRecentReceiptSummary[] {
  const normalizedSource = source.toLowerCase();
  const summaries: LocalRecentReceiptSummary[] = [];
  const seen = new Set<string>();

  if (normalizedSource === "restaurant" || normalizedSource === "all") {
    for (const queued of getQueuedOrders()) {
      const cleanId = String(queued.orderNumber || queued.id).trim();
      if (!cleanId) continue;
      const key = `restaurant:${cleanId.toUpperCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      summaries.push({
        id: cleanId,
        label: `${cleanId} (offline)`,
        amount: Number(queued.payload?.total || 0),
        source: "restaurant",
        date: queued.createdAt || new Date().toISOString(),
        isOfflinePending: true,
      });
    }
  }

  for (const cached of getCachedRecentReceipts()) {
    const recSource = (cached.source || "restaurant").toLowerCase();
    if (normalizedSource !== "all" && recSource !== normalizedSource) continue;
    const cleanId = String(cached.orderNumber || cached.id).trim();
    if (!cleanId) continue;
    const key = `${recSource}:${cleanId.toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    summaries.push({
      id: cleanId,
      label:
        recSource === "hotel" && cached.customerName
          ? `${cleanId} (${String(cached.customerName).split(" ")[0]})`
          : cleanId,
      amount: Number(cached.total || 0),
      source: recSource,
      date: cached.date || new Date().toISOString(),
      isOfflinePending: false,
    });
  }

  summaries.sort((a, b) => {
    const ta = new Date(a.date).getTime();
    const tb = new Date(b.date).getTime();
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });

  return summaries.slice(0, limit);
}

export function findLocalReceiptByQuery(
  rawQuery: string,
  source = "all",
): SalesData | null {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return null;
  const normalizedSource = source.toLowerCase();

  if (normalizedSource === "restaurant" || normalizedSource === "all") {
    const queuedOrders = getQueuedOrders();
    const exactQueued = queuedOrders.find(
      (o) =>
        o.orderNumber.toLowerCase() === q ||
        o.id.toLowerCase() === q ||
        String(o.payload?.orderNumber || "").toLowerCase() === q,
    );
    if (exactQueued) return queuedOrderToSalesData(exactQueued);

    const partialQueued = queuedOrders.find(
      (o) =>
        o.orderNumber.toLowerCase().includes(q) ||
        String(o.payload?.customerName || "").toLowerCase().includes(q) ||
        String(o.payload?.tableNumber || "").toLowerCase() === q,
    );
    if (partialQueued) return queuedOrderToSalesData(partialQueued);
  }

  const cachedList = getCachedRecentReceipts().filter((r) => {
    const recSource = (r.source || "restaurant").toLowerCase();
    return normalizedSource === "all" || recSource === normalizedSource;
  });

  const exactCached = cachedList.find(
    (r) =>
      String(r.orderNumber || "").toLowerCase() === q ||
      String(r.orderId || "").toLowerCase() === q ||
      String(r.id || "").toLowerCase() === q,
  );
  if (exactCached) return exactCached;

  const partialCached = cachedList.find(
    (r) =>
      String(r.orderNumber || "").toLowerCase().includes(q) ||
      String(r.customerName || "").toLowerCase().includes(q) ||
      String(r.tableNumber || "").toLowerCase() === q,
  );
  return partialCached || null;
}

export function setCachedReceiptStats(stats: {
  today: number;
  week: number;
  month: number;
  total: number;
}): void {
  const snapshot: CachedReceiptStatsSnapshot = {
    today: Number(stats.today || 0),
    week: Number(stats.week || 0),
    month: Number(stats.month || 0),
    total: Number(stats.total || 0),
    cachedAt: new Date().toISOString(),
  };
  safeSetItem(STORAGE_KEYS.RECEIPT_STATS_SNAPSHOT, JSON.stringify(snapshot));
}

export function getCachedReceiptStats(): CachedReceiptStatsSnapshot | null {
  const raw = safeGetItem(STORAGE_KEYS.RECEIPT_STATS_SNAPSHOT);
  return parseJson<CachedReceiptStatsSnapshot | null>(raw, null);
}

export function clearAllQueues(): void {
  safeRemoveItem(STORAGE_KEYS.ORDERS_QUEUE);
  safeRemoveItem(STORAGE_KEYS.ATTENDANCE_QUEUE);
  safeRemoveItem(STORAGE_KEYS.MUTATIONS_QUEUE);
  safeRemoveItem(STORAGE_KEYS.RECENT_RECEIPTS);
  safeRemoveItem(STORAGE_KEYS.RECEIPT_STATS_SNAPSHOT);
  broadcastQueueChanged();
}

/* =======================================================================
   7. BACKGROUND SYNCHRONIZATION ENGINE
   ======================================================================= */

export interface SyncResult {
  syncedOrders: number;
  syncedAttendance: number;
  syncedMutations: number;
  failedCount: number;
  errors: string[];
}

export async function processOfflineQueue(): Promise<SyncResult> {
  if (isCurrentlySyncing) {
    return { syncedOrders: 0, syncedAttendance: 0, syncedMutations: 0, failedCount: 0, errors: ["Sync already in progress"] };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { syncedOrders: 0, syncedAttendance: 0, syncedMutations: 0, failedCount: 0, errors: ["Device is offline"] };
  }

  isCurrentlySyncing = true;
  notifySubscribers();

  const result: SyncResult = {
    syncedOrders: 0,
    syncedAttendance: 0,
    syncedMutations: 0,
    failedCount: 0,
    errors: [],
  };

  try {
    // 1. Process Queued Attendance first so operational POS attendance gates are satisfied before order sync
    const attendanceQueue = getQueuedAttendance();
    for (const att of attendanceQueue) {
      try {
        const action = att.payload.action === "clock_in" ? "check_in" : att.payload.action === "clock_out" ? "check_out" : att.payload.action;
        const res = await fetch("/api/v2/attendance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });

        if (res.ok || res.status === 400 || res.status === 409) {
          // 400 or 409 (e.g. ALREADY_CHECKED_IN / ALREADY_CHECKED_OUT) means already recorded today, safe to remove
          removeQueuedAttendance(att.id);
          result.syncedAttendance++;
        } else {
          result.failedCount++;
        }
      } catch (err: unknown) {
        result.failedCount++;
        result.errors.push(`Attendance sync: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 2. Process Queued Orders
    const orders = getQueuedOrders();
    for (const order of orders) {
      try {
        updateQueuedOrder(order.id, { status: "syncing" });
        const syncToken = getOfflineSyncToken();
        const res = await fetch("/api/orders/complete", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": order.id,
            "X-Offline-Sync": "true",
            ...(syncToken ? { "X-Offline-Sync-Token": syncToken } : {}),
          },
          body: JSON.stringify({
            ...order.payload,
            idempotencyKey: order.id,
            offlineSync: true,
            ...(syncToken ? { offlineSyncToken: syncToken } : {}),
          }),
        });

        if (res.ok) {
          const okData = await res.json().catch(() => null);
          const syncedSale = queuedOrderToSalesData(order);
          if (okData?.orderNumber) {
            syncedSale.orderNumber = String(okData.orderNumber);
          }
          if (okData?.orderId) {
            syncedSale.orderId = String(okData.orderId);
          }
          cacheRecentReceipt(syncedSale, false);
          removeQueuedOrder(order.id);
          result.syncedOrders++;
        } else {
          const errData = await res.json().catch(() => ({}));
          const errMsg = String(errData?.error || "").toLowerCase();
          // If already saved or duplicate, consider it reconciled
          if (
            (res.status === 400 || res.status === 409) &&
            (errMsg.includes("already exists") || errMsg.includes("duplicate") || errMsg.includes("idempotent"))
          ) {
            removeQueuedOrder(order.id);
            result.syncedOrders++;
          } else {
            updateQueuedOrder(order.id, {
              status: res.status === 401 ? "pending" : "failed",
              retryCount: (order.retryCount || 0) + 1,
              lastError:
                res.status === 401
                  ? "Sign in required to sync queued order"
                  : errData?.error || `Server responded with ${res.status}`,
            });
            result.failedCount++;
            result.errors.push(`Order #${order.orderNumber}: ${errData?.error || res.status}`);
          }
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        updateQueuedOrder(order.id, {
          status: "failed",
          retryCount: (order.retryCount || 0) + 1,
          lastError: msg,
        });
        result.failedCount++;
        result.errors.push(`Order #${order.orderNumber}: ${msg}`);
      }
    }

    // 3. Process General Mutations
    const mutations = getQueuedMutations();
    for (const mut of mutations) {
      try {
        const res = await fetch(mut.url, {
          method: mut.method,
          headers: { "Content-Type": "application/json" },
          body: mut.payload ? JSON.stringify(mut.payload) : undefined,
        });

        if (res.ok || res.status === 409) {
          removeQueuedMutation(mut.id);
          result.syncedMutations++;
        } else {
          result.failedCount++;
        }
      } catch (err: unknown) {
        result.failedCount++;
        result.errors.push(`Mutation sync: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 4. Process IndexedDB Offline Queue (payment logs and alerts)
    try {
      const { offlineQueue } = await import("@/lib/services/offline-queue");
      await offlineQueue.processQueue();
    } catch {
      // In-memory or test environment fallback
    }

    safeSetItem(STORAGE_KEYS.LAST_SYNC, new Date().toISOString());

    if (result.syncedOrders > 0 || result.syncedAttendance > 0 || result.syncedMutations > 0) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("kumbi:offline-synced", { detail: result })
        );
        try {
          const { toast } = await import("sonner");
          const totalSynced = result.syncedOrders + result.syncedAttendance + result.syncedMutations;
          toast.success(
            `Back online: ${totalSynced} offline record${totalSynced === 1 ? "" : "s"} synchronized successfully.`
          );
        } catch {
          // Toast optional
        }
      }
    }
  } finally {
    isCurrentlySyncing = false;
    broadcastQueueChanged();
  }

  return result;
}

/* =======================================================================
   8. EVENT LISTENERS INITIALIZATION
   ======================================================================= */

let listenersInitialized = false;
let onlineDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let retryBackoffTimer: ReturnType<typeof setTimeout> | null = null;

export function initOfflineSyncListeners(): void {
  if (typeof window === "undefined" || listenersInitialized) return;
  listenersInitialized = true;

  const triggerAutoSync = (delayMs = 800) => {
    if (onlineDebounceTimer) clearTimeout(onlineDebounceTimer);
    if (retryBackoffTimer) clearTimeout(retryBackoffTimer);

    onlineDebounceTimer = setTimeout(async () => {
      broadcastQueueChanged();
      const stats = getOfflineQueueStats();
      if (!stats.isOnline) return;

      const result = await processOfflineQueue();
      // If any items failed (e.g. network still establishing sockets), schedule a quick retry
      if (result.failedCount > 0 && typeof navigator !== "undefined" && navigator.onLine) {
        retryBackoffTimer = setTimeout(() => {
          void processOfflineQueue();
        }, 3500);
      }
    }, delayMs);
  };

  // Sync automatically when network returns
  window.addEventListener("online", () => {
    broadcastQueueChanged();
    triggerAutoSync(800);
  });

  window.addEventListener("offline", () => {
    if (onlineDebounceTimer) clearTimeout(onlineDebounceTimer);
    if (retryBackoffTimer) clearTimeout(retryBackoffTimer);
    broadcastQueueChanged();
  });

  // Check when tab becomes visible or focused (e.g., returning from sleep/lock screen)
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && navigator.onLine) {
      const stats = getOfflineQueueStats();
      if (stats.total > 0 && !stats.isSyncing) {
        triggerAutoSync(400);
      }
    }
  });

  window.addEventListener("focus", () => {
    if (navigator.onLine) {
      const stats = getOfflineQueueStats();
      if (stats.total > 0 && !stats.isSyncing) {
        triggerAutoSync(400);
      }
    }
  });

  // Periodic background check if items are pending
  setInterval(() => {
    const stats = getOfflineQueueStats();
    if (stats.isOnline && stats.total > 0 && !stats.isSyncing) {
      void processOfflineQueue();
    }
  }, 15000);
}
