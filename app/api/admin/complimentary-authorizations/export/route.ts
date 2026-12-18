import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { query } from "@/lib/db";
import { API_PERMISSIONS } from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function csvCell(value: unknown) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

export async function GET() {
  const auth = await requireRole(...API_PERMISSIONS["/api/admin/complimentary-authorizations"]);
  if (auth.error) return auth.error;
  try {
    const result = await query(
      `SELECT a.id, a.guest_name, a.scope, a.approved_amount, a.valid_from, a.valid_until, a.reason, a.ceo_reference, a.status, a.created_at,
        COALESCE(SUM(u.amount_used), 0) AS used_amount,
        CASE WHEN a.approved_amount <= 0 THEN NULL ELSE GREATEST(0, a.approved_amount - COALESCE(SUM(u.amount_used), 0)) END AS remaining_amount,
        COALESCE(SUM(u.amount_used) FILTER (WHERE u.transaction_type = 'hotel'), 0) AS hotel_waived,
        COALESCE(SUM(u.amount_used) FILTER (WHERE u.transaction_type = 'restaurant'), 0) AS restaurant_waived,
        COUNT(u.id)::int AS usage_count,
        r.reservation_number,
        r.status AS reservation_status,
        rm.room_number,
        COALESCE((SELECT MAX(al.created_at) FROM public.complimentary_authorization_audit al WHERE al.authorization_id = a.id AND al.action = 'checked_out'), a.revoked_at) AS ended_at
       FROM public.complimentary_authorizations a
       LEFT JOIN public.complimentary_authorization_usage u ON u.authorization_id = a.id
       LEFT JOIN public.reservations r ON r.id = a.reservation_id
       LEFT JOIN public.rooms rm ON rm.id = COALESCE(r.room_id, a.room_id)
       GROUP BY a.id, r.id, rm.id ORDER BY a.created_at DESC LIMIT 1000`,
    );
    const headers = ["ID", "Guest", "Scope", "Reservation #", "Room", "Reservation Status", "Approved Amount (GHS)", "Used Amount (GHS)", "Hotel Waived (GHS)", "Restaurant Waived (GHS)", "Remaining (GHS)", "Usage Count", "Valid From", "Valid Until", "Ended / Checked Out At", "Reason", "CEO Reference", "Status", "Created At"];
    const rows = result.rows.map((row) => [row.id, row.guest_name, row.scope, row.reservation_number, row.room_number, row.reservation_status, Number(row.approved_amount) <= 0 ? "Uncapped" : row.approved_amount, row.used_amount, row.hotel_waived, row.restaurant_waived, row.remaining_amount ?? "Uncapped", row.usage_count, row.valid_from, row.valid_until, row.ended_at, row.reason, row.ceo_reference, row.status, row.created_at].map(csvCell).join(","));
    const csv = [headers.map(csvCell).join(","), ...rows].join("\n");
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="vip-complimentary-authorizations.csv"' } });
  } catch (error) {
    console.error("Failed to export complimentary authorizations:", error);
    return NextResponse.json({ error: "Failed to export authorizations" }, { status: 500 });
  }
}
