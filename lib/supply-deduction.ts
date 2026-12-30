import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@/lib/db";
import { activeFlagExpr } from "@/lib/db/user-sql";
import {
  getInventoryDeductionQuantity,
  normalizeCountLabel,
  normalizeInventoryUnit,
} from "@/lib/inventory-units";
import { buildInventoryCostPriceSql } from "@/lib/inventory-cost";
import type { ApiSession } from "@/lib/api-auth";

export const INVENTORY_DEPARTMENT_SCOPES = [
  "housekeeping",
  "kitchen",
  "restaurant",
  "hotel",
  "operations",
  "shared",
] as const;

export type InventoryDepartmentScope = (typeof INVENTORY_DEPARTMENT_SCOPES)[number];

export function isValidDepartmentScope(value: unknown): value is InventoryDepartmentScope {
  return (
    typeof value === "string" &&
    (INVENTORY_DEPARTMENT_SCOPES as readonly string[]).includes(value)
  );
}

export type SupplyDeductionLineInput = {
  inventoryId: string;
  quantity: number;
  unit?: string | null;
  notes?: string | null;
};

export type DeductSuppliesOptions = {
  session: ApiSession;
  sourceType: "housekeeping_usage" | "supply_issue";
  sourceId: string;
  department: string;
  reason: string;
  lines: SupplyDeductionLineInput[];
  allowedScopes?: InventoryDepartmentScope[];
  allowedCategories?: string[];
  rejectGuestFolioItems?: boolean;
  roomId?: string | null;
  roomNumber?: string | null;
  taskId?: string | null;
  recipientUserId?: string | null;
  recipientName?: string | null;
};

export class SupplyDeductionError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type DeductedSupplySummary = {
  inventoryId: string;
  name: string;
  quantityBefore: number;
  quantityDeducted: number;
  quantityAfter: number;
  stockUnit: string;
  enteredQuantity: number;
  enteredUnit: string;
  duplicateSkipped: boolean;
  lowStockTriggered: boolean;
};

/**
 * Atomically converts, validates, and deducts one or more inventory supplies inside
 * an active PostgreSQL transaction, recording both inventory_movements and inventory_events.
 */
export async function deductInventorySupplyLines(
  client: DatabaseClient,
  opts: DeductSuppliesOptions,
): Promise<DeductedSupplySummary[]> {
  if (!opts.lines.length) {
    throw new SupplyDeductionError(400, "EMPTY_LINES", "Select at least one supply item to deduct");
  }

  const results: DeductedSupplySummary[] = [];
  const correlationId = randomUUID();

  for (const line of opts.lines) {
    if (!line.inventoryId || !Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new SupplyDeductionError(
        400,
        "INVALID_LINE",
        "Each supply item must have a positive deduction quantity",
      );
    }

    const rowRes = await client.query<{
      id: string;
      name: string;
      category: string | null;
      department_scope: string | null;
      is_guest_folio_item?: boolean | null;
      quantity: string | number;
      unit: string;
      base_unit: string | null;
      container_unit: string | null;
      quantity_per_container: string | number | null;
      cost_per_container: string | number | null;
      cost_per_item: string | number | null;
      density_g_per_ml: string | number | null;
      reorder_level: string | number | null;
    }>(
      `SELECT id, name, category, department_scope, COALESCE(is_guest_folio_item, false) AS is_guest_folio_item,
              quantity, unit, base_unit, container_unit,
              quantity_per_container, cost_per_container, cost_per_item, density_g_per_ml, reorder_level
       FROM public.inventory
       WHERE id = $1::uuid
       FOR UPDATE`,
      [line.inventoryId],
    );

    const item = rowRes.rows[0];
    if (!item) {
      throw new SupplyDeductionError(404, "ITEM_NOT_FOUND", `Inventory item ${line.inventoryId} not found`);
    }

    const itemScope = (item.department_scope || "shared") as InventoryDepartmentScope;
    if (opts.allowedScopes && !opts.allowedScopes.includes(itemScope)) {
      throw new SupplyDeductionError(
        403,
        "SCOPE_FORBIDDEN",
        `"${item.name}" is scoped to ${itemScope} and cannot be deducted from this workspace.`,
      );
    }

    if (opts.allowedCategories && opts.allowedCategories.length > 0) {
      const itemCategory = String(item.category || "").trim().toLowerCase();
      const allowedLower = opts.allowedCategories.map((c) => c.trim().toLowerCase());
      if (!allowedLower.includes(itemCategory)) {
        throw new SupplyDeductionError(
          403,
          "CATEGORY_FORBIDDEN",
          `"${item.name}" (${item.category || "uncategorized"}) cannot be deducted from this workspace.`,
        );
      }
    }

    if (opts.rejectGuestFolioItems && Boolean(item.is_guest_folio_item)) {
      throw new SupplyDeductionError(
        403,
        "RETAIL_ITEM_FORBIDDEN",
        `"${item.name}" is a Guest Retail Folio item and cannot be deducted as free Housekeeping supply.`,
      );
    }

    const stockUnit = String(item.unit || "unit").trim();
    const enteredUnit = (line.unit && line.unit.trim()) || stockUnit;
    const density = Number(item.density_g_per_ml ?? 0) || null;
    const qtyPerContainer = Number(item.quantity_per_container ?? 0);

    let deductionInStockUnits: number | null = null;
    const normalizedEntered = normalizeInventoryUnit(enteredUnit) ?? normalizeCountLabel(enteredUnit) ?? enteredUnit.toLowerCase();
    const normalizedStock = normalizeInventoryUnit(stockUnit) ?? normalizeCountLabel(stockUnit) ?? stockUnit.toLowerCase();
    const normalizedContainer = item.container_unit
      ? normalizeInventoryUnit(item.container_unit) ?? normalizeCountLabel(item.container_unit) ?? item.container_unit.toLowerCase()
      : null;

    if (normalizedEntered === normalizedStock) {
      deductionInStockUnits = line.quantity;
    } else if (normalizedContainer && normalizedEntered === normalizedContainer && qtyPerContainer > 0) {
      deductionInStockUnits = line.quantity * qtyPerContainer;
    } else {
      // Check active inventory_item_uoms rule in both purchase->base and base->purchase directions
      const uomRes = await client.query<{
        conversion_factor_to_base: string | number;
        yield_factor: string | number | null;
        purchase_unit: string;
        base_unit: string;
      }>(
        `SELECT conversion_factor_to_base, yield_factor, purchase_unit, base_unit
         FROM public.inventory_item_uoms
         WHERE inventory_id = $1::uuid
           AND (
             (LOWER(purchase_unit) = LOWER($2::text) AND LOWER(base_unit) = LOWER($3::text))
             OR (LOWER(base_unit) = LOWER($2::text) AND LOWER(purchase_unit) = LOWER($3::text))
           )
           AND is_active = true
           AND (effective_to IS NULL OR effective_to > CURRENT_TIMESTAMP)
         ORDER BY effective_from DESC
         LIMIT 1`,
        [item.id, enteredUnit, stockUnit],
      );

      const uom = uomRes.rows[0];
      const uomFactor = Number(uom?.conversion_factor_to_base ?? 0);
      const uomYield = Number(uom?.yield_factor ?? 1);
      const safeYield = uomYield > 0 && uomYield <= 1 ? uomYield : 1;
      if (uom && uomFactor > 0) {
        const enteredIsPurchase = uom.purchase_unit.toLowerCase() === enteredUnit.toLowerCase();
        deductionInStockUnits = enteredIsPurchase
          ? (line.quantity * uomFactor) / safeYield
          : (line.quantity / uomFactor) / safeYield;
      } else {
        deductionInStockUnits = getInventoryDeductionQuantity(
          line.quantity,
          enteredUnit,
          stockUnit,
          density,
        );
      }
    }

    if (deductionInStockUnits === null || !Number.isFinite(deductionInStockUnits) || deductionInStockUnits <= 0) {
      throw new SupplyDeductionError(
        400,
        "INCOMPATIBLE_UNIT",
        `Cannot convert ${enteredUnit} to stock unit (${stockUnit}) for "${item.name}".`,
      );
    }

    deductionInStockUnits = Number(deductionInStockUnits.toFixed(4));
    const currentQty = Number(item.quantity ?? 0);
    if (deductionInStockUnits > currentQty + 1e-9) {
      throw new SupplyDeductionError(
        409,
        "INSUFFICIENT_STOCK",
        `Insufficient stock for "${item.name}": available ${currentQty} ${stockUnit}, requested ${deductionInStockUnits} ${stockUnit}.`,
      );
    }

    const nextQty = Math.max(0, Number((currentQty - deductionInStockUnits).toFixed(4)));
    const idempotencyKey = `${opts.sourceType}:${opts.sourceId}:${item.id}`;

    const movementRes = await client.query<{ id: string }>(
      `INSERT INTO public.inventory_movements (
         inventory_id, quantity_delta, movement_type, source_type, source_id,
         actor_id, reason, metadata
       )
       VALUES ($1::uuid, $2::numeric, 'adjustment', $3::varchar, $4::varchar, $5::uuid, $6::text, $7::jsonb)
       ON CONFLICT (movement_type, source_type, source_id, inventory_id) DO NOTHING
       RETURNING id`,
      [
        item.id,
        -deductionInStockUnits,
        opts.sourceType,
        opts.sourceId,
        opts.session.id,
        line.notes?.trim() || opts.reason,
        JSON.stringify({
          department: opts.department,
          roomId: opts.roomId ?? null,
          roomNumber: opts.roomNumber ?? null,
          taskId: opts.taskId ?? null,
          recipientUserId: opts.recipientUserId ?? null,
          recipientName: opts.recipientName ?? null,
          enteredQuantity: line.quantity,
          enteredUnit,
          stockUnit,
        }),
      ],
    );

    if (movementRes.rowCount === 0) {
      results.push({
        inventoryId: item.id,
        name: item.name,
        quantityBefore: currentQty,
        quantityDeducted: 0,
        quantityAfter: currentQty,
        stockUnit,
        enteredQuantity: line.quantity,
        enteredUnit,
        duplicateSkipped: true,
        lowStockTriggered: false,
      });
      continue;
    }

    await client.query(
      `UPDATE public.inventory
       SET quantity = $2::numeric,
           container_count = CASE
             WHEN COALESCE(quantity_per_container, 0) > 0
               THEN ROUND(($2::numeric / quantity_per_container), 4)
             ELSE container_count
           END,
           cost_price = ${buildInventoryCostPriceSql("$2::numeric")},
           last_updated = NOW()
       WHERE id = $1::uuid`,
      [item.id, nextQty],
    );

    await client.query(
      `INSERT INTO public.inventory_events (
         inventory_id, event_type, quantity_before, quantity_delta, quantity_after,
         purchase_packaging_price_before, purchase_packaging_price_after,
         cost_per_item_before, cost_per_item_after,
         reason, staff_id, staff_name, staff_role, correlation_id, idempotency_key, metadata
       )
       VALUES (
         $1::uuid, 'ADJUSTMENT', $2::numeric, $3::numeric, $4::numeric,
         $5::numeric, $5::numeric, $6::numeric, $6::numeric,
         $7::text, $8::text, $9::text, $10::text, $11::text, $12::text, $13::jsonb
       )
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        item.id,
        currentQty,
        -deductionInStockUnits,
        nextQty,
        item.cost_per_container ?? null,
        item.cost_per_item ?? null,
        line.notes?.trim() || opts.reason,
        opts.session.id,
        opts.session.name || opts.session.email,
        opts.session.role,
        correlationId,
        idempotencyKey,
        JSON.stringify({
          sourceType: opts.sourceType,
          sourceId: opts.sourceId,
          department: opts.department,
          roomId: opts.roomId ?? null,
          roomNumber: opts.roomNumber ?? null,
          taskId: opts.taskId ?? null,
          recipientUserId: opts.recipientUserId ?? null,
          recipientName: opts.recipientName ?? null,
          enteredQuantity: line.quantity,
          enteredUnit,
        }),
      ],
    );

    const reorderLevel = Number(item.reorder_level ?? 0);
    const lowStockTriggered = nextQty <= reorderLevel && currentQty > reorderLevel;
    if (lowStockTriggered) {
      const lowDedupe = `low_stock:${item.id}:${nextQty}`;
      await client.query(
        `INSERT INTO public.notifications (recipient_user_id, title, message, type, metadata)
         SELECT u.id, $1::varchar, $2::text, $3::varchar, $4::jsonb
         FROM public.users u
         WHERE u.role::text IN ('admin', 'manager', 'hotelManager', 'restaurantManager')
           AND ${activeFlagExpr("u")}
           AND NOT EXISTS (
             SELECT 1 FROM public.notifications n
             WHERE n.recipient_user_id::text = u.id::text
               AND n.type = $3::varchar
               AND n.metadata->>'dedupeKey' = $5::text
           )`,
        [
          `Low stock: ${item.name}`,
          `${item.name} dropped to ${nextQty} ${stockUnit} (reorder level ${reorderLevel} ${stockUnit}) after ${opts.department} supply deduction.`,
          "inventory",
          JSON.stringify({ dedupeKey: lowDedupe, inventoryId: item.id }),
          lowDedupe,
        ],
      );
    }

    results.push({
      inventoryId: item.id,
      name: item.name,
      quantityBefore: currentQty,
      quantityDeducted: deductionInStockUnits,
      quantityAfter: nextQty,
      stockUnit,
      enteredQuantity: line.quantity,
      enteredUnit,
      duplicateSkipped: false,
      lowStockTriggered,
    });
  }

  return results;
}
