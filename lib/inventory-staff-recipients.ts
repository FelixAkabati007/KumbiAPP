import { query } from "@/lib/db";
import { activeFlagExpr } from "@/lib/db/user-sql";
import { getRoleDisplayName } from "@/lib/roles";

export interface InventoryStaffRecipient {
  id: string;
  name: string;
  role: string;
  roleLabel: string;
  department: string;
  classification: string;
  issueDepartments: string[];
}

export type InventoryStaffExecutor = (
  text: string,
  params?: unknown[],
) => Promise<{ rows: Array<Record<string, unknown>> }>;

/** Purely managerial / finance oversight roles excluded from operational stock recipient lists. */
export const EXCLUDED_INVENTORY_RECIPIENT_ROLES = new Set<string>([
  "admin",
  "manager",
  "hotelManager",
  "restaurantManager",
  "finance",
]);

/** Roles eligible to appear in the Inventory Issue Stock to Department staff picker. */
export const ELIGIBLE_INVENTORY_RECIPIENT_ROLES = new Set<string>([
  "housekeeping",
  "kitchen",
  "frontDesk",
  "restaurantFrontDesk",
  "waiterWaitress",
  "staff",
  "operationsManager",
]);

function norm(value?: string | null): string {
  return String(value ?? "").trim().toLowerCase();
}

/**
 * Computes which "Issue Stock to Department" options a staff member belongs to
 * based on their role, job classification, and assigned department.
 */
export function resolveRecipientIssueDepartments(input: {
  role: string;
  department?: string | null;
  classification?: string | null;
}): string[] {
  const role = String(input.role || "staff");
  const dept = norm(input.department);
  const cls = norm(input.classification);
  const matches = new Set<string>(["General"]);

  if (
    role === "housekeeping" ||
    cls.includes("housekeep") ||
    cls.includes("clean") ||
    cls.includes("maid") ||
    dept.includes("housekeep")
  ) {
    matches.add("Housekeeping");
    matches.add("Laundry");
  }

  if (cls.includes("laundry") || dept.includes("laundry")) {
    matches.add("Laundry");
  }

  if (
    role === "kitchen" ||
    role === "waiterWaitress" ||
    role === "restaurantFrontDesk" ||
    cls.includes("chef") ||
    cls.includes("cook") ||
    cls.includes("kitchen") ||
    cls.includes("waiter") ||
    cls.includes("waitress") ||
    cls.includes("server") ||
    cls.includes("pos") ||
    cls.includes("restaurant") ||
    dept.includes("kitchen") ||
    dept.includes("restaurant")
  ) {
    matches.add("Kitchen");
  }

  if (
    role === "frontDesk" ||
    cls.includes("reception") ||
    cls.includes("front desk") ||
    cls.includes("frontdesk")
  ) {
    matches.add("Front Desk / Rooms");
  } else if (role === "staff" && dept.includes("hotel") && !dept.includes("restaurant")) {
    matches.add("Front Desk / Rooms");
    matches.add("Housekeeping");
  }

  if (
    role === "operationsManager" ||
    cls.includes("operat") ||
    cls.includes("maint") ||
    cls.includes("labour") ||
    cls.includes("labor") ||
    cls.includes("handyman") ||
    cls.includes("janitor") ||
    cls.includes("secur") ||
    dept.includes("operat")
  ) {
    matches.add("Technical Operations");
  }

  return Array.from(matches);
}

/**
 * Loads active non-managerial operational staff (plus Operations Manager for Technical Operations)
 * from PostgreSQL `users` and `staff_profiles`.
 */
export async function listInventoryStaffRecipients(
  executor: InventoryStaffExecutor = query as unknown as InventoryStaffExecutor,
): Promise<InventoryStaffRecipient[]> {
  let rows: Array<Record<string, unknown>> = [];
  try {
    const res = await executor(
      `SELECT
         u.id::text AS user_id,
         COALESCE(
           NULLIF(TRIM(CONCAT_WS(' ', sp.first_name, sp.last_name)), ''),
           NULLIF(TRIM(u.name), ''),
           u.email
         ) AS display_name,
         u.role::text AS user_role,
         COALESCE(sp.department, '') AS department,
         COALESCE(NULLIF(TRIM(sp.job_classification), ''), NULLIF(TRIM(sp.position), ''), '') AS classification,
         COALESCE(sp.employment_status, 'active') AS employment_status
       FROM users u
       LEFT JOIN staff_profiles sp ON sp.user_id = u.id
       WHERE ${activeFlagExpr("u")}
         AND (
           sp.id IS NULL
           OR (
             COALESCE((NULLIF(to_jsonb(sp)->>'is_active', ''))::boolean, true) = true
             AND COALESCE(NULLIF(TRIM(sp.employment_status), ''), 'active') = 'active'
           )
         )
       ORDER BY display_name ASC`,
    );
    rows = res.rows ?? [];
  } catch {
    // Minimal fallback if staff_profiles omits optional columns in a legacy DB
    const fallback = await executor(
      `SELECT
         u.id::text AS user_id,
         COALESCE(NULLIF(TRIM(u.name), ''), u.email) AS display_name,
         u.role::text AS user_role,
         '' AS department,
         '' AS classification
       FROM users u
       ORDER BY display_name ASC`,
    );
    rows = fallback.rows ?? [];
  }

  const seen = new Set<string>();
  const recipients: InventoryStaffRecipient[] = [];

  for (const r of rows) {
    const id = String(r.user_id ?? "").trim();
    const role = String(r.user_role ?? "").trim();
    if (!id || seen.has(id)) continue;
    if (EXCLUDED_INVENTORY_RECIPIENT_ROLES.has(role)) continue;
    if (!ELIGIBLE_INVENTORY_RECIPIENT_ROLES.has(role)) continue;

    seen.add(id);
    const name = String(r.display_name ?? "").trim();
    if (!name) continue;

    const department = String(r.department ?? "").trim();
    const classification = String(r.classification ?? "").trim();

    recipients.push({
      id,
      name,
      role,
      roleLabel: getRoleDisplayName(role),
      department:
        department ||
        (role === "operationsManager"
          ? "Operations"
          : role === "housekeeping" || role === "frontDesk"
            ? "Hotel"
            : role === "kitchen" || role === "waiterWaitress" || role === "restaurantFrontDesk"
              ? "Restaurant"
              : "General"),
      classification: classification || getRoleDisplayName(role),
      issueDepartments: resolveRecipientIssueDepartments({
        role,
        department,
        classification,
      }),
    });
  }

  return recipients.sort((a, b) => a.name.localeCompare(b.name));
}

export function filterRecipientsByIssueDepartment(
  recipients: InventoryStaffRecipient[],
  issueDepartment: string,
  includeAllDepartments = false,
): InventoryStaffRecipient[] {
  if (includeAllDepartments || !issueDepartment || issueDepartment === "General") {
    return recipients;
  }
  return recipients.filter((r) => r.issueDepartments.includes(issueDepartment));
}
