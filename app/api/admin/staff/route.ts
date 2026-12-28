import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { hashPassword } from "@/lib/auth";
import { createAuditLog } from "@/lib/audit-logger";
import { validatePasswordComplexity } from "@/lib/password-manager";
import { v4 as uuidv4 } from "uuid";
import {
  isUserRole,
  normalizeStaffClassification,
  roleStaffProfileDefaults,
  validateStaffAccessProfile,
} from "@/lib/roles";

const VALID_ROLES = ["admin", "manager", "hotelManager", "restaurantManager", "operationsManager", "finance", "staff", "kitchen", "frontDesk", "restaurantFrontDesk", "waiterWaitress", "housekeeping"] as const;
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

// GET - List all staff members
export async function GET(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Staff Accounts is strictly restricted to Administrators.
    if (session.role !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const url = new URL(request.url);
    const limit = parseInt(url.searchParams.get("limit") || "50");
    const offset = parseInt(url.searchParams.get("offset") || "0");
    const department = url.searchParams.get("department");
    const status = url.searchParams.get("status");

    // Staff Accounts is an administrative directory: hidden/inactive records remain
    // visible so administrators can restore, audit, or manage them explicitly.
    const whereConditions: string[] = [];
    const params: (string | number)[] = [];
    let paramCount = 1;

    if (department) {
      whereConditions.push(`sp.department = $${paramCount}`);
      params.push(department);
      paramCount++;
    }

    if (status) {
      whereConditions.push(`sp.employment_status = $${paramCount}`);
      params.push(status);
      paramCount++;
    }

    const whereClause = whereConditions.length > 0 ? whereConditions.join(" AND ") : "TRUE";

    const result = await query(
      `WITH synced_profiles AS (
        INSERT INTO staff_profiles (
          user_id,
          first_name,
          last_name,
          business_email,
          department,
          position,
          job_classification,
          employment_status,
          is_active,
          password_hash,
          manager_scope,
          event_scope
        )
        SELECT
          u.id,
          COALESCE(NULLIF(SPLIT_PART(TRIM(COALESCE(u.name, u.email)), ' ', 1), ''), 'System') AS first_name,
          CASE
            WHEN POSITION(' ' IN TRIM(COALESCE(u.name, ''))) > 0
              THEN COALESCE(NULLIF(TRIM(SUBSTRING(TRIM(u.name) FROM POSITION(' ' IN TRIM(u.name)) + 1)), ''), 'Staff')
            ELSE 'Staff'
          END AS last_name,
          LOWER(TRIM(u.email)) AS business_email,
          CASE
            WHEN u.role::text = 'admin' THEN 'Administration'
            WHEN u.role::text = 'manager' THEN 'Management'
            WHEN u.role::text = 'finance' THEN 'Finance'
            WHEN u.role::text = 'operationsManager' THEN 'Operations'
            WHEN u.role::text IN ('hotelManager', 'frontDesk', 'housekeeping') THEN 'Hotel'
            ELSE 'Restaurant'
          END AS department,
          CASE
            WHEN u.role::text = 'admin' THEN 'System Administrator'
            WHEN u.role::text = 'manager' THEN 'General Manager'
            WHEN u.role::text = 'finance' THEN 'Finance Officer'
            WHEN u.role::text = 'operationsManager' THEN 'Operations Manager'
            WHEN u.role::text = 'hotelManager' THEN 'Hotel Manager'
            WHEN u.role::text = 'restaurantManager' THEN 'Restaurant Manager'
            WHEN u.role::text = 'frontDesk' THEN 'Hotel Front Desk'
            WHEN u.role::text = 'restaurantFrontDesk' THEN 'Restaurant Front Desk'
            WHEN u.role::text = 'housekeeping' THEN 'Housekeeping'
            WHEN u.role::text = 'kitchen' THEN 'Chef / Kitchen'
            WHEN u.role::text = 'waiterWaitress' THEN 'Waiter / Waitress'
            ELSE 'Staff'
          END AS position,
          CASE
            WHEN u.role::text = 'finance' THEN 'accountsFinance'
            WHEN u.role::text = 'operationsManager' THEN 'operations'
            WHEN u.role::text IN ('frontDesk', 'hotelManager') THEN 'reception'
            WHEN u.role::text = 'restaurantFrontDesk' THEN 'restaurantPos'
            WHEN u.role::text = 'waiterWaitress' THEN 'waiterWaitress'
            WHEN u.role::text = 'kitchen' THEN 'chef'
            WHEN u.role::text = 'housekeeping' THEN 'housekeeping'
            ELSE 'other'
          END AS job_classification,
          CASE WHEN COALESCE(u.is_active, true) THEN 'active' ELSE 'terminated' END AS employment_status,
          COALESCE(u.is_active, true) AS is_active,
          COALESCE(NULLIF(u.password_hash, ''), '!unusable') AS password_hash,
          CASE
            WHEN u.role::text IN ('hotelManager', 'frontDesk', 'housekeeping') THEN 'hotel'
            WHEN u.role::text IN ('restaurantManager', 'restaurantFrontDesk', 'waiterWaitress', 'kitchen') THEN 'restaurant'
            WHEN u.role::text = 'operationsManager' THEN 'operations'
            WHEN u.role::text = 'staff' THEN 'staff'
            ELSE 'general'
          END AS manager_scope,
          'restaurant' AS event_scope
        FROM users u
        WHERE NOT EXISTS (
          SELECT 1
          FROM staff_profiles existing_sp
          WHERE existing_sp.user_id = u.id
             OR LOWER(existing_sp.business_email) = LOWER(TRIM(u.email))
        )
        ON CONFLICT DO NOTHING
        RETURNING
          id, user_id, first_name, last_name, business_email, phone,
          department, position, job_classification, employment_status,
          hire_date, manager_scope, is_active, created_at, updated_at
      ),
      all_profiles AS (
        SELECT
          id, user_id, first_name, last_name, business_email, phone,
          department, position, job_classification, employment_status,
          hire_date, manager_scope, is_active, created_at, updated_at
        FROM staff_profiles
        UNION ALL
        SELECT
          id, user_id, first_name, last_name, business_email, phone,
          department, position, job_classification, employment_status,
          hire_date, manager_scope, is_active, created_at, updated_at
        FROM synced_profiles
      )
      SELECT 
        sp.id,
        sp.user_id,
        sp.first_name,
        sp.last_name,
        sp.business_email,
        sp.phone,
        sp.department,
        sp.position,
        COALESCE(sp.job_classification, CASE WHEN sp.position ILIKE '%reception%' OR sp.position ILIKE '%front desk%' THEN 'reception' WHEN sp.position ILIKE '%waiter%' OR sp.position ILIKE '%waitress%' OR sp.position ILIKE '%server%' THEN 'waiterWaitress' WHEN sp.position ILIKE '%chef%' OR sp.position ILIKE '%kitchen%' THEN 'chef' WHEN sp.position ILIKE '%housekeeping%' THEN 'housekeeping' ELSE 'other' END) AS job_classification,
        sp.employment_status,
        sp.hire_date,
        sp.manager_scope,
        u.role,
        sp.is_active AS staff_is_active,
        u.is_active AS user_is_active,
        sp.created_at,
        sp.updated_at
       FROM all_profiles sp
       JOIN users u ON sp.user_id = u.id
       WHERE ${whereClause}
       ORDER BY sp.created_at DESC
       LIMIT $${paramCount} OFFSET $${paramCount + 1}`,
      [...params, limit, offset]
    );

    const rows = (result.rows || []).map((row) => ({
      ...row,
      job_classification: normalizeStaffClassification(row.job_classification as string | null | undefined),
    }));

    return NextResponse.json({
      data: rows,
      total: result.rowCount,
    });
  } catch (error) {
    console.error("Error fetching staff:", error);
    return NextResponse.json(
      { error: "Failed to fetch staff members" },
      { status: 500 }
    );
  }
}

// POST - Create new staff member (admin only, no approval needed)
export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (session.role !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const role = body.role === undefined ? "staff" : String(body.role);

    if (!isUserRole(role) || !VALID_ROLES.includes(role as (typeof VALID_ROLES)[number])) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }

    const roleDefaults = roleStaffProfileDefaults[role];
    const firstName = String(body.firstName ?? "").trim();
    const lastName = String(body.lastName ?? "").trim();
    const phone = String(body.phone ?? "").trim() || null;
    const department = String(body.department ?? roleDefaults.department).trim() || roleDefaults.department;
    const position = String(body.position ?? roleDefaults.position).trim() || roleDefaults.position;
    const rawClassification = body.jobClassification === undefined || String(body.jobClassification).trim() === ""
      ? roleDefaults.jobClassification
      : String(body.jobClassification).trim();

    if (!ACCEPTED_CLASSIFICATIONS.has(rawClassification.toLowerCase())) {
      return NextResponse.json({ error: "Invalid job classification" }, { status: 400 });
    }

    const jobClassification = normalizeStaffClassification(rawClassification);
    const hireDate = String(body.hireDate ?? "").trim();
    const password = String(body.password ?? "");
    const businessEmail = String(body.businessEmail ?? "").trim().toLowerCase();
    const managerScope = String(body.managerScope ?? roleDefaults.operationalScope);
    const eventScope = String(body.eventScope ?? "restaurant");

    if (!["restaurant", "events", "restaurant_events"].includes(eventScope)) {
      return NextResponse.json({ error: "Invalid event scope" }, { status: 400 });
    }

    if (!["hotel", "restaurant", "general", "events", "staff", "operations"].includes(managerScope)) {
      return NextResponse.json({ error: "Invalid manager scope" }, { status: 400 });
    }

    const accessCheck = validateStaffAccessProfile({
      role,
      classification: jobClassification,
      scope: managerScope,
    });
    if (!accessCheck.valid) {
      return NextResponse.json(
        { error: accessCheck.errors[0] || "Invalid role and scope combination" },
        { status: 400 }
      );
    }

    // Validate required fields
    if (
      !firstName ||
      !lastName ||
      !businessEmail ||
      !password ||
      !department ||
      !position
    ) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(businessEmail)) {
      return NextResponse.json({ error: "Enter a valid business email address" }, { status: 400 });
    }

    if (hireDate && !/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) {
      return NextResponse.json({ error: "Hire date must use YYYY-MM-DD format" }, { status: 400 });
    }

    const staffRole = role;

    // Validate password complexity
    const passwordValidation = validatePasswordComplexity(password);
    if (!passwordValidation.isValid) {
      return NextResponse.json(
        { error: passwordValidation.errors },
        { status: 400 }
      );
    }

    // Check if email already exists — enforced against both the staff
    // profile table and the core users table so every account (staff or
    // otherwise) is guaranteed a unique, isolated login.
    const emailCheck = await query(
      "SELECT id FROM staff_profiles WHERE business_email = $1",
      [businessEmail]
    );
    const userEmailCheck = await query(
      "SELECT id FROM users WHERE email = $1",
      [businessEmail]
    );

    if (
      (emailCheck.rows && emailCheck.rows.length > 0) ||
      (userEmailCheck.rows && userEmailCheck.rows.length > 0)
    ) {
      return NextResponse.json(
        { error: "Email already in use" },
        { status: 400 }
      );
    }

    const userId = uuidv4();
    const staffId = uuidv4();
    const passwordHash = await hashPassword(password);
    const ipAddress = request.headers.get("x-forwarded-for") || "unknown";

    await transaction(async (client) => {
      await client.query(
        `INSERT INTO users (
          id, email, name, role, password_hash, email_verified, is_active
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          userId,
          businessEmail,
          `${firstName} ${lastName}`,
          staffRole,
          passwordHash,
          true,
          true,
        ]
      );

      await client.query(
        `INSERT INTO staff_profiles (
          id, user_id, first_name, last_name, business_email, phone,
          department, position, job_classification, hire_date, password_hash, created_by,
          employment_status, is_active, manager_scope, event_scope
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          staffId,
          userId,
          firstName,
          lastName,
          businessEmail,
          phone || null,
          department,
          position,
          jobClassification,
          hireDate || null,
          passwordHash,
          session.id,
          "active",
          true,
          managerScope,
          eventScope,
        ]
      );
    });

    try {
      await createAuditLog({
        actionType: "staff_created",
        actorId: session.id,
        actorName: session.email,
        actorRole: session.role,
        targetStaffId: staffId,
        targetStaffName: `${firstName} ${lastName}`,
        changeDetails: { email: businessEmail, department, position },
        ipAddress,
      });
    } catch (auditError) {
      console.error("[v0] Staff created but audit log failed:", auditError);
    }

    return NextResponse.json(
      { message: "Staff member created successfully", staffId },
      { status: 201 }
    );
  } catch (error) {
    console.error("Error creating staff:", error);
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return NextResponse.json({ error: "Email already in use" }, { status: 409 });
    }
    return NextResponse.json(
      { error: "Failed to create staff member" },
      { status: 500 }
    );
  }
}
