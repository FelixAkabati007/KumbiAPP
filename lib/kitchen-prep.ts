import { query } from "@/lib/db";
import { getInventoryUnitSqlExpression, getRecipeDeductionQuantity } from "@/lib/inventory-units";
import { toSafeUuid } from "@/lib/pos-order-inventory";

const inventoryUnitSql = `COALESCE(${getInventoryUnitSqlExpression("i.container_unit")}, ${getInventoryUnitSqlExpression("i.unit")})`;

const BEVERAGE_CATEGORIES = new Set(["beverage", "beverages", "drink", "drinks"]);

export function isKitchenFoodCategory(category?: string | null, inventoryMode?: string | null): boolean {
  const normalized = String(category ?? "").trim().toLowerCase();
  if (BEVERAGE_CATEGORIES.has(normalized)) return false;
  if (inventoryMode === "direct" && normalized === "") return false;
  return true;
}

export interface PrepSheetIngredient {
  inventoryItemId: string;
  name: string;
  recipeUnit: string;
  perPortionQuantity: number;
  orderedPortions: number;
  totalRecipeQuantity: number;
  inventoryUnit: string;
  stockDeductionPerPortion: number | null;
  totalStockDeduction: number | null;
  availableStock: number;
  isUnitMismatch: boolean;
  stockStatus: "stocked" | "low_stock" | "out_of_stock" | "unit_mismatch";
}

export interface PrepSheetStep {
  id: string;
  stepNumber: number;
  instruction: string;
  durationMinutes: number | null;
}

export interface PrepSheetDirectDeduction {
  inventoryItemId: string;
  inventoryName: string;
  inventoryUnit: string;
  unitsPerSale: number;
  totalDeduction: number;
  availableStock: number;
}

export interface PrepSheetItem {
  orderItemId: string;
  menuItemId: string | null;
  name: string;
  quantity: number;
  status: string;
  category: string;
  notes: string | null;
  prepTime: number;
  inventoryMode: "recipe" | "direct";
  isFoodItem: boolean;
  hasRecipe: boolean;
  directDeduction: PrepSheetDirectDeduction | null;
  ingredients: PrepSheetIngredient[];
  steps: PrepSheetStep[];
}

export interface PrepSheetMovement {
  id: string;
  inventoryId: string;
  name: string;
  inventoryUnit: string;
  menuItemId: string | null;
  quantityDelta: number;
  deductedQuantity: number;
  movementType: string;
  reason: string | null;
  createdAt: string;
}

export interface AggregatedPrepDeduction {
  inventoryId: string;
  name: string;
  unit: string;
  totalDeducted: number;
  availableStock: number;
}

export interface OrderPrepSheet {
  orderId: string;
  orderNumber: string;
  orderType: string;
  tableNumber: string | null;
  customerName: string | null;
  status: string;
  priority: string;
  chefNotes: string | null;
  createdAt: string;
  totalItems: number;
  totalPortions: number;
  foodPortions: number;
  missingRecipeDishes: number;
  unitMismatchDishes: number;
  items: PrepSheetItem[];
  inventoryMovements: PrepSheetMovement[];
  aggregatedDeductions: AggregatedPrepDeduction[];
}

const parseNullableNumber = (value: unknown): number | null =>
  value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
    ? Number(value)
    : null;

export function roundPrepQuantity(value: number): number {
  return Number(value.toFixed(4));
}

export function scaleIngredientRequirement(params: {
  inventoryItemId: string;
  name: string;
  perPortionQuantity: number;
  recipeUnit: string;
  orderedPortions: number;
  inventoryUnit: string;
  availableStock: number;
  chefYieldPerStockUnit?: number | null;
  yieldFactor?: number | null;
  conversionRatio?: number | null;
  containerUnit?: string | null;
  quantityPerContainer?: number | null;
  densityGPerMl?: number | null;
}): PrepSheetIngredient {
  const safePortions = Math.max(0, Number(params.orderedPortions) || 0);
  const perPortion = Number(params.perPortionQuantity) || 0;
  const totalRecipeQuantity = roundPrepQuantity(perPortion * safePortions);

  const stockPerPortionRaw = getRecipeDeductionQuantity(
    perPortion,
    params.recipeUnit,
    params.inventoryUnit,
    {
      chefYieldPerStockUnit: params.chefYieldPerStockUnit ?? null,
      yieldFactor: params.yieldFactor ?? null,
      conversionRatio: params.conversionRatio ?? null,
      containerUnit: params.containerUnit ?? null,
      quantityPerContainer: params.quantityPerContainer ?? null,
      densityGPerMl: params.densityGPerMl ?? null,
    },
  );
  const totalStockRaw = getRecipeDeductionQuantity(
    totalRecipeQuantity,
    params.recipeUnit,
    params.inventoryUnit,
    {
      chefYieldPerStockUnit: params.chefYieldPerStockUnit ?? null,
      yieldFactor: params.yieldFactor ?? null,
      conversionRatio: params.conversionRatio ?? null,
      containerUnit: params.containerUnit ?? null,
      quantityPerContainer: params.quantityPerContainer ?? null,
      densityGPerMl: params.densityGPerMl ?? null,
    },
  );

  const stockDeductionPerPortion = stockPerPortionRaw !== null ? roundPrepQuantity(stockPerPortionRaw) : null;
  const totalStockDeduction = totalStockRaw !== null ? roundPrepQuantity(totalStockRaw) : null;
  const availableStock = roundPrepQuantity(Number(params.availableStock) || 0);
  const isUnitMismatch = totalStockDeduction === null;
  const stockStatus: PrepSheetIngredient["stockStatus"] = isUnitMismatch
    ? "unit_mismatch"
    : availableStock <= 0
      ? "out_of_stock"
      : availableStock < totalStockDeduction
        ? "low_stock"
        : "stocked";

  return {
    inventoryItemId: params.inventoryItemId,
    name: params.name,
    recipeUnit: params.recipeUnit,
    perPortionQuantity: roundPrepQuantity(perPortion),
    orderedPortions: safePortions,
    totalRecipeQuantity,
    inventoryUnit: params.inventoryUnit,
    stockDeductionPerPortion,
    totalStockDeduction,
    availableStock,
    isUnitMismatch,
    stockStatus,
  };
}

export async function buildOrderPrepSheet(orderId: string): Promise<OrderPrepSheet | null> {
  if (!toSafeUuid(orderId)) return null;

  const orderRes = await query<Record<string, unknown>>(
    `SELECT id, ordernumber, ordertype, tablenumber, customername, status, priority, chefnotes, created_at
     FROM kitchenorders
     WHERE id = $1::uuid
     LIMIT 1`,
    [orderId],
  );
  const order = orderRes.rows[0];
  if (!order) return null;

  const orderItemsRes = await query<Record<string, unknown>>(
    `SELECT
       oi.id AS order_item_id,
       COALESCE(oi.menuitemid, matched_mi.id) AS resolved_menu_item_id,
       oi.name,
       oi.quantity,
       oi.status,
       COALESCE(NULLIF(oi.category, ''), matched_mi.category_slug, 'other') AS category,
       oi.notes,
       COALESCE(oi.preptime, 0) AS preptime,
       COALESCE(matched_mi.inventory_mode, 'recipe') AS inventory_mode,
       matched_mi.direct_inventory_id,
       COALESCE(matched_mi.direct_units_per_sale, 1) AS direct_units_per_sale,
       di.name AS direct_inventory_name,
       di.unit AS direct_inventory_unit,
       di.quantity AS direct_inventory_quantity
     FROM kitchen_orderitems oi
     LEFT JOIN LATERAL (
       SELECT mi.id, mi.inventory_mode, mi.direct_inventory_id, mi.direct_units_per_sale, c.slug AS category_slug
       FROM menu_items mi
       LEFT JOIN categories c ON c.id = mi.category_id
       WHERE (oi.menuitemid IS NOT NULL AND mi.id = oi.menuitemid)
          OR (oi.menuitemid IS NULL AND LOWER(TRIM(mi.name)) = LOWER(TRIM(oi.name)))
       ORDER BY (mi.id = oi.menuitemid) DESC NULLS LAST, mi.created_at DESC
       LIMIT 1
     ) matched_mi ON true
     LEFT JOIN inventory di ON di.id = matched_mi.direct_inventory_id
     WHERE oi.kitchenorderid = $1::uuid
     ORDER BY oi.created_at ASC, oi.id ASC`,
    [orderId],
  );

  const menuItemIds = Array.from(
    new Set(
      orderItemsRes.rows
        .map((r) => toSafeUuid(r.resolved_menu_item_id))
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const ingredientsByMenuId = new Map<string, Array<Record<string, unknown>>>();
  const stepsByMenuId = new Map<string, PrepSheetStep[]>();

  if (menuItemIds.length > 0) {
    const ingRes = await query<Record<string, unknown>>(
      `SELECT
         ri.menu_item_id,
         ri.inventory_item_id,
         ri.quantity AS recipe_quantity,
         ri.unit AS recipe_unit,
         i.name AS inventory_name,
         i.quantity AS inventory_quantity,
         i.unit AS inventory_unit,
         i.conversion_ratio,
         i.chef_yield_per_stock_unit,
         active_uom.yield_factor,
         i.container_unit,
         i.quantity_per_container,
         i.density_g_per_ml
       FROM recipe_ingredients ri
       JOIN inventory i ON i.id = ri.inventory_item_id
       LEFT JOIN LATERAL (
         SELECT u.yield_factor
         FROM inventory_item_uoms u
         WHERE u.inventory_id = i.id
           AND u.purchase_unit = ${inventoryUnitSql}
           AND u.is_active = true
           AND (u.effective_to IS NULL OR u.effective_to > CURRENT_TIMESTAMP)
         ORDER BY u.effective_from DESC
         LIMIT 1
       ) active_uom ON true
       WHERE ri.menu_item_id = ANY($1::uuid[])
       ORDER BY i.name ASC`,
      [menuItemIds],
    );

    for (const row of ingRes.rows) {
      const mid = String(row.menu_item_id);
      const list = ingredientsByMenuId.get(mid) ?? [];
      list.push(row);
      ingredientsByMenuId.set(mid, list);
    }

    const stepsRes = await query<Record<string, unknown>>(
      `SELECT id, menu_item_id, step_number, instruction, duration_minutes
       FROM recipe_steps
       WHERE menu_item_id = ANY($1::uuid[])
       ORDER BY menu_item_id, step_number ASC`,
      [menuItemIds],
    );

    for (const row of stepsRes.rows) {
      const mid = String(row.menu_item_id);
      const list = stepsByMenuId.get(mid) ?? [];
      list.push({
        id: String(row.id),
        stepNumber: Number(row.step_number || list.length + 1),
        instruction: String(row.instruction || ""),
        durationMinutes: parseNullableNumber(row.duration_minutes),
      });
      stepsByMenuId.set(mid, list);
    }
  }

  const orderNumber = String(order.ordernumber || "");
  const movRes = await query<Record<string, unknown>>(
    `SELECT
       im.id,
       im.inventory_id,
       i.name AS inventory_name,
       i.unit AS inventory_unit,
       im.menu_item_id,
       im.quantity_delta,
       im.movement_type,
       im.reason,
       im.created_at
     FROM inventory_movements im
     JOIN inventory i ON i.id = im.inventory_id
     WHERE (im.order_id::text = $1::text OR ($2::text <> '' AND im.source_id = $2::text))
       AND LOWER(im.movement_type) IN ('sale', 'return', 'reversal', 'cancellation_reversal')
     ORDER BY im.created_at ASC`,
    [String(order.id), orderNumber],
  );

  const inventoryMovements: PrepSheetMovement[] = movRes.rows.map((m) => {
    const delta = Number(m.quantity_delta || 0);
    return {
      id: String(m.id),
      inventoryId: String(m.inventory_id),
      name: String(m.inventory_name || "Inventory item"),
      inventoryUnit: String(m.inventory_unit || ""),
      menuItemId: toSafeUuid(m.menu_item_id),
      quantityDelta: roundPrepQuantity(delta),
      deductedQuantity: roundPrepQuantity(Math.max(0, -delta)),
      movementType: String(m.movement_type || "sale"),
      reason: m.reason ? String(m.reason) : null,
      createdAt: String(m.created_at || ""),
    };
  });

  const aggregatedMap = new Map<string, AggregatedPrepDeduction>();
  const movStockLookup = new Map<string, number>();
  const hasLedgerMovements = inventoryMovements.some((m) => m.deductedQuantity > 0);

  for (const row of orderItemsRes.rows) {
    const mid = toSafeUuid(row.resolved_menu_item_id);
    if (mid) {
      for (const ing of ingredientsByMenuId.get(mid) ?? []) {
        movStockLookup.set(String(ing.inventory_item_id), Number(ing.inventory_quantity || 0));
      }
    }
    if (row.direct_inventory_id) {
      movStockLookup.set(String(row.direct_inventory_id), Number(row.direct_inventory_quantity || 0));
    }
  }

  for (const mov of inventoryMovements) {
    if (mov.deductedQuantity <= 0) continue;
    const cur = aggregatedMap.get(mov.inventoryId);
    if (cur) {
      cur.totalDeducted = roundPrepQuantity(cur.totalDeducted + mov.deductedQuantity);
    } else {
      aggregatedMap.set(mov.inventoryId, {
        inventoryId: mov.inventoryId,
        name: mov.name,
        unit: mov.inventoryUnit,
        totalDeducted: mov.deductedQuantity,
        availableStock: movStockLookup.get(mov.inventoryId) ?? 0,
      });
    }
  }

  const items: PrepSheetItem[] = orderItemsRes.rows.map((row) => {
    const menuItemId = toSafeUuid(row.resolved_menu_item_id);
    const quantity = Math.max(1, Number(row.quantity || 1));
    const category = String(row.category || "other");
    const inventoryMode = row.inventory_mode === "direct" ? "direct" : "recipe";
    const isFoodItem = isKitchenFoodCategory(category, inventoryMode);

    const rawIngredients = menuItemId ? (ingredientsByMenuId.get(menuItemId) ?? []) : [];
    const scaledIngredients = rawIngredients.map((ing) =>
      scaleIngredientRequirement({
        inventoryItemId: String(ing.inventory_item_id),
        name: String(ing.inventory_name || "Ingredient"),
        perPortionQuantity: Number(ing.recipe_quantity || 0),
        recipeUnit: String(ing.recipe_unit || ""),
        orderedPortions: quantity,
        inventoryUnit: String(ing.inventory_unit || ""),
        availableStock: Number(ing.inventory_quantity || 0),
        chefYieldPerStockUnit: parseNullableNumber(ing.chef_yield_per_stock_unit),
        yieldFactor: parseNullableNumber(ing.yield_factor),
        conversionRatio: parseNullableNumber(ing.conversion_ratio),
        containerUnit: ing.container_unit ? String(ing.container_unit) : null,
        quantityPerContainer: parseNullableNumber(ing.quantity_per_container),
        densityGPerMl: parseNullableNumber(ing.density_g_per_ml),
      }),
    );

    const steps = menuItemId ? (stepsByMenuId.get(menuItemId) ?? []) : [];
    const directDeduction: PrepSheetDirectDeduction | null =
      inventoryMode === "direct" && row.direct_inventory_id
        ? {
            inventoryItemId: String(row.direct_inventory_id),
            inventoryName: String(row.direct_inventory_name || row.name || "Stock Item"),
            inventoryUnit: String(row.direct_inventory_unit || "unit"),
            unitsPerSale: Number(row.direct_units_per_sale || 1),
            totalDeduction: roundPrepQuantity((Number(row.direct_units_per_sale || 1) || 1) * quantity),
            availableStock: roundPrepQuantity(Number(row.direct_inventory_quantity || 0)),
          }
        : null;

    // If no inventory_movements ledger rows were matched yet, seed theoretical estimate into aggregated view
    if (!hasLedgerMovements) {
      for (const ing of scaledIngredients) {
        if (ing.totalStockDeduction !== null && ing.totalStockDeduction > 0) {
          const cur = aggregatedMap.get(ing.inventoryItemId);
          if (cur) {
            cur.totalDeducted = roundPrepQuantity(cur.totalDeducted + ing.totalStockDeduction);
          } else {
            aggregatedMap.set(ing.inventoryItemId, {
              inventoryId: ing.inventoryItemId,
              name: ing.name,
              unit: ing.inventoryUnit,
              totalDeducted: ing.totalStockDeduction,
              availableStock: ing.availableStock,
            });
          }
        }
      }
      if (directDeduction) {
        const cur = aggregatedMap.get(directDeduction.inventoryItemId);
        if (cur) {
          cur.totalDeducted = roundPrepQuantity(cur.totalDeducted + directDeduction.totalDeduction);
        } else {
          aggregatedMap.set(directDeduction.inventoryItemId, {
            inventoryId: directDeduction.inventoryItemId,
            name: directDeduction.inventoryName,
            unit: directDeduction.inventoryUnit,
            totalDeducted: directDeduction.totalDeduction,
            availableStock: directDeduction.availableStock,
          });
        }
      }
    }

    return {
      orderItemId: String(row.order_item_id),
      menuItemId,
      name: String(row.name || "Dish"),
      quantity,
      status: String(row.status || "pending"),
      category,
      notes: row.notes ? String(row.notes) : null,
      prepTime: Number(row.preptime || 0),
      inventoryMode,
      isFoodItem,
      hasRecipe: scaledIngredients.length > 0,
      directDeduction,
      ingredients: scaledIngredients,
      steps,
    };
  });

  const totalPortions = items.reduce((sum, item) => sum + item.quantity, 0);
  const foodPortions = items
    .filter((item) => item.isFoodItem)
    .reduce((sum, item) => sum + item.quantity, 0);
  const missingRecipeDishes = items.filter(
    (item) => item.isFoodItem && item.inventoryMode === "recipe" && !item.hasRecipe,
  ).length;
  const unitMismatchDishes = items.filter((item) =>
    item.ingredients.some((ing) => ing.isUnitMismatch),
  ).length;

  return {
    orderId: String(order.id),
    orderNumber,
    orderType: String(order.ordertype || "dine-in"),
    tableNumber: order.tablenumber ? String(order.tablenumber) : null,
    customerName: order.customername ? String(order.customername) : null,
    status: String(order.status || "pending"),
    priority: String(order.priority || "normal"),
    chefNotes: order.chefnotes ? String(order.chefnotes) : null,
    createdAt: String(order.created_at || ""),
    totalItems: items.length,
    totalPortions,
    foodPortions,
    missingRecipeDishes,
    unitMismatchDishes,
    items,
    inventoryMovements,
    aggregatedDeductions: Array.from(aggregatedMap.values()),
  };
}
