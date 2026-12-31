import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { calculateHotelStayPricing } from "@/lib/hotels/stay-pricing";
import { getTaxConfiguration } from "@/lib/tax";

export async function POST(request: NextRequest) {
  try {
    const { session, error } = await requirePermission("reservations");
    if (error) return error;
    const body = await request.json();
    const { guestId, roomTypeId, checkInDate, checkOutDate, numberOfGuests = 1, roomCount, source = "walk_in", stayType } = body;
    const count = Number(roomCount);
    if (!guestId || !roomTypeId || !checkInDate || !checkOutDate || !Number.isInteger(count) || count < 2 || count > 20) return NextResponse.json({ error: "A group booking requires between 2 and 20 rooms" }, { status: 400 });
    const roomTypeRes = await query<{ base_price: string; name: string }>(
      `SELECT base_price, name FROM room_types WHERE id = $1 AND is_active = true`,
      [roomTypeId],
    );
    const roomType = roomTypeRes.rows[0];
    if (!roomType) return NextResponse.json({ error: "Room type is not available" }, { status: 409 });
    const resolvedStayType = stayType === "short_stay" || /short/i.test(roomType.name || "") ? "short_stay" : "overnight";
    const checkInDt = new Date(checkInDate);
    const checkOutDt = new Date(checkOutDate);
    if (resolvedStayType === "short_stay" ? checkInDate !== checkOutDate : checkOutDt <= checkInDt) {
      return NextResponse.json({ error: resolvedStayType === "short_stay" ? "Short stays must use the same calendar date" : "Check-out must be after check-in" }, { status: 400 });
    }
    const taxConfig = await getTaxConfiguration();
    const perRoomPricing = calculateHotelStayPricing({
      basePricePerNight: Number(roomType.base_price),
      checkInDate,
      checkOutDate,
      stayType: resolvedStayType,
      roomsCount: 1,
      taxConfig,
    });
    const groupPricing = calculateHotelStayPricing({
      basePricePerNight: Number(roomType.base_price),
      checkInDate,
      checkOutDate,
      stayType: resolvedStayType,
      roomsCount: count,
      taxConfig,
    });
    const perRoomTotal = perRoomPricing.totalPayable;
    const serverGroupTotal = groupPricing.totalPayable;

    const result = await transaction(async (client) => {
      await client.query(`SELECT id FROM room_types WHERE id = $1 FOR UPDATE`, [roomTypeId]);
      const available = await client.query(`SELECT ((SELECT COUNT(*) FROM rooms WHERE room_type_id = $3 AND is_active = true AND LOWER(TRIM(COALESCE(status, ''))) NOT IN ('maintenance', 'out_of_order')) - (SELECT COUNT(*) FROM reservations WHERE room_type_id = $3 AND status IN ('confirmed', 'pending', 'checked_in') AND check_in_date < $2 AND check_out_date > $1)) AS available`, [checkInDate, checkOutDate, roomTypeId]);
      if (Number(available.rows[0]?.available ?? 0) < count) {
        throw Object.assign(new Error(`Only ${Math.max(0, Number(available.rows[0]?.available ?? 0))} rooms are available for these dates`), { status: 409 });
      }
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('kumbiapp-group-booking-number'))`);
      const ref = await client.query(`SELECT 'GRP' || TO_CHAR(CURRENT_DATE, 'YYYYMMDD') || LPAD((COUNT(*) + 1)::text, 4, '0') AS reference FROM booking_groups WHERE created_at::date = CURRENT_DATE`);
      const bookingReference = ref.rows[0].reference;
      const group = await client.query(
        `INSERT INTO booking_groups (booking_reference, primary_guest_id, check_in_date, check_out_date, total_price, created_by, base_subtotal, tax_amount, tax_breakdown)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING *`,
        [bookingReference, guestId, checkInDate, checkOutDate, serverGroupTotal, session.id, groupPricing.grossSubtotal, groupPricing.taxAmount, JSON.stringify(groupPricing.taxResult.breakdown)]
      );
      const reservations = [];
      for (let index = 0; index < count; index++) {
        const reservationNumber = `${bookingReference}-${String(index + 1).padStart(2, "0")}`;
        const inserted = await client.query(
          `INSERT INTO reservations (reservation_number, guest_id, room_type_id, check_in_date, check_out_date, number_of_guests, total_price, source, created_by, booking_group_id, stay_type, status, base_subtotal, discount_amount, tax_amount, tax_breakdown)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'confirmed', $12, 0, $13, $14::jsonb) RETURNING *`,
          [reservationNumber, guestId, roomTypeId, checkInDate, checkOutDate, numberOfGuests, perRoomTotal, source, session.id, group.rows[0].id, resolvedStayType, perRoomPricing.grossSubtotal, perRoomPricing.taxAmount, JSON.stringify(perRoomPricing.taxResult.breakdown)]
        );
        reservations.push(inserted.rows[0]);
      }
      return { group: group.rows[0], reservations };
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if ((error as { status?: number })?.status === 409) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Insufficient room availability" },
        { status: 409 }
      );
    }
    console.error("Error creating group reservation:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to create group reservation" }, { status: 500 });
  }
}
