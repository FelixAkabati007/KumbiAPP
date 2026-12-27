export type CanonicalPerformanceDepartment = "Hotel" | "Restaurant" | "Operations";

export const REWARD_TYPE_LABELS: Record<string, string> = {
  cash_bonus: "Cash Bonus (Payroll)",
  meal_voucher: "Staff Meal Voucher",
  day_off: "Paid Rest Day",
  recognition_perk: "Recognition Perk",
};

export const REWARD_STATUS_LABELS: Record<string, string> = {
  pending_manager: "Pending Approval",
  approved_for_payroll: "Approved for Payroll",
  paid_in_payroll: "Paid in Payroll",
  fulfilled: "Fulfilled",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

export function getAccraTodayKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function getAccraMonthStartKey(date = new Date()): string {
  return `${getAccraTodayKey(date).slice(0, 7)}-01`;
}

export function getAccraLookbackStartKey(days = 90, date = new Date()): string {
  return getAccraTodayKey(new Date(date.getTime() - days * 86_400_000));
}

export function getManagerTargetDepartment(
  role?: string | null,
): CanonicalPerformanceDepartment | null {
  switch (role) {
    case "restaurantManager":
      return "Restaurant";
    case "hotelManager":
      return "Hotel";
    case "operationsManager":
      return "Operations";
    default:
      return null;
  }
}

export function normalizeStaffDepartment(
  rawDepartment?: string | null,
  managerScope?: string | null,
  role?: string | null,
): CanonicalPerformanceDepartment {
  const dept = String(rawDepartment ?? "").trim().toLowerCase();
  if (
    [
      "hotel",
      "housekeeping",
      "front desk",
      "frontdesk",
      "reception",
      "rooms",
      "laundry",
      "hospitality",
    ].includes(dept)
  ) {
    return "Hotel";
  }
  if (
    [
      "restaurant",
      "kitchen",
      "bar",
      "pos",
      "dining",
      "waiter",
      "waitress",
      "events",
      "food & beverage",
      "f&b",
    ].includes(dept)
  ) {
    return "Restaurant";
  }
  if (
    [
      "operations",
      "maintenance",
      "technical operations",
      "security",
      "finance",
      "accounts",
      "accounts/finance",
      "labour",
      "administration",
      "general",
    ].includes(dept)
  ) {
    return "Operations";
  }

  const scope = String(managerScope ?? "").trim().toLowerCase();
  if (scope === "hotel") return "Hotel";
  if (scope === "restaurant" || scope === "events" || scope === "restaurant_events") {
    return "Restaurant";
  }

  if (role === "frontDesk" || role === "housekeeping" || role === "hotelManager") {
    return "Hotel";
  }
  if (
    role === "restaurantFrontDesk" ||
    role === "waiterWaitress" ||
    role === "kitchen" ||
    role === "restaurantManager" ||
    role === "staff"
  ) {
    return "Restaurant";
  }
  return "Operations";
}
