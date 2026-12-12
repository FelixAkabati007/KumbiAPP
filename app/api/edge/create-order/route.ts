import { NextResponse } from "next/server";
import { transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";

interface EdgeOrderItem {
  menu_item_id?: string;
  name?: string;
  category?: string;
  qty: number;
  price?: number;
  notes?: string;
}

/**
 * POST /api/edge/create-order
 * Atomically persists a kitchen order and its line items into `kitchenorders` and `kitchen_orderitems`.
 */
export async function POST(req: Request) {
  try {
    const { error } = await requirePermission("pos");
    if (error) return error;

    const body = await req.json();
    const {
      items,
      order_number,
      total,
      type,
      table,
      customer,
      payment_method,
    } = body as {
      items?: EdgeOrderItem[];
      order_number?: string;
      total?: number;
      type?: string;
      table?: string;
      customer?: string;
      payment_method?: string;
    };

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "Invalid order items" }, { status: 400 });
    }

    const orderId = await transaction(async (client) => {
      const orderRes = await client.query<{ id: string }>(
        `INSERT INTO public.kitchenorders
         (ordernumber, total, ordertype, tablenumber, customername, paymentmethod, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending')
         RETURNING id`,
        [
          order_number || `ORD-${Date.now()}`,
          total || 0,
          type || "dine-in",
          table || null,
          customer || "Guest",
          payment_method || "cash",
        ],
      );

      const createdId = orderRes.rows[0]?.id;
      if (!createdId) {
        throw new Error("Failed to create order record");
      }

      for (const item of items) {
        const qty = Number(item.qty);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new Error("Invalid item quantity");
        }
        await client.query(
          `INSERT INTO public.kitchen_orderitems
           (kitchenorderid, menuitemid, name, price, category, quantity, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            createdId,
            item.menu_item_id || null,
            item.name || "Menu Item",
            Number(item.price || 0),
            item.category || "general",
            qty,
            item.notes || null,
          ],
        );
      }

      return createdId;
    });

    return NextResponse.json({ success: true, orderId });
  } catch (err: unknown) {
    console.error("create-order error", err);
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
