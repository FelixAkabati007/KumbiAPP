export type AttendanceDepartment = "hotel" | "restaurant" | "operations";

export interface AttendanceDepartmentSubject {
  staff_role?: string | null;
  role?: string | null;
  department?: string | null;
  job_classification?: string | null;
  position?: string | null;
}

/**
 * Classifies a staff member into hotel, restaurant, or operations based on
 * their role, profile department, job classification, and position.
 */
export function resolveAttendanceDepartment(
  subject: AttendanceDepartmentSubject,
): AttendanceDepartment {
  const role = String(subject.staff_role ?? subject.role ?? "").trim();
  const combined =
    `${subject.department ?? ""} ${subject.job_classification ?? ""} ${subject.position ?? ""}`.toLowerCase();

  if (
    ["frontDesk", "housekeeping", "hotelManager"].includes(role) ||
    /\b(hotel|housekeeping|front\s*desk|reception)\b/.test(combined)
  ) {
    return "hotel";
  }

  if (
    ["operationsManager"].includes(role) ||
    /\b(operation|security|labour|labor|maintenance|gym|event)\b/.test(combined)
  ) {
    return "operations";
  }

  return "restaurant";
}

/**
 * Returns the operational department scope enforced on a departmental manager,
 * or null when the caller has property-wide visibility (admin / GM / finance read).
 */
export function getManagerAttendanceDepartmentScope(
  role?: string | null,
): AttendanceDepartment | null {
  if (role === "hotelManager") return "hotel";
  if (role === "restaurantManager") return "restaurant";
  if (role === "operationsManager") return "operations";
  return null;
}

export function isAttendanceSubjectVisibleToManager(
  managerRole: string | null | undefined,
  subject: AttendanceDepartmentSubject,
): boolean {
  const scope = getManagerAttendanceDepartmentScope(managerRole);
  if (!scope) return true;
  return resolveAttendanceDepartment(subject) === scope;
}

/**
 * Operational managers allowed to review/decide check-ins, overrides,
 * leave/absence requests, exceptions, and attendance feature permissions.
 * Matches `capabilityMatrix["attendance.approve"]` in lib/capabilities.ts.
 */
export function canReviewOperationalAttendance(role?: string | null): boolean {
  return Boolean(
    role &&
      ["admin", "manager", "hotelManager", "restaurantManager", "operationsManager"].includes(role),
  );
}

/**
 * Returns the management roles that should be notified when an employee in
 * `department` checks in, checks out, or submits a leave/absence request.
 */
export function supervisingManagerRolesForDepartment(
  department: AttendanceDepartment,
): string[] {
  if (department === "hotel") return ["admin", "manager", "hotelManager"];
  if (department === "operations") return ["admin", "manager", "operationsManager"];
  return ["admin", "manager", "restaurantManager"];
}
