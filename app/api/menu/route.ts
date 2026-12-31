import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requireSession } from "@/lib/api-auth";
import { canAccessApiRoute } from "@/lib/roles";
import { logAudit } from "@/lib/audit";
import { updateSystemState } from "@/lib/system-sync";
import { publishRealtime } from "@/lib/realtime";
import { calculateMenuAvailability } from "@/lib/menu-availability";
import { getInventoryUnitSqlExpression } from "@/lib/inventory-units";

const inventoryUnitSql = `COALESCE(${getInventoryUnitSqlExpression("i.container_unit")}, ${getInventoryUnitSqlExpression("i.unit")})`;

async function ensureCategory(slug: string): Promise<string> {
  const existing = await query<{ id: string }>(
    `SELECT id FROM categories WHERE slug = $1`,
    [slug]
  );
  if (existing.rows.length > 0) return existing.rows[0].id;
  const name = slug.charAt(0).toUpperCase() + slug.slice(1);
  const created = await query<{ id: string }>(
    `INSERT INTO categories (name, slug) VALUES ($1, $2) RETURNING id`,
    [name, slug]
  );
  return created.rows[0].id;
}

export async function GET() {
  try {
    const { session, error } = await requireSession();
    if (error) return error;
    if (!canAccessApiRoute(session.role, "/api/menu")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const res = await query<{
      id: string;
      name: string;
      description: string | null;
      price: string;
      barcode: string | null;
      is_available: boolean;
      availability_mode: "manual" | "automatic";
      image_url: string | null;
      category_slug: string | null;
      recipe_count: string;
      unavailable_ingredients: string[] | null;
      inventory_mode: "recipe" | "direct";
      direct_inventory_id: string | null;
      direct_units_per_sale: string;
      direct_inventory_quantity: string | null;
      direct_inventory_category: string | null;
      legacy_inventory_quantity: string | null;
      recipe_ingredients: Array<{ name: string; requiredQuantity: number; recipeUnit: string | null; availableQuantity: number | null; stockUnit: string | null; conversionRatio: number | null; densityGPerMl: number | null }> | null;
    }>(
      `
      SELECT mi.id, mi.name, mi.description, mi.price, mi.barcode, mi.is_available, mi.availability_mode,
             mi.image_url, c.slug AS category_slug, mi.inventory_mode, mi.direct_inventory_id, mi.direct_units_per_sale,
             di.quantity::text AS direct_inventory_quantity, di.category AS direct_inventory_category,
             legacy_i.quantity::text AS legacy_inventory_quantity,
             COUNT(ri.id)::text AS recipe_count,
             ARRAY_REMOVE(ARRAY_AGG(CASE WHEN ri.id IS NOT NULL AND COALESCE(i.quantity, 0) < (ri.quantity / NULLIF(COALESCE(i.chef_yield_per_stock_unit, active_uom.conversion_factor_to_base * active_uom.yield_factor, i.conversion_ratio, 1), 0)) THEN i.name END), NULL) AS unavailable_ingredients,
             COALESCE(json_agg(json_build_object('name', i.name, 'requiredQuantity', ri.quantity, 'recipeUnit', ri.unit, 'availableQuantity', i.quantity, 'stockUnit', i.unit, 'conversionRatio', COALESCE(i.chef_yield_per_stock_unit, active_uom.conversion_factor_to_base * active_uom.yield_factor, i.conversion_ratio), 'densityGPerMl', i.density_g_per_ml)) FILTER (WHERE ri.id IS NOT NULL), '[]') AS recipe_ingredients
      FROM menu_items mi
      LEFT JOIN categories c ON mi.category_id = c.id
      LEFT JOIN recipe_ingredients ri ON ri.menu_item_id = mi.id
      LEFT JOIN inventory i ON i.id = ri.inventory_item_id
      LEFT JOIN LATERAL (
        SELECT u.base_unit, u.conversion_factor_to_base, u.yield_factor
        FROM inventory_item_uoms u
        WHERE u.inventory_id = i.id AND u.purchase_unit = ${inventoryUnitSql}
          AND u.is_active = true AND (u.effective_to IS NULL OR u.effective_to > CURRENT_TIMESTAMP)
        ORDER BY u.effective_from DESC LIMIT 1
      ) active_uom ON true
      LEFT JOIN inventory di ON di.id = mi.direct_inventory_id
      LEFT JOIN LATERAL (
        SELECT inv.quantity
        FROM inventory inv
        WHERE mi.inventory_mode = 'recipe'
          AND (
            inv.menu_item_id = mi.id
            OR LOWER(TRIM(COALESCE(inv.name, ''))) = LOWER(TRIM(mi.name))
          )
        ORDER BY (inv.menu_item_id = mi.id) DESC NULLS LAST, inv.quantity DESC
        LIMIT 1
      ) legacy_i ON true
      GROUP BY mi.id, c.slug, mi.inventory_mode, mi.availability_mode, mi.direct_inventory_id, mi.direct_units_per_sale, di.quantity, di.category, legacy_i.quantity
      ORDER BY mi.created_at DESC
      `
    );

    const seenIds = new Set<string>();
    const items = res.rows
      .filter((r) => {
        if (!r.id || seenIds.has(r.id)) return false;
        seenIds.add(r.id);
        return true;
      })
      .map((r) => ({
        id: r.id,
        isAvailable: r.is_available,
        availabilityMode: r.availability_mode,
        name: r.name,
        description: r.description ?? "",
        price: Number(r.price),
        barcode: r.barcode ?? undefined,
        inventoryMode: r.inventory_mode,
        directInventoryId: r.direct_inventory_id ?? undefined,
        directUnitsPerSale: Number(r.direct_units_per_sale),
        directInventoryQuantity: r.direct_inventory_quantity == null ? undefined : Number(r.direct_inventory_quantity),
        ...(() => {
          const fallbackLegacyQty =
            r.legacy_inventory_quantity != null
              ? Number(r.legacy_inventory_quantity)
              : r.direct_inventory_quantity != null
                ? Number(r.direct_inventory_quantity)
                : null;
          const availability = calculateMenuAvailability({
            inventoryMode: r.inventory_mode,
            availabilityMode: r.availability_mode,
            isAvailable: r.is_available,
            directQuantity: r.direct_inventory_quantity == null ? null : Number(r.direct_inventory_quantity),
            directUnitsPerSale: Number(r.direct_units_per_sale),
            ingredients: r.recipe_ingredients ?? [],
            legacyQuantity: fallbackLegacyQty,
          });
          return {
            inStock: availability.inStock,
            availableUnits: availability.availableUnits,
            stockStatus: availability.stockStatus,
            stockShortages: availability.stockShortages,
            shortageDetails: availability.shortageDetails,
          };
        })(),
        image: r.image_url ?? undefined,
        category: (r.category_slug || "ghanaian") as
          | "ghanaian"
          | "continental"
          | "beverages"
          | "desserts"
          | "sides",
      }));
    return NextResponse.json(items);
  } catch (error) {
    console.error("Menu GET failed:", error);
    return NextResponse.json(
      { error: "Failed to fetch menu" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const session = await getSession();
    if (!session || !["admin", "manager", "restaurantManager"].includes(session.role)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const body = await req.json();
    const { name, description, price, category, barcode, image, inventoryMode = "recipe", directInventoryId = null, directUnitsPerSale = 1, availabilityMode = "manual" } = body;
    if (!["recipe", "direct"].includes(inventoryMode) || !["manual", "automatic"].includes(availabilityMode) || (inventoryMode === "direct" && !directInventoryId)) {
      return NextResponse.json({ error: "Direct-stock items require an inventory item" }, { status: 400 });
    }

    const cleanName = typeof name === "string" ? name.trim() : "";
    if (!cleanName || typeof price !== "number" || !category) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    const categoryId = await ensureCategory(category);

    // Prevent accidental duplicate menu item rows with the same name & category
    const existingDuplicate = await query<{ id: string }>(
      `SELECT id::text AS id
       FROM menu_items
       WHERE LOWER(TRIM(name)) = LOWER(TRIM($1::text))
         AND category_id = $2
       ORDER BY created_at ASC
       LIMIT 1`,
      [cleanName, categoryId],
    ).catch(() => ({ rows: [] as Array<{ id: string }> }));

    if (existingDuplicate.rows[0]?.id) {
      return NextResponse.json(
        {
          error: `A menu item named "${cleanName}" already exists in this category. Edit the existing item instead of creating a duplicate.`,
          existingId: existingDuplicate.rows[0].id,
        },
        { status: 409 },
      );
    }

    const result = await query<{ id: string }>(
      `
      INSERT INTO menu_items
        (name, description, price, category_id, image_url, barcode, is_available, availability_mode, inventory_mode, direct_inventory_id, direct_units_per_sale)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING id
      `,
      [
        cleanName,
        description ?? null,
        price,
        categoryId,
        image?.trim() || null,
        barcode?.trim() || null,
        true,
        availabilityMode,
        inventoryMode,
        directInventoryId,
        directUnitsPerSale,
      ]
    );

    await logAudit({
      performedBy: session?.id,
      action: "CREATE_MENU_ITEM",
      entityType: "MENU",
      entityId: result.rows[0].id,
      details: body,
      ipAddress: req.headers.get("x-forwarded-for") || "unknown",
    });

    await updateSystemState("menu");
    await publishRealtime("menu.updated", result.rows[0].id);

    return NextResponse.json({ id: result.rows[0].id }, { status: 201 });
  } catch (error) {
    console.error("Menu POST failed:", error);
    return NextResponse.json(
      { error: "Failed to create menu item" },
      { status: 500 }
    );
  }
}

