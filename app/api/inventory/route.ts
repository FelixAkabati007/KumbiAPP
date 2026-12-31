import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requirePermission, requireRole } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { updateSystemState } from "@/lib/system-sync";
import { publishRealtime } from "@/lib/realtime";
import {
  isInventoryUnit,
  validateInventoryNumber,
} from "@/lib/inventory-validation";
import {
  isInventoryBaseUnit,
  getInventoryBaseUnit,
  getInventoryUnitCompatibilityError,
  normalizeInventoryUnit,
  normalizeCountLabel,
  getInventoryDeductionQuantity,
  getPurchaseToStockQuantity,
  getInventoryUnitSqlExpression,
} from "@/lib/inventory-units";
import { getInventoryCostValidationError } from "@/lib/inventory-cost";
import { getCanonicalInventoryMenuLedger } from "@/lib/canonical-menu-ledger";
const inventoryUnitSql = `COALESCE(${getInventoryUnitSqlExpression("i.container_unit")}, ${getInventoryUnitSqlExpression("i.unit")})`;

export async function GET() {
  try {
    const access = await requirePermission("inventory");
    if (access.error) return access.error;

    // Auto-heal existing inventory items where packaging data exists but stock quantity or packaging costs were never initialized or synced
    if (process.env.NODE_ENV !== "test") {
      await query(`
        UPDATE inventory
        SET container_count = CASE WHEN (container_count = 0 OR container_count IS NULL) AND quantity_per_container > 0 AND (cost_per_container > 0 OR cost_price > 0) AND NOT EXISTS (SELECT 1 FROM inventory_movements im WHERE im.inventory_id = inventory.id) THEN 1 ELSE container_count END,
            quantity = CASE WHEN (quantity = 0 OR quantity IS NULL) AND quantity_per_container > 0 AND NOT EXISTS (SELECT 1 FROM inventory_movements im WHERE im.inventory_id = inventory.id) THEN ROUND(COALESCE(NULLIF(container_count, 0), 1) * quantity_per_container, 4) ELSE quantity END,
            cost_price = CASE WHEN (cost_price = 0 OR cost_price IS NULL) AND cost_per_container > 0 THEN ROUND(cost_per_container * COALESCE(NULLIF(container_count, 0), 1), 2) ELSE cost_price END,
            cost_per_item = CASE WHEN (cost_per_item = 0 OR cost_per_item IS NULL) AND cost_per_container > 0 AND quantity_per_container > 0 THEN ROUND(cost_per_container / quantity_per_container, 4) ELSE cost_per_item END,
            last_updated = NOW()
        WHERE (((quantity = 0 OR quantity IS NULL) AND quantity_per_container > 0 AND NOT EXISTS (SELECT 1 FROM inventory_movements im WHERE im.inventory_id = inventory.id))
           OR ((cost_price = 0 OR cost_price IS NULL) AND cost_per_container > 0)
           OR ((cost_per_item = 0 OR cost_per_item IS NULL) AND cost_per_container > 0 AND quantity_per_container > 0))
      `).catch((err) => console.error("Auto-heal inventory items failed:", err));
    }

    const res = await query(
      `SELECT i.*, mi.name as menu_item_name, mi.barcode as menu_item_barcode,
        EXISTS (SELECT 1 FROM inventory_movements im WHERE im.inventory_id = i.id) AS has_movements,
        active_uom.base_unit AS active_uom_base_unit,
        active_uom.conversion_factor_to_base AS active_uom_factor,
        CASE WHEN LOWER(COALESCE(i.unit, '')) = LOWER(COALESCE(i.base_unit, '')) THEN false
             WHEN active_uom.inventory_id IS NOT NULL THEN false
             ELSE true END AS conversion_rule_missing
       FROM inventory i
       LEFT JOIN menu_items mi ON mi.id = i.menu_item_id
       LEFT JOIN LATERAL (
         SELECT u.inventory_id, u.base_unit, u.conversion_factor_to_base
         FROM inventory_item_uoms u
         WHERE u.inventory_id = i.id AND u.purchase_unit = ${inventoryUnitSql}
           AND u.is_active = true AND (u.effective_to IS NULL OR u.effective_to > CURRENT_TIMESTAMP)
         ORDER BY u.effective_from DESC LIMIT 1
       ) active_uom ON true
       WHERE COALESCE((to_jsonb(i)->>'is_active')::boolean, true) = true
       ORDER BY i.last_updated DESC`,
    );
    const canonicalMenuLedger = await getCanonicalInventoryMenuLedger();
    const availabilityByMenuId = new Map(
      canonicalMenuLedger.map((item) => [String(item.id), item]),
    );
    const availabilityByInventoryName = new Map(
      canonicalMenuLedger.map((item) => [item.name.trim().toLowerCase(), item]),
    );
    return NextResponse.json(
      res.rows.map((r: Record<string, unknown>) => {
        const rawQty = Number(r.quantity ?? 0);
        const qtyPerContainer = Number(r.quantity_per_container ?? 0);
        const containerCnt = Number(r.container_count ?? 0);
        const costPerCont = Number(r.cost_per_container ?? 0);
        const rawCostPrice = Number(r.cost_price ?? 0);
        const hasMovements = Boolean(r.has_movements);
        const effectiveContainerCount = containerCnt > 0 ? containerCnt : ((!hasMovements && qtyPerContainer > 0 && (costPerCont > 0 || rawCostPrice > 0)) ? 1 : 0);
        const effectiveQuantity = rawQty > 0 ? rawQty : (effectiveContainerCount > 0 && qtyPerContainer > 0 ? effectiveContainerCount * qtyPerContainer : rawQty);
        const effectiveCostPrice = rawCostPrice > 0 ? rawCostPrice : (costPerCont > 0 && effectiveContainerCount > 0 ? costPerCont * effectiveContainerCount : costPerCont);
        const effectiveCostPerItem = Number(r.cost_per_item ?? 0) > 0 ? Number(r.cost_per_item) : (costPerCont > 0 && qtyPerContainer > 0 ? costPerCont / qtyPerContainer : 0);

        return {
          id: r.id,
          name: r.menu_item_name ?? r.name ?? "",
          sku: r.menu_item_barcode ?? r.sku ?? "",
          category: r.category ?? "ingredient",
          departmentScope: r.department_scope ?? "shared",
          quantity: String(effectiveQuantity),
          unit: r.unit ?? "units",
          containerUnit: r.container_unit ?? "",
          quantityPerContainer: String(r.quantity_per_container ?? 1),
          containerCount: String(effectiveContainerCount),
          costPerContainer: String(r.cost_per_container ?? 0),
          costPerItem: String(effectiveCostPerItem),
          sellingPrice: r.selling_price != null ? String(r.selling_price) : "",
          isGuestFolioItem: Boolean(r.is_guest_folio_item),
          reorderLevel: String(r.reorder_level ?? 0),
          cost: String(effectiveCostPrice),
          supplier: r.supplier ?? "",
          lastUpdated: r.last_updated ?? undefined,
          menuItemId: r.menu_item_id ?? undefined,
          baseUnit: r.active_uom_base_unit ?? r.base_unit ?? undefined,
          recipeUnit: r.active_uom_base_unit ?? r.recipe_unit ?? undefined,
          conversionRatio: String(r.active_uom_factor ?? r.conversion_ratio ?? ""),
          conversionType: r.conversion_type ?? "standard",
          conversionRuleMissing: Boolean(r.conversion_rule_missing),
          chefYieldPerStockUnit: r.chef_yield_per_stock_unit != null ? String(r.chef_yield_per_stock_unit) : undefined,
          densityGPerMl: r.density_g_per_ml != null ? String(r.density_g_per_ml) : undefined,
          canonicalMenuAvailability:
            (r.menu_item_id ? availabilityByMenuId.get(String(r.menu_item_id))?.inStock : undefined) ??
            availabilityByInventoryName.get(String(r.menu_item_name ?? r.name ?? "").trim().toLowerCase())?.inStock ??
            null,
        };
      }),
    );
  } catch (error) {
    console.error("Inventory GET failed:", error);
    return NextResponse.json(
      { error: "Failed to fetch inventory" },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  try {
    const access = await requireRole("admin", "manager", "restaurantManager");
    if (access.error) return access.error;
    const session = access.session;
    const body = await req.json();
    const {
      menuItemId,
      quantity,
      unit,
      reorderLevel,
      cost,
      supplier,
      name,
      sku,
      category,
      containerUnit,
      quantityPerContainer,
      containerCount,
      costPerContainer,
      costPerItem,
      sellingPrice,
      isGuestFolioItem,
      baseUnit,
      densityGPerMl,
      recipeUnit,
      conversionRatio,
      conversionType,
      chefYieldPerStockUnit,
      departmentScope,
    } = body;
    for (const [field, value] of Object.entries({
      quantity,
      reorderLevel,
      cost,
      densityGPerMl,
      chefYieldPerStockUnit,
    })) {
      const error = validateInventoryNumber(value, field);
      if (error) return NextResponse.json({ error }, { status: 400 });
    }
    const resolvedScope = departmentScope ? String(departmentScope).toLowerCase() : "shared";
    const resolvedCat = category ? String(category).toLowerCase() : "ingredient";
    const wantsGuestRetail = Boolean(isGuestFolioItem);
    const parsedSellingPrice =
      sellingPrice !== undefined && sellingPrice !== null && String(sellingPrice).trim() !== ""
        ? Number(sellingPrice)
        : null;
    if (wantsGuestRetail) {
      if (resolvedCat !== "supply" || !["hotel", "shared"].includes(resolvedScope)) {
        return NextResponse.json(
          { error: "Only Hotel Operations or Shared supplies can be enabled for Guest Folio billing" },
          { status: 400 },
        );
      }
      if (parsedSellingPrice === null || !Number.isFinite(parsedSellingPrice) || parsedSellingPrice <= 0) {
        return NextResponse.json(
          { error: "Set a Guest Selling Price greater than zero before enabling Folio retail billing" },
          { status: 400 },
        );
      }
    }
    if (unit && !isInventoryUnit(String(unit)))
      return NextResponse.json(
        { error: "Invalid inventory unit" },
        { status: 400 },
      );
    if (containerUnit && !isInventoryUnit(String(containerUnit)))
      return NextResponse.json(
        { error: "Invalid container unit" },
        { status: 400 },
      );
    if (baseUnit && !isInventoryBaseUnit(String(baseUnit)))
      return NextResponse.json({ error: "Invalid base unit" }, { status: 400 });
    if (recipeUnit && !isInventoryUnit(String(recipeUnit)))
      return NextResponse.json(
        { error: "Invalid recipe unit" },
        { status: 400 },
      );
    const normalizedStockUnit = unit ? normalizeInventoryUnit(String(unit)) : null;
    const normalizedRecipeUnit = recipeUnit
      ? normalizeInventoryUnit(String(recipeUnit))
      : normalizedStockUnit;
    const unitCompatibilityError =
      normalizedRecipeUnit && normalizedStockUnit
        ? getInventoryUnitCompatibilityError(
            normalizedRecipeUnit,
            normalizedStockUnit,
            densityGPerMl ? Number(densityGPerMl) : null,
          )
        : null;
    const chefYield = chefYieldPerStockUnit === "" || chefYieldPerStockUnit == null ? null : Number(chefYieldPerStockUnit);
    if (chefYield !== null && (!Number.isFinite(chefYield) || chefYield <= 0)) return NextResponse.json({ error: "Chef yield must be greater than zero" }, { status: 400 });
    const hasChefYield = chefYield !== null;
    if (unitCompatibilityError && !hasChefYield)
      return NextResponse.json(
        { error: unitCompatibilityError },
        { status: 400 },
      );
    if (
      conversionType &&
      !["standard", "pack"].includes(String(conversionType))
    )
      return NextResponse.json(
        { error: "Invalid conversion type" },
        { status: 400 },
      );
    const ratioError = validateInventoryNumber(
      conversionRatio,
      "Conversion ratio",
    );
    if (
      ratioError ||
      (conversionRatio !== undefined &&
        conversionRatio !== "" &&
        Number(conversionRatio) <= 0)
    )
      return NextResponse.json(
        { error: ratioError ?? "Conversion ratio must be greater than zero" },
        { status: 400 },
      );
    for (const [field, value] of Object.entries({
      quantityPerContainer,
      containerCount,
      costPerContainer,
      costPerItem,
      sellingPrice,
    })) {
      const error = validateInventoryNumber(value, field);
      if (error) return NextResponse.json({ error }, { status: 400 });
    }
    const costValidationError = getInventoryCostValidationError(
      costPerContainer ?? 0,
      quantityPerContainer ?? 0,
    );
    if (costValidationError)
      return NextResponse.json({ error: costValidationError }, { status: 400 });
    const normalizedQuantity =
      quantityPerContainer && containerCount
        ? Number(quantityPerContainer) * Number(containerCount)
        : Number(quantity ?? 0);
    const normalizedCostPerItem =
      costPerContainer && quantityPerContainer
        ? Number(costPerContainer) / Number(quantityPerContainer)
        : Number(costPerItem ?? 0);
    const resolvedBaseUnit = baseUnit || getInventoryBaseUnit(unit) || null;
    const resolvedDensity = densityGPerMl ? Number(densityGPerMl) : null;
    const resolvedRecipeUnit =
      recipeUnit || getInventoryBaseUnit(unit) || unit || "unit";
    const autoRatio = (normalizedStockUnit && normalizedRecipeUnit)
      ? getInventoryDeductionQuantity(1, normalizedStockUnit, normalizedRecipeUnit, resolvedDensity)
      : null;
    const resolvedConversionRatio = conversionRatio
      ? Number(conversionRatio)
      : (autoRatio && autoRatio > 0)
        ? autoRatio
        : (quantityPerContainer && Number(quantityPerContainer) > 0)
          ? Number(quantityPerContainer)
          : 1;
    const resolvedConversionType =
      conversionType === "pack" ? "pack" : "standard";
    if (!menuItemId && !String(name ?? "").trim())
      return NextResponse.json(
        { error: "Name is required for standalone inventory items" },
        { status: 400 },
      );
    const canonicalNow = await getCanonicalTransactionTimestamp();
    const res = await transaction(async (client) => {
      let res;
      if (menuItemId) {
      res = await client.query(
        `INSERT INTO inventory (menu_item_id, quantity, unit, reorder_level, cost_price, supplier, container_unit, quantity_per_container, container_count, cost_per_container, cost_per_item, base_unit, density_g_per_ml, recipe_unit, conversion_ratio, conversion_type, chef_yield_per_stock_unit, last_updated) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::timestamptz) ON CONFLICT (menu_item_id) DO UPDATE SET quantity=inventory.quantity + EXCLUDED.quantity, unit=EXCLUDED.unit, reorder_level=EXCLUDED.reorder_level, cost_price=EXCLUDED.cost_price, supplier=EXCLUDED.supplier, container_unit=EXCLUDED.container_unit, quantity_per_container=EXCLUDED.quantity_per_container, container_count=EXCLUDED.container_count, cost_per_container=EXCLUDED.cost_per_container, cost_per_item=EXCLUDED.cost_per_item, base_unit=EXCLUDED.base_unit, density_g_per_ml=EXCLUDED.density_g_per_ml, recipe_unit=EXCLUDED.recipe_unit, conversion_ratio=EXCLUDED.conversion_ratio, conversion_type=EXCLUDED.conversion_type, chef_yield_per_stock_unit=EXCLUDED.chef_yield_per_stock_unit, last_updated=EXCLUDED.last_updated RETURNING id, quantity`,
        [
          menuItemId,
          normalizedQuantity,
          unit ?? "units",
          reorderLevel ?? 0,
          cost ?? 0,
          supplier ?? null,
          containerUnit ?? null,
          quantityPerContainer ?? 1,
          containerCount ?? 0,
          costPerContainer ?? 0,
          normalizedCostPerItem,
          resolvedBaseUnit,
          resolvedDensity,
          resolvedRecipeUnit,
          resolvedConversionRatio,
          resolvedConversionType,
          chefYield,
          canonicalNow,
        ],
      );
    } else {
      res = await client.query(
        `INSERT INTO inventory (name, sku, category, quantity, unit, reorder_level, cost_price, supplier, container_unit, quantity_per_container, container_count, cost_per_container, cost_per_item, base_unit, density_g_per_ml, recipe_unit, conversion_ratio, conversion_type, chef_yield_per_stock_unit, last_updated) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::timestamptz) RETURNING id`,
        [
          String(name).trim(),
          sku ?? "",
          category ?? "ingredient",
          normalizedQuantity,
          unit ?? "units",
          reorderLevel ?? 0,
          cost ?? 0,
          supplier ?? null,
          containerUnit ?? null,
          quantityPerContainer ?? 1,
          containerCount ?? 0,
          costPerContainer ?? 0,
          normalizedCostPerItem,
          resolvedBaseUnit,
          resolvedDensity,
          resolvedRecipeUnit,
          resolvedConversionRatio,
          resolvedConversionType,
          chefYield,
          canonicalNow,
        ],
      );
    }

    const purchaseUnit =
      normalizeCountLabel(String(containerUnit ?? unit ?? "unit")) ||
      normalizeInventoryUnit(String(containerUnit ?? unit ?? "unit")) ||
      "unit";
    const activeStockBaseUnit =
      normalizeInventoryUnit(String(unit ?? "unit")) || "unit";
    const computedPurchaseFactor =
      containerUnit && purchaseUnit !== activeStockBaseUnit
        ? getPurchaseToStockQuantity(1, String(containerUnit), String(unit ?? "unit"), {
            containerUnit: String(containerUnit),
            quantityPerContainer: quantityPerContainer ? Number(quantityPerContainer) : null,
            densityGPerMl: resolvedDensity,
          }) ?? (quantityPerContainer && Number(quantityPerContainer) > 0 ? Number(quantityPerContainer) : 1)
        : 1;
    if (purchaseUnit && activeStockBaseUnit && Number.isFinite(computedPurchaseFactor) && computedPurchaseFactor > 0) {
      await client.query(
        "UPDATE inventory_item_uoms SET is_active = false, effective_to = CURRENT_TIMESTAMP WHERE inventory_id = $1 AND is_active = true",
        [res.rows[0].id],
      );
      await client.query(
        `INSERT INTO inventory_item_uoms
          (inventory_id, purchase_unit, base_unit, conversion_factor_to_base, density_g_per_ml, yield_factor, is_active, effective_from)
         VALUES ($1, $2, $3, $4, $5, $6, true, CURRENT_TIMESTAMP)`,
        [res.rows[0].id, purchaseUnit, activeStockBaseUnit, computedPurchaseFactor, resolvedDensity, 1],
      );
    }

    if (menuItemId && res.rows[0]?.id) {
      await client.query(
        `UPDATE menu_items
         SET direct_inventory_id = COALESCE(direct_inventory_id, $1),
             inventory_mode = CASE
               WHEN NOT EXISTS (SELECT 1 FROM recipe_ingredients ri WHERE ri.menu_item_id = menu_items.id) THEN 'direct'
               ELSE inventory_mode
             END
         WHERE id = $2`,
        [res.rows[0].id, menuItemId],
      );
    }

    if (departmentScope && ["housekeeping", "kitchen", "restaurant", "hotel", "operations", "shared"].includes(String(departmentScope))) {
      await client.query(
        `UPDATE inventory SET department_scope = $2 WHERE id = $1`,
        [res.rows[0].id, String(departmentScope)],
      );
    }

    const effectiveIsGuestFolio =
      wantsGuestRetail &&
      resolvedCat === "supply" &&
      ["hotel", "shared"].includes(resolvedScope);
    await client.query(
      `UPDATE inventory
       SET selling_price = $2,
           is_guest_folio_item = $3
       WHERE id = $1`,
      [
        res.rows[0].id,
        parsedSellingPrice !== null && Number.isFinite(parsedSellingPrice) && parsedSellingPrice >= 0
          ? parsedSellingPrice.toFixed(2)
          : null,
        effectiveIsGuestFolio,
      ],
    );

    return res;
    });

    await logAudit({
      performedBy: session?.id,
      action: "UPDATE_INVENTORY",
      entityType: "INVENTORY",
      entityId: res.rows[0].id,
      details: {
        ...body,
        actor: { id: session.id, name: session.email, role: session.role },
        item: {
          name: String(name ?? "").trim(),
          sku: String(sku ?? ""),
          category: category ?? "ingredient",
          unit: unit ?? "units",
          containerUnit: containerUnit ?? "",
          quantityPerContainer: String(quantityPerContainer ?? 1),
          containerCount: String(containerCount ?? 0),
          costPerContainer: String(costPerContainer ?? 0),
          costPerItem: String(normalizedCostPerItem),
          reorderLevel: String(reorderLevel ?? 0),
          cost: String(cost ?? 0),
          supplier: supplier ?? "",
        },
      },
      ipAddress: req.headers.get("x-forwarded-for") || "unknown",
      occurredAt: canonicalNow,
    });
    await updateSystemState("inventory");
    await publishRealtime("inventory.updated", res.rows[0].id);
    return NextResponse.json({ id: res.rows[0].id }, { status: 201 });
  } catch (error) {
    console.error("Inventory POST failed:", error);
    return NextResponse.json(
      { error: "Failed to upsert inventory" },
      { status: 500 },
    );
  }
}
