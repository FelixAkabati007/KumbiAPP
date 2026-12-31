import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

async function safeCount(sql: string): Promise<number> {
  try {
    const res = await query<{ count: string | number }>(sql);
    return Number(res.rows[0]?.count ?? 0);
  } catch {
    return 0;
  }
}

export async function GET() {
  const { session, error } = await requireRole("admin", "manager");
  if (error) return error;

  const [
    pendingAttendance,
    pendingRefunds,
    pendingTopUps,
    pendingVariances,
    openMaintenanceTickets,
    submittedExpenses,
    pendingEventRefunds,
    unresolvedComplaints,
    activeCheckedInGuests,
    openTerminations,
  ] = await Promise.all([
    safeCount(
      `SELECT COUNT(*)::int AS count FROM attendance_records WHERE COALESCE(verification_status, 'pending') = 'pending' AND check_in_at IS NOT NULL`,
    ),
    safeCount(
      `SELECT COUNT(*)::int AS count FROM refund_requests WHERE LOWER(COALESCE(status::text, '')) = 'pending'`,
    ),
    safeCount(
      `SELECT COUNT(*)::int AS count FROM inventory_top_up_audit WHERE COALESCE(status, request_metadata->>'status', 'pending_review') = 'pending_review'`,
    ),
    safeCount(
      `SELECT COUNT(*)::int AS count FROM inventory_variances WHERE LOWER(COALESCE(status, '')) = 'pending'`,
    ),
    safeCount(
      `SELECT COUNT(*)::int AS count FROM maintenance_tickets WHERE status IN ('open', 'pending_verification', 'in_progress')`,
    ),
    safeCount(
      `SELECT COUNT(*)::int AS count FROM public.expenses WHERE status = 'submitted'`,
    ),
    safeCount(
      `SELECT COUNT(*)::int AS count FROM event_refund_requests WHERE status = 'pending_finance_approval'`,
    ),
    safeCount(
      `SELECT COUNT(*)::int AS count FROM complaints WHERE LOWER(COALESCE(status, 'open')) NOT IN ('resolved', 'closed')`,
    ),
    safeCount(
      `SELECT COUNT(*)::int AS count FROM reservations WHERE status = 'checked_in'`,
    ),
    safeCount(
      `SELECT COUNT(*)::int AS count FROM staff_termination_cases WHERE archived_at IS NULL AND status IN ('pending', 'investigating')`,
    ),
  ]);

  return NextResponse.json(
    {
      role: session.role,
      generatedAt: new Date().toISOString(),
      metrics: {
        pendingAttendance,
        pendingRefunds,
        pendingInventoryReviews: pendingTopUps + pendingVariances,
        pendingTopUps,
        pendingVariances,
        openMaintenanceTickets,
        submittedExpenses,
        pendingEventRefunds,
        unresolvedComplaints,
        activeCheckedInGuests,
        openTerminations,
      },
    },
    { headers: { "Cache-Control": "private, max-age=5, stale-while-revalidate=15" } },
  );
}
