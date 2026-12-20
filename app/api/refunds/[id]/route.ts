import { NextResponse } from "next/server";
import { transaction } from "@/lib/db";
import { getServerSettings } from "@/lib/server-settings";
import { requirePermission } from "@/lib/api-auth";
import { recordFinancialLedgerEntry } from "@/lib/financial-ledger";
import {
  completeEventRefundLedgerAndSync,
  extractLinkedEventRefundId,
} from "@/lib/event-refunds";

const VALID_STATUSES = ["pending", "approved", "rejected", "completed"] as const;

function isValidStatus(value: unknown): value is (typeof VALID_STATUSES)[number] {
  return typeof value === "string" && (VALID_STATUSES as readonly string[]).includes(value);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { error: authError } = await requirePermission("refunds");
    if (authError) return authError;

    const { id } = await params;
    const body = await request.json();
    const { status, approvedBy, notes, refundMethod, transactionId } = body;

    if (!id) {
      return NextResponse.json(
        { error: "Refund ID is required" },
        { status: 400 },
      );
    }

    if (!isValidStatus(status)) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    const settings = (await getServerSettings()).system.refunds;

    const updated = await transaction(async (client) => {
      const currentRes = await client.query(
        `SELECT * FROM refundrequests WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const current = currentRes.rows[0];

      if (!current) {
        return { notFound: true as const };
      }

      const currentStatus = String(current.status);

      if (status === "approved") {
        if (typeof approvedBy !== "string" || approvedBy.trim().length === 0) {
          return { error: "approvedBy is required" as const };
        }
        if (currentStatus === "approved") {
          return { row: current };
        }
        if (currentStatus !== "pending") {
          return { error: "Invalid status transition" as const };
        }

        const res = await client.query(
          `
            UPDATE refundrequests
            SET status = 'approved',
                approvedby = $1,
                approvedat = NOW(),
                additionalnotes = COALESCE(additionalnotes, '') || $2
            WHERE id = $3
            RETURNING *
          `,
          [approvedBy, typeof notes === "string" && notes ? `\nNote: ${notes}` : "", id],
        );

        const row = res.rows[0];
        const linkedEventRefundId = extractLinkedEventRefundId(row.transactionid);
        if (linkedEventRefundId) {
          await client.query(
            `UPDATE event_refund_requests
             SET status = 'approved',
                 approved_by = COALESCE(approved_by, (SELECT id FROM users WHERE name = $2::text OR email = $2::text OR id::text = $2::text LIMIT 1)),
                 approved_at = COALESCE(approved_at, NOW()),
                 updated_at = NOW()
             WHERE id = $1::uuid AND status = 'pending_finance_approval'`,
            [linkedEventRefundId, approvedBy],
          );
        }
        await client.query(
          `
            INSERT INTO refund_audit_logs (refund_id, action, actor, message, metadata, created_at)
            VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            row.id,
            "approved",
            approvedBy,
            "Refund approved",
            JSON.stringify({ from: currentStatus, to: "approved" }),
            nowIso,
          ],
        );
        return { row };
      }

      if (status === "rejected") {
        if (typeof approvedBy !== "string" || approvedBy.trim().length === 0) {
          return { error: "approvedBy is required" as const };
        }
        if (currentStatus === "rejected") {
          return { row: current };
        }
        if (currentStatus !== "pending" && currentStatus !== "approved") {
          return { error: "Invalid status transition" as const };
        }

        const res = await client.query(
          `
            UPDATE refundrequests
            SET status = 'rejected',
                approvedby = $1,
                approvedat = NOW(),
                additionalnotes = COALESCE(additionalnotes, '') || $2
            WHERE id = $3
            RETURNING *
          `,
          [
            approvedBy,
            typeof notes === "string" && notes ? `\nRejected: ${notes}` : "",
            id,
          ],
        );

        const row = res.rows[0];
        const linkedEventRefundId = extractLinkedEventRefundId(row.transactionid);
        if (linkedEventRefundId) {
          await client.query(
            `UPDATE event_refund_requests
             SET status = 'rejected',
                 rejection_reason = COALESCE(NULLIF($2, ''), rejection_reason, 'Rejected'),
                 approved_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1`,
            [linkedEventRefundId, typeof notes === "string" ? notes : ""],
          );
          const pendingAfter = await client.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM event_refund_requests WHERE event_id = $1 AND status IN ('pending_finance_approval', 'approved')`,
            [row.orderid],
          );
          if (Number(pendingAfter.rows[0]?.count ?? 0) === 0) {
            await client.query(
              `UPDATE events SET finance_status = CASE WHEN status = 'cancelled' THEN 'cancelled' ELSE 'posted' END, updated_at = NOW() WHERE id::text = $1 AND finance_status = 'refund_pending'`,
              [row.orderid],
            );
          }
        }
        await client.query(
          `
            INSERT INTO refund_audit_logs (refund_id, action, actor, message, metadata, created_at)
            VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            row.id,
            "rejected",
            approvedBy,
            "Refund rejected",
            JSON.stringify({ from: currentStatus, to: "rejected", reason: notes }),
            nowIso,
          ],
        );
        return { row };
      }

      if (status === "completed") {
        if (currentStatus === "completed") {
          return { row: current };
        }
        if (currentStatus !== "approved") {
          return { error: "Refund must be approved first" as const };
        }
        if (typeof refundMethod !== "string" || refundMethod.trim().length === 0) {
          return { error: "refundMethod is required" as const };
        }
        if (!settings.allowedPaymentMethods.includes(refundMethod)) {
          return { error: "Payment method not allowed for refunds" as const };
        }

        const targetTransactionId =
          (typeof transactionId === "string" && transactionId.trim().length > 0
            ? transactionId
            : typeof current.transactionid === "string"
              ? current.transactionid
              : null) || null;

        if (refundMethod !== "cash" && !targetTransactionId) {
          return { error: "transactionId is required for non-cash refunds" as const };
        }

        const res = await client.query(
          `
            UPDATE refundrequests
            SET status = 'completed',
                completedat = NOW(),
                refundmethod = $1,
                transactionid = COALESCE($2, transactionid)
            WHERE id = $3
            RETURNING *
          `,
          [refundMethod, targetTransactionId, id],
        );

        const row = res.rows[0];
        const linkedEventRefundId = extractLinkedEventRefundId(row.transactionid);
        const isEventOrder =
          Boolean(linkedEventRefundId) ||
          String(row.ordernumber ?? "").toUpperCase().startsWith("EVENT-");

        if (isEventOrder) {
          if (linkedEventRefundId) {
            await client.query(
              `UPDATE event_refund_requests
               SET status = 'completed',
                   approved_at = COALESCE(approved_at, NOW()),
                   updated_at = NOW()
               WHERE id = $1`,
              [linkedEventRefundId],
            );
          }
          await completeEventRefundLedgerAndSync(client, {
            eventId: String(row.orderid),
            refundKey: linkedEventRefundId
              ? `event-refund:${linkedEventRefundId}`
              : `refund:${row.id}`,
            amount: Number(row.refundamount),
            method: refundMethod,
            approvedBy: String(row.approvedby || approvedBy || "Finance"),
            reason: row.reason,
            eventRefundId: linkedEventRefundId,
            centralRefundId: String(row.id),
          });
        }

        const originalTransaction = targetTransactionId
          ? await client.query(`SELECT metadata FROM transaction_logs WHERE transaction_id = $1 LIMIT 1`, [targetTransactionId])
          : { rows: [] as Array<{ metadata?: Record<string, unknown> }> };
        const originalMetadata = originalTransaction.rows[0]?.metadata ?? {};
        const originalSource = isEventOrder
          ? "event_payment"
          : typeof originalMetadata.source === "string"
            ? originalMetadata.source
            : null;
        const originalDepartment = isEventOrder
          ? "event"
          : typeof originalMetadata.businessUnit === "string"
            ? originalMetadata.businessUnit
            : null;
        await client.query(
          `
            INSERT INTO transaction_logs (transaction_id, amount, currency, status, payment_method, customer_id, items, metadata, created_at)
            VALUES ($1, $2, 'GHS', 'refunded', $3, NULL, NULL, $4::jsonb, NOW())
            ON CONFLICT (transaction_id) DO NOTHING
          `,
          [
            `REFUND-${row.id}`,
            Number(row.refundamount),
            refundMethod,
            JSON.stringify({ source: 'refund', refundId: row.id, orderId: row.orderid, orderNumber: row.ordernumber, originalTransactionId: targetTransactionId, originalSource, originalDepartment, reason: row.reason }),
          ],
        );
        if (!isEventOrder) {
          await recordFinancialLedgerEntry(client, {
            eventKey: `refund:${row.id}`,
            amount: Number(row.refundamount),
            currency: "GHS",
            direction: "debit",
            status: "posted",
            source: originalSource || "pos-refund",
            paymentMethod: refundMethod,
            entityType: "order_refund",
            entityId: row.orderid || row.id,
            originalEntryId: targetTransactionId,
            journalType: "refund",
            metadata: {
              department: originalDepartment || "restaurant",
              departmentLabel: originalDepartment === "hotel" ? "Hotel" : "Restaurant",
              refundId: row.id,
              orderId: row.orderid,
              orderNumber: row.ordernumber,
              originalTransactionId: targetTransactionId,
              originalSource,
              reason: row.reason,
              approvedBy,
              performedBy: approvedBy ? { id: approvedBy, accountName: approvedBy } : undefined,
            },
            occurredAt: nowIso,
          });
        }
        await client.query(
          `
            INSERT INTO refund_audit_logs (refund_id, action, actor, message, metadata, created_at)
            VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            row.id,
            "completed",
            typeof approvedBy === "string" ? approvedBy : null,
            "Refund completed",
            JSON.stringify({
              from: currentStatus,
              to: "completed",
              refundMethod,
              transactionId: targetTransactionId,
            }),
            nowIso,
          ],
        );
        return { row };
      }

      return { error: "Invalid status" as const };
    });

    if ("notFound" in updated) {
      return NextResponse.json({ error: "Refund request not found" }, { status: 404 });
    }
    if ("error" in updated) {
      return NextResponse.json({ error: updated.error }, { status: 400 });
    }

    return NextResponse.json(updated.row);
  } catch (error) {
    if (error instanceof Error && error.message === "REFUND_EXCEEDS_POSTED_BALANCE") {
      return NextResponse.json(
        { error: "Refund amount exceeds remaining net paid cash for this event" },
        { status: 409 },
      );
    }
    console.error("Failed to update refund request:", error);
    return NextResponse.json(
      { error: "Failed to update refund request" },
      { status: 500 },
    );
  }
}
