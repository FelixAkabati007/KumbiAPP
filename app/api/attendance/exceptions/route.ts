import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { managementRoles, type UserRole } from "@/lib/roles";
import {
  canReviewOperationalAttendance,
  isAttendanceSubjectVisibleToManager,
  resolveAttendanceDepartment,
  supervisingManagerRolesForDepartment,
} from "@/lib/attendance-scope";
import { activeFlagExpr } from "@/lib/db/user-sql";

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
    attendance_date: string;
    status: string;
    manager_message?: string | null;
    staff_reply?: string | null;
    staff_name?: string | null;
    department?: string | null;
    job_classification?: string | null;
    staff_role?: string | null;
  }>(
    `SELECT ae.*,
       COALESCE(
         NULLIF(CONCAT_WS(' ', sp.first_name, sp.last_name), ''),
         NULLIF(TRIM(u.name), ''),
         u.email
       ) AS staff_name,
       sp.department,
       sp.job_classification,
       u.role::text AS staff_role
     FROM attendance_exceptions ae
     LEFT JOIN staff_profiles sp
       ON sp.user_id::text = ae.staff_id::text OR sp.id::text = ae.staff_id::text
     LEFT JOIN users u
       ON u.id::text = COALESCE(sp.user_id::text, ae.staff_id::text)
     WHERE ${
       manager
         ? "true"
         : `(ae.staff_id::text = $1::text OR sp.user_id::text = $1::text)`
     }
     ORDER BY ae.created_at DESC
     LIMIT 100`,
    manager ? [] : [session.id],
  );
  const exceptions = manager
    ? result.rows.filter((row) => isAttendanceSubjectVisibleToManager(session.role, row))
    : result.rows;
  return NextResponse.json({ exceptions });
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const permission = await query(
    `SELECT COALESCE(attendance_exceptions_enabled, true) AS enabled FROM attendance_feature_permissions WHERE staff_id = $1`,
    [session.id],
  );
  if (permission.rowCount && permission.rows[0].enabled === false) {
    return NextResponse.json({ error: "Attendance exceptions are disabled for your account" }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { id?: string; message?: string } | null;
  if (!body?.id || !body.message?.trim()) return NextResponse.json({ error: "A message is required" }, { status: 400 });
  const result = await query(
    `UPDATE attendance_exceptions ae
     SET staff_reply = $2, status = 'pending_approval', updated_at = now()
     WHERE ae.id = $1
       AND ae.status = 'awaiting_reason'
       AND (
         ae.staff_id::text = $3::text
         OR ae.staff_id IN (SELECT id FROM staff_profiles WHERE user_id::text = $3::text)
       )
     RETURNING *`,
    [body.id, body.message.trim().slice(0, 2000), session.id],
  );
  if (!result.rowCount) return NextResponse.json({ error: "Exception is no longer awaiting a reply" }, { status: 409 });
  const dept = resolveAttendanceDepartment({ role: session.role });
  const supervisorRoles = supervisingManagerRolesForDepartment(dept);
  const { notifyAdminsAndGeneralManagers } = await import("@/lib/server-notifications");
  await notifyAdminsAndGeneralManagers({
    title: "Attendance exception reply",
    message: `${session.email} submitted an absence explanation: "${body.message.trim().slice(0, 200)}"`,
    type: "attendance_exception_reply",
    url: "/attendance",
    dedupeKey: `attendance_exception_reply:${result.rows[0].id}`,
    extraRecipientRoles: supervisorRoles,
  }).catch(() => undefined);
  return NextResponse.json({ exception: result.rows[0] });
}

export async function PATCH(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { id?: string; status?: string; message?: string } | null;
  if (!body?.id || !["approved", "denied", "confirmed", "resumed"].includes(body.status || "")) {
    return NextResponse.json({ error: "Invalid exception decision" }, { status: 400 });
  }

  const targetRes = await query<{
    id: string;
    staff_id: string;
    user_id: string | null;
    status: string;
    staff_role: string | null;
    department: string | null;
    job_classification: string | null;
  }>(
    `SELECT ae.id::text AS id, ae.staff_id::text AS staff_id,
            COALESCE(sp.user_id::text, u.id::text) AS user_id,
            ae.status, u.role::text AS staff_role, sp.department, sp.job_classification
     FROM attendance_exceptions ae
     LEFT JOIN staff_profiles sp
       ON sp.user_id::text = ae.staff_id::text OR sp.id::text = ae.staff_id::text
     LEFT JOIN users u
       ON u.id::text = COALESCE(sp.user_id::text, ae.staff_id::text)
     WHERE ae.id = $1::uuid
     LIMIT 1`,
    [body.id],
  );
  const existing = targetRes.rows[0];
  if (!existing) {
    return NextResponse.json({ error: "Exception is already resolved" }, { status: 409 });
  }

  const isOwnerResuming =
    body.status === "resumed" &&
    (existing.staff_id === session.id || existing.user_id === session.id) &&
    ["approved", "denied"].includes(existing.status);

  if (!isOwnerResuming) {
    if (!isManager(session.role) || !canReviewOperationalAttendance(session.role)) {
      return NextResponse.json({ error: "Manager access required" }, { status: 403 });
    }
    if (!isAttendanceSubjectVisibleToManager(session.role, existing)) {
      return NextResponse.json(
        { error: "Forbidden: You can only review exceptions within your department." },
        { status: 403 },
      );
    }
  }

  const resolvedBy = /^[0-9a-f-]{36}$/i.test(String(session.id ?? "")) ? session.id : null;
  const result = await query(
    `UPDATE attendance_exceptions
     SET status = $2,
         manager_message = COALESCE($3, manager_message),
         resolved_by = COALESCE($4::uuid, resolved_by),
         resolved_at = now(),
         updated_at = now()
     WHERE id = $1 AND status IN ('awaiting_reason', 'pending_approval', 'approved', 'denied')
     RETURNING *`,
    [body.id, body.status, body.message?.trim().slice(0, 2000) || null, resolvedBy],
  );
  if (!result.rowCount) return NextResponse.json({ error: "Exception is already resolved" }, { status: 409 });
  const row = result.rows[0];
  const recipientUserId = existing.user_id || row.staff_id;
  if (!isOwnerResuming && recipientUserId) {
    await query(
      `INSERT INTO notifications (recipient_user_id, title, message, type)
       SELECT $1::uuid, $2, $3, 'attendance_exception_decision'
       FROM users u
       WHERE u.id = $1::uuid AND ${activeFlagExpr("u")}`,
      [
        recipientUserId,
        `Attendance exception ${body.status}`,
        body.message?.trim() || `Your attendance exception was ${body.status}.`,
      ],
    ).catch(() => undefined);
  }
  const { publishRealtime } = await import("@/lib/realtime");
  await publishRealtime("notifications.updated", String(row.id)).catch(() => undefined);
  return NextResponse.json({ exception: row });
}
