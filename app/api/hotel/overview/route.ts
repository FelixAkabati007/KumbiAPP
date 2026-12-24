import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/api-auth";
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

  const dayExpr = propertyDayExpression();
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
      `SELECT COUNT(*)::int AS count FROM reservations WHERE LOWER(COALESCE(status, '')) IN ('confirmed', 'pending') AND check_in_date >= CURRENT_DATE`,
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
      `SELECT COUNT(*)::int AS count FROM refundrequests WHERE LOWER(COALESCE(status, '')) = 'pending' AND (UPPER(COALESCE(ordernumber, '')) LIKE 'RES-%' OR UPPER(COALESCE(ordernumber, '')) LIKE 'HOTEL-%' OR UPPER(COALESCE(ordernumber, '')) LIKE 'FOLIO-%') AND COALESCE(additionalnotes, '') NOT ILIKE '%[FolioSource:hotel_folio_restaurant]%'`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM attendance_logs a JOIN users u ON u.id = a.staff_id WHERE COALESCE(a.verification_status, 'pending') = 'pending' AND a.check_in_at IS NOT NULL AND u.role::text IN ('reception', 'housekeeping', 'technician')`,
    ),
    safeNumber(
      `SELECT COALESCE(SUM(gf.balance), 0)::numeric AS total FROM guest_folios gf JOIN reservations r ON r.id = gf.reservation_id WHERE LOWER(COALESCE(r.status, '')) = 'checked_in' AND COALESCE(gf.balance, 0) > 0`,
    ),
    safeNumber(
      `SELECT COALESCE(SUM(amount), 0)::numeric AS total FROM financial_ledger_entries WHERE created_at >= ${dayExpr} AND LOWER(COALESCE(status, '')) = 'posted' AND LOWER(COALESCE(direction, 'credit')) = 'credit' AND (LOWER(COALESCE(metadata->>'department', '')) = 'hotel' OR LOWER(COALESCE(source, '')) LIKE 'hotel%')`,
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
    },
  });
}
