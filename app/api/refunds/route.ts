import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { getServerSettings } from "@/lib/server-settings";
import { requirePermission } from "@/lib/api-auth";
import { evaluateHotelRefund } from "@/lib/hotel-refund-policy";

const VALID_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "completed",
] as const;

function isValidStatus(
  value: unknown,
): value is (typeof VALID_STATUSES)[number] {
  return (
    typeof value === "string" &&
    (VALID_STATUSES as readonly string[]).includes(value)
  );
}

export async function GET(request: Request) {
  try {
    const { error } = await requirePermission("refunds");
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id")?.trim() || undefined;
    const orderId = searchParams.get("orderId")?.trim() || undefined;
    const statusParam = searchParams.get("status")?.trim() || undefined;
    const limitParam = searchParams.get("limit")?.trim() || undefined;
    const offsetParam = searchParams.get("offset")?.trim() || undefined;
    const search = searchParams.get("search")?.trim() || undefined;
    const startDate = searchParams.get("startDate")?.trim() || undefined;
    const endDate = searchParams.get("endDate")?.trim() || undefined;

    const limit = Math.min(Math.max(Number(limitParam || "200"), 1), 500);
    const offset = Math.max(Number(offsetParam || "0"), 0);

    if (statusParam && !isValidStatus(statusParam)) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }

    const whereParts: string[] = [];
    const params: (string | number)[] = [];

    if (id) {
      params.push(id);
      whereParts.push(`id = $${params.length}`);
    }

    if (orderId) {
      params.push(orderId);
      whereParts.push(`orderid = $${params.length}`);
    }

    if (statusParam) {
      params.push(statusParam);
      whereParts.push(`status = $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      whereParts.push(
        `(ordernumber ILIKE $${params.length} OR customername ILIKE $${params.length})`,
      );
    }

    if (startDate) {
      params.push(startDate);
      whereParts.push(`requestedat >= $${params.length}`);
    }

    if (endDate) {
      params.push(endDate);
      whereParts.push(`requestedat <= $${params.length}`);
    }

    params.push(limit);
    const limitIndex = params.length;
    params.push(offset);
    const offsetIndex = params.length;

    const whereSql =
      whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";

    const result = await query(
      `
        SELECT
          id,
          orderid,
          ordernumber,
          customername,
          originalamount,
          refundamount,
          paymentmethod,
          reason,
          authorizedby,
          additionalnotes,
          status,
          requestedby,
          requestedat,
          approvedby,
          approvedat,
          completedat,
          refundmethod,
          transactionid
        FROM refundrequests
        ${whereSql}
        ORDER BY requestedat DESC
        LIMIT $${limitIndex} OFFSET $${offsetIndex}
      `,
      params,
    );

    return NextResponse.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch refunds:", error);
    return NextResponse.json(
      { error: "Failed to fetch refunds" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const { session, error } = await requirePermission("refunds");
    if (error) return error;

    const body = await request.json();
    const {
      orderId,
      orderNumber,
      customerName,
      originalAmount,
      refundAmount,
      paymentMethod,
      reason,
      authorizedBy,
      additionalNotes,
      requestedBy,
      transactionId,
      source,
      reservationId,
    } = body as Record<string, unknown>;

    const fullSettings = await getServerSettings();

    if (source === "hotel_folio" || source === "hotel_folio_restaurant") {
      const targetReservationId = typeof reservationId === "string" ? reservationId : String(orderId ?? "");
      const folioCheck = await query<{ id: string; paid_amount: string | number }>(
        `SELECT r.id, COALESCE(gf.paid_amount, 0) AS paid_amount
         FROM reservations r
         LEFT JOIN guest_folios gf ON gf.reservation_id = r.id
         WHERE r.id::text = $1
         LIMIT 1`,
        [targetReservationId],
      );
      if (!folioCheck.rows[0]) {
        return NextResponse.json({ error: "Hotel folio reservation not found" }, { status: 404 });
      }
      if (source === "hotel_folio" && Number(folioCheck.rows[0].paid_amount ?? 0) + 0.005 < Number(refundAmount)) {
        return NextResponse.json(
          { error: "Refund amount cannot exceed paid folio balance" },
          { status: 409 },
        );
      }
    } else if (source === "hotel" || typeof reservationId === "string") {
      const reservationResult = await query<{
        status: string;
        paid_amount: string | number;
        check_in_date: string;
      }>(
        `SELECT status, paid_amount, check_in_date FROM reservations WHERE id = $1 LIMIT 1`,
        [typeof reservationId === "string" ? reservationId : orderId],
      );
      const reservation = reservationResult.rows[0];
      if (!reservation) {
        return NextResponse.json({ error: "Hotel reservation not found" }, { status: 404 });
      }
      const decision = evaluateHotelRefund({
        status: reservation.status,
        paidAmount: Number(reservation.paid_amount),
        checkInDate: reservation.check_in_date,
        cancellationWindowMinutes: fullSettings.system.refunds.hotelCancellationWindowMinutes,
      });
      if (!decision.eligible) {
        return NextResponse.json(
          { error: decision.reason, refundPolicy: { deadline: decision.deadline.toISOString() } },
          { status: 409 },
        );
      }
    }
    const settings = fullSettings.system.refunds;

    if (!settings.enabled) {
      return NextResponse.json(
        { error: "Refunds are not enabled" },
        { status: 400 },
      );
    }

    if (
      typeof orderId !== "string" ||
      typeof orderNumber !== "string" ||
      typeof customerName !== "string" ||
      typeof paymentMethod !== "string" ||
      typeof reason !== "string"
    ) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const realActor = session?.name || session?.email || session?.id || "Staff";
    const isManager = session.role === "admin" || session.role === "manager" || session.role === "restaurantManager" || session.role === "hotelManager";
    const effectiveRequestedBy = realActor;
    const effectiveAuthorizedBy = isManager ? realActor : (typeof authorizedBy === "string" ? authorizedBy : realActor);

    const original = Number(originalAmount);
    const refund = Number(refundAmount);

    if (!Number.isFinite(original) || original <= 0) {
      return NextResponse.json(
        { error: "Invalid originalAmount" },
        { status: 400 },
      );
    }
    if (!Number.isFinite(refund) || refund <= 0) {
      return NextResponse.json(
        { error: "Invalid refundAmount" },
        { status: 400 },
      );
    }
    if (refund > original) {
      return NextResponse.json(
        { error: "Refund amount cannot exceed original amount" },
        { status: 400 },
      );
    }
    if (!settings.allowedPaymentMethods.includes(paymentMethod)) {
      return NextResponse.json(
        { error: "Payment method not allowed for refunds" },
        { status: 400 },
      );
    }

    // Determine initial status based on settings and verified managerial session
    let status = "pending";
    let approvedBy: string | null = null;
    let approvedAt: string | null = null;
    let autoApprovalNote = "";

    if (
      settings.autoApproveSmallAmounts &&
      refund <= settings.smallAmountThreshold
    ) {
      status = "approved";
      autoApprovalNote = "Auto-approved (Small Amount)";
      approvedBy = "System";
      approvedAt = new Date().toISOString();
    } else if (
      isManager &&
      session.role === "restaurantManager" &&
      refund > settings.maxManagerRefund
    ) {
      status = "pending";
    } else if (
      !settings.requireApproval ||
      (isManager && refund <= settings.approvalThreshold)
    ) {
      status = "approved";
      autoApprovalNote = "Auto-approved (Below Approval Threshold)";
      approvedBy = realActor;
      approvedAt = new Date().toISOString();
    }

    const nowIso = new Date().toISOString();
    const finalNotes =
      typeof additionalNotes === "string"
        ? additionalNotes +
          (autoApprovalNote ? `\n[System]: ${autoApprovalNote}` : "")
        : autoApprovalNote
          ? `[System]: ${autoApprovalNote}`
          : null;

    const created = await transaction(async (client) => {
      const priorRes = await client.query<{ total_refunded: string }>(
        `SELECT COALESCE(SUM(refundamount), 0) AS total_refunded
         FROM refundrequests
         WHERE orderid = $1 AND status != 'rejected'`,
        [orderId]
      );
      const priorRefunded = Number(priorRes.rows[0]?.total_refunded ?? 0);
      if (priorRefunded + refund > original + 0.001) {
        throw new Error("CUMULATIVE_REFUND_EXCEEDS_ORIGINAL");
      }
      const insertRes = await client.query(
        `
          INSERT INTO refundrequests (
            orderid,
            ordernumber,
            customername,
            originalamount,
            refundamount,
            paymentmethod,
            reason,
            authorizedby,
            additionalnotes,
            status,
            requestedby,
            requestedat,
            transactionid,
            approvedby,
            approvedat
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8,
            $9, $10, $11, NOW(), $12, $13, $14
          )
          RETURNING *
        `,
        [
          orderId,
          orderNumber,
          customerName,
          original.toFixed(2),
          refund.toFixed(2),
          paymentMethod,
          reason,
          effectiveAuthorizedBy,
          finalNotes,
          status,
          effectiveRequestedBy,
          typeof transactionId === "string" ? transactionId : null,
          approvedBy,
          approvedAt,
        ],
      );

      const refundRow = insertRes.rows[0];

      await client.query(
        `
          INSERT INTO refund_audit_logs (refund_id, action, actor, message, metadata, created_at)
          VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [
          refundRow.id,
          "requested",
          effectiveRequestedBy,
          "Refund requested",
          JSON.stringify({
            orderId,
            orderNumber,
            paymentMethod,
            originalAmount: original,
            refundAmount: refund,
            status,
          }),
          nowIso,
        ],
      );

      if (status === "approved") {
        await client.query(
          `
            INSERT INTO refund_audit_logs (refund_id, action, actor, message, metadata, created_at)
            VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            refundRow.id,
            "approved",
            approvedBy || "System",
            autoApprovalNote,
            JSON.stringify({
              autoApproved: true,
              reason: autoApprovalNote,
            }),
            nowIso,
          ],
        );
      }

      return refundRow;
    });

    return NextResponse.json(created);
  } catch (error) {
    if (error instanceof Error && error.message === "CUMULATIVE_REFUND_EXCEEDS_ORIGINAL") {
      return NextResponse.json(
        { error: "Cumulative refund amount exceeds original order amount" },
        { status: 400 },
      );
    }
    console.error("Failed to create refund:", error);
    return NextResponse.json(
      { error: "Failed to create refund" },
      { status: 500 },
    );
  }
}
