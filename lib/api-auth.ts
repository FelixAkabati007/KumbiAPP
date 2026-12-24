import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { propertyDayExpression } from "@/lib/operational-day";
import { query } from "@/lib/db";
import { activeFlagExpr } from "@/lib/db/user-sql";
import { canPerformAction, hasPermission, isAdmin, managementRoles, type AppSection, type CrudAction, type UserRole } from "@/lib/roles";

export type ApiSession = {
  id: string;
  email: string;
  name?: string | null;
  role: UserRole;
};

type AuthResult =
  | { session: ApiSession; error: null }
  | { session: null; error: NextResponse };

/**
 * Verifies the request has a valid session cookie. Use this on every route
 * that reads or writes app data — routes with no session check at all are
 * reachable by anyone with the URL, logged in or not, regardless of what
 * the client-side UI shows or hides.
 */
export async function requireSession(): Promise<AuthResult> {
  const session = await getSession();
  if (!session) {
    return {
      session: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { session: session as ApiSession, error: null };
}

/**
 * Verifies the request has a valid session AND that the session's role is
 * permitted for the given app section (per lib/roles.ts). Use this on
 * routes tied to a specific role-gated feature (rooms, refunds, kitchen,
 * etc.) so the server enforces the same rule the UI's RoleGuard shows.
 */
async function hasApprovedAttendance(session: ApiSession) {
  // Management roles are exempt from the operational staff attendance gate;
  // operational staff (frontDesk, kitchen, waiterWaitress, restaurantFrontDesk, housekeeping, staff)
  // must have a verified attendance record for today.
  if (managementRoles.includes(session.role)) return true;
  try {
    const result = await query(
      `SELECT 1
       FROM attendance_records ar
       LEFT JOIN staff_profiles sp ON sp.id = ar.staff_id
       WHERE (ar.user_id::text = $1::text OR ar.staff_id::text = $1::text OR sp.user_id::text = $1::text)
         AND ${propertyDayExpression("COALESCE(ar.check_in_at, ar.created_at)")} = ${propertyDayExpression()}
         AND ar.verification_status IN ('verified', 'approved', 'approved_late', 'late')
       ORDER BY COALESCE(ar.check_in_at, ar.created_at) DESC
       LIMIT 1`,
      [session.id],
    );
    return result.rows.length > 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? "").toLowerCase();
    if (msg.includes("exceeded the quota") || msg.includes("compute time limit")) {
      return true;
    }
    throw err;
  }
}

function attendanceGateError() {
  return NextResponse.json(
    { error: "Manager approval is required before operational access is available", code: "ATTENDANCE_APPROVAL_REQUIRED" },
    { status: 403 },
  );
}

export async function requirePermission(
  section: AppSection
): Promise<AuthResult> {
  const session = await getSession();
  if (!session) {
    return {
      session: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (!hasPermission(session.role as UserRole, section)) {
    return {
      session: null,
      error: NextResponse.json(
        { error: "Forbidden: you do not have access to this feature" },
        { status: 403 }
      ),
    };
  }
  if (!(await hasApprovedAttendance(session as ApiSession))) {
    return { session: null, error: attendanceGateError() };
  }
  return { session: session as ApiSession, error: null };
}

export async function requireCapability(section: AppSection, action: CrudAction): Promise<AuthResult> {
  const session = await getSession();
  if (!session) return { session: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!canPerformAction(session.role as UserRole, section, action)) {
    return { session: null, error: NextResponse.json({ error: `Forbidden: ${action} access is restricted` }, { status: 403 }) };
  }
  if (!(await hasApprovedAttendance(session as ApiSession))) {
    return { session: null, error: attendanceGateError() };
  }
  return { session: session as ApiSession, error: null };
}

/**
 * Verifies the request has a valid session AND that the session's role is
 * one of the allowed roles. Use this for admin/manager-only operations
 * that aren't tied to a single AppSection (e.g. staff management).
 */
export async function requireAdmin(): Promise<AuthResult> {
  const session = await getSession();
  if (!session) {
    return { session: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!isAdmin(session.role)) {
    return { session: null, error: NextResponse.json({ error: "Forbidden: administrators only" }, { status: 403 }) };
  }
  return { session: session as ApiSession, error: null };
}

export type ManagerialArea = "hotel" | "finance" | "restaurant" | "operations";

export type ManagerialAccess = {
  session: ApiSession;
  actingAuthority: boolean;
  authorityRole: UserRole;
  coveredRole: UserRole;
};

export const managerialAreaRoles: Record<ManagerialArea, UserRole> = {
  hotel: "hotelManager",
  finance: "finance",
  restaurant: "restaurantManager",
  operations: "operationsManager",
};

/**
 * Returns the effective authority for a business area. A General Manager
 * automatically covers an area only while its dedicated manager account is
 * not active; no placeholder account or stored-role mutation is created.
 */
export async function getManagerialAccess(area: ManagerialArea): Promise<
  | { access: ManagerialAccess; error: null }
  | { access: null; error: NextResponse }
> {
  const session = await getSession();
  if (!session) {
    return { access: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const coveredRole = managerialAreaRoles[area];
  const hasDedicatedManager = Boolean(
    (await query(
      `SELECT EXISTS (SELECT 1 FROM users u WHERE u.role::text = $1::text AND ${activeFlagExpr("u")}) AS has_manager`,
      [coveredRole],
    )).rows[0]?.has_manager,
  );

  if (session.role === "admin") {
    return {
      access: { session: session as ApiSession, actingAuthority: false, authorityRole: "admin", coveredRole },
      error: null,
    };
  }

  if (session.role === coveredRole) {
    return {
      access: { session: session as ApiSession, actingAuthority: false, authorityRole: coveredRole, coveredRole },
      error: null,
    };
  }

  if (session.role === "manager" && !hasDedicatedManager) {
    return {
      access: { session: session as ApiSession, actingAuthority: true, authorityRole: "manager", coveredRole },
      error: null,
    };
  }

  return {
    access: null,
    error: NextResponse.json({ error: `Forbidden: ${area} access is restricted` }, { status: 403 }),
  };
}

export async function requireFinanceAccess(options?: {
  allowManagerReadOnly?: boolean;
  allowDepartmentReadOnly?: Array<"restaurantManager" | "hotelManager">;
}): Promise<
  AuthResult & {
    actingAuthority?: boolean;
    readOnlyOversight?: boolean;
    departmentScope?: "restaurant" | "hotel" | null;
  }
> {
  const result = await getManagerialAccess("finance");
  if (!result.error) {
    return {
      session: result.access.session,
      error: null,
      actingAuthority: result.access.actingAuthority,
      readOnlyOversight: false,
      departmentScope: null,
    };
  }
  const session = await getSession();
  if (options?.allowManagerReadOnly && session?.role === "manager") {
    return {
      session: session as ApiSession,
      error: null,
      actingAuthority: false,
      readOnlyOversight: true,
      departmentScope: null,
    };
  }
  if (
    options?.allowDepartmentReadOnly?.length &&
    session?.role &&
    options.allowDepartmentReadOnly.includes(
      session.role as "restaurantManager" | "hotelManager",
    )
  ) {
    return {
      session: session as ApiSession,
      error: null,
      actingAuthority: false,
      readOnlyOversight: true,
      departmentScope: session.role === "restaurantManager" ? "restaurant" : "hotel",
    };
  }
  return { session: null, error: result.error };
}

export async function requireOperationsAccess(): Promise<AuthResult & { actingAuthority?: boolean }> {
  const result = await getManagerialAccess("operations");
  if (result.error) return { session: null, error: result.error };
  return { session: result.access.session, error: null, actingAuthority: result.access.actingAuthority };
}

export async function hasActiveRoleUser(role: UserRole): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM users u WHERE u.role::text = $1::text AND ${activeFlagExpr("u")}) AS exists`,
    [role],
  );
  return Boolean(result.rows[0]?.exists);
}

export async function requireRole(
  ...roles: UserRole[]
): Promise<AuthResult> {
  const session = await getSession();
  if (!session) {
    return {
      session: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (!roles.includes(session.role as UserRole)) {
    return {
      session: null,
      error: NextResponse.json(
        { error: "Forbidden: insufficient role" },
        { status: 403 }
      ),
    };
  }
  return { session: session as ApiSession, error: null };
}

/**
 * Verifies Bearer CRON_SECRET headers in constant time and always fails closed
 * when CRON_SECRET is unset or empty.
 */
export function isAuthorizedCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const authHeader = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const actualBuf = Buffer.from(authHeader, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}
