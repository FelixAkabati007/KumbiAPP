import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { deductInventorySupplyLines } from "@/lib/supply-deduction";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockPublishRealtime = vi.fn();
const mockUpdateSystemState = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: (...args: unknown[]) => mockPublishRealtime(...args),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: (...args: unknown[]) => mockUpdateSystemState(...args),
}));

vi.mock("@/lib/performance-service", () => ({
  recordWorkforcePerformanceEvent: vi.fn(async () => {}),
}));

describe("Housekeeping (housekeeping) System Engineering Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockPublishRealtime.mockResolvedValue(undefined);
    mockUpdateSystemState.mockResolvedValue(undefined);
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    mockGetSession.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000077",
      email: "hk1@kumbi.com",
      name: "Adwoa",
      role: "housekeeping",
    });
  });

  it("blocks housekeeping from approving maintenance budgets, resolving, reassigning, or verifying completion", async () => {
    const { PATCH } = await import("@/app/api/hotels/maintenance/[id]/route");
    const ticketId = "11111111-1111-4111-8111-111111111111";

    for (const payload of [
      { approvedBudget: 5000 },
      { estimatedCost: 5000 },
      { verifyCompletion: true },
      { assignedTo: "00000000-0000-4000-8000-000000000099" },
      { status: "resolved" },
    ]) {
      const res = await PATCH(
        new NextRequest(`http://localhost/api/hotels/maintenance/${ticketId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        }),
        { params: Promise.resolve({ id: ticketId }) },
      );
      expect(res.status).toBe(403);
    }

    // Cannot edit notes on another user's ticket either
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("FROM public.maintenance_tickets WHERE id")) {
        return {
          rows: [
            {
              id: ticketId,
              ticket_number: "MT-1",
              room_id: "r-1",
              status: "open",
              assigned_to: "00000000-0000-4000-8000-000000000088",
              created_by: "00000000-0000-4000-8000-000000000088",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const deniedNoteRes = await PATCH(
      new NextRequest(`http://localhost/api/hotels/maintenance/${ticketId}`, {
        method: "PATCH",
        body: JSON.stringify({ notes: "Tampered note" }),
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(deniedNoteRes.status).toBe(403);
  });

  it("forces approved_budget = null when housekeeping creates a maintenance ticket with estimatedCost", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("ORDER BY") && sql.includes("role::text IN ('operationsManager'")) {
        return { rows: [{ id: "00000000-0000-4000-8000-000000000002", role: "operationsManager" }], rowCount: 1 };
      }
      if (sql.includes("SELECT u.id FROM users u WHERE u.id")) {
        return { rows: [{ id: "00000000-0000-4000-8000-000000000002" }], rowCount: 1 };
      }
      if (sql.includes("SELECT COUNT(*) as count FROM maintenance_tickets")) {
        return { rows: [{ count: "2" }], rowCount: 1 };
      }
      if (sql.includes("SELECT room_number FROM rooms")) {
        return { rows: [{ room_number: "105" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO maintenance_tickets")) {
        return {
          rows: [{ id: "t-new", ticket_number: "MT-NEW", room_id: "00000000-0000-4000-8000-000000000105", status: "open" }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const { POST } = await import("@/app/api/hotels/maintenance/route");
    const res = await POST(
      new NextRequest("http://localhost/api/hotels/maintenance", {
        method: "POST",
        body: JSON.stringify({
          roomId: "00000000-0000-4000-8000-000000000105",
          issueDescription: "Leaking tap",
          severity: "normal",
          estimatedCost: 900,
        }),
      }),
    );

    expect(res.status).toBe(201);
    const insertCall = mockQuery.mock.calls.find((c) => String(c[0]).includes("INSERT INTO maintenance_tickets"));
    expect(insertCall?.[1]?.[7]).toBe(900); // estimated_cost
    expect(insertCall?.[1]?.[8]).toBeNull(); // approved_budget must stay null for housekeeping
  });

  it("redacts guest PII and pricing in GET /api/hotels/rooms and blocks occupied/maintenance/supply bypass in PATCH", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("COUNT(*)::int AS total")) return { rows: [{ total: 1, active: 1 }], rowCount: 1 };
      if (sql.includes("FROM rooms r") && sql.includes("LEFT JOIN room_types rt")) {
        return {
          rows: [
            {
              id: "room-101",
              room_number: "101",
              status: "occupied",
              base_price: "500.00",
              price: "500.00",
              current_guest_id: "guest-1",
              guest_first_name: "Ama",
              guest_last_name: "Mensah",
              check_in_date: "2026-12-24",
              check_out_date: "2026-12-26",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const { GET } = await import("@/app/api/hotels/rooms/route");
    const getRes = await GET(new NextRequest("http://localhost/api/hotels/rooms"));
    expect(getRes.status).toBe(200);
    const rooms = await getRes.json();
    expect(rooms[0].price).toBeNull();
    expect(rooms[0].base_price).toBeNull();
    expect(rooms[0].guest_first_name).toBeNull();
    expect(rooms[0].current_guest_id).toBeNull();

    const { PATCH } = await import("@/app/api/hotels/rooms/[id]/route");

    // 1) Cannot clear or pass currentGuestId
    const guestTamperRes = await PATCH(
      new NextRequest("http://localhost/api/hotels/rooms/room-101", {
        method: "PATCH",
        body: JSON.stringify({ currentGuestId: null }),
      }),
      { params: Promise.resolve({ id: "room-101" }) },
    );
    expect(guestTamperRes.status).toBe(403);

    // 2) Cannot clear an occupied room
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("SELECT status FROM rooms")) return { rows: [{ status: "occupied" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const occRes = await PATCH(
      new NextRequest("http://localhost/api/hotels/rooms/room-101", {
        method: "PATCH",
        body: JSON.stringify({ status: "available" }),
      }),
      { params: Promise.resolve({ id: "room-101" }) },
    );
    expect(occRes.status).toBe(409);

    // 3) Cannot bypass Advanced Housekeeping via dirty -> available directly on rooms PATCH
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("SELECT status FROM rooms")) return { rows: [{ status: "cleaning" }], rowCount: 1 };
      if (sql.includes("housekeeping_advanced")) return { rows: [{ enabled: true }], rowCount: 1 };
      if (sql.includes("FROM public.housekeeping_tasks")) return { rows: [{ id: "ht-1", logged_cnt: 0 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const bypassRes = await PATCH(
      new NextRequest("http://localhost/api/hotels/rooms/room-101", {
        method: "PATCH",
        body: JSON.stringify({ status: "available" }),
      }),
      { params: Promise.resolve({ id: "room-101" }) },
    );
    expect(bypassRes.status).toBe(409);
    expect((await bypassRes.json()).code).toBe("SUPPLIES_REQUIRED");
  });

  it("blocks non-supply categories under shared/hotel scopes in housekeeping deductions and blocks cross-staff task completion", async () => {
    const mockClient = {
      query: vi.fn().mockResolvedValueOnce({
        rows: [
          {
            id: "inv-beer",
            name: "Club Beer",
            category: "beverage",
            department_scope: "shared",
            quantity: "24",
            unit: "bottle",
            base_unit: "bottle",
            container_unit: "crate",
            quantity_per_container: "24",
            cost_per_container: null,
            cost_per_item: null,
            density_g_per_ml: null,
            reorder_level: "6",
          },
        ],
      }),
    };

    await expect(
      deductInventorySupplyLines(mockClient as never, {
        session: { id: "u1", email: "hk1@kumbi.com", role: "housekeeping" },
        sourceType: "housekeeping_usage",
        sourceId: "hk-task:1",
        department: "Housekeeping",
        reason: "Room clean",
        lines: [{ inventoryId: "inv-beer", quantity: 1, unit: "bottle" }],
        allowedScopes: ["housekeeping", "hotel", "shared"],
        allowedCategories: ["supply"],
      }),
    ).rejects.toMatchObject({ status: 403, code: "CATEGORY_FORBIDDEN" });

    // Cross-staff task lock: Housekeeper 1 cannot complete Housekeeper 2's assigned task
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("FROM public.feature_toggles")) return { rows: [{ enabled: false }], rowCount: 1 };
      if (sql.includes("UPDATE housekeeping_tasks")) return { rows: [], rowCount: 0 };
      if (sql.includes("SELECT assigned_to FROM housekeeping_tasks")) {
        return { rows: [{ assigned_to: "00000000-0000-4000-8000-000000000088" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const { PATCH } = await import("@/app/api/hotels/housekeeping/[id]/route");
    const lockedRes = await PATCH(
      new NextRequest("http://localhost/api/hotels/housekeeping/00000000-0000-4000-8000-000000000301", {
        method: "PATCH",
        body: JSON.stringify({ status: "completed" }),
      }),
      { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000301" }) },
    );
    expect(lockedRes.status).toBe(403);
    expect((await lockedRes.json()).code).toBe("TASK_ASSIGNED_TO_OTHER");
  });

  it("includes human room number in housekeeping task notifications instead of raw UUID", async () => {
    mockGetSession.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000005",
      email: "hm@kumbi.com",
      name: "Hotel Mgr",
      role: "hotelManager",
    });

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("SELECT id, status, room_number FROM rooms")) {
        return { rows: [{ id: "r-204", status: "dirty", room_number: "204" }], rowCount: 1 };
      }
      if (sql.includes("SELECT id FROM housekeeping_tasks")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO housekeeping_tasks")) {
        return { rows: [{ id: "ht-204", room_id: "r-204", task_type: "room_cleaning", status: "pending" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const { POST } = await import("@/app/api/hotels/housekeeping/route");
    const res = await POST(
      new NextRequest("http://localhost/api/hotels/housekeeping", {
        method: "POST",
        body: JSON.stringify({ roomId: "r-204", taskType: "room_cleaning", priority: "high" }),
      }),
    );
    expect(res.status).toBe(201);
    const notifCall = mockQuery.mock.calls.find((c) => String(c[0]).includes("INSERT INTO notifications"));
    expect(String(notifCall?.[1]?.[0])).toBe("New cleaning task for Room 204");
  });
});
