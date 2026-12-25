import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { isHotelRefundAllowedForRole } from "@/lib/refund-scope";

export const dynamic = "force-dynamic";

function filterRowsForCallerRole(
  role: string | null | undefined,
  rows: Array<{ transaction_id?: string; metadata?: Record<string, unknown> }>,
) {
  return rows.filter((row) => {
    const meta = row.metadata ?? {};
    return isHotelRefundAllowedForRole(role, {
      orderNumber: typeof meta.orderNumber === "string" ? meta.orderNumber : String(row.transaction_id ?? ""),
      transactionId: typeof row.transaction_id === "string" ? row.transaction_id : null,
      source: typeof meta.source === "string" ? meta.source : null,
      reservationId: typeof meta.reservationId === "string" ? meta.reservationId : null,
    });
  });
}

export async function GET(request: Request) {
  try {
    const { session, error } = await requirePermission("refunds");
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const orderNumber = searchParams.get("orderNumber")?.trim();
    if (!orderNumber) {
      return NextResponse.json(
        { error: "orderNumber is required" },
        { status: 400 },
      );
    }

    const ledgerRes = await query(
      `SELECT
         l.event_key AS transaction_id,
         l.amount,
         l.payment_method,
         l.status,
         l.occurred_at AS created_at,
         jsonb_build_object(
           'orderId', COALESCE(l.metadata->>'orderId', l.entity_id, l.event_key),
           'orderNumber', COALESCE(l.metadata->>'orderNumber', l.event_key),
           'customerName', COALESCE(l.metadata->>'customerName', l.metadata->>'customer_name', 'Guest'),
           'customerRefused', COALESCE(l.metadata->>'customerRefused', 'false'),
           'reservationId', l.metadata->>'reservationId',
           'source', COALESCE(l.metadata->>'source', l.source)
         ) AS metadata
       FROM canonical_financial_ledger l
       WHERE l.direction = 'credit'
         AND COALESCE(l.journal_type, 'operational') NOT IN ('refund', 'reversal', 'adjustment', 'expense', 'payroll')
         AND LOWER(l.status) IN ('completed', 'succeeded', 'success', 'paid', 'posted')
         AND COALESCE(l.source, '') NOT IN ('event_booking', 'event_booking_void', 'hotel_folio')
         AND COALESCE(l.payment_method, '') <> 'guest-folio'
         AND (
           LOWER(l.event_key) = LOWER($1)
           OR LOWER(COALESCE(l.metadata->>'orderNumber', '')) = LOWER($1)
           OR (l.entity_type = 'event' AND ('EVENT-' || UPPER(LEFT(l.entity_id::text, 8))) = UPPER($1))
         )
       ORDER BY l.occurred_at DESC
       LIMIT 10`,
      [orderNumber],
    );

    if (ledgerRes.rows.length > 0) {
      const scopedRows = filterRowsForCallerRole(session.role, ledgerRes.rows);
      if (scopedRows.length === 0) {
        return NextResponse.json(
          { error: "Forbidden: your role cannot look up refunds for another department." },
          { status: 403 },
        );
      }
      return NextResponse.json(scopedRows);
    }

    const fallbackRes = await query(
      `SELECT
         transaction_id,
         amount,
         payment_method,
         status,
         created_at,
         jsonb_build_object(
           'orderId', COALESCE(metadata->>'orderId', transaction_id),
           'orderNumber', COALESCE(metadata->>'orderNumber', transaction_id),
           'customerName', COALESCE(metadata->>'customerName', metadata->>'customer_name', 'Guest'),
           'customerRefused', COALESCE(metadata->>'customerRefused', 'false'),
           'reservationId', metadata->>'reservationId',
           'source', COALESCE(metadata->>'source', 'restaurant')
         ) AS metadata
       FROM transaction_logs
       WHERE LOWER(COALESCE(status, '')) IN ('completed', 'succeeded', 'success', 'paid', 'posted')
         AND COALESCE(payment_method, '') <> 'guest-folio'
         AND (
           LOWER(transaction_id) = LOWER($1)
           OR LOWER(COALESCE(metadata->>'orderNumber', '')) = LOWER($1)
         )
       ORDER BY created_at DESC
       LIMIT 10`,
      [orderNumber],
    ).catch(() => ({ rows: [] }));

    if (fallbackRes.rows.length > 0) {
      const scopedFallback = filterRowsForCallerRole(session.role, fallbackRes.rows);
      if (scopedFallback.length === 0) {
        return NextResponse.json(
          { error: "Forbidden: your role cannot look up refunds for another department." },
          { status: 403 },
        );
      }
      return NextResponse.json(scopedFallback);
    }

    return NextResponse.json([]);
  } catch (error) {
    console.error("Failed to lookup refund payment:", error);
    return NextResponse.json(
      { error: "Failed to lookup order payment" },
      { status: 500 },
    );
  }
}
