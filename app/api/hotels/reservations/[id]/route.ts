import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";

// Get a specific reservation
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { error } = await requirePermission("reservations");
    if (error) return error;

    const { id } = await context.params;

    const result = await query(
      `
      SELECT r.*, g.first_name, g.last_name, g.email, g.phone, rt.name as room_type_name
      FROM reservations r
      JOIN guests g ON r.guest_id = g.id
      JOIN room_types rt ON r.room_type_id = rt.id
      WHERE r.id = $1
      `,
      [id]
    );

    if (result.rows.length === 0) {
      return NextResponse.json(
        { error: "Reservation not found" },
        { status: 404 }
      );
    }

    return NextResponse.json(result.rows[0]);
  } catch (error) {
    console.error("Error fetching reservation:", error);
    return NextResponse.json(
      { error: "Failed to fetch reservation" },
      { status: 500 }
    );
  }
}

const ALLOWED_RESERVATION_STATUSES = new Set([
  "pending",
  "confirmed",
  "checked_in",
  "checked_out",
  "cancelled",
  "no_show",
]);

// Update reservation
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { session, error } = await requirePermission("reservations");
    if (error) return error;

    const { id } = await context.params;
    const { status, roomId, totalPrice, paidAmount, specialRequests } =
      await request.json();

    const isReservationFinanceManager = ["admin", "manager", "hotelManager"].includes(session.role);
    if (!isReservationFinanceManager && (totalPrice !== undefined || paidAmount !== undefined)) {
      return NextResponse.json(
        { error: "Only Admins, General Managers, or Hotel Managers can manually adjust reservation billing totals." },
        { status: 403 },
      );
    }
    if (status !== undefined) {
      if (!ALLOWED_RESERVATION_STATUSES.has(String(status))) {
        return NextResponse.json({ error: "Invalid reservation status" }, { status: 400 });
      }
      if (!isReservationFinanceManager && !["confirmed", "pending", "cancelled"].includes(String(status))) {
        return NextResponse.json(
          { error: "Use the Check-In / Check-Out desk to transition stays to checked_in or checked_out." },
          { status: 403 },
        );
      }
    }

    let sql = `UPDATE reservations SET updated_at = NOW()`;
    const values: (string | number | null)[] = [];

    if (status) {
      values.push(status);
      sql += `, status = $${values.length}`;
    }

    if (roomId) {
      values.push(roomId);
      sql += `, room_id = $${values.length}`;
    }

    if (totalPrice !== undefined) {
      values.push(totalPrice);
      sql += `, total_price = $${values.length}`;
    }

    if (paidAmount !== undefined) {
      values.push(paidAmount);
      sql += `, paid_amount = $${values.length}`;
    }

    if (specialRequests !== undefined) {
      values.push(specialRequests);
      sql += `, special_requests = $${values.length}`;
    }

    values.push(id);
    sql += ` WHERE id = $${values.length} RETURNING *`;

    const result = await query(sql, values);

    if (result.rows.length === 0) {
      return NextResponse.json(
        { error: "Reservation not found" },
        { status: 404 }
      );
    }

    await logAudit({
      performedBy: session.id,
      action: "UPDATE_RESERVATION",
      entityType: "RESERVATION",
      entityId: String(id),
      details: { status, roomId, totalPrice, paidAmount, specialRequests },
      ipAddress: request.headers.get("x-forwarded-for") || "unknown",
    }).catch(() => undefined);

    return NextResponse.json(result.rows[0]);
  } catch (error) {
    console.error("Error updating reservation:", error);
    return NextResponse.json(
      { error: "Failed to update reservation" },
      { status: 500 }
    );
  }
}

// Cancel reservation
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { session, error } = await requirePermission("reservations");
    if (error) return error;

    const { id } = await context.params;
    const outcome = await transaction(async (client) => {
      const existing = await client.query(
        `SELECT id, status, room_id, guest_id FROM reservations WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!existing.rows[0]) return { kind: "missing" as const };
      if (!["confirmed", "pending"].includes(existing.rows[0].status)) {
        return { kind: "conflict" as const, status: existing.rows[0].status };
      }
      const updated = await client.query(
        `UPDATE reservations SET status = 'cancelled', updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id],
      );
      if (existing.rows[0].room_id) {
        await client.query(
          `UPDATE rooms SET status = 'available', current_guest_id = NULL, updated_at = NOW()
           WHERE id = $1 AND current_guest_id = $2`,
          [existing.rows[0].room_id, existing.rows[0].guest_id],
        );
      }
      await client.query(
        `INSERT INTO reservation_cancellations (reservation_id, cancelled_by, reason) VALUES ($1, $2, $3)`,
        [id, session.id, "Cancelled by Front Desk"],
      ).catch(() => undefined);
      return { kind: "cancelled" as const, reservation: updated.rows[0] };
    });

    if (outcome.kind === "missing") {
      return NextResponse.json({ error: "Reservation not found" }, { status: 404 });
    }
    if (outcome.kind === "conflict") {
      return NextResponse.json(
        { error: `Reservation is already ${outcome.status}` },
        { status: 409 },
      );
    }

    return NextResponse.json({
      message: "Reservation cancelled successfully",
      persisted: true,
      status: "cancelled",
      reservation: outcome.reservation,
    });
  } catch (error) {
    console.error("Error cancelling reservation:", error);
    return NextResponse.json(
      { error: "Failed to cancel reservation" },
      { status: 500 }
    );
  }
}
