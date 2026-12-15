import { activeFlagExpr } from "@/lib/db/user-sql";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { query, transaction } from "@/lib/db";
import { createAuditLog } from "@/lib/audit-logger";

const reviewerRoles = ["admin", "manager"];

export async function GET() {
  const session = await getSession();
  if (!session || !reviewerRoles.includes(session.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const result = await query(`SELECT id, requested_by, reviewed_by, status, reason, decision_note, target_staff_ids, requesting_manager_role, created_at, investigated_at, resolved_at, archived_at FROM staff_termination_cases WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 100`);
  return NextResponse.json({ requests: result.rows });
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session || !["manager", "admin"].includes(session.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await request.json().catch(() => null) as { staffIds?: string[]; reason?: string } | null;
  const staffIds = Array.isArray(body?.staffIds) ? body!.staffIds.filter((id) => typeof id === "string") : [];
  const reason = body?.reason?.trim() || "";
  if (!staffIds.length || reason.length < 20 || reason.length > 10000) return NextResponse.json({ error: "Select at least one staff account and provide a reason of at least 20 characters." }, { status: 400 });
  const result = await transaction(async (client) => {
    const inserted = await client.query(`INSERT INTO staff_termination_cases (requested_by, reason, target_staff_ids, requesting_manager_role) VALUES ($1, $2, $3::jsonb, $4) RETURNING id`, [session.id, reason, JSON.stringify(staffIds), session.role]);
    const recipients = await client.query(
      `SELECT u.id FROM users u WHERE u.role::text IN ('admin', 'manager') AND u.id::text <> $1::text AND ${activeFlagExpr("u")}`,
      [session.id],
    );
    const dedupeKey = `termination_request:${inserted.rows[0]?.id ?? ""}`;
    for (const recipient of recipients.rows) {
      await client.query(
        `INSERT INTO notifications (recipient_user_id, title, message, type, metadata)
         SELECT $1, $2, $3, $4, $5::jsonb
         WHERE NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.recipient_user_id::text = $1::text
             AND n.type = $4
             AND n.metadata->>'dedupeKey' = $6::text
         )`,
        [
          recipient.id,
          "Staff termination request",
          `${session.role === "manager" ? "A manager" : "An administrator"} submitted a confidential termination request for review.`,
          "termination_request",
          JSON.stringify({ dedupeKey, terminationRequestId: inserted.rows[0]?.id ?? null }),
          dedupeKey,
        ],
      );
    }
    return inserted.rows[0];
  });
  await createAuditLog({ actionType: "termination_requested", actorId: session.id, actorName: session.email, actorRole: session.role, reason, changeDetails: { staffIds, confidential: true } });
  const { publishRealtime } = await import("@/lib/realtime");
  await publishRealtime("notifications.updated", String(result?.id ?? "termination_request")).catch(() => undefined);
  return NextResponse.json({ request: result }, { status: 201 });
}
