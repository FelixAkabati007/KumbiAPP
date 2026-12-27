"use client";

import { useCallback, useEffect, useState } from "react";
import { PackageCheck, PackageMinus, Plus, Settings2, Sparkles, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UnitSelect } from "@/components/ui/unit-select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

export interface ScopedSupplyItem {
  id: string;
  name: string;
  category: string;
  department_scope: string;
  quantity: string | number;
  unit: string;
  container_unit?: string | null;
  quantity_per_container?: string | number | null;
  reorder_level?: string | number | null;
}

export interface RoomKitItem {
  id: string;
  kit_name: string;
  task_type: string;
  inventory_id: string;
  quantity: string | number;
  unit: string;
  item_name: string;
  available_quantity: string | number;
  stock_unit: string;
}

export interface SupplyMovement {
  id: string;
  inventory_id: string;
  item_name: string;
  stock_unit: string;
  quantity_delta: string | number;
  source_type: string;
  reason?: string | null;
  actor_name?: string | null;
  metadata?: {
    roomNumber?: string | null;
    department?: string | null;
    enteredQuantity?: number;
    enteredUnit?: string;
    recipientName?: string | null;
  } | null;
  created_at: string;
}

interface HousekeepingTaskSummary {
  id: string;
  room_number: string;
  task_type: string;
  status: string;
}

interface DeductDraftLine {
  inventoryId: string;
  quantity: string;
  unit: string;
}

interface HousekeepingSuppliesPanelProps {
  advancedMode: boolean;
  userRole?: string;
  tasks: HousekeepingTaskSummary[];
  selectedTaskForSupplies?: HousekeepingTaskSummary | null;
  completeTaskAfterDeduct?: boolean;
  onClearSelectedTask?: () => void;
  onSuppliesDeducted?: () => Promise<void> | void;
}

export function HousekeepingSuppliesPanel({
  advancedMode,
  userRole,
  tasks,
  selectedTaskForSupplies,
  completeTaskAfterDeduct = false,
  onClearSelectedTask,
  onSuppliesDeducted,
}: HousekeepingSuppliesPanelProps) {
  const { toast } = useToast();
  const [supplies, setSupplies] = useState<ScopedSupplyItem[]>([]);
  const [kits, setKits] = useState<RoomKitItem[]>([]);
  const [movements, setMovements] = useState<SupplyMovement[]>([]);
  const [loading, setLoading] = useState(true);

  const [deductOpen, setDeductOpen] = useState(false);
  const [deductTaskId, setDeductTaskId] = useState("");
  const [deductUsageArea, setDeductUsageArea] = useState<
    "room_cleaning" | "laundry" | "front_desk" | "shift_refill"
  >("room_cleaning");
  const [deductNotes, setDeductNotes] = useState("");
  const [deductLines, setDeductLines] = useState<DeductDraftLine[]>([]);
  const [managerSkipSupplies, setManagerSkipSupplies] = useState(false);
  const [managerSkipReason, setManagerSkipReason] = useState("");
  const [submittingDeduct, setSubmittingDeduct] = useState(false);

  const [kitDialogOpen, setKitDialogOpen] = useState(false);
  const [kitLines, setKitLines] = useState<DeductDraftLine[]>([]);
  const [savingKit, setSavingKit] = useState(false);

  const isManager = ["admin", "manager", "hotelManager"].includes(userRole || "");
  const canDeductSupplies = advancedMode || isManager || userRole === "frontDesk";

  const loadSupplies = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/hotels/housekeeping/supplies", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setSupplies(Array.isArray(data.supplies) ? data.supplies : []);
      setKits(Array.isArray(data.kits) ? data.kits : []);
      setMovements(Array.isArray(data.recentMovements) ? data.recentMovements : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSupplies();
  }, [loadSupplies]);

  // Open pre-populated modal when parent task card clicks "Use Supplies"
  useEffect(() => {
    if (!selectedTaskForSupplies) return;
    setDeductTaskId(selectedTaskForSupplies.id);
    setDeductUsageArea("room_cleaning");
    if (kits.length > 0) {
      setDeductLines(
        kits.map((k) => ({
          inventoryId: k.inventory_id,
          quantity: String(Number(k.quantity)),
          unit: k.unit || k.stock_unit || "unit",
        })),
      );
    } else if (supplies.length > 0) {
      setDeductLines([{ inventoryId: supplies[0].id, quantity: "1", unit: supplies[0].unit || "unit" }]);
    }
    setDeductNotes(`Supplies used for Room ${selectedTaskForSupplies.room_number} (${selectedTaskForSupplies.task_type})`);
    setDeductOpen(true);
  }, [selectedTaskForSupplies, kits, supplies]);

  const openBlankDeductDialog = (useKit: boolean) => {
    setDeductTaskId("");
    setDeductUsageArea("room_cleaning");
    setDeductNotes("");
    if (useKit && kits.length > 0) {
      setDeductLines(
        kits.map((k) => ({
          inventoryId: k.inventory_id,
          quantity: String(Number(k.quantity)),
          unit: k.unit || k.stock_unit || "unit",
        })),
      );
    } else if (supplies.length > 0) {
      setDeductLines([{ inventoryId: supplies[0].id, quantity: "1", unit: supplies[0].unit || "unit" }]);
    } else {
      setDeductLines([]);
    }
    setDeductOpen(true);
  };

  const openKitConfigDialog = (extraSupply?: ScopedSupplyItem) => {
    const baseLines: DeductDraftLine[] =
      kits.length > 0
        ? kits.map((k) => ({
            inventoryId: k.inventory_id,
            quantity: String(Number(k.quantity)),
            unit: k.unit || k.stock_unit || "unit",
          }))
        : extraSupply
          ? []
          : supplies.slice(0, 3).map((s) => ({
              inventoryId: s.id,
              quantity: "1",
              unit: s.unit || "unit",
            }));
    if (extraSupply && !baseLines.some((l) => l.inventoryId === extraSupply.id)) {
      baseLines.push({
        inventoryId: extraSupply.id,
        quantity: "1",
        unit: extraSupply.unit || "unit",
      });
    }
    setKitLines(baseLines);
    setKitDialogOpen(true);
  };

  const submitDeduction = async () => {
    const shouldCompleteAtomically = Boolean(completeTaskAfterDeduct && deductTaskId);
    if (shouldCompleteAtomically && isManager && managerSkipSupplies) {
      if (managerSkipReason.trim().length < 3) {
        toast({
          title: "Exception reason required",
          description: "Explain why no supplies were needed (e.g. Guest declined amenities / Inspection only).",
          variant: "destructive",
        });
        return;
      }
      setSubmittingDeduct(true);
      try {
        const res = await fetch(`/api/hotels/housekeeping/${deductTaskId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: "completed",
            noSuppliesReason: managerSkipReason.trim(),
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          toast({ title: data?.error || "Could not complete task", variant: "destructive" });
          return;
        }
        toast({ title: "Task marked done (audited manager exception)" });
        window.dispatchEvent(new Event("housekeepingUpdated"));
        window.dispatchEvent(new Event("roomStatusUpdated"));
        setDeductOpen(false);
        setManagerSkipSupplies(false);
        setManagerSkipReason("");
        onClearSelectedTask?.();
        await Promise.all([loadSupplies(), onSuppliesDeducted?.()]);
      } finally {
        setSubmittingDeduct(false);
      }
      return;
    }

    const validLines = deductLines
      .map((l) => ({
        inventoryId: l.inventoryId,
        quantity: Number(l.quantity),
        unit: l.unit,
      }))
      .filter((l) => l.inventoryId && Number.isFinite(l.quantity) && l.quantity > 0);

    if (validLines.length === 0) {
      toast({ title: "Add at least one valid supply line", variant: "destructive" });
      return;
    }

    setSubmittingDeduct(true);
    try {
      const endpoint = shouldCompleteAtomically
        ? `/api/hotels/housekeeping/${deductTaskId}`
        : "/api/hotels/housekeeping/supplies";
      const res = await fetch(endpoint, {
        method: shouldCompleteAtomically ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          shouldCompleteAtomically
            ? {
                status: "completed",
                supplies: validLines,
              }
            : {
                taskId: deductTaskId || null,
                usageArea: deductTaskId ? undefined : deductUsageArea,
                notes: deductNotes.trim() || undefined,
                items: validLines,
              },
        ),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast({ title: data?.error || "Supply deduction failed", variant: "destructive" });
        return;
      }

      if (shouldCompleteAtomically) {
        toast({ title: "Supplies deducted & task marked completed" });
        window.dispatchEvent(new Event("housekeepingUpdated"));
        window.dispatchEvent(new Event("roomStatusUpdated"));
      } else {
        const appliedCount = Array.isArray(data?.deducted)
          ? data.deducted.filter((d: { duplicateSkipped?: boolean }) => !d.duplicateSkipped).length
          : validLines.length;
        toast({
          title: appliedCount > 0 ? "Housekeeping supplies deducted" : "Supplies already logged for this task",
        });
      }
      setDeductOpen(false);
      onClearSelectedTask?.();
      await Promise.all([loadSupplies(), onSuppliesDeducted?.()]);
    } finally {
      setSubmittingDeduct(false);
    }
  };

  const saveKitConfig = async () => {
    const valid = kitLines
      .map((l) => ({ inventoryId: l.inventoryId, quantity: Number(l.quantity), unit: l.unit || "unit" }))
      .filter((l) => l.inventoryId && Number.isFinite(l.quantity) && l.quantity > 0);
    setSavingKit(true);
    try {
      const res = await fetch("/api/hotels/housekeeping/supplies", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskType: "cleaning",
          kitName: "Standard Room Kit",
          items: valid,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast({ title: data?.error || "Failed to save room kit", variant: "destructive" });
        return;
      }
      toast({ title: "Standard Room Kit updated" });
      setKitDialogOpen(false);
      await loadSupplies();
    } finally {
      setSavingKit(false);
    }
  };

  const supplyMap = new Map(supplies.map((s) => [s.id, s]));

  return (
    <div className="space-y-4">
      <Card className="rounded-3xl border border-orange-200 bg-white/75 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg sm:text-xl">
              <PackageCheck className="h-5 w-5 text-orange-600" />
              Housekeeping Consumables &amp; Room Kits
            </CardTitle>
            <CardDescription>
              Scoped cleaning toiletries, detergents, and room supplies from Inventory (cost &amp; F&amp;B stocks stay hidden).
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {isManager && (
              <Button variant="outline" size="sm" onClick={() => openKitConfigDialog()}>
                <Settings2 className="mr-1.5 h-4 w-4" />
                Configure Standard Kit
              </Button>
            )}
            {canDeductSupplies && (
              <>
                {kits.length > 0 && (
                  <Button variant="outline" size="sm" onClick={() => openBlankDeductDialog(true)}>
                    <Sparkles className="mr-1.5 h-4 w-4 text-orange-600" />
                    Apply Standard Kit
                  </Button>
                )}
                <Button size="sm" onClick={() => openBlankDeductDialog(false)}>
                  <PackageMinus className="mr-1.5 h-4 w-4" />
                  Deduct Supplies Used
                </Button>
              </>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!canDeductSupplies && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Enable <strong>Advanced Housekeeping</strong> in System Settings to let housekeeping staff deduct room supplies directly.
            </div>
          )}

          {kits.length > 0 && (
            <div className="rounded-2xl border border-orange-200/80 bg-orange-50/50 p-3 dark:border-orange-800/70 dark:bg-orange-950/30">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-orange-800 dark:text-orange-200">
                Standard Room Cleaning Kit (Default Per Room)
              </p>
              <div className="flex flex-wrap gap-2">
                {kits.map((k) => (
                  <Badge key={k.id} variant="outline" className="bg-white/80 text-xs dark:bg-gray-900/60">
                    {Number(k.quantity)} {k.unit} {k.item_name} (Stock: {Number(k.available_quantity)} {k.stock_unit})
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {loading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Loading housekeeping supplies…</p>
          ) : supplies.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No housekeeping supplies tagged yet. Tag supply items as Housekeeping or Shared in Inventory.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {supplies.map((item) => {
                const qty = Number(item.quantity ?? 0);
                const reorder = Number(item.reorder_level ?? 0);
                const low = qty <= reorder;
                const inStandardKit = kits.some((k) => k.inventory_id === item.id);
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-3 rounded-2xl border p-3 ${
                      low
                        ? "border-red-300 bg-red-50/60 dark:border-red-800 dark:bg-red-950/30"
                        : "border-orange-200/80 bg-white/70 dark:border-orange-800/70 dark:bg-gray-900/40"
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="truncate font-medium text-sm">{item.name}</p>
                      <p className="text-xs text-muted-foreground capitalize">
                        Scope: {item.department_scope}
                        {item.container_unit && Number(item.quantity_per_container || 0) > 1
                          ? ` · 1 ${item.container_unit} = ${Number(item.quantity_per_container)} ${item.unit}`
                          : ""}
                      </p>
                      {inStandardKit ? (
                        <Badge
                          variant="outline"
                          className="border-orange-300 bg-orange-50/80 text-[10px] text-orange-800 dark:border-orange-700 dark:bg-orange-950/40 dark:text-orange-200"
                        >
                          In Standard Kit
                        </Badge>
                      ) : (
                        isManager && (
                          <button
                            type="button"
                            onClick={() => openKitConfigDialog(item)}
                            className="inline-flex items-center gap-1 rounded-full border border-orange-200 px-2 py-0.5 text-[10px] font-medium text-orange-700 hover:bg-orange-50 dark:border-orange-800 dark:text-orange-300 dark:hover:bg-orange-950/40"
                          >
                            <Plus className="h-2.5 w-2.5" /> Add to Kit
                          </button>
                        )
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`text-sm font-bold ${low ? "text-red-600 dark:text-red-400" : ""}`}>
                        {qty} {item.unit}
                      </p>
                      {low && <Badge variant="destructive" className="text-[10px]">Low Stock</Badge>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {movements.length > 0 && (
        <Card className="rounded-3xl border border-orange-200 bg-white/70 dark:border-orange-700 dark:bg-gray-800/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Recent Housekeeping Supply Deductions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {movements.slice(0, 12).map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-100 bg-white/80 px-3 py-2 dark:border-orange-800/60 dark:bg-gray-900/50"
              >
                <div>
                  <span className="font-semibold">{m.item_name}</span>:{" "}
                  <span className="font-medium text-rose-600">
                    {Number(m.quantity_delta)} {m.stock_unit}
                  </span>
                  {m.metadata?.roomNumber ? ` · Room ${m.metadata.roomNumber}` : ""}
                  {m.reason ? ` · ${m.reason}` : ""}
                </div>
                <div className="text-muted-foreground">
                  {m.actor_name || "Staff"} · {new Date(m.created_at).toLocaleString()}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Deduct Supplies Modal */}
      <Dialog
        open={deductOpen}
        onOpenChange={(open) => {
          setDeductOpen(open);
          if (!open) onClearSelectedTask?.();
        }}
      >
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:max-w-xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {completeTaskAfterDeduct && deductTaskId
                ? "Log Supplies Used & Mark Task Done"
                : "Deduct Housekeeping Supplies"}
            </DialogTitle>
            <DialogDescription>
              {completeTaskAfterDeduct && deductTaskId
                ? "Advanced Housekeeping requires deducting room supplies before marking this task done."
                : "Log soaps, tissue, detergent, or cleaning items consumed so Inventory updates atomically."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div>
              <Label htmlFor="hk-supply-task">Link to Cleaning Task (optional — prevents duplicate deductions)</Label>
              <select
                id="hk-supply-task"
                value={deductTaskId}
                onChange={(e) => setDeductTaskId(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm"
              >
                <option value="">Shift / General Housekeeping Usage (no specific task)</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    Room {t.room_number} · {t.task_type.replace(/_/g, " ")} ({t.status})
                  </option>
                ))}
              </select>
            </div>

            {!deductTaskId && (
              <div>
                <Label htmlFor="hk-usage-area">Usage Area</Label>
                <select
                  id="hk-usage-area"
                  value={deductUsageArea}
                  onChange={(e) =>
                    setDeductUsageArea(
                      e.target.value as "room_cleaning" | "laundry" | "front_desk" | "shift_refill",
                    )
                  }
                  className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm"
                >
                  <option value="room_cleaning">Room Cleaning / Turnover</option>
                  <option value="laundry">Laundry Operations</option>
                  <option value="front_desk">Front Desk / Rooms</option>
                  <option value="shift_refill">General Shift Refill</option>
                </select>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Supply Items Used</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (!supplies.length) return;
                    setDeductLines((prev) => [
                      ...prev,
                      { inventoryId: supplies[0].id, quantity: "1", unit: supplies[0].unit || "unit" },
                    ]);
                  }}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add Item
                </Button>
              </div>
              {deductLines.map((line, idx) => {
                const selectedItem = supplyMap.get(line.inventoryId);
                return (
                  <div key={`${idx}-${line.inventoryId}`} className="grid grid-cols-1 gap-2 rounded-xl border p-2.5 sm:grid-cols-[1.5fr_0.8fr_1fr_auto] sm:items-center">
                    <select
                      value={line.inventoryId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        const nextItem = supplyMap.get(nextId);
                        setDeductLines((prev) =>
                          prev.map((row, rIdx) =>
                            rIdx === idx
                              ? { ...row, inventoryId: nextId, unit: nextItem?.unit || "unit" }
                              : row,
                          ),
                        );
                      }}
                      className="h-9 rounded-lg border bg-background px-2.5 text-sm"
                    >
                      {supplies.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({Number(s.quantity)} {s.unit} left)
                        </option>
                      ))}
                    </select>
                    <Input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={line.quantity}
                      onChange={(e) =>
                        setDeductLines((prev) =>
                          prev.map((row, rIdx) => (rIdx === idx ? { ...row, quantity: e.target.value } : row)),
                        )
                      }
                      placeholder="Qty"
                    />
                    <UnitSelect
                      value={line.unit || selectedItem?.unit || "unit"}
                      onChange={(val) => {
                        const unit = (Array.isArray(val) ? val[0] : val) || "unit";
                        setDeductLines((prev) =>
                          prev.map((row, rIdx) => (rIdx === idx ? { ...row, unit } : row)),
                        );
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setDeductLines((prev) => prev.filter((_, rIdx) => rIdx !== idx))}
                      aria-label="Remove item"
                    >
                      <Trash2 className="h-4 w-4 text-rose-600" />
                    </Button>
                  </div>
                );
              })}
            </div>

            <div>
              <Label htmlFor="hk-supply-notes">Usage Note (optional)</Label>
              <Input
                id="hk-supply-notes"
                value={deductNotes}
                onChange={(e) => setDeductNotes(e.target.value)}
                placeholder="e.g. Room turnover amenities + extra towels"
              />
            </div>

            {deductLines.some((l) => Number(supplyMap.get(l.inventoryId)?.quantity ?? 0) <= 0) && (
              <div className="rounded-xl border border-red-300 bg-red-50/90 p-2.5 text-xs text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
                One or more selected supply items are at 0 stock in Inventory. Restock or update packaging counts in Inventory (or remove out-of-stock lines) before deducting.
              </div>
            )}

            {completeTaskAfterDeduct && deductTaskId && isManager && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs dark:border-amber-800 dark:bg-amber-950/30">
                <label className="flex items-center gap-2 font-medium text-amber-950 dark:text-amber-100">
                  <input
                    type="checkbox"
                    checked={managerSkipSupplies}
                    onChange={(e) => setManagerSkipSupplies(e.target.checked)}
                  />
                  <span>Manager Override: Complete without deducting supplies (audited)</span>
                </label>
                {managerSkipSupplies && (
                  <Input
                    value={managerSkipReason}
                    onChange={(e) => setManagerSkipReason(e.target.value)}
                    placeholder="Reason (e.g. Inspection only, guest declined amenities)..."
                  />
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeductOpen(false)}>Cancel</Button>
            <Button onClick={submitDeduction} disabled={submittingDeduct}>
              {submittingDeduct
                ? "Saving…"
                : completeTaskAfterDeduct && deductTaskId
                  ? managerSkipSupplies && isManager
                    ? "Mark Done (Exception)"
                    : "Deduct Supplies & Mark Done"
                  : "Confirm Deduction"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Configure Standard Room Kit Modal */}
      <Dialog open={kitDialogOpen} onOpenChange={setKitDialogOpen}>
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:max-w-xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Configure Standard Room Turnover Kit</DialogTitle>
            <DialogDescription>
              Set the default supply quantities deducted when Housekeeping cleans a room.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!supplies.length) return;
                  setKitLines((prev) => [
                    ...prev,
                    { inventoryId: supplies[0].id, quantity: "1", unit: supplies[0].unit || "unit" },
                  ]);
                }}
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Kit Item
              </Button>
            </div>
            {kitLines.map((line, idx) => (
              <div key={`kit-${idx}-${line.inventoryId}`} className="grid grid-cols-1 gap-2 rounded-xl border p-2.5 sm:grid-cols-[1.5fr_0.8fr_1fr_auto] sm:items-center">
                <select
                  value={line.inventoryId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    const nextItem = supplyMap.get(nextId);
                    setKitLines((prev) =>
                      prev.map((row, rIdx) =>
                        rIdx === idx ? { ...row, inventoryId: nextId, unit: nextItem?.unit || "unit" } : row,
                      ),
                    );
                  }}
                  className="h-9 rounded-lg border bg-background px-2.5 text-sm"
                >
                  {supplies.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <Input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={line.quantity}
                  onChange={(e) =>
                    setKitLines((prev) =>
                      prev.map((row, rIdx) => (rIdx === idx ? { ...row, quantity: e.target.value } : row)),
                    )
                  }
                />
                <UnitSelect
                  value={line.unit}
                  onChange={(val) => {
                    const unit = (Array.isArray(val) ? val[0] : val) || "unit";
                    setKitLines((prev) =>
                      prev.map((row, rIdx) => (rIdx === idx ? { ...row, unit } : row)),
                    );
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setKitLines((prev) => prev.filter((_, rIdx) => rIdx !== idx))}
                >
                  <Trash2 className="h-4 w-4 text-rose-600" />
                </Button>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setKitDialogOpen(false)}>Cancel</Button>
            <Button onClick={saveKitConfig} disabled={savingKit}>
              {savingKit ? "Saving…" : "Save Room Kit"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
