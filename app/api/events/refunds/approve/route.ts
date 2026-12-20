import { NextResponse } from "next/server";
import { requireFinanceAccess, requirePermission } from "@/lib/api-auth";
import { transaction } from "@/lib/db";
import { completeEventRefundLedgerAndSync } from "@/lib/event-refunds";

export async function PATCH(request: Request) {
  let auth = await requirePermission("refunds");
  if (auth.error) auth = await requireFinanceAccess();
  if (auth.error) return auth.error;
  const session = auth.session;

  const body = await request.json().catch(() => ({}));
  const id = String(body.id ?? "").trim();
  const decision = body.decision === "reject" ? "rejected" : "approved";
  const reason = String(body.rejectionReason ?? "").trim() || null;
  const method = ["cash", "card", "mobile"].includes(String(body.method ?? ""))
    ? String(body.method)
    : "cash";

  if (!id || (decision === "rejected" && !reason)) {
    return NextResponse.json(
      { error: "Refund id and rejection reason are required" },
      { status: 400 },
    );
  }

  try {
    const result = await transaction(async (client) => {
      const requestResult = await client.query<{
        id: string;
        event_id: string;
        amount: string;
        reason: string;
        status: string;
      }>(
        `SELECT id, event_id, amount, reason, status
         FROM event_refund_requests
         WHERE id = $1
         FOR UPDATE`,
        [id],
      );
      const refund = requestResult.rows[0];
      if (!refund || !["pending_finance_approval", "approved"].includes(refund.status)) {
        return null;
      }

      const nextStatus = decision === "approved" ? "completed" : "rejected";
      const updated = await client.query(
        `UPDATE event_refund_requests
         SET status = $2,
             approved_by = $3,
             approved_at = NOW(),
             rejection_reason = $4,
             updated_at = NOW()
         WHERE id = $1
         RETURNING id, event_id, amount, status, approved_at, rejection_reason`,
        [id, nextStatus, session.id, reason],
      );

      const actorLabel = session.name || session.email || session.id;
      const centralStatus = decision === "approved" ? "completed" : "rejected";
      await client.query(
        `UPDATE refundrequests
         SET status = $2,
             approvedby = COALESCE(approvedby, $3),
             approvedat = COALESCE(approvedat, NOW()),
             completedat = CASE WHEN $2 = 'completed' THEN NOW() ELSE completedat END,
             refundmethod = CASE WHEN $2 = 'completed' THEN $4 ELSE refundmethod END,
             additionalnotes = CASE
               WHEN $5::text IS NOT NULL AND $5::text <> '' THEN COALESCE(additionalnotes, '') || E'\n' || $5::text
               ELSE additionalnotes
             END
         WHERE transactionid = $1`,
        [`EVT-REF:${id}`, centralStatus, actorLabel, method, reason ? `${decision}: ${reason}` : null],
      );

      if (decision === "approved") {
        await completeEventRefundLedgerAndSync(client, {
          eventId: refund.event_id,
          refundKey: `event-refund:${id}`,
          amount: Number(refund.amount),
          method,
          approvedBy: actorLabel,
          reason: refund.reason,
          eventRefundId: id,
        });
      } else {
        const pendingAfter = await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM event_refund_requests
           WHERE event_id = $1 AND status IN ('pending_finance_approval', 'approved')`,
          [refund.event_id],
        );
        if (Number(pendingAfter.rows[0]?.count ?? 0) === 0) {
          await client.query(
            `UPDATE events
             SET finance_status = CASE WHEN status = 'cancelled' THEN 'cancelled' ELSE 'posted' END,
                 updated_at = NOW()
             WHERE id = $1 AND finance_status = 'refund_pending'`,
            [refund.event_id],
          );
        }
      }

      return updated.rows[0];
    });

    if (!result) {
      return NextResponse.json(
        { error: "Refund not found or already decided" },
        { status: 404 },
      );
    }
    return NextResponse.json({ refund: result });
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Unable to process refund decision";
    if (message === "REFUND_EXCEEDS_POSTED_BALANCE") {
      return NextResponse.json(
        { error: "Refund amount exceeds remaining net paid cash for this event" },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
