import { NextResponse } from "next/server";
import { query } from "@/lib/db";

interface PublicTrackedItem {
  name: string;
  quantity: number;
  price: number;
}

interface PublicTrackedOrder {
  orderNumber: string;
  status: string;
  orderType: string;
  total: number;
  date: string;
  items: PublicTrackedItem[];
}

/**
 * GET /api/public/track/[orderNumber]
 * Public, non-PII order status endpoint for guest order tracking pages.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ orderNumber?: string }> },
) {
  const resolved = await context.params;
  const orderNumber = String(resolved?.orderNumber || "").trim();

  if (!orderNumber || orderNumber.length > 100) {
    return NextResponse.json({ error: "Order number is required" }, { status: 400 });
  }

  try {
    const kitchenRes = await query<{
      id: string;
      ordernumber: string;
      status: string;
      ordertype: string;
      total: string | number;
      createdat: string;
    }>(
      `SELECT id::text AS id, ordernumber, status, ordertype, total, createdat
       FROM public.kitchenorders
       WHERE LOWER(ordernumber) = LOWER($1)
       ORDER BY createdat DESC
       LIMIT 1`,
      [orderNumber],
    ).catch(() => ({ rows: [] as Array<{ id: string; ordernumber: string; status: string; ordertype: string; total: string | number; createdat: string }> }));

    const kitchenOrder = kitchenRes.rows[0];
    if (kitchenOrder) {
      const itemsRes = await query<{ name: string; quantity: number; price: string | number }>(
        `SELECT name, quantity, price
         FROM public.kitchen_orderitems
         WHERE kitchenorderid::text = $1::text
         ORDER BY created_at ASC`,
        [kitchenOrder.id],
      ).catch(() => ({ rows: [] as Array<{ name: string; quantity: number; price: string | number }> }));

      const payload: PublicTrackedOrder = {
        orderNumber: kitchenOrder.ordernumber,
        status: kitchenOrder.status || "pending",
        orderType: kitchenOrder.ordertype || "dine-in",
        total: Number(kitchenOrder.total || 0),
        date: kitchenOrder.createdat,
        items: itemsRes.rows.map((item) => ({
          name: item.name,
          quantity: Number(item.quantity || 1),
          price: Number(item.price || 0),
        })),
      };
      return NextResponse.json(payload);
    }

    const orderRes = await query<{
      id: string;
      order_number: string;
      status: string;
      order_type: string;
      total: string | number;
      created_at: string;
    }>(
      `SELECT id::text AS id, order_number, status, COALESCE(to_jsonb(o)->>'order_type', 'dine-in') AS order_type, total, created_at
       FROM public.orders o
       WHERE LOWER(order_number) = LOWER($1)
       ORDER BY created_at DESC
       LIMIT 1`,
      [orderNumber],
    ).catch(() => ({ rows: [] as Array<{ id: string; order_number: string; status: string; order_type: string; total: string | number; created_at: string }> }));

    const order = orderRes.rows[0];
    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const orderItemsRes = await query<{ name: string; quantity: number; price: string | number }>(
      `SELECT COALESCE(m.name, 'Item') AS name, oi.quantity, oi.price
       FROM public.orderitems oi
       LEFT JOIN public.menuitems m ON m.id = oi.productid
       WHERE oi.orderid::text = $1::text`,
      [order.id],
    ).catch(() => ({ rows: [] as Array<{ name: string; quantity: number; price: string | number }> }));

    const payload: PublicTrackedOrder = {
      orderNumber: order.order_number,
      status: order.status || "pending",
      orderType: order.order_type || "dine-in",
      total: Number(order.total || 0),
      date: order.created_at,
      items: orderItemsRes.rows.map((item) => ({
        name: item.name,
        quantity: Number(item.quantity || 1),
        price: Number(item.price || 0),
      })),
    };

    return NextResponse.json(payload);
  } catch (error) {
    console.error("[public/track] Lookup failed:", error);
    return NextResponse.json({ error: "Unable to track order" }, { status: 500 });
  }
}
