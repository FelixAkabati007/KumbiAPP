import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/hotels/folios/supplies
 * Returns ONLY guest-retail Folio supply items (`is_guest_folio_item = true`, `selling_price > 0`,
 * and `department_scope IN ('hotel', 'shared')`).
 * Strictly excludes light bulbs, cleaning consumables, maintenance hardware, kitchen, restaurant, and costs.
 */
export async function GET() {
  const access = await requirePermission("guestFolio");
  if (access.error) return access.error;

  try {
    await Promise.all([
      query(`ALTER TABLE public.inventory ADD COLUMN IF NOT EXISTS selling_price NUMERIC(12, 2)`),
      query(`ALTER TABLE public.inventory ADD COLUMN IF NOT EXISTS is_guest_folio_item BOOLEAN NOT NULL DEFAULT false`),
    ]).catch(() => undefined);

    const res = await query<{
      id: string;
      name: string | null;
      sku: string | null;
      category: string | null;
      department_scope: string | null;
      quantity: string | number | null;
      unit: string | null;
      selling_price: string | number | null;
    }>(
      `SELECT i.id,
              COALESCE(NULLIF(TRIM(i.name), ''), mi.name, '') AS name,
              COALESCE(NULLIF(TRIM(i.sku), ''), mi.barcode, '') AS sku,
              i.category,
              COALESCE(i.department_scope, 'shared') AS department_scope,
              i.quantity,
              COALESCE(NULLIF(TRIM(i.unit), ''), 'unit') AS unit,
              i.selling_price
       FROM public.inventory i
       LEFT JOIN public.menu_items mi ON mi.id = i.menu_item_id
       WHERE LOWER(COALESCE(i.category, '')) = 'supply'
         AND COALESCE((to_jsonb(i)->>'is_active')::boolean, true) = true
         AND COALESCE(LOWER(i.department_scope), 'shared') IN ('hotel', 'shared')
         AND COALESCE(i.is_guest_folio_item, false) = true
         AND i.selling_price IS NOT NULL
         AND i.selling_price > 0
       ORDER BY
         CASE COALESCE(LOWER(i.department_scope), 'shared')
           WHEN 'hotel' THEN 0
           ELSE 1
         END,
         COALESCE(NULLIF(TRIM(i.name), ''), mi.name, '') ASC`,
    );

    const supplies = res.rows.map((row) => ({
      id: row.id,
      name: row.name ?? "",
      sku: row.sku ?? "",
      category: row.category ?? "supply",
      departmentScope: (row.department_scope ?? "shared").toLowerCase(),
      quantity: Number(row.quantity ?? 0),
      unit: row.unit ?? "unit",
      sellingPrice:
        row.selling_price !== null && row.selling_price !== undefined
          ? Number(row.selling_price)
          : null,
    }));

    return NextResponse.json(
      { supplies },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } },
    );
  } catch (error) {
    console.error("Failed to fetch guest folio supplies:", error);
    return NextResponse.json(
      { error: "Failed to load hotel folio supplies" },
      { status: 500 },
    );
  }
}
