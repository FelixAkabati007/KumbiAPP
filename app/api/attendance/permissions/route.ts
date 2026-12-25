import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { activeFlagExpr } from "@/lib/db/user-sql";
import { getSession } from "@/lib/auth";
import { managementRoles, type UserRole } from "@/lib/roles";
import {
  canReviewOperationalAttendance,
  isAttendanceSubjectVisibleToManager,
  resolveAttendanceDepartment,
  supervisingManagerRolesForDepartment,
} from "@/lib/attendance-scope";

function isManager(role?: string): boolean {
  return Boolean(role && managementRoles.includes(role as UserRole));
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const manager = isManager(session.role);
  const result = await query<{
    id: string;
    staff_id: string;
    start_date: string;
    end_date: string;
    reason: string;
    handover_notes?: string | null;
    status: string;
    reviewer_message?: string | null;
    staff_name?: string | null;
    department?: string | null;
    job_classification?: string | null;
    staff_role?: string | null;
  }>(
    `SELECT apr.*,
       COALESCE(
         NULLIF(CONCAT_WS(' ', sp.first_name, sp.last_name), ''),
         NULLIF(TRIM(u.name), ''),
         u.email
       ) AS staff_name,
       sp.department,
       sp.job_classification,
       u.role::text AS staff_role
     FROM attendance_permission_requests apr
     LEFT JOIN staff_profiles sp ON sp.user_id::text = apr.staff_id::text
     LEFT JOIN users u ON u.id::text = apr.staff_id::text
     WHERE ${manager ? "true" : "apr.staff_id = $1"}
     ORDER BY apr.created_at DESC LIMIT 100`,
    manager ? [] : [session.id],
  );
  const requests = manager
    ? result.rows.filter((row) => isAttendanceSubjectVisibleToManager(session.role, row))
    : result.rows;
  return NextResponse.json({ requests });
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const permission = await query(
    `SELECT COALESCE(planned_absence_enabled, true) AS enabled FROM attendance_feature_permissions WHERE staff_id = $1`,
    [session.id],
  );
  if (permission.rowCount && permission.rows[0].enabled === false) {
    return NextResponse.json({ error: "Planned absence requests are disabled for your account" }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as {
    startDate?: string;
    endDate?: string;
    reason?: string;
    replacementStaffId?: string;
    handoverNotes?: string;
  } | null;
  if (!body?.startDate || !body.endDate || !body.reason?.trim()) {
    return NextResponse.json({ error: "Dates and a reason are required" }, { status: 400 });
  }
  if (body.endDate < body.startDate) {
    return NextResponse.json({ error: "End date cannot be before start date" }, { status: 400 });
  }
  const duplicate = await query(
    `SELECT id FROM attendance_permission_requests WHERE staff_id = $1 AND status = 'pending' AND start_date <= $3::date AND end_date >= $2::date LIMIT 1`,
    [session.id, body.startDate, body.endDate],
  );
  if (duplicate.rowCount) {
    return NextResponse.json({ error: "You already have a pending request for those dates" }, { status: 409 });
  }
  const result = await query(
    `INSERT INTO attendance_permission_requests (staff_id, start_date, end_date, reason, replacement_staff_id, handover_notes)
     VALUES ($1, $2::date, $3::date, $4, NULLIF($5, '')::uuid, NULLIF($6, '')) RETURNING *`,
    [
      session.id,
      body.startDate,
      body.endDate,
      body.reason.trim().slice(0, 2000),
      body.replacementStaffId || "",
      body.handoverNotes?.trim().slice(0, 2000) || "",
    ],
  );
  const dept = resolveAttendanceDepartment({ role: session.role });
  const supervisorRoles = supervisingManagerRolesForDepartment(dept);
  const permId = String(result.rows[0]?.id ?? "");
  const dedupeKey = `permission_request:${permId}`;
  await query(
    `INSERT INTO notifications (recipient_user_id, title, message, type, metadata)
     SELECT u.id, 'New attendance permission request', $1, 'attendance_permission_request', $4::jsonb
     FROM users u
     WHERE u.role::text = ANY($2::text[])
       AND u.id::text <> $3::text
       AND ${activeFlagExpr("u")}
       AND NOT EXISTS (
         SELECT 1 FROM notifications n
         WHERE n.recipient_user_id::text = u.id::text
           AND n.type = 'attendance_permission_request'
           AND n.metadata->>'dedupeKey' = $5::text
       )`,
    [
      `A staff member requested permission from ${body.startDate} to ${body.endDate}.`,
      supervisorRoles,
      session.id,
      JSON.stringify({ dedupeKey, permissionRequestId: permId }),
      dedupeKey,
    ],
  );
  const { publishRealtime } = await import("@/lib/realtime");
  await publishRealtime("notifications.updated", String(result.rows[0]?.id ?? "permission_request")).catch(() => undefined);
  return NextResponse.json({ request: result.rows[0] }, { status: 201 });
}

export async function PATCH(request: Request) {
  const session = await getSession();
  if (!session || !isManager(session.role) || !canReviewOperationalAttendance(session.role)) {
    return NextResponse.json({ error: "Manager access required" }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { id?: string; status?: string; message?: string } | null;
  if (!body?.id || !["approved", "denied"].includes(body.status || "")) {
    return NextResponse.json({ error: "Choose approved or denied" }, { status: 400 });
  }
  const targetRes = await query<{
    staff_role: string | null;
    department: string | null;
    job_classification: string | null;
  }>(
    `SELECT u.role::text AS staff_role, sp.department, sp.job_classification
     FROM attendance_permission_requests apr
     LEFT JOIN staff_profiles sp ON sp.user_id::text = apr.staff_id::text
     LEFT JOIN users u ON u.id::text = apr.staff_id::text
     WHERE apr.id = $1::uuid
     LIMIT 1`,
    [body.id],
  );
  if (targetRes.rows[0] && !isAttendanceSubjectVisibleToManager(session.role, targetRes.rows[0])) {
    return NextResponse.json(
      { error: "Forbidden: You can only review planned absence requests within your department." },
      { status: 403 },
    );
  }
  const result = await query(
    `UPDATE attendance_permission_requests SET status = $2, reviewer_message = NULLIF($3, ''), reviewed_by = $4, reviewed_at = now(), updated_at = now()
     WHERE id = $1 AND status = 'pending' RETURNING *`,
    [body.id, body.status, body.message?.trim().slice(0, 2000) || "", session.id],
  );
  if (!result.rowCount) return NextResponse.json({ error: "Request is no longer pending" }, { status: 409 });
  const row = result.rows[0];
  await query(
    `INSERT INTO notifications (recipient_user_id, title, message, type) VALUES ($1, $2, $3, 'attendance_permission_decision')`,
    [row.staff_id, `Permission request ${body.status}`, body.message?.trim() || `Your planned absence request was ${body.status}.`],
  );
  const { publishRealtime } = await import("@/lib/realtime");
  await publishRealtime("notifications.updated", String(row.id)).catch(() => undefined);
  return NextResponse.json({ request: row });
}

export async function DELETE(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { id?: string } | null;
  const result = await query(
    `UPDATE attendance_permission_requests SET status = 'withdrawn', updated_at = now()
     WHERE id = $1 AND staff_id = $2 AND status = 'pending' RETURNING *`,
    [body?.id, session.id],
  );
  if (!result.rowCount) return NextResponse.json({ error: "Request cannot be withdrawn" }, { status: 409 });
  return NextResponse.json({ request: result.rows[0] });
}
