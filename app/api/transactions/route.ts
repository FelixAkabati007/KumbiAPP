import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { financeDepartmentSql } from "@/lib/finance-classification";

export async function GET(request: Request) {
  try {
    const { session, error } = await requirePermission("payments");
    if (error) return error;
    const { searchParams } = new URL(request.url);
    try {
      await query(`
        INSERT INTO canonical_financial_ledger
          (event_key, amount, currency, direction, status, source, payment_method, entity_type, entity_id, journal_type, metadata, occurred_at)
        SELECT t.transaction_reference, ABS(t.amount), COALESCE(t.currency, 'GHS'), 'credit',
          CASE WHEN LOWER(t.status) IN ('completed','paid','success','succeeded') THEN 'posted' ELSE LOWER(t.status) END,
          CASE
            WHEN LOWER(COALESCE(t.metadata->>'department', t.metadata->>'businessUnit', t.metadata->>'source', '')) IN ('hotel','room','accommodation','hotel-checkout','hotel_checkout','hotel-pre-check-in','hotel-pre-checkin','hotel_folio','hotel-folio','guest-folio','guest_folio') THEN 'hotel-payment'
            WHEN LOWER(COALESCE(t.metadata->>'department', t.metadata->>'businessUnit', t.metadata->>'source', '')) IN ('restaurant','pos','food_beverage','food_and_beverage','pos-order-completion','pos_order_completion','restaurant-order','restaurant_order') THEN 'pos-order-completion'
            WHEN LOWER(COALESCE(t.metadata->>'department', t.metadata->>'businessUnit', t.metadata->>'source', '')) IN ('gym','fitness','wellness','gym_payment','gym-payment','gym_booking','gym_membership') THEN 'gym_payment'
            WHEN LOWER(COALESCE(t.metadata->>'source', '')) LIKE 'event-payment%' OR LOWER(COALESCE(t.metadata->>'source', '')) LIKE 'event_payment%' OR LOWER(COALESCE(t.metadata->>'source', '')) = 'event' THEN 'event-payment'
            ELSE COALESCE(t.metadata->>'source', 'legacy-transaction')
          END,
          t.method, 'legacy_transaction', t.id,
          'operational',
          jsonb_set(
            jsonb_set(
              COALESCE(t.metadata, '{}'::jsonb),
              '{performedBy}',
              jsonb_build_object('id', t.performed_by, 'accountName', COALESCE(u.name, u.email, t.performed_by::text)),
              true
            ),
            '{approvedBy}',
            COALESCE(t.metadata->'approvedBy', 'null'::jsonb),
            true
          ),
          COALESCE(t.created_at, now())
        FROM transactions t
        LEFT JOIN users u ON u.id = t.performed_by
        WHERE COALESCE(t.amount, 0) <> 0
          AND LOWER(t.status) IN ('completed','paid','success','succeeded','posted')
          AND COALESCE(t.method::text, '') <> 'guest-folio'
          AND COALESCE(t.metadata->>'source', '') <> 'hotel-folio-charge'
          AND NOT EXISTS (
            SELECT 1 FROM canonical_financial_ledger l
            WHERE l.event_key = t.transaction_reference
               OR l.event_key = 'pos-order:' || t.transaction_reference
               OR (l.entity_type = 'restaurant_order' AND l.metadata->>'orderNumber' = t.transaction_reference)
          )
        ON CONFLICT (event_key) DO NOTHING`, []);
    } catch {
      // Ignore if transactions table does not exist in testing sandbox
    }
    const params: (string | number)[] = [];
    const conditions = [
      "LOWER(status) IN ('completed','succeeded','success','paid','posted','refunded','reversed')",
      "COALESCE(amount, 0) <> 0",
      "COALESCE(source, '') NOT IN ('event_booking', 'event_booking_void', 'hotel_folio')",
      "COALESCE(payment_method, '') <> 'guest-folio'",
    ];
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const source =
      session?.role === "restaurantManager" ||
      session?.role === "restaurantFrontDesk" ||
      session?.role === "staff"
        ? "restaurant"
        : session?.role === "hotelManager" || session?.role === "frontDesk"
          ? "hotel"
          : searchParams.get("source");
    const status = searchParams.get("status");
    const orderId = searchParams.get("orderId");
    const orderNumber = searchParams.get("orderNumber");
    const dateFilter = searchParams.get("dateFilter");
    const menuItem = searchParams.get("menuItem")?.trim();
    const staff = searchParams.get("staff")?.trim();
    const minDiscount = searchParams.get("minDiscount");
    const maxDiscount = searchParams.get("maxDiscount");
    const requestedLimit = Number.parseInt(searchParams.get("limit") ?? "1000", 10);
    const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 1000) : 1000;
    if (dateFilter && ["today", "week", "month"].includes(dateFilter)) { conditions.push(`occurred_at >= CURRENT_DATE - CASE $${params.length + 1} WHEN 'today' THEN INTERVAL '0 days' WHEN 'week' THEN INTERVAL '6 days' ELSE INTERVAL '1 month' END`); params.push(dateFilter); }
    if (startDate) { conditions.push(`occurred_at >= $${params.length + 1}`); params.push(startDate); }
    if (endDate) { conditions.push(`occurred_at < ($${params.length + 1}::date + INTERVAL '1 day')`); params.push(endDate); }
    if (status) { conditions.push(`status = $${params.length + 1}`); params.push(status); }
    if (source && ["hotel", "restaurant", "event", "gym", "shared_event", "shared"].includes(source)) { conditions.push(`(${financeDepartmentSql}) = $${params.length + 1}`); params.push(source); }
    if (orderId) { conditions.push(`(entity_id = $${params.length + 1} OR metadata->>'orderId' = $${params.length + 1})`); params.push(orderId); }
    if (orderNumber) { conditions.push(`(event_key = $${params.length + 1} OR metadata->>'orderNumber' = $${params.length + 1} OR (entity_type = 'event' AND ('EVENT-' || UPPER(LEFT(entity_id::text, 8))) = UPPER($${params.length + 1}) AND COALESCE(source, '') <> 'event_booking'))`); params.push(orderNumber); }
    if (menuItem) { conditions.push(`EXISTS (SELECT 1 FROM discount_applications da_filter WHERE da_filter.order_id::text = l.entity_id::text AND da_filter.item_name ILIKE $${params.length + 1})`); params.push(`%${menuItem}%`); }
    if (staff) { conditions.push(`(COALESCE(l.metadata->'performedBy'->>'accountName', l.metadata->'performedBy'->>'name', l.metadata->>'performedByAccountName', '') ILIKE $${params.length + 1} OR l.metadata->'performedBy'->>'email' ILIKE $${params.length + 1})`); params.push(`%${staff}%`); }
    if (minDiscount && Number.isFinite(Number(minDiscount))) { conditions.push(`COALESCE((SELECT SUM((da_filter.original_unit_price - da_filter.discounted_unit_price) * da_filter.quantity) FROM discount_applications da_filter WHERE da_filter.order_id::text = l.entity_id::text), 0) >= $${params.length + 1}`); params.push(Number(minDiscount)); }
    if (maxDiscount && Number.isFinite(Number(maxDiscount))) { conditions.push(`COALESCE((SELECT SUM((da_filter.original_unit_price - da_filter.discounted_unit_price) * da_filter.quantity) FROM discount_applications da_filter WHERE da_filter.order_id::text = l.entity_id::text), 0) <= $${params.length + 1}`); params.push(Number(maxDiscount)); }
    const result = await query(`SELECT l.id::text id, l.event_key transaction_id, l.amount, l.currency, l.status, l.payment_method, NULL::text customer_id, l.metadata, COALESCE(pi.name, l.metadata->'performedBy'->>'accountName', l.metadata->'performedBy'->>'name', l.metadata->>'performedByAccountName') AS performed_by_name, COALESCE(pi.name, l.metadata->'performedBy'->>'accountName', l.metadata->'performedBy'->>'name', l.metadata->>'performedByAccountName') AS performed_by_account_name, COALESCE(pi.email, l.metadata->'performedBy'->>'email') AS performed_by_email, COALESCE(pi.role::text, l.metadata->'performedBy'->>'role') AS performed_by_role, COALESCE(ai.name, l.metadata->'approvedBy'->>'accountName', l.metadata->'approvedBy'->>'name', l.metadata->>'approvedByAccountName') AS approved_by_name, COALESCE(ai.name, l.metadata->'approvedBy'->>'accountName', l.metadata->'approvedBy'->>'name', l.metadata->>'approvedByAccountName') AS approved_by_account_name, COALESCE(ai.email, l.metadata->'approvedBy'->>'email') AS approved_by_email, COALESCE(ai.role::text, l.metadata->'approvedBy'->>'role') AS approved_by_role, l.occurred_at created_at, l.updated_at, l.source, l.entity_type, l.entity_id, l.direction, l.journal_type, COALESCE(discount_summary.discount_amount, 0) AS discount_amount, COALESCE(discount_summary.discount_count, 0) AS discount_count FROM canonical_financial_ledger l LEFT JOIN LATERAL (SELECT SUM((original_unit_price - discounted_unit_price) * quantity) AS discount_amount, COUNT(*) AS discount_count FROM discount_applications da WHERE da.order_id::text = l.entity_id::text OR da.reason = l.event_key) discount_summary ON true LEFT JOIN users pi ON pi.id::text = COALESCE(l.metadata->'performedBy'->>'id', l.metadata->>'performedBy') LEFT JOIN users ai ON ai.id::text = COALESCE(l.metadata->'approvedBy'->>'id', l.metadata->>'approvedBy') WHERE ${conditions.map((condition) => condition.replaceAll("metadata->>", "l.metadata->>").replaceAll("metadata->'", "l.metadata->'").replaceAll("source =", "l.source =").replaceAll("source,", "l.source,").replaceAll("status", "l.status").replaceAll("occurred_at", "l.occurred_at").replaceAll("amount", "l.amount").replaceAll("entity_id", "l.entity_id").replaceAll("event_key", "l.event_key")).join(" AND ")} ORDER BY l.occurred_at DESC LIMIT $${params.length + 1}`, [...params, limit]);
    return NextResponse.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch canonical transactions:", error);
    return NextResponse.json({ error: "Failed to fetch transactions" }, { status: 500 });
  }
}
