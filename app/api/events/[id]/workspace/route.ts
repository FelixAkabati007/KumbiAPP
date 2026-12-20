import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requirePermission("events");
  if (error) return error;
  const { id } = await params;
  const [eventResult, receipts, payments, ledger, activity, tasks, refundRequestsRes] =
    await Promise.all([
      query(
        `SELECT e.status, e.finance_status, e.receipt_id, e.total_invoiced, e.total_paid, e.balance_due, EXISTS (SELECT 1 FROM event_quotes q WHERE q.event_id = e.id AND q.status IN ('approved', 'accepted')) AS quote_approved FROM events e WHERE e.id = $1`,
        [id],
      ),
      query(
        `SELECT r.id, r.order_number, r.receipt_type, r.snapshot, r.created_at, r.order_id, r.reservation_id FROM hotel_receipts r INNER JOIN events e ON e.receipt_id = r.id WHERE e.id = $1 ORDER BY r.created_at DESC`,
        [id],
      ),
      query(
        `SELECT id::text, provider_reference AS transaction_id, amount, currency, status, method AS payment_method, jsonb_build_object('eventId', event_id, 'idempotencyKey', idempotency_key, 'providerReference', provider_reference) AS metadata, recorded_at AS created_at, 'event_payments'::text AS source FROM event_payments WHERE event_id = $1 ORDER BY recorded_at DESC LIMIT 100`,
        [id],
      ),
      query(
        `SELECT id, event_key, amount, direction, currency, status, source, occurred_at, payment_method, entity_type, entity_id, metadata FROM canonical_financial_ledger WHERE entity_type = 'event' AND entity_id::text = $1 ORDER BY occurred_at DESC LIMIT 100`,
        [id],
      ),
      query(
        `SELECT id, event_type, entity_type, description, metadata, occurred_at, created_by FROM hotel_activity_ledger WHERE entity_id::text = $1 ORDER BY occurred_at DESC LIMIT 100`,
        [id],
      ),
      query(
        `SELECT id, event_type, description, metadata, occurred_at, created_by FROM hotel_activity_ledger WHERE entity_type = 'event_task' AND entity_id::text = $1 ORDER BY occurred_at ASC LIMIT 100`,
        [id],
      ),
      query(
        `SELECT er.id, er.event_id, er.amount, er.reason, er.status, er.rejection_reason, er.created_at, er.approved_at,
                rr.id AS central_refund_id, rr.status AS central_status, rr.paymentmethod AS payment_method, rr.refundmethod AS refund_method
         FROM event_refund_requests er
         LEFT JOIN refundrequests rr ON rr.transactionid = 'EVT-REF:' || er.id::text
         WHERE er.event_id = $1
         ORDER BY er.created_at DESC`,
        [id],
      ).catch(() => ({ rows: [] })),
    ]);
  const eventPayments: Array<{
    id: string;
    transaction_id?: string | null;
    amount: number;
    currency: string;
    status: string;
    payment_method?: string | null;
    metadata?: Record<string, unknown> | null;
    created_at: string;
    source: "event_payments";
  }> = (payments.rows as Array<Record<string, unknown>>).map((payment) => ({
    id: String(payment.id),
    transaction_id:
      payment.transaction_id == null ? null : String(payment.transaction_id),
    amount: Number(payment.amount ?? 0),
    currency: String(payment.currency ?? "GHS"),
    status: String(payment.status ?? "unknown"),
    payment_method:
      payment.payment_method == null ? null : String(payment.payment_method),
    metadata: (payment.metadata as Record<string, unknown> | null) ?? null,
    created_at: String(payment.created_at),
    source: "event_payments",
  }));
  const uniquePayments = eventPayments;
  const event = eventResult.rows[0] ?? {};
  const invoiced = Number(
    event.total_invoiced ??
      receipts.rows.reduce((sum: number, receipt) => {
        const snapshot =
          receipt.snapshot && typeof receipt.snapshot === "object"
            ? (receipt.snapshot as Record<string, unknown>)
            : {};
        return sum + Number(snapshot.total ?? 0);
      }, 0),
  );
  const paid = Number(
    event.total_paid ??
      eventPayments
        .filter((payment) =>
          ["completed", "succeeded", "paid", "posted", "success"].includes(
            payment.status.toLowerCase(),
          ),
        )
        .reduce((sum, payment) => sum + payment.amount, 0),
  );
  const ledgerPostedTotal = ledger.rows
    .filter(
      (entry) =>
        entry.status === "posted" &&
        ["event_payment", "event_refund", "event_payment_reversal"].includes(
          String(entry.source),
        ),
    )
    .reduce(
      (sum: number, entry) =>
        sum +
        (entry.direction === "credit"
          ? Number(entry.amount ?? 0)
          : -Number(entry.amount ?? 0)),
      0,
    );
  const ledgerBookingTotal = ledger.rows
    .filter(
      (entry) =>
        entry.status === "posted" &&
        entry.direction === "credit" &&
        String(entry.source) === "event_booking",
    )
    .reduce((sum: number, entry) => sum + Number(entry.amount ?? 0), 0);
  const receipt = receipts.rows[0];
  const receiptSnapshot =
    receipt?.snapshot && typeof receipt.snapshot === "object"
      ? (receipt.snapshot as Record<string, unknown>)
      : {};
  const refundedTotal = ledger.rows
    .filter(
      (entry) =>
        entry.status === "posted" &&
        entry.direction === "debit" &&
        String(entry.source) === "event_refund",
    )
    .reduce((sum: number, entry) => sum + Number(entry.amount ?? 0), 0);
  const transactionPaid = eventPayments
    .filter((payment) =>
      ["completed", "succeeded", "paid", "posted", "success"].includes(
        payment.status.toLowerCase(),
      ),
    )
    .reduce((sum, payment) => sum + payment.amount, 0);
  const netCashFromTransactions = Math.max(0, transactionPaid - refundedTotal);
  const paidTotal =
    eventPayments.length > 0 ? netCashFromTransactions : Number(event.total_paid ?? 0);
  const isCancelled = String(event.status ?? "") === "cancelled";
  const balanceDue = isCancelled
    ? 0
    : Math.max(
        0,
        Number(event.balance_due ?? invoiced - paidTotal),
      );
  const receiptTotal = Number(receiptSnapshot.total ?? 0);
  const hasInvoice = invoiced > 0 || receiptTotal > 0;
  const financeException =
    receipt && Math.abs((receiptTotal || invoiced) - invoiced) > 0.01
      ? "Receipt total does not match the event invoice total"
      : paidTotal > invoiced + 0.01
        ? "Paid amount exceeds the invoice total"
        : null;
  const financeStatus = financeException
    ? "exception"
    : !hasInvoice
      ? "not_invoiced"
      : balanceDue <= 0.01
        ? "paid"
        : paidTotal > 0
          ? "partially_paid"
          : "invoice_posted";
  const successfulStatuses = new Set([
    "paid",
    "completed",
    "succeeded",
    "success",
  ]);
  const pendingStatuses = new Set(["pending", "processing", "authorized"]);
  const failedStatuses = new Set([
    "failed",
    "declined",
    "error",
    "cancelled",
    "canceled",
    "voided",
  ]);
  const successfulPayments = eventPayments.filter(
    (payment) =>
      successfulStatuses.has(payment.status.toLowerCase()) ||
      payment.status.toLowerCase() === "posted",
  );
  const paidFromPayments = successfulPayments.reduce(
    (sum, payment) => sum + payment.amount,
    0,
  );
  const paymentPaidTotal =
    eventPayments.length > 0
      ? Math.max(0, paidFromPayments - refundedTotal)
      : Number(event.total_paid ?? 0);
  const paymentException =
    paymentPaidTotal > invoiced + 0.01
      ? "Paid payments exceed the invoice total"
      : event.total_paid != null &&
          Math.abs(Number(event.total_paid) - paymentPaidTotal) > 0.01 &&
          eventPayments.length > 0
        ? "Event paid total differs from matched payments"
        : null;
  const paymentsSummary = {
    invoiceTotal: invoiced || receiptTotal,
    paidTotal: paymentPaidTotal,
    grossPaidTotal: paidFromPayments,
    refundedTotal,
    pendingRefundTotal: refundRequestsRes.rows
      .filter((r) => ["pending_finance_approval", "approved"].includes(String(r.status)))
      .reduce((sum: number, r) => sum + Number(r.amount ?? 0), 0),
    balanceDue: isCancelled
      ? 0
      : Math.max(
          0,
          Number(event.balance_due ?? invoiced - paymentPaidTotal),
        ),
    status: paymentException
      ? "exception"
      : isCancelled && refundedTotal > 0 && paymentPaidTotal <= 0.01
        ? "refunded"
        : isCancelled
          ? "cancelled"
          : !hasInvoice
            ? "not_invoiced"
            : paymentPaidTotal >= invoiced - 0.01
              ? "paid"
              : paymentPaidTotal > 0
                ? "partially_paid"
                : "awaiting_payment",
    transactionCount: eventPayments.length,
    successfulTransactionCount: successfulPayments.length,
    pendingTransactionCount: eventPayments.filter((payment) =>
      pendingStatuses.has(String(payment.status).toLowerCase()),
    ).length,
    failedTransactionCount: eventPayments.filter((payment) =>
      failedStatuses.has(String(payment.status).toLowerCase()),
    ).length,
    receiptId: event.receipt_id ?? receipt?.id ?? null,
    lastPaymentAt: successfulPayments[0]?.created_at ?? null,
    reconciliation: paymentException
      ? "unmatched"
      : hasInvoice
        ? "matched"
        : "not_applicable",
    exception: paymentException,
  };
  const finance = {
    invoiceTotal: invoiced || receiptTotal,
    subtotal:
      receiptSnapshot.subtotal == null
        ? null
        : Number(receiptSnapshot.subtotal),
    tax: receiptSnapshot.tax == null ? null : Number(receiptSnapshot.tax),
    paidTotal,
    balanceDue,
    ledgerPostedTotal,
    transactionCount: eventPayments.length,
    receiptId: event.receipt_id ?? receipt?.id ?? null,
    status: financeStatus,
    reconciliation: financeException
      ? "unmatched"
      : !hasInvoice
        ? "not_applicable"
        : Math.abs(ledgerPostedTotal - paidTotal) <= 0.01 &&
            (ledgerBookingTotal <= 0 ||
              Math.abs(ledgerBookingTotal - (invoiced || receiptTotal)) <= 0.01)
          ? "matched"
          : "unmatched",
    lastUpdatedAt: receipt?.created_at ?? ledger.rows[0]?.occurred_at ?? null,
    exception: financeException,
  };
  const openTasks = tasks.rows.filter((task) => {
    const metadata =
      task.metadata && typeof task.metadata === "object"
        ? (task.metadata as Record<string, unknown>)
        : {};
    return !["completed", "done", "closed"].includes(
      String(metadata.status ?? "open"),
    );
  }).length;
  const completedTasks = tasks.rows.length - openTasks;
  const summary = {
    paymentsSummary,
    finance,
    booking: {
      quoteStatus: event.quote_approved ? "approved" : "pending",
      secured: Boolean(event.receipt_id),
      status: event.receipt_id ? "complete" : "action_required",
      detail: event.receipt_id
        ? "Receipt created and booking secured"
        : "Quote approval and secure booking required",
      action: event.receipt_id ? null : "Secure booking",
    },
    collections: {
      invoiced,
      paid,
      balanceDue,
      transactionCount: eventPayments.length,
      status: balanceDue > 0 ? "awaiting_payment" : "complete",
      detail: `GHS ${paid.toFixed(2)} paid · GHS ${balanceDue.toFixed(2)} due`,
      action: balanceDue > 0 ? "Review or record payment" : null,
    },
    delivery: {
      openTasks,
      completedTasks,
      status: openTasks > 0 ? "in_progress" : "action_required",
      detail: `${openTasks} open · ${completedTasks} completed tasks`,
      action: openTasks > 0 ? "Complete open tasks" : "Add operational task",
    },
    records: {
      documentsAvailable: event.receipt_id ? 3 : 2,
      activityCount: activity.rows.length,
      lastActivityAt: activity.rows[0]?.occurred_at ?? null,
      status: event.receipt_id ? "complete" : "neutral",
      detail: `${event.receipt_id ? 3 : 2} documents · ${activity.rows.length} activity events`,
      action: null,
    },
    refreshedAt: new Date().toISOString(),
  };
  return NextResponse.json({
    ...summary,
    receipts: receipts.rows,
    payments: uniquePayments,
    ledger: ledger.rows,
    activity: activity.rows,
    tasks: tasks.rows,
    refunds: refundRequestsRes.rows,
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { session, error } = await requirePermission("events");
  if (error) return error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const taskId = String(body.taskId ?? "").trim();
  if (!taskId || !["completed", "open"].includes(String(body.status ?? ""))) {
    return NextResponse.json(
      { error: "taskId and a valid task status are required" },
      { status: 400 },
    );
  }
  const result = await query(
    `UPDATE hotel_activity_ledger
     SET metadata = metadata || jsonb_build_object(
       'status', $1,
       'completedAt', CASE WHEN $1 = 'completed' THEN now() ELSE NULL END,
       'completedBy', CASE WHEN $1 = 'completed' THEN $2 ELSE NULL END
     )
     WHERE id::text = $3 AND entity_type = 'event_task' AND entity_id::text = $4
     RETURNING id, description, metadata, occurred_at`,
    [String(body.status), session.id, taskId, id],
  );
  if (!result.rowCount)
    return NextResponse.json(
      { error: "Operational task not found" },
      { status: 404 },
    );
  return NextResponse.json({ task: result.rows[0] });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requirePermission("events");
  if (error) return error;
  const { id } = await params;
  const body = await request.json();
  if (!body.description)
    return NextResponse.json(
      { error: "description is required" },
      { status: 400 },
    );
  const entityType = body.status === "task" ? "event_task" : "event";
  const result = await query(
    `INSERT INTO hotel_activity_ledger (event_type, entity_type, entity_id, amount, currency, description, metadata, occurred_at) VALUES ($1,$2,$3,0,'GHS',$4,$5::jsonb,now()) RETURNING id`,
    [
      body.status === "task"
        ? "task_created"
        : (body.eventType ?? "event_activity"),
      entityType,
      id,
      body.description,
      JSON.stringify({
        status: body.status ?? "open",
        source: "event_workspace",
        receiptId: body.receiptId ?? null,
      }),
    ],
  );
  return NextResponse.json({ success: true, id: result.rows[0]?.id });
}

export const dynamic = "force-dynamic";
export const revalidate = 0;
