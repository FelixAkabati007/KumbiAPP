import { NextRequest, NextResponse } from "next/server";
import { transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { recordFinancialLedgerEntry } from "@/lib/financial-ledger";
import { CANONICAL_PAYMENT_METHODS } from "@/lib/types/payment";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { session, error } = await requirePermission("checkIn");
    if (error) return error;
    const { id: reservationId } = await params;
    const body = await request.json().catch(() => ({}));
    const method = typeof body.method === "string" ? body.method : "";
    const authorizationId = typeof body.authorizationId === "string" && body.authorizationId.trim() ? body.authorizationId.trim() : null;
    if (!CANONICAL_PAYMENT_METHODS.includes(method as (typeof CANONICAL_PAYMENT_METHODS)[number])) {
      return NextResponse.json({ error: "Choose a valid payment method" }, { status: 400 });
    }
    const result = await transaction(async (client) => {
      const reservation = await client.query(
        `SELECT r.id, r.reservation_number, r.status, r.room_id, r.total_price, r.stay_type, r.check_in_date, r.check_out_date,
           rt.base_price, rt.name AS room_type_name,
           concat_ws(' ', g.first_name, g.last_name) AS guest_name,
           EXISTS (
             SELECT 1 FROM complimentary_authorizations ca
             WHERE ca.reservation_id = r.id AND ca.status = 'active' AND ca.valid_from <= now() AND ca.valid_until > now() AND ca.room_waived = true
           ) AS is_vip
         FROM reservations r
         JOIN guests g ON g.id = r.guest_id
         JOIN room_types rt ON rt.id = r.room_type_id
         WHERE r.id = $1::uuid FOR UPDATE OF r`,
        [reservationId],
      );
      if (reservation.rowCount !== 1) throw new Error("Reservation not found");
      const booking = reservation.rows[0];
      if (!["confirmed", "pending"].includes(booking.status)) throw new Error("Only confirmed reservations can be paid before check-in");

      let effectiveVip = Boolean(booking.is_vip);
      if (method === "complimentary" && !effectiveVip) {
        const candidateAuth = await client.query(
          `SELECT id FROM complimentary_authorizations
           WHERE status = 'active'
             AND valid_from <= now()
             AND valid_until > now()
             AND scope IN ('hotel', 'both')
             AND reservation_id IS NULL
             AND ($1::uuid IS NULL OR id = $1::uuid)
             AND LOWER(TRIM(guest_name)) = LOWER(TRIM($2::text))
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [authorizationId, booking.guest_name],
        );
        if (candidateAuth.rowCount === 1) {
          await client.query(
            `UPDATE complimentary_authorizations
             SET reservation_id = $1::uuid,
                 room_id = COALESCE(room_id, $2::uuid),
                 room_waived = true
             WHERE id = $3::uuid`,
            [reservationId, booking.room_id || null, candidateAuth.rows[0].id],
          );
          effectiveVip = true;
        }
      }

      if (method === "complimentary" && !effectiveVip) {
        throw new Error("VIP_AUTHORIZATION_REQUIRED");
      }

      const nights =
        booking.check_in_date && booking.check_out_date
          ? Math.max(
              1,
              Math.round(
                (new Date(booking.check_out_date).getTime() - new Date(booking.check_in_date).getTime()) /
                  86400000,
              ),
            )
          : 1;
      const computedStayTotal =
        booking.total_price != null && Number.isFinite(Number(booking.total_price))
          ? Number(booking.total_price)
          : Number(booking.base_price || 0) * nights;
      const amount = Number(effectiveVip || method === "complimentary" ? 0 : computedStayTotal);
      const reference = `HOTEL-PRECHECKIN-${reservationId}`;
      const existing = await client.query(
        `SELECT id FROM transactions WHERE transaction_reference = $1 FOR UPDATE`,
        [reference],
      );
      if (existing.rowCount === 0) {
        await client.query(
          `INSERT INTO transactions (order_id, transaction_reference, amount, currency, method, status, metadata, performed_by)
           VALUES (NULL, $1, $2, 'GHS', $3::payment_method_enum, 'completed', $4::jsonb, $5::uuid)`,
          [reference, amount.toFixed(2), method, JSON.stringify({ source: "hotel-pre-check-in", department: "hotel", departmentLabel: "Hotel", reservationId, reservationNumber: booking.reservation_number, isVip: effectiveVip, performedBy: { id: session.id, accountName: session.name, name: session.name, email: session.email, role: session.role } }), session.id],
        );
      } else {
        await client.query(
          `UPDATE transactions SET status = 'completed', method = $2::payment_method_enum, amount = $3 WHERE transaction_reference = $1`,
          [reference, method, amount.toFixed(2)],
        );
      }
      await recordFinancialLedgerEntry(client, {
        eventKey: reference,
        amount,
        direction: "credit",
        status: "posted",
        source: "hotel-pre-checkin",
        paymentMethod: method,
        entityType: "reservation",
        entityId: reservationId,
        metadata: {
          department: "hotel",
          departmentLabel: "Hotel",
          reservationNumber: booking.reservation_number,
          customerName: booking.guest_name,
          description: `Room accommodation (${booking.room_type_name || "Standard"}) · ${booking.reservation_number}`,
          items: [
            {
              name: `Room accommodation (${booking.room_type_name || "Standard"})`,
              quantity: 1,
              price: amount,
            },
          ],
          isVip: effectiveVip,
          performedBy: { id: session.id, accountName: session.name, name: session.name, email: session.email, role: session.role },
        },
      });
      return { reservationId, reference, amount, isVip: effectiveVip };
    });
    return NextResponse.json({ ...result, status: "paid_before_checkin" }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to record payment";
    if (message === "VIP_AUTHORIZATION_REQUIRED") {
      return NextResponse.json(
        { error: "An active VIP / Complimentary Authorization is required to apply the Exemption method." },
        { status: 403 },
      );
    }
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
