import { NextRequest, NextResponse } from "next/server";
import { transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { isShortStayRoomNumber } from "@/lib/hotels/short-stay";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";

// Check-in guest to room
export async function POST(request: NextRequest) {
  try {
    const { session, error } = await requirePermission("checkIn");
    if (error) return error;

    const { reservationId, roomId } = await request.json();

    if (!reservationId || !roomId) {
      return NextResponse.json(
        { error: "Reservation ID and Room ID are required" },
        { status: 400 }
      );
    }

    // Use the same authoritative clock displayed on the dashboard for persisted stay timing.
    const canonicalNow = await getCanonicalTransactionTimestamp();

    // Use transaction to ensure both operations succeed
    const result = await transaction(async (client) => {
      const reservationRoomResult = await client.query(
        `SELECT room_type_id, stay_type FROM reservations WHERE id = $1::uuid AND status IN ('confirmed', 'pending') FOR UPDATE`,
        [reservationId],
      );
      if (reservationRoomResult.rowCount === 0) throw new Error("Reservation not found or already checked in");

      const selectedRoomTypeResult = await client.query(
        `SELECT r.room_type_id, r.room_number FROM rooms r WHERE r.id = $1::uuid AND r.is_active = true`,
        [roomId],
      );
      if (selectedRoomTypeResult.rowCount === 0) throw new Error("Room is no longer available");
      if (selectedRoomTypeResult.rows[0].room_type_id !== reservationRoomResult.rows[0].room_type_id) {
        throw new Error("Selected room does not match the reservation room type");
      }
      if (reservationRoomResult.rows[0].stay_type === "short_stay" && !isShortStayRoomNumber(selectedRoomTypeResult.rows[0].room_number)) {
        throw new Error("Short-stay reservations may only be assigned to Room 19 or Room 20");
      }
      const paymentResult = await client.query(
        `SELECT EXISTS (SELECT 1 FROM transactions WHERE transaction_reference = $1::text AND status = 'completed') AS paid,
                EXISTS (SELECT 1 FROM complimentary_authorizations WHERE reservation_id = $2::uuid AND status = 'active' AND valid_from <= now() AND valid_until > now() AND room_waived = true) AS is_vip`,
        [`HOTEL-PRECHECKIN-${reservationId}`, reservationId],
      );
      if (!paymentResult.rows[0]?.paid && !paymentResult.rows[0]?.is_vip) {
        throw new Error("PAYMENT_REQUIRED_BEFORE_CHECKIN");
      }

      const roomResult = await client.query(
        `SELECT r.id, r.room_number
         FROM rooms r
         LEFT JOIN LATERAL (
           SELECT 1 AS active_stay
           FROM reservations checked_in
           WHERE checked_in.room_id = r.id
             AND checked_in.id <> $2::uuid
             AND checked_in.status IN ('checked_in', 'confirmed', 'pending')
           LIMIT 1
         ) active ON true
         WHERE r.id = $1::uuid
           AND r.is_active = true
           AND (LOWER(TRIM(COALESCE(r.status, ''))) = 'available' OR active.active_stay IS NULL)
         FOR UPDATE OF r`,
        [roomId, reservationId]
      );
      if (roomResult.rowCount === 0) throw new Error("Room is no longer available");

      const resResult = await client.query(
        `UPDATE reservations
         SET status = 'checked_in', room_id = $1::uuid, check_in_at = $3::timestamptz,
             checkout_due_at = CASE WHEN stay_type = 'short_stay' THEN $3::timestamptz + interval '130 minutes' ELSE NULL END,
             reminder_sent_at = NULL, overstay_started_at = NULL, updated_at = $3::timestamptz
         WHERE id = $2::uuid AND status IN ('confirmed', 'pending') RETURNING *`,
        [roomId, reservationId, canonicalNow]
      );

      if (resResult.rowCount === 0) {
        throw new Error("Reservation not found");
      }

      // Update room status to occupied
      const updatedRoomResult = await client.query(
        `UPDATE rooms SET status = 'occupied', current_guest_id = (SELECT guest_id FROM reservations WHERE id = $1::uuid), updated_at = $3::timestamptz
         WHERE id = $2::uuid
           AND (
             status IN ('available', 'dirty', 'cleaning')
             OR (
               status = 'occupied'
               AND NOT EXISTS (
                 SELECT 1 FROM reservations checked_in
                 WHERE checked_in.room_id = rooms.id
                   AND checked_in.id <> $1::uuid
                   AND checked_in.status IN ('checked_in', 'confirmed', 'pending')
               )
             )
           )`,
        [reservationId, roomId, canonicalNow]
      );
      if (updatedRoomResult.rowCount === 0) {
        throw new Error("Room is no longer available");
      }

      // Finance payment records use the database enum value accepted by the folio flow.
      // Keep this contract explicit here because check-in receipts are reconciled as guest-folio activity.
      const financePaymentMethod = "'guest-folio'::payment_method_enum";

      // VIP authorizations waive the guest-facing room charge while preserving the stay event.
      const vipAuthorization = await client.query(`SELECT id, room_waived, approved_amount, COALESCE((SELECT SUM(amount_used) FROM complimentary_authorization_usage WHERE authorization_id = ca.id), 0) AS used_amount FROM complimentary_authorizations ca WHERE ca.reservation_id = $1::uuid AND ca.status = 'active' AND ca.valid_until > now() AND ca.room_waived = true ORDER BY ca.created_at DESC LIMIT 1 FOR UPDATE`, [reservationId]);
      const vipRoom = vipAuthorization.rows[0];
      const roomChargeExpression = vipRoom
        ? "0"
        : "COALESCE(r.total_price, rt.base_price * GREATEST(1, COALESCE(r.check_out_date - r.check_in_date, 1)))";

      await client.query(
        `
        WITH prepaid AS (
          SELECT COALESCE(SUM(amount), 0) AS amount
          FROM transactions
          WHERE (transaction_reference = 'HOTEL-PRECHECKIN-' || $1::text OR metadata->>'reservationId' = $1::text)
            AND status = 'completed'
        )
        INSERT INTO guest_folios (reservation_id, room_charge, total_charges, paid_amount, balance)
        SELECT 
          $1::uuid,
          ${roomChargeExpression},
          ${roomChargeExpression},
          p.amount,
          GREATEST(0, ${roomChargeExpression} - p.amount)
        FROM reservations r
        JOIN room_types rt ON rt.id = r.room_type_id
        CROSS JOIN prepaid p
        WHERE r.id = $1::uuid
          AND NOT EXISTS (SELECT 1 FROM guest_folios gf WHERE gf.reservation_id = $1::uuid)
        `,
        [reservationId]
      );
      await client.query(
        `INSERT INTO guest_folio_items
          (reservation_id, folio_id, category, description, quantity, unit_amount, total_amount, source_type, source_id)
         SELECT $1::uuid, gf.id, 'room', 'Room accommodation', 1, gf.room_charge, gf.room_charge, 'check_in', $2::text
         FROM guest_folios gf
         WHERE gf.reservation_id = $1::uuid
           AND NOT EXISTS (
             SELECT 1 FROM guest_folio_items gfi
             WHERE gfi.reservation_id = $1::uuid AND gfi.source_type = 'check_in'
           )`,
        [reservationId, String(reservationId)]
      );

      if (vipRoom) {
        await client.query(
          `INSERT INTO complimentary_authorization_usage (authorization_id, transaction_id, applied_by, transaction_type, amount_used, note)
           SELECT $1::uuid, $2::uuid, $3::uuid, 'hotel',
             COALESCE(r.total_price, rt.base_price * GREATEST(1, COALESCE(r.check_out_date - r.check_in_date, 1))),
             'Room charge waived at VIP check-in'
           FROM reservations r JOIN room_types rt ON rt.id = r.room_type_id WHERE r.id = $2::uuid`,
          [vipRoom.id, reservationId, session?.id || null],
        );
      }

      await client.query(
        `INSERT INTO reservation_room_changes
          (reservation_id, previous_room_type_id, new_room_type_id, previous_room_id, new_room_id, rate_difference, adjustment_type, reason, approval_status, changed_by)
         SELECT r.id, r.room_type_id, rm.room_type_id, NULL, rm.id, 0, 'same_price', $3::text, 'not_required', $4::uuid
         FROM reservations r
         JOIN rooms rm ON rm.id = $2::uuid
         WHERE r.id = $1::uuid`,
        [reservationId, roomId, "Room assigned during check-in", session?.id || null]
      );

      await client.query(
        `INSERT INTO hotel_activity_ledger (event_type, entity_type, entity_id, reservation_id, guest_id, room_id, amount, description, metadata)
         VALUES ('checked_in', 'reservation', $1::uuid, $1::uuid, $2::uuid, $3::uuid, 0, $4::text, $5::jsonb)`,
        [String(reservationId), String(resResult.rows[0].guest_id), String(roomId), `Guest checked into room ${roomId}`, JSON.stringify({ source: "hotel", roomId, approvalStatus: "not_required" })]
      );

      const receiptResult = await client.query(
        `INSERT INTO hotel_receipts (reservation_id, folio_id, order_id, order_number, receipt_type, snapshot, created_by)
         SELECT r.id, gf.id, r.id::text, r.reservation_number, 'check_in',
           jsonb_build_object(
             'guestName', concat_ws(' ', g.first_name, g.last_name),
             'roomNumber', rm.room_number,
             'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('description', i.description, 'quantity', i.quantity, 'total_amount', i.total_amount) ORDER BY i.created_at) FROM guest_folio_items i WHERE i.reservation_id = r.id), '[]'::jsonb),
             'subtotal', CASE WHEN r.tax_amount IS NOT NULL THEN GREATEST(0, COALESCE(r.base_subtotal, r.total_price, gf.total_charges, 0) - COALESCE(r.discount_amount, 0)) ELSE COALESCE(gf.total_charges, 0) END,
             'discount', COALESCE(r.discount_amount, 0),
             'tax', COALESCE(r.tax_amount, 0),
             'taxBreakdown', COALESCE(r.tax_breakdown, '{}'::jsonb),
             'taxInclusive', (r.tax_amount IS NOT NULL),
             'total', COALESCE(gf.total_charges, 0),
             'bookedBy', jsonb_build_object('id', rb.id::text, 'name', rb.name, 'email', rb.email, 'role', rb.role::text),
             'checkedInBy', jsonb_build_object('id', $2::text, 'name', u.name, 'email', u.email, 'role', u.role::text),
             'checkedInAt', NOW()::text,
             'performedBy', jsonb_build_object('id', $2::text, 'name', u.name, 'email', u.email, 'role', u.role::text)
           ), $3::uuid
         FROM reservations r
         JOIN guests g ON g.id = r.guest_id
         JOIN rooms rm ON rm.id = r.room_id
         JOIN guest_folios gf ON gf.reservation_id = r.id
         JOIN users u ON u.id = $3::uuid
         LEFT JOIN users rb ON rb.id = r.created_by
         WHERE r.id = $1::uuid RETURNING id, snapshot`,
        [reservationId, String(session.id), session.id]
      );

      const folioResult = await client.query(`SELECT total_charges, balance, room_charge FROM guest_folios WHERE reservation_id = $1::uuid`, [reservationId]);
      const folio = folioResult.rows[0];
      const roomCharge = Number(folio?.room_charge || 0);
      return { ...resResult.rows[0], receiptId: receiptResult.rows[0]?.id, receipt: receiptResult.rows[0]?.snapshot ?? null, orderId: String(reservationId), orderNumber: resResult.rows[0].reservation_number, roomNumber: roomResult.rows[0]?.room_number, roomCharge, totalCharges: Number(folio?.total_charges || 0), balance: Number(folio?.balance || 0) };

    });

    if (session?.id && session.role !== "admin") {
      const { recordWorkforcePerformanceEvent } = await import("@/lib/performance-service");
      await recordWorkforcePerformanceEvent({
        staffOrUserId: String(session.id),
        sourceType: "hotel_guest_checkin",
        sourceId: String(reservationId),
        points: 1,
        verifiedBy: session.id,
        category: "Front Desk Check-In",
        reason: `Checked in guest for reservation ${result.orderNumber || reservationId}${result.roomNumber ? ` (Room ${result.roomNumber})` : ""}`,
      }).catch(() => undefined);
    }

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error("Error checking in guest:", error);
    const message = error instanceof Error ? error.message : "Failed to check in guest";
    return NextResponse.json(
      { error: message === "PAYMENT_REQUIRED_BEFORE_CHECKIN" ? "Record the guest's accommodation payment before clicking Check In. Approved VIP room waivers may proceed without payment." : message },
      { status: message === "PAYMENT_REQUIRED_BEFORE_CHECKIN" ? 409 : 500 }
    );
  }
}
