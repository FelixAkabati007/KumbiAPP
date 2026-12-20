import type { DatabaseClient } from "@/lib/db";
import {
  getEventNetPaidFromLedger,
  recordFinancialLedgerEntry,
} from "@/lib/financial-ledger";

export type EventRefundSessionActor = {
  id: string;
  name?: string | null;
  email?: string | null;
  role?: string | null;
};

export function extractLinkedEventRefundId(transactionId?: string | null): string | null {
  if (typeof transactionId !== "string") return null;
  const trimmed = transactionId.trim();
  if (!trimmed.startsWith("EVT-REF:")) return null;
  return trimmed.slice("EVT-REF:".length) || null;
}

export async function getEventRefundBudget(client: DatabaseClient, eventId: string) {
  const eventResult = await client.query<{
    id: string;
    name: string;
    client_name: string;
    status: string;
    total_invoiced: string | number | null;
    total_paid: string | number | null;
    receipt_id: string | null;
  }>(
    `SELECT id, name, client_name, status, total_invoiced, total_paid, receipt_id
     FROM events
     WHERE id = $1
     FOR UPDATE`,
    [eventId],
  );
  const event = eventResult.rows[0];
  if (!event) return null;

  const netPaid = await getEventNetPaidFromLedger(client, eventId);

  const pendingEventRes = await client.query<{ total: string }>(
    `SELECT COALESCE(SUM(amount), 0)::numeric AS total
     FROM event_refund_requests
     WHERE event_id = $1 AND status IN ('pending_finance_approval', 'approved')`,
    [eventId],
  );
  const pendingCentralRes = await client.query<{ total: string }>(
    `SELECT COALESCE(SUM(refundamount), 0)::numeric AS total
     FROM refundrequests
     WHERE orderid = $1
       AND status IN ('pending', 'approved')
       AND COALESCE(transactionid, '') NOT LIKE 'EVT-REF:%'`,
    [eventId],
  );

  const pendingTotal =
    Number(pendingEventRes.rows[0]?.total ?? 0) +
    Number(pendingCentralRes.rows[0]?.total ?? 0);
  const maxRefundable = Math.max(0, Math.round((netPaid - pendingTotal) * 100) / 100);

  return {
    event,
    netPaid,
    pendingTotal,
    maxRefundable,
  };
}

export async function createEventRefundRequest(
  client: DatabaseClient,
  {
    eventId,
    amount,
    reason,
    method = "cash",
    actor,
    notes,
  }: {
    eventId: string;
    amount: number;
    reason: string;
    method?: string;
    actor: EventRefundSessionActor;
    notes?: string | null;
  },
) {
  const budget = await getEventRefundBudget(client, eventId);
  if (!budget) throw new Error("EVENT_NOT_FOUND");
  if (budget.netPaid <= 0.005) throw new Error("NO_PAID_BALANCE");
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("INVALID_REFUND_AMOUNT");
  if (amount > budget.maxRefundable + 0.005) {
    throw new Error("REFUND_EXCEEDS_AVAILABLE_PAID");
  }

  const normalizedMethod = ["cash", "card", "mobile"].includes(method) ? method : "cash";
  const roundedAmount = Math.round(amount * 100) / 100;
  const actorLabel = actor.name || actor.email || actor.id;
  const orderNumber = `EVENT-${eventId.slice(0, 8).toUpperCase()}`;

  const eventRefundRes = await client.query<{
    id: string;
    event_id: string;
    amount: string;
    reason: string;
    status: string;
    created_at: string;
  }>(
    `INSERT INTO event_refund_requests (event_id, amount, reason, requested_by)
     VALUES ($1, $2, $3, $4)
     RETURNING id, event_id, amount, reason, status, created_at`,
    [eventId, roundedAmount.toFixed(2), reason, actor.id],
  );
  const eventRefund = eventRefundRes.rows[0];
  const linkKey = `EVT-REF:${eventRefund.id}`;

  const noteLines = [
    `Event: ${budget.event.name}`,
    `Event Status: ${budget.event.status}`,
    notes?.trim() || null,
  ]
    .filter(Boolean)
    .join(" · ");

  const centralRes = await client.query<{ id: string; status: string }>(
    `INSERT INTO refundrequests (
       orderid, ordernumber, customername, originalamount, refundamount,
       paymentmethod, reason, authorizedby, additionalnotes, status,
       requestedby, requestedat, transactionid
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10, NOW(), $11)
     RETURNING id, status`,
    [
      eventId,
      orderNumber,
      budget.event.client_name,
      budget.netPaid.toFixed(2),
      roundedAmount.toFixed(2),
      normalizedMethod,
      reason,
      actorLabel,
      noteLines,
      actorLabel,
      linkKey,
    ],
  );
  const centralRefund = centralRes.rows[0];

  await client.query(
    `INSERT INTO refund_audit_logs (refund_id, action, actor, message, metadata, created_at)
     VALUES ($1, 'requested', $2, $3, $4, NOW())`,
    [
      centralRefund.id,
      actorLabel,
      "Event refund requested",
      JSON.stringify({
        source: "event",
        eventId,
        orderNumber,
        eventRefundId: eventRefund.id,
        paymentMethod: normalizedMethod,
        originalAmount: budget.netPaid,
        refundAmount: roundedAmount,
      }),
    ],
  );

  await client.query(
    `UPDATE events
     SET finance_status = 'refund_pending',
         updated_at = NOW()
     WHERE id = $1`,
    [eventId],
  );

  await client.query(
    `INSERT INTO hotel_activity_ledger
       (event_type, entity_type, entity_id, amount, currency, description, metadata, occurred_at, created_by)
     VALUES ('refund_requested', 'event', $1, $2, 'GHS', $3, $4::jsonb, NOW(), $5)`,
    [
      eventId,
      roundedAmount,
      `Refund of GHS ${roundedAmount.toFixed(2)} requested (${reason})`,
      JSON.stringify({
        source: "event_refund_request",
        eventRefundId: eventRefund.id,
        refundRequestId: centralRefund.id,
        method: normalizedMethod,
        requestedBy: actor.id,
      }),
      actor.id,
    ],
  );

  return {
    eventRefund,
    refundRequest: centralRefund,
    netPaid: budget.netPaid,
  };
}

export async function voidEventBookingIfSecured(
  client: DatabaseClient,
  {
    eventId,
    totalInvoiced,
    reason,
    actorId,
  }: {
    eventId: string;
    totalInvoiced: number;
    reason?: string | null;
    actorId: string;
  },
) {
  if (!Number.isFinite(totalInvoiced) || totalInvoiced <= 0) return;

  const existingBooking = await client.query<{ id: string }>(
    `SELECT id
     FROM canonical_financial_ledger
     WHERE entity_type = 'event'
       AND entity_id = $1
       AND source = 'event_booking'
       AND status = 'posted'
     LIMIT 1`,
    [eventId],
  );
  if (!existingBooking.rows[0]) return;

  await recordFinancialLedgerEntry(client, {
    eventKey: `event-booking-void:${eventId}`,
    amount: totalInvoiced,
    currency: "GHS",
    direction: "debit",
    status: "posted",
    source: "event_booking_void",
    journalType: "adjustment",
    entityType: "event",
    entityId: eventId,
    originalEntryId: existingBooking.rows[0].id,
    metadata: {
      eventId,
      reason: reason || "Event cancelled",
      cancelledBy: actorId,
      department: "Event Organization",
      businessUnit: "Event Organization",
    },
  });
}

export async function completeEventRefundLedgerAndSync(
  client: DatabaseClient,
  {
    eventId,
    refundKey,
    amount,
    method,
    approvedBy,
    reason,
    eventRefundId,
    centralRefundId,
  }: {
    eventId: string;
    refundKey: string;
    amount: number;
    method: string;
    approvedBy: string;
    reason?: string | null;
    eventRefundId?: string | null;
    centralRefundId?: string | null;
  },
) {
  const netPaidBefore = await getEventNetPaidFromLedger(client, eventId);
  if (amount > netPaidBefore + 0.005) {
    throw new Error("REFUND_EXCEEDS_POSTED_BALANCE");
  }

  await recordFinancialLedgerEntry(client, {
    eventKey: refundKey,
    amount,
    currency: "GHS",
    direction: "debit",
    status: "posted",
    source: "event_refund",
    journalType: "refund",
    paymentMethod: method,
    entityType: "event",
    entityId: eventId,
    metadata: {
      department: "Event Organization",
      departmentLabel: "Event Organization",
      businessUnit: "Event Organization",
      eventId,
      orderNumber: `EVENT-${eventId.slice(0, 8).toUpperCase()}`,
      refundRequestId: eventRefundId ?? centralRefundId ?? null,
      centralRefundId: centralRefundId ?? null,
      approvedBy,
      reason: reason || "Event refund",
    },
  });

  const netPaidAfter = await getEventNetPaidFromLedger(client, eventId);

  const pendingAfterRes = await client.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM event_refund_requests
     WHERE event_id = $1 AND status IN ('pending_finance_approval', 'approved')`,
    [eventId],
  );
  const hasPending = Number(pendingAfterRes.rows[0]?.count ?? 0) > 0;

  await client.query(
    `UPDATE events
     SET total_paid = $1,
         balance_due = CASE WHEN status = 'cancelled' THEN 0 ELSE GREATEST(total_invoiced - $1, 0) END,
         finance_status = CASE
           WHEN $2 THEN 'refund_pending'
           WHEN status = 'cancelled' AND $1 <= 0.005 THEN 'refunded'
           WHEN status = 'cancelled' THEN 'partially_refunded'
           ELSE finance_status
         END,
         updated_at = NOW()
     WHERE id = $3`,
    [netPaidAfter, hasPending, eventId],
  );

  await client.query(
    `INSERT INTO hotel_activity_ledger
       (event_type, entity_type, entity_id, amount, currency, description, metadata, occurred_at)
     VALUES ('refund_completed', 'event', $1, $2, 'GHS', $3, $4::jsonb, NOW())`,
    [
      eventId,
      amount,
      `Event refund of GHS ${amount.toFixed(2)} completed via ${method}`,
      JSON.stringify({
        source: "event_refund",
        method,
        approvedBy,
        reason: reason || null,
        eventRefundId: eventRefundId ?? null,
        centralRefundId: centralRefundId ?? null,
      }),
    ],
  );

  return { netPaidAfter };
}
