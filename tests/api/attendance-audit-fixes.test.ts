import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  canReviewOperationalAttendance,
  resolveAttendanceDepartment,
  supervisingManagerRolesForDepartment,
} from "@/lib/attendance-scope";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockGetClient = vi.fn();

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getSession: (...args: unknown[]) => mockGetSession(...args),
  };
});

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
  getClient: (...args: unknown[]) => mockGetClient(...args),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => {}),
}));

vi.mock("@/lib/workforce-schedule", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/workforce-schedule")>();
  return {
    ...actual,
    resolveWorkforceSchedulesForActiveStaff: vi.fn(async () => [
      {
        userId: "u-fd-1",
        staffId: "sp-fd-1",
        role: "frontDesk",
        schedule: {
          schedule_name: "Reception Morning",
          job_classification: "Reception",
          department: "Hotel",
          shift_period: "Early",
          start_time: "06:00",
          end_time: "14:00",
          reminder_minutes: 20,
          assignment_status: "default",
          startTime: "06:00",
          endTime: "14:00",
          reminderMinutes: 20,
        },
      },
      {
        userId: "u-kit-1",
        staffId: "sp-kit-1",
        role: "kitchen",
        schedule: {
          schedule_name: "Kitchen Shift",
          job_classification: "Chef",
          department: "Restaurant",
          shift_period: "Early",
          start_time: "07:00",
          end_time: "15:00",
          reminder_minutes: 20,
          assignment_status: "default",
          startTime: "07:00",
          endTime: "15:00",
          reminderMinutes: 20,
        },
      },
    ]),
  };
});

import { POST as v2ReconcilePost } from "@/app/api/v2/attendance/reconcile/route";
import { GET as restaurantOverviewGet } from "@/app/api/restaurant/overview/route";
import { PATCH as exceptionsPatch } from "@/app/api/attendance/exceptions/route";
import { PATCH as overridePatch } from "@/app/api/v2/attendance/manager/override/route";
import { GET as attendanceReportsGet } from "@/app/api/attendance/reports/route";
import { PATCH as leavePatch } from "@/app/api/attendance/leave/route";
import { GET as leaveFileGet } from "@/app/api/attendance/leave/file/route";

describe("Attendance End-to-End Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      id: "hm-1",
      name: "Hotel Manager",
      email: "hm@test.com",
      role: "hotelManager",
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("maps department supervision and operational approval authority accurately", () => {
    expect(resolveAttendanceDepartment({ staff_role: "frontDesk" })).toBe("hotel");
    expect(resolveAttendanceDepartment({ staff_role: "waiterWaitress" })).toBe("restaurant");
    expect(resolveAttendanceDepartment({ department: "Security" })).toBe("operations");
    expect(supervisingManagerRolesForDepartment("hotel")).toEqual(["admin", "manager", "hotelManager"]);
    expect(supervisingManagerRolesForDepartment("restaurant")).toEqual(["admin", "manager", "restaurantManager"]);
    expect(supervisingManagerRolesForDepartment("operations")).toEqual(["admin", "manager", "operationsManager"]);
    expect(canReviewOperationalAttendance("hotelManager")).toBe(true);
    expect(canReviewOperationalAttendance("finance")).toBe(false);
  });

  it("reconciles missed check-ins via /api/v2/attendance/reconcile without dead staff_shifts table and scoped to manager department", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("INSERT INTO attendance_records")) {
        return { rows: [{ id: "att-abs-1" }], rowCount: 1 };
      }
      if (String(sql).includes("INSERT INTO attendance_exceptions")) {
        return { rows: [{ id: "ex-1" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await v2ReconcilePost();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.apiVersion).toBe("2");
    expect(body.created).toBe(1); // Only frontDesk (Hotel), not kitchen (Restaurant)

    const allSql = mockQuery.mock.calls.map(([s]) => String(s)).join("\n");
    expect(allSql).not.toContain("staff_shifts");
  });

  it("queries attendance_records instead of attendance_logs in GET /api/restaurant/overview", async () => {
    mockGetSession.mockResolvedValue({
      id: "rm-1",
      name: "Restaurant Manager",
      email: "rm@test.com",
      role: "restaurantManager",
    });
    mockQuery.mockResolvedValue({ rows: [{ count: 3, total: 3 }] });

    const res = await restaurantOverviewGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.metrics.pendingRestaurantAttendance).toBe(3);

    const allSql = mockQuery.mock.calls.map(([s]) => String(s)).join("\n");
    expect(allSql).toContain("FROM attendance_records ar");
    expect(allSql).not.toContain("attendance_logs");
  });

  it("allows owning staff member (via staff_profiles.id or user_id) to click Resume Work while blocking finance & cross-department decisions", async () => {
    mockGetSession.mockResolvedValue({
      id: "u-fd-1",
      name: "Reception",
      email: "fd@test.com",
      role: "frontDesk",
    });

    mockQuery
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            staff_id: "sp-fd-1",
            user_id: "u-fd-1",
            status: "approved",
            staff_role: "frontDesk",
            department: "Hotel",
            job_classification: "Reception",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "11111111-1111-4111-8111-111111111111", status: "resumed", staff_id: "sp-fd-1" }],
      });

    const resumed = await exceptionsPatch(
      new Request("http://localhost/api/attendance/exceptions", {
        method: "PATCH",
        body: JSON.stringify({ id: "11111111-1111-4111-8111-111111111111", status: "resumed" }),
      }),
    );
    expect(resumed.status).toBe(200);

    // Finance cannot approve/deny operational exceptions
    mockGetSession.mockResolvedValue({
      id: "fin-1",
      name: "Finance",
      email: "fin@test.com",
      role: "finance",
    });
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          staff_id: "sp-fd-1",
          user_id: "u-fd-1",
          status: "pending_approval",
          staff_role: "frontDesk",
          department: "Hotel",
          job_classification: "Reception",
        },
      ],
    });
    const deniedFinance = await exceptionsPatch(
      new Request("http://localhost/api/attendance/exceptions", {
        method: "PATCH",
        body: JSON.stringify({ id: "11111111-1111-4111-8111-111111111111", status: "approved" }),
      }),
    );
    expect(deniedFinance.status).toBe(403);
  });

  it("enforces department ownership & timestamp checks on v2 attendance override, reports, leave, and medical files", async () => {
    // 1. override validates timestamp
    const badTsRes = await overridePatch(
      new Request("http://localhost/api/v2/attendance/manager/override", {
        method: "PATCH",
        body: JSON.stringify({
          attendanceId: "22222222-2222-4222-8222-222222222222",
          action: "correct_checkout",
          checkOutAt: "not-a-timestamp",
        }),
      }),
    );
    expect(badTsRes.status).toBe(400);

    // 2. override blocks hotelManager on kitchen record
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("FROM attendance_records ar")) {
        return {
          rowCount: 1,
          rows: [
            {
              id: "22222222-2222-4222-8222-222222222222",
              check_in_at: "2026-12-24T06:00:00.000Z",
              staff_role: "kitchen",
              department: "Restaurant",
              job_classification: "Chef",
            },
          ],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const deniedOverride = await overridePatch(
      new Request("http://localhost/api/v2/attendance/manager/override", {
        method: "PATCH",
        body: JSON.stringify({
          attendanceId: "22222222-2222-4222-8222-222222222222",
          action: "correct_checkout",
          checkOutAt: "2026-12-24T14:00:00.000Z",
        }),
      }),
    );
    expect(deniedOverride.status).toBe(403);

    // 3. reports filters non-hotel records for hotelManager
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("FROM attendance_records ar")) {
        return {
          rowCount: 2,
          rows: [
            {
              id: "rep-1",
              staff_id: "u-fd-1",
              user_id: "u-fd-1",
              staff_name: "Reception One",
              staff_role: "frontDesk",
              department: "Hotel",
              shift_date: "2026-12-24",
              attendance_result: "Present",
              late_minutes: 0,
              early_checkout_minutes: 0,
            },
            {
              id: "rep-2",
              staff_id: "u-kit-1",
              user_id: "u-kit-1",
              staff_name: "Chef One",
              staff_role: "kitchen",
              department: "Restaurant",
              shift_date: "2026-12-24",
              attendance_result: "Present",
              late_minutes: 0,
              early_checkout_minutes: 0,
            },
          ],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const repRes = await attendanceReportsGet(new Request("http://localhost/api/attendance/reports?range=daily"));
    expect(repRes.status).toBe(200);
    const repBody = await repRes.json();
    expect(repBody.records).toHaveLength(1);
    expect(repBody.records[0].id).toBe("rep-1");

    // 4. leave decision & private medical report block cross-department managers
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("FROM leave_requests lr")) {
        return {
          rowCount: 1,
          rows: [
            {
              staff_id: "u-kit-1",
              staff_role: "kitchen",
              department: "Restaurant",
              job_classification: "Chef",
            },
          ],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const deniedLeave = await leavePatch(
      new Request("http://localhost/api/attendance/leave", {
        method: "PATCH",
        body: JSON.stringify({ id: "33333333-3333-4333-8333-333333333333", status: "approved" }),
      }),
    );
    expect(deniedLeave.status).toBe(403);

    const deniedMedicalFile = await leaveFileGet(
      new NextRequest("http://localhost/api/attendance/leave/file?pathname=medical-reports/u-kit-1/doc.pdf"),
    );
    expect(deniedMedicalFile.status).toBe(403);
  });
});
