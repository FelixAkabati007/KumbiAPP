import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { getServerSettings } from "@/lib/server-settings";
import { requirePermission } from "@/lib/api-auth";
import { evaluateHotelRefund } from "@/lib/hotel-refund-policy";
import { isHotelRefundAllowedForRole } from "@/lib/refund-scope";

const VALID_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "completed",
] as const;

const VALID_SOURCES = ["hotel", "restaurant", "event", "gym"] as const;

function isValidStatus(
  value: unknown,
): value is (typeof VALID_STATUSES)[number] {
  return (
    typeof value === "string" &&
    (VALID_STATUSES as readonly string[]).includes(value)
  );
}

function isIsoDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export async function GET(request: Request) {
  try {
    const { session, error } = await requirePermission("refunds");
    if (error) return error;

    const { searchParams } = new URL(request.url);

    if (searchParams.get("statsOnly") === "true") {
      const statsScopeClause =
        session?.role === "restaurantManager" || session?.role === "staff"
          ? `WHERE (
              COALESCE(additionalnotes, '') ILIKE '%[FolioSource:hotel_folio_restaurant]%'
              OR (
                UPPER(COALESCE(ordernumber, '')) NOT LIKE 'EVENT-%'
                AND UPPER(COALESCE(transactionid, '')) NOT LIKE 'EVT-REF:%'
                AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'GYM-%'
                AND UPPER(COALESCE(transactionid, '')) NOT LIKE 'GYM-REF:%'
                AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'RES-%'
                AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'HOTEL-%'
                AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'FOLIO-%'
                AND COALESCE(additionalnotes, '') NOT ILIKE '%[FolioSource:hotel_folio]%'
              )
            )`
          : session?.role === "hotelManager" || session?.role === "frontDesk"
            ? `WHERE (
                UPPER(COALESCE(ordernumber, '')) LIKE 'RES-%'
                OR UPPER(COALESCE(ordernumber, '')) LIKE 'HOTEL-%'
                OR UPPER(COALESCE(ordernumber, '')) LIKE 'FOLIO-%'
                OR COALESCE(additionalnotes, '') ILIKE '%[FolioSource:hotel_folio]%'
              )`
            : "";
      const statsRes = await query<{
        total: string;
        pending: string;
        approved: string;
        rejected: string;
        completed: string;
        total_amount: string;
      }>(`
        SELECT
          COUNT(*)::text AS total,
          COUNT(*) FILTER (WHERE status = 'pending')::text AS pending,
          COUNT(*) FILTER (WHERE status = 'approved')::text AS approved,
          COUNT(*) FILTER (WHERE status = 'rejected')::text AS rejected,
          COUNT(*) FILTER (WHERE status = 'completed')::text AS completed,
          COALESCE(SUM(refundamount) FILTER (WHERE status = 'completed'), 0)::text AS total_amount
        FROM refundrequests
        ${statsScopeClause}
      `);
      const row = statsRes.rows[0];
      return NextResponse.json({
        total: Number(row?.total ?? 0),
        pending: Number(row?.pending ?? 0),
        approved: Number(row?.approved ?? 0),
        rejected: Number(row?.rejected ?? 0),
        completed: Number(row?.completed ?? 0),
        totalAmount: Number(row?.total_amount ?? 0),
      });
    }

    const id = searchParams.get("id")?.trim() || undefined;
    const orderId = searchParams.get("orderId")?.trim() || undefined;
    const statusParam = searchParams.get("status")?.trim() || undefined;
    const sourceParam =
      session?.role === "restaurantManager" || session?.role === "staff"
        ? "restaurant"
        : session?.role === "hotelManager" || session?.role === "frontDesk"
          ? "hotel"
          : searchParams.get("source")?.trim().toLowerCase() || undefined;
    const limitParam = searchParams.get("limit")?.trim() || undefined;
    const offsetParam = searchParams.get("offset")?.trim() || undefined;
    const search = searchParams.get("search")?.trim() || undefined;
    const startDate = searchParams.get("startDate")?.trim() || undefined;
    const endDate = searchParams.get("endDate")?.trim() || undefined;

    const parsedLimit = Number(limitParam || "200");
    const parsedOffset = Number(offsetParam || "0");
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 500)
      : 200;
    const offset = Number.isFinite(parsedOffset)
      ? Math.max(Math.trunc(parsedOffset), 0)
      : 0;

    if (statusParam && !isValidStatus(statusParam)) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }
    if (
      sourceParam &&
      sourceParam !== "all" &&
      !(VALID_SOURCES as readonly string[]).includes(sourceParam)
    ) {
      return NextResponse.json({ error: "Invalid source" }, { status: 400 });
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

    if (sourceParam && sourceParam !== "all") {
      if (sourceParam === "event") {
        whereParts.push(
          `(UPPER(COALESCE(ordernumber, '')) LIKE 'EVENT-%' OR UPPER(COALESCE(transactionid, '')) LIKE 'EVT-REF:%')`,
        );
      } else if (sourceParam === "gym") {
        whereParts.push(
          `(UPPER(COALESCE(ordernumber, '')) LIKE 'GYM-%' OR UPPER(COALESCE(transactionid, '')) LIKE 'GYM-REF:%')`,
        );
      } else if (sourceParam === "hotel") {
        whereParts.push(
          `(
            UPPER(COALESCE(ordernumber, '')) LIKE 'RES-%'
            OR UPPER(COALESCE(ordernumber, '')) LIKE 'HOTEL-%'
            OR UPPER(COALESCE(ordernumber, '')) LIKE 'FOLIO-%'
            OR COALESCE(additionalnotes, '') ILIKE '%[FolioSource:hotel_folio]%'
          )`,
        );
      } else if (sourceParam === "restaurant") {
        whereParts.push(
          `(
            COALESCE(additionalnotes, '') ILIKE '%[FolioSource:hotel_folio_restaurant]%'
            OR (
              UPPER(COALESCE(ordernumber, '')) NOT LIKE 'EVENT-%'
              AND UPPER(COALESCE(transactionid, '')) NOT LIKE 'EVT-REF:%'
              AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'GYM-%'
              AND UPPER(COALESCE(transactionid, '')) NOT LIKE 'GYM-REF:%'
              AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'RES-%'
              AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'HOTEL-%'
              AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'FOLIO-%'
              AND COALESCE(additionalnotes, '') NOT ILIKE '%[FolioSource:hotel_folio]%'
            )
          )`,
        );
      }
    }

    if (search) {
      params.push(`%${search}%`);
      whereParts.push(
        `(ordernumber ILIKE $${params.length} OR customername ILIKE $${params.length} OR COALESCE(transactionid, '') ILIKE $${params.length})`,
      );
    }

    if (startDate) {
      params.push(startDate);
      whereParts.push(`requestedat >= $${params.length}`);
    }

    if (endDate) {
      params.push(endDate);
      if (isIsoDateOnly(endDate)) {
        whereParts.push(`requestedat < ($${params.length}::date + INTERVAL '1 day')`);
      } else {
        whereParts.push(`requestedat <= $${params.length}`);
      }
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
      transactionId,
      source,
      reservationId,
    } = body as Record<string, unknown>;

    const fullSettings = await getServerSettings();
    const settings = fullSettings.system.refunds;

    if (!settings.enabled) {
      return NextResponse.json(
        { error: "Refunds are not enabled" },
        { status: 400 },
      );
    }

    if (
      !isHotelRefundAllowedForRole(
        session.role,
        {
          orderNumber: typeof orderNumber === "string" ? orderNumber : null,
          transactionId: typeof transactionId === "string" ? transactionId : null,
          additionalNotes: typeof additionalNotes === "string" ? additionalNotes : null,
          source: typeof source === "string" ? source : null,
          reservationId: typeof reservationId === "string" ? reservationId : null,
        },
        { allowFolioRestaurantSubmission: true },
      )
    ) {
      const roleLabel =
        session.role === "frontDesk"
          ? "Front Desk can only submit hotel reservation or guest folio refunds."
          : session.role === "hotelManager"
            ? "Hotel Manager can only submit hotel reservation or guest folio refunds."
            : session.role === "staff"
              ? "Service Staff can only submit restaurant refunds."
              : "Restaurant Manager can only submit restaurant or guest-folio F&B refunds.";
      return NextResponse.json({ error: `Forbidden: ${roleLabel}` }, { status: 403 });
    }

    if (
      typeof orderId !== "string" ||
      !orderId.trim() ||
      typeof orderNumber !== "string" ||
      !orderNumber.trim() ||
      typeof customerName !== "string" ||
      typeof paymentMethod !== "string" ||
      typeof reason !== "string" ||
      !reason.trim()
    ) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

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
    if (refund > original + 0.005) {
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

    const realActor = session?.name || session?.email || session?.id || "Staff";
    const isManager =
      session.role === "admin" ||
      session.role === "manager" ||
      session.role === "restaurantManager" ||
      session.role === "hotelManager";
    const effectiveRequestedBy = realActor;
    const effectiveAuthorizedBy = isManager
      ? realActor
      : typeof authorizedBy === "string" && authorizedBy.trim()
        ? authorizedBy
        : realActor;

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
      (session.role === "restaurantManager" || session.role === "hotelManager") &&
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
    const trimmedNotes = typeof additionalNotes === "string" ? additionalNotes.trim() : "";
    const finalNotes = trimmedNotes
      ? trimmedNotes +
        (autoApprovalNote ? `\n[System]: ${autoApprovalNote}` : "")
      : autoApprovalNote
        ? `[System]: ${autoApprovalNote}`
        : null;

    const targetReservationId =
      typeof reservationId === "string" && reservationId.trim()
        ? reservationId.trim()
        : orderId.trim();

    const created = await transaction(async (client) => {
      if (source === "hotel_folio" || source === "hotel_folio_restaurant") {
        const folioCheck = await client.query<{
          id: string;
          paid_amount: string | number;
        }>(
          `SELECT r.id, COALESCE(gf.paid_amount, 0) AS paid_amount
           FROM reservations r
           LEFT JOIN guest_folios gf ON gf.reservation_id = r.id
           WHERE r.id::text = $1
           FOR UPDATE OF r`,
          [targetReservationId],
        );
        if (!folioCheck.rows[0]) {
          throw new Error("HOTEL_FOLIO_NOT_FOUND");
        }
        if (source === "hotel_folio") {
          const pendingFolioRes = await client.query<{ total_pending: string }>(
            `SELECT COALESCE(SUM(refundamount), 0) AS total_pending
             FROM refundrequests
             WHERE status IN ('pending', 'approved')
               AND COALESCE(additionalnotes, '') ILIKE '%[FolioSource:hotel_folio]%'
               AND (orderid = $1 OR COALESCE(additionalnotes, '') ILIKE '%' || $1 || '%')`,
            [targetReservationId],
          );
          const pendingFolioRefunds = Number(
            pendingFolioRes.rows[0]?.total_pending ?? 0,
          );
          const availablePaid =
            Number(folioCheck.rows[0].paid_amount ?? 0) - pendingFolioRefunds;
          if (refund > availablePaid + 0.005) {
            throw new Error("FOLIO_REFUND_EXCEEDS_PAID");
          }
        }
      } else if (source === "hotel" || typeof reservationId === "string") {
        const reservationResult = await query<{
          status: string;
          paid_amount: string | number;
          check_in_date: string;
        }>(
          `SELECT status, paid_amount, check_in_date FROM reservations WHERE id = $1 LIMIT 1`,
          [targetReservationId],
        );
        const reservation = reservationResult.rows[0];
        if (!reservation) {
          throw new Error("HOTEL_RESERVATION_NOT_FOUND");
        }
        const decision = evaluateHotelRefund({
          status: reservation.status,
          paidAmount: Number(reservation.paid_amount),
          checkInDate: reservation.check_in_date,
          cancellationWindowMinutes:
            fullSettings.system.refunds.hotelCancellationWindowMinutes,
        });
        if (!decision.eligible) {
          const err = new Error(decision.reason);
          (err as Error & { code?: string; deadline?: string }).code =
            "HOTEL_POLICY_DENIED";
          (err as Error & { code?: string; deadline?: string }).deadline =
            decision.deadline.toISOString();
          throw err;
        }
      }

      const priorRes = await client.query<{ total_refunded: string }>(
        `SELECT COALESCE(SUM(refundamount), 0) AS total_refunded
         FROM refundrequests
         WHERE orderid = $1
           AND status != 'rejected'
           AND ($2::text = '' OR COALESCE(additionalnotes, '') NOT ILIKE '%[FolioSource:hotel_folio]%' OR $2::text = 'hotel_folio')`,
        [orderId, typeof source === "string" ? source : ""],
      );
      const priorRefunded = Number(priorRes.rows[0]?.total_refunded ?? 0);
      if (priorRefunded + refund > original + 0.005) {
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
          typeof transactionId === "string" && transactionId.trim()
            ? transactionId.trim()
            : null,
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
            source: typeof source === "string" ? source : null,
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
    if (error instanceof Error) {
      const typed = error as Error & { code?: string; deadline?: string };
      if (error.message === "HOTEL_FOLIO_NOT_FOUND") {
        return NextResponse.json(
          { error: "Hotel folio reservation not found" },
          { status: 404 },
        );
      }
      if (error.message === "HOTEL_RESERVATION_NOT_FOUND") {
        return NextResponse.json(
          { error: "Hotel reservation not found" },
          { status: 404 },
        );
      }
      if (error.message === "FOLIO_REFUND_EXCEEDS_PAID") {
        return NextResponse.json(
          { error: "Refund amount cannot exceed paid folio balance" },
          { status: 409 },
        );
      }
      if (typed.code === "HOTEL_POLICY_DENIED") {
        return NextResponse.json(
          { error: error.message, refundPolicy: { deadline: typed.deadline } },
          { status: 409 },
        );
      }
      if (error.message === "CUMULATIVE_REFUND_EXCEEDS_ORIGINAL") {
        return NextResponse.json(
          { error: "Cumulative refund amount exceeds original order amount" },
          { status: 400 },
        );
      }
    }
    console.error("Failed to create refund:", error);
    return NextResponse.json(
      { error: "Failed to create refund" },
      { status: 500 },
    );
  }
}
