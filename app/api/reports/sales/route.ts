import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireFinanceAccess } from "@/lib/api-auth";

const SUCCESS_STATUSES = ["success", "successful", "completed", "succeeded", "paid", "posted"];

export async function GET(request: Request) {
  try {
    const auth = await requireFinanceAccess({
      allowManagerReadOnly: true,
      allowDepartmentReadOnly: ["restaurantManager", "hotelManager"],
    });
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const source = auth.departmentScope ?? searchParams.get("source");
    const search = searchParams.get("search");
    const params: unknown[] = [];
    const filters: string[] = [
      `LOWER(TRIM(status)) = ANY($${params.length + 1}::text[])`,
      `amount > 0`,
    ];
    params.push(SUCCESS_STATUSES);

    if (startDate) {
      filters.push(`created_at >= $${params.length + 1}::date`);
      params.push(startDate);
    }
    if (endDate) {
      filters.push(`created_at < ($${params.length + 1}::date + INTERVAL '1 day')`);
      params.push(endDate);
    }
    if (source && ["hotel", "restaurant", "event", "gym"].includes(source)) {
      filters.push(`source = $${params.length + 1}`);
      params.push(source);
    }
    if (search?.trim()) {
      filters.push(`(LOWER(order_number) LIKE LOWER($${params.length + 1}) OR LOWER(COALESCE(customer_name, '')) LIKE LOWER($${params.length + 1}))`);
      params.push(`%${search.trim()}%`);
    }

    const result = await query(
      `WITH raw_sales AS (
        SELECT id::text AS source_id, transaction_id::text AS order_number, amount, status,
          CASE
            WHEN LOWER(COALESCE(metadata->>'department', metadata->>'source', '')) LIKE 'gym%' THEN 'gym'
            ELSE LOWER(COALESCE(metadata->>'source', 'restaurant'))
          END AS source,
          LOWER(COALESCE(payment_method, 'unknown')) AS payment_method,
          COALESCE(metadata->>'customerName', metadata->>'guestName', customer_id::text) AS customer_name,
          items, created_at, 3 AS precedence
        FROM transaction_logs
        UNION ALL
        SELECT id::text, transaction_reference::text, amount, status, 'hotel', LOWER(COALESCE(method::text, 'unknown')),
          NULL, NULL, created_at, 2 FROM transactions
        UNION ALL
        SELECT id::text, 'HOTEL-' || id::text, amount,
          CASE WHEN amount = 0 THEN 'activity' ELSE 'completed' END, 'hotel', 'hotel', NULL, NULL, occurred_at, 1
        FROM hotel_activity_ledger WHERE COALESCE(amount, 0) <> 0
        UNION ALL
        SELECT l.id::text,
          CASE
            WHEN l.entity_type = 'event' THEN COALESCE(l.metadata->>'transactionReference', 'EVENT-' || UPPER(LEFT(l.entity_id::text, 8)) || '-' || UPPER(LEFT(l.id::text, 4)))
            WHEN l.entity_type IN ('gym_booking', 'gym_membership', 'gym_payment') THEN COALESCE(l.metadata->>'orderNumber', l.event_key)
            ELSE l.event_key
          END,
          l.amount, l.status,
          CASE
            WHEN l.entity_type = 'event' THEN 'event'
            WHEN l.entity_type IN ('gym_booking', 'gym_membership', 'gym_payment') OR LOWER(COALESCE(l.source, '')) LIKE 'gym%' THEN 'gym'
            ELSE LOWER(COALESCE(l.source, 'restaurant'))
          END,
          LOWER(COALESCE(l.payment_method, 'unknown')),
          COALESCE(l.metadata->>'customerName', ev.client_name),
          NULL, l.occurred_at, 4
        FROM canonical_financial_ledger l
        LEFT JOIN events ev ON l.entity_type = 'event' AND ev.id::text = l.entity_id
        WHERE COALESCE(l.amount, 0) <> 0
          AND l.direction = 'credit'
          AND COALESCE(l.source, '') NOT IN ('event_booking', 'event_booking_void')
          AND NOT (
            l.entity_type = 'event'
            AND ev.status = 'cancelled'
            AND COALESCE(ev.total_paid, 0) <= 0.005
          )
      ), ranked AS (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY LOWER(order_number)
          ORDER BY precedence DESC, created_at DESC
        ) AS row_rank
        FROM raw_sales
        WHERE ${filters.join(" AND ")}
      )
      SELECT source_id AS id, order_number, amount, source, payment_method, customer_name,
        COALESCE(items, '[]'::jsonb) AS items, created_at
      FROM ranked WHERE row_rank = 1
      ORDER BY created_at DESC`,
      params,
    );

    const rows = result.rows.map((row) => ({
      id: row.id,
      orderNumber: row.order_number,
      date: row.created_at,
      total: Number(row.amount) || 0,
      orderType: row.source,
      paymentMethod: row.payment_method,
      customerName: row.customer_name,
      items: Array.isArray(row.items) ? row.items : [],
    }));

    return NextResponse.json({
      rows,
      generatedAt: new Date().toISOString(),
      sourceOfTruth: "canonical sales read model",
      statusScope: SUCCESS_STATUSES,
    });
  } catch (error) {
    console.error("Failed to build canonical sales report:", error);
    return NextResponse.json({ error: "Failed to build sales report" }, { status: 500 });
  }
}
