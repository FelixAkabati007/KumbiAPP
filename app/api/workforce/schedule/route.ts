import { NextResponse } from "next/server";
import { requireSession } from "@/lib/api-auth";
import { getCanonicalTransactionTimestamp, getPropertyTimeZone } from "@/lib/property-time";
import {
  ensureWorkforceScheduleTables,
  getScheduleRoleLabel,
  isWorkforceRole,
  listRoleWeeklySchedules,
  resolveWorkforceSchedule,
} from "@/lib/workforce-schedule";

export const dynamic = "force-dynamic";

function buildRoleSummary(role: string, department: string, hasExplicitPersonalSchedule: boolean) {
  const label = getScheduleRoleLabel(role);
  if (role === "admin") {
    return {
      role,
      label,
      attendanceMode: "exempt" as const,
      department: "Administration",
      note: hasExplicitPersonalSchedule
        ? "Administrator reporting schedule active alongside all staff weekly schedules."
        : "Administrator accounts are attendance-exempt and oversee all staff weekly schedules.",
    };
  }
  if (!isWorkforceRole(role)) {
    const scopeMap: Record<string, string> = {
      manager: "Property-wide attendance oversight across Hotel, Restaurant & Operations teams.",
      hotelManager: "Hotel department oversight (Reception & Housekeeping).",
      restaurantManager: "Restaurant department oversight (POS, Kitchen & Waiter/Waitress).",
      operationsManager: "Operations department reporting schedule & oversight (Operations, Security & Labour).",
      finance: "Finance office oversight. No separate Finance weekly schedule configured yet.",
    };
    return {
      role,
      label,
      attendanceMode: "manager_oversight" as const,
      department,
      note:
        hasExplicitPersonalSchedule
          ? `Your ${label} weekly reporting schedule is active below alongside team hours.`
          : scopeMap[role] || "Management oversight role. Add a role schedule in Settings to pin personal hours.",
    };
  }
  return {
    role,
    label,
    attendanceMode: "scheduled" as const,
    department,
    note: `Personal weekly shift schedule for ${label} (${department}).`,
  };
}

export async function GET() {
  const { session, error } = await requireSession();
  if (error) return error;

  try {
    await ensureWorkforceScheduleTables().catch(() => undefined);
    const canonicalNow = await getCanonicalTransactionTimestamp();
    const resolved = await resolveWorkforceSchedule(session.id, canonicalNow, undefined, session.role);

    const isOperational = isWorkforceRole(session.role);
    const hasExplicitSchedule = resolved.source !== "fallback";
    // Operational staff always receive their personal schedule (or role default).
    // Management / Admin only receive a personal schedule when explicitly configured
    // for their own role/classification or assigned for the day (never another role's rule).
    const personalSchedule =
      isOperational || hasExplicitSchedule
        ? {
            schedule_name: resolved.schedule_name,
            job_classification: resolved.job_classification,
            department: resolved.department,
            shift_period: resolved.shift_period,
            start_time: resolved.start_time,
            end_time: resolved.end_time,
            reminder_minutes: resolved.reminder_minutes,
            assignment_status: resolved.assignment_status,
            source: resolved.source,
          }
        : null;

    const departmentScope =
      session.role === "admin" || session.role === "manager"
        ? null
        : session.role === "hotelManager"
          ? "Hotel"
          : session.role === "restaurantManager"
            ? "Restaurant"
            : session.role === "operationsManager"
              ? "Operations"
              : undefined;

    const roleSchedules =
      departmentScope !== undefined
        ? await listRoleWeeklySchedules(undefined, departmentScope)
        : [];

    return NextResponse.json(
      {
        serverTimeIso: canonicalNow,
        timeZone: getPropertyTimeZone(),
        schedule: personalSchedule,
        roleSummary: buildRoleSummary(session.role, resolved.department, hasExplicitSchedule),
        roleSchedules,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
          Pragma: "no-cache",
          Expires: "0",
        },
      },
    );
  } catch (cause) {
    console.error("[workforce] schedule lookup failed", cause);
    return NextResponse.json({ error: "Unable to load today’s schedule" }, { status: 500 });
  }
}
