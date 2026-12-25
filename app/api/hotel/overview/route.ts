import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/api-auth";
import { financeDepartmentSql } from "@/lib/finance-classification";
import { propertyDayExpression } from "@/lib/operational-day";

export const dynamic = "force-dynamic";

async function safeNumber(sql: string): Promise<number> {
  try {
    const res = await query<{ count?: string | number; total?: string | number }>(sql);
    return Number(res.rows[0]?.count ?? res.rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
}

export async function GET() {
  const { session, error } = await requireRole("admin", "manager", "hotelManager");
  if (error) return error;

  const todayLedgerExpr = `${propertyDayExpression("l.occurred_at")} = ${propertyDayExpression()}`;
  const todayAttendanceExpr = `(${propertyDayExpression("COALESCE(ar.check_in_at, ar.created_at)")} = ${propertyDayExpression()} OR ar.check_in_at >= NOW() - INTERVAL '24 hours')`;
  const [
    availableRooms,
    occupiedRooms,
    dirtyOrCleaningRooms,
    pendingReservations,
    activeInHouseGuests,
    pendingHousekeepingTasks,
    openMaintenanceTickets,
    pendingHotelRefunds,
    pendingHotelAttendance,
    outstandingFolioBalance,
    todayHotelCollections,
    lowStockHotelSupplies,
    pendingHotelExpenses,
  ] = await Promise.all([
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM rooms WHERE COALESCE(is_active, true) = true AND LOWER(COALESCE(status, '')) = 'available'`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM rooms WHERE COALESCE(is_active, true) = true AND LOWER(COALESCE(status, '')) = 'occupied'`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM rooms WHERE COALESCE(is_active, true) = true AND LOWER(COALESCE(status, '')) IN ('cleaning', 'dirty')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM reservations WHERE LOWER(COALESCE(status, '')) IN ('confirmed', 'pending') AND check_in_date >= ${propertyDayExpression()}`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM reservations WHERE LOWER(COALESCE(status, '')) = 'checked_in'`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM housekeeping_tasks WHERE LOWER(COALESCE(status, '')) IN ('pending', 'in_progress')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM maintenance_tickets WHERE LOWER(COALESCE(status, '')) NOT IN ('resolved', 'closed', 'cancelled')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM refundrequests WHERE LOWER(COALESCE(status, '')) = 'pending' AND COALESCE(additionalnotes, '') NOT ILIKE '%[FolioSource:hotel_folio_restaurant]%' AND (UPPER(COALESCE(ordernumber, '')) LIKE 'RES-%' OR UPPER(COALESCE(ordernumber, '')) LIKE 'HOTEL-%' OR UPPER(COALESCE(ordernumber, '')) LIKE 'FOLIO-%' OR COALESCE(additionalnotes, '') ILIKE '%[FolioSource:hotel_folio]%')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count
       FROM attendance_records ar
       LEFT JOIN staff_profiles sp ON sp.id = ar.staff_id
       LEFT JOIN users u ON u.id = COALESCE(ar.user_id, sp.user_id, ar.staff_id)
       WHERE COALESCE(ar.verification_status, 'pending') = 'pending'
         AND ar.check_in_at IS NOT NULL
         AND ${todayAttendanceExpr}
         AND (
           u.role::text IN ('frontDesk', 'housekeeping', 'hotelManager')
           OR LOWER(COALESCE(to_jsonb(sp)->>'department', '')) ~ '(hotel|housekeeping|front\\s*desk|reception)'
         )`,
    ),
    safeNumber(
      `SELECT COALESCE(SUM(gf.balance), 0)::numeric AS total FROM guest_folios gf JOIN reservations r ON r.id = gf.reservation_id WHERE LOWER(COALESCE(r.status, '')) = 'checked_in' AND COALESCE(gf.balance, 0) > 0`,
    ),
    safeNumber(
      `SELECT COALESCE(SUM(l.amount), 0)::numeric AS total
       FROM canonical_financial_ledger l
       WHERE ${todayLedgerExpr}
         AND LOWER(COALESCE(l.status, '')) = 'posted'
         AND LOWER(COALESCE(l.direction, 'credit')) = 'credit'
         AND (${financeDepartmentSql.replace(/\b(event_key|source|metadata|entity_type)\b/g, "l.$1")}) = 'hotel'`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count
       FROM public.inventory
       WHERE LOWER(COALESCE(category, '')) = 'supply'
         AND COALESCE(department_scope, 'shared') IN ('housekeeping', 'hotel', 'shared')
         AND COALESCE(quantity, 0) <= COALESCE(reorder_level, 0)`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count
       FROM public.expenses
       WHERE status IN ('submitted', 'approved')
         AND department IN ('hotel', 'operations')`,
    ),
  ]);

  return NextResponse.json({
    role: session.role,
    generatedAt: new Date().toISOString(),
    metrics: {
      availableRooms,
      occupiedRooms,
      dirtyOrCleaningRooms,
      pendingReservations,
      activeInHouseGuests,
      pendingHousekeepingTasks,
      openMaintenanceTickets,
      pendingHotelRefunds,
      pendingHotelAttendance,
      outstandingFolioBalance: Number(outstandingFolioBalance.toFixed(2)),
      todayHotelCollections: Number(todayHotelCollections.toFixed(2)),
      lowStockHotelSupplies,
      pendingHotelExpenses,
    },
  });
}
