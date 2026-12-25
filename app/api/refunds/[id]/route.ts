import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { getServerSettings } from "@/lib/server-settings";
import { requirePermission } from "@/lib/api-auth";
import { canConfirmRefund } from "@/lib/roles";
import { isHotelRefundAllowedForRole } from "@/lib/refund-scope";
import { recordFinancialLedgerEntry } from "@/lib/financial-ledger";
import {
  completeEventRefundLedgerAndSync,
  extractLinkedEventRefundId,
} from "@/lib/event-refunds";
import {
  extractLinkedGymRefundId,
  reviewGymRefundByFinanceTx,
} from "@/lib/gym/service";

const VALID_STATUSES = ["pending", "approved", "rejected", "completed"] as const;

function isValidStatus(value: unknown): value is (typeof VALID_STATUSES)[number] {
  return typeof value === "string" && (VALID_STATUSES as readonly string[]).includes(value);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { error: authError } = await requirePermission("refunds");
    if (authError) return authError;

    const { id } = await params;
    if (!id) {
      return NextResponse.json({ error: "Refund ID is required" }, { status: 400 });
    }

    const [refundRes, logsRes] = await Promise.all([
      query(
        `SELECT
           id, orderid, ordernumber, customername, originalamount, refundamount,
           paymentmethod, reason, authorizedby, additionalnotes, status,
           requestedby, requestedat, approvedby, approvedat, completedat,
           refundmethod, transactionid
         FROM refundrequests
         WHERE id = $1
         LIMIT 1`,
        [id],
      ),
      query(
        `SELECT id, action, actor, message, metadata, created_at
         FROM refund_audit_logs
         WHERE refund_id = $1
         ORDER BY created_at DESC`,
        [id],
      ).catch(() => ({ rows: [] })),
    ]);

    if (!refundRes.rows[0]) {
      return NextResponse.json({ error: "Refund request not found" }, { status: 404 });
    }

    return NextResponse.json({
      refund: refundRes.rows[0],
      auditLogs: logsRes.rows,
    });
  } catch (error) {
    console.error("Failed to fetch refund details:", error);
    return NextResponse.json(
      { error: "Failed to fetch refund details" },
      { status: 500 },
    );
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { session, error: authError } = await requirePermission("refunds");
    if (authError) return authError;
    if (!canConfirmRefund(session.role)) {
      return NextResponse.json(
        {
          error:
            "Forbidden: only Admin, General Manager, Hotel Manager, or Restaurant Manager can confirm refunds.",
        },
        { status: 403 },
      );
    }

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
    // Always bind the persisted confirmation/rejection actor to the authenticated session.
    const confirmingActorName =
      session.name ||
      session.email ||
      (typeof approvedBy === "string" && approvedBy.trim()
        ? approvedBy.trim()
        : session.id) ||
      "Manager";

    const updated = await transaction(async (client) => {
      const currentRes = await client.query(
        `SELECT * FROM refundrequests WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const current = currentRes.rows[0];

      if (!current) {
        return { notFound: true as const };
      }

      if (
        !isHotelRefundAllowedForRole(session.role, {
          orderNumber: typeof current.ordernumber === "string" ? current.ordernumber : null,
          transactionId: typeof current.transactionid === "string" ? current.transactionid : null,
          additionalNotes: typeof current.additionalnotes === "string" ? current.additionalnotes : null,
        })
      ) {
        return { forbiddenDepartment: true as const };
      }

      const currentStatus = String(current.status);

      if (status === "approved") {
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
          [
            confirmingActorName,
            typeof notes === "string" && notes ? `\nNote: ${notes}` : "",
            id,
          ],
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
            [linkedEventRefundId, confirmingActorName],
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
            confirmingActorName,
            "Refund approved",
            JSON.stringify({ from: currentStatus, to: "approved" }),
            nowIso,
          ],
        );
        return { row };
      }

      if (status === "rejected") {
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
            confirmingActorName,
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
             WHERE id = $1::uuid`,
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

        const linkedGymRefundId = extractLinkedGymRefundId(row.transactionid);
        if (linkedGymRefundId) {
          await reviewGymRefundByFinanceTx(client, {
            refundId: linkedGymRefundId,
            action: "reject",
            rejectionReason: typeof notes === "string" ? notes : null,
            actor: session,
            skipCentralMirror: true,
          });
        }

        await client.query(
          `
            INSERT INTO refund_audit_logs (refund_id, action, actor, message, metadata, created_at)
            VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            row.id,
            "rejected",
            confirmingActorName,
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
            ? transactionId.trim()
            : typeof current.transactionid === "string" && current.transactionid.trim().length > 0
              ? current.transactionid.trim()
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
                transactionid = COALESCE($2, transactionid),
                approvedby = COALESCE(approvedby, $3)
            WHERE id = $4
            RETURNING *
          `,
          [refundMethod, targetTransactionId, confirmingActorName, id],
        );

        const row = res.rows[0];
        const linkedEventRefundId = extractLinkedEventRefundId(row.transactionid);
        const linkedGymRefundId = extractLinkedGymRefundId(row.transactionid);
        const isEventOrder =
          Boolean(linkedEventRefundId) ||
          String(row.ordernumber ?? "").toUpperCase().startsWith("EVENT-");
        const isGymOrder =
          Boolean(linkedGymRefundId) ||
          String(row.ordernumber ?? "").toUpperCase().startsWith("GYM-");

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
            approvedBy: String(row.approvedby || confirmingActorName),
            reason: row.reason,
            eventRefundId: linkedEventRefundId,
            centralRefundId: String(row.id),
          });
        } else if (linkedGymRefundId) {
          await reviewGymRefundByFinanceTx(client, {
            refundId: linkedGymRefundId,
            action: "approve",
            actor: session,
            skipCentralMirror: true,
          });
        }

        const lookupRef = targetTransactionId || String(row.ordernumber || "").trim();
        const originalTransaction = lookupRef
          ? await client
              .query(`SELECT items, metadata FROM transaction_logs WHERE transaction_id = $1 LIMIT 1`, [lookupRef])
              .catch(() => ({ rows: [] as Array<{ items?: unknown; metadata?: Record<string, unknown> }> }))
          : { rows: [] as Array<{ items?: unknown; metadata?: Record<string, unknown> }> };
        const originalCoreTxn = lookupRef
          ? await client
              .query(`SELECT metadata FROM transactions WHERE transaction_reference = $1 LIMIT 1`, [lookupRef])
              .catch(() => ({ rows: [] as Array<{ metadata?: Record<string, unknown> }> }))
          : { rows: [] as Array<{ metadata?: Record<string, unknown> }> };

        const originalMetadata = {
          ...(originalCoreTxn.rows[0]?.metadata ?? {}),
          ...(originalTransaction.rows[0]?.metadata ?? {}),
        } as Record<string, unknown>;
        const originalItems = originalTransaction.rows[0]?.items ?? originalMetadata.items ?? null;
        const notesText = String(row.additionalnotes ?? "");
        const orderNumUpper = String(row.ordernumber ?? "").toUpperCase();
        const folioSourceMatch = notesText.match(/\[FolioSource:([^\]]+)\]/i)?.[1]?.toLowerCase() ?? "";
        const reservationIdMatch =
          notesText.match(/\[Reservation:([^\]]+)\]/i)?.[1] ??
          (typeof originalMetadata.reservationId === "string" ? originalMetadata.reservationId : null);

        let originalSource = isEventOrder
          ? "event_payment"
          : isGymOrder
            ? "gym_refund"
            : typeof originalMetadata.source === "string"
              ? originalMetadata.source
              : null;
        let resolvedDepartment = isEventOrder
          ? "event"
          : isGymOrder
            ? "gym"
            : typeof originalMetadata.department === "string"
              ? originalMetadata.department.toLowerCase()
              : typeof originalMetadata.businessUnit === "string"
                ? originalMetadata.businessUnit.toLowerCase()
                : "";

        if (!isEventOrder && !linkedGymRefundId) {
          if (
            folioSourceMatch === "hotel_folio_restaurant" ||
            originalSource === "hotel-restaurant-paid-at-order" ||
            originalSource === "hotel-folio-restaurant" ||
            originalSource === "hotel-folio-instant-food"
          ) {
            resolvedDepartment = "restaurant";
            originalSource = originalSource || "hotel-folio-restaurant";
          } else if (
            folioSourceMatch === "hotel_folio" ||
            orderNumUpper.startsWith("HOTEL-") ||
            orderNumUpper.startsWith("RES-") ||
            orderNumUpper.startsWith("FOLIO-") ||
            ["hotel", "hotel-pre-check-in", "hotel-checkout", "hotel-folio-instant", "hotel-folio-charge"].includes(resolvedDepartment) ||
            ["hotel-pre-check-in", "hotel-checkout", "hotel-folio-instant", "hotel-folio-charge"].includes(String(originalSource || ""))
          ) {
            resolvedDepartment = "hotel";
            originalSource = folioSourceMatch === "hotel_folio" ? "hotel_folio_refund" : originalSource || "hotel_refund";
          } else if (orderNumUpper.startsWith("GYM-") || resolvedDepartment === "gym") {
            resolvedDepartment = "gym";
            originalSource = originalSource || "gym_refund";
          } else if (resolvedDepartment === "shared_event" || String(originalSource || "").startsWith("vip-authorization")) {
            resolvedDepartment = "shared_event";
            originalSource = originalSource || "shared_event_refund";
          } else if (orderNumUpper.startsWith("F0-") || resolvedDepartment === "shared" || resolvedDepartment === "corporate") {
            resolvedDepartment = "shared";
            originalSource = originalSource || "shared_refund";
          } else {
            resolvedDepartment = "restaurant";
            originalSource = originalSource || "pos-refund";
          }
        }

        const deptLabelMap: Record<string, string> = {
          hotel: "Hotel",
          restaurant: "Restaurant",
          event: "Event Organization",
          gym: "Gym & Fitness",
          shared_event: "Shared Event",
          shared: "Shared / Corporate",
        };

        await client.query(
          `
            INSERT INTO transaction_logs (transaction_id, amount, currency, status, payment_method, customer_id, items, metadata, created_at)
            VALUES ($1, $2, 'GHS', 'refunded', $3, NULL, $4::jsonb, $5::jsonb, NOW())
            ON CONFLICT (transaction_id) DO NOTHING
          `,
          [
            `REFUND-${row.id}`,
            Number(row.refundamount),
            refundMethod,
            originalItems ? JSON.stringify(originalItems) : null,
            JSON.stringify({
              source: "refund",
              refundId: row.id,
              orderId: row.orderid,
              orderNumber: row.ordernumber,
              originalTransactionId: targetTransactionId,
              originalSource,
              originalDepartment: resolvedDepartment,
              customerName: row.customername,
              description: originalMetadata.description ?? null,
              items: originalItems,
              reason: row.reason,
            }),
          ],
        );

        if (!isEventOrder && !linkedGymRefundId) {
          await recordFinancialLedgerEntry(client, {
            eventKey: `refund:${row.id}`,
            amount: Number(row.refundamount),
            currency: "GHS",
            direction: "debit",
            status: "posted",
            source: originalSource || "pos-refund",
            paymentMethod: refundMethod,
            entityType: folioSourceMatch === "hotel_folio" || resolvedDepartment === "hotel" ? "reservation" : "order_refund",
            entityId: (reservationIdMatch && folioSourceMatch === "hotel_folio") ? reservationIdMatch : (row.orderid || row.id),
            originalEntryId: targetTransactionId,
            journalType: "refund",
            metadata: {
              department: resolvedDepartment,
              departmentLabel: deptLabelMap[resolvedDepartment] || "Shared / Corporate",
              businessUnit: resolvedDepartment === "shared" ? "Corporate" : deptLabelMap[resolvedDepartment] || "Restaurant",
              refundId: row.id,
              orderId: row.orderid,
              orderNumber: row.ordernumber,
              customerName: row.customername,
              reservationId: reservationIdMatch,
              originalTransactionId: targetTransactionId,
              originalSource,
              description: originalMetadata.description ?? notesText.replace(/\[[^\]]+\]/g, "").trim(),
              items: originalItems,
              reason: row.reason,
              approvedBy: { id: session.id, accountName: confirmingActorName, role: session.role },
              performedBy: { id: session.id, accountName: confirmingActorName, role: session.role },
            },
            occurredAt: nowIso,
          });

          if (folioSourceMatch === "hotel_folio" && reservationIdMatch) {
            const refundAmt = Number(row.refundamount);
            await client.query(
              `UPDATE guest_folios
               SET paid_amount = GREATEST(0, COALESCE(paid_amount, 0) - $1),
                   total_charges = GREATEST(0, COALESCE(total_charges, 0) - $1),
                   balance = GREATEST(0, GREATEST(0, COALESCE(total_charges, 0) - $1) - GREATEST(0, COALESCE(paid_amount, 0) - $1)),
                   last_updated = NOW()
               WHERE reservation_id::text = $2::text`,
              [refundAmt, reservationIdMatch],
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
            "completed",
            confirmingActorName,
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
    if ("forbiddenDepartment" in updated) {
      return NextResponse.json(
        { error: "Forbidden: You can only confirm or reject refunds belonging to your department." },
        { status: 403 },
      );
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
