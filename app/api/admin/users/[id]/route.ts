import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { updateSystemState } from "@/lib/system-sync";
import { isUserRole } from "@/lib/roles";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const { id } = await params;
    const body = (await request.json()) as Record<string, unknown>;
    const role = typeof body.role === "string" ? body.role : undefined;
    const name = typeof body.name === "string" ? body.name.trim() : undefined;
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : undefined;

    if (role && !isUserRole(role)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }

    // Validate input (basic)
    if (!role && !name && !email) {
      return NextResponse.json(
        { error: "No fields to update" },
        { status: 400 }
      );
    }

    // Build query dynamically
    const updates: string[] = [];
    const values: unknown[] = [];
    let queryIndex = 1;

    if (role) {
      updates.push(`role = $${queryIndex++}`);
      values.push(role);
    }
    if (name) {
      updates.push(`name = $${queryIndex++}`);
      values.push(name);
    }
    if (email) {
      updates.push(`email = $${queryIndex++}`);
      values.push(email);
    }

    // Add ID as the last parameter
    values.push(id);

    const updateQuery = `
      UPDATE users 
      SET ${updates.join(", ")}, updated_at = NOW() 
      WHERE id = $${queryIndex} 
      RETURNING id, email, name, role
    `;

    const updatedUser = await transaction(async (client) => {
      const result = await client.query(updateQuery, values);
      if (result.rowCount === 0) return null;

      if (name || email) {
        const parts = name ? name.split(/\s+/).filter(Boolean) : [];
        const firstName = parts[0] || null;
        const lastName = parts.slice(1).join(" ") || (name ? "Staff" : null);
        await client.query(
          `UPDATE staff_profiles
           SET first_name = COALESCE($1, first_name),
               last_name = COALESCE($2, last_name),
               business_email = COALESCE($3, business_email),
               updated_at = NOW()
           WHERE user_id = $4`,
          [firstName, lastName, email || null, id]
        );
      }

      return result.rows[0];
    });

    if (!updatedUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Audit Log
    await logAudit({
      action: "UPDATE_USER",
      entityType: "USER",
      entityId: id,
      details: { updates: body, previous: "unknown" }, // Ideally we'd fetch previous state first
      performedBy: session.id,
      ipAddress: request.headers.get("x-forwarded-for") || "unknown",
    });

    // Trigger Sync
    await updateSystemState("users");

    return NextResponse.json({ success: true, user: updatedUser });
  } catch (error) {
    console.error("Failed to update user:", error);
    return NextResponse.json(
      { error: "Failed to update user" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const { id } = await params;

    // Prevent self-deletion
    if (id === session.id) {
      return NextResponse.json(
        { error: "Cannot delete your own account" },
        { status: 400 }
      );
    }

    const result = await query(
      "SELECT id, email FROM users WHERE id = $1",
      [id]
    );

    if (result.rowCount === 0) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Keep a permanent tombstone before removing the user so the deleted
    // business email can never authenticate again if recreated later.
    await query(
      `INSERT INTO deleted_staff_accounts (email, deleted_user_id, deleted_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING`,
      [result.rows[0].email, result.rows[0].id, session.id]
    );

    await query("DELETE FROM users WHERE id = $1", [id]);

    if (result.rowCount === 0) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Audit Log
    await logAudit({
      action: "DELETE_USER",
      entityType: "USER",
      entityId: id,
      details: { email: result.rows[0].email },
      performedBy: session.id,
      ipAddress: request.headers.get("x-forwarded-for") || "unknown",
    });

    // Trigger Sync
    await updateSystemState("users");

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to delete user:", error);
    return NextResponse.json(
      { error: "Failed to delete user" },
      { status: 500 }
    );
  }
}
