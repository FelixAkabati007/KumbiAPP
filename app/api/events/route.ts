import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { canManageEvents } from "@/lib/roles";
import { query, transaction } from "@/lib/db";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { publishRealtime } from "@/lib/realtime";
import {
  createEventRefundRequest,
  voidEventBookingIfSecured,
} from "@/lib/event-refunds";
import { getEventNetPaidFromLedger } from "@/lib/financial-ledger";

export async function GET() {
  const { error } = await requirePermission("events");
  if (error) return error;

  const result = await query(`
    SELECT e.id, e.name, e.client_name, e.venue, e.starts_at, e.ends_at, e.guest_count, e.status, e.notes,
      e.receipt_id,
      e.finance_status,
      COALESCE(e.total_invoiced, 0) AS total_invoiced,
      COALESCE(e.total_paid, 0) AS total_paid,
      COALESCE(e.balance_due, 0) AS balance_due,
      e.secured_at,
      COALESCE((SELECT SUM(r.amount) FROM event_refund_requests r WHERE r.event_id = e.id AND r.status IN ('pending_finance_approval', 'approved')), 0) AS pending_refund_total,
      COALESCE((SELECT SUM(l.amount) FROM canonical_financial_ledger l WHERE l.entity_type = 'event' AND l.entity_id = e.id::text AND l.direction = 'debit' AND l.status = 'posted' AND l.source = 'event_refund'), 0) AS refunded_total,
      EXISTS (SELECT 1 FROM event_quotes q WHERE q.event_id = e.id AND q.status IN ('approved', 'accepted')) AS quote_approved,
      EXISTS (SELECT 1 FROM canonical_financial_ledger l WHERE l.entity_type = 'event' AND l.entity_id = e.id::text AND l.status = 'posted') AS finance_posted,
      COALESCE((SELECT SUM(CASE WHEN l.direction = 'credit' THEN l.amount ELSE -l.amount END) FROM canonical_financial_ledger l WHERE l.entity_type = 'event' AND l.entity_id = e.id::text AND l.status = 'posted' AND l.source IN ('event_payment', 'event_refund', 'event_payment_reversal')), 0) AS posted_balance,
      COALESCE((SELECT SUM(l.amount) FROM canonical_financial_ledger l WHERE l.entity_type = 'event' AND l.entity_id = e.id::text AND l.direction = 'credit' AND l.status = 'posted' AND l.source = 'event_payment'), 0) AS posted_paid,
      CASE WHEN COALESCE((SELECT SUM(CASE WHEN l.direction = 'credit' THEN l.amount ELSE -l.amount END) FROM canonical_financial_ledger l WHERE l.entity_type = 'event' AND l.entity_id = e.id::text AND l.status = 'posted' AND l.source IN ('event_payment', 'event_refund', 'event_payment_reversal')), 0) >= e.total_invoiced AND e.total_invoiced > 0 THEN 'paid' WHEN COALESCE((SELECT SUM(l.amount) FROM canonical_financial_ledger l WHERE l.entity_type = 'event' AND l.entity_id = e.id::text AND l.direction = 'credit' AND l.status = 'posted' AND l.source = 'event_payment'), 0) > 0 THEN 'partially_paid' ELSE 'unpaid' END AS payment_status
    FROM events e
    ORDER BY starts_at ASC
  `);

  return NextResponse.json({ events: result.rows });
}

export async function POST(request: Request) {
  const { session, error } = await requirePermission("events");
  if (error) return error;
  if (!canManageEvents(session.role)) {
    return NextResponse.json(
      { error: "Your role has read-only access to Event schedules." },
      { status: 403 },
    );
  }

  const body = await request.json();
  const name = String(body.name ?? "").trim();
  const clientName = String(body.clientName ?? "").trim();
  const venue = String(body.venue ?? "").trim();
  const startsAt = String(body.startsAt ?? "").trim();
  const endsAt = String(body.endsAt ?? "").trim() || null;
  const guestCount = Number(body.guestCount ?? 0);
  const notes = String(body.notes ?? "").trim() || null;
  const startDate = new Date(startsAt);
  const endDate = endsAt ? new Date(endsAt) : null;

  if (
    !name ||
    !clientName ||
    !venue ||
    !startsAt ||
    Number.isNaN(startDate.getTime()) ||
    (endDate && (Number.isNaN(endDate.getTime()) || endDate <= startDate)) ||
    !Number.isInteger(guestCount) ||
    guestCount < 0
  ) {
    return NextResponse.json(
      {
        error:
          "Event name, client, venue, valid start time, and a valid guest count are required; end time must be after start time",
      },
      { status: 400 },
    );
  }

  // Venue overlap protection for registered internal venues
  if (venue.toLowerCase() !== "external venue") {
    const effectiveEnd = endDate
      ? endDate.toISOString()
      : new Date(startDate.getTime() + 4 * 60 * 60 * 1000).toISOString();
    const conflictCheck = await query(
      `SELECT id, name, starts_at, ends_at
       FROM events
       WHERE LOWER(venue) = LOWER($1)
         AND status IN ('confirmed', 'in_progress')
         AND starts_at < $3::timestamptz
         AND COALESCE(ends_at, starts_at + interval '4 hours') > $2::timestamptz
       LIMIT 1`,
      [venue, startDate.toISOString(), effectiveEnd],
    );
    if (conflictCheck.rows[0]) {
      const conflict = conflictCheck.rows[0];
      return NextResponse.json(
        {
          error: `Venue "${venue}" is already booked for "${conflict.name}" during this time window.`,
        },
        { status: 409 },
      );
    }
  }

  const result = await query(
    `INSERT INTO events (name, client_name, venue, starts_at, ends_at, guest_count, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, name, client_name, venue, starts_at, ends_at, guest_count, status, notes`,
    [name, clientName, venue, startsAt, endsAt, guestCount, notes, session.id],
  );

  void publishRealtime("event_created", String(result.rows[0]?.id ?? "events"));

  return NextResponse.json({ event: result.rows[0] }, { status: 201 });
}

const allowedTransitions: Record<string, string[]> = {
  planning: ["confirmed", "cancelled"],
  confirmed: ["in_progress", "cancelled"],
  in_progress: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export async function PATCH(request: Request) {
  const { session, error } = await requirePermission("events");
  if (error) return error;
  if (!canManageEvents(session.role)) {
    return NextResponse.json(
      { error: "Your role cannot modify or cancel events." },
      { status: 403 },
    );
  }

  const body = await request.json();
  const eventId = String(body.eventId ?? "").trim();
  const nextStatus = String(body.status ?? "").trim();
  const cancellationReason = String(body.cancellationReason ?? body.reason ?? "").trim();
  const requestRefund = body.requestRefund === true;
  const requestedRefundAmount =
    body.refundAmount !== undefined && body.refundAmount !== null
      ? Number(body.refundAmount)
      : undefined;
  const refundMethod = String(body.refundMethod ?? "cash").trim() || "cash";

  if (
    !eventId ||
    !Object.prototype.hasOwnProperty.call(allowedTransitions, nextStatus)
  ) {
    return NextResponse.json(
      { error: "A valid event and status are required" },
      { status: 400 },
    );
  }

  const canonicalNow = await getCanonicalTransactionTimestamp();

  try {
    const txResult = await transaction(async (client) => {
      const current = await client.query<{
        id: string;
        status: string;
        starts_at: string;
        ends_at: string | null;
        total_invoiced: string | number | null;
        total_paid: string | number | null;
      }>(
        "SELECT id, status, starts_at, ends_at, total_invoiced, total_paid FROM events WHERE id = $1 FOR UPDATE",
        [eventId],
      );
      const event = current.rows[0];
      if (!event) return { notFound: true as const };

      if (!allowedTransitions[event.status]?.includes(nextStatus)) {
        return {
          error: `Cannot move an event from ${event.status} to ${nextStatus}`,
          statusCode: 409 as const,
        };
      }
      if (nextStatus === "completed" && event.ends_at && new Date(event.ends_at) > new Date(canonicalNow)) {
        return {
          error: "An event can only be completed after its scheduled end",
          statusCode: 400 as const,
        };
      }
      if (nextStatus === "in_progress" && new Date(event.starts_at) > new Date(canonicalNow)) {
        return {
          error: "An event cannot be in progress before its scheduled start",
          statusCode: 400 as const,
        };
      }

      const updated = await client.query(
        nextStatus === "cancelled"
          ? `UPDATE events
             SET status = $1,
                 balance_due = 0,
                 finance_status = CASE WHEN finance_status = 'posted' THEN 'cancelled' ELSE finance_status END,
                 updated_at = $3::timestamptz
             WHERE id = $2
             RETURNING id, name, client_name, venue, starts_at, ends_at, guest_count, status, notes, receipt_id, finance_status, total_invoiced, total_paid, balance_due`
          : "UPDATE events SET status = $1, updated_at = $3::timestamptz WHERE id = $2 RETURNING id, name, client_name, venue, starts_at, ends_at, guest_count, status, notes, receipt_id, finance_status, total_invoiced, total_paid, balance_due",
        [nextStatus, eventId, canonicalNow],
      );

      let createdRefund: Awaited<ReturnType<typeof createEventRefundRequest>> | null = null;
      if (nextStatus === "cancelled") {
        await voidEventBookingIfSecured(client, {
          eventId,
          totalInvoiced: Number(event.total_invoiced ?? 0),
          reason: cancellationReason || "Event cancelled",
          actorId: session.id,
        });

        const netPaid = await getEventNetPaidFromLedger(client, eventId);
        if (requestRefund && netPaid > 0.005) {
          const amountToRefund =
            requestedRefundAmount !== undefined && Number.isFinite(requestedRefundAmount)
              ? requestedRefundAmount
              : netPaid;
          createdRefund = await createEventRefundRequest(client, {
            eventId,
            amount: amountToRefund,
            reason: cancellationReason || "Event cancelled by client",
            method: refundMethod,
            actor: session,
            notes: `Cancelled via Event Workspace (paid GHS ${netPaid.toFixed(2)})`,
          });
        }
      }

      await client.query(
        `INSERT INTO hotel_activity_ledger (event_type, entity_type, entity_id, amount, currency, description, metadata, occurred_at, created_by)
         VALUES ('status_updated', 'event', $1, 0, 'GHS', $2, $3::jsonb, $5::timestamptz, $4)`,
        [
          eventId,
          nextStatus === "cancelled" && cancellationReason
            ? `Event cancelled (${cancellationReason})`
            : `Event status changed to ${nextStatus}`,
          JSON.stringify({
            from: event.status,
            to: nextStatus,
            cancellationReason: cancellationReason || null,
            refundRequested: Boolean(createdRefund),
            refundAmount: createdRefund ? Number(createdRefund.eventRefund.amount) : 0,
            source: "event_workspace",
          }),
          session.id,
          canonicalNow,
        ],
      );

      return {
        event: updated.rows[0],
        refund: createdRefund?.eventRefund ?? null,
        refundRequest: createdRefund?.refundRequest ?? null,
      };
    });

    if ("notFound" in txResult) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }
    if ("error" in txResult) {
      return NextResponse.json({ error: txResult.error }, { status: txResult.statusCode });
    }

    if (nextStatus === "completed") {
      const assignedRes = await query<{ staff_id: string }>(
        `SELECT staff_id::text FROM event_staff_assignments WHERE event_id = $1::uuid`,
        [eventId],
      ).catch(() => ({ rows: [] as Array<{ staff_id: string }> }));

      const { recordWorkforcePerformanceEvent } = await import("@/lib/performance-service");
      const targets =
        assignedRes.rows.length > 0
          ? assignedRes.rows.map((r) => ({ id: r.staff_id, srcId: `${eventId}:${r.staff_id}` }))
          : session.role !== "admin"
            ? [{ id: session.id, srcId: eventId }]
            : [];

      for (const target of targets) {
        await recordWorkforcePerformanceEvent({
          staffOrUserId: target.id,
          sourceType: "event_completed",
          sourceId: target.srcId,
          points: 2,
          verifiedBy: session.id,
          category: "Events Operations",
          reason: `Completed event ${txResult.event?.name || eventId}`,
        }).catch(() => undefined);
      }
    }

    return NextResponse.json({
      event: txResult.event,
      refund: txResult.refund,
      refundRequest: txResult.refundRequest,
      changedBy: session.id,
    });
  } catch (cause) {
    const msg = cause instanceof Error ? cause.message : "Unable to update event status";
    const status = msg === "REFUND_EXCEEDS_AVAILABLE_PAID" || msg === "INVALID_REFUND_AMOUNT" ? 409 : 500;
    const friendly =
      msg === "REFUND_EXCEEDS_AVAILABLE_PAID"
        ? "Requested refund exceeds the remaining net paid amount"
        : msg === "INVALID_REFUND_AMOUNT"
          ? "Enter a valid positive refund amount"
          : msg;
    return NextResponse.json({ error: friendly }, { status });
  }
}
