import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { z } from "zod";
import { isShortStayRoomType, SHORT_STAY_ROOM_NUMBERS } from "@/lib/hotels/short-stay";
import { calculateHotelStayPricing } from "@/lib/hotels/stay-pricing";
import { getTaxConfiguration } from "@/lib/tax";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";

let shortStaySchemaReady: Promise<void> | null = null;

async function ensureShortStaySchema() {
  if (!shortStaySchemaReady) {
    shortStaySchemaReady = query(`
      ALTER TABLE reservations
        ADD COLUMN IF NOT EXISTS stay_type VARCHAR(20) NOT NULL DEFAULT 'overnight',
        ADD COLUMN IF NOT EXISTS check_in_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS checkout_due_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS overstay_started_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS base_subtotal NUMERIC(12, 2),
        ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2),
        ADD COLUMN IF NOT EXISTS tax_breakdown JSONB
    `).then(() => undefined);
  }
  return shortStaySchemaReady;
}

const reservationSchema = z.object({
  guestId: z.string().uuid(),
  roomTypeId: z.string().uuid(),
  checkInDate: z.coerce.date(),
  checkOutDate: z.coerce.date(),
  numberOfGuests: z.coerce.number().int().min(1).max(50).default(1),
  specialRequests: z.string().max(2000).optional(),
  source: z.string().max(50).optional(),
  promoCode: z.string().max(50).optional(),
  discountPercent: z.coerce.number().min(0).max(100).default(0),
  createdBy: z.string().uuid().optional(),
  stayType: z.enum(["overnight", "short_stay"]).optional(),
});

// Get all reservations with optional filtering
export async function GET(request: NextRequest) {
  try {
    const { error } = await requirePermission("reservations");
    if (error) return error;

    const searchParams = request.nextUrl.searchParams;
    const status = searchParams.get("status");
    const guestId = searchParams.get("guestId");
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");

    let sql = `
      SELECT r.*, bg.booking_reference as group_booking_reference,
             g.first_name, g.last_name, g.email, g.phone,
             rt.name as room_type_name,
             rt.base_price,
             rm.room_number AS assigned_room_number,
             rm.floor AS assigned_room_floor,
             EXISTS (
               SELECT 1 FROM transactions t
               WHERE t.transaction_reference = 'HOTEL-PRECHECKIN-' || r.id::text
                 AND t.status = 'completed'
             ) AS precheckin_paid,
             (
               SELECT t.method::text FROM transactions t
               WHERE t.transaction_reference = 'HOTEL-PRECHECKIN-' || r.id::text
                 AND t.status = 'completed'
               ORDER BY t.created_at DESC
               LIMIT 1
             ) AS precheckin_payment_method,
             COALESCE(ca.id, NULL) AS vip_authorization_id,
             COALESCE(ca.room_waived, false) AS vip_room_waived,
             COALESCE(ca.folio_waived, false) AS vip_folio_waived,
             ca.scope AS vip_scope,
             ca.reason AS vip_reason,
             ca.ceo_reference AS vip_ceo_reference,
             ca.valid_until AS vip_valid_until,
             (ca.id IS NOT NULL AND ca.room_waived = true) AS is_vip,
             unlinked_ca.id AS unlinked_vip_authorization_id,
             unlinked_ca.scope AS unlinked_vip_scope,
             unlinked_ca.reason AS unlinked_vip_reason,
             unlinked_ca.ceo_reference AS unlinked_vip_ceo_reference,
             unlinked_ca.valid_until AS unlinked_vip_valid_until,
             COALESCE(unlinked_ca.room_waived, unlinked_ca.scope IN ('hotel', 'both')) AS unlinked_vip_room_waived
      FROM reservations r
      LEFT JOIN booking_groups bg ON bg.id = r.booking_group_id
      JOIN guests g ON r.guest_id = g.id
      JOIN room_types rt ON r.room_type_id = rt.id
      LEFT JOIN rooms rm ON r.room_id = rm.id
      LEFT JOIN LATERAL (
        SELECT id, scope, room_waived, folio_waived, reason, ceo_reference, valid_until
        FROM complimentary_authorizations
        WHERE reservation_id = r.id
          AND status = 'active'
          AND valid_from <= now()
          AND valid_until > now()
        ORDER BY created_at DESC
        LIMIT 1
      ) ca ON true
      LEFT JOIN LATERAL (
        SELECT id, scope, room_waived, reason, ceo_reference, valid_until
        FROM complimentary_authorizations
        WHERE reservation_id IS NULL
          AND status = 'active'
          AND valid_from <= now()
          AND valid_until > now()
          AND scope IN ('hotel', 'both')
          AND LOWER(TRIM(guest_name)) = LOWER(TRIM(concat_ws(' ', g.first_name, g.last_name)))
        ORDER BY created_at DESC
        LIMIT 1
      ) unlinked_ca ON true
    `;
    const params: (string | undefined)[] = [];
    const conditions: string[] = [];

    if (status) {
      conditions.push(`r.status = $${params.length + 1}`);
      params.push(status);
    }

    if (guestId) {
      conditions.push(`r.guest_id = $${params.length + 1}`);
      params.push(guestId);
    }

    if (startDate) {
      conditions.push(`r.check_in_date >= $${params.length + 1}`);
      params.push(startDate);
    }

    if (endDate) {
      conditions.push(`r.check_out_date <= $${params.length + 1}`);
      params.push(endDate);
    }

    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(" AND ")}`;
    }

    sql += ` ORDER BY r.check_in_date DESC LIMIT 500`;

    const result = await query(sql, params);
    return NextResponse.json(result.rows, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    });
  } catch (error) {
    console.error("Error fetching reservations:", error);
    return NextResponse.json(
      { error: "Failed to fetch reservations" },
      { status: 500 }
    );
  }
}

// Create a new reservation
  export async function POST(request: NextRequest) {
  try {
    const { session, error } = await requirePermission("reservations");
    if (error) return error;

    await ensureShortStaySchema();
    const parsed = reservationSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid reservation details" }, { status: 400 });
    }
    const { guestId, roomTypeId, numberOfGuests, specialRequests, source, promoCode, discountPercent, createdBy } = parsed.data;
    if (discountPercent > 0 && !["admin", "manager", "hotelManager"].includes(session.role)) {
      return NextResponse.json(
        { error: "Only Admins, General Managers, or Hotel Managers can apply reservation discounts." },
        { status: 403 },
      );
    }
    const { checkInDate, checkOutDate } = parsed.data;
    const checkInDay = checkInDate.toISOString().slice(0, 10);
    const checkOutDay = checkOutDate.toISOString().slice(0, 10);
    const roomTypeNameResult = await query<{ name: string }>(`SELECT name FROM room_types WHERE id = $1 AND is_active = true`, [roomTypeId]);
    const roomTypeName = roomTypeNameResult.rows[0]?.name;
    const isShortStay = parsed.data.stayType === "short_stay" || isShortStayRoomType(roomTypeName);
    const shortStayRoomNumbers = Array.from(SHORT_STAY_ROOM_NUMBERS);
    if (isShortStay && checkInDay !== checkOutDay) {
      return NextResponse.json({ error: "Short time bookings must use the same check-in and check-out date." }, { status: 400 });
    }
    if (!isShortStay && checkOutDate <= checkInDate) {
      return NextResponse.json({ error: "Check-out must be after check-in" }, { status: 400 });
    }
    const rateResult = await query<{ base_price: string }>(`SELECT base_price FROM room_types WHERE id = $1 AND is_active = true`, [roomTypeId]);
    const basePrice = Number(rateResult.rows[0]?.base_price);
    if (!Number.isFinite(basePrice)) {
      return NextResponse.json({ error: "Room type is not available" }, { status: 409 });
    }
    const taxConfig = await getTaxConfiguration();
    const stayPricing = calculateHotelStayPricing({
      basePricePerNight: basePrice,
      checkInDate,
      checkOutDate,
      stayType: isShortStay ? "short_stay" : "overnight",
      discountPercent,
      roomsCount: 1,
      taxConfig,
    });
    const totalPrice = stayPricing.totalPayable;

    const canonicalNow = await getCanonicalTransactionTimestamp();
    const result = await transaction(async (client) => {
      // Lock the room type row and verify net available capacity (including unassigned overlapping bookings) atomically.
      await client.query(`SELECT id FROM room_types WHERE id = $1 FOR UPDATE`, [roomTypeId]);
      const availability = await client.query<{ available: string }>(
        isShortStay
          ? `SELECT COUNT(*) AS available FROM (
               SELECT r.id
               FROM rooms r
               WHERE r.room_type_id = $1
                 AND r.room_number = ANY($2::text[])
                 AND COALESCE(r.is_active, true) = true
                 AND (
                   LOWER(TRIM(COALESCE(r.status, ''))) = 'available'
                   OR (
                     LOWER(TRIM(COALESCE(r.status, ''))) = 'occupied'
                     AND NOT EXISTS (
                       SELECT 1 FROM reservations existing
                       WHERE existing.room_id = r.id
                         AND existing.status IN ('confirmed', 'pending', 'checked_in')
                     )
                   )
                 )
               LIMIT GREATEST(0, (
                 (SELECT COUNT(*)
                  FROM rooms r2
                  WHERE r2.room_type_id = $1
                    AND r2.room_number = ANY($2::text[])
                    AND COALESCE(r2.is_active, true) = true
                    AND (
                      LOWER(TRIM(COALESCE(r2.status, ''))) = 'available'
                      OR (
                        LOWER(TRIM(COALESCE(r2.status, ''))) = 'occupied'
                        AND NOT EXISTS (
                          SELECT 1 FROM reservations ex_occ
                          WHERE ex_occ.room_id = r2.id
                            AND ex_occ.status IN ('confirmed', 'pending', 'checked_in')
                        )
                      )
                    ))
                 -
                 (SELECT COUNT(*)
                  FROM reservations ex_unassigned
                  WHERE ex_unassigned.room_type_id = $1
                    AND ex_unassigned.room_id IS NULL
                    AND ex_unassigned.status IN ('confirmed', 'pending', 'checked_in')
                    AND ex_unassigned.check_in_date = $3::date)
               ))
             ) available_short_stay_rooms`
          : `SELECT COUNT(*) AS available FROM (
               SELECT r.id
               FROM rooms r
               WHERE r.room_type_id = $3
                 AND r.is_active = true
                 AND LOWER(TRIM(COALESCE(r.status, ''))) NOT IN ('maintenance', 'out_of_order')
                 AND NOT EXISTS (
                   SELECT 1 FROM reservations existing
                   WHERE existing.room_id = r.id
                     AND existing.status IN ('confirmed', 'pending', 'checked_in')
                     AND existing.check_in_date < $2
                     AND existing.check_out_date > $1
                 )
               LIMIT GREATEST(0, (
                 (SELECT COUNT(*)
                  FROM rooms r2
                  WHERE r2.room_type_id = $3
                    AND r2.is_active = true
                    AND LOWER(TRIM(COALESCE(r2.status, ''))) NOT IN ('maintenance', 'out_of_order'))
                 -
                 (SELECT COUNT(*)
                  FROM reservations ex2
                  WHERE ex2.room_type_id = $3
                    AND ex2.status IN ('confirmed', 'pending', 'checked_in')
                    AND ex2.check_in_date < $2
                    AND ex2.check_out_date > $1)
               ))
             ) available_rooms`,
        isShortStay ? [roomTypeId, shortStayRoomNumbers, checkInDay] : [checkInDate, checkOutDate, roomTypeId]
      );
      if (Number(availability.rows[0]?.available ?? 0) <= 0) {
        throw Object.assign(new Error("No rooms are available for the selected dates"), { status: 409 });
      }

      await client.query(`SELECT pg_advisory_xact_lock(hashtext('kumbiapp-reservation-number'))`);
      const reservationNumberResult = await client.query(`SELECT 'RES' || TO_CHAR($1::timestamptz AT TIME ZONE 'Africa/Accra', 'YYYYMMDD') || LPAD((COUNT(*) + 1)::text, 5, '0') AS number FROM reservations WHERE created_at::date = ($1::timestamptz AT TIME ZONE 'Africa/Accra')::date`, [canonicalNow]);
      const reservationNumber = reservationNumberResult.rows[0]?.number;
      if (!reservationNumber) throw new Error("Unable to generate reservation number");

      const inserted = await client.query(
        `INSERT INTO reservations (reservation_number, guest_id, room_type_id, check_in_date, check_out_date, number_of_guests, total_price, base_subtotal, discount_amount, tax_amount, tax_breakdown, special_requests, source, promo_code, discount_percent, created_by, stay_type, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $15, $16, $17, $18::jsonb, $8, $9, $10, $11, $12, $13, 'confirmed', $14::timestamptz, $14::timestamptz) RETURNING *`,
        [reservationNumber, guestId, roomTypeId, checkInDate, checkOutDate, numberOfGuests || 1, totalPrice || 0, specialRequests || null, source || "walk_in", promoCode || null, discountPercent || 0, session.id, isShortStay ? "short_stay" : "overnight", canonicalNow, stayPricing.grossSubtotal, stayPricing.discountAmount, stayPricing.taxAmount, JSON.stringify(stayPricing.taxResult.breakdown)]
      );

      await client.query(
        `INSERT INTO hotel_activity_ledger (event_type, entity_type, entity_id, reservation_id, guest_id, amount, description, metadata, created_at)
         VALUES ('booking_created', 'reservation', $1, $1, $2, $3, $4, $5, $6::timestamptz)`,
        [String(inserted.rows[0].id), inserted.rows[0].guest_id, Number(inserted.rows[0].total_price) || 0, `Booking ${reservationNumber} created`, JSON.stringify({ source: "hotel", reservationNumber, sourceChannel: source || "walk_in" }), canonicalNow]
      );
      return inserted.rows[0];
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if ((error as { status?: number })?.status === 409) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "No rooms are available for the selected dates" },
        { status: 409 }
      );
    }
    console.error("[v0] Error creating reservation:", error);
    return NextResponse.json(
      { error: process.env.NODE_ENV === "development" && error instanceof Error ? error.message : "Failed to create reservation" },
      { status: 500 }
    );
  }
}
