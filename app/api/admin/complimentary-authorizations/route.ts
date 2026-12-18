import { NextResponse } from "next/server";
import { requireAdmin, requireRole } from "@/lib/api-auth";
import { query, transaction } from "@/lib/db";
import { recordFinancialLedgerEntry } from "@/lib/financial-ledger";
import { API_PERMISSIONS } from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await requireRole(...API_PERMISSIONS["/api/admin/complimentary-authorizations"]);
    if (auth.error) return auth.error;
    const result = await query(
      `SELECT a.id, a.guest_name, a.scope, a.reservation_id, a.order_id, a.room_id, a.stay_nights, a.room_waived, a.folio_waived, a.approved_amount, a.valid_from, a.valid_until, a.reason, a.ceo_reference, a.status, a.created_by, a.created_at, a.revoked_by, a.revoked_at,
        COALESCE(SUM(u.amount_used), 0) AS used_amount,
        CASE WHEN a.approved_amount <= 0 THEN NULL ELSE GREATEST(0, a.approved_amount - COALESCE(SUM(u.amount_used), 0)) END AS remaining_amount,
        COALESCE(SUM(u.amount_used) FILTER (WHERE u.transaction_type = 'hotel'), 0) AS hotel_waived,
        COALESCE(SUM(u.amount_used) FILTER (WHERE u.transaction_type = 'restaurant'), 0) AS restaurant_waived,
        COALESCE(SUM(u.amount_used) FILTER (WHERE u.transaction_type = 'folio'), 0) AS folio_waived,
        r.reservation_number,
        r.status AS reservation_status,
        rm.room_number,
        (SELECT MAX(al.created_at) FROM public.complimentary_authorization_audit al WHERE al.authorization_id = a.id AND al.action = 'checked_out') AS checked_out_at
       FROM public.complimentary_authorizations a
       LEFT JOIN public.complimentary_authorization_usage u ON u.authorization_id = a.id
       LEFT JOIN public.reservations r ON r.id = a.reservation_id
       LEFT JOIN public.rooms rm ON rm.id = COALESCE(r.room_id, a.room_id)
       GROUP BY a.id, r.id, rm.id
       ORDER BY a.created_at DESC
       LIMIT 100`,
    );
    return NextResponse.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch complimentary authorizations:", error);
    return NextResponse.json(
      { error: "Failed to fetch complimentary authorizations" },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;
    const body = await request.json();
    if (!body.id)
      return NextResponse.json(
        { error: "Authorization id is required" },
        { status: 400 },
      );
    const result = await transaction(async (client) => {
      const revoked = await client.query(
        `UPDATE public.complimentary_authorizations SET status = 'revoked', revoked_by = $2, revoked_at = now(), revoked_reason = $3 WHERE id = $1 AND status = 'active' RETURNING id, status, revoked_at`,
        [body.id, auth.session.id, String(body.reason || "Revoked by Admin")],
      );
      if (!revoked.rowCount) return null;
      await client.query(
        `INSERT INTO public.complimentary_authorization_audit (authorization_id, actor_id, action, details) VALUES ($1,$2,'revoked',$3)`,
        [
          body.id,
          auth.session.id,
          JSON.stringify({ reason: body.reason || "Revoked by Admin" }),
        ],
      );
      return revoked.rows[0];
    });
    if (!result)
      return NextResponse.json(
        { error: "Authorization is already inactive or does not exist" },
        { status: 409 },
      );
    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to revoke complimentary authorization:", error);
    return NextResponse.json(
      { error: "Failed to revoke complimentary authorization" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireRole(...API_PERMISSIONS["/api/admin/complimentary-authorizations"]);
    if (auth.error) return auth.error;
    const body = await request.json();
    const {
      guestName,
      scope,
      reservationId,
      orderId,
      approvedAmount,
      validUntil,
      reason,
      ceoReference,
      roomId,
      stayNights,
      activateStay,
    } = body;
    const calculatedAmount = Number(approvedAmount || 0);
    const parsedValidUntil = new Date(validUntil);
    const nights = Number(stayNights || 0);
    if (
      !guestName?.trim() ||
      !["hotel", "restaurant", "event", "both"].includes(scope) ||
      !Number.isFinite(calculatedAmount) ||
      calculatedAmount < 0 ||
      !validUntil ||
      Number.isNaN(parsedValidUntil.getTime()) ||
      parsedValidUntil <= new Date() ||
      !reason?.trim()
    ) {
      return NextResponse.json(
        {
          error:
            "Guest, scope, a positive amount, a future expiry, and a reason are required",
        },
        { status: 400 },
      );
    }
    if (roomId && !reservationId && (!Number.isInteger(nights) || nights < 1 || nights > 90)) {
      return NextResponse.json(
        { error: "Stay nights must be between 1 and 90" },
        { status: 400 },
      );
    }

    const waivesRoom = Boolean(roomId) || scope === "hotel" || scope === "both";

    const result = await transaction(async (client) => {
      let linkedReservationId = reservationId || null;
      let effectiveRoomId: string | null = roomId || null;
      if (linkedReservationId) {
        const existingRes = await client.query<{
          id: string;
          guest_id: string;
          room_id: string | null;
          room_type_id: string;
        }>(
          `SELECT id, guest_id, room_id, room_type_id
           FROM reservations
           WHERE id = $1::uuid AND status IN ('confirmed', 'pending')
           FOR UPDATE`,
          [linkedReservationId],
        );
        if (existingRes.rowCount !== 1) {
          throw new Error("Selected reservation is not available for VIP authorization");
        }
        const targetRes = existingRes.rows[0];
        await client.query(`UPDATE guests SET is_vip = true WHERE id = $1::uuid`, [
          targetRes.guest_id,
        ]);
        if (targetRes.room_id) {
          effectiveRoomId = targetRes.room_id;
        } else if (roomId) {
          const roomCheck = await client.query<{ id: string; room_type_id: string; status: string }>(
            `SELECT id, room_type_id, status FROM rooms WHERE id = $1::uuid AND is_active = true FOR UPDATE`,
            [roomId],
          );
          if (
            !roomCheck.rows[0] ||
            !["available", "dirty", "cleaning"].includes(roomCheck.rows[0].status)
          ) {
            throw new Error("Selected room is not available");
          }
          if (roomCheck.rows[0].room_type_id !== targetRes.room_type_id) {
            throw new Error("Selected room does not match the linked reservation room type");
          }
          await client.query(
            `UPDATE reservations SET room_id = $1::uuid, updated_at = now() WHERE id = $2::uuid`,
            [roomId, linkedReservationId],
          );
          effectiveRoomId = roomId;
        }
      } else if (roomId && !linkedReservationId) {
        const room = await client.query(
          `SELECT r.id, r.room_type_id, r.status, COALESCE(r.price, rt.base_price) AS nightly_rate FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id WHERE r.id = $1 AND r.is_active = true FOR UPDATE`,
          [roomId],
        );
        if (
          !room.rows[0] ||
          !["available", "dirty", "cleaning"].includes(room.rows[0].status)
        )
          throw new Error("Selected room is not available");
        const guestParts = guestName.trim().split(/\s+/);
        const guest = await client.query(
          `INSERT INTO guests (first_name, last_name, is_vip) VALUES ($1, $2, true) RETURNING id`,
          [guestParts[0], guestParts.slice(1).join(" ") || ""],
        );
        const checkIn = new Date();
        const checkOut = new Date(checkIn.getTime() + nights * 86400000);
        const reservation = await client.query(
          `INSERT INTO reservations (reservation_number, guest_id, room_type_id, room_id, check_in_date, check_out_date, number_of_guests, total_price, special_requests, source, created_by, status) VALUES ('VIP-' || TO_CHAR(CURRENT_DATE, 'YYYYMMDD') || '-' || LPAD((SELECT (COUNT(*) + 1)::text FROM reservations WHERE created_at::date = CURRENT_DATE), 4, '0'), $1, $2, $3, $4::date, $5::date, 1, $6, $7, 'vip_complimentary', $8, 'confirmed') RETURNING id`,
          [
            guest.rows[0].id,
            room.rows[0].room_type_id,
            roomId,
            checkIn.toISOString(),
            checkOut.toISOString(),
            Number(room.rows[0].nightly_rate) * nights,
            reason,
            auth.session.id,
          ],
        );
        linkedReservationId = reservation.rows[0].id;
        if (activateStay) {
          await client.query(
            `UPDATE reservations SET status = 'checked_in', check_in_at = now(), updated_at = now() WHERE id = $1`,
            [linkedReservationId],
          );
          await client.query(
            `UPDATE rooms SET status = 'occupied', current_guest_id = $1, updated_at = now() WHERE id = $2`,
            [guest.rows[0].id, roomId],
          );
          await client.query(
            `INSERT INTO guest_folios (reservation_id, room_charge, total_charges, paid_amount, balance)
             SELECT $1::uuid, 0, 0, 0, 0
             WHERE NOT EXISTS (SELECT 1 FROM guest_folios WHERE reservation_id = $1::uuid)`,
            [linkedReservationId],
          );
          await client.query(
            `INSERT INTO guest_folio_items (reservation_id, folio_id, category, description, quantity, unit_amount, total_amount, source_type, source_id)
             SELECT $1::uuid, gf.id, 'room', 'VIP Complimentary Room Accommodation', 1, 0, 0, 'check_in', $2::text
             FROM guest_folios gf
             WHERE gf.reservation_id = $1::uuid
               AND NOT EXISTS (SELECT 1 FROM guest_folio_items WHERE reservation_id = $1::uuid AND source_type = 'check_in')`,
            [linkedReservationId, String(linkedReservationId)],
          );
        }
      }
      const inserted = await client.query(
        `INSERT INTO public.complimentary_authorizations (guest_name, scope, reservation_id, order_id, room_id, stay_nights, room_waived, folio_waived, approved_amount, valid_until, reason, ceo_reference, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, guest_name, scope, reservation_id, room_id, stay_nights, room_waived, folio_waived, approved_amount, valid_until, reason, ceo_reference, status, created_at`,
        [
          guestName,
          scope,
          linkedReservationId,
          orderId || null,
          effectiveRoomId,
          effectiveRoomId && !reservationId ? nights : null,
          waivesRoom,
          scope === "restaurant" || scope === "both",
          calculatedAmount,
          validUntil,
          reason,
          ceoReference || null,
          auth.session.id,
        ],
      );
      await client.query(
        `INSERT INTO public.complimentary_authorization_audit (authorization_id, actor_id, action, details) VALUES ($1,$2,$3,$4)`,
        [
          inserted.rows[0].id,
          auth.session.id,
          activateStay && !reservationId
            ? "authorized_and_checked_in"
            : linkedReservationId
              ? "authorized_and_booked"
              : "authorized",
          JSON.stringify({
            roomId: effectiveRoomId,
            stayNights: effectiveRoomId && !reservationId ? nights : null,
            scope,
            activateStay: Boolean(activateStay && !reservationId),
            linkedExistingReservation: Boolean(reservationId),
          }),
        ],
      );
      if (activateStay && !reservationId && roomId && linkedReservationId) {
        await client.query(
          `INSERT INTO public.complimentary_authorization_usage (authorization_id, transaction_id, applied_by, transaction_type, amount_used, note)
           SELECT $1::uuid, $2::uuid, $3::uuid, 'hotel',
             COALESCE(r.total_price, rt.base_price * GREATEST(1, $4::int)),
             'Room charge waived at immediate VIP check-in'
           FROM reservations r JOIN room_types rt ON rt.id = r.room_type_id WHERE r.id = $2::uuid`,
          [inserted.rows[0].id, linkedReservationId, auth.session.id, Math.max(1, nights || 1)],
        );
      }
      await recordFinancialLedgerEntry(client, {
        eventKey: `vip-authorization:${inserted.rows[0].id}`,
        amount: calculatedAmount,
        direction: "debit",
        status: "posted",
        source: "vip_complimentary",
        entityType: "complimentary_authorization",
        entityId: inserted.rows[0].id,
        journalType: "operational",
        metadata: {
          department:
            scope === "event"
              ? "event"
              : scope === "restaurant"
                ? "restaurant"
                : scope === "hotel"
                  ? "hotel"
                  : "shared",
          financialTreatment: "complimentary_waiver",
          guestName,
          reason,
          authorizationId: inserted.rows[0].id,
          performedBy: {
            id: auth.session.id,
            email: auth.session.email,
            role: auth.session.role,
          },
        },
      });
      return inserted.rows[0];
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error("Failed to create complimentary authorization:", error);
    const detail =
      error instanceof Error
        ? error.message
        : "Failed to create complimentary authorization";
    return NextResponse.json(
      {
        error: detail.includes("complimentary_authorizations")
          ? "The authorization could not be saved. Check the expiry and guest details, then try again."
          : detail,
      },
      { status: 500 },
    );
  }
}
