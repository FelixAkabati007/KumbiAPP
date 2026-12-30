import { NextRequest, NextResponse } from "next/server";
import { transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { recordFinancialLedgerEntry } from "@/lib/financial-ledger";
import { CANONICAL_PAYMENT_METHODS } from "@/lib/types/payment";
import { calculateHotelStayPricing } from "@/lib/hotels/stay-pricing";
import { getTaxConfiguration } from "@/lib/tax";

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
        `SELECT r.id, r.reservation_number, r.status, r.room_id, r.total_price, r.base_subtotal, r.discount_amount, r.tax_amount, r.tax_breakdown, r.discount_percent, r.stay_type, r.check_in_date, r.check_out_date,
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

      let amount = 0;
      let pricingBreakdown: ReturnType<typeof calculateHotelStayPricing> | null = null;
      if (!effectiveVip && method !== "complimentary") {
        const hasPersistedTax =
          booking.tax_amount != null &&
          booking.base_subtotal != null &&
          booking.total_price != null;

        const taxConfig = hasPersistedTax ? undefined : await getTaxConfiguration();
        const existingUntaxed =
          !hasPersistedTax &&
          booking.total_price != null &&
          Number.isFinite(Number(booking.total_price))
            ? Number(booking.total_price)
            : null;

        pricingBreakdown = calculateHotelStayPricing({
          basePricePerNight: Number(booking.base_price || 0),
          checkInDate: booking.check_in_date,
          checkOutDate: booking.check_out_date,
          stayType: booking.stay_type,
          discountPercent: booking.discount_percent,
          roomsCount: 1,
          taxConfig,
          existingUntaxedSubtotal: existingUntaxed,
          storedBaseSubtotal: hasPersistedTax ? Number(booking.base_subtotal) : null,
          storedDiscountAmount: hasPersistedTax ? Number(booking.discount_amount || 0) : null,
          storedTaxAmount: hasPersistedTax ? Number(booking.tax_amount) : null,
          storedTotalPrice: hasPersistedTax ? Number(booking.total_price) : null,
        });
        amount = pricingBreakdown.totalPayable;

        if (!hasPersistedTax) {
          await client.query(
            `UPDATE reservations
             SET base_subtotal = $2::numeric,
                 discount_amount = $3::numeric,
                 tax_amount = $4::numeric,
                 tax_breakdown = $5::jsonb,
                 total_price = $6::numeric,
                 paid_amount = $6::numeric,
                 updated_at = NOW()
             WHERE id = $1::uuid`,
            [
              reservationId,
              pricingBreakdown.grossSubtotal.toFixed(2),
              pricingBreakdown.discountAmount.toFixed(2),
              pricingBreakdown.taxAmount.toFixed(2),
              JSON.stringify(pricingBreakdown.taxResult.breakdown),
              amount.toFixed(2),
            ],
          );
        } else {
          await client.query(
            `UPDATE reservations SET paid_amount = $2::numeric, updated_at = NOW() WHERE id = $1::uuid`,
            [reservationId, amount.toFixed(2)],
          );
        }
      }

      const taxMeta = pricingBreakdown
        ? {
            subtotal: pricingBreakdown.taxableSubtotal,
            grossSubtotal: pricingBreakdown.grossSubtotal,
            discountAmount: pricingBreakdown.discountAmount,
            taxAmount: pricingBreakdown.taxAmount,
            taxBreakdown: pricingBreakdown.taxResult.breakdown,
            pricingMode: pricingBreakdown.taxConfig.pricingMode,
          }
        : {};

      const reference = `HOTEL-PRECHECKIN-${reservationId}`;
      const existing = await client.query(
        `SELECT id FROM transactions WHERE transaction_reference = $1 FOR UPDATE`,
        [reference],
      );
      if (existing.rowCount === 0) {
        await client.query(
          `INSERT INTO transactions (order_id, transaction_reference, amount, currency, method, status, metadata, performed_by)
           VALUES (NULL, $1, $2, 'GHS', $3::payment_method_enum, 'completed', $4::jsonb, $5::uuid)`,
          [reference, amount.toFixed(2), method, JSON.stringify({ source: "hotel-pre-check-in", department: "hotel", departmentLabel: "Hotel", reservationId, reservationNumber: booking.reservation_number, isVip: effectiveVip, ...taxMeta, performedBy: { id: session.id, accountName: session.name, name: session.name, email: session.email, role: session.role } }), session.id],
        );
      } else {
        await client.query(
          `UPDATE transactions SET status = 'completed', method = $2::payment_method_enum, amount = $3, metadata = COALESCE(metadata, '{}'::jsonb) || $4::jsonb WHERE transaction_reference = $1`,
          [reference, method, amount.toFixed(2), JSON.stringify(taxMeta)],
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
          ...taxMeta,
          performedBy: { id: session.id, accountName: session.name, name: session.name, email: session.email, role: session.role },
        },
      });
      return {
        reservationId,
        reference,
        amount,
        subtotal: pricingBreakdown?.taxableSubtotal ?? 0,
        taxAmount: pricingBreakdown?.taxAmount ?? 0,
        isVip: effectiveVip,
      };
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
