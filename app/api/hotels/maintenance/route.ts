import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { hasActiveRoleUser, requirePermission } from "@/lib/api-auth";
import { publishRealtime } from "@/lib/realtime";
import { activeFlagExpr } from "@/lib/db/user-sql";
import {
  computeMaintenanceAuditFlags,
  type AuditableExpenseRow,
  type AuditableTicketRow,
} from "@/lib/maintenance-expenses";

async function generateTicketNumber(): Promise<string> {
  const result = await query(
    `SELECT COUNT(*) as count FROM maintenance_tickets WHERE created_at > NOW() - INTERVAL '1 day'`,
  );
  const count = Number(result.rows[0]?.count || 0) + 1;
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = Math.random().toString(36).slice(2, 4).toUpperCase();
  return `MT${date}${String(count).padStart(4, "0")}-${suffix}`;
}

async function resolveDefaultOperationsRecipient(): Promise<{
  recipientId: string | null;
  routingMode: "operations_manager" | "gm_acting_operations_fallback" | "admin_fallback" | "none";
}> {
  const result = await query<{ id: string; role: string }>(
    `SELECT u.id, u.role::text AS role
     FROM users u
     WHERE ${activeFlagExpr("u")}
       AND u.role::text IN ('operationsManager', 'manager', 'admin')
     ORDER BY
       CASE u.role::text
         WHEN 'operationsManager' THEN 0
         WHEN 'manager' THEN 1
         ELSE 2
       END,
       u.last_login DESC NULLS LAST,
       u.created_at ASC
     LIMIT 1`,
  );
  const row = result.rows[0];
  if (!row) return { recipientId: null, routingMode: "none" };
  const routingMode =
    row.role === "operationsManager"
      ? "operations_manager"
      : row.role === "manager"
        ? "gm_acting_operations_fallback"
        : "admin_fallback";
  return { recipientId: row.id, routingMode };
}

// Get all maintenance tickets with optional filtering
export async function GET(request: NextRequest) {
  try {
    let authResult = await requirePermission("maintenance");
    if (authResult.error) {
      authResult = await requirePermission("operations");
      if (authResult.error) return authResult.error;
    }
    const { session } = authResult;

    const searchParams = request.nextUrl.searchParams;
    const status = searchParams.get("status");
    const severity = searchParams.get("severity");
    const roomId = searchParams.get("roomId");
    const includeMeta = searchParams.get("includeMeta") === "1";

    let sql = `
      SELECT mt.*,
             r.room_number,
             r.floor as room_floor,
             r.building as room_building,
             r.status as room_status,
             COALESCE(rt.name, 'Standard Room') as room_type_name,
             u.name as assigned_to_name,
             creator.name as created_by_name,
             verifier.name as verified_by_name,
             COALESCE(exp.expense_count, 0)::int as expense_count,
             COALESCE(exp.submitted_expense_count, 0)::int as submitted_expense_count,
             COALESCE(exp.approved_expense_count, 0)::int as approved_expense_count,
             COALESCE(exp.paid_expense_total, 0)::numeric as paid_expense_total,
             COALESCE(exp.approved_or_paid_total, 0)::numeric as approved_or_paid_total,
             COALESCE(exp.committed_expense_total, 0)::numeric as committed_expense_total
      FROM maintenance_tickets mt
      LEFT JOIN rooms r ON mt.room_id = r.id
      LEFT JOIN room_types rt ON r.room_type_id = rt.id
      LEFT JOIN users u ON mt.assigned_to = u.id
      LEFT JOIN users creator ON mt.created_by = creator.id
      LEFT JOIN users verifier ON mt.verified_by = verifier.id
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*) FILTER (WHERE e.status NOT IN ('rejected', 'cancelled')) AS expense_count,
          COUNT(*) FILTER (WHERE e.status = 'submitted') AS submitted_expense_count,
          COUNT(*) FILTER (WHERE e.status = 'approved') AS approved_expense_count,
          COALESCE(SUM(e.amount) FILTER (WHERE e.status = 'paid'), 0) AS paid_expense_total,
          COALESCE(SUM(e.amount) FILTER (WHERE e.status IN ('approved', 'paid')), 0) AS approved_or_paid_total,
          COALESCE(SUM(e.amount) FILTER (WHERE e.status NOT IN ('rejected', 'cancelled')), 0) AS committed_expense_total
        FROM public.expenses e
        WHERE e.maintenance_ticket_id = mt.id
      ) exp ON true
    `;
    const params: string[] = [];
    const conditions: string[] = [];

    if (status) {
      if (status === "assigned") {
        conditions.push(
          `(mt.status = 'assigned' OR (mt.assigned_to IS NOT NULL AND mt.status NOT IN ('resolved', 'closed', 'completed')))`,
        );
      } else if (status === "unverified") {
        conditions.push(
          `(mt.verified_by IS NULL AND mt.status IN ('resolved', 'completed', 'closed') AND COALESCE(exp.approved_or_paid_total, 0) > 0)`,
        );
      } else {
        conditions.push(`mt.status = $${params.length + 1}`);
        params.push(status);
      }
    }

    if (severity) {
      conditions.push(`mt.severity = $${params.length + 1}`);
      params.push(severity);
    }

    if (roomId) {
      conditions.push(`mt.room_id = $${params.length + 1}`);
      params.push(roomId);
    }

    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(" AND ")}`;
    }

    sql += ` ORDER BY
      CASE mt.severity WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      mt.created_at DESC LIMIT 500`;

    const result = await query(sql, params);

    if (!includeMeta) {
      const response = NextResponse.json(result.rows);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }

    const [hasActiveOpsManager, hasActiveFinanceManager, staffRes, expensesRes, summaryRes] = await Promise.all([
      hasActiveRoleUser("operationsManager"),
      hasActiveRoleUser("finance"),
      query<{ id: string; name: string; role: string }>(
        `SELECT u.id, COALESCE(NULLIF(TRIM(u.name), ''), u.email) AS name, u.role::text AS role
         FROM users u
         WHERE ${activeFlagExpr("u")}
           AND u.role::text IN ('operationsManager', 'manager', 'admin', 'hotelManager', 'housekeeping')
         ORDER BY
           CASE u.role::text
             WHEN 'operationsManager' THEN 0
             WHEN 'manager' THEN 1
             WHEN 'hotelManager' THEN 2
             WHEN 'housekeeping' THEN 3
             ELSE 4
           END,
           name ASC`,
      ),
      query(
        `SELECT e.*,
                mt.ticket_number,
                requester.name AS requester_name,
                approver.name AS approver_name,
                payer.name AS payer_name
         FROM public.expenses e
         INNER JOIN public.maintenance_tickets mt ON mt.id = e.maintenance_ticket_id
         LEFT JOIN public.users requester ON requester.id = e.requested_by
         LEFT JOIN public.users approver ON approver.id = e.approved_by
         LEFT JOIN public.users payer ON payer.id = e.paid_by
         ORDER BY e.created_at DESC
         LIMIT 250`,
      ),
      query<{
        open_count: number;
        urgent_count: number;
        in_progress_count: number;
        resolved_count: number;
        unverified_count: number;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE mt.status = 'open')::int AS open_count,
           COUNT(*) FILTER (WHERE mt.severity IN ('urgent', 'high') AND mt.status NOT IN ('resolved', 'closed', 'completed'))::int AS urgent_count,
           COUNT(*) FILTER (WHERE mt.status = 'in_progress')::int AS in_progress_count,
           COUNT(*) FILTER (WHERE mt.status IN ('resolved', 'closed', 'completed'))::int AS resolved_count,
           COUNT(*) FILTER (
             WHERE mt.verified_by IS NULL
               AND mt.status IN ('resolved', 'closed', 'completed')
               AND EXISTS (
                 SELECT 1 FROM public.expenses e
                 WHERE e.maintenance_ticket_id = mt.id AND e.status IN ('approved', 'paid')
               )
           )::int AS unverified_count
         FROM public.maintenance_tickets mt`,
      ).catch(() => ({
        rows: [] as Array<{
          open_count: number;
          urgent_count: number;
          in_progress_count: number;
          resolved_count: number;
          unverified_count: number;
        }>,
      })),
    ]);

    const auditFlags = computeMaintenanceAuditFlags(
      result.rows as AuditableTicketRow[],
      expensesRes.rows as AuditableExpenseRow[],
    );
    const actingAsOperationsManager = session.role === "manager" && !hasActiveOpsManager;
    const actingAsFinanceManager = session.role === "manager" && !hasActiveFinanceManager;
    const sRow = summaryRes.rows[0];

    const response = NextResponse.json({
      tickets: result.rows,
      meta: {
        hasActiveOperationsManager: hasActiveOpsManager,
        actingAsOperationsManager,
        hasActiveFinanceManager,
        actingAsFinanceManager,
        currentUser: {
          id: session.id,
          role: session.role,
          email: session.email,
          name: session.name ?? null,
        },
        assignableStaff: staffRes.rows,
        expenses: expensesRes.rows,
        auditFlags,
        statusSummary: sRow
          ? {
              open: Number(sRow.open_count ?? 0),
              urgent: Number(sRow.urgent_count ?? 0),
              inProgress: Number(sRow.in_progress_count ?? 0),
              resolved: Number(sRow.resolved_count ?? 0),
              unverified: Number(sRow.unverified_count ?? 0),
            }
          : null,
      },
    });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    console.error("Error fetching maintenance tickets:", error);
    return NextResponse.json(
      { error: "Failed to fetch maintenance tickets" },
      { status: 500 },
    );
  }
}

// Create a new maintenance ticket
export async function POST(request: NextRequest) {
  try {
    let authResult = await requirePermission("maintenance");
    if (authResult.error) {
      authResult = await requirePermission("operations");
      if (authResult.error) return authResult.error;
    }
    const { session } = authResult;
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const roomId = typeof body.roomId === "string" && body.roomId.trim() ? body.roomId.trim() : null;
    const issueDescription = typeof body.issueDescription === "string" ? body.issueDescription.trim() : "";
    const severity = typeof body.severity === "string" && body.severity.trim() ? body.severity.trim() : "normal";
    const assignedTo = typeof body.assignedTo === "string" && body.assignedTo.trim() ? body.assignedTo.trim() : null;
    const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim() : null;
    const markRoomMaintenance = body.markRoomMaintenance;
    const rawEstimatedCost = body.estimatedCost;

    if (
      !["admin", "manager", "hotelManager", "operationsManager", "housekeeping", "frontDesk", "restaurantManager"].includes(
        session.role,
      )
    ) {
      return NextResponse.json(
        { error: "Only authorized operational or management staff can issue maintenance tickets" },
        { status: 403 },
      );
    }

    if (body.roomId === undefined || body.roomId === "" || !issueDescription) {
      return NextResponse.json(
        { error: "Room or facility area and issue description are required" },
        { status: 400 },
      );
    }

    let estimatedCost: number | null = null;
    if (rawEstimatedCost !== undefined && rawEstimatedCost !== null && rawEstimatedCost !== "") {
      const parsedCost = Number(rawEstimatedCost);
      if (!Number.isFinite(parsedCost) || parsedCost < 0 || parsedCost > 10000000) {
        return NextResponse.json(
          { error: "Estimated repair cost must be a valid non-negative number" },
          { status: 400 },
        );
      }
      estimatedCost = Number(parsedCost.toFixed(2));
    }

    const hasOperationsManager = await hasActiveRoleUser("operationsManager");

    let routedRecipient = assignedTo;
    let routingMode: string = assignedTo ? "direct_assignment" : "unassigned";
    if (!routedRecipient) {
      const resolved = await resolveDefaultOperationsRecipient();
      if (session.role === "housekeeping" && !resolved.recipientId) {
        return NextResponse.json(
          { error: "No active Operations Manager, General Manager, or Admin is available to receive this ticket" },
          { status: 503 },
        );
      }
      // Route automatically to active Operations Manager, or General Manager when Operations Manager is absent.
      if (resolved.recipientId) {
        routedRecipient = resolved.recipientId;
        routingMode = resolved.routingMode;
      }
    }

    if (routedRecipient) {
      const assigneeCheck = await query<{ id: string }>(
        `SELECT u.id FROM users u WHERE u.id = $1::uuid AND ${activeFlagExpr("u")} LIMIT 1`,
        [routedRecipient],
      );
      if (assigneeCheck.rows.length === 0) {
        return NextResponse.json(
          { error: "Selected assignee is inactive or does not exist" },
          { status: 400 },
        );
      }
    }

    const ticketNumber = await generateTicketNumber();
    const shouldMarkRoomMaintenance =
      Boolean(roomId) &&
      (markRoomMaintenance !== undefined
        ? Boolean(markRoomMaintenance)
        : ["urgent", "high"].includes(severity));

    const ticket = await transaction(async (client) => {
      let roomNumberLabel: string | null = null;
      if (roomId) {
        const roomLookup = await client.query(
          `SELECT room_number FROM rooms WHERE id = $1::uuid LIMIT 1`,
          [roomId],
        );
        if (roomLookup.rows.length === 0) {
          throw new Error("ROOM_NOT_FOUND");
        }
        roomNumberLabel = roomLookup.rows[0]?.room_number || null;
      }

      const initialApprovedBudget = ["admin", "manager", "operationsManager", "hotelManager"].includes(
        session.role,
      )
        ? estimatedCost
        : null;

      const result = await client.query(
        `
        INSERT INTO maintenance_tickets (
          ticket_number, room_id, issue_description, severity, assigned_to, notes, created_by, estimated_cost, approved_budget
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *
        `,
        [
          ticketNumber,
          roomId,
          issueDescription,
          severity,
          routedRecipient,
          notes,
          session.id,
          estimatedCost,
          initialApprovedBudget,
        ],
      );

      const createdTicket = result.rows[0];
      if (roomId && shouldMarkRoomMaintenance) {
        await client.query(
          `UPDATE rooms SET status = 'maintenance', updated_at = NOW() WHERE id = $1::uuid AND status <> 'occupied'`,
          [roomId],
        );
      }

      const ticketDedupeKey = `maintenance_ticket:${createdTicket.id}`;
      const locationText = roomNumberLabel
        ? `Room ${roomNumberLabel}`
        : roomId
          ? `room ${roomId}`
          : "restaurant / shared area";

      // Explicit parameter casts prevent PostgreSQL 42P08 when SELECT list & NOT EXISTS share $3.
      await client.query(
        `INSERT INTO notifications (recipient_user_id, title, message, type, metadata)
         SELECT u.id, $1::varchar, $2::text, $3::varchar, $6::jsonb FROM users u
         WHERE (u.role::text IN ('admin', 'manager', 'hotelManager', 'operationsManager') OR u.id = $5::uuid)
           AND ${activeFlagExpr("u")}
           AND u.id <> $4::uuid
           AND NOT EXISTS (
             SELECT 1 FROM notifications n
             WHERE n.recipient_user_id::text = u.id::text
               AND n.type = $3::varchar
               AND n.metadata->>'dedupeKey' = $7::text
           )`,
        [
          `New maintenance ticket ${ticketNumber}`,
          `${severity} priority ticket created for ${locationText}.`,
          "maintenance",
          session.id,
          routedRecipient,
          JSON.stringify({ dedupeKey: ticketDedupeKey, ticketId: createdTicket.id }),
          ticketDedupeKey,
        ],
      );

      await client.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          session.id,
          "maintenance_ticket_routed",
          "maintenance_ticket",
          createdTicket.id,
          JSON.stringify({
            recipientId: routedRecipient,
            routing: routingMode,
            hasOperationsManager,
            actingGmOperationsFallback: !hasOperationsManager,
            estimatedCost,
            roomMarkedMaintenance: shouldMarkRoomMaintenance,
          }),
        ],
      );
      return createdTicket;
    });

    publishRealtime("maintenance.updated", String(ticket.id));
    publishRealtime("notifications.updated", String(ticket.id));
    if (roomId && shouldMarkRoomMaintenance) {
      publishRealtime("rooms.updated", String(roomId));
    }
    return NextResponse.json(ticket, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "ROOM_NOT_FOUND") {
      return NextResponse.json({ error: "Selected room does not exist" }, { status: 400 });
    }
    console.error("Error creating maintenance ticket:", error);
    return NextResponse.json(
      { error: "Failed to create maintenance ticket" },
      { status: 500 },
    );
  }
}
