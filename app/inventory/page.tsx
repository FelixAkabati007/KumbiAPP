"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { downloadExcelWorkbook } from "@/lib/excel-export";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { UnitSelect } from "@/components/ui/unit-select";
import {
  getInventoryUnitDimension,
  getInventoryUnitLabel,
  getPurchaseToStockQuantity,
  getRecipeDeductionQuantity,
  normalizeCountLabel,
} from "@/lib/inventory-units";
import {
  UtensilsCrossed,
  ArrowLeft,
  Edit,
  Package,
  Plus,
  Save,
  Search,
  Trash,
  AlertTriangle,
  TrendingDown,
  Sparkles,
  Building2,
  Download,
  Printer,
  Loader2,
  CheckCircle2,
  XCircle,
  Eye,
  ImageIcon,
  PackagePlus,
  PackageMinus,
  Check,
  X,
  Clock,
  ShieldCheck,
  Users,
  ChevronDown,
} from "lucide-react";
import {
  filterRecipientsByIssueDepartment,
  type InventoryStaffRecipient,
} from "@/lib/inventory-staff-recipients";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  getInventoryItems,
  createInventoryItem,
  updateInventoryItem,
  deleteInventoryItemDetailed,
  exportInventoryData,
} from "@/lib/data";
import type { InventoryItem } from "@/lib/types";
import { getOfflineInventory, setOfflineInventory } from "@/lib/offline-storage";
import { LogoDisplay } from "@/components/logo-display";
import { PropertyClock } from "@/components/property-clock";
import { playNotificationSound } from "@/lib/notifications";
import { RoleGuard } from "@/components/role-guard";
import { useAuth } from "@/components/auth-provider";
import { getInventoryBaseUnit } from "@/lib/inventory-units";
import { canAccessPageRoute, canTopUpInventory, canReviewInventoryVariance } from "@/lib/roles";
import { useRealtime } from "@/components/realtime-provider";

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}[character] ?? character));

const INVENTORY_PRINT_ROLES = new Set([
  "admin",
  "generalmanager",
  "manager",
  "restaurantmanager",
  "chef",
  "kitchen",
]);

function getEditorComparable(item: InventoryItem | null) {
  if (!item) return "";
  return JSON.stringify(item);
}

interface TopUpReviewItem {
  id: string;
  inventory_item_id: string;
  item_name: string;
  item_sku?: string;
  item_unit: string;
  current_stock: string | number;
  quantity_before: string | number;
  quantity_added: string | number;
  quantity_after: string | number;
  performed_by?: string;
  performed_by_name?: string;
  performed_by_role?: string;
  performed_at: string;
  reason?: string | null;
  purchase_packaging_price_before?: string | number | null;
  purchase_packaging_price_after?: string | number | null;
  evidence_pathname?: string | null;
  status: "pending_review" | "approved" | "disapproved";
  review_notes?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
}

interface VarianceReviewItem {
  id: string;
  inventory_item_id: string;
  item_name: string;
  item_sku?: string;
  item_unit: string;
  current_stock: string | number;
  reported_by?: string;
  reported_by_name: string;
  reported_by_role: string;
  reason: string;
  quantity: string | number;
  explanation: string;
  evidence_pathname?: string | null;
  status: "pending" | "approved" | "rejected";
  created_at: string;
  reviewed_by_name?: string | null;
  reviewer_notes?: string | null;
  reviewed_at?: string | null;
}

function InventoryContent() {
  const { toast } = useToast();
  const { user } = useAuth();
  const canMutateExistingInventory = user?.role === "admin";
  const canCreateInventory =
    user?.role === "admin" || user?.role === "manager" || user?.role === "restaurantManager";
  const canEditTopUpPrice =
    user?.role === "admin" ||
    user?.role === "manager" ||
    user?.role === "restaurantManager" ||
    user?.role === "finance";
  const canDeleteInventory = user?.role === "admin" || user?.role === "manager";
  const canTopUpStock = canTopUpInventory(user?.role);
  const normalizedRole = (user?.role ?? "").toLowerCase().replace(/[ _-]/g, "");
  const canPrintInventory = INVENTORY_PRINT_ROLES.has(normalizedRole);
  const [isPrintingInventory, setIsPrintingInventory] = useState(false);
  const [activeTab, setActiveTab] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [originalEditingItem, setOriginalEditingItem] = useState<InventoryItem | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isSavingItem, setIsSavingItem] = useState(false);
  const [editorErrors, setEditorErrors] = useState<Record<string, string>>({});
  const [isNewItem, setIsNewItem] = useState(false);
  const [useBulkPackaging, setUseBulkPackaging] = useState(false);
  const [useChefConversion, setUseChefConversion] = useState(false);
  const [varianceItem, setVarianceItem] = useState<InventoryItem | null>(null);
  const [varianceReason, setVarianceReason] = useState("expired");
  const [varianceQuantity, setVarianceQuantity] = useState("");
  const [varianceExplanation, setVarianceExplanation] = useState("");
  const [varianceEvidence, setVarianceEvidence] = useState<File | null>(null);
  const [isSubmittingVariance, setIsSubmittingVariance] = useState(false);
  const [issueItem, setIssueItem] = useState<InventoryItem | null>(null);
  const [issueQuantity, setIssueQuantity] = useState("1");
  const [issueUnit, setIssueUnit] = useState("unit");
  const [issueDepartment, setIssueDepartment] = useState("Housekeeping");
  const [issueRecipientName, setIssueRecipientName] = useState("");
  const [issueRecipientUserId, setIssueRecipientUserId] = useState<string | null>(null);
  const [issueStaffList, setIssueStaffList] = useState<InventoryStaffRecipient[]>([]);
  const [loadingIssueStaff, setLoadingIssueStaff] = useState(false);
  const [issueStaffPickerOpen, setIssueStaffPickerOpen] = useState(false);
  const [issueStaffShowAllDepts, setIssueStaffShowAllDepts] = useState(false);
  const [issueRoomNumber, setIssueRoomNumber] = useState("");
  const [issueReason, setIssueReason] = useState("");
  const [isSubmittingIssue, setIsSubmittingIssue] = useState(false);
  const canReviewVariance = canReviewInventoryVariance(user?.role);
  const [pendingVariances, setPendingVariances] = useState<VarianceReviewItem[]>([]);
  const [allVariances, setAllVariances] = useState<VarianceReviewItem[]>([]);
  const [varianceFilterStatus, setVarianceFilterStatus] = useState<"pending" | "all" | "approved" | "rejected">("all");
  const [pendingTopUps, setPendingTopUps] = useState<TopUpReviewItem[]>([]);
  const [allTopUps, setAllTopUps] = useState<TopUpReviewItem[]>([]);
  const [topUpFilterStatus, setTopUpFilterStatus] = useState<"pending" | "all" | "approved">("all");
  const [reviewTab, setReviewTab] = useState<"topups" | "variances">("topups");
  const [selectedTopUp, setSelectedTopUp] = useState<TopUpReviewItem | null>(null);
  const [topUpDisapproveReason, setTopUpDisapproveReason] = useState("");
  const [isProcessingTopUpAction, setIsProcessingTopUpAction] = useState(false);
  const [isReviewDialogOpen, setIsReviewDialogOpen] = useState(false);

  const displayedTopUps = useMemo(() => {
    if (topUpFilterStatus === "pending") return pendingTopUps;
    if (topUpFilterStatus === "approved") return allTopUps.filter((t) => t.status === "approved");
    return allTopUps;
  }, [topUpFilterStatus, pendingTopUps, allTopUps]);

  const displayedVariances = useMemo(() => {
    if (varianceFilterStatus === "pending") return pendingVariances;
    if (varianceFilterStatus === "approved") return allVariances.filter((v) => v.status === "approved");
    if (varianceFilterStatus === "rejected") return allVariances.filter((v) => v.status === "rejected");
    return allVariances;
  }, [varianceFilterStatus, pendingVariances, allVariances]);

  const pendingTopUpsByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of pendingTopUps) {
      if (t.inventory_item_id) {
        map.set(t.inventory_item_id, (map.get(t.inventory_item_id) || 0) + 1);
      }
    }
    return map;
  }, [pendingTopUps]);

  const allTopUpsByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of allTopUps) {
      if (t.inventory_item_id) {
        map.set(t.inventory_item_id, (map.get(t.inventory_item_id) || 0) + 1);
      }
    }
    return map;
  }, [allTopUps]);

  const pendingVariancesByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of pendingVariances) {
      if (v.inventory_item_id) {
        map.set(v.inventory_item_id, (map.get(v.inventory_item_id) || 0) + 1);
      }
    }
    return map;
  }, [pendingVariances]);

  const allVariancesByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of allVariances) {
      if (v.inventory_item_id) {
        map.set(v.inventory_item_id, (map.get(v.inventory_item_id) || 0) + 1);
      }
    }
    return map;
  }, [allVariances]);

  const [selectedVariance, setSelectedVariance] = useState<VarianceReviewItem | null>(null);
  const [varianceReviewNotes, setVarianceReviewNotes] = useState("");
  const [isProcessingVarianceAction, setIsProcessingVarianceAction] = useState(false);
  const [topUpItem, setTopUpItem] = useState<InventoryItem | null>(null);
  const [topUpQuantity, setTopUpQuantity] = useState("");
  const [topUpPurchaseUnit, setTopUpPurchaseUnit] = useState("");
  const [topUpReason, setTopUpReason] = useState("");
  const [topUpPurchasePackagingPrice, setTopUpPurchasePackagingPrice] = useState("");
  const [topUpEvidence, setTopUpEvidence] = useState<File | null>(null);
  const [topUpEvidencePreview, setTopUpEvidencePreview] = useState<string | null>(null);
  const [isSubmittingTopUp, setIsSubmittingTopUp] = useState(false);
  const [topUpHistoryItem, setTopUpHistoryItem] = useState<InventoryItem | null>(null);
  const [topUpHistory, setTopUpHistory] = useState<Array<{
    id: string;
    quantity_before: string | number;
    quantity_added: string | number;
    quantity_after: string | number;
    performed_at: string;
    performed_by?: string | null;
    performed_by_name?: string | null;
    performed_by_role?: string | null;
    reason?: string | null;
    correlation_id?: string | null;
    idempotency_key?: string | null;
    purchase_packaging_price_before?: string | number | null;
    purchase_packaging_price_after?: string | number | null;
    evidence_pathname?: string | null;
    status?: string | null;
    reviewed_by_name?: string | null;
    review_notes?: string | null;
  }>>([]);
  const [isLoadingTopUpHistory, setIsLoadingTopUpHistory] = useState(false);
  const [historyEvidenceModalUrl, setHistoryEvidenceModalUrl] = useState<string | null>(null);
  const summary = useMemo(() => {
    const categories: Record<string, number> = {};
    for (const item of items) categories[item.category] = (categories[item.category] ?? 0) + 1;
    return {
      totalItems: items.length,
      lowStockItems: items.filter((item) => Number.parseFloat(item.quantity) <= Number.parseFloat(item.reorderLevel)).length,
      totalValue: items.reduce((total, item) => total + Number.parseFloat(item.cost || "0"), 0),
      categories,
    };
  }, [items]);
  const [hotelActivityCount, setHotelActivityCount] = useState(0);
  const [restockLogs, setRestockLogs] = useState<Array<{ id: string; details: { actor?: { email?: string; role?: string }; item?: { name?: string; category?: string }; quantityBefore?: number; quantityAdded?: number; quantityAfter?: number; unit?: string; supplier?: string; staffId?: string; staffRole?: string; reason?: string | null; correlationId?: string; idempotencyKey?: string }; created_at: string }>>([]);
  const [nameSuggestions, setNameSuggestions] = useState<InventoryItem[]>([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [inventoryLoadError, setInventoryLoadError] = useState<string | null>(null);
  const [isLoadingInventory, setIsLoadingInventory] = useState(true);

  useEffect(() => {
    fetch("/api/inventory/restocks")
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (!data?.logs) return;
        setRestockLogs(data.logs.map((event: { id: string; inventory_item_id: string; quantity_before: number; quantity_added: number; quantity_after: number; user_id?: string; staff_name?: string; staff_role?: string; created_at: string; name?: string; category?: string; unit?: string; supplier?: string; reason?: string | null; correlation_id?: string; idempotency_key?: string; }) => ({
          id: event.id,
          created_at: event.created_at,
          details: {
            actor: { email: event.staff_name, role: event.staff_role },
            item: { name: event.name, category: event.category },
            quantityBefore: event.quantity_before,
            quantityAdded: event.quantity_added,
            quantityAfter: event.quantity_after,
            unit: event.unit,
            supplier: event.supplier,
            staffId: event.user_id,
            staffRole: event.staff_role,
            reason: event.reason,
            correlationId: event.correlation_id,
            idempotencyKey: event.idempotency_key,
          },
        })));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const query = editingItem?.name.trim() ?? "";
    if (!isDialogOpen || !isNewItem || query.length < 2) {
      setNameSuggestions([]);
      setIsLoadingSuggestions(false);
      return;
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setIsLoadingSuggestions(true);
      try {
        const response = await fetch(`/api/inventory/suggestions?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        const data = response.ok ? await response.json() : { suggestions: [] };
        setNameSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
      } catch (error) {
        if ((error as Error).name !== "AbortError") setNameSuggestions([]);
      } finally {
        setIsLoadingSuggestions(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [editingItem?.name, isDialogOpen, isNewItem]);

  const loadInventory = useCallback(async () => {
    setIsLoadingInventory(true);
    setInventoryLoadError(null);
    try {
      const response = await fetch("/api/inventory", { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(payload)) {
        throw new Error(payload?.error || "Inventory could not be loaded.");
      }
      setItems(payload);
      setOfflineInventory(payload);
    } catch (error) {
      const cached = getOfflineInventory<InventoryItem>();
      if (Array.isArray(cached) && cached.length > 0) {
        setItems(cached);
        setInventoryLoadError(null);
      } else {
        setInventoryLoadError(error instanceof Error ? error.message : "Inventory could not be loaded.");
      }
    } finally {
      setIsLoadingInventory(false);
    }
  }, []);

  // Load inventory items on component mount
  useEffect(() => {
    void loadInventory();
    fetch("/api/hotel-activity?limit=100")
      .then((response) => response.ok ? response.json() : [])
      .then((events) => setHotelActivityCount(Array.isArray(events) ? events.length : 0))
      .catch(() => setHotelActivityCount(0));
  }, []);

  const loadPendingVariances = useCallback(async () => {
    if (!canReviewVariance) return;
    try {
      const res = await fetch("/api/inventory/variance?status=all");
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.variances)
        ? (data.variances as VarianceReviewItem[])
        : [];
      setAllVariances(list);
      const pending = list.filter((v) => v.status === "pending");
      setPendingVariances(pending);
    } catch {
      // offline or silent fail
    }
  }, [canReviewVariance]);

  const loadPendingTopUps = useCallback(async () => {
    if (!canReviewVariance) return;
    try {
      const res = await fetch("/api/inventory/top-up/review?status=all");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.topUps)) {
        setAllTopUps(data.topUps);
        const pending = (data.topUps as TopUpReviewItem[]).filter((t) => t.status === "pending_review");
        setPendingTopUps(pending);
      }
    } catch {
      // offline or silent fail
    }
  }, [canReviewVariance]);

  useEffect(() => {
    if (canReviewVariance) {
      void loadPendingVariances();
      void loadPendingTopUps();
    }
  }, [canReviewVariance, loadPendingVariances, loadPendingTopUps]);

  const { lastEvent } = useRealtime();
  useEffect(() => {
    if (lastEvent?.topic === "inventory.updated" || lastEvent?.topic === "notifications.updated") {
      void loadInventory();
      if (canReviewVariance) {
        void loadPendingVariances();
        void loadPendingTopUps();
      }
    }
  }, [lastEvent, loadInventory, canReviewVariance, loadPendingVariances, loadPendingTopUps]);

  const handleVarianceAction = async (
    action: "approve" | "reject",
    targetVariance?: VarianceReviewItem,
    customNotes?: string
  ) => {
    const varianceToProcess = targetVariance ?? selectedVariance;
    if (!varianceToProcess) return;
    setIsProcessingVarianceAction(true);
    try {
      const notes = (customNotes ?? varianceReviewNotes).trim();
      const response = await fetch(`/api/inventory/variance/${varianceToProcess.id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, notes }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Failed to ${action} stock issue`);
      toast({
        title: action === "approve" ? "Stock Issue Approved" : "Stock Issue Rejected",
        description: action === "approve"
          ? `Approved write-off of ${varianceToProcess.quantity} ${varianceToProcess.item_unit} for ${varianceToProcess.item_name}.`
          : `Rejected stock issue report for ${varianceToProcess.item_name}.`,
      });
      setSelectedVariance(null);
      setVarianceReviewNotes("");
      await Promise.all([loadInventory(), loadPendingVariances()]);
    } catch (error) {
      toast({
        title: "Action failed",
        description: error instanceof Error ? error.message : "Unable to process request",
        variant: "destructive",
      });
    } finally {
      setIsProcessingVarianceAction(false);
    }
  };

  const handleTopUpReviewAction = async (topUpId: string, action: "approve" | "disapprove", reason?: string) => {
    setIsProcessingTopUpAction(true);
    try {
      const response = await fetch(`/api/inventory/top-up/${topUpId}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, notes: (reason ?? topUpDisapproveReason).trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Failed to ${action} stock top-up`);
      toast({
        title: action === "approve" ? "Stock Top-Up Approved" : "Stock Top-Up Disapproved & Reverted",
        description: action === "approve"
          ? "Stock top-up verified and approved successfully."
          : "Stock top-up was disapproved and quantities/prices have been automatically rolled back.",
      });
      setSelectedTopUp(null);
      setTopUpDisapproveReason("");
      await Promise.all([loadInventory(), loadPendingTopUps()]);
    } catch (error) {
      toast({
        title: "Action failed",
        description: error instanceof Error ? error.message : "Unable to process request",
        variant: "destructive",
      });
    } finally {
      setIsProcessingTopUpAction(false);
    }
  };

  const getStockGroupLabel = (category: string | undefined, name: string | undefined) => {
    const value = `${category ?? ""} ${name ?? ""}`.toLowerCase();
    if (/(beverage|drink|beer|wine|spirit|juice|soda|coffee|tea|ice|syrup|mixer)/.test(value)) return "3. Beverage Stock (Bar & Restaurant)";
    if (/(supply|disposable|napkin|menu|soap|sanit|foil|parchment|cling|container|dish|cleaner)/.test(value)) return "4. Restaurant Non-Food & Operations";
    return "2. Restaurant Food Stock";
  };
  const getStockGroup = (item: InventoryItem) => getStockGroupLabel(item.category, item.name);

  const isLowStock = (item: InventoryItem) => {
    return Number.parseFloat(item.quantity) <= Number.parseFloat(item.reorderLevel);
  };

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return items.filter((item) => {
      const matchesQuery = !query || [item.name, item.sku, item.category].some((value) =>
        value.toLowerCase().includes(query)
      );
      const quantity = Number.parseFloat(item.quantity);
      const matchesTab = activeTab === "all"
        || (activeTab === "low_stock" && isLowStock(item))
        || (activeTab === "active" && quantity > 0)
        || (activeTab === "inactive" && quantity <= 0)
        || (activeTab !== "low_stock" && activeTab !== "active" && activeTab !== "inactive" && item.category === activeTab);

      return matchesQuery && matchesTab;
    });
  }, [activeTab, items, searchQuery]);

  const groupedInventoryItems = useMemo(
    () => [...filteredItems].sort((a, b) => getStockGroup(a).localeCompare(getStockGroup(b)) || a.name.localeCompare(b.name)),
    [filteredItems]
  );

  const selectedCategory = ["ingredient", "beverage", "supply"].includes(activeTab) ? activeTab : null;
  const selectedCategoryItems = selectedCategory ? filteredItems : [];
  const selectedCategoryLabel = selectedCategory === "ingredient" ? "Ingredients" : selectedCategory === "beverage" ? "Beverages" : "Supplies";

  const handlePrintInventory = () => {
    if (!canPrintInventory || isPrintingInventory) return;

    const printWindow = window.open("", "inventory-print", "width=480,height=760");
    if (!printWindow) {
      toast({ title: "Print dialog blocked", description: "Allow pop-ups for KumbiAPP and try again.", variant: "destructive" });
      return;
    }

    const lowStockItems = items.filter(isLowStock);
    const restockedItems = restockLogs
      .filter((log) => Number(log.details.quantityAdded ?? 0) > 0)
      .slice(0, 20);
    const restockedNames = new Set(restockedItems.map((log) => log.details.item?.name?.toLowerCase()));
    const lines = [
      ...lowStockItems
        .filter((item) => !restockedNames.has(item.name.toLowerCase()))
        .map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>RESTOCK</td><td>${Number(item.quantity) || 0} ${escapeHtml(item.unit || "units")}</td></tr>`),
      ...restockedItems.map((log) => `<tr><td>${escapeHtml(log.details.item?.name || "Inventory item")}</td><td>RESTOCKED +${Number(log.details.quantityAdded) || 0}</td><td>${Number(log.details.quantityAfter) || 0} ${escapeHtml(log.details.unit || "units")}</td></tr>`),
    ].join("");
    const generatedAt = new Date().toLocaleString();

    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><title>Inventory Restock List</title><style>
      @page { size: 80mm auto; margin: 4mm; }
      * { box-sizing: border-box; } body { margin: 0; color: #111; font: 12px/1.4 Arial, sans-serif; }
      h1 { margin: 0 0 4px; font-size: 16px; text-align: center; } p { margin: 2px 0 10px; text-align: center; }
      table { width: 100%; border-collapse: collapse; } th, td { padding: 4px 0; text-align: left; vertical-align: top; border-bottom: 1px dashed #777; }
      th { font-size: 10px; text-transform: uppercase; } th:last-child, td:last-child { text-align: right; }
      .empty { padding: 18px 0; text-align: center; } .footer { margin-top: 10px; text-align: center; font-size: 10px; }
    </style></head><body><h1>Inventory Restock List</h1><p>${escapeHtml(generatedAt)}</p>${lines ? `<table><thead><tr><th>Item</th><th>Status</th><th>Units left</th></tr></thead><tbody>${lines}</tbody></table>` : '<div class="empty">No low-stock or recently restocked items.</div>'}<div class="footer">Kumbisaly Heritage Hotel And Restaurant</div></body></html>`);
    printWindow.document.close();
    printWindow.focus();
    window.setTimeout(() => {
      printWindow.print();
      printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
    }, 150);
    toast({ title: "Print dialog ready", description: `${lowStockItems.length + restockedItems.length} inventory records prepared.` });
  };

  const handleAddItem = () => {
    const draft: InventoryItem = {
      id: "",
      name: "",
      sku: "",
      category: "ingredient",
      quantity: "0",
      unit: "unit",
      containerUnit: "",
      quantityPerContainer: "1",
      containerCount: "0",
      costPerContainer: "0",
      costPerItem: "0",
      reorderLevel: "5",
      cost: "0",
      supplier: "",
      baseUnit: getInventoryBaseUnit("unit") || undefined,
      recipeUnit: "unit",
      conversionRatio: "1",
      chefYieldPerStockUnit: "",
      conversionType: "standard",
      densityGPerMl: "",
      lastUpdated: new Date().toISOString(),
    };
    setEditingItem(draft);
    setOriginalEditingItem(draft);
    setEditorErrors({});
    setIsNewItem(true);
    setUseBulkPackaging(false);
    setUseChefConversion(false);
    setIsDialogOpen(true);
  };

  const handleEditItem = (item: InventoryItem) => {
    try {
      if (!item || !item.id) {
        throw new Error("Invalid item data");
      }

      // Create a clean copy with defaults to ensure data integrity
      const itemToEdit: InventoryItem = {
        id: item.id,
        name: item.name || "",
        sku: item.sku || "",
        category: item.category || "ingredient",
        quantity: item.quantity?.toString() || "0",
        unit: item.unit || "units",
        containerUnit: item.containerUnit || "",
        quantityPerContainer: item.quantityPerContainer?.toString() || "1",
        containerCount: item.containerCount?.toString() || "0",
        costPerContainer: item.costPerContainer?.toString() || "0",
        costPerItem: item.costPerItem?.toString() || "0",
        reorderLevel: item.reorderLevel?.toString() || "0",
        cost: item.cost?.toString() || "0",
        supplier: item.supplier || "",
        baseUnit: item.baseUnit || getInventoryBaseUnit(item.unit) || undefined,
        recipeUnit: item.recipeUnit || getInventoryBaseUnit(item.unit) || item.unit,
        conversionRatio: item.conversionRatio?.toString() || "1",
        chefYieldPerStockUnit: item.chefYieldPerStockUnit?.toString() || "",
        conversionType: item.conversionType || "standard",
        densityGPerMl: item.densityGPerMl?.toString() || "",
        lastUpdated: item.lastUpdated || new Date().toISOString(),
      };

      setEditingItem(itemToEdit);
      setOriginalEditingItem(itemToEdit);
      setEditorErrors({});
      setIsNewItem(false);
      const normalizedUnit = normalizeCountLabel(item.unit) || (item.unit || "").toLowerCase();
      const normalizedContainer = normalizeCountLabel(item.containerUnit) || (item.containerUnit || "").toLowerCase();
      const hasConversion = Boolean(
        (item.chefYieldPerStockUnit && Number(item.chefYieldPerStockUnit) > 0) ||
        (item.densityGPerMl && Number(item.densityGPerMl) > 0)
      );
      setUseChefConversion(hasConversion);
      setIsDialogOpen(true);
    } catch (error) {
      console.error("Failed to prepare item for editing:", error);
      toast({
        title: "Error",
        description: "Failed to load item details. Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleDeleteItem = async (id: string) => {
    if (!confirm("Are you sure you want to delete this item?")) return;

    let result = await deleteInventoryItemDetailed(id);

    if (!result.ok && result.status === 409 && result.code === "LINKED_TO_MENU") {
      const linkedNames = (result.linkedMenuItems ?? []).map((m) => m.name).join(", ");
      const confirmUnlink = confirm(
        `This inventory item is currently linked to menu item(s): ${linkedNames || "active menu items"}.\n\nDo you want to unlink it from those menu items and delete it permanently?`,
      );
      if (!confirmUnlink) return;
      result = await deleteInventoryItemDetailed(id, { force: true });
    }

    if (result.ok) {
      setItems((prev) => {
        const next = prev.filter((item) => item.id !== id);
        setOfflineInventory(next);
        return next;
      });
      toast({
        title: "Item Deleted",
        description: result.unlinkedMenuCount
          ? `Inventory item removed and unlinked from ${result.unlinkedMenuCount} menu item(s).`
          : "Inventory item has been removed.",
      });
    } else {
      toast({
        title: "Unable to Delete Item",
        description: result.error || "Failed to delete item.",
        variant: "destructive",
      });
    }
  };

  // Maps a save failure to a clear reason plus a concrete next step, since
  // the API returns a specific cause (validation, auth, not found, server).
  const describeSaveError = (error: unknown): { reason: string; solution: string } => {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Could not reach the server")) {
      return {
        reason: "The request never reached the server.",
        solution: "Check your internet connection and try saving again.",
      };
    }
    if (/^Unauthorized$/i.test(message)) {
      return {
        reason: "Your session has expired.",
        solution: "Sign in again, then retry saving this item.",
      };
    }
    if (/^Forbidden/i.test(message)) {
      return {
        reason: "Your account role does not have permission to change inventory.",
        solution: "Ask an admin to make this change, or request access.",
      };
    }
    if (/not found/i.test(message)) {
      return {
        reason: "This item no longer exists — it may have been deleted elsewhere.",
        solution: "Close this dialog and refresh the inventory list.",
      };
    }
    if (/status 5\d\d/.test(message) || /Failed to (upsert|update) inventory/i.test(message)) {
      return {
        reason: "The server ran into an unexpected problem saving this item.",
        solution: "Wait a moment and try again. If it keeps happening, contact support.",
      };
    }
    // Validation errors (invalid unit, non-numeric field, missing name, etc.)
    // already come through as a specific, human-readable message from the API.
    return {
      reason: message,
      solution: "Correct the highlighted value and try saving again.",
    };
  };

  const handleEditorOpenChange = (open: boolean) => {
    if (!open && !isSavingItem && getEditorComparable(editingItem) !== getEditorComparable(originalEditingItem)) {
      if (!window.confirm("Discard your unsaved inventory changes?")) return;
    }
    setIsDialogOpen(open);
    if (!open) {
      setEditingItem(null);
      setOriginalEditingItem(null);
      setEditorErrors({});
      setUseBulkPackaging(false);
    }
  };

  const handleSaveItem = async () => {
    if (!editingItem) return;
    const nextErrors: Record<string, string> = {};
    const quantity = Number(editingItem.quantity);
    const cost = Number(editingItem.cost);
    const reorderLevel = Number(editingItem.reorderLevel);
    const quantityPerContainer = Number(editingItem.quantityPerContainer || 0);
    const containerCount = Number(editingItem.containerCount || 0);
    const costPerContainer = Number(editingItem.costPerContainer || 0);
    const conversionRatio = Number(editingItem.conversionRatio || 0);
    const chefYieldPerStockUnit = editingItem.chefYieldPerStockUnit === "" ? null : Number(editingItem.chefYieldPerStockUnit || 0);
    if (!editingItem.name.trim()) nextErrors.name = "Name is required.";
    if (!editingItem.sku.trim()) nextErrors.sku = "SKU is required.";
    if (!Number.isFinite(quantity) || quantity < 0) nextErrors.quantity = "Enter a quantity of 0 or greater.";
    if (!Number.isFinite(cost) || cost < 0) nextErrors.cost = "Enter a cost of 0 or greater.";
    if (!Number.isFinite(reorderLevel) || reorderLevel < 0) nextErrors.reorderLevel = "Enter a reorder level of 0 or greater.";
    if (useBulkPackaging) {
      if (editingItem.containerUnit && (!Number.isFinite(quantityPerContainer) || quantityPerContainer <= 0)) nextErrors.quantityPerContainer = "Items per container must be greater than zero.";
      if (!Number.isFinite(containerCount) || containerCount < 0) nextErrors.containerCount = "Container count must be 0 or greater.";
      if (!Number.isFinite(costPerContainer) || costPerContainer < 0) nextErrors.costPerContainer = "Cost per container must be 0 or greater.";
    }
    const effectiveChefConversion = useChefConversion;
    if (effectiveChefConversion) {
      const densityRaw = editingItem.densityGPerMl;
      if (densityRaw !== undefined && densityRaw !== "" && (!Number.isFinite(Number(densityRaw)) || Number(densityRaw) <= 0)) {
        nextErrors.densityGPerMl = "Density must be greater than zero (e.g. 0.92 for oil, 1.42 for honey).";
      }
      if (chefYieldPerStockUnit !== null && (!Number.isFinite(chefYieldPerStockUnit) || chefYieldPerStockUnit <= 0)) {
        nextErrors.chefYieldPerStockUnit = `Portions per ${editingItem.unit || "unit"} must be greater than zero.`;
      }
    }
    setEditorErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      toast({ title: "Check the highlighted fields", description: "Correct the inventory details before saving.", variant: "destructive" });
      return;
    }


    const effectiveContainerCount = useBulkPackaging ? Number(editingItem.containerCount || 0) : Number(editingItem.quantity || 0);
    const effectiveQuantityPerContainer = useBulkPackaging ? Number(editingItem.quantityPerContainer || 0) : 1;
    const packagingCalculatedQuantity =
      useBulkPackaging && effectiveContainerCount > 0 && effectiveQuantityPerContainer > 0
        ? effectiveContainerCount * effectiveQuantityPerContainer
        : 0;
    const packagingChanged =
      !originalEditingItem ||
      String(editingItem.containerCount ?? "") !== String(originalEditingItem.containerCount ?? "") ||
      String(editingItem.quantityPerContainer ?? "") !== String(originalEditingItem.quantityPerContainer ?? "") ||
      String(editingItem.costPerContainer ?? "") !== String(originalEditingItem.costPerContainer ?? "");
    const quantityChanged =
      Boolean(originalEditingItem) &&
      String(editingItem.quantity ?? "") !== String(originalEditingItem?.quantity ?? "");
    const costChanged =
      Boolean(originalEditingItem) &&
      String(editingItem.cost ?? "") !== String(originalEditingItem?.cost ?? "");

    const finalQuantity =
      useBulkPackaging && packagingCalculatedQuantity > 0 && (packagingChanged || !quantityChanged)
        ? packagingCalculatedQuantity
        : quantity > 0
          ? quantity
          : packagingCalculatedQuantity > 0
            ? packagingCalculatedQuantity
            : 0;

    const packagingCalculatedCost =
      useBulkPackaging && costPerContainer > 0 && effectiveContainerCount > 0
        ? costPerContainer * effectiveContainerCount
        : 0;
    const finalCost =
      useBulkPackaging && packagingCalculatedCost > 0 && (packagingChanged || !costChanged)
        ? packagingCalculatedCost
        : cost > 0
          ? cost
          : packagingCalculatedCost > 0
            ? packagingCalculatedCost
            : 0;

    const finalContainerUnit = useBulkPackaging ? (editingItem.containerUnit || "") : "";
    const finalQuantityPerContainer = useBulkPackaging ? (editingItem.quantityPerContainer || "1") : "1";
    const finalContainerCount = useBulkPackaging ? (editingItem.containerCount || "0") : finalQuantity.toString();
    const finalCostPerContainer = useBulkPackaging ? (editingItem.costPerContainer || "0") : (editingItem.costPerItem || "0");
    const finalCostPerItem =
      useBulkPackaging && costPerContainer > 0 && effectiveQuantityPerContainer > 0
        ? (costPerContainer / effectiveQuantityPerContainer).toFixed(4)
        : finalQuantity > 0
          ? (finalCost / finalQuantity).toFixed(4)
          : (editingItem.costPerItem || "0");

    const finalRecipeUnit = effectiveChefConversion
      ? (editingItem.recipeUnit || editingItem.unit || "units")
      : (editingItem.unit || "units");
    const finalConversionRatio = effectiveChefConversion
      ? (editingItem.conversionRatio || "1")
      : "1";
    const finalChefYield = effectiveChefConversion
      ? (editingItem.chefYieldPerStockUnit || "")
      : "";
    const finalConversionType = effectiveChefConversion
      ? (editingItem.conversionType || "standard")
      : "standard";
    const finalDensity = effectiveChefConversion && editingItem.densityGPerMl ? editingItem.densityGPerMl : undefined;
    const finalBaseUnit = getInventoryBaseUnit(editingItem.unit) || undefined;

    setIsSavingItem(true);
    try {
      if (isNewItem) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { id, ...newItemData } = editingItem;
        const itemToCreate = {
          ...newItemData,
          name: editingItem.name.trim(),
          sku: editingItem.sku.trim(),
          containerUnit: finalContainerUnit,
          quantityPerContainer: finalQuantityPerContainer,
          containerCount: finalContainerCount,
          costPerContainer: finalCostPerContainer,
          costPerItem: finalCostPerItem,
          quantity: finalQuantity.toString(),
          cost: finalCost.toString(),
          unit: editingItem.unit || "units",
          reorderLevel: reorderLevel.toString(),
          recipeUnit: finalRecipeUnit,
          conversionRatio: finalConversionRatio,
          chefYieldPerStockUnit: finalChefYield,
          conversionType: finalConversionType,
          densityGPerMl: finalDensity,
          baseUnit: finalBaseUnit,
          lastUpdated: new Date().toISOString(),
        };
        const savedItem = await createInventoryItem(itemToCreate);
        setItems([...items, savedItem]);
        toast({
          title: "Item Added",
          description: `${savedItem.name} has been added to inventory`,
        });
        setIsDialogOpen(false);
      } else {
        const updatedItem = {
          ...editingItem,
          containerUnit: finalContainerUnit,
          quantityPerContainer: finalQuantityPerContainer,
          containerCount: finalContainerCount,
          costPerContainer: finalCostPerContainer,
          costPerItem: finalCostPerItem,
          quantity: finalQuantity.toString(),
          cost: finalCost.toString(),
          unit: editingItem.unit || "units",
          recipeUnit: finalRecipeUnit,
          conversionRatio: finalConversionRatio,
          chefYieldPerStockUnit: finalChefYield,
          conversionType: finalConversionType,
          densityGPerMl: finalDensity,
          baseUnit: finalBaseUnit,
          lastUpdated: new Date().toISOString(),
        };
        const savedItem = await updateInventoryItem(updatedItem);
        setItems(
          items.map((item) =>
            item.id === editingItem.id ? savedItem : item
          )
        );
        toast({
          title: "Item Updated",
          description: `${editingItem.name} has been updated`,
        });
        setIsDialogOpen(false);
      }
    } catch (error) {
      console.error("Failed to save inventory item:", error);
      const { reason, solution } = describeSaveError(error);
      toast({
        title: "Unable to save item",
        description: `${reason} ${solution}`,
        variant: "destructive",
      });
    } finally {
      setIsSavingItem(false);
    }
  };

  const handleSubmitVariance = async () => {
    if (!varianceItem || !varianceQuantity || !varianceExplanation.trim() || !varianceEvidence) {
      toast({ title: "Evidence required", description: "Select a quantity, reason, explanation, and photo.", variant: "destructive" });
      return;
    }
    setIsSubmittingVariance(true);
    try {
      const form = new FormData();
      form.append("inventoryItemId", varianceItem.id);
      form.append("quantity", varianceQuantity);
      form.append("reason", varianceReason);
      form.append("explanation", varianceExplanation.trim());
      form.append("evidence", varianceEvidence);
      const response = await fetch("/api/inventory/variance", { method: "POST", body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to submit report");
      toast({ title: "Variance submitted", description: "A manager must review the stock issue before any adjustment is applied." });
      setVarianceItem(null);
      setVarianceQuantity("");
      setVarianceExplanation("");
      setVarianceEvidence(null);
      if (canReviewVariance) {
        void loadPendingVariances();
      }
    } catch (error) {
      toast({ title: "Submission failed", description: error instanceof Error ? error.message : "Unable to submit report", variant: "destructive" });
    } finally {
      setIsSubmittingVariance(false);
    }
  };

  const handleIssueSupply = async () => {
    if (!issueItem) return;
    const isCulinaryOnlyItem =
      issueItem.category === "ingredient" || issueItem.category === "beverage";
    if (isCulinaryOnlyItem && issueDepartment !== "Kitchen") {
      toast({
        title: "Invalid department for ingredients/beverages",
        description: `Ingredients and beverages cannot be issued to ${issueDepartment}. Switch Department to Kitchen or choose an operational supply item.`,
        variant: "destructive",
      });
      return;
    }
    const qty = Number(issueQuantity);
    if (!Number.isFinite(qty) || qty <= 0 || !issueRecipientName.trim()) {
      toast({
        title: "Details required",
        description: "Enter a positive quantity and the staff recipient name.",
        variant: "destructive",
      });
      return;
    }
    setIsSubmittingIssue(true);
    try {
      const response = await fetch(`/api/inventory/${issueItem.id}/issue`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quantity: qty,
          unit: issueUnit || issueItem.unit || "unit",
          department: issueDepartment,
          recipientName: issueRecipientName.trim(),
          recipientUserId: issueRecipientUserId,
          roomNumber: issueRoomNumber.trim() || null,
          reason: issueReason.trim() || null,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Unable to issue stock");
      }
      toast({
        title: "Stock issued & deducted",
        description: `Deducted ${data.issued?.quantityDeducted ?? qty} ${data.issued?.stockUnit ?? issueItem.unit} of ${issueItem.name} to ${issueDepartment}.`,
      });
      setIssueItem(null);
      setIssueQuantity("1");
      setIssueRecipientName("");
      setIssueRecipientUserId(null);
      setIssueStaffPickerOpen(false);
      setIssueRoomNumber("");
      setIssueReason("");
      await loadInventory();
    } catch (error) {
      toast({
        title: "Issue failed",
        description: error instanceof Error ? error.message : "Unable to issue stock",
        variant: "destructive",
      });
    } finally {
      setIsSubmittingIssue(false);
    }
  };

  const handleExport = () => {
    try {
      if (exportInventoryData) {
        exportInventoryData();
        return;
      }

      // Fallback export if helper not available
      const csvContent = [
        [
          "Name",
          "SKU",
          "Category",
          "Quantity",
          "Unit",
          "Reorder Level",
          "Cost",
          "Supplier",
          "Last Updated",
        ],
        ...items.map((item) => [
          item.name,
          item.sku,
          item.category,
          item.quantity,
          item.unit,
          item.reorderLevel,
          item.cost,
          item.supplier || "",
          item.lastUpdated
            ? new Date(item.lastUpdated).toLocaleDateString()
            : "",
        ]),
      ]
        .map((row) => row.join(","))
        .join("\n");

      const blob = new Blob([csvContent], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `inventory-export-${new Date().toISOString().split("T")[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast({
        title: "Export Successful",
        description: "Inventory data has been exported",
      });
    } catch {
      toast({
        title: "Export Failed",
        description: "Failed to export inventory data",
        variant: "destructive",
      });
    }
  };

  const handleExportRestockHistory = async () => {
    if (restockLogs.length === 0) {
      toast({ title: "No restock history", description: "There are no restock records to download." });
      return;
    }

    const rows = restockLogs.map((log) => ({
      Item: log.details.item?.name || "Inventory item",
      Category: log.details.item?.category || "Inventory",
      "Quantity Before": log.details.quantityBefore ?? 0,
      "Quantity Added": log.details.quantityAdded ?? 0,
      "Quantity After": log.details.quantityAfter ?? 0,
      Unit: log.details.unit || "units",
      Supplier: log.details.supplier || "",
      "Recorded At": new Date(log.created_at).toLocaleString(),
    }));
    await downloadExcelWorkbook(
      [
        {
          name: "Restock History",
          rows,
          columnWidths: [28, 16, 18, 16, 17, 12, 24, 24],
        },
      ],
      `restock-history-${new Date().toISOString().slice(0, 10)}.xlsx`,
    );
    toast({ title: "Excel download started", description: `${rows.length} restock records exported.` });
  };

  const getCategoryColor = (category: string) => {
    switch (category) {
      case "ingredient":
        return "bg-green-100 text-green-800 border-green-200 dark:bg-green-900/20 dark:text-green-300 dark:border-green-700";
      case "beverage":
        return "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/20 dark:text-blue-300 dark:border-blue-700";
      case "supply":
        return "bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/20 dark:text-purple-300 dark:border-purple-700";
      default:
        return "bg-gray-100 text-gray-800 border-gray-200 dark:bg-gray-900/20 dark:text-gray-300 dark:border-gray-700";
    }
  };

  const openTopUpHistory = async (item: InventoryItem) => {
    setTopUpHistoryItem(item);
    setIsLoadingTopUpHistory(true);
    try {
      const response = await fetch(`/api/inventory/${item.id}/top-up?limit=100`);
      if (!response.ok) throw new Error("Unable to load top-up history");
      setTopUpHistory(await response.json());
    } catch (error) {
      setTopUpHistory([]);
      toast({ title: "History unavailable", description: error instanceof Error ? error.message : "Unable to load top-up history.", variant: "destructive" });
    } finally { setIsLoadingTopUpHistory(false); }
  };

  const handleTopUp = async () => {
    if (!topUpItem) return;
    const quantity = Number(topUpQuantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      toast({ title: "Invalid quantity", description: "Enter a positive top-up quantity.", variant: "destructive" });
      return;
    }
    const activePurchaseUnit = topUpPurchaseUnit || topUpItem.unit || "units";
    const hasCustomPurchaseUnit = activePurchaseUnit.trim().toLowerCase() !== String(topUpItem.unit || "units").trim().toLowerCase();
    if (hasCustomPurchaseUnit) {
      const convertedCheck = getPurchaseToStockQuantity(quantity, activePurchaseUnit, topUpItem.unit || "units", {
        containerUnit: topUpItem.containerUnit || null,
        quantityPerContainer: topUpItem.quantityPerContainer ? Number(topUpItem.quantityPerContainer) : null,
        densityGPerMl: topUpItem.densityGPerMl ? Number(topUpItem.densityGPerMl) : null,
      });
      if (convertedCheck === null || convertedCheck <= 0) {
        toast({ title: "Incompatible unit", description: `Cannot convert ${activePurchaseUnit} to ${topUpItem.unit || "units"}.`, variant: "destructive" });
        return;
      }
    }
    setIsSubmittingTopUp(true);
    try {
      let response: Response;
      const idempotencyKey = crypto.randomUUID();
      if (topUpEvidence) {
        const formData = new FormData();
        formData.append("quantityAdded", String(quantity));
        if (hasCustomPurchaseUnit) formData.append("purchaseUnit", activePurchaseUnit);
        if (topUpReason) formData.append("reason", topUpReason);
        if (topUpPurchasePackagingPrice !== "") formData.append("purchasePackagingPrice", topUpPurchasePackagingPrice);
        formData.append("idempotencyKey", idempotencyKey);
        formData.append("evidence", topUpEvidence);
        response = await fetch(`/api/inventory/${topUpItem.id}/top-up`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          body: formData,
        });
      } else {
        response = await fetch(`/api/inventory/${topUpItem.id}/top-up`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
          body: JSON.stringify({
            quantityAdded: quantity,
            ...(hasCustomPurchaseUnit ? { purchaseUnit: activePurchaseUnit } : {}),
            reason: topUpReason,
            purchasePackagingPrice: topUpPurchasePackagingPrice === "" ? undefined : Number(topUpPurchasePackagingPrice),
          }),
        });
      }
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Unable to top up stock");
      const updated = result.item;
      setItems((current) => current.map((item) => item.id === topUpItem.id ? {
        ...item,
        quantity: String(updated.quantity),
        costPerContainer: String(updated.cost_per_container ?? item.costPerContainer),
        costPerItem: String(updated.cost_per_item ?? item.costPerItem),
        containerCount: String(updated.container_count ?? item.containerCount),
        cost: String(updated.cost_price ?? item.cost),
        lastUpdated: new Date().toISOString()
      } : item));
      toast({ title: "Stock topped up", description: `${topUpItem.name} is now at ${updated.quantity} ${topUpItem.unit}.` });
      setTopUpItem(null); setTopUpQuantity(""); setTopUpPurchaseUnit(""); setTopUpReason(""); setTopUpPurchasePackagingPrice("");
      setTopUpEvidence(null); setTopUpEvidencePreview(null);
      if (canReviewVariance) {
        void loadPendingTopUps();
      }
    } catch (error) {
      toast({ title: "Top-up failed", description: error instanceof Error ? error.message : "Unable to top up stock.", variant: "destructive" });
    } finally { setIsSubmittingTopUp(false); }
  };

  const lowStockCount = items.filter(isLowStock).length;

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#fffbf5] dark:bg-[#121212] bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950 relative z-0">
      <header className="sticky top-0 z-20 flex min-h-14 flex-wrap items-center justify-between gap-2 sm:gap-3 border-b border-orange-200 bg-white/90 px-3 py-2 backdrop-blur-md dark:border-orange-700 dark:bg-gray-900/90 sm:min-h-16 sm:px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Link
            href="/"
            aria-label="Back to dashboard"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-orange-600 outline-none transition-colors hover:bg-orange-50 focus-visible:ring-2 focus-visible:ring-orange-500 dark:text-orange-400 dark:hover:bg-orange-950/40"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <LogoDisplay size="sm" />
            <Package className="hidden h-6 w-6 shrink-0 text-orange-600 dark:text-orange-400 sm:block" />
            <h1 className="min-w-0 truncate text-base font-semibold text-gray-800 dark:text-gray-200 sm:text-lg md:text-xl">
              Inventory Management
            </h1>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 sm:flex-initial flex-wrap items-center justify-end gap-1.5 sm:gap-2">
          <PropertyClock compact />
          {canAccessPageRoute(user?.role, "/menu") && (
            <Button
              asChild
              variant="outline"
              className="rounded-2xl border-orange-200 dark:border-orange-700 hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-700 dark:text-orange-300"
            >
              <Link href="/menu">
                <UtensilsCrossed className="mr-2 h-4 w-4" />
                Menu Management
              </Link>
            </Button>
          )}
          {lowStockCount > 0 && (
            <Badge
              variant="destructive"
              className="rounded-full animate-pulse bg-red-500 hover:bg-red-600 text-white"
            >
              <AlertTriangle className="mr-1 h-3 w-3" />
              {lowStockCount} Low Stock
            </Badge>
          )}
          {canPrintInventory && (
            <Button
              variant="outline"
              onClick={handlePrintInventory}
              disabled={isPrintingInventory}
              className="rounded-2xl border-blue-200 dark:border-blue-700 hover:bg-blue-50 dark:hover:bg-blue-900/20 text-blue-700 dark:text-blue-300 disabled:opacity-50"
              title="Print low-stock and recent restocked items to thermal printer"
            >
              {isPrintingInventory ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Printer className="mr-2 h-4 w-4" />
              )}
              {isPrintingInventory ? "Printing..." : "Print"}
            </Button>
          )}
          {canReviewVariance && (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setSelectedTopUp(null);
                  setSelectedVariance(null);
                  setTopUpDisapproveReason("");
                  setReviewTab("topups");
                  setTopUpFilterStatus(pendingTopUps.length > 0 ? "pending" : "all");
                  setIsReviewDialogOpen(true);
                  void loadPendingTopUps();
                }}
                className="relative rounded-2xl border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 hover:bg-emerald-100/60 dark:bg-emerald-950/20 dark:hover:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 font-medium"
                title="Review stock top-ups and view restock history"
              >
                <PackagePlus className="mr-2 h-4 w-4" />
                <span>Stock Top-Ups</span>
                {pendingTopUps.length > 0 ? (
                  <span
                    aria-label={`${pendingTopUps.length} pending stock top-ups`}
                    className="absolute -top-2.5 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white shadow-md ring-2 ring-white dark:ring-gray-900 animate-pulse pointer-events-none"
                  >
                    {pendingTopUps.length}
                  </span>
                ) : allTopUps.length > 0 ? (
                  <span
                    aria-label={`${allTopUps.length} recent stock top-ups`}
                    className="absolute -top-2.5 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-[11px] font-bold text-white shadow-md ring-2 ring-white dark:ring-gray-900 pointer-events-none"
                  >
                    {allTopUps.length}
                  </span>
                ) : null}
              </Button>

              <Button
                variant="outline"
                onClick={() => {
                  setSelectedVariance(null);
                  setSelectedTopUp(null);
                  setVarianceReviewNotes("");
                  setReviewTab("variances");
                  setVarianceFilterStatus(pendingVariances.length > 0 ? "pending" : "all");
                  setIsReviewDialogOpen(true);
                  void loadPendingVariances();
                }}
                className="relative rounded-2xl border-rose-300 dark:border-rose-700 bg-rose-50/50 hover:bg-rose-100/60 dark:bg-rose-950/20 dark:hover:bg-rose-950/40 text-rose-800 dark:text-rose-200 font-medium"
                title="Review stock issues submitted by staff"
              >
                <AlertTriangle className="mr-2 h-4 w-4" />
                <span>Stock Issues</span>
                {pendingVariances.length > 0 ? (
                  <span
                    aria-label={`${pendingVariances.length} pending stock issues`}
                    className="absolute -top-2.5 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-bold text-white shadow-md ring-2 ring-white dark:ring-gray-900 animate-pulse pointer-events-none"
                  >
                    {pendingVariances.length}
                  </span>
                ) : allVariances.length > 0 ? (
                  <span
                    aria-label={`${allVariances.length} recorded stock issues`}
                    className="absolute -top-2.5 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-700 px-1.5 text-[11px] font-bold text-white shadow-md ring-2 ring-white dark:ring-gray-900 pointer-events-none"
                  >
                    {allVariances.length}
                  </span>
                ) : null}
              </Button>
            </>
          )}
          <Button
            variant="outline"
            onClick={handleExport}
            className="rounded-2xl border-orange-200 dark:border-orange-700 hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-700 dark:text-orange-300"
          >
            <Save className="mr-2 h-4 w-4" />
            Export
          </Button>
          {canCreateInventory && (
            <Button
              onClick={handleAddItem}
              className="relative min-h-11 rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 text-white shadow-lg transition-colors hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600"
            >
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden bg-gradient-to-r from-orange-400/20 via-amber-400/20 to-yellow-400/20 sm:block"></div>
              <Plus className="mr-2 h-4 w-4 relative z-10" />
              <span className="relative z-10">Add Item</span>
            </Button>
          )}
        </div>
      </header>

      <main className="flex min-w-0 flex-1 flex-col overflow-x-hidden bg-[#fffbf5] dark:bg-[#121212] bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 p-3 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950 sm:p-4 md:p-6 relative z-0">
          {inventoryLoadError && (
            <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
              <span>Inventory could not be loaded: {inventoryLoadError}</span>
              <Button size="sm" variant="outline" onClick={() => void loadInventory()} disabled={isLoadingInventory}>
                {isLoadingInventory ? "Retrying…" : "Retry"}
              </Button>
            </div>
          )}
          {isLoadingInventory && !inventoryLoadError && (
            <div role="status" className="mb-4 rounded-2xl border border-orange-200 bg-background px-4 py-3 text-sm text-muted-foreground">Loading inventory…</div>
          )}
        {selectedCategory && (
          <Card className="mb-6 border-orange-200 bg-orange-50/70 shadow-sm dark:border-orange-800 dark:bg-orange-950/20">
            <CardHeader className="pb-3">
              <CardTitle className="text-base text-orange-900 dark:text-orange-100">Select {selectedCategoryLabel}</CardTitle>
              <p className="text-sm text-muted-foreground">Search and select from every {selectedCategory} currently in inventory.</p>
            </CardHeader>
            <CardContent>
              <div className="max-h-56 overflow-y-auto rounded-xl border border-orange-200 bg-background/70 p-2 dark:border-orange-800">
                {selectedCategoryItems.length > 0 ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{selectedCategoryItems.map((item) => <button key={item.id} type="button" onClick={() => handleEditItem(item)} className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-transparent bg-background px-3 py-2 text-left transition-colors hover:border-orange-300 hover:bg-orange-50 dark:hover:border-orange-700 dark:hover:bg-orange-950/30"><span className="min-w-0 truncate font-medium">{item.name}</span><span className="shrink-0 text-xs text-muted-foreground">{item.quantity} {item.unit}</span></button>)}</div> : <p className="p-4 text-center text-sm text-muted-foreground">No {selectedCategory} match your search.</p>}
              </div>
            </CardContent>
          </Card>
        )}

        <div className="mb-5 grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-5">
          <Card className="bg-white/70 dark:bg-gray-800/70 border border-orange-200 dark:border-orange-700 rounded-2xl shadow-md relative overflow-hidden sm:rounded-3xl sm:backdrop-blur-sm">
            <div className="absolute inset-0 bg-gradient-to-br from-blue-100/20 via-cyan-100/20 to-teal-100/20 dark:from-blue-900/20 dark:via-cyan-900/20 dark:to-teal-900/20"></div>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
              <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                Total Items
              </CardTitle>
              <Package className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            </CardHeader>
            <CardContent className="relative z-10">
              <div className="text-2xl font-bold text-blue-700 dark:text-blue-300">
                {summary.totalItems}
              </div>
            </CardContent>
          </Card>
          <Card className="bg-white/70 dark:bg-gray-800/70 border border-orange-200 dark:border-orange-700 rounded-2xl shadow-md relative overflow-hidden sm:rounded-3xl sm:backdrop-blur-sm">
            <div className="absolute inset-0 bg-gradient-to-br from-red-100/20 via-pink-100/20 to-rose-100/20 dark:from-red-900/20 dark:via-pink-900/20 dark:to-rose-900/20"></div>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
              <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                Low Stock
              </CardTitle>
              <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
            </CardHeader>
            <CardContent className="relative z-10">
              <div className="text-2xl font-bold text-red-700 dark:text-red-300">
                {summary.lowStockItems}
              </div>
            </CardContent>
          </Card>
          <Card className="bg-white/70 dark:bg-gray-800/70 border border-orange-200 dark:border-orange-700 rounded-2xl shadow-md relative overflow-hidden sm:rounded-3xl sm:backdrop-blur-sm">
            <div className="absolute inset-0 bg-gradient-to-br from-green-100/20 via-emerald-100/20 to-lime-100/20 dark:from-green-900/20 dark:via-emerald-900/20 dark:to-lime-900/20"></div>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
              <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                Total Value
              </CardTitle>
              <TrendingDown className="h-4 w-4 text-green-600 dark:text-green-400" />
            </CardHeader>
            <CardContent className="relative z-10">
              <div className="text-2xl font-bold text-green-700 dark:text-green-300">
                ₵{summary.totalValue.toFixed(2)}
              </div>
            </CardContent>
          </Card>
          <Card className="bg-white/70 dark:bg-gray-800/70 border border-orange-200 dark:border-orange-700 rounded-2xl shadow-md relative overflow-hidden sm:rounded-3xl sm:backdrop-blur-sm">
            <div className="absolute inset-0 bg-gradient-to-br from-purple-100/20 via-violet-100/20 to-indigo-100/20 dark:from-purple-900/20 dark:via-violet-900/20 dark:to-indigo-900/20"></div>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
              <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                Categories
              </CardTitle>
              <Sparkles className="h-4 w-4 text-purple-600 dark:text-purple-400" />
            </CardHeader>
            <CardContent className="relative z-10">
              <div className="text-2xl font-bold text-purple-700 dark:text-purple-300">
                {Object.keys(summary.categories).length}
              </div>
            </CardContent>
          </Card>
          <Card className="bg-white/70 dark:bg-gray-800/70 border border-orange-200 dark:border-orange-700 rounded-2xl shadow-md relative overflow-hidden sm:rounded-3xl sm:backdrop-blur-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
              <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">Hotel Activity</CardTitle>
              <Building2 className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            </CardHeader>
            <CardContent className="relative z-10">
              <div className="text-2xl font-bold text-orange-700 dark:text-orange-300">{hotelActivityCount}</div>
              <p className="text-xs text-orange-600 dark:text-orange-400">Events tracked</p>
            </CardContent>
          </Card>
        </div>

        <Card className="min-w-0 flex-1 overflow-hidden rounded-2xl border border-orange-200 bg-white/70 shadow-md dark:border-orange-700 dark:bg-gray-800/70 sm:rounded-3xl sm:backdrop-blur-sm">
          <div className="absolute inset-0 bg-gradient-to-br from-orange-100/20 via-amber-100/20 to-yellow-100/20 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20"></div>
          <CardHeader className="relative z-10">
            <CardTitle className="text-gray-800 dark:text-gray-200">
              Inventory Items
            </CardTitle>
            <p className="text-sm text-muted-foreground">Search, filter, and manage current stock.</p>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <div className="relative min-w-0 flex-1">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  type="search"
                  placeholder="Search inventory items..."
                  aria-label="Search inventory items"
                  className="min-h-11 rounded-2xl border-orange-200 bg-white/50 pl-8 dark:border-orange-700 dark:bg-gray-800/50"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <Select value={activeTab} onValueChange={setActiveTab}>
                <SelectTrigger className="w-full rounded-2xl border-orange-200 bg-white/50 dark:border-orange-700 dark:bg-gray-800/50 sm:w-48">
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent className="rounded-2xl border-orange-200 dark:border-orange-700">
                  <SelectItem value="all">All Categories</SelectItem>
                  <SelectItem value="low_stock">Low Stock Only ({summary.lowStockItems})</SelectItem>
                  <SelectItem value="active">Active Stock</SelectItem>
                  <SelectItem value="inactive">Inactive (Out of Stock)</SelectItem>
                  <SelectItem value="ingredient">Ingredients</SelectItem>
                  <SelectItem value="beverage">Beverages</SelectItem>
                  <SelectItem value="supply">Supplies</SelectItem>
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant={activeTab === "low_stock" ? "default" : "outline"}
                onClick={() => setActiveTab((prev) => (prev === "low_stock" ? "all" : "low_stock"))}
                className={`min-h-11 rounded-2xl ${
                  activeTab === "low_stock"
                    ? "bg-red-600 text-white hover:bg-red-700"
                    : "border-red-200 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/30"
                }`}
              >
                <AlertTriangle className="mr-1.5 h-4 w-4" />
                Low Stock ({summary.lowStockItems})
              </Button>
            </div>
          </CardHeader>
          <CardContent className="relative z-10 p-0">
            <ScrollArea className="h-[min(62vh,42rem)] min-h-[20rem] sm:h-[calc(100vh-400px)]">
              <div className="p-3 pt-0 sm:p-6 sm:pt-0">
                <div className="space-y-2">
                  {groupedInventoryItems.map((item, index) => {
                    const stockGroup = getStockGroup(item);
                    const previousGroup = index > 0 ? getStockGroup(groupedInventoryItems[index - 1]) : null;
                    return (
                      <div key={item.id}>
                        {stockGroup !== previousGroup && (
                          <div className="mt-5 border-b border-orange-200 pb-2 text-sm font-bold text-orange-800 first:mt-0 dark:border-orange-800 dark:text-orange-300">
                            {stockGroup}
                          </div>
                        )}
                    <div
                      key={`${item.id}-row`}
                      className={`grid min-w-0 grid-cols-1 gap-2 rounded-xl border bg-white/50 p-2 transition-colors hover:bg-orange-50 dark:bg-gray-800/50 dark:hover:bg-orange-900/10 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3 sm:p-3 ${
                        isLowStock(item)
                          ? "border-red-400 dark:border-red-600 animate-pulse"
                          : "border-orange-100 dark:border-orange-800"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                        <div
                          className={`shrink-0 rounded-lg p-2 ${getCategoryColor(
                            item.category
                          )}`}
                        >
                          <Package className="h-4 w-4" />
                        </div>
                        <div>
  <h3 className="flex min-w-0 items-center gap-2 truncate text-sm font-semibold text-gray-800 dark:text-gray-200 sm:text-base">
  {item.conversionRuleMissing && <span className="size-2 shrink-0 rounded-full bg-destructive" title="Conversion rule required before stock can be migrated" aria-label="Conversion rule required" />}
  <span className="truncate">{item.name}</span>
  </h3>
                          <div className="flex min-w-0 flex-wrap gap-x-1.5 gap-y-0 text-xs text-gray-500 dark:text-gray-400 sm:text-sm">
                            <span className="font-mono">{item.sku}</span>
                            <span>•</span>
                            <span className="capitalize">{item.category}</span>
                            {item.category === "supply" && item.departmentScope && (
                              <>
                                <span>•</span>
                                <span className="capitalize font-medium text-orange-700 dark:text-orange-300">
                                  {item.departmentScope}
                                </span>
                              </>
                            )}
                            {item.supplier && (
                              <>
                                <span>•</span>
                                <span>{item.supplier}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:flex sm:shrink-0 sm:justify-end sm:gap-4">
                        <div className="text-left sm:text-right">
                          <div
                            className={`flex items-center justify-end gap-1 text-sm font-bold sm:text-base ${
                              isLowStock(item)
                                ? "text-red-600 dark:text-red-400"
                                : "text-gray-800 dark:text-gray-200"
                            }`}
                          >
                            {isLowStock(item) && (
                              <AlertTriangle
                                className="h-4 w-4"
                                aria-label="Low stock"
                              />
                            )}
                            <span>{item.quantity} {item.unit}</span>
                          </div>
                          <div className="text-sm text-gray-500 dark:text-gray-400">
                            ₵{Number.parseFloat(item.cost).toFixed(2)}
                          </div>
                        </div>
                        <div className="relative inline-flex">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Issue stock to department (Housekeeping / Kitchen / Operations)"
                            aria-label={`Issue stock for ${item.name}`}
                            onClick={() => {
                              setIssueItem(item);
                              setIssueQuantity("1");
                              setIssueUnit(item.unit || "unit");
                              setIssueRecipientName("");
                              setIssueRecipientUserId(null);
                              setIssueStaffPickerOpen(false);
                              setIssueStaffShowAllDepts(false);
                              setIssueDepartment(
                                user?.role === "kitchen" || user?.role === "restaurantFrontDesk"
                                  ? "Kitchen"
                                  : item.category === "ingredient" || item.category === "beverage"
                                    ? "Kitchen"
                                    : user?.role === "housekeeping"
                                      ? "Housekeeping"
                                      : item.departmentScope === "housekeeping"
                                        ? "Housekeeping"
                                        : item.departmentScope === "kitchen" || item.departmentScope === "restaurant"
                                          ? "Kitchen"
                                          : user?.role === "operationsManager"
                                            ? "Technical Operations"
                                            : "Housekeeping",
                              );
                            }}
                            className="h-8 w-8 text-orange-600 hover:bg-orange-50 hover:text-orange-700 dark:text-orange-400 dark:hover:bg-orange-900/20"
                          >
                            <PackageMinus className="h-4 w-4" />
                          </Button>
                        </div>

                        <div className="relative inline-flex">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Report stock issue"
                            aria-label={`Report stock issue for ${item.name}`}
                            onClick={() => setVarianceItem(item)}
                            className="h-8 w-8 justify-self-end text-amber-600 hover:bg-amber-50 hover:text-amber-700 dark:text-amber-400 dark:hover:bg-amber-900/20 sm:justify-self-auto"
                          >
                            <AlertTriangle className="h-4 w-4" />
                          </Button>
                          {(pendingVariancesByItem.get(item.id) || 0) > 0 && (
                            <span
                              className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[9px] font-bold text-white shadow ring-1 ring-white dark:ring-gray-900 animate-pulse pointer-events-none"
                              title={`${pendingVariancesByItem.get(item.id)} pending issue report${(pendingVariancesByItem.get(item.id) || 0) > 1 ? "s" : ""}`}
                            >
                              {pendingVariancesByItem.get(item.id)}
                            </span>
                          )}
                        </div>

                        {canTopUpStock && (
                          <div className="relative inline-flex">
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Top up stock"
                              aria-label={`Top up ${item.name}`}
                              onClick={() => { setTopUpItem(item); setTopUpPurchaseUnit(item.unit || "units"); }}
                              className="h-8 w-8 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-900/20"
                            >
                              <Plus className="h-4 w-4" />
                            </Button>
                            {(pendingTopUpsByItem.get(item.id) || 0) > 0 && (
                              <span
                                className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-white shadow ring-1 ring-white dark:ring-gray-900 animate-pulse pointer-events-none"
                                title={`${pendingTopUpsByItem.get(item.id)} pending top-up review`}
                              >
                                {pendingTopUpsByItem.get(item.id)}
                              </span>
                            )}
                          </div>
                        )}

                        <div className="relative inline-flex">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="View top-up history"
                            aria-label={`View top-up history for ${item.name}`}
                            onClick={() => openTopUpHistory(item)}
                            className="h-8 w-8 text-slate-600 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            <TrendingDown className="h-4 w-4 rotate-180" />
                          </Button>
                          {(allTopUpsByItem.get(item.id) || 0) > 0 && (
                            <span
                              className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-[9px] font-bold text-white shadow ring-1 ring-white dark:ring-gray-900 pointer-events-none"
                              title={`${allTopUpsByItem.get(item.id)} top-up record${(allTopUpsByItem.get(item.id) || 0) > 1 ? "s" : ""}`}
                            >
                              {allTopUpsByItem.get(item.id)}
                            </span>
                          )}
                        </div>
  {canMutateExistingInventory && <div className="flex gap-2">
  <Button
  variant="ghost"
  size="icon"
  title={`Edit ${item.name}`}
  aria-label={`Edit ${item.name}`}
  onClick={() => handleEditItem(item)}
                            className="h-8 w-8 text-blue-600 hover:text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-900/20"
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          {canDeleteInventory && (
                            <Button
                              variant="ghost"
                              size="icon"
                              title={`Delete ${item.name}`}
                              aria-label={`Delete ${item.name}`}
                              onClick={() => handleDeleteItem(item.id)}
                              className="h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                            >
                              <Trash className="h-4 w-4" />
                            </Button>
                          )}
  </div>}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {groupedInventoryItems.length === 0 && (
                    <div className="text-center py-12 text-gray-500 dark:text-gray-400">
                      <Package className="h-12 w-12 mx-auto mb-4 opacity-20" />
                      <p>No inventory items found</p>
                    </div>
                  )}
                </div>
              </div>
            </ScrollArea>
          </CardContent>
        </Card>

        {restockLogs.length > 0 && (
          <Card className="mt-6 border-orange-200 bg-white/70 shadow-xl dark:border-orange-700 dark:bg-gray-800/70">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-3 text-lg">
                <span>Restock History</span>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">Authorized staff only</Badge>
                  <Button type="button" variant="outline" size="sm" onClick={handleExportRestockHistory} className="border-orange-200 text-orange-700 dark:border-orange-700 dark:text-orange-300">
                    <Download className="mr-2 h-4 w-4" /> Excel
                  </Button>
                </div>
              </CardTitle>
              <p className="text-sm text-muted-foreground">Quantity snapshots recorded whenever stock increases.</p>
            </CardHeader>
            <CardContent>
              <div className="max-h-72 overflow-y-auto rounded-xl border border-orange-100 dark:border-orange-800">
                <div className="divide-y divide-orange-100 dark:divide-orange-800">
                  {restockLogs.map((log) => (
                    <div key={log.id} className="grid gap-2 px-4 py-3 text-sm sm:grid-cols-[1fr_auto_auto] sm:items-center">
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{log.details.item?.name || "Inventory item"}</p>
                        <p className="text-xs text-muted-foreground">{getStockGroupLabel(log.details.item?.category, log.details.item?.name)} · {log.details.item?.category || "Inventory"} · {log.details.supplier || "No supplier recorded"} · Added by {log.details.actor?.email || "Recorded account"}</p>
                      </div>
                      <p className="text-muted-foreground">{log.details.quantityBefore ?? 0} → {log.details.quantityAfter ?? 0} {log.details.unit || "units"}</p>
                      <time className="text-xs text-muted-foreground" dateTime={log.created_at}>{new Date(log.created_at).toLocaleString()}</time>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        <Dialog
          open={Boolean(issueItem)}
          onOpenChange={(open) => {
            if (!open) {
              setIssueItem(null);
              setIssueStaffPickerOpen(false);
            }
          }}
        >
          <DialogContent
            className="max-w-lg rounded-3xl"
            onOpenAutoFocus={() => {
              if (issueStaffList.length === 0 && !loadingIssueStaff) {
                setLoadingIssueStaff(true);
                void fetch("/api/inventory/staff-recipients", { cache: "no-store" })
                  .then((r) => (r.ok ? r.json() : { staff: [] }))
                  .then((d: { staff?: InventoryStaffRecipient[] }) => {
                    setIssueStaffList(Array.isArray(d?.staff) ? d.staff : []);
                  })
                  .catch(() => undefined)
                  .finally(() => setLoadingIssueStaff(false));
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>Issue Stock to Department</DialogTitle>
              <DialogDescription>
                Deduct {issueItem?.name} for operational use (Housekeeping, Laundry, Kitchen, Rooms, Technical Operations). Available:{" "}
                <strong>{issueItem?.quantity} {issueItem?.unit}</strong>.
              </DialogDescription>
            </DialogHeader>
            {issueItem && (issueItem.category === "ingredient" || issueItem.category === "beverage") && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-100">
                Ingredients and beverages can only be issued to <strong>Kitchen</strong>.
              </div>
            )}
            <div className="grid gap-3 py-2">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label>Department</Label>
                  <Select
                    value={issueDepartment}
                    onValueChange={(nextDept) => {
                      setIssueDepartment(nextDept);
                      setIssueStaffShowAllDepts(false);
                      if (issueRecipientUserId) {
                        const selected = issueStaffList.find((s) => s.id === issueRecipientUserId);
                        if (selected && !selected.issueDepartments.includes(nextDept)) {
                          setIssueRecipientUserId(null);
                          setIssueRecipientName("");
                        }
                      }
                    }}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(!issueItem || !["ingredient", "beverage"].includes(issueItem.category)) && (
                        <>
                          {(!user?.role || !["kitchen", "restaurantFrontDesk"].includes(user.role)) && (
                            <>
                              <SelectItem value="Housekeeping">Housekeeping</SelectItem>
                              <SelectItem value="Laundry">Laundry</SelectItem>
                            </>
                          )}
                          {(!user?.role || !["kitchen", "restaurantFrontDesk", "housekeeping"].includes(user.role)) && (
                            <SelectItem value="Front Desk / Rooms">Front Desk / Rooms</SelectItem>
                          )}
                        </>
                      )}
                      {(!user?.role || user.role !== "housekeeping") && (
                        <SelectItem value="Kitchen">Kitchen</SelectItem>
                      )}
                      {(!issueItem || !["ingredient", "beverage"].includes(issueItem.category)) &&
                        (!user?.role || !["kitchen", "restaurantFrontDesk", "housekeeping", "frontDesk"].includes(user.role)) && (
                          <>
                            <SelectItem value="Technical Operations">Technical Operations</SelectItem>
                            <SelectItem value="General">General</SelectItem>
                          </>
                        )}
                    </SelectContent>
                  </Select>
                </div>
                <div className="relative grid gap-1.5">
                  <Label htmlFor="issue-recipient">Issued To (Staff Name)</Label>
                  <div className="relative">
                    <Input
                      id="issue-recipient"
                      role="combobox"
                      aria-expanded={issueStaffPickerOpen}
                      aria-controls="issue-recipient-listbox"
                      aria-autocomplete="list"
                      autoComplete="off"
                      value={issueRecipientName}
                      onFocus={() => setIssueStaffPickerOpen(true)}
                      onClick={() => setIssueStaffPickerOpen(true)}
                      onChange={(e) => {
                        setIssueRecipientName(e.target.value);
                        setIssueRecipientUserId(null);
                        setIssueStaffPickerOpen(true);
                      }}
                      placeholder={`Select or type ${issueDepartment} staff...`}
                      className="pr-14"
                    />
                    <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                      {issueRecipientName && (
                        <button
                          type="button"
                          aria-label="Clear staff name"
                          onClick={() => {
                            setIssueRecipientName("");
                            setIssueRecipientUserId(null);
                            setIssueStaffPickerOpen(true);
                          }}
                          className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Toggle department staff list"
                        onClick={() => setIssueStaffPickerOpen((open) => !open)}
                        className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <ChevronDown
                          className={`h-4 w-4 transition-transform ${issueStaffPickerOpen ? "rotate-180" : ""}`}
                        />
                      </button>
                    </div>
                  </div>
                  {issueStaffPickerOpen && (() => {
                    const deptMatched = filterRecipientsByIssueDepartment(
                      issueStaffList,
                      issueDepartment,
                      issueStaffShowAllDepts,
                    );
                    const q = issueRecipientUserId ? "" : issueRecipientName.trim().toLowerCase();
                    const visibleStaff = q
                      ? deptMatched.filter((s) =>
                          `${s.name} ${s.roleLabel} ${s.classification} ${s.department}`
                            .toLowerCase()
                            .includes(q),
                        )
                      : deptMatched;

                    return (
                      <div
                        id="issue-recipient-listbox"
                        role="listbox"
                        aria-label={`${issueDepartment} staff recipients`}
                        className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-2xl border border-orange-200 bg-popover shadow-xl dark:border-orange-800"
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-orange-100 bg-orange-50/70 px-3 py-1.5 text-[11px] dark:border-orange-900/50 dark:bg-orange-950/30">
                          <span className="flex items-center gap-1 font-semibold text-orange-900 dark:text-orange-200">
                            <Users className="h-3 w-3 shrink-0" />
                            {issueStaffShowAllDepts
                              ? `All Staff (${visibleStaff.length})`
                              : `${issueDepartment} (${visibleStaff.length})`}
                          </span>
                          {issueDepartment !== "General" && (
                            <button
                              type="button"
                              onClick={() => setIssueStaffShowAllDepts((v) => !v)}
                              className="font-medium text-orange-700 underline-offset-2 hover:underline dark:text-orange-300"
                            >
                              {issueStaffShowAllDepts ? `Only ${issueDepartment}` : `All depts (${issueStaffList.length})`}
                            </button>
                          )}
                        </div>
                        <div className="vertical-scroll-panel max-h-52 p-1">
                          {loadingIssueStaff ? (
                            <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Loading department staff...
                            </div>
                          ) : visibleStaff.length === 0 ? (
                            <div className="space-y-1.5 px-2 py-3 text-center text-xs text-muted-foreground">
                              <p>
                                {issueStaffList.length === 0
                                  ? "No eligible operational staff found."
                                  : `No staff matched${issueStaffShowAllDepts ? "" : ` in ${issueDepartment}`}.`}
                              </p>
                              {!issueStaffShowAllDepts && issueStaffList.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setIssueStaffShowAllDepts(true)}
                                  className="font-semibold text-orange-700 underline dark:text-orange-300"
                                >
                                  Browse all operational staff ({issueStaffList.length})
                                </button>
                              )}
                            </div>
                          ) : (
                            visibleStaff.map((member) => {
                              const isSelected = issueRecipientUserId === member.id;
                              return (
                                <button
                                  key={member.id}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  onClick={() => {
                                    setIssueRecipientName(member.name);
                                    setIssueRecipientUserId(member.id);
                                    setIssueStaffPickerOpen(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                                    isSelected
                                      ? "bg-orange-100 text-orange-950 dark:bg-orange-900/40 dark:text-orange-100"
                                      : "hover:bg-orange-50 dark:hover:bg-orange-950/30"
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold text-foreground">
                                      {member.name}
                                    </p>
                                    <p className="truncate text-[11px] text-muted-foreground">
                                      {member.classification || member.roleLabel} · {member.department}
                                    </p>
                                  </div>
                                  {isSelected && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-orange-600 dark:text-orange-400" />
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="issue-qty">Quantity</Label>
                  <Input
                    id="issue-qty"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={issueQuantity}
                    onChange={(e) => setIssueQuantity(e.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label>Unit</Label>
                  <UnitSelect
                    value={issueUnit}
                    onChange={(val) => setIssueUnit((Array.isArray(val) ? val[0] : val) || "unit")}
                  />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="issue-room">Room # / Area (optional)</Label>
                <Input
                  id="issue-room"
                  value={issueRoomNumber}
                  onChange={(e) => setIssueRoomNumber(e.target.value)}
                  placeholder="e.g. Room 5 or Morning Trolley"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="issue-reason">Note (optional)</Label>
                <Textarea
                  id="issue-reason"
                  value={issueReason}
                  onChange={(e) => setIssueReason(e.target.value)}
                  placeholder="Daily housekeeping trolley refill or room turnover..."
                />
              </div>
            </div>
            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" className="rounded-2xl" onClick={() => setIssueItem(null)}>Cancel</Button>
              <Button
                onClick={handleIssueSupply}
                disabled={isSubmittingIssue}
                className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 text-white shadow-md hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 font-semibold"
              >
                {isSubmittingIssue ? "Issuing..." : "Deduct & Issue Stock"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(varianceItem)} onOpenChange={(open) => !open && setVarianceItem(null)}>
          <DialogContent className="max-w-lg rounded-3xl">
            <DialogHeader><DialogTitle>Report Stock Issue</DialogTitle><DialogDescription>{varianceItem?.name} will remain unchanged until a manager reviews this report.</DialogDescription></DialogHeader>
            <div className="grid gap-4 py-3">
              <div className="grid gap-2"><Label>Issue type</Label><Select value={varianceReason} onValueChange={setVarianceReason}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="expired">Expired</SelectItem><SelectItem value="empty_or_short_delivery">Empty or short delivery</SelectItem><SelectItem value="damaged">Damaged</SelectItem><SelectItem value="spoiled">Spoiled</SelectItem><SelectItem value="missing">Missing</SelectItem><SelectItem value="wastage">Production wastage</SelectItem><SelectItem value="other">Other</SelectItem></SelectContent></Select></div>
              <div className="grid gap-2"><Label htmlFor="variance-quantity">Affected quantity</Label><Input id="variance-quantity" type="number" min="0.01" step="0.01" value={varianceQuantity} onChange={(event) => setVarianceQuantity(event.target.value)} /></div>
              <div className="grid gap-2"><Label htmlFor="variance-explanation">Explanation</Label><Textarea id="variance-explanation" value={varianceExplanation} onChange={(event) => setVarianceExplanation(event.target.value)} placeholder="Explain what happened and where the item is physically located." /></div>
              <div className="grid gap-2"><Label htmlFor="variance-evidence">Photo evidence</Label><Input id="variance-evidence" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setVarianceEvidence(event.target.files?.[0] ?? null)} /><p className="text-xs text-muted-foreground">Required. Maximum 5MB. Evidence is stored privately for management review.</p></div>
            </div>
            <DialogFooter className="gap-2 sm:gap-0"><Button variant="outline" className="rounded-2xl" onClick={() => setVarianceItem(null)}>Cancel</Button><Button onClick={handleSubmitVariance} disabled={isSubmittingVariance} className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 text-white shadow-md hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 font-semibold">{isSubmittingVariance ? "Submitting..." : "Submit for review"}</Button></DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Manager Stock Review Center Dialog */}
        <Dialog
          open={isReviewDialogOpen}
          onOpenChange={(open) => {
            if (!open) {
              setIsReviewDialogOpen(false);
              setSelectedVariance(null);
              setSelectedTopUp(null);
              setVarianceReviewNotes("");
              setTopUpDisapproveReason("");
            }
          }}
        >
          <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-2xl max-h-[85dvh] flex flex-col rounded-2xl sm:rounded-3xl border-slate-200 dark:border-slate-800 overflow-hidden p-3.5 sm:p-6">
            <DialogHeader className="shrink-0 border-b pb-3">
              <div className="flex items-center justify-between pr-6">
                <div>
                  <DialogTitle className="text-lg font-bold flex items-center gap-2">
                    <ShieldCheck className="h-5 w-5 text-amber-600" />
                    Inventory Review Center
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                    Authorized managers approve stock top-ups or write-off issue reports submitted by staff.
                  </DialogDescription>
                </div>
              </div>

              {/* Navigation Tabs */}
              <div className="flex items-center gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setReviewTab("topups");
                    setSelectedTopUp(null);
                  }}
                  className={`relative flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    reviewTab === "topups"
                      ? "bg-emerald-600 text-white shadow-sm"
                      : "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                  }`}
                >
                  <PackagePlus className="h-4 w-4" />
                  <span>Stock Top-Ups & Restocks</span>
                  {pendingTopUps.length > 0 ? (
                    <span className="absolute -top-2.5 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white shadow-md ring-2 ring-white dark:ring-gray-900 animate-pulse">
                      {pendingTopUps.length}
                    </span>
                  ) : allTopUps.length > 0 ? (
                    <span className="absolute -top-2.5 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-700 px-1.5 text-[11px] font-bold text-white shadow-md ring-2 ring-white dark:ring-gray-900">
                      {allTopUps.length}
                    </span>
                  ) : null}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setReviewTab("variances");
                    setSelectedVariance(null);
                  }}
                  className={`relative flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    reviewTab === "variances"
                      ? "bg-rose-600 text-white shadow-sm"
                      : "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                  }`}
                >
                  <AlertTriangle className="h-4 w-4" />
                  <span>Damages & Issue Reports</span>
                  {pendingVariances.length > 0 ? (
                    <span className="absolute -top-2.5 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-bold text-white shadow-md ring-2 ring-white dark:ring-gray-900 animate-pulse">
                      {pendingVariances.length}
                    </span>
                  ) : allVariances.length > 0 ? (
                    <span className="absolute -top-2.5 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-700 px-1.5 text-[11px] font-bold text-white shadow-md ring-2 ring-white dark:ring-gray-900">
                      {allVariances.length}
                    </span>
                  ) : null}
                </button>
              </div>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto p-1 space-y-4">
              {reviewTab === "topups" ? (
                /* STOCK TOP-UPS TAB */
                selectedTopUp ? (
                  <div className="space-y-4">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setSelectedTopUp(null);
                        setTopUpDisapproveReason("");
                      }}
                      className="text-xs text-muted-foreground hover:text-foreground mb-1 -ml-2"
                    >
                      <ArrowLeft className="h-3.5 w-3.5 mr-1" />
                      Back to all top-ups
                    </Button>

                    <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="font-bold text-base text-foreground">{selectedTopUp.item_name}</h4>
                          <p className="text-xs text-muted-foreground">SKU: {selectedTopUp.item_sku || "N/A"}</p>
                        </div>
                        <Badge variant="outline" className="border-emerald-400 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200 font-bold">
                          +{selectedTopUp.quantity_added} {selectedTopUp.item_unit}
                        </Badge>
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-2 text-xs border-t border-emerald-200/60 dark:border-emerald-900/60">
                        <div>
                          <span className="text-muted-foreground">Stock Before:</span>
                          <p className="font-semibold text-sm">{selectedTopUp.quantity_before} {selectedTopUp.item_unit}</p>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Quantity Added:</span>
                          <p className="font-semibold text-sm text-emerald-600 dark:text-emerald-400">
                            +{selectedTopUp.quantity_added} {selectedTopUp.item_unit}
                          </p>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Stock After:</span>
                          <p className="font-semibold text-sm">{selectedTopUp.quantity_after} {selectedTopUp.item_unit}</p>
                        </div>
                      </div>

                      {selectedTopUp.purchase_packaging_price_after && (
                        <div className="pt-2 text-xs border-t border-emerald-200/60 dark:border-emerald-900/60 flex items-center justify-between">
                          <span className="text-muted-foreground">Packaging Price:</span>
                          <p className="font-medium text-foreground">
                            {selectedTopUp.purchase_packaging_price_before ? `GHS ${selectedTopUp.purchase_packaging_price_before} → ` : ""}
                            <span className="font-bold text-emerald-700 dark:text-emerald-300">GHS {selectedTopUp.purchase_packaging_price_after}</span>
                          </p>
                        </div>
                      )}

                      <div className="pt-2 text-xs border-t border-emerald-200/60 dark:border-emerald-900/60">
                        <span className="text-muted-foreground">Topped Up By:</span>
                        <p className="font-medium text-foreground">
                          {selectedTopUp.performed_by_name || "Staff Member"} ({selectedTopUp.performed_by_role || "Staff"})
                          <span className="text-muted-foreground font-normal ml-2">
                            {new Date(selectedTopUp.performed_at).toLocaleString()}
                          </span>
                        </p>
                      </div>

                      {selectedTopUp.reason && (
                        <div className="pt-2 text-xs border-t border-emerald-200/60 dark:border-emerald-900/60">
                          <span className="text-muted-foreground">Notes / Description:</span>
                          <p className="mt-1 p-2.5 rounded-xl bg-background border text-xs text-foreground whitespace-pre-wrap">
                            {selectedTopUp.reason}
                          </p>
                        </div>
                      )}

                      {selectedTopUp.evidence_pathname && (
                        <div className="pt-2 text-xs border-t border-emerald-200/60 dark:border-emerald-900/60">
                          <span className="text-muted-foreground font-semibold flex items-center gap-1.5 mb-2">
                            <ImageIcon className="h-3.5 w-3.5 text-emerald-600" />
                            Delivery Receipt / Invoice Photo Evidence:
                          </span>
                          <div className="rounded-xl overflow-hidden border bg-background max-h-72 flex items-center justify-center p-1">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/inventory/variance/evidence?pathname=${encodeURIComponent(selectedTopUp.evidence_pathname)}`}
                              alt="Stock top-up receipt/delivery evidence"
                              className="max-h-72 w-auto object-contain rounded-lg cursor-pointer hover:opacity-95 transition-opacity"
                              onClick={() => setHistoryEvidenceModalUrl(`/api/inventory/variance/evidence?pathname=${encodeURIComponent(selectedTopUp.evidence_pathname!)}`)}
                            />
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-1 text-center">Click image to enlarge</p>
                        </div>
                      )}
                    </div>

                    {selectedTopUp.status === "pending_review" ? (
                      <>
                        <div className="space-y-1.5 pt-2">
                          <Label htmlFor="topup-disapprove-notes" className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                            Disapproval Reason (required if disapproving and reverting stock):
                          </Label>
                          <Textarea
                            id="topup-disapprove-notes"
                            placeholder="Explain why this top-up is being rejected and reverted back (e.g. wrong quantity, mismatched invoice)..."
                            value={topUpDisapproveReason}
                            onChange={(e) => setTopUpDisapproveReason(e.target.value)}
                            className="text-xs min-h-[60px]"
                          />
                        </div>

                        <div className="flex items-center justify-end gap-3 pt-3 border-t">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              if (!topUpDisapproveReason.trim()) {
                                toast({
                                  title: "Reason required",
                                  description: "Please enter a reason before disapproving and reverting this stock top-up.",
                                  variant: "destructive",
                                });
                                return;
                              }
                              handleTopUpReviewAction(selectedTopUp.id, "disapprove");
                            }}
                            disabled={isProcessingTopUpAction}
                            className="border-rose-300 text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            {isProcessingTopUpAction ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <X className="h-4 w-4 mr-1" />}
                            Disapprove & Revert Stock
                          </Button>
                          <Button
                            variant="default"
                            size="sm"
                            onClick={() => handleTopUpReviewAction(selectedTopUp.id, "approve")}
                            disabled={isProcessingTopUpAction}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
                          >
                            {isProcessingTopUpAction ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Check className="h-4 w-4 mr-1" />}
                            Approve Stock Top-Up
                          </Button>
                        </div>
                      </>
                    ) : (
                      <div className="p-3 rounded-xl bg-muted/40 border text-xs flex items-center justify-between">
                        <span className="text-muted-foreground">Status: <strong className="capitalize text-foreground">{selectedTopUp.status}</strong></span>
                        {selectedTopUp.reviewed_by_name && (
                          <span className="text-muted-foreground">Verified by {selectedTopUp.reviewed_by_name}</span>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Filter Pills */}
                    <div className="flex items-center justify-between border-b pb-2.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setTopUpFilterStatus("pending")}
                          className={`relative px-3 py-1 rounded-xl text-xs font-medium transition-colors ${
                            topUpFilterStatus === "pending"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200 font-semibold"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          Pending Approval
                          {pendingTopUps.length > 0 && (
                            <span className="ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-emerald-600 text-white">
                              {pendingTopUps.length}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setTopUpFilterStatus("all")}
                          className={`px-3 py-1 rounded-xl text-xs font-medium transition-colors ${
                            topUpFilterStatus === "all"
                              ? "bg-muted text-foreground font-semibold"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          All Recent Top-Ups ({allTopUps.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setTopUpFilterStatus("approved")}
                          className={`px-3 py-1 rounded-xl text-xs font-medium transition-colors ${
                            topUpFilterStatus === "approved"
                              ? "bg-muted text-foreground font-semibold"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          Approved ({allTopUps.filter((t) => t.status === "approved").length})
                        </button>
                      </div>
                      <span className="text-[11px] text-muted-foreground hidden sm:inline">
                        {displayedTopUps.length} record{displayedTopUps.length === 1 ? "" : "s"}
                      </span>
                    </div>

                    {displayedTopUps.length === 0 ? (
                      topUpFilterStatus === "pending" ? (
                        <div className="text-center py-10 px-4 rounded-2xl bg-emerald-50/30 dark:bg-emerald-950/10 border border-dashed border-emerald-200 dark:border-emerald-900">
                          <Package className="h-10 w-10 text-emerald-600/50 mx-auto mb-2" />
                          <p className="text-sm font-semibold text-foreground">No pending top-ups awaiting approval</p>
                          <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
                            All recent stock top-ups are up to date. You can view all recent restocks and delivery receipts below.
                          </p>
                          {allTopUps.length > 0 && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setTopUpFilterStatus("all")}
                              className="mt-3 text-xs rounded-xl border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950 font-medium"
                            >
                              View All Recent Top-Ups ({allTopUps.length})
                            </Button>
                          )}
                        </div>
                      ) : (
                        <div className="text-center py-12 px-4">
                          <Package className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
                          <p className="text-base font-semibold text-muted-foreground">No stock top-ups recorded yet</p>
                          <p className="text-xs text-muted-foreground/80 mt-1">
                            When staff top up or restock inventory items using the plus (+) button, review requests and receipts will appear here.
                          </p>
                        </div>
                      )
                    ) : (
                      <div className="space-y-3">
                        {displayedTopUps.map((topUp) => (
                          <div
                            key={topUp.id}
                            className={`rounded-2xl border p-3.5 transition-colors bg-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                              topUp.status === "pending_review"
                                ? "border-amber-300 dark:border-amber-700 bg-amber-50/30 dark:bg-amber-950/10 shadow-sm"
                                : "hover:border-emerald-300 dark:hover:border-emerald-700"
                            }`}
                          >
                            <div className="min-w-0 space-y-1.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm truncate">{topUp.item_name}</span>
                                <Badge
                                  variant="outline"
                                  className="text-[10px] uppercase font-bold border-emerald-400 bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                                >
                                  +{topUp.quantity_added} {topUp.item_unit}
                                </Badge>
                                {topUp.status === "pending_review" ? (
                                  <Badge className="bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-semibold">
                                    <Clock className="h-3 w-3 mr-1" />
                                    Pending Review
                                  </Badge>
                                ) : topUp.status === "approved" ? (
                                  <Badge className="bg-emerald-600 text-white text-[10px] font-semibold">
                                    <Check className="h-3 w-3 mr-1" />
                                    Approved
                                  </Badge>
                                ) : (
                                  <Badge variant="destructive" className="text-[10px] font-semibold">
                                    <X className="h-3 w-3 mr-1" />
                                    Reverted
                                  </Badge>
                                )}
                                {topUp.evidence_pathname && (
                                  <Badge variant="secondary" className="text-[10px] bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200 border border-blue-200">
                                    <ImageIcon className="h-3 w-3 mr-1" />
                                    Receipt Attached
                                  </Badge>
                                )}
                              </div>

                              <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
                                <span>Stock: {topUp.quantity_before} &rarr; <strong>{topUp.quantity_after} {topUp.item_unit}</strong></span>
                                {topUp.purchase_packaging_price_after && (
                                  <span>· Price: GHS {topUp.purchase_packaging_price_after}</span>
                                )}
                                {topUp.reason && <span>· &ldquo;{topUp.reason}&rdquo;</span>}
                              </div>

                              <p className="text-[11px] text-muted-foreground">
                                Added by <span className="font-medium text-foreground">{topUp.performed_by_name || "Staff"}</span> ({topUp.performed_by_role || "Staff"}) · {new Date(topUp.performed_at).toLocaleDateString()} {new Date(topUp.performed_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                {topUp.reviewed_by_name && (
                                  <span className="ml-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                    · Verified by {topUp.reviewed_by_name}
                                  </span>
                                )}
                              </p>
                            </div>

                            <div className="shrink-0 flex items-center gap-2">
                              {topUp.evidence_pathname && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setHistoryEvidenceModalUrl(`/api/inventory/variance/evidence?pathname=${encodeURIComponent(topUp.evidence_pathname!)}`)}
                                  className="h-8 rounded-xl text-xs border-blue-200 text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950 font-medium"
                                  title="View delivery / receipt evidence photo"
                                >
                                  <Eye className="h-3.5 w-3.5 mr-1" />
                                  Receipt
                                </Button>
                              )}

                              {topUp.status === "pending_review" ? (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setSelectedTopUp(topUp);
                                      setTopUpDisapproveReason("");
                                    }}
                                    className="rounded-xl border-amber-300 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950 text-xs font-semibold h-8"
                                  >
                                    Review & Act
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="default"
                                    disabled={isProcessingTopUpAction}
                                    onClick={() => handleTopUpReviewAction(topUp.id, "approve")}
                                    className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold h-8"
                                  >
                                    <Check className="h-3.5 w-3.5 mr-1" />
                                    Approve
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    setSelectedTopUp(topUp);
                                    setTopUpDisapproveReason("");
                                  }}
                                  className="rounded-xl text-xs text-muted-foreground hover:text-foreground h-8"
                                >
                                  View Details
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              ) : (
                /* DAMAGES & ISSUE REPORTS TAB */
                selectedVariance ? (
                  <div className="space-y-4">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setSelectedVariance(null);
                        setVarianceReviewNotes("");
                      }}
                      className="text-xs text-muted-foreground hover:text-foreground mb-1 -ml-2"
                    >
                      <ArrowLeft className="h-3.5 w-3.5 mr-1" />
                      Back to all reports
                    </Button>

                    <div className="rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/20 p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="font-bold text-base text-foreground">{selectedVariance.item_name}</h4>
                          <p className="text-xs text-muted-foreground">SKU: {selectedVariance.item_sku || "N/A"}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="capitalize border-rose-300 text-rose-700 dark:text-rose-300 font-semibold">
                            {selectedVariance.reason.replace(/_/g, " ")}
                          </Badge>
                          {selectedVariance.status === "pending" ? (
                            <Badge className="bg-rose-600 text-white text-[10px] font-semibold">
                              <Clock className="h-3 w-3 mr-1" />
                              Pending Review
                            </Badge>
                          ) : selectedVariance.status === "approved" ? (
                            <Badge className="bg-emerald-600 text-white text-[10px] font-semibold">
                              <Check className="h-3 w-3 mr-1" />
                              Approved Write-Off
                            </Badge>
                          ) : (
                            <Badge variant="destructive" className="text-[10px] font-semibold">
                              <X className="h-3 w-3 mr-1" />
                              Rejected
                            </Badge>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 pt-2 text-xs border-t border-rose-200/60 dark:border-rose-900/60">
                        <div>
                          <span className="text-muted-foreground">Current in Stock:</span>
                          <p className="font-semibold text-sm">{selectedVariance.current_stock} {selectedVariance.item_unit}</p>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Reported Write-Off:</span>
                          <p className="font-semibold text-sm text-rose-600 dark:text-rose-400">
                            - {selectedVariance.quantity} {selectedVariance.item_unit}
                          </p>
                        </div>
                      </div>

                      <div className="pt-2 text-xs border-t border-rose-200/60 dark:border-rose-900/60">
                        <span className="text-muted-foreground">Reported By:</span>
                        <p className="font-medium text-foreground">
                          {selectedVariance.reported_by_name} ({selectedVariance.reported_by_role})
                          <span className="text-muted-foreground font-normal ml-2">
                            {new Date(selectedVariance.created_at).toLocaleString()}
                          </span>
                        </p>
                      </div>

                      <div className="pt-2 text-xs border-t border-rose-200/60 dark:border-rose-900/60">
                        <span className="text-muted-foreground">Staff Explanation:</span>
                        <p className="mt-1 p-2.5 rounded-xl bg-background border text-xs text-foreground whitespace-pre-wrap">
                          {selectedVariance.explanation}
                        </p>
                      </div>

                      {selectedVariance.evidence_pathname && (
                        <div className="pt-2 text-xs border-t border-rose-200/60 dark:border-rose-900/60">
                          <div className="flex items-center justify-between pb-1">
                            <span className="text-muted-foreground">Photo Evidence:</span>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setHistoryEvidenceModalUrl(`/api/inventory/variance/evidence?pathname=${encodeURIComponent(selectedVariance.evidence_pathname!)}`)}
                              className="h-6 text-[11px] text-blue-600 hover:text-blue-800 p-0"
                            >
                              <Eye className="h-3 w-3 mr-1" /> Expand
                            </Button>
                          </div>
                          <div className="mt-1 rounded-xl overflow-hidden border bg-background max-h-60 flex items-center justify-center cursor-pointer"
                            onClick={() => setHistoryEvidenceModalUrl(`/api/inventory/variance/evidence?pathname=${encodeURIComponent(selectedVariance.evidence_pathname!)}`)}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/inventory/variance/evidence?pathname=${encodeURIComponent(selectedVariance.evidence_pathname)}`}
                              alt="Stock issue evidence"
                              className="max-h-60 w-auto object-contain hover:scale-105 transition-transform"
                              onError={(e) => {
                                (e.target as HTMLImageElement).style.display = "none";
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {selectedVariance.status === "pending" ? (
                      <>
                        <div className="space-y-2 pt-2">
                          <Label htmlFor="review-notes" className="text-xs font-semibold">
                            Manager Review Notes (optional for approval, recommended for rejection):
                          </Label>
                          <Textarea
                            id="review-notes"
                            placeholder="Add an explanation or action details for staff records..."
                            value={varianceReviewNotes}
                            onChange={(e) => setVarianceReviewNotes(e.target.value)}
                            className="text-xs min-h-[60px]"
                          />
                        </div>

                        <div className="flex items-center justify-end gap-3 pt-3 border-t">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleVarianceAction("reject")}
                            disabled={isProcessingVarianceAction}
                            className="border-rose-300 text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            {isProcessingVarianceAction ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <XCircle className="h-4 w-4 mr-1" />}
                            Reject Report
                          </Button>
                          <Button
                            variant="default"
                            size="sm"
                            onClick={() => handleVarianceAction("approve")}
                            disabled={isProcessingVarianceAction}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white"
                          >
                            {isProcessingVarianceAction ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <CheckCircle2 className="h-4 w-4 mr-1" />}
                            Approve & Write Off {selectedVariance.quantity} {selectedVariance.item_unit}
                          </Button>
                        </div>
                      </>
                    ) : (
                      <div className="rounded-2xl border p-4 bg-muted/30 space-y-2">
                        <div className="flex items-center gap-2">
                          {selectedVariance.status === "approved" ? (
                            <Badge className="bg-emerald-600 text-white text-xs font-semibold">
                              <Check className="h-3.5 w-3.5 mr-1" />
                              Approved Write-Off
                            </Badge>
                          ) : (
                            <Badge variant="destructive" className="text-xs font-semibold">
                              <X className="h-3.5 w-3.5 mr-1" />
                              Rejected Report
                            </Badge>
                          )}
                          <span className="text-xs text-muted-foreground">
                            {selectedVariance.reviewed_at ? new Date(selectedVariance.reviewed_at).toLocaleString() : ""}
                          </span>
                        </div>
                        {selectedVariance.reviewed_by_name && (
                          <p className="text-xs">
                            <span className="text-muted-foreground">Reviewed by:</span>{" "}
                            <span className="font-semibold text-foreground">{selectedVariance.reviewed_by_name}</span>
                          </p>
                        )}
                        {selectedVariance.reviewer_notes && (
                          <p className="text-xs">
                            <span className="text-muted-foreground">Reviewer notes:</span>{" "}
                            <span className="italic text-foreground">&ldquo;{selectedVariance.reviewer_notes}&rdquo;</span>
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Sub-filters for Issue Reports */}
                    <div className="flex items-center justify-between gap-2 flex-wrap pb-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setVarianceFilterStatus("pending")}
                          className={`px-3 py-1 rounded-xl text-xs font-medium transition-colors flex items-center gap-1.5 ${
                            varianceFilterStatus === "pending"
                              ? "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200 font-semibold"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          <span>Pending Action</span>
                          {pendingVariances.length > 0 && (
                            <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                              {pendingVariances.length}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setVarianceFilterStatus("all")}
                          className={`px-3 py-1 rounded-xl text-xs font-medium transition-colors ${
                            varianceFilterStatus === "all"
                              ? "bg-muted text-foreground font-semibold"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          All Issue Reports ({allVariances.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setVarianceFilterStatus("approved")}
                          className={`px-3 py-1 rounded-xl text-xs font-medium transition-colors ${
                            varianceFilterStatus === "approved"
                              ? "bg-muted text-foreground font-semibold"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          Approved ({allVariances.filter((v) => v.status === "approved").length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setVarianceFilterStatus("rejected")}
                          className={`px-3 py-1 rounded-xl text-xs font-medium transition-colors ${
                            varianceFilterStatus === "rejected"
                              ? "bg-muted text-foreground font-semibold"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          Rejected ({allVariances.filter((v) => v.status === "rejected").length})
                        </button>
                      </div>
                      <span className="text-[11px] text-muted-foreground hidden sm:inline">
                        {displayedVariances.length} record{displayedVariances.length === 1 ? "" : "s"}
                      </span>
                    </div>

                    {displayedVariances.length === 0 ? (
                      varianceFilterStatus === "pending" ? (
                        <div className="text-center py-10 px-4 rounded-2xl bg-rose-50/30 dark:bg-rose-950/10 border border-dashed border-rose-200 dark:border-rose-900">
                          <Package className="h-10 w-10 text-rose-600/50 mx-auto mb-2" />
                          <p className="text-sm font-semibold text-foreground">No pending stock issue reports</p>
                          <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
                            All reported damages, expirations, and missing stock have been reviewed.
                          </p>
                          {allVariances.length > 0 && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setVarianceFilterStatus("all")}
                              className="mt-3 text-xs rounded-xl border-rose-300 text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950 font-medium"
                            >
                              View All Issue Reports ({allVariances.length})
                            </Button>
                          )}
                        </div>
                      ) : (
                        <div className="text-center py-12 px-4">
                          <Package className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
                          <p className="text-base font-semibold text-muted-foreground">No stock issue reports recorded yet</p>
                          <p className="text-xs text-muted-foreground/80 mt-1">
                            When staff report damaged, expired, or missing stock, reports will appear here for manager action.
                          </p>
                        </div>
                      )
                    ) : (
                      <div className="space-y-3">
                        {displayedVariances.map((variance) => (
                          <div
                            key={variance.id}
                            className={`rounded-2xl border p-3.5 transition-colors bg-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                              variance.status === "pending"
                                ? "border-rose-300 dark:border-rose-700 bg-rose-50/30 dark:bg-rose-950/10 shadow-sm"
                                : "hover:border-rose-300 dark:hover:border-rose-700"
                            }`}
                          >
                            <div className="min-w-0 space-y-1.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm truncate">{variance.item_name}</span>
                                <Badge
                                  variant="outline"
                                  className="text-[10px] uppercase font-bold border-rose-400 bg-rose-50 text-rose-800 dark:bg-rose-950 dark:text-rose-200"
                                >
                                  -{variance.quantity} {variance.item_unit}
                                </Badge>
                                <Badge variant="outline" className="text-[10px] uppercase font-semibold border-amber-300 text-amber-700 dark:text-amber-300">
                                  {variance.reason.replace(/_/g, " ")}
                                </Badge>
                                {variance.status === "pending" ? (
                                  <Badge className="bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-semibold">
                                    <Clock className="h-3 w-3 mr-1" />
                                    Pending Review
                                  </Badge>
                                ) : variance.status === "approved" ? (
                                  <Badge className="bg-emerald-600 text-white text-[10px] font-semibold">
                                    <Check className="h-3 w-3 mr-1" />
                                    Approved Write-Off
                                  </Badge>
                                ) : (
                                  <Badge variant="destructive" className="text-[10px] font-semibold">
                                    <X className="h-3 w-3 mr-1" />
                                    Rejected
                                  </Badge>
                                )}
                                {variance.evidence_pathname && (
                                  <Badge variant="secondary" className="text-[10px] bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200 border border-blue-200">
                                    <ImageIcon className="h-3 w-3 mr-1" />
                                    Evidence Attached
                                  </Badge>
                                )}
                              </div>

                              <p className="text-xs text-muted-foreground line-clamp-2">
                                &ldquo;{variance.explanation}&rdquo;
                              </p>

                              <p className="text-[11px] text-muted-foreground">
                                Reported by <span className="font-medium text-foreground">{variance.reported_by_name}</span> ({variance.reported_by_role}) · {new Date(variance.created_at).toLocaleDateString()} {new Date(variance.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                {variance.reviewed_by_name && (
                                  <span className="ml-1 text-rose-700 dark:text-rose-400 font-medium">
                                    · Reviewed by {variance.reviewed_by_name}
                                  </span>
                                )}
                              </p>
                            </div>

                            <div className="shrink-0 flex items-center gap-2">
                              {variance.evidence_pathname && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setHistoryEvidenceModalUrl(`/api/inventory/variance/evidence?pathname=${encodeURIComponent(variance.evidence_pathname!)}`)}
                                  className="h-8 rounded-xl text-xs border-blue-200 text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950 font-medium"
                                  title="View photo evidence"
                                >
                                  <Eye className="h-3.5 w-3.5 mr-1" />
                                  Evidence
                                </Button>
                              )}

                              {variance.status === "pending" ? (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setSelectedVariance(variance);
                                      setVarianceReviewNotes("");
                                    }}
                                    className="rounded-xl border-rose-300 text-rose-800 dark:text-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950 text-xs font-semibold h-8"
                                  >
                                    Review & Act
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="default"
                                    disabled={isProcessingVarianceAction}
                                    onClick={() => handleVarianceAction("approve", variance)}
                                    className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold h-8"
                                  >
                                    <Check className="h-3.5 w-3.5 mr-1" />
                                    Approve & Write Off
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    setSelectedVariance(variance);
                                    setVarianceReviewNotes("");
                                  }}
                                  className="rounded-xl text-xs text-muted-foreground hover:text-foreground h-8"
                                >
                                  View Details
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              )}
            </div>

            <DialogFooter className="shrink-0 border-t pt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setIsReviewDialogOpen(false);
                  setSelectedVariance(null);
                  setSelectedTopUp(null);
                  setVarianceReviewNotes("");
                  setTopUpDisapproveReason("");
                }}
              >
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Add/Edit Dialog */}
        <Dialog open={isDialogOpen} onOpenChange={handleEditorOpenChange}>
          <DialogContent className="flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-2xl flex-col overflow-hidden rounded-3xl border border-orange-200 bg-white/95 p-4 backdrop-blur-md dark:border-orange-700 dark:bg-gray-800/95 sm:max-h-[90dvh] sm:w-[calc(100vw-2rem)] sm:p-6">
            <DialogHeader>
              <DialogTitle className="text-orange-800 dark:text-orange-200">
                {isNewItem ? "Add Inventory Item" : "Edit Inventory Item"}
              </DialogTitle>
              <DialogDescription className="text-orange-600 dark:text-orange-400">
                {isNewItem
                  ? "Add a new item to your inventory."
                  : "Update the inventory item details."}
              </DialogDescription>
            </DialogHeader>

            {editingItem && (
              <div className="vertical-scroll-panel min-h-0 flex-1 pr-1.5">
              <div className="grid gap-4 py-4">
                <div className="grid gap-2">
                  <Label
                    htmlFor="name"
                    className="text-orange-700 dark:text-orange-300"
                  >
                    Name <span aria-hidden="true">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="name"
                      required
                      aria-required="true"
                      aria-invalid={Boolean(editorErrors.name)}
                      aria-describedby={editorErrors.name ? "name-error" : undefined}
                      autoComplete="off"
                      value={editingItem.name}
                      onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                      className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400"
                    />
                    {editorErrors.name && <p id="name-error" className="text-xs text-destructive">{editorErrors.name}</p>}
                    {(isLoadingSuggestions || nameSuggestions.length > 0) && (
                      <div className="absolute z-20 mt-2 max-h-56 w-full overflow-y-auto rounded-xl border border-orange-200 bg-background p-1 shadow-lg">
                        {isLoadingSuggestions && <p className="px-3 py-2 text-sm text-muted-foreground">Searching inventory history...</p>}
                        {nameSuggestions.map((suggestion) => (
                          <button
                            key={`${suggestion.sku}-${suggestion.name}`}
                            type="button"
                            className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                            onClick={() => {
                              setEditingItem({ ...editingItem, ...suggestion, id: editingItem.id, quantity: editingItem.quantity });
                              setNameSuggestions([]);
                            }}
                          >
                            <span className="min-w-0 truncate font-medium">{suggestion.name}</span>
                            <span className="shrink-0 text-xs text-muted-foreground">{suggestion.sku || "No SKU"} · {suggestion.category}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label
                      htmlFor="sku"
                      className="text-orange-700 dark:text-orange-300"
                    >
                      SKU
                    </Label>
                    <Input
                      id="sku"
                      required
                      aria-required="true"
                      aria-invalid={Boolean(editorErrors.sku)}
                      aria-describedby={editorErrors.sku ? "sku-error" : undefined}
                      value={editingItem.sku}
                      onChange={(e) =>
                        setEditingItem({ ...editingItem, sku: e.target.value })
                      }
                      className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400"
                    />
                    {editorErrors.sku && <p id="sku-error" className="text-xs text-destructive">{editorErrors.sku}</p>}
                  </div>
                  <div className="grid gap-2">
                    <Label
                      htmlFor="category"
                      className="text-orange-700 dark:text-orange-300"
                    >
                      Category
                    </Label>
                    <Select
                      value={editingItem.category}
                      onValueChange={(value) =>
                        setEditingItem({
                          ...editingItem,
                          category: value as
                            | "ingredient"
                            | "beverage"
                            | "supply",
                        })
                      }
                    >
                      <SelectTrigger className="rounded-2xl border-orange-200 dark:border-orange-700 bg-white/50 dark:bg-gray-800/50">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ingredient">Ingredient</SelectItem>
                        <SelectItem value="beverage">Beverage</SelectItem>
                        <SelectItem value="supply">Supply</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2 sm:col-span-2">
                    <Label htmlFor="departmentScope" className="text-orange-700 dark:text-orange-300">
                      Department Scope (controls Housekeeping &amp; Store visibility)
                    </Label>
                    <Select
                      value={editingItem.departmentScope || "shared"}
                      onValueChange={(value) =>
                        setEditingItem({
                          ...editingItem,
                          departmentScope: value as NonNullable<InventoryItem["departmentScope"]>,
                        })
                      }
                    >
                      <SelectTrigger id="departmentScope" className="rounded-2xl border-orange-200 dark:border-orange-700 bg-white/50 dark:bg-gray-800/50">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="housekeeping">Housekeeping Only (Soaps, Tissue, Detergents)</SelectItem>
                        <SelectItem value="shared">Shared (Housekeeping + Kitchen / Store)</SelectItem>
                        <SelectItem value="restaurant">Restaurant / Bar</SelectItem>
                        <SelectItem value="kitchen">Kitchen Only</SelectItem>
                        <SelectItem value="hotel">Hotel Operations</SelectItem>
                        <SelectItem value="operations">Technical Operations</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="rounded-2xl border border-orange-200 bg-orange-50/60 p-4 dark:border-orange-700 dark:bg-orange-950/20">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-orange-200/60 pb-2.5 dark:border-orange-800/60">
                    <div>
                      <p className="text-sm font-semibold text-orange-900 dark:text-orange-100">
                        Stock & Unit Pricing
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Track inventory by individual units. Enable bulk packaging only if purchased in crates, cases, or boxes.
                      </p>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-orange-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-orange-900 shadow-sm transition hover:bg-orange-100/50 dark:border-orange-700 dark:bg-gray-800 dark:text-orange-100">
                      <input
                        type="checkbox"
                        checked={useBulkPackaging}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setUseBulkPackaging(checked);
                          if (!checked) {
                            setEditingItem((prev) => {
                              if (!prev) return prev;
                              const unitCost = Number(prev.costPerItem || 0) > 0 ? prev.costPerItem : (Number(prev.cost || 0) > 0 && Number(prev.quantity || 0) > 0 ? (Number(prev.cost) / Number(prev.quantity)).toFixed(2) : prev.cost);
                              const totalCost = (Number(unitCost || 0) * Number(prev.quantity || 0)).toFixed(2);
                              return {
                                ...prev,
                                containerUnit: "",
                                quantityPerContainer: "1",
                                containerCount: prev.quantity || "1",
                                costPerContainer: unitCost,
                                costPerItem: unitCost,
                                cost: totalCost,
                              };
                            });
                          } else {
                            setEditingItem((prev) => {
                              if (!prev) return prev;
                              const defaultContainer = prev.containerUnit || "crate";
                              const perContainer = Number(prev.quantityPerContainer || 0) > 1 ? prev.quantityPerContainer : "24";
                              const count = Number(prev.containerCount || 0) > 0 ? prev.containerCount : "1";
                              const qty = (Number(count) * Number(perContainer)).toString();
                              const costPerCont = Number(prev.costPerContainer || 0) > 0 ? prev.costPerContainer : (Number(prev.cost || 0) > 0 ? prev.cost : "60.00");
                              const perItem = (Number(costPerCont) / Number(perContainer)).toFixed(2);
                              const totalCost = (Number(costPerCont) * Number(count)).toFixed(2);
                              return {
                                ...prev,
                                containerUnit: defaultContainer,
                                quantityPerContainer: perContainer,
                                containerCount: count,
                                costPerContainer: costPerCont,
                                costPerItem: perItem,
                                cost: totalCost,
                                quantity: qty,
                              };
                            });
                          }
                        }}
                        className="h-4 w-4 rounded border-orange-300 text-orange-600 focus:ring-orange-500 dark:border-orange-600 dark:bg-gray-800"
                      />
                      <span>Bulk packaging (crates, cases, boxes)</span>
                    </label>
                  </div>

                  {/* Primary Stock Fields (Always Visible) */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="grid gap-1.5">
                      <Label htmlFor="stockUnit" className="text-orange-700 dark:text-orange-300">
                        Stock unit (how item is counted)
                      </Label>
                      <UnitSelect
                        value={editingItem.unit || "unit"}
                        onChange={(value) => {
                          const newUnit = String(value) || "unit";
                          setEditingItem({
                            ...editingItem,
                            unit: newUnit,
                            ...(!useChefConversion ? { recipeUnit: newUnit, conversionRatio: "1", chefYieldPerStockUnit: "" } : {}),
                          });
                        }}
                        placeholder="Bottle, can, piece, kg, unit..."
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="stockQuantity" className="text-orange-700 dark:text-orange-300">
                        Current stock ({editingItem.unit || "units"})
                      </Label>
                      <Input
                        id="stockQuantity"
                        type="number"
                        min="0"
                        step="0.0001"
                        aria-invalid={Boolean(editorErrors.quantity)}
                        aria-describedby={editorErrors.quantity ? "quantity-error" : undefined}
                        value={editingItem.quantity}
                        onChange={(e) => {
                          const qty = e.target.value;
                          setEditingItem((prev) => {
                            if (!prev) return prev;
                            const unitCost = Number(prev.costPerItem || 0);
                            const total = unitCost > 0 ? (Number(qty || 0) * unitCost).toFixed(2) : prev.cost;
                            return { ...prev, quantity: qty, cost: total };
                          });
                        }}
                      />
                      {editorErrors.quantity && <p id="quantity-error" className="text-xs text-destructive">{editorErrors.quantity}</p>}
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="unitCost" className="text-orange-700 dark:text-orange-300">
                        Cost per {editingItem.unit || "unit"} (₵)
                      </Label>
                      <Input
                        id="unitCost"
                        type="number"
                        min="0"
                        step="0.01"
                        value={editingItem.costPerItem || ""}
                        readOnly={useBulkPackaging}
                        disabled={useBulkPackaging}
                        className={useBulkPackaging ? "bg-orange-100/50 dark:bg-orange-950/40 opacity-80 cursor-not-allowed" : ""}
                        onChange={(e) => {
                          const unitCost = e.target.value;
                          setEditingItem((prev) => {
                            if (!prev) return prev;
                            const total = (Number(unitCost || 0) * Number(prev.quantity || 0)).toFixed(2);
                            return { ...prev, costPerItem: unitCost, cost: total, costPerContainer: unitCost };
                          });
                        }}
                      />
                    </div>
                  </div>

                  {/* Bulk Packaging Panel (Conditional) */}
                  {useBulkPackaging && (
                    <div className="mt-3.5 rounded-xl border border-orange-300/80 bg-white/70 p-3 dark:border-orange-700 dark:bg-gray-900/50">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-orange-800 dark:text-orange-300">
                        Bulk Packaging Setup
                      </p>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div className="grid gap-1.5">
                          <Label htmlFor="containerUnit" className="text-xs text-orange-700 dark:text-orange-300">
                            Container / purchase unit
                          </Label>
                          <UnitSelect
                            value={editingItem.containerUnit || ""}
                            onChange={(value) => setEditingItem({ ...editingItem, containerUnit: String(value) })}
                            placeholder="Crate, box, sack..."
                          />
                        </div>
                        <div className="grid gap-1.5">
                          <Label htmlFor="quantityPerContainer" className="text-xs text-orange-700 dark:text-orange-300">
                            {editingItem.unit || "Units"} per container
                          </Label>
                          <Input
                            id="quantityPerContainer"
                            type="number"
                            min="0.001"
                            step="any"
                            value={editingItem.quantityPerContainer || ""}
                            onChange={(e) => {
                              const per = e.target.value;
                              const count = Number(editingItem.containerCount || 0);
                              const perItem = Number(editingItem.costPerContainer || 0) / Math.max(Number(per || 0), 1);
                              const totalCost = Number(editingItem.costPerContainer || 0) * count;
                              const newQty = (count * Number(per || 0)).toString();
                              setEditingItem({
                                ...editingItem,
                                quantityPerContainer: per,
                                costPerItem: perItem.toFixed(2),
                                cost: totalCost.toFixed(2),
                                quantity: count > 0 && Number(per) > 0 ? newQty : editingItem.quantity,
                              });
                            }}
                          />
                        </div>
                        <div className="grid gap-1.5">
                          <Label htmlFor="containerCount" className="text-xs text-orange-700 dark:text-orange-300">
                            Container count
                          </Label>
                          <Input
                            id="containerCount"
                            type="number"
                            min="0"
                            step="any"
                            value={editingItem.containerCount || ""}
                            onChange={(e) => {
                              const count = e.target.value;
                              const perContainer = Number(editingItem.quantityPerContainer || 0);
                              const perItem = Number(editingItem.costPerContainer || 0) / Math.max(perContainer, 1);
                              const totalCost = Number(editingItem.costPerContainer || 0) * Number(count || 0);
                              const newQty = (Number(count || 0) * perContainer).toString();
                              setEditingItem({
                                ...editingItem,
                                containerCount: count,
                                costPerItem: perItem.toFixed(2),
                                cost: totalCost.toFixed(2),
                                quantity: Number(count) > 0 && perContainer > 0 ? newQty : editingItem.quantity,
                              });
                            }}
                          />
                        </div>
                        <div className="grid gap-1.5">
                          <Label htmlFor="costPerContainer" className="text-xs text-orange-700 dark:text-orange-300">
                            Cost per container (₵)
                          </Label>
                          <Input
                            id="costPerContainer"
                            type="number"
                            min="0"
                            step="0.01"
                            value={editingItem.costPerContainer || ""}
                            onChange={(e) => {
                              const costPerContainer = e.target.value;
                              const perItem = Number(costPerContainer || 0) / Math.max(Number(editingItem.quantityPerContainer || 0), 1);
                              const count = Number(editingItem.containerCount || 0);
                              setEditingItem({
                                ...editingItem,
                                costPerContainer,
                                costPerItem: perItem.toFixed(2),
                                cost: String(Number((perItem * Number(editingItem.quantityPerContainer || 0) * count).toFixed(2)) || 0),
                              });
                            }}
                          />
                        </div>
                      </div>
                      <p className="mt-2.5 text-xs text-muted-foreground">
                        Packaging summary: <strong>{editingItem.containerCount || "0"} {editingItem.containerUnit || "containers"}</strong> × <strong>{editingItem.quantityPerContainer || "1"} {editingItem.unit || "units"}</strong> = <strong>{editingItem.quantity || "0"} {editingItem.unit || "units"}</strong> in stock (₵{editingItem.costPerItem || "0"}/{editingItem.unit || "unit"}).
                      </p>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-orange-200/60 pt-2.5 text-xs text-muted-foreground dark:border-orange-800/60">
                    <span>
                      Total Stock: <strong>{editingItem.quantity || "0"} {editingItem.unit || "units"}</strong>
                    </span>
                    <span>
                      Total Inventory Value: <strong>₵{Number(editingItem.cost || 0).toFixed(2)}</strong>
                    </span>
                  </div>
                </div>
                {/* Recipe & Portion Conversion (Optional Density / Custom Yield — primary setup lives in Menu Management) */}
                <div className="rounded-2xl border border-orange-200 bg-orange-50/60 p-3 dark:border-orange-700 dark:bg-orange-950/20">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="mb-0.5 text-sm font-medium text-orange-800 dark:text-orange-200">
                        Recipe & Portion Conversion (Optional)
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Recipe units are managed directly inside Menu Management. Expand only if this item needs cross-dimension density or custom portion yield.
                      </p>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-orange-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-orange-900 shadow-sm transition hover:bg-orange-100/50 dark:border-orange-700 dark:bg-gray-800 dark:text-orange-100">
                      <input
                        type="checkbox"
                        checked={useChefConversion}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setUseChefConversion(checked);
                          if (!checked) {
                            setEditingItem((prev) => {
                              if (!prev) return prev;
                              return {
                                ...prev,
                                recipeUnit: prev.unit || "unit",
                                conversionRatio: "1",
                                chefYieldPerStockUnit: "",
                                densityGPerMl: "",
                                conversionType: "standard",
                              };
                            });
                          }
                        }}
                        className="h-4 w-4 rounded border-orange-300 text-orange-600 focus:ring-orange-500 dark:border-orange-600 dark:bg-gray-800"
                      />
                      <span>Set density / custom yield</span>
                    </label>
                  </div>

                  {useChefConversion && (
                    <div className="mt-3 grid grid-cols-1 gap-3 border-t border-orange-200/60 pt-3 dark:border-orange-800/60 sm:grid-cols-2">
                      <div className="grid gap-1.5">
                        <Label htmlFor="densityGPerMl" className="text-xs text-orange-700 dark:text-orange-300">
                          Density (g/ml, optional)
                        </Label>
                        <Input
                          id="densityGPerMl"
                          type="number"
                          step="0.01"
                          min="0.01"
                          placeholder="e.g. 0.92 for cooking oil, 1.42 for honey"
                          aria-invalid={Boolean(editorErrors.densityGPerMl)}
                          value={editingItem.densityGPerMl || ""}
                          onChange={(e) => setEditingItem({ ...editingItem, densityGPerMl: e.target.value })}
                        />
                        <p className="text-xs text-muted-foreground">
                          Only needed when converting mass ↔ liquid volume (Water ≈ 1.0, Oil ≈ 0.92, Honey ≈ 1.42).
                        </p>
                        {editorErrors.densityGPerMl && <p className="text-xs text-destructive">{editorErrors.densityGPerMl}</p>}
                      </div>
                      <div className="grid gap-1.5">
                        <Label htmlFor="chefYieldPerStockUnit" className="text-xs text-orange-700 dark:text-orange-300">
                          Custom Portions per {editingItem.unit || "unit"} (optional)
                        </Label>
                        <Input
                          id="chefYieldPerStockUnit"
                          type="number"
                          min="0.0001"
                          step="any"
                          placeholder="e.g. 20 slices per loaf, 30 scoops per tub"
                          aria-invalid={Boolean(editorErrors.chefYieldPerStockUnit)}
                          value={editingItem.chefYieldPerStockUnit || ""}
                          onChange={(e) => setEditingItem({ ...editingItem, chefYieldPerStockUnit: e.target.value })}
                        />
                        <p className="text-xs text-muted-foreground">
                          Only needed for non-standard portions (slices, scoops, ladles, pinches, or dry spoons).
                        </p>
                        {editorErrors.chefYieldPerStockUnit && <p className="text-xs text-destructive">{editorErrors.chefYieldPerStockUnit}</p>}
                      </div>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label
                      htmlFor="reorderLevel"
                      className="text-orange-700 dark:text-orange-300"
                    >
                      Reorder Level ({editingItem.unit || "units"})
                    </Label>
                    <Input
                      id="reorderLevel"
                      type="number"
                      aria-invalid={Boolean(editorErrors.reorderLevel)}
                      aria-describedby={editorErrors.reorderLevel ? "reorder-level-error" : undefined}
                      value={editingItem.reorderLevel}
                      onChange={(e) =>
                        setEditingItem({
                          ...editingItem,
                          reorderLevel: e.target.value,
                        })
                      }
                      className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400"
                    />
                    {editorErrors.reorderLevel && <p id="reorder-level-error" className="text-xs text-destructive">{editorErrors.reorderLevel}</p>}
                  </div>
                  <div className="grid gap-2">
                    <Label
                      htmlFor="cost"
                      className="text-orange-700 dark:text-orange-300"
                    >
                      Total packaging cost (₵)
                    </Label>
                    <Input
                      id="cost"
                      type="number"
                      value={editingItem.cost}
                      readOnly
                      aria-readonly="true"
                      className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400"
                    />
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label
                    htmlFor="supplier"
                    className="text-orange-700 dark:text-orange-300"
                  >
                    Supplier (Optional)
                  </Label>
                  <Input
                    id="supplier"
                    value={editingItem.supplier}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        supplier: e.target.value,
                      })
                    }
                    className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400"
                  />
                </div>
              </div>

              </div>
            )}

            <DialogFooter className="flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
              <Button
                variant="outline"
                onClick={() => handleEditorOpenChange(false)}
                disabled={isSavingItem}
                className="w-full rounded-2xl border-orange-200 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20 sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                onClick={handleSaveItem}
                disabled={isSavingItem}
                aria-busy={isSavingItem}
                className="w-full rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 text-white shadow-lg hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 sm:w-auto"
              >
                <Save className="mr-2 h-4 w-4" />
                {isSavingItem ? "Saving..." : isNewItem ? "Add Item" : "Save Changes"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(topUpHistoryItem)} onOpenChange={(open) => { if (!open) { setTopUpHistoryItem(null); setTopUpHistory([]); } }}>
          <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-3xl rounded-2xl sm:rounded-3xl p-3.5 sm:p-6">
            <DialogHeader><DialogTitle>Top-up history</DialogTitle><DialogDescription>Immutable stock replenishment records for {topUpHistoryItem?.name ?? "this item"}. Timestamps are shown in UTC.</DialogDescription></DialogHeader>
            <div className="max-h-[55vh] overflow-y-auto rounded-2xl border">
              {isLoadingTopUpHistory ? (
                <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />Loading history...
                </div>
              ) : topUpHistory.length === 0 ? (
                <p className="p-8 text-center text-sm text-muted-foreground">No top-ups recorded yet.</p>
              ) : (
                <div className="divide-y">
                  {topUpHistory.map((entry) => {
                    const status = entry.status ?? "pending_review";
                    return (
                      <div key={entry.id} className="grid gap-2 p-4 text-sm sm:grid-cols-[1fr_auto] sm:items-center">
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="font-semibold">{entry.quantity_before} + {entry.quantity_added} = {entry.quantity_after} {topUpHistoryItem?.unit}</p>
                            {status === "approved" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">Approved</span>
                            ) : status === "disapproved" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-800 dark:bg-rose-950/40 dark:text-rose-300">Reverted</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Pending Review</span>
                            )}
                          </div>
                          <p className="text-muted-foreground">{entry.reason || "Manual stock top-up"}</p>
                          <p className="text-xs text-muted-foreground">Staff ID: {entry.performed_by || "Unavailable"} · Role: {entry.performed_by_role || "Unavailable"}</p>
                          <p className="text-xs text-muted-foreground">Price: {entry.purchase_packaging_price_before ?? "—"} → {entry.purchase_packaging_price_after ?? "—"}</p>
                          {entry.review_notes && <p className="text-xs text-amber-700 dark:text-amber-300">Review note: {entry.review_notes} (by {entry.reviewed_by_name || "Manager"})</p>}
                          {entry.evidence_pathname && (
                            <div className="mt-1">
                              <button
                                type="button"
                                onClick={() => setHistoryEvidenceModalUrl(`/api/inventory/evidence?pathname=${encodeURIComponent(entry.evidence_pathname!)}`)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300 transition-colors"
                              >
                                <ImageIcon className="h-3.5 w-3.5" /> View Evidence Photo
                              </button>
                            </div>
                          )}
                          <p className="break-all text-[11px] text-muted-foreground/70">Correlation: {entry.correlation_id || "Unavailable"} · Idempotency: {entry.idempotency_key || "Unavailable"}</p>
                        </div>
                        <div className="text-left text-xs text-muted-foreground sm:text-right">
                          <p>{new Date(entry.performed_at).toISOString().replace("T", " ").replace(".000Z", " UTC")}</p>
                          <p>{entry.performed_by_name || "Authenticated user"}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(topUpItem)} onOpenChange={(open) => { if (!open && !isSubmittingTopUp) { setTopUpItem(null); setTopUpQuantity(""); setTopUpPurchaseUnit(""); setTopUpReason(""); setTopUpPurchasePackagingPrice(""); setTopUpEvidence(null); setTopUpEvidencePreview(null); } }}>
          <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-md rounded-2xl sm:rounded-3xl border-emerald-200 dark:border-emerald-800 p-3.5 sm:p-6">
            <DialogHeader><DialogTitle>Top up stock</DialogTitle><DialogDescription>Add quantity to {topUpItem?.name ?? "this item"}. The update, evidence, and immutable audit record are saved atomically.</DialogDescription></DialogHeader>
            {(() => {
              const stockUnit = topUpItem?.unit || "units";
              const unitChoices: Array<{ value: string; label: string }> = [
                { value: stockUnit, label: `${stockUnit} (stock unit)` },
              ];
              if (
                topUpItem?.containerUnit &&
                topUpItem.containerUnit.trim().toLowerCase() !== stockUnit.trim().toLowerCase() &&
                Number(topUpItem.quantityPerContainer ?? 0) > 0
              ) {
                unitChoices.push({
                  value: topUpItem.containerUnit,
                  label: `${topUpItem.containerUnit} (= ${topUpItem.quantityPerContainer} ${stockUnit})`,
                });
              }
              const stockDim = getInventoryUnitDimension(stockUnit);
              const hasDensity = Number(topUpItem?.densityGPerMl ?? 0) > 0;
              if (stockDim === "mass" || (stockDim === "volume" && hasDensity)) {
                for (const extra of ["t", "kg", "g", "mg", "lb", "oz"]) {
                  if (!unitChoices.some((c) => c.value.toLowerCase() === extra)) {
                    unitChoices.push({ value: extra, label: getInventoryUnitLabel(extra) });
                  }
                }
              }
              if (stockDim === "volume" || (stockDim === "mass" && hasDensity)) {
                for (const extra of ["l", "dl", "cl", "ml", "gal", "imp_gal", "qt", "pt", "fl_oz"]) {
                  if (!unitChoices.some((c) => c.value.toLowerCase() === extra)) {
                    unitChoices.push({ value: extra, label: getInventoryUnitLabel(extra) });
                  }
                }
              }
              const activePurchaseUnit = topUpPurchaseUnit || stockUnit;
              const parsedQty = Number(topUpQuantity);
              const convertedStockAdd =
                topUpItem && Number.isFinite(parsedQty) && parsedQty > 0
                  ? getPurchaseToStockQuantity(parsedQty, activePurchaseUnit, stockUnit, {
                      containerUnit: topUpItem.containerUnit || null,
                      quantityPerContainer: topUpItem.quantityPerContainer ? Number(topUpItem.quantityPerContainer) : null,
                      densityGPerMl: topUpItem.densityGPerMl ? Number(topUpItem.densityGPerMl) : null,
                    })
                  : null;
              const isUnitIncompatible =
                Boolean(topUpQuantity) && Number.isFinite(parsedQty) && parsedQty > 0 && convertedStockAdd === null;

              return (
                <>
                  <div className="grid gap-4 py-2">
                    <div className="rounded-2xl bg-emerald-50 p-4 text-sm dark:bg-emerald-950/30"><span className="text-muted-foreground">Current balance</span><p className="text-xl font-semibold">{topUpItem?.quantity ?? "0"} {stockUnit}</p></div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="grid gap-2">
                        <Label htmlFor="top-up-quantity">Quantity to add</Label>
                        <Input id="top-up-quantity" type="number" min="0.001" step="any" value={topUpQuantity} onChange={(event) => setTopUpQuantity(event.target.value)} placeholder="Enter quantity" autoFocus />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor="top-up-unit">Purchase unit</Label>
                        <UnitSelect
                          value={activePurchaseUnit}
                          onChange={(val) => setTopUpPurchaseUnit(String(val) || stockUnit)}
                          allowedValues={unitChoices.map((choice) => choice.value)}
                          customLabels={Object.fromEntries(unitChoices.map((choice) => [choice.value, choice.label]))}
                          placeholder="Search purchase unit..."
                        />
                      </div>
                    </div>
                    {convertedStockAdd !== null && activePurchaseUnit.toLowerCase() !== stockUnit.toLowerCase() && (
                      <p className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/20 dark:text-emerald-200">
                        Conversion: {parsedQty} {activePurchaseUnit} = +{Number(convertedStockAdd.toFixed(4)).toLocaleString()} {stockUnit}
                      </p>
                    )}
                    {isUnitIncompatible && (
                      <p className="text-xs text-destructive">
                        Cannot convert {activePurchaseUnit} to {stockUnit}.
                      </p>
                    )}
                    <div className="grid gap-2"><Label htmlFor="top-up-reason">Reason {canEditTopUpPrice && topUpPurchasePackagingPrice ? <span className="font-medium text-orange-600 dark:text-orange-400">* (required for price change)</span> : "(optional)"}</Label><Input id="top-up-reason" value={topUpReason} onChange={(event) => setTopUpReason(event.target.value)} placeholder="Purchase, delivery, adjustment..." maxLength={500} /></div>
                    {canEditTopUpPrice && (
                      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-800 dark:bg-emerald-950/20"><p className="mb-2 text-sm font-medium">Purchase Packaging</p><Label htmlFor="top-up-packaging-price">Change Price (₵)</Label><Input id="top-up-packaging-price" type="number" min="0" step="0.01" value={topUpPurchasePackagingPrice} onChange={(event) => setTopUpPurchasePackagingPrice(event.target.value)} placeholder="Leave blank to keep current price" /><p className="mt-2 text-xs text-muted-foreground">Only the purchase packaging price is changed here. Explain a market increase in the reason field.</p></div>
                    )}
                    <div className="grid gap-2">
                      <Label htmlFor="top-up-evidence" className="flex items-center gap-1.5 text-xs font-semibold">
                        <ImageIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        Delivery note / Receipt / Photo evidence <span className="font-normal text-muted-foreground">(optional)</span>
                      </Label>
                      <Input
                        id="top-up-evidence"
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(event) => {
                          const file = event.target.files?.[0] || null;
                          setTopUpEvidence(file);
                          if (file) {
                            setTopUpEvidencePreview(URL.createObjectURL(file));
                          } else {
                            setTopUpEvidencePreview(null);
                          }
                        }}
                      />
                      {topUpEvidencePreview && (
                        <div className="relative mt-1 inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-2 dark:border-emerald-800 dark:bg-emerald-950/20">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={topUpEvidencePreview}
                            alt="Evidence preview"
                            className="h-16 w-16 rounded-lg object-cover border"
                          />
                          <div className="text-xs">
                            <p className="font-medium text-emerald-900 dark:text-emerald-200">{topUpEvidence?.name}</p>
                            <p className="text-muted-foreground">{topUpEvidence ? `${(topUpEvidence.size / 1024).toFixed(1)} KB` : ""}</p>
                            <button
                              type="button"
                              onClick={() => {
                                setTopUpEvidence(null);
                                setTopUpEvidencePreview(null);
                              }}
                              className="mt-1 text-xs text-rose-600 hover:underline font-medium"
                            >
                              Remove photo
                            </button>
                          </div>
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground">Attach a photo of the delivery invoice or receipt for management verification.</p>
                    </div>
                    <p className="text-sm text-muted-foreground">New balance: <strong>{convertedStockAdd !== null ? Number((Number(topUpItem?.quantity ?? 0) + convertedStockAdd).toFixed(4)).toLocaleString() : topUpItem?.quantity ?? "0"} {stockUnit}</strong></p>
                  </div>
                  <DialogFooter className="gap-2 sm:gap-0"><Button variant="outline" className="rounded-2xl" onClick={() => setTopUpItem(null)} disabled={isSubmittingTopUp}>Cancel</Button><Button onClick={handleTopUp} disabled={isSubmittingTopUp || !topUpQuantity || isUnitIncompatible} className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 text-white shadow-md hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 font-semibold">{isSubmittingTopUp ? "Adding stock..." : "Top up stock"}</Button></DialogFooter>
                </>
              );
            })()}
          </DialogContent>
        </Dialog>

        {/* History Evidence Photo Modal */}
        <Dialog open={Boolean(historyEvidenceModalUrl)} onOpenChange={(open) => !open && setHistoryEvidenceModalUrl(null)}>
          <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-xl rounded-2xl sm:rounded-3xl p-4 sm:p-6">
            <DialogHeader>
              <DialogTitle>Stock Replenishment Evidence</DialogTitle>
              <DialogDescription>Delivery note, invoice, or goods photo recorded during stock replenishment.</DialogDescription>
            </DialogHeader>
            {historyEvidenceModalUrl && (
              <div className="mt-2 flex max-h-[65vh] items-center justify-center overflow-auto rounded-2xl border bg-muted/30 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={historyEvidenceModalUrl} alt="Evidence" className="max-h-[60vh] w-auto rounded-xl object-contain shadow-md" />
              </div>
            )}
            <DialogFooter className="mt-4">
              <Button variant="outline" onClick={() => setHistoryEvidenceModalUrl(null)} className="rounded-2xl">Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
    </div>
  );
}

export default function InventoryPage() {
  return (
    <RoleGuard section="inventory">
      <InventoryContent />
    </RoleGuard>
  );
}
