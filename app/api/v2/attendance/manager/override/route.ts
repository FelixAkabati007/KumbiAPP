import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { query } from "@/lib/db";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { managementRoles } from "@/lib/roles";
import { ensureAttendanceSchema } from "@/lib/attendance-service";
import {
  canReviewOperationalAttendance,
  isAttendanceSubjectVisibleToManager,
} from "@/lib/attendance-scope";
import { publishRealtime } from "@/lib/realtime";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  const { session, error } = await requireRole(...managementRoles);
  if (error) return error;
  if (!canReviewOperationalAttendance(session.role)) {
    return NextResponse.json(
      { apiVersion: "2", error: "Only operational managers and administrators may override attendance" },
      { status: 403 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const attendanceId = typeof body.attendanceId === "string" ? body.attendanceId.trim() : "";
  const action =
    body.action === "extend" ? "extend" : body.action === "correct_checkout" ? "correct_checkout" : "";
  if (!attendanceId || !action) {
    return NextResponse.json(
      { apiVersion: "2", error: "attendanceId and a valid action are required" },
      { status: 400 },
    );
  }

  const canonicalNow = await getCanonicalTransactionTimestamp();
  const requestedCheckout = typeof body.checkOutAt === "string" ? body.checkOutAt.trim() : canonicalNow;
  if (action === "correct_checkout" && !Number.isFinite(Date.parse(requestedCheckout))) {
    return NextResponse.json(
      { apiVersion: "2", error: "Invalid checkOutAt timestamp" },
      { status: 400 },
    );
  }

  try {
    await ensureAttendanceSchema();

    const targetRes = await query<{
      id: string;
      check_in_at: string | null;
      staff_role: string | null;
      department: string | null;
      job_classification: string | null;
    }>(
      `SELECT ar.id::text AS id, ar.check_in_at::text AS check_in_at,
              u.role::text AS staff_role, sp.department, sp.job_classification
       FROM attendance_records ar
       LEFT JOIN LATERAL (
         SELECT sp_inner.department, sp_inner.job_classification, sp_inner.user_id
         FROM staff_profiles sp_inner
         WHERE sp_inner.id = ar.staff_id OR sp_inner.user_id = COALESCE(ar.user_id, ar.staff_id)
         ORDER BY (sp_inner.id = ar.staff_id) DESC
         LIMIT 1
       ) sp ON true
       LEFT JOIN users u ON u.id = COALESCE(ar.user_id, sp.user_id, ar.staff_id)
       WHERE ar.id = $1::uuid
       LIMIT 1`,
      [attendanceId],
    );
    const target = targetRes.rows[0];
    if (!target) {
      return NextResponse.json({ apiVersion: "2", error: "Attendance record not found" }, { status: 404 });
    }
    if (!isAttendanceSubjectVisibleToManager(session.role, target)) {
      return NextResponse.json(
        { apiVersion: "2", error: "Forbidden: You can only override attendance within your department." },
        { status: 403 },
      );
    }
    if (
      action === "correct_checkout" &&
      target.check_in_at &&
      Date.parse(requestedCheckout) < Date.parse(target.check_in_at)
    ) {
      return NextResponse.json(
        { apiVersion: "2", error: "Check-out override cannot be earlier than check-in time" },
        { status: 400 },
      );
    }

    const result = await query(
      `UPDATE attendance_records
       SET check_out_at = CASE WHEN $2::text = 'extend' THEN NULL ELSE $3::timestamptz END,
           status = CASE WHEN $2::text = 'extend' THEN 'verified' ELSE 'manager_corrected' END,
           updated_at = $4::timestamptz,
           notes = CONCAT_WS(' ', notes, CASE WHEN $2::text = 'extend' THEN 'Manager extended the scheduled shift.' ELSE 'Manager corrected the checkout time.' END)
       WHERE id = $1::uuid
       RETURNING id, staff_id, check_in_at, check_out_at, status, verification_status, updated_at`,
      [attendanceId, action, requestedCheckout, canonicalNow],
    );
    if (!result.rows[0]) {
      return NextResponse.json({ apiVersion: "2", error: "Attendance record not found" }, { status: 404 });
    }
    await publishRealtime("attendance.updated", String(result.rows[0].id)).catch(() => undefined);
    return NextResponse.json(
      { apiVersion: "2", record: result.rows[0], actorId: session.id },
      { headers: { "X-API-Version": "2", "Cache-Control": "no-store" } },
    );
  } catch (cause) {
    console.error("[attendance] manager override failed", cause);
    return NextResponse.json(
      { apiVersion: "2", error: "Unable to update attendance override" },
      { status: 500 },
    );
  }
}

export function OPTIONS() {
  return NextResponse.json({ apiVersion: "2", status: "ok" }, { headers: { "X-API-Version": "2" } });
}
