import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";

const guestPatchSchema = z.object({
  firstName: z.string().trim().min(1).max(120).optional(),
  lastName: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(180).optional().or(z.literal("")).nullable(),
  phone: z.string().trim().max(60).optional().nullable(),
  idType: z.string().trim().max(60).optional().nullable(),
  idNumber: z.string().trim().max(120).optional().nullable(),
  country: z.string().trim().max(100).optional().nullable(),
  address: z.string().trim().max(255).optional().nullable(),
  emergencyContact: z.string().trim().max(255).optional().nullable(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { session, error } = await requirePermission("reservations");
    if (error) return error;

    const { id } = await context.params;
    const raw = await request.json().catch(() => null);
    const parsed = guestPatchSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid guest profile details" },
        { status: 400 },
      );
    }

    const d = parsed.data;
    const fields: string[] = [];
    const values: (string | null)[] = [];
    const addField = (col: string, val: string | null | undefined) => {
      if (val !== undefined) {
        values.push(val === "" ? null : val);
        fields.push(`${col} = $${values.length}`);
      }
    };

    addField("first_name", d.firstName);
    addField("last_name", d.lastName === null ? "" : d.lastName);
    addField("email", d.email);
    addField("phone", d.phone);
    addField("id_type", d.idType);
    addField("id_number", d.idNumber);
    addField("country", d.country);
    addField("address", d.address);
    addField("emergency_contact", d.emergencyContact);

    if (fields.length === 0) {
      return NextResponse.json({ error: "No fields provided to update" }, { status: 400 });
    }

    values.push(id);
    const res = await query(
      `UPDATE guests SET ${fields.join(", ")} WHERE id = $${values.length} RETURNING *`,
      values,
    );

    if (res.rows.length === 0) {
      return NextResponse.json({ error: "Guest not found" }, { status: 404 });
    }

    await logAudit({
      performedBy: session.id,
      action: "UPDATE_GUEST_PROFILE",
      entityType: "GUEST",
      entityId: String(id),
      details: d,
      ipAddress: request.headers.get("x-forwarded-for") || "unknown",
    }).catch(() => undefined);

    return NextResponse.json(res.rows[0]);
  } catch (error) {
    console.error("Error updating guest profile:", error);
    return NextResponse.json(
      { error: "Failed to update guest profile" },
      { status: 500 },
    );
  }
}
