import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { publishRealtime } from "@/lib/realtime";
import { activeFlagExpr } from "@/lib/db/user-sql";

// Update a maintenance ticket
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    let authResult = await requirePermission("maintenance");
    if (authResult.error) {
      authResult = await requirePermission("operations");
      if (authResult.error) return authResult.error;
    }
    const { session } = authResult;

    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const status = typeof body.status === "string" && body.status.trim() ? body.status.trim() : undefined;
    const assignedTo = body.assignedTo === null ? null : typeof body.assignedTo === "string" ? body.assignedTo.trim() || null : undefined;
    const notes = body.notes === null ? null : typeof body.notes === "string" ? body.notes : undefined;
    const severity = typeof body.severity === "string" && body.severity.trim() ? body.severity.trim() : undefined;
    const verifyCompletion = body.verifyCompletion === true;
    const completionProofUrl =
      body.completionProofUrl === null
        ? null
        : typeof body.completionProofUrl === "string"
          ? body.completionProofUrl.trim() || null
          : undefined;
    const rawEstimatedCost = body.estimatedCost;
    const rawApprovedBudget = body.approvedBudget;
    const canManageMaintenanceTickets = [
      "admin",
      "manager",
      "operationsManager",
      "hotelManager",
    ].includes(session.role);

    if (!canManageMaintenanceTickets) {
      if (
        status !== undefined ||
        assignedTo !== undefined ||
        severity !== undefined ||
        verifyCompletion ||
        completionProofUrl !== undefined ||
        rawEstimatedCost !== undefined ||
        rawApprovedBudget !== undefined
      ) {
        return NextResponse.json(
          {
            error:
              "Only Operations, Hotel, General Manager, or Admin can change maintenance ticket status, assignments, budgets, or verification.",
          },
          { status: 403 },
        );
      }
    }

    const txOutcome = await transaction(async (client) => {
      const existingRes = await client.query<{
        id: string;
        ticket_number: string;
        room_id: string | null;
        status: string;
        assigned_to: string | null;
        created_by: string | null;
        estimated_cost: string | null;
        approved_budget: string | null;
      }>(`SELECT * FROM public.maintenance_tickets WHERE id = $1::uuid FOR UPDATE`, [id]);
      const existing = existingRes.rows[0];
      if (!existing) {
        return { kind: "not_found" as const };
      }
      if (
        !canManageMaintenanceTickets &&
        existing.created_by !== session.id &&
        existing.assigned_to !== session.id
      ) {
        return {
          kind: "forbidden" as const,
          error: "You can only add follow-up notes on maintenance tickets you reported or are assigned to.",
        };
      }

      const expSummaryRes = await client.query<{
        active_count: string;
        submitted_count: string;
        committed_total: string;
        requester_ids: string[] | null;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE status NOT IN ('rejected', 'cancelled')) AS active_count,
           COUNT(*) FILTER (WHERE status = 'submitted') AS submitted_count,
           COALESCE(SUM(amount) FILTER (WHERE status NOT IN ('rejected', 'cancelled')), 0) AS committed_total,
           ARRAY_AGG(DISTINCT requested_by::text) FILTER (WHERE status NOT IN ('rejected', 'cancelled')) AS requester_ids
         FROM public.expenses
         WHERE maintenance_ticket_id = $1::uuid`,
        [id],
      );
      const expSummary = expSummaryRes.rows[0];
      const submittedExpenses = Number(expSummary?.submitted_count ?? 0);
      const activeExpenses = Number(expSummary?.active_count ?? 0);
      const requesterIds = expSummary?.requester_ids ?? [];

      // Prevent raising budget by Operations Manager once expenses already exist.
      const budgetChanged = rawEstimatedCost !== undefined || rawApprovedBudget !== undefined;
      if (budgetChanged && activeExpenses > 0 && session.role === "operationsManager") {
        return {
          kind: "forbidden" as const,
          error: "Only General Manager, Finance, or Admin can revise a ticket budget after repair expenses have been claimed.",
        };
      }

      // Independent verification guard: verifier cannot be the ticket assignee or expense requester.
      if (verifyCompletion) {
        if (requesterIds.includes(session.id) || (existing.assigned_to && existing.assigned_to === session.id)) {
          return {
            kind: "forbidden" as const,
            error: "Four-eyes control: the person who claimed repair expenses or executed the repair cannot independently verify completion.",
          };
        }
      }

      // Prevent resolving a ticket while unreviewed expense requests are still waiting on approval.
      if ((status === "resolved" || status === "completed") && submittedExpenses > 0) {
        return {
          kind: "conflict" as const,
          error: `Ticket ${existing.ticket_number} still has ${submittedExpenses} pending expense request(s). Have Finance/GM approve or reject them before resolving.`,
        };
      }

      let sql = `UPDATE maintenance_tickets SET updated_at = NOW()`;
      const values: (string | number | null)[] = [];

      if (status) {
        values.push(status);
        sql += `, status = $${values.length}`;

        if (status === "resolved" || status === "completed") {
          sql += `, completed_at = NOW()`;
        } else if (status === "open" || status === "in_progress") {
          sql += `, completed_at = NULL, verified_by = NULL, verified_at = NULL`;
        }
      }

      if (assignedTo !== undefined) {
        values.push(assignedTo);
        sql += `, assigned_to = $${values.length}`;
      }

      if (notes !== undefined) {
        values.push(notes);
        sql += `, notes = $${values.length}`;
      }

      if (severity) {
        values.push(severity);
        sql += `, severity = $${values.length}`;
      }

      if (rawEstimatedCost !== undefined) {
        const parsedEst = rawEstimatedCost === null || rawEstimatedCost === "" ? null : Number(rawEstimatedCost);
        if (parsedEst !== null && (!Number.isFinite(parsedEst) || parsedEst < 0)) {
          return { kind: "bad_request" as const, error: "Estimated cost must be a valid non-negative amount." };
        }
        values.push(parsedEst === null ? null : Number(parsedEst.toFixed(2)));
        sql += `, estimated_cost = $${values.length}`;
      }

      if (rawApprovedBudget !== undefined) {
        const parsedBudget = rawApprovedBudget === null || rawApprovedBudget === "" ? null : Number(rawApprovedBudget);
        if (parsedBudget !== null && (!Number.isFinite(parsedBudget) || parsedBudget < 0)) {
          return { kind: "bad_request" as const, error: "Approved budget must be a valid non-negative amount." };
        }
        values.push(parsedBudget === null ? null : Number(parsedBudget.toFixed(2)));
        sql += `, approved_budget = $${values.length}`;
      }

      if (completionProofUrl !== undefined) {
        values.push(completionProofUrl);
        sql += `, completion_proof_url = $${values.length}`;
      }

      if (verifyCompletion) {
        values.push(session.id);
        sql += `, verified_by = $${values.length}, verified_at = NOW()`;
      }

      values.push(id);
      sql += ` WHERE id = $${values.length}::uuid RETURNING *`;

      const result = await client.query(sql, values);
      const ticket = result.rows[0];

      if ((status === "resolved" || status === "completed") && ticket.room_id) {
        const remainingOpen = await client.query(
          `SELECT COUNT(*) AS count FROM maintenance_tickets
           WHERE room_id = $1::uuid AND id <> $2::uuid AND status NOT IN ('resolved', 'closed', 'completed')`,
          [ticket.room_id, id],
        );
        if (Number(remainingOpen.rows[0]?.count || 0) === 0) {
          await client.query(
            `UPDATE rooms SET status = 'available', updated_at = NOW() WHERE id = $1::uuid AND status = 'maintenance'`,
            [ticket.room_id],
          );
        }
      }

      await client.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          session.id,
          verifyCompletion ? "maintenance_ticket_verified" : "maintenance_ticket_updated",
          "maintenance_ticket",
          id,
          JSON.stringify({
            status,
            assignedTo,
            notesChanged: notes !== undefined,
            severity,
            verifyCompletion,
            budgetChanged,
            estimatedCost: ticket.estimated_cost ?? null,
            approvedBudget: ticket.approved_budget ?? null,
          }),
        ],
      );

      if (status || assignedTo !== undefined || verifyCompletion) {
        const notifDedupeKey = `maintenance_update:${id}:${status || "update"}:${verifyCompletion ? "verified" : Date.now()}`;
        await client.query(
          `INSERT INTO notifications (recipient_user_id, title, message, type, metadata)
           SELECT u.id, $1::varchar, $2::text, $3::varchar, $6::jsonb
           FROM users u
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
            verifyCompletion
              ? `Maintenance ticket ${ticket.ticket_number} verified`
              : `Maintenance ticket ${ticket.ticket_number} updated`,
            verifyCompletion
              ? `Physical repair completion verified by ${session.email}.`
              : `Status or assignment changed by ${session.email}.`,
            "maintenance",
            session.id,
            ticket.assigned_to || null,
            JSON.stringify({ dedupeKey: notifDedupeKey, ticketId: id }),
            notifDedupeKey,
          ],
        );
      }

      return { kind: "ok" as const, ticket };
    });

    if (txOutcome.kind === "not_found") {
      return NextResponse.json({ error: "Maintenance ticket not found" }, { status: 404 });
    }
    if (txOutcome.kind === "forbidden") {
      return NextResponse.json({ error: txOutcome.error }, { status: 403 });
    }
    if (txOutcome.kind === "conflict") {
      return NextResponse.json({ error: txOutcome.error }, { status: 409 });
    }
    if (txOutcome.kind === "bad_request") {
      return NextResponse.json({ error: txOutcome.error }, { status: 400 });
    }

    const updatedTicket = txOutcome.ticket;

    if (status === "resolved" || status === "completed") {
      const creditActor = updatedTicket.assigned_to || session.id;
      if (creditActor && session.role !== "admin") {
        const { recordWorkforcePerformanceEvent } = await import("@/lib/performance-service");
        await recordWorkforcePerformanceEvent({
          staffOrUserId: String(creditActor),
          sourceType: "maintenance_ticket_resolved",
          sourceId: String(updatedTicket.id || id),
          points: 2,
          verifiedBy: session.id,
          category: "Maintenance",
          reason: `Resolved maintenance ticket ${updatedTicket.ticket_number || id}`,
        }).catch(() => undefined);
      }
    }

    publishRealtime("maintenance.updated", String(id));
    if (status || assignedTo !== undefined || verifyCompletion) {
      publishRealtime("notifications.updated", String(id));
    }
    if (updatedTicket.room_id) {
      publishRealtime("rooms.updated", String(updatedTicket.room_id));
    }
    return NextResponse.json(updatedTicket);
  } catch (error) {
    console.error("Error updating maintenance ticket:", error);
    return NextResponse.json(
      { error: "Failed to update maintenance ticket" },
      { status: 500 },
    );
  }
}

// Delete a maintenance ticket
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    let authResult = await requirePermission("maintenance");
    if (authResult.error) {
      authResult = await requirePermission("operations");
      if (authResult.error) return authResult.error;
    }
    if (!["admin", "manager", "operationsManager"].includes(authResult.session.role)) {
      return NextResponse.json(
        { error: "Only Admin, General Manager, or Operations Manager can delete tickets" },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const expenseLinkCheck = await query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.expenses WHERE maintenance_ticket_id = $1::uuid`,
      [id],
    );
    if (Number(expenseLinkCheck.rows[0]?.cnt ?? 0) > 0) {
      return NextResponse.json(
        { error: "Cannot delete a maintenance ticket that has linked expense records." },
        { status: 409 },
      );
    }

    const result = await query(
      `DELETE FROM maintenance_tickets WHERE id = $1::uuid RETURNING id`,
      [id],
    );

    if (result.rows.length === 0) {
      return NextResponse.json(
        { error: "Maintenance ticket not found" },
        { status: 404 },
      );
    }

    publishRealtime("maintenance.updated", String(id));
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting maintenance ticket:", error);
    return NextResponse.json(
      { error: "Failed to delete maintenance ticket" },
      { status: 500 },
    );
  }
}
