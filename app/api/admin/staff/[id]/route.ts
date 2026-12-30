import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { createAuditLog } from "@/lib/audit-logger";
import {
  isUserRole,
  normalizeStaffClassification,
  roleOperationalScopes,
  roleStaffProfileDefaults,
  validateStaffAccessProfile,
  type OperationalScope,
} from "@/lib/roles";

const VALID_ROLES = [
  "admin",
  "manager",
  "hotelManager",
  "restaurantManager",
  "operationsManager",
  "finance",
  "staff",
  "kitchen",
  "frontDesk",
  "restaurantFrontDesk",
  "waiterWaitress",
  "housekeeping",
];

const ACCEPTED_CLASSIFICATIONS = new Set([
  "reception",
  "restaurantpos",
  "waiterwaitress",
  "chef",
  "housekeeping",
  "security",
  "labour",
  "operations",
  "accountsfinance",
  "other",
  "management",
  "finance",
  "accounts",
  "waiter",
  "waitress",
  "kitchen",
  "frontdesk",
  "hotel_front_desk",
  "restaurant_front_desk",
  "pos",
  "cashier",
]);

// GET - Get staff member details
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (session.role !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await context.params;

    const result = await query(
      `SELECT 
        sp.id,
        sp.user_id,
        sp.first_name,
        sp.last_name,
        sp.business_email,
        sp.phone,
        sp.department,
        sp.position,
        COALESCE(sp.job_classification, 'other') AS job_classification,
        sp.employment_status,
        sp.hire_date,
        sp.manager_scope,
        u.role,
        sp.created_at,
        sp.updated_at
       FROM staff_profiles sp
       JOIN users u ON sp.user_id = u.id
       WHERE sp.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
    }

    return NextResponse.json(result.rows[0]);
  } catch (error) {
    console.error("Error fetching staff:", error);
    return NextResponse.json(
      { error: "Failed to fetch staff member" },
      { status: 500 }
    );
  }
}

// PATCH - Update staff member (admin only, no approval needed)
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (session.role !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await context.params;
    const body = await request.json();
    const {
      firstName,
      lastName,
      phone,
      department,
      position,
      jobClassification,
      employmentStatus,
      role,
      managerScope,
    } = body;

    if (jobClassification && !ACCEPTED_CLASSIFICATIONS.has(String(jobClassification).trim().toLowerCase())) {
      return NextResponse.json({ error: "Invalid job classification" }, { status: 400 });
    }

    if (managerScope && !["hotel", "restaurant", "general", "events", "staff", "operations"].includes(managerScope)) {
      return NextResponse.json({ error: "Invalid manager scope" }, { status: 400 });
    }

    if (role && (!isUserRole(role) || !VALID_ROLES.includes(role))) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }

    const ipAddress = request.headers.get("x-forwarded-for") || "unknown";

    // Get current staff data for comparison
    const currentResult = await query(
      `SELECT sp.*, u.role as current_role FROM staff_profiles sp
       JOIN users u ON sp.user_id = u.id
       WHERE sp.id = $1`,
      [id]
    );

    if (currentResult.rows.length === 0) {
      return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
    }

    const currentStaff = currentResult.rows[0];
    const targetRole = (role || currentStaff.current_role) as typeof VALID_ROLES[number];
    const validTargetRole = isUserRole(targetRole) ? targetRole : "staff";
    const targetDefaults = roleStaffProfileDefaults[validTargetRole];
    const roleChanged = Boolean(role && role !== currentStaff.current_role);

    const normalizedIncomingClass = jobClassification
      ? normalizeStaffClassification(String(jobClassification))
      : null;

    const effectiveDepartment = department
      ? String(department).trim()
      : roleChanged
        ? targetDefaults.department
        : null;

    const effectivePosition = position
      ? String(position).trim()
      : roleChanged
        ? targetDefaults.position
        : null;

    const effectiveClassification = normalizedIncomingClass
      ? normalizedIncomingClass
      : roleChanged
        ? targetDefaults.jobClassification
        : null;

    let effectiveScope = managerScope ? String(managerScope) : null;
    if (!effectiveScope && roleChanged) {
      const existingScope = currentStaff.manager_scope as OperationalScope | null | undefined;
      effectiveScope =
        existingScope && roleOperationalScopes[validTargetRole].includes(existingScope)
          ? existingScope
          : targetDefaults.operationalScope;
    }

    const scopeToValidate = effectiveScope ?? (currentStaff.manager_scope as string | undefined);
    const accessCheck = validateStaffAccessProfile({
      role: validTargetRole,
      classification: effectiveClassification ?? (currentStaff.job_classification as string | undefined),
      scope: scopeToValidate,
    });
    if (!accessCheck.valid) {
      return NextResponse.json(
        { error: accessCheck.errors[0] || "Invalid role and scope combination" },
        { status: 400 }
      );
    }

    const changes: Record<string, unknown> = {};

    if (role && role !== currentStaff.current_role) {
      changes.role = { from: currentStaff.current_role, to: role };
    }

    if (firstName && firstName !== currentStaff.first_name) {
      changes.first_name = { from: currentStaff.first_name, to: firstName };
    }
    if (lastName && lastName !== currentStaff.last_name) {
      changes.last_name = { from: currentStaff.last_name, to: lastName };
    }
    if (phone && phone !== currentStaff.phone) {
      changes.phone = { from: currentStaff.phone, to: phone };
    }
    if (effectiveDepartment && effectiveDepartment !== currentStaff.department) {
      changes.department = { from: currentStaff.department, to: effectiveDepartment };
    }
    if (effectivePosition && effectivePosition !== currentStaff.position) {
      changes.position = { from: currentStaff.position, to: effectivePosition };
    }
    if (effectiveClassification && effectiveClassification !== currentStaff.job_classification) {
      changes.job_classification = { from: currentStaff.job_classification, to: effectiveClassification };
    }
    if (effectiveScope && effectiveScope !== currentStaff.manager_scope) {
      changes.manager_scope = { from: currentStaff.manager_scope, to: effectiveScope };
    }
    if (employmentStatus && employmentStatus !== currentStaff.employment_status) {
      changes.employment_status = {
        from: currentStaff.employment_status,
        to: employmentStatus,
      };
    }

    const nextFirstName = typeof firstName === "string" ? firstName.trim() : "";
    const nextLastName = typeof lastName === "string" ? lastName.trim() : "";
    const hasPhoneUpdate = phone !== undefined;
    const nextPhone = typeof phone === "string" ? phone.trim() || null : null;
    const nextStatus = typeof employmentStatus === "string" ? employmentStatus.trim() : "";
    const nextIsActive = nextStatus
      ? !["terminated", "suspended"].includes(nextStatus)
      : null;

    const resolvedFirstName = nextFirstName || currentStaff.first_name;
    const resolvedLastName = nextLastName || currentStaff.last_name;
    const resolvedFullName = `${resolvedFirstName} ${resolvedLastName}`.trim();

    await transaction(async (client) => {
      await client.query(
        `UPDATE staff_profiles
         SET first_name = COALESCE($1, first_name),
             last_name = COALESCE($2, last_name),
             phone = CASE WHEN $10::boolean THEN $3 ELSE phone END,
             department = COALESCE($4, department),
             position = COALESCE($5, position),
             job_classification = COALESCE($6, job_classification),
             employment_status = COALESCE($7, employment_status),
             is_active = COALESCE($11::boolean, is_active),
             manager_scope = CASE WHEN $9::text IS NULL THEN manager_scope ELSE $9::text END,
             updated_at = NOW()
         WHERE id = $8`,
        [
          nextFirstName || null,
          nextLastName || null,
          nextPhone,
          effectiveDepartment || null,
          effectivePosition || null,
          effectiveClassification || null,
          nextStatus || null,
          id,
          effectiveScope || null,
          hasPhoneUpdate,
          nextIsActive,
        ],
      );

      if (role || nextFirstName || nextLastName || nextIsActive !== null) {
        await client.query(
          `UPDATE users
           SET role = COALESCE($1, role),
               name = COALESCE($2, name),
               is_active = COALESCE($3::boolean, is_active),
               updated_at = NOW()
           WHERE id = $4`,
          [
            role || null,
            nextFirstName || nextLastName ? resolvedFullName : null,
            nextIsActive,
            currentStaff.user_id,
          ],
        );
      }
    });

    // Log to audit trail
    await createAuditLog({
      actionType: "staff_updated",
      actorId: session.id,
      actorName: session.email,
      actorRole: session.role,
      targetStaffId: id,
      targetStaffName: `${firstName || currentStaff.first_name} ${lastName || currentStaff.last_name}`,
      changeDetails: changes,
      ipAddress,
    });

    return NextResponse.json({
      message: "Staff member updated successfully",
    });
  } catch (error) {
    console.error("Error updating staff:", error);
    return NextResponse.json(
      { error: "Failed to update staff member" },
      { status: 500 }
    );
  }
}

// DELETE - Delete staff member (admin only, no approval needed)
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!["admin", "manager"].includes(session.role)) {
      return NextResponse.json({ error: "Only Admin or General Manager can deactivate staff accounts directly" }, { status: 403 });
    }

    const { id } = await context.params;
    const body = await request.json().catch(() => null) as { reason?: string } | null;
    const reason = body?.reason?.trim() || "";
    if (reason.length < 10 || reason.length > 10000) {
      return NextResponse.json({ error: "A deactivation reason of at least 10 characters is required" }, { status: 400 });
    }
    const ipAddress = request.headers.get("x-forwarded-for") || "unknown";

    // Get staff data before deletion
    const staffResult = await query(
      `SELECT sp.*, u.id as user_id FROM staff_profiles sp
       JOIN users u ON sp.user_id = u.id
       WHERE sp.id = $1`,
      [id]
    );

    if (staffResult.rows.length === 0) {
      return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
    }

    const staff = staffResult.rows[0];

    // Soft delete or hard delete based on requirements
    await transaction(async (client) => {
      await client.query(
        `UPDATE staff_profiles 
         SET is_active = false, employment_status = 'terminated', updated_at = NOW()
         WHERE id = $1`,
        [id]
      );
      if (staff.user_id) {
        await client.query(
          `UPDATE users SET is_active = false, updated_at = NOW() WHERE id = $1`,
          [staff.user_id]
        );
      }
    });

    // Log to audit trail
    await createAuditLog({
      actionType: "staff_deleted",
      actorId: session.id,
      actorName: session.email,
      actorRole: session.role,
      targetStaffId: id,
      targetStaffName: `${staff.first_name} ${staff.last_name}`,
      changeDetails: {
        email: staff.business_email,
        department: staff.department,
        position: staff.position,
        directDeactivation: true,
      },
      reason,
      ipAddress,
    });

    return NextResponse.json({
      message: "Staff member deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting staff:", error);
    return NextResponse.json(
      { error: "Failed to delete staff member" },
      { status: 500 }
    );
  }
}
