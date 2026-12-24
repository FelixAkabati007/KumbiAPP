import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { getInventoryUnitSqlExpression, getRecipeDeductionQuantity } from "@/lib/inventory-units";

const inventoryUnitSql = `COALESCE(${getInventoryUnitSqlExpression("i.container_unit")}, ${getInventoryUnitSqlExpression("i.unit")})`;

interface RawChefIngredient {
  id: string;
  name: string;
  quantity: number | string;
  unit: string | null;
  available: number | string | null;
  inventoryUnit: string | null;
  conversionRatio?: number | string | null;
  chefYieldPerStockUnit?: number | string | null;
  yieldFactor?: number | string | null;
  containerUnit?: string | null;
  quantityPerContainer?: number | string | null;
  densityGPerMl?: number | string | null;
}

const parseNullableNumber = (value: unknown) =>
  value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
    ? Number(value)
    : null;

export async function GET() {
  const session = await getSession();
  if (!session || !["kitchen", "admin", "manager", "restaurantManager"].includes(session.role)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  const result = await query<{
    id: string;
    name: string;
    description: string | null;
    category: string | null;
    ingredients: RawChefIngredient[];
    steps: Array<{ id: string; stepNumber: number; instruction: string; durationMinutes: number | null }>;
  }>(`
    SELECT mi.id, mi.name, mi.description, c.slug AS category,
      COALESCE(json_agg(DISTINCT jsonb_build_object(
        'id', ri.id, 'name', i.name, 'quantity', ri.quantity, 'unit', ri.unit,
        'available', COALESCE(i.quantity, 0), 'inventoryUnit', i.unit,
        'conversionRatio', i.conversion_ratio,
        'chefYieldPerStockUnit', i.chef_yield_per_stock_unit,
        'yieldFactor', active_uom.yield_factor,
        'containerUnit', i.container_unit,
        'quantityPerContainer', i.quantity_per_container,
        'densityGPerMl', i.density_g_per_ml
      )) FILTER (WHERE ri.id IS NOT NULL), '[]') AS ingredients,
      COALESCE((SELECT json_agg(jsonb_build_object(
        'id', rs.id, 'stepNumber', rs.step_number, 'instruction', rs.instruction,
        'durationMinutes', rs.duration_minutes
      ) ORDER BY rs.step_number) FROM recipe_steps rs WHERE rs.menu_item_id = mi.id), '[]') AS steps
    FROM menu_items mi
    LEFT JOIN categories c ON c.id = mi.category_id
    LEFT JOIN recipe_ingredients ri ON ri.menu_item_id = mi.id
    LEFT JOIN inventory i ON i.id = ri.inventory_item_id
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
    WHERE mi.is_available = true
      AND COALESCE(LOWER(c.slug), '') NOT IN ('beverage', 'beverages', 'drink', 'drinks')
    GROUP BY mi.id, c.slug
    ORDER BY mi.name ASC
  `);

  const formatted = result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    ingredients: (row.ingredients ?? []).map((ing) => {
      const qty = Number(ing.quantity || 0);
      const available = Number(ing.available || 0);
      const requiredInStockUnit = ing.inventoryUnit
        ? getRecipeDeductionQuantity(qty, ing.unit, ing.inventoryUnit, {
            chefYieldPerStockUnit: parseNullableNumber(ing.chefYieldPerStockUnit),
            yieldFactor: parseNullableNumber(ing.yieldFactor),
            conversionRatio: parseNullableNumber(ing.conversionRatio),
            containerUnit: ing.containerUnit ? String(ing.containerUnit) : null,
            quantityPerContainer: parseNullableNumber(ing.quantityPerContainer),
            densityGPerMl: parseNullableNumber(ing.densityGPerMl),
          })
        : null;
      const isUnitMismatch = Boolean(ing.inventoryUnit && requiredInStockUnit === null);
      const inStock = isUnitMismatch
        ? false
        : requiredInStockUnit !== null
          ? available >= requiredInStockUnit
          : available >= qty;
      return {
        id: ing.id,
        name: ing.name,
        quantity: qty,
        unit: ing.unit || "",
        available,
        inventoryUnit: ing.inventoryUnit || "",
        requiredInStockUnit,
        inStock,
        isUnitMismatch,
      };
    }),
    steps: row.steps ?? [],
  }));

  return NextResponse.json(formatted);
}
