"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, ChefHat, CircleAlert, Clock3, ExternalLink, ListChecks, Pencil, Search, Users, Utensils, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useRealtime } from "@/components/realtime-provider";
import { RecipeManager } from "@/components/menu/recipe-manager";
import { OrderPrepSheetDialog } from "@/components/kitchen/order-prep-sheet-dialog";

type RecipeIngredient = {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  available: number;
  inventoryUnit: string;
  requiredInStockUnit?: number | null;
  inStock?: boolean;
  isUnitMismatch?: boolean;
};

type Recipe = {
  id: string;
  name: string;
  description: string | null;
  category?: string | null;
  ingredients: RecipeIngredient[];
  steps: Array<{ id: string; stepNumber: number; instruction: string; durationMinutes: number | null }>;
};

type ActiveKitchenTicket = {
  id: string;
  orderNumber: string;
  orderType?: string;
  tableNumber?: string | null;
  customerName?: string | null;
  status: string;
  createdAt?: string;
  items?: Array<{
    id: string;
    name: string;
    quantity: number;
    category?: string;
    status?: string;
  }>;
};

const QUICK_PORTIONS = [1, 2, 4, 6, 10] as const;

function formatQty(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return Number(val.toFixed(4)).toString();
}

export function ChefRecipeCard() {
  const { lastEvent } = useRealtime();
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [editingRecipeId, setEditingRecipeId] = useState<string | null>(null);
  const [portions, setPortions] = useState<number>(1);
  const [dishSearch, setDishSearch] = useState("");
  const [activeOrders, setActiveOrders] = useState<ActiveKitchenTicket[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [recipesRes, ordersRes] = await Promise.all([
      fetch("/api/chef/recipes", { cache: "no-store" }),
      fetch("/api/orders", { cache: "no-store" }).catch(() => null),
    ]);
    if (recipesRes.ok) {
      setRecipes(await recipesRes.json());
    }
    if (ordersRes?.ok) {
      const orderRows = (await ordersRes.json()) as ActiveKitchenTicket[];
      if (Array.isArray(orderRows)) {
        setActiveOrders(
          orderRows.filter((o) => o.status === "pending" || o.status === "in-progress"),
        );
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [
    load,
    lastEvent?.topic === "menu.updated" ||
    lastEvent?.topic === "inventory.updated" ||
    lastEvent?.topic === "orders.updated"
      ? lastEvent.at
      : null,
  ]);

  const foodRecipes = useMemo(
    () =>
      recipes.filter((recipe) => {
        const categorySlug = (recipe.category ?? "").toLowerCase();
        return !["beverage", "beverages", "drink", "drinks"].includes(categorySlug);
      }),
    [recipes],
  );

  const filteredRecipes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    if (!q) return foodRecipes;
    return foodRecipes.filter((r) => r.name.toLowerCase().includes(q));
  }, [foodRecipes, dishSearch]);

  const active =
    foodRecipes.find((recipe) => recipe.id === selected) ??
    filteredRecipes[0] ??
    foodRecipes[0];

  const scaledIngredients = useMemo(() => {
    if (!active) return [];
    const safePortions = Math.max(1, Number.isFinite(portions) ? portions : 1);
    return active.ingredients.map((item) => {
      const scaledRecipeQty = Number((item.quantity * safePortions).toFixed(4));
      const scaledDeduction =
        item.requiredInStockUnit !== null && item.requiredInStockUnit !== undefined
          ? Number((item.requiredInStockUnit * safePortions).toFixed(4))
          : null;
      const isShort = item.isUnitMismatch
        ? true
        : scaledDeduction !== null
          ? item.available < scaledDeduction
          : item.available < scaledRecipeQty;
      return {
        ...item,
        scaledRecipeQty,
        scaledDeduction,
        isShort,
      };
    });
  }, [active, portions]);

  const shortages = scaledIngredients.filter((item) => item.isShort);

  return (
    <Card data-dashboard-category="restaurant" className="min-w-0 overflow-hidden rounded-3xl border border-orange-200 bg-white/70 backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/70 lg:col-span-7">
      <CardHeader className="relative bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-gray-800 dark:text-gray-200">
              <ChefHat className="size-5 text-orange-600" />
              Chef Production &amp; Recipe Deck
            </CardTitle>
            <CardDescription className="text-orange-600 dark:text-orange-400">
              Scale recipes for 1 or multiple portions and check exact stock deductions before cooking
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm" variant={activeOrders.length > 0 ? "default" : "outline"} className="h-8 rounded-full text-xs">
              <Link href="/kitchen">
                {activeOrders.length} Active Order{activeOrders.length === 1 ? "" : "s"}
              </Link>
            </Button>
            <Badge variant="secondary">{foodRecipes.length} dishes</Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 pt-4">
        <div className="rounded-2xl border border-orange-200/80 bg-orange-50/50 p-3 dark:border-orange-800/70 dark:bg-orange-950/20">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-orange-900 dark:text-orange-200">
              <Utensils className="size-3.5 text-orange-600" />
              Incoming Kitchen Orders ({activeOrders.length})
            </p>
            <span className="text-xs text-muted-foreground">
              Click any ticket to view scaled ingredients &amp; inventory deductions
            </span>
          </div>
          {activeOrders.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No pending or in-progress orders right now. New POS food tickets will appear here automatically.
            </p>
          ) : (
            <div className="vertical-scroll-panel flex max-h-36 flex-wrap gap-2 pr-1">
              {activeOrders.map((ticket) => {
                const foodItems = (ticket.items ?? []).filter(
                  (i) => !["beverage", "beverages", "drink", "drinks"].includes((i.category ?? "").toLowerCase()),
                );
                const portionSum = (foodItems.length > 0 ? foodItems : ticket.items ?? []).reduce(
                  (sum, i) => sum + Number(i.quantity || 1),
                  0,
                );
                const summaryLabel = (foodItems.length > 0 ? foodItems : ticket.items ?? [])
                  .slice(0, 2)
                  .map((i) => `${i.quantity}× ${i.name}`)
                  .join(", ");
                return (
                  <Button
                    key={ticket.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedOrderId(ticket.id)}
                    className="h-auto min-w-[14rem] flex-1 justify-between gap-3 rounded-xl border-orange-300 bg-white/90 px-3 py-2 text-left hover:bg-orange-100/70 dark:border-orange-700 dark:bg-gray-900/80 dark:hover:bg-orange-950/40"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-orange-950 dark:text-orange-100">
                          #{ticket.orderNumber}
                        </span>
                        <Badge variant="secondary" className="px-1.5 py-0 text-[10px] capitalize">
                          {ticket.status}
                        </Badge>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {ticket.customerName ? `${ticket.customerName} · ` : ""}
                        {summaryLabel || `${portionSum} item${portionSum === 1 ? "" : "s"}`}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-orange-700 dark:text-orange-300">
                      <BookOpen className="size-3.5" />
                      Prep ({portionSum})
                    </span>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
        {!active ? (
          <p className="text-sm text-muted-foreground">No available menu recipes yet.</p>
        ) : (
          <div className="grid gap-5 xl:grid-cols-[minmax(17rem,1.05fr)_minmax(0,1.4fr)]">
            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative min-w-[11rem] flex-1">
                  <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                  <Input
                    type="search"
                    placeholder="Find dish recipe..."
                    value={dishSearch}
                    onChange={(e) => setDishSearch(e.target.value)}
                    className="h-9 rounded-xl pl-8 text-sm"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1 rounded-xl border border-orange-200 bg-orange-50/60 p-1 dark:border-orange-800 dark:bg-orange-950/30">
                  <Users className="mx-1 size-3.5 text-orange-600" />
                  {QUICK_PORTIONS.map((count) => (
                    <Button
                      key={count}
                      type="button"
                      size="sm"
                      variant={portions === count ? "default" : "ghost"}
                      onClick={() => setPortions(count)}
                      className="h-7 rounded-lg px-2 text-xs"
                    >
                      {count}×
                    </Button>
                  ))}
                  <Input
                    type="number"
                    min={1}
                    max={500}
                    aria-label="Portion multiplier"
                    value={portions}
                    onChange={(e) => setPortions(Math.max(1, Number.parseInt(e.target.value || "1", 10) || 1))}
                    className="h-7 w-14 rounded-lg px-1.5 text-center text-xs"
                  />
                </div>
              </div>

              <div className="vertical-scroll-panel flex max-h-28 flex-wrap gap-1.5 pr-1">
                {filteredRecipes.map((recipe) => (
                  <Button
                    key={recipe.id}
                    size="sm"
                    variant={recipe.id === active.id ? "default" : "outline"}
                    onClick={() => setSelected(recipe.id)}
                    className="h-8 rounded-xl text-xs"
                  >
                    {recipe.name}
                    {recipe.ingredients.length === 0 && (
                      <Badge variant="outline" className="ml-1.5 px-1 py-0 text-[10px]">
                        No recipe
                      </Badge>
                    )}
                  </Button>
                ))}
              </div>

              <div className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-background/60 p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-base">{active.name}</h3>
                    <p className="text-xs text-muted-foreground">
                      {active.description || "Follow the measured ingredients and steps below."}
                    </p>
                  </div>
                  <Badge variant="outline" className="border-orange-300 text-orange-700 dark:border-orange-700 dark:text-orange-300">
                    Scaled for {portions} portion{portions === 1 ? "" : "s"}
                  </Badge>
                </div>

                {shortages.length > 0 && (
                  <div className="flex items-start gap-2 rounded-xl bg-destructive/10 p-2.5 text-xs text-destructive">
                    <CircleAlert className="mt-0.5 size-4 shrink-0" />
                    <span>
                      Check stock for {portions}×: {shortages.map((item) => (item.isUnitMismatch ? `${item.name} (unit mismatch)` : item.name)).join(", ")}
                    </span>
                  </div>
                )}

                {scaledIngredients.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No ingredients added for this dish yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-muted/60 text-muted-foreground">
                        <tr>
                          <th className="px-2.5 py-2 font-semibold">Ingredient</th>
                          <th className="px-2.5 py-2 font-semibold">1× Plate</th>
                          <th className="px-2.5 py-2 font-semibold text-orange-700 dark:text-orange-300">{portions}× Recipe</th>
                          <th className="px-2.5 py-2 font-semibold">Stock Deducted</th>
                          <th className="px-2.5 py-2 font-semibold">Available</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {scaledIngredients.map((item) => (
                          <tr key={item.id}>
                            <td className="px-2.5 py-2 font-medium">{item.name}</td>
                            <td className="px-2.5 py-2 text-muted-foreground">{formatQty(item.quantity)} {item.unit}</td>
                            <td className="px-2.5 py-2 font-bold text-orange-700 dark:text-orange-300">
                              {formatQty(item.scaledRecipeQty)} {item.unit}
                            </td>
                            <td className="px-2.5 py-2">
                              {item.isUnitMismatch ? (
                                <Badge variant="destructive" className="text-[10px]">Check unit</Badge>
                              ) : (
                                `${formatQty(item.scaledDeduction)} ${item.inventoryUnit}`
                              )}
                            </td>
                            <td className={`px-2.5 py-2 ${item.isShort ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
                              {formatQty(item.available)} {item.inventoryUnit}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div className="min-w-0 rounded-2xl border border-orange-200/80 bg-background/70 p-3 shadow-sm dark:border-orange-800/70">
              {!editingRecipeId && (
                <div className="mb-4 flex flex-col gap-2 rounded-xl border border-orange-200/70 bg-orange-50/60 p-3 dark:border-orange-800/60 dark:bg-orange-950/20">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <ListChecks className="size-4 text-orange-600" /> Method of cooking
                  </p>
                  {active.steps.length > 0 ? (
                    active.steps.map((step) => (
                      <div key={step.id} className="flex gap-2 text-sm leading-relaxed">
                        <Badge variant="outline">{step.stepNumber}</Badge>
                        <span>
                          {step.instruction}
                          {step.durationMinutes ? (
                            <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
                              <Clock3 className="size-3" />
                              {step.durationMinutes} min
                            </span>
                          ) : null}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No cooking method has been added for this dish yet.
                    </p>
                  )}
                </div>
              )}
              {!editingRecipeId ? (
                <div className="flex min-h-40 flex-col items-center justify-center gap-3 text-center">
                  <div className="rounded-full bg-orange-100 p-3 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300">
                    <Pencil className="size-5" />
                  </div>
                  <div>
                    <p className="font-semibold">Recipe workspace</p>
                    <p className="text-sm text-muted-foreground">
                      Choose “Edit Recipe Here” to add ingredients or step-by-step cooking instructions.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-3 border-b pb-3">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-orange-700 dark:text-orange-300">
                        Editing recipe
                      </p>
                      <h3 className="font-semibold">
                        {recipes.find((recipe) => recipe.id === editingRecipeId)?.name ?? active.name}
                      </h3>
                    </div>
                    <Button variant="ghost" size="icon" onClick={() => setEditingRecipeId(null)} aria-label="Close recipe editor">
                      <X className="size-4" />
                    </Button>
                  </div>
                  <RecipeManager menuItemId={editingRecipeId} hideFinancials />
                </div>
              )}
            </div>
          </div>
        )}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        <Button variant="outline" className="min-w-[11rem] flex-1" onClick={() => setEditingRecipeId(active?.id ?? null)} disabled={!active}>
          <Pencil className="mr-2 size-4" />
          Edit Recipe Here
        </Button>
        <Button asChild className="min-w-[11rem] flex-1">
          <Link href="/kitchen">
            <ChefHat className="mr-2 size-4" />
            Open Kitchen Queue
          </Link>
        </Button>
        <Button asChild variant="secondary" className="min-w-[11rem] flex-1">
          <Link href="/menu">
            <ExternalLink className="mr-2 size-4" />
            All Dish Recipes
          </Link>
        </Button>
      </CardFooter>

      <OrderPrepSheetDialog
        orderId={selectedOrderId}
        open={Boolean(selectedOrderId)}
        onOpenChange={(open) => {
          if (!open) setSelectedOrderId(null);
        }}
        onBatchStatus={async (id, targetStatus) => {
          const res = await fetch(`/api/orders/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ batchItemStatus: targetStatus }),
          });
          if (res.ok) {
            void load();
          }
          return res.ok;
        }}
        onItemStatusChange={async (_orderId, itemId, targetStatus) => {
          const res = await fetch(`/api/orders/items/${itemId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: targetStatus }),
          });
          if (res.ok) {
            void load();
          }
          return res.ok;
        }}
        onSaveChefNotes={async (id, notes) => {
          const res = await fetch(`/api/orders/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chefNotes: notes }),
          });
          if (res.ok) {
            void load();
          }
          return res.ok;
        }}
      />
    </Card>
  );
}
