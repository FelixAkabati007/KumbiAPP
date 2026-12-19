import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requirePermission, requireRole } from "@/lib/api-auth";
import { getInventoryUnitSqlExpression, getRecipeDeductionQuantity, isInventoryUnit } from "@/lib/inventory-units";
import { publishRealtime } from "@/lib/realtime";

const inventoryUnitSql = `COALESCE(${getInventoryUnitSqlExpression("i.container_unit")}, ${getInventoryUnitSqlExpression("i.unit")})`;
import { calculateInventoryLineCost } from "@/lib/inventory-cost";
import { recordMenuChange } from "@/lib/menu-change-events";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const { error } = await requireRole("admin", "restaurantManager", "manager", "kitchen");
    if (error) return error;

    const result = await query(
      `SELECT r.id, r.inventory_item_id, r.quantity, r.unit, i.name AS inventory_name, i.category AS inventory_category,
              i.quantity AS inventory_quantity,
              i.unit AS inventory_unit,
              COALESCE(active_uom.base_unit, i.base_unit, i.unit) AS inventory_base_unit,
              i.recipe_unit AS inventory_recipe_unit,
              i.conversion_ratio AS inventory_conversion_ratio,
              i.chef_yield_per_stock_unit AS inventory_chef_yield_per_stock_unit,
              active_uom.yield_factor AS inventory_yield_factor,
              i.container_unit AS inventory_container_unit,
              i.quantity_per_container AS inventory_quantity_per_container,
              i.conversion_type AS inventory_conversion_type, i.density_g_per_ml AS inventory_density, i.cost_per_item AS inventory_cost_price
       FROM recipe_ingredients r
       JOIN inventory i ON r.inventory_item_id = i.id
       LEFT JOIN LATERAL (
         SELECT u.base_unit, u.conversion_factor_to_base, u.yield_factor
         FROM inventory_item_uoms u
         WHERE u.inventory_id = i.id
           AND u.purchase_unit = ${inventoryUnitSql}
           AND u.is_active = true
           AND (u.effective_to IS NULL OR u.effective_to > CURRENT_TIMESTAMP)
         ORDER BY u.effective_from DESC
         LIMIT 1
       ) active_uom ON true
       WHERE r.menu_item_id = $1`,
      [id]
    );

    const parseNullableNumber = (value: unknown) =>
      value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
        ? Number(value)
        : null;

    // Derive stock status from the same shared unit-conversion logic used when
    // deducting inventory on sale, so Menu Management and Inventory Management
    // always agree on whether an ingredient/supply is truly stocked.
    const rows = result.rows.map((row) => {
      const chefYieldPerStockUnit = parseNullableNumber(row.inventory_chef_yield_per_stock_unit);
      const yieldFactor = parseNullableNumber(row.inventory_yield_factor);
      const conversionRatio = parseNullableNumber(row.inventory_conversion_ratio);
      const containerUnit = row.inventory_container_unit ? String(row.inventory_container_unit) : null;
      const quantityPerContainer = parseNullableNumber(row.inventory_quantity_per_container);
      const density = parseNullableNumber(row.inventory_density);

      const requiredInInventoryUnit = getRecipeDeductionQuantity(
        Number(row.quantity),
        row.unit,
        row.inventory_unit,
        {
          chefYieldPerStockUnit,
          yieldFactor,
          conversionRatio,
          containerUnit,
          quantityPerContainer,
          densityGPerMl: density,
        },
      );
      const availableQuantity = Number(row.inventory_quantity ?? 0);
      const stock_status = requiredInInventoryUnit === null
        ? "unit_mismatch"
        : availableQuantity <= 0
          ? "out_of_stock"
          : availableQuantity < requiredInInventoryUnit
            ? "low_stock"
            : "stocked";
      const cost = calculateInventoryLineCost({
        recipeQuantity: Number(row.quantity), recipeUnit: row.unit, inventoryUnit: row.inventory_unit,
        conversionRatio, chefYieldPerStockUnit, yieldFactor, containerUnit, quantityPerContainer,
        densityGPerMl: density,
        costPerInventoryUnit: row.inventory_cost_price,
      });
      return {
        ...row,
        stock_status,
        required_inventory_quantity: requiredInInventoryUnit,
        available_inventory_quantity: availableQuantity,
        cost_status: cost.status,
        cost_per_inventory_unit: cost.costPerInventoryUnit,
        line_cost: cost.lineCost,
        cost_reason: cost.reason,
      };
    });

    return NextResponse.json(rows);
  } catch (error) {
    console.error("Failed to fetch recipe:", error);
    return NextResponse.json({ error: "Failed to fetch recipe" }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const access = await requireRole("admin", "restaurantManager", "manager", "kitchen");
    if (access.error) return access.error;
    const session = access.session;

    const body = await request.json();
    const { inventory_item_id, quantity, unit, density_g_per_ml, chef_yield_per_stock_unit } = body;
    if (typeof unit !== "string" || !unit.trim() || !isInventoryUnit(unit)) {
      return NextResponse.json({ error: "Select a valid recipe unit." }, { status: 400 });
    }
    if (!inventory_item_id || typeof inventory_item_id !== "string") {
      return NextResponse.json({ error: "Select an inventory ingredient." }, { status: 400 });
    }
    if (!Number.isFinite(Number(quantity)) || Number(quantity) <= 0) {
      return NextResponse.json({ error: "Quantity must be greater than zero." }, { status: 400 });
    }
    const hasIncomingDensity = density_g_per_ml !== undefined && density_g_per_ml !== null && density_g_per_ml !== "";
    const parsedIncomingDensity = hasIncomingDensity ? Number(density_g_per_ml) : null;
    if (hasIncomingDensity && (!Number.isFinite(parsedIncomingDensity) || (parsedIncomingDensity ?? 0) <= 0)) {
      return NextResponse.json({ error: "Density must be greater than zero." }, { status: 400 });
    }
    const hasIncomingChefYield = chef_yield_per_stock_unit !== undefined && chef_yield_per_stock_unit !== null && chef_yield_per_stock_unit !== "";
    const parsedIncomingChefYield = hasIncomingChefYield ? Number(chef_yield_per_stock_unit) : null;
    if (hasIncomingChefYield && (!Number.isFinite(parsedIncomingChefYield) || (parsedIncomingChefYield ?? 0) <= 0)) {
      return NextResponse.json({ error: "Portions / yield per stock unit must be greater than zero." }, { status: 400 });
    }

  const inventoryResult = await query(
    `SELECT i.category, i.recipe_unit, i.unit, i.base_unit, i.conversion_ratio,
            i.chef_yield_per_stock_unit, i.container_unit, i.quantity_per_container,
            i.density_g_per_ml, active_uom.yield_factor
     FROM inventory i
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
     WHERE i.id = $1`,
    [inventory_item_id]
  );
  const inventory = inventoryResult.rows[0];
  if (!inventory) return NextResponse.json({ error: "Selected inventory item was not found." }, { status: 404 });
  const isSupply = ["supply", "packaging", "disposable", "equipment", "non-food"].includes(String(inventory.category ?? "").toLowerCase());
  const effectiveSupplyTargetUnit = inventory.recipe_unit || inventory.unit;

  const parseNullableNumber = (value: unknown) =>
    value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
      ? Number(value)
      : null;

  const effectiveChefYield = parsedIncomingChefYield ?? parseNullableNumber(inventory.chef_yield_per_stock_unit);
  const effectiveDensity = parsedIncomingDensity ?? parseNullableNumber(inventory.density_g_per_ml);

  const requiredInInventoryUnit = getRecipeDeductionQuantity(
    Number(quantity),
    unit,
    inventory.unit,
    {
      chefYieldPerStockUnit: effectiveChefYield,
      yieldFactor: parseNullableNumber(inventory.yield_factor),
      conversionRatio: parseNullableNumber(inventory.conversion_ratio),
      containerUnit: inventory.container_unit ? String(inventory.container_unit) : null,
      quantityPerContainer: parseNullableNumber(inventory.quantity_per_container),
      densityGPerMl: effectiveDensity,
    }
  );
  if (requiredInInventoryUnit === null) {
    return NextResponse.json({
      error: isSupply
        ? `Cannot convert ${unit} to the supply stock unit ${String(effectiveSupplyTargetUnit)}.`
        : `Cannot convert ${unit} to ${String(inventory.unit)}. Enter density (for weight ↔ volume) or portions per ${String(inventory.unit)} above.`,
    }, { status: 400 });
  }

  if (hasIncomingDensity || hasIncomingChefYield) {
    await query(
      `UPDATE inventory
       SET density_g_per_ml = COALESCE($1, density_g_per_ml),
           chef_yield_per_stock_unit = COALESCE($2, chef_yield_per_stock_unit),
           recipe_unit = COALESCE(NULLIF($3, ''), recipe_unit),
           last_updated = NOW()
       WHERE id = $4`,
      [parsedIncomingDensity, parsedIncomingChefYield, hasIncomingChefYield ? unit : null, inventory_item_id]
    );
    await publishRealtime("inventory.updated", inventory_item_id).catch(() => null);
  }

  const beforeResult = await query(`SELECT inventory_item_id, quantity, unit FROM recipe_ingredients WHERE menu_item_id = $1 AND inventory_item_id = $2`, [id, inventory_item_id]);
  await query(
    `INSERT INTO recipe_ingredients (menu_item_id, inventory_item_id, quantity, unit)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (menu_item_id, inventory_item_id)
       DO UPDATE SET quantity = $3, unit = $4`,
      [id, inventory_item_id, quantity, unit]
    );
    await recordMenuChange({ menuItemId: id, eventType: beforeResult.rows.length ? "RECIPE_INGREDIENT_UPDATED" : "RECIPE_INGREDIENT_ADDED", before: beforeResult.rows[0] || {}, after: { inventory_item_id, quantity, unit }, changedFields: ["quantity", "unit"], session });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to save recipe ingredient:", error);
    return NextResponse.json({ error: "Failed to save recipe ingredient" }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireRole("admin", "restaurantManager", "manager", "kitchen");
  if (access.error) return access.error;
  const body = await request.json();
  if (!Array.isArray(body.ingredients) || !Array.isArray(body.steps)) return NextResponse.json({ error: "ingredients and steps are required" }, { status: 400 });
  const requestedKey = request.headers.get("Idempotency-Key") || body.correlation_id;
  const correlationId = typeof requestedKey === "string" && requestedKey.trim() ? requestedKey.trim() : crypto.randomUUID();
  try {
    const parseNullableNumber = (value: unknown) =>
      value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
        ? Number(value)
        : null;

    await transaction(async (client) => {
      const beforeIngredients = await client.query(`SELECT inventory_item_id, quantity, unit FROM recipe_ingredients WHERE menu_item_id = $1 ORDER BY inventory_item_id`, [id]);
      const beforeSteps = await client.query(`SELECT step_number, instruction, duration_minutes FROM recipe_steps WHERE menu_item_id = $1 ORDER BY step_number`, [id]);

      const ingredientIds = Array.from(
        new Set(
          body.ingredients
            .map((item: { inventory_item_id?: unknown }) => String(item.inventory_item_id || ""))
            .filter(Boolean),
        ),
      );
      const inventoryLookup = new Map<string, Record<string, unknown>>();
      if (ingredientIds.length > 0) {
        const invRows = await client.query(
          `SELECT i.id, i.name, i.category, i.recipe_unit, i.unit, i.conversion_ratio,
                  i.chef_yield_per_stock_unit, i.container_unit, i.quantity_per_container,
                  i.density_g_per_ml, active_uom.yield_factor
           FROM inventory i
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
           WHERE i.id = ANY($1::uuid[])`,
          [ingredientIds],
        );
        for (const r of invRows.rows) {
          inventoryLookup.set(String(r.id), r);
        }
      }

      for (const item of body.ingredients) {
        if (!item.inventory_item_id || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0 || typeof item.unit !== "string" || !isInventoryUnit(item.unit)) {
          throw new Error("Invalid recipe ingredient");
        }
        const inv = inventoryLookup.get(String(item.inventory_item_id));
        if (!inv) {
          throw new Error("Selected inventory ingredient was not found.");
        }
        const isSupply = ["supply", "packaging", "disposable", "equipment", "non-food"].includes(String(inv.category ?? "").toLowerCase());
        const supplyTargetUnit = inv.recipe_unit || inv.unit;
        if (isSupply && !supplyTargetUnit) {
          throw new Error(`Configure a stock unit for ${String(inv.name || "supply")} before adding it to a menu.`);
        }
        const requiredInInventoryUnit = getRecipeDeductionQuantity(
          Number(item.quantity),
          item.unit,
          String(inv.unit || ""),
          {
            chefYieldPerStockUnit: parseNullableNumber(inv.chef_yield_per_stock_unit),
            yieldFactor: parseNullableNumber(inv.yield_factor),
            conversionRatio: parseNullableNumber(inv.conversion_ratio),
            containerUnit: inv.container_unit ? String(inv.container_unit) : null,
            quantityPerContainer: parseNullableNumber(inv.quantity_per_container),
            densityGPerMl: parseNullableNumber(inv.density_g_per_ml),
          },
        );
        if (requiredInInventoryUnit === null) {
          throw new Error(
            `Cannot convert ${item.unit} to the Inventory stock unit ${String(inv.unit)} for ${String(inv.name || "ingredient")}.`,
          );
        }
      }

      await client.query(`DELETE FROM recipe_ingredients WHERE menu_item_id = $1`, [id]);
      for (const item of body.ingredients) {
        await client.query(`INSERT INTO recipe_ingredients (menu_item_id, inventory_item_id, quantity, unit) VALUES ($1,$2,$3,$4)`, [id, item.inventory_item_id, Number(item.quantity), item.unit]);
      }
      await client.query(`DELETE FROM recipe_steps WHERE menu_item_id = $1`, [id]);
      for (const [index, step] of body.steps.entries()) {
        if (typeof step.instruction !== "string" || !step.instruction.trim()) continue;
        await client.query(`INSERT INTO recipe_steps (menu_item_id, step_number, instruction, duration_minutes) VALUES ($1,$2,$3,$4)`, [id, index + 1, step.instruction.trim(), Number.isFinite(Number(step.duration_minutes)) ? Number(step.duration_minutes) : null]);
      }
      const afterIngredients = await client.query(`SELECT inventory_item_id, quantity, unit FROM recipe_ingredients WHERE menu_item_id = $1 ORDER BY inventory_item_id`, [id]);
      const afterSteps = await client.query(`SELECT step_number, instruction, duration_minutes FROM recipe_steps WHERE menu_item_id = $1 ORDER BY step_number`, [id]);
      await recordMenuChange({ menuItemId: id, eventType: "RECIPE_UPDATED", before: { ingredients: beforeIngredients.rows, steps: beforeSteps.rows }, after: { ingredients: afterIngredients.rows, steps: afterSteps.rows }, changedFields: ["ingredients", "steps"], session: access.session, correlationId }, client);
    });
    return NextResponse.json({ success: true, correlation_id: correlationId });
  } catch (error) {
    console.error("Failed to save recipe atomically:", error);
    return NextResponse.json({ error: "Recipe was not saved. No changes were committed." }, { status: 400 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const inventoryItemId = searchParams.get("inventoryItemId");

  if (!inventoryItemId) {
      return NextResponse.json({ error: "Missing inventoryItemId" }, { status: 400 });
  }

  try {
    const access = await requireRole("admin", "restaurantManager", "manager", "kitchen");
    if (access.error) return access.error;
    const beforeResult = await query(`SELECT inventory_item_id, quantity, unit FROM recipe_ingredients WHERE menu_item_id = $1 AND inventory_item_id = $2`, [id, inventoryItemId]);
    await query(
      `DELETE FROM recipe_ingredients WHERE menu_item_id = $1 AND inventory_item_id = $2`,
      [id, inventoryItemId]
    );
    if (beforeResult.rows[0]) await recordMenuChange({ menuItemId: id, eventType: "RECIPE_INGREDIENT_REMOVED", before: beforeResult.rows[0], after: {}, changedFields: ["quantity", "unit"], session: access.session });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to delete recipe ingredient:", error);
    return NextResponse.json({ error: "Failed to delete recipe ingredient" }, { status: 500 });
  }
}
