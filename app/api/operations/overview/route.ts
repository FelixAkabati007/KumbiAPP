import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/api-auth";
import { getAccraDateIso } from "@/lib/gym/service";

export const dynamic = "force-dynamic";

async function safeNumber(sql: string, params: unknown[] = []): Promise<number> {
  try {
    const res = await query<{ count?: string | number; total?: string | number }>(sql, params);
    return Number(res.rows[0]?.count ?? res.rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
}

export async function GET() {
  const { session, error } = await requireRole("admin", "manager", "operationsManager");
  if (error) return error;

  const todayIso = getAccraDateIso();
  const [
    openTickets,
    urgentTickets,
    pendingVerificationTickets,
    pendingRepairExpenses,
    approvedUnpaidExpenses,
    upcomingEvents,
    todaysGymSessions,
    pendingOpsAttendance,
    lowStockOpsSupplies,
  ] = await Promise.all([
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM maintenance_tickets WHERE status NOT IN ('resolved', 'closed', 'completed')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM maintenance_tickets WHERE severity IN ('urgent', 'high') AND status NOT IN ('resolved', 'closed', 'completed')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM maintenance_tickets mt WHERE mt.verified_by IS NULL AND mt.status IN ('resolved', 'completed') AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.maintenance_ticket_id = mt.id AND e.status NOT IN ('rejected', 'cancelled'))`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM public.expenses WHERE maintenance_ticket_id IS NOT NULL AND status = 'submitted'`,
    ),
    safeNumber(
      `SELECT COALESCE(SUM(amount), 0)::numeric AS total FROM public.expenses WHERE maintenance_ticket_id IS NOT NULL AND status IN ('submitted', 'approved')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM events WHERE status IN ('planning', 'confirmed', 'in_progress')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM gym_bookings WHERE session_date = $1::date AND status <> 'cancelled'`,
      [todayIso],
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM attendance_records ar LEFT JOIN staff_profiles sp ON sp.id = ar.staff_id LEFT JOIN users u ON u.id = COALESCE(ar.user_id, sp.user_id, ar.staff_id) WHERE COALESCE(ar.verification_status, 'pending') = 'pending' AND ar.check_in_at IS NOT NULL AND (LOWER(COALESCE(to_jsonb(sp)->>'department', '')) LIKE '%operation%' OR LOWER(COALESCE(to_jsonb(sp)->>'job_classification', '')) IN ('security', 'labour', 'operations') OR u.role::text IN ('operationsManager', 'staff'))`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM inventory WHERE COALESCE(department_scope, 'shared') IN ('operations', 'shared') AND LOWER(COALESCE(category, '')) IN ('supply', 'maintenance', 'equipment', 'spare_parts') AND COALESCE(quantity, 0) <= COALESCE(reorder_level, 0)`,
    ),
  ]);

  return NextResponse.json({
    role: session.role,
    generatedAt: new Date().toISOString(),
    metrics: {
      openTickets,
      urgentTickets,
      pendingVerificationTickets,
      pendingRepairExpenses,
      approvedUnpaidExpenses: Number(approvedUnpaidExpenses.toFixed(2)),
      upcomingEvents,
      todaysGymSessions,
      pendingOpsAttendance,
      lowStockOpsSupplies,
    },
  });
}
