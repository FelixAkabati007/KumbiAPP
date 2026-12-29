"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle,
  ChefHat,
  Clock3,
  ExternalLink,
  ListChecks,
  Loader2,
  PackageMinus,
  Play,
  Printer,
  StickyNote,
  Users,
  Utensils,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { OrderPrepSheet } from "@/lib/kitchen-prep";

interface OrderPrepSheetDialogProps {
  orderId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onBatchStatus?: (orderId: string, targetStatus: "preparing" | "ready") => Promise<boolean>;
  onItemStatusChange?: (orderId: string, itemId: string, status: "preparing" | "ready") => Promise<boolean>;
  onSaveChefNotes?: (orderId: string, notes: string) => Promise<boolean>;
}

function formatQty(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return Number(val.toFixed(4)).toString();
}

function getOrderOriginLabel(order: Pick<OrderPrepSheet, "orderType" | "tableNumber" | "customerName">) {
  const type = (order.orderType || "dine-in").toLowerCase();
  const base =
    type === "room-service"
      ? `Room ${order.tableNumber || "Service"}`
      : type === "takeout"
        ? "Takeout"
        : type === "delivery"
          ? "Delivery"
          : order.tableNumber
            ? `Table ${order.tableNumber}`
            : "Dine-In";
  return order.customerName ? `${base} · ${order.customerName}` : base;
}

export function OrderPrepSheetDialog({
  orderId,
  open,
  onOpenChange,
  onBatchStatus,
  onItemStatusChange,
  onSaveChefNotes,
}: OrderPrepSheetDialogProps) {
  const [sheet, setSheet] = useState<OrderPrepSheet | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [updatingItemId, setUpdatingItemId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !orderId) return;
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`/api/orders/${orderId}/prep-sheet`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Unable to load recipe sheet");
        return data as OrderPrepSheet;
      })
      .then((data) => {
        if (!active) return;
        setSheet(data);
        setNoteDraft(data.chefNotes || "");
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Unable to load prep sheet");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, orderId]);

  const handleSaveNote = async () => {
    if (!sheet || !onSaveChefNotes) return;
    setSavingNote(true);
    try {
      const ok = await onSaveChefNotes(sheet.orderId, noteDraft.trim());
      if (ok) {
        setSheet((prev) => (prev ? { ...prev, chefNotes: noteDraft.trim() || null } : prev));
      }
    } finally {
      setSavingNote(false);
    }
  };

  const handleStatus = async (target: "preparing" | "ready") => {
    if (!sheet || !onBatchStatus) return;
    setUpdatingStatus(true);
    try {
      const ok = await onBatchStatus(sheet.orderId, target);
      if (ok) {
        setSheet((prev) =>
          prev
            ? {
                ...prev,
                status: target === "preparing" ? "in-progress" : "ready",
                items: prev.items.map((item) => ({
                  ...item,
                  status:
                    target === "preparing" && item.status === "pending"
                      ? "preparing"
                      : target === "ready" && (item.status === "pending" || item.status === "preparing")
                        ? "ready"
                        : item.status,
                })),
              }
            : prev,
        );
      }
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleItemStatus = async (itemId: string, target: "preparing" | "ready") => {
    if (!sheet || !onItemStatusChange) return;
    setUpdatingItemId(itemId);
    try {
      const ok = await onItemStatusChange(sheet.orderId, itemId, target);
      if (ok) {
        setSheet((prev) => {
          if (!prev) return prev;
          const nextItems = prev.items.map((item) =>
            item.orderItemId === itemId ? { ...item, status: target } : item,
          );
          const hasPendingOrPrep = nextItems.some(
            (i) => i.status === "pending" || i.status === "preparing",
          );
          const nextOrderStatus = !hasPendingOrPrep
            ? "ready"
            : nextItems.some((i) => i.status === "preparing" || i.status === "ready")
              ? "in-progress"
              : prev.status;
          return {
            ...prev,
            status: nextOrderStatus,
            items: nextItems,
          };
        });
      }
    } finally {
      setUpdatingItemId(null);
    }
  };

  const handlePrintSheet = () => {
    if (typeof window === "undefined") return;
    document.body.classList.add("printing-kitchen-prep");
    const cleanup = () => document.body.classList.remove("printing-kitchen-prep");
    window.addEventListener("afterprint", cleanup, { once: true });
    window.print();
    setTimeout(cleanup, 1500);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-kitchen-prep-printable="true"
        className="w-[calc(100vw-1rem)] max-w-4xl rounded-3xl border border-orange-200 bg-white/95 p-4 backdrop-blur-md dark:border-orange-700 dark:bg-gray-900/95 sm:p-6"
      >
        <DialogHeader className="border-b border-orange-100 pb-3 dark:border-orange-800">
          <div className="flex flex-wrap items-start justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-bold text-orange-950 dark:text-orange-100 sm:text-xl">
                <ChefHat className="h-5 w-5 text-orange-600" />
                <span>Order #{sheet?.orderNumber ?? "…"} · Kitchen Prep &amp; Stock Sheet</span>
              </DialogTitle>
              <DialogDescription className="mt-1 text-sm">
                {sheet
                  ? `${getOrderOriginLabel(sheet)} · ${sheet.totalPortions} total item${sheet.totalPortions === 1 ? "" : "s"} (${sheet.foodPortions} food portion${sheet.foodPortions === 1 ? "" : "s"})`
                  : "Loading scaled recipes and inventory deductions…"}
              </DialogDescription>
            </div>
            {sheet && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-700 dark:bg-orange-950/40 dark:text-orange-200">
                  <Users className="mr-1 h-3.5 w-3.5" />
                  {sheet.foodPortions || sheet.totalPortions} Portion{(sheet.foodPortions || sheet.totalPortions) === 1 ? "" : "s"}
                </Badge>
                <Badge variant="secondary" className="capitalize">
                  {sheet.status}
                </Badge>
              </div>
            )}
          </div>
        </DialogHeader>

        {loading && (
          <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-orange-600" />
            Calculating recipes and inventory deductions…
          </div>
        )}

        {!loading && error && (
          <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
            {error}
          </div>
        )}

        {!loading && !error && sheet && (
          <div className="space-y-5 py-2">
            {(sheet.missingRecipeDishes > 0 || sheet.unitMismatchDishes > 0) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300 bg-amber-50/80 px-4 py-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    {sheet.missingRecipeDishes > 0 && `${sheet.missingRecipeDishes} food dish(es) do not have a recipe yet. `}
                    {sheet.unitMismatchDishes > 0 && `${sheet.unitMismatchDishes} dish(es) have ingredient unit conversion mismatches.`}
                  </span>
                </div>
                <Button asChild size="sm" variant="outline" className="h-8 rounded-xl border-amber-400 bg-white/80 dark:bg-gray-900">
                  <Link href="/menu">
                    <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                    Configure Recipes
                  </Link>
                </Button>
              </div>
            )}

            {/* Section 1: Consolidated Inventory Deduction Summary */}
            <section className="rounded-2xl border border-orange-200 bg-orange-50/40 p-4 dark:border-orange-800 dark:bg-orange-950/20">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-orange-950 dark:text-orange-100 sm:text-base">
                  <PackageMinus className="h-4 w-4 text-orange-600" />
                  Inventory Items Deducted for Order #{sheet.orderNumber}
                </h3>
                <Badge variant="outline" className="text-xs">
                  {sheet.inventoryMovements.length > 0 ? "Ledger Verified" : "Estimated From Recipe"}
                </Badge>
              </div>

              {sheet.aggregatedDeductions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No linked inventory deductions found for this order (add recipe ingredients in Menu Management to track stock automatically).
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {sheet.aggregatedDeductions.map((ded) => (
                    <div
                      key={ded.inventoryId}
                      className="flex items-center justify-between gap-2 rounded-xl border border-orange-200/80 bg-white/85 px-3 py-2 text-sm dark:border-orange-800 dark:bg-gray-900/75"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{ded.name}</p>
                        <p className="text-xs text-muted-foreground">
                          Remaining: {formatQty(ded.availableStock)} {ded.unit}
                        </p>
                      </div>
                      <Badge className="shrink-0 bg-orange-600 text-white hover:bg-orange-600">
                        −{formatQty(ded.totalDeducted)} {ded.unit}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Section 2: Per-Dish Recipe Guide & Scaled Multi-Person Quantities */}
            <section className="space-y-4">
              <h3 className="flex items-center gap-2 text-sm font-bold text-foreground sm:text-base">
                <Utensils className="h-4 w-4 text-orange-600" />
                Dishes &amp; Scaled Recipe Quantities
              </h3>

              {sheet.items.map((item) => (
                <div
                  key={item.orderItemId}
                  className="rounded-2xl border border-border bg-card p-4 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className="bg-orange-500 text-sm font-bold text-white hover:bg-orange-500">
                          {item.quantity}×
                        </Badge>
                        <h4 className="text-base font-bold sm:text-lg">{item.name}</h4>
                        <Badge variant="outline" className="capitalize">
                          {item.category}
                        </Badge>
                        <Badge variant="secondary" className="capitalize">
                          {item.status}
                        </Badge>
                      </div>
                      {item.notes && (
                        <p className="mt-1 text-sm italic text-amber-700 dark:text-amber-300">
                          Special request: {item.notes}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {item.quantity > 1
                          ? `Scaled for ${item.quantity} portions / guests`
                          : "Single portion (1×)"}
                      </span>
                      {onItemStatusChange && (item.status === "pending" || !item.status) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          data-kitchen-prep-no-print="true"
                          disabled={updatingItemId === item.orderItemId}
                          onClick={() => void handleItemStatus(item.orderItemId, "preparing")}
                          className="h-7 rounded-lg border-blue-300 bg-blue-50 px-2.5 text-xs text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-300"
                        >
                          <Play className="mr-1 h-3 w-3" />
                          Start
                        </Button>
                      )}
                      {onItemStatusChange && item.status === "preparing" && (
                        <Button
                          type="button"
                          size="sm"
                          data-kitchen-prep-no-print="true"
                          disabled={updatingItemId === item.orderItemId}
                          onClick={() => void handleItemStatus(item.orderItemId, "ready")}
                          className="h-7 rounded-lg bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700"
                        >
                          <CheckCircle className="mr-1 h-3 w-3" />
                          Mark Ready
                        </Button>
                      )}
                    </div>
                  </div>

                  {item.inventoryMode === "direct" && item.directDeduction ? (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
                      <span>Direct Stock Item: <strong>{item.directDeduction.inventoryName}</strong></span>
                      <span>
                        Deducts <strong>{formatQty(item.directDeduction.totalDeduction)} {item.directDeduction.inventoryUnit}</strong>{" "}
                        <span className="text-xs text-muted-foreground">({formatQty(item.directDeduction.availableStock)} remaining)</span>
                      </span>
                    </div>
                  ) : item.ingredients.length === 0 ? (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/20 dark:text-amber-200">
                      <span>No recipe configured for {item.name}.</span>
                      <Button asChild size="sm" variant="outline" className="h-8 rounded-xl">
                        <Link href="/menu">Add Recipe</Link>
                      </Button>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-3">
                      <div className="overflow-x-auto rounded-xl border">
                        <table className="w-full text-left text-sm">
                          <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 font-semibold">Ingredient</th>
                              <th className="px-3 py-2 font-semibold">1 Plate Recipe</th>
                              <th className="px-3 py-2 font-semibold text-orange-700 dark:text-orange-300">
                                Use for {item.quantity}× Order
                              </th>
                              <th className="px-3 py-2 font-semibold">Inventory Deduction</th>
                              <th className="px-3 py-2 font-semibold">Available</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {item.ingredients.map((ing) => (
                              <tr key={`${item.orderItemId}-${ing.inventoryItemId}`}>
                                <td className="px-3 py-2 font-medium">{ing.name}</td>
                                <td className="px-3 py-2 text-muted-foreground">
                                  {formatQty(ing.perPortionQuantity)} {ing.recipeUnit}
                                </td>
                                <td className="px-3 py-2 font-bold text-orange-700 dark:text-orange-300">
                                  {formatQty(ing.totalRecipeQuantity)} {ing.recipeUnit}
                                </td>
                                <td className="px-3 py-2">
                                  {ing.isUnitMismatch ? (
                                    <Badge variant="destructive" className="text-xs">
                                      Unit mismatch ({ing.recipeUnit} vs {ing.inventoryUnit})
                                    </Badge>
                                  ) : (
                                    <span className="font-medium">
                                      {formatQty(ing.totalStockDeduction)} {ing.inventoryUnit}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-xs text-muted-foreground">
                                  {formatQty(ing.availableStock)} {ing.inventoryUnit}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="rounded-xl border border-orange-200/70 bg-orange-50/50 p-3 dark:border-orange-800/70 dark:bg-orange-950/20">
                        <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-orange-800 dark:text-orange-200">
                          <ListChecks className="h-3.5 w-3.5" />
                          Cooking Method
                        </p>
                        {item.steps.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            No cooking steps added yet. Add steps in Recipes so any line chef can prepare consistently.
                          </p>
                        ) : (
                          <ol className="space-y-1.5 text-sm">
                            {item.steps.map((step) => (
                              <li key={step.id} className="flex items-start gap-2">
                                <Badge variant="outline" className="mt-0.5 h-5 min-w-5 justify-center px-1 text-xs">
                                  {step.stepNumber}
                                </Badge>
                                <span>
                                  {step.instruction}
                                  {step.durationMinutes ? (
                                    <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
                                      <Clock3 className="h-3 w-3" />
                                      {step.durationMinutes} min
                                    </span>
                                  ) : null}
                                </span>
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </section>

            {/* Section 3: Chef Notes */}
            {onSaveChefNotes && (
              <section className="rounded-2xl border border-border bg-muted/20 p-4">
                <label htmlFor="kitchen-prep-chef-notes" className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <StickyNote className="h-4 w-4 text-orange-600" />
                  Chef Notes / Pass Callout
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Textarea
                    id="kitchen-prep-chef-notes"
                    rows={2}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder="Add allergy notice, well-done callout, or plating note for waiters…"
                    className="flex-1 rounded-xl bg-background text-sm"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={savingNote}
                    onClick={() => void handleSaveNote()}
                    className="h-auto rounded-xl border-orange-300 px-4 py-2 text-orange-800 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-200"
                  >
                    {savingNote ? "Saving…" : "Save Note"}
                  </Button>
                </div>
              </section>
            )}
          </div>
        )}

        <DialogFooter data-kitchen-prep-no-print="true" className="flex-wrap justify-between gap-2 border-t pt-3">
          <Button type="button" variant="outline" size="sm" onClick={handlePrintSheet} className="rounded-xl">
            <Printer className="mr-1.5 h-4 w-4" />
            Print Prep Sheet
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            {sheet && onBatchStatus && sheet.items.some((i) => !i.status || i.status === "pending") && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={updatingStatus}
                onClick={() => void handleStatus("preparing")}
                className="rounded-xl border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-300"
              >
                <Play className="mr-1.5 h-3.5 w-3.5" />
                Start All Dishes
              </Button>
            )}
            {sheet &&
              onBatchStatus &&
              sheet.items.some((i) => !i.status || i.status === "pending" || i.status === "preparing") && (
                <Button
                  type="button"
                  size="sm"
                  disabled={updatingStatus}
                  onClick={() => void handleStatus("ready")}
                  className="rounded-xl bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <CheckCircle className="mr-1.5 h-3.5 w-3.5" />
                  Mark All Ready
                </Button>
              )}
            <Button type="button" variant="secondary" size="sm" onClick={() => onOpenChange(false)} className="rounded-xl">
              Close
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
