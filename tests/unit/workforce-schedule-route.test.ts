import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";

const mockRequireSession = vi.fn();
const mockResolveWorkforceSchedule = vi.fn();
const mockListRoleWeeklySchedules = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requireSession: () => mockRequireSession(),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-27T10:00:00.000Z"),
  getPropertyTimeZone: vi.fn(() => "Africa/Accra"),
}));

vi.mock("@/lib/workforce-schedule", async () => {
  const actual = await vi.importActual<typeof import("@/lib/workforce-schedule")>(
    "@/lib/workforce-schedule",
  );
  return {
    ...actual,
    ensureWorkforceScheduleTables: vi.fn(async () => undefined),
    resolveWorkforceSchedule: (...args: unknown[]) => mockResolveWorkforceSchedule(...args),
    listRoleWeeklySchedules: (...args: unknown[]) => mockListRoleWeeklySchedules(...args),
  };
});

import { GET } from "@/app/api/workforce/schedule/route";

const SAMPLE_ROLE_DIRECTORY = [
  {
    scheduleId: "1",
    schedule_name: "Reception (Hotel) Schedule",
    job_classification: "Reception",
    department: "Hotel",
    shift_period: "standard",
    start_time: "06:00",
    end_time: "23:00",
    reminder_minutes: 20,
    source: "schedule" as const,
  },
  {
    scheduleId: "2",
    schedule_name: "Chef Weekly Schedule",
    job_classification: "Chef",
    department: "Restaurant",
    shift_period: "standard",
    start_time: "07:00",
    end_time: "21:00",
    reminder_minutes: 20,
    source: "schedule" as const,
  },
  {
    scheduleId: "3",
    schedule_name: "Operation Manager Weekly Schedule",
    job_classification: "Other",
    department: "Operations",
    shift_period: "standard",
    start_time: "07:00",
    end_time: "20:00",
    reminder_minutes: 20,
    source: "schedule" as const,
  },
];

describe("GET /api/workforce/schedule", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListRoleWeeklySchedules.mockImplementation(async (_exec?: unknown, dept?: string | null) => {
      if (!dept) return SAMPLE_ROLE_DIRECTORY;
      return SAMPLE_ROLE_DIRECTORY.filter((item) => item.department === dept);
    });
  });

  it("returns 401 when unauthenticated", async () => {
    mockRequireSession.mockResolvedValue({
      session: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    });
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns attendance-exempt summary + full role directory and null personal schedule for unscheduled Admin", async () => {
    mockRequireSession.mockResolvedValue({
      session: { id: "u-admin", role: "admin" },
      error: null,
    });
    mockResolveWorkforceSchedule.mockResolvedValue({
      schedule_name: "Staff standard",
      job_classification: "Staff",
      department: "Administration",
      shift_period: "standard",
      start_time: "08:00",
      end_time: "17:00",
      reminder_minutes: 20,
      assignment_status: "default",
      source: "fallback",
      startTime: "08:00",
      endTime: "17:00",
      reminderMinutes: 20,
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.schedule).toBeNull();
    expect(body.roleSummary).toMatchObject({
      role: "admin",
      label: "Admin",
      attendanceMode: "exempt",
      department: "Administration",
    });
    expect(body.roleSchedules).toHaveLength(3);
  });

  it("returns oversight summary + full role directory and null personal schedule for General Manager without explicit GM rule", async () => {
    mockRequireSession.mockResolvedValue({
      session: { id: "u-gm", role: "manager" },
      error: null,
    });
    mockResolveWorkforceSchedule.mockResolvedValue({
      schedule_name: "Staff standard",
      job_classification: "Staff",
      department: "Management",
      shift_period: "standard",
      start_time: "08:00",
      end_time: "17:00",
      reminder_minutes: 20,
      assignment_status: "default",
      source: "fallback",
      startTime: "08:00",
      endTime: "17:00",
      reminderMinutes: 20,
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.schedule).toBeNull();
    expect(body.roleSummary).toMatchObject({
      role: "manager",
      label: "General Manager",
      attendanceMode: "manager_oversight",
    });
    expect(body.roleSchedules).toHaveLength(3);
  });

  it("scopes roleSchedules by department for Hotel Manager and returns personal schedule ONLY for operational staff", async () => {
    mockRequireSession.mockResolvedValue({
      session: { id: "u-hm", role: "hotelManager" },
      error: null,
    });
    mockResolveWorkforceSchedule.mockResolvedValue({
      schedule_name: "Staff standard",
      job_classification: "Staff",
      department: "Hotel",
      shift_period: "standard",
      start_time: "08:00",
      end_time: "17:00",
      reminder_minutes: 20,
      assignment_status: "default",
      source: "fallback",
      startTime: "08:00",
      endTime: "17:00",
      reminderMinutes: 20,
    });

    const hmRes = await GET();
    const hmBody = await hmRes.json();
    expect(hmBody.schedule).toBeNull();
    expect(hmBody.roleSummary.label).toBe("Hotel Manager");
    expect(hmBody.roleSchedules.map((r: { department: string }) => r.department)).toEqual(["Hotel"]);

    mockRequireSession.mockResolvedValue({
      session: { id: "u-chef", role: "kitchen" },
      error: null,
    });
    mockResolveWorkforceSchedule.mockResolvedValue({
      scheduleId: "2",
      schedule_name: "Chef Weekly Schedule",
      job_classification: "Chef",
      department: "Restaurant",
      shift_period: "standard",
      start_time: "07:00",
      end_time: "21:00",
      reminder_minutes: 20,
      assignment_status: "default",
      source: "schedule",
      startTime: "07:00",
      endTime: "21:00",
      reminderMinutes: 20,
    });

    const chefRes = await GET();
    const chefBody = await chefRes.json();
    expect(chefBody.schedule).toMatchObject({
      schedule_name: "Chef Weekly Schedule",
      job_classification: "Chef",
      start_time: "07:00",
      end_time: "21:00",
    });
    expect(chefBody.roleSummary).toMatchObject({
      role: "kitchen",
      label: "Chef / Kitchen",
      attendanceMode: "scheduled",
    });
    expect(chefBody.roleSchedules).toEqual([]);
  });
});
