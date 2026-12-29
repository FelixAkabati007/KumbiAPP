import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { publishRealtime } from "@/lib/realtime";
import { calculateTaxes, getTaxConfiguration, roundMoney } from "@/lib/tax";
import { propertyDayExpression } from "@/lib/operational-day";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { getCanonicalMenuLedger } from "@/lib/canonical-menu-ledger";
import { validateAndResolvePosOrderPricing } from "@/lib/pos-pricing";
import {
  deductSingleOrderItemInventory,
  ensurePosOrderSchema,
  lockAndValidateDirectPosStock,
  normalizePosPaymentMethod,
  toSafeUuid,
} from "@/lib/pos-order-inventory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { error } = await requirePermission("orderBoard");
    if (error) return error;

    const ordersResult = await query(`
      SELECT
        k.*,
        u.name AS performed_by_name,
        u.email AS performed_by_email,
        u.role AS performed_by_role,
        COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'id', i.id,
              'menuItemId', COALESCE(i.menuitemid, matched_mi.id),
              'name', i.name,
              'quantity', i.quantity,
              'status', i.status,
              'price', i.price,
              'category', COALESCE(NULLIF(i.category, ''), matched_mi.category_slug, 'other'),
              'inventoryMode', COALESCE(matched_mi.inventory_mode, 'recipe'),
              'recipeIngredientCount', COALESCE(matched_mi.ing_count, 0),
              'hasRecipeSteps', COALESCE(matched_mi.step_count, 0) > 0,
              'notes', i.notes,
              'prepTime', i.preptime,
              'orderId', i.kitchenorderid
            ) ORDER BY i.name ASC, i.id ASC
          ) FILTER (WHERE i.id IS NOT NULL),
          '[]'
        ) as items
      FROM kitchenorders k
      LEFT JOIN users u ON u.id = k.performed_by
      LEFT JOIN kitchen_orderitems i ON k.id = i.kitchenorderid
      LEFT JOIN LATERAL (
        SELECT
          mi.id,
          mi.inventory_mode,
          c.slug AS category_slug,
          (SELECT COUNT(*)::int FROM recipe_ingredients ri WHERE ri.menu_item_id = mi.id) AS ing_count,
          (SELECT COUNT(*)::int FROM recipe_steps rs WHERE rs.menu_item_id = mi.id) AS step_count
        FROM menu_items mi
        LEFT JOIN categories c ON c.id = mi.category_id
        WHERE (i.menuitemid IS NOT NULL AND mi.id = i.menuitemid)
           OR (i.menuitemid IS NULL AND LOWER(TRIM(mi.name)) = LOWER(TRIM(i.name)))
        ORDER BY (mi.id = i.menuitemid) DESC NULLS LAST, mi.created_at DESC
        LIMIT 1
      ) matched_mi ON i.id IS NOT NULL
      WHERE k.kitchen_closed_at IS NULL
        AND (
          k.created_at >= ${propertyDayExpression()}
          OR LOWER(COALESCE(k.status, '')) IN ('pending', 'in-progress')
        )
      GROUP BY k.id, u.name, u.email, u.role
      ORDER BY k.created_at DESC
    `);

    const orders = ordersResult.rows.map((row) => ({
      id: row.id,
      orderNumber: row.ordernumber,
      total: Number(row.total),
      orderType: row.ordertype,
      tableNumber: row.tablenumber,
      customerName: row.customername,
      paymentMethod: row.paymentmethod,
      status: row.status,
      priority: row.priority,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      estimatedTime: row.estimatedtime,
      notes: row.notes,
        chefNotes: row.chefnotes,
        performedBy: row.performed_by ? { id: row.performed_by, name: row.performed_by_name, email: row.performed_by_email, role: row.performed_by_role } : undefined,
      items: row.items,
    }));

    return NextResponse.json(orders);
  } catch (error) {
    console.error("Failed to fetch orders:", error);
    return NextResponse.json(
      { error: "Failed to fetch orders" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const { session, error } = await requirePermission("pos");
    if (error) return error;

    await ensurePosOrderSchema();

    const canonicalNow = await getCanonicalTransactionTimestamp();
    const body = await req.json();
    const idempotencyKey = req.headers.get("idempotency-key")?.trim() || (typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "");
    if (idempotencyKey.length > 160) return NextResponse.json({ error: "Invalid idempotency key" }, { status: 400 });
    // Simple implementation for creating an order
    const {
      orderNumber,
      total,
      orderType,
      tableNumber,
      customerName,
      paymentMethod,
      items,
      priority,
      estimatedTime,
    } = body;

    const menuItemIds = Array.isArray(items) ? items.map((item: { id?: string }) => item.id).filter(Boolean) : [];
    if (menuItemIds.length > 0) {
      const canonicalItems = await getCanonicalMenuLedger({ activeOnly: false });
      const menuMap = new Map(canonicalItems.map((c) => [String(c.id), c]));
      const unavailable = (items as Array<{ id?: string; name?: string; quantity?: number }>)
        .find((item) => {
          if (!item.id) return false;
          const canonical = menuMap.get(String(item.id));
          if (!canonical) return false;
          if (!canonical.isAvailable || !canonical.inStock) return true;
          return false;
        });
      if (unavailable) {
        return NextResponse.json({ error: `${unavailable.name ?? "Item"} is out of stock` }, { status: 409 });
      }
    }

    const normalizedItemsInput = Array.isArray(items) ? items : [];
    const pricingResult = await validateAndResolvePosOrderPricing({
      sessionRole: session.role,
      items: normalizedItemsInput,
      total: Number(total || 0),
      orderDiscount: body.orderDiscount,
      discountApprovalToken:
        typeof body.discountApprovalToken === "string" ? body.discountApprovalToken : undefined,
      skipTotalCheck: true,
    });
    if (!pricingResult.ok) {
      return NextResponse.json({ error: pricingResult.error }, { status: pricingResult.status });
    }

    const subtotal = Math.max(0, pricingResult.computedSubtotal);
    const taxes = calculateTaxes(subtotal, await getTaxConfiguration(), "pos");
    const billableTotal = roundMoney(taxes.total);
    const safePerformedByUuid = toSafeUuid(session.id);
    const normalizedPaymentMethod = normalizePosPaymentMethod(paymentMethod);
    const normalizedItems = pricingResult.pricedItems;

    const orderId = await transaction(async (client) => {
      if (idempotencyKey) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1::text))`, [idempotencyKey]);
        const existing = await client.query(
          `SELECT order_id FROM order_idempotency_keys WHERE idempotency_key = $1 AND actor_id = $2`,
          [idempotencyKey, String(session.id)],
        );
        if (existing.rows[0]?.order_id) return existing.rows[0].order_id;
      }

      const preparedStock = await lockAndValidateDirectPosStock(client, normalizedItems);

      const itemsColCheck = await client.query(
        `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'kitchenorders' AND column_name = 'items'`,
      );
      const hasItemsColumn = (itemsColCheck.rows?.length ?? 0) > 0;
      const orderResult = hasItemsColumn
        ? await client.query(
            `INSERT INTO kitchenorders (
              ordernumber, total, ordertype, tablenumber, customername, paymentmethod, priority, estimatedtime, status, items, performed_by, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9::jsonb, $10, $11::timestamptz, $11::timestamptz) RETURNING id`,
            [
              orderNumber,
              billableTotal,
              orderType || "dine-in",
              tableNumber || null,
              customerName || null,
              normalizedPaymentMethod,
              priority || "normal",
              estimatedTime || null,
              JSON.stringify(normalizedItems),
              safePerformedByUuid,
              canonicalNow,
            ],
          )
        : await client.query(
            `INSERT INTO kitchenorders (
              ordernumber, total, ordertype, tablenumber, customername, paymentmethod, priority, estimatedtime, status, performed_by, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9, $10::timestamptz, $10::timestamptz) RETURNING id`,
            [
              orderNumber,
              billableTotal,
              orderType || "dine-in",
              tableNumber || null,
              customerName || null,
              normalizedPaymentMethod,
              priority || "normal",
              estimatedTime || null,
              safePerformedByUuid,
              canonicalNow,
            ],
          );
      const createdOrderId = orderResult.rows[0].id;

      for (const item of normalizedItems) {
        let resolvedMenuItemId = toSafeUuid(item.id);
        if (!resolvedMenuItemId && item.name) {
          const matchedMenu = await client.query(
            `SELECT id FROM menu_items WHERE LOWER(TRIM(name)) = LOWER(TRIM($1::text)) LIMIT 1`,
            [item.name],
          );
          resolvedMenuItemId = toSafeUuid(matchedMenu.rows[0]?.id);
        }
        await client.query(
          `INSERT INTO kitchen_orderitems (kitchenorderid, menuitemid, name, price, category, quantity, status, preptime, notes)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8)`,
          [createdOrderId, resolvedMenuItemId, item.name, item.price, item.category || "other", item.quantity, item.prepTime || 0, item.notes || null]
        );
        await deductSingleOrderItemInventory(
          client,
          {
            id: item.id,
            name: item.name,
            quantity: Number(item.quantity || 1),
            barcode: item.barcode,
          },
          {
            preparedStock,
            orderNumber: String(orderNumber || createdOrderId),
            orderId: String(createdOrderId),
            actorId: session.id,
            sourceType: "pos_order",
          },
        );
      }
      if (idempotencyKey) {
        await client.query(
          `INSERT INTO order_idempotency_keys (idempotency_key, actor_id, order_id, order_number) VALUES ($1, $2, $3, $4) ON CONFLICT (idempotency_key) DO NOTHING`,
          [idempotencyKey, String(session.id), createdOrderId, String(orderNumber || "")],
        );
      }
      return createdOrderId;
    });

    await publishRealtime("orders.updated", String(orderId));
    await publishRealtime("pos.updated", String(orderId));
    await publishRealtime("inventory.updated", String(orderId));
    return NextResponse.json({ success: true, id: orderId });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create order";
    const status = message.toLowerCase().includes("out of stock") ? 409 : 500;
    console.error("Failed to create order:", error);
    return NextResponse.json(
      { error: message },
      { status }
    );
  }
}
