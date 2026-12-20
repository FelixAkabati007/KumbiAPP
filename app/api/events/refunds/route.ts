import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { query, transaction } from "@/lib/db";
import { createEventRefundRequest } from "@/lib/event-refunds";

export async function GET(request: Request) {
  const { error } = await requirePermission("events");
  if (error) return error;
  const eventId = new URL(request.url).searchParams.get("eventId");
  if (!eventId) {
    return NextResponse.json({ error: "eventId is required" }, { status: 400 });
  }
  const result = await query(
    `SELECT er.id, er.event_id, er.amount, er.reason, er.status, er.requested_by, er.approved_by,
            er.approved_at, er.rejection_reason, er.created_at, er.updated_at,
            rr.id AS central_refund_id, rr.status AS central_status, rr.paymentmethod AS payment_method, rr.refundmethod AS refund_method
     FROM event_refund_requests er
     LEFT JOIN refundrequests rr ON rr.transactionid = 'EVT-REF:' || er.id::text
     WHERE er.event_id = $1
     ORDER BY er.created_at DESC`,
    [eventId],
  );
  return NextResponse.json({ refunds: result.rows });
}

export async function POST(request: Request) {
  const { session, error } = await requirePermission("events");
  if (error) return error;
  const body = await request.json().catch(() => ({}));
  const eventId = String(body.eventId ?? "").trim();
  const amount = Number(body.amount);
  const reason = String(body.reason ?? "").trim();
  const method = String(body.method ?? "cash").trim() || "cash";

  if (!eventId || !Number.isFinite(amount) || amount <= 0 || !reason) {
    return NextResponse.json(
      { error: "Event, positive amount, and reason are required" },
      { status: 400 },
    );
  }

  try {
    const created = await transaction((client) =>
      createEventRefundRequest(client, {
        eventId,
        amount,
        reason,
        method,
        actor: session,
      }),
    );
    return NextResponse.json(
      {
        refund: created.eventRefund,
        centralRefund: created.refundRequest,
        netPaid: created.netPaid,
      },
      { status: 201 },
    );
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Unable to create refund request";
    if (message === "EVENT_NOT_FOUND") {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }
    if (message === "NO_PAID_BALANCE") {
      return NextResponse.json(
        { error: "This event has no paid balance available to refund" },
        { status: 409 },
      );
    }
    if (message === "REFUND_EXCEEDS_AVAILABLE_PAID") {
      return NextResponse.json(
        { error: "Refund request exceeds remaining net paid amount (including pending requests)" },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
