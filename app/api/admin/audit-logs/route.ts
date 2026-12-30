import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getAuditLogs, exportAuditLogs } from "@/lib/audit-logger";
import { query } from "@/lib/db";

// GET - Retrieve audit logs with filters
export async function GET(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Only admins can view audit logs
    if (session.role !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const url = new URL(request.url);
    const actionType = url.searchParams.get("actionType");
    const actorId = url.searchParams.get("actorId");
    const targetStaffId = url.searchParams.get("targetStaffId");
    const startDate = url.searchParams.get("startDate");
    const endDate = url.searchParams.get("endDate");
    const source = url.searchParams.get("source") || "staff"; // "staff" | "system" | "all"
    const format = url.searchParams.get("format"); // "json" or "csv"
    const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get("limit") || "50", 10) || 50));
    const offset = Math.max(0, parseInt(url.searchParams.get("offset") || "0", 10) || 0);

    if (source === "system") {
      const sysRes = await query<{
        id: string;
        action: string;
        entity_type: string;
        entity_id: string | null;
        details: Record<string, unknown> | null;
        user_id: string | null;
        actor_name: string | null;
        actor_role: string | null;
        ip_address: string | null;
        created_at: string;
      }>(
        `SELECT a.id::text AS id, a.action, a.entity_type, a.entity_id, a.details,
                a.user_id::text AS user_id, u.name AS actor_name, u.role::text AS actor_role,
                a.ip_address, a.created_at
         FROM audit_logs a
         LEFT JOIN users u ON u.id::text = a.user_id::text
         ${actionType ? "WHERE LOWER(a.action) = LOWER($1)" : ""}
         ORDER BY a.created_at DESC
         LIMIT $${actionType ? 2 : 1} OFFSET $${actionType ? 3 : 2}`,
        actionType ? [actionType, limit, offset] : [limit, offset],
      );
      const mapped = sysRes.rows.map((row) => ({
        id: row.id,
        action_id: row.id,
        action_type: row.action,
        actor_id: row.user_id,
        actor_name: row.actor_name || row.user_id || "System",
        actor_role: row.actor_role || "system",
        target_staff_name: `${row.entity_type}${row.entity_id ? ` #${row.entity_id.slice(0, 8)}` : ""}`,
        status: "completed",
        ip_address: row.ip_address,
        created_at: row.created_at,
        timestamp_utc: row.created_at,
      }));
      return NextResponse.json({ data: mapped, total: mapped.length, filters: { source, actionType, limit, offset } });
    }

    const filters: Record<string, unknown> = { limit, offset };

    if (actionType) filters.actionType = actionType;
    if (actorId) filters.actorId = actorId;
    if (targetStaffId) filters.targetStaffId = targetStaffId;
    if (startDate) filters.startDate = new Date(startDate);
    if (endDate) filters.endDate = new Date(endDate);

    if (format === "csv") {
      // Export as CSV
      const csvBuffer = await exportAuditLogs(filters);
      return new NextResponse(csvBuffer.toString("utf-8"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv",
          "Content-Disposition": 'attachment; filename="audit-logs.csv"',
        },
      });
    }

    // Return as JSON
    const logs = await getAuditLogs(filters);

    return NextResponse.json(
      {
        data: logs,
        total: logs.length,
        filters,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error fetching audit logs:", error);
    return NextResponse.json(
      { error: "Failed to fetch audit logs" },
      { status: 500 }
    );
  }
}
