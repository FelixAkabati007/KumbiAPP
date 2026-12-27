import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  deductInventorySupplyLines,
  SupplyDeductionError,
} from "@/lib/supply-deduction";
import { canAccessApiRoute } from "@/lib/roles";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRequirePermission = vi.fn();
const mockUpdateSystemState = vi.fn();
const mockPublishRealtime = vi.fn();
const mockLogAudit = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction({ query: mockQuery }, cb),
}));

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: (...args: unknown[]) => mockUpdateSystemState(...args),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: (...args: unknown[]) => mockPublishRealtime(...args),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => mockLogAudit(...args),
}));

vi.mock("@/lib/performance-service", () => ({
  recordWorkforcePerformanceEvent: vi.fn().mockResolvedValue(undefined),
}));

describe("Housekeeping Advanced Supply Deduction & Inventory Issue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset();
    mockTransaction.mockReset();
    mockTransaction.mockImplementation(async (client: unknown, cb: (c: unknown) => Promise<unknown>) => cb(client));
    mockUpdateSystemState.mockResolvedValue(undefined);
    mockPublishRealtime.mockResolvedValue(undefined);
    mockLogAudit.mockResolvedValue(undefined);
    mockRequirePermission.mockResolvedValue({
      session: { id: "00000000-0000-4000-8000-000000000011", email: "hk@kumbi.com", name: "Victoria", role: "housekeeping" },
      error: null,
    });
  });

  it("keeps housekeeping scoped to /api/hotels/housekeeping/supplies and blocked from /api/inventory", () => {
    expect(canAccessApiRoute("housekeeping", "/api/hotels/housekeeping/supplies")).toBe(true);
    expect(canAccessApiRoute("housekeeping", "/api/inventory")).toBe(false);
    expect(canAccessApiRoute("housekeeping", "/api/inventory/inv-1/issue")).toBe(false);
    expect(canAccessApiRoute("frontDesk", "/api/inventory/inv-1/issue")).toBe(true);
    expect(canAccessApiRoute("manager", "/api/inventory/inv-1/issue")).toBe(true);
  });

  it("blocks housekeeping staff supply deduction when housekeeping_advanced toggle is off", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ enabled: false }] });
    const { POST } = await import("@/app/api/hotels/housekeeping/supplies/route");
    const req = new NextRequest("http://localhost/api/hotels/housekeeping/supplies", {
      method: "POST",
      body: JSON.stringify({
        items: [{ inventoryId: "00000000-0000-4000-8000-000000000101", quantity: 1, unit: "unit" }],
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toContain("Advanced Housekeeping");
  });

  it("blocks scoped deduction of restaurant-only supplies from housekeeping endpoint", async () => {
    const client = {
      query: vi.fn().mockResolvedValueOnce({
        rows: [
          {
            id: "inv-salt",
            name: "Salt",
            category: "supply",
            department_scope: "restaurant",
            quantity: "10",
            unit: "kg",
            base_unit: "g",
            container_unit: null,
            quantity_per_container: "1",
            cost_per_container: null,
            cost_per_item: null,
            density_g_per_ml: null,
            reorder_level: "1",
          },
        ],
      }),
    };

    await expect(
      deductInventorySupplyLines(client as never, {
        session: { id: "u1", email: "hk@kumbi.com", role: "housekeeping" },
        sourceType: "housekeeping_usage",
        sourceId: "hk-task:1",
        department: "Housekeeping",
        reason: "Room cleaning",
        lines: [{ inventoryId: "inv-salt", quantity: 1, unit: "kg" }],
        allowedScopes: ["housekeeping", "hotel", "shared"],
      }),
    ).rejects.toMatchObject({ status: 403, code: "SCOPE_FORBIDDEN" });
  });

  it("blocks deductions exceeding current stock (prevents negative inventory)", async () => {
    const client = {
      query: vi.fn().mockResolvedValueOnce({
        rows: [
          {
            id: "inv-soap",
            name: "Hand soap",
            category: "supply",
            department_scope: "housekeeping",
            quantity: "1",
            unit: "pc",
            base_unit: "unit",
            container_unit: "box",
            quantity_per_container: "24",
            cost_per_container: null,
            cost_per_item: null,
            density_g_per_ml: null,
            reorder_level: "2",
          },
        ],
      }),
    };

    await expect(
      deductInventorySupplyLines(client as never, {
        session: { id: "u1", email: "hk@kumbi.com", role: "housekeeping" },
        sourceType: "housekeeping_usage",
        sourceId: "hk-task:2",
        department: "Housekeeping",
        reason: "Room cleaning",
        lines: [{ inventoryId: "inv-soap", quantity: 2, unit: "pc" }],
        allowedScopes: ["housekeeping", "hotel", "shared"],
      }),
    ).rejects.toBeInstanceOf(SupplyDeductionError);
  });

  it("converts bulk container units (e.g. ml -> L), deducts stock, and writes movement + event", async () => {
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce({
          rows: [
            {
              id: "inv-det",
              name: "Laundry detergent",
              category: "supply",
              department_scope: "housekeeping",
              quantity: "5",
              unit: "l",
              base_unit: "ml",
              container_unit: "gallon",
              quantity_per_container: "5",
              cost_per_container: "80",
              cost_per_item: "16",
              density_g_per_ml: null,
              reorder_level: "1",
            },
          ],
        })
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "mov-1" }] }) // insert inventory_movements
        .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // update inventory
        .mockResolvedValueOnce({ rowCount: 1, rows: [] }), // insert inventory_events
    };

    const summary = await deductInventorySupplyLines(client as never, {
      session: { id: "00000000-0000-4000-8000-000000000011", email: "hk@kumbi.com", name: "Victoria", role: "housekeeping" },
      sourceType: "housekeeping_usage",
      sourceId: "hk-task:3",
      department: "Housekeeping",
      reason: "Laundry cycle",
      lines: [{ inventoryId: "inv-det", quantity: 250, unit: "ml" }],
      allowedScopes: ["housekeeping", "hotel", "shared"],
    });

    expect(summary).toHaveLength(1);
    expect(summary[0].quantityDeducted).toBe(0.25);
    expect(summary[0].quantityAfter).toBe(4.75);
    expect(summary[0].stockUnit).toBe("l");
    expect(summary[0].duplicateSkipped).toBe(false);
  });

  it("blocks marking a housekeeping task done in Advanced Operations when no supplies were deducted", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ enabled: true }] }) // feature_toggles: housekeeping_advanced = true
      .mockResolvedValueOnce({ rows: [{ cnt: 0 }] }); // no supplies logged yet

    const { PATCH } = await import("@/app/api/hotels/housekeeping/[id]/route");
    const req = new NextRequest("http://localhost/api/hotels/housekeeping/00000000-0000-4000-8000-000000000201", {
      method: "PATCH",
      body: JSON.stringify({ status: "completed" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000201" }) });
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.code).toBe("SUPPLIES_REQUIRED");
  });

  it("allows marking a housekeeping task done in Advanced Operations once supplies are logged", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ enabled: true }] }) // housekeeping_advanced = true
      .mockResolvedValueOnce({ rows: [{ cnt: 2 }] }) // 2 supplies logged for this task
      .mockResolvedValueOnce({
        rows: [{ id: "00000000-0000-4000-8000-000000000201", room_id: "r-1", task_type: "cleaning", status: "completed" }],
      }) // update housekeeping_tasks
      .mockResolvedValueOnce({ rows: [] }) // update rooms available
      .mockResolvedValueOnce({ rows: [] }) // hotel_activity_ledger room
      .mockResolvedValueOnce({ rows: [] }); // hotel_activity_ledger task

    const { PATCH } = await import("@/app/api/hotels/housekeeping/[id]/route");
    const req = new NextRequest("http://localhost/api/hotels/housekeeping/00000000-0000-4000-8000-000000000201", {
      method: "PATCH",
      body: JSON.stringify({ status: "completed" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000201" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("completed");
  });

  it("allows marking a housekeeping task done without supplies when switched to Simplified Operations", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ enabled: false }] }) // housekeeping_advanced = false (Simplified)
      .mockResolvedValueOnce({
        rows: [{ id: "00000000-0000-4000-8000-000000000202", room_id: "r-2", task_type: "cleaning", status: "completed" }],
      }) // update housekeeping_tasks
      .mockResolvedValueOnce({ rows: [] }) // update rooms available
      .mockResolvedValueOnce({ rows: [] }) // hotel_activity_ledger room
      .mockResolvedValueOnce({ rows: [] }); // hotel_activity_ledger task

    const { PATCH } = await import("@/app/api/hotels/housekeeping/[id]/route");
    const req = new NextRequest("http://localhost/api/hotels/housekeeping/00000000-0000-4000-8000-000000000202", {
      method: "PATCH",
      body: JSON.stringify({ status: "completed" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000202" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("completed");
  });

  it("blocks issuing ingredients (e.g. Beef) to Housekeeping from POST /api/inventory/[id]/issue", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "00000000-0000-4000-8000-000000000001", email: "admin@kumbi.com", name: "Admin", role: "admin" },
      error: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ category: "ingredient" }] });

    const { POST } = await import("@/app/api/inventory/[id]/issue/route");
    const req = new Request("http://localhost/api/inventory/00000000-0000-4000-8000-000000000301/issue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        quantity: 2,
        unit: "kg",
        department: "Housekeeping",
        recipientName: "Victoria Nyarko",
      }),
    });

    const res = await POST(req, { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000301" }) });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.code).toBe("INGREDIENT_NOT_ALLOWED");
  });

  it("allows issuing scoped supply items to Housekeeping, Laundry, Front Desk / Rooms, and Technical Operations", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "00000000-0000-4000-8000-000000000002", email: "gm@kumbi.com", name: "Bernard GM", role: "manager" },
      error: null,
    });

    const { POST } = await import("@/app/api/inventory/[id]/issue/route");
    for (const dept of ["Housekeeping", "Laundry", "Front Desk / Rooms", "Technical Operations"]) {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ category: "supply" }] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: "00000000-0000-4000-8000-000000000302",
              name: "Mop heads",
              category: "supply",
              department_scope: "shared",
              quantity: "10",
              unit: "unit",
              base_unit: "unit",
              container_unit: null,
              quantity_per_container: "1",
              cost_per_container: null,
              cost_per_item: "15",
              density_g_per_ml: null,
              reorder_level: "2",
            },
          ],
        })
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "mov-dept-1" }] })
        .mockResolvedValueOnce({ rowCount: 1, rows: [] })
        .mockResolvedValueOnce({ rowCount: 1, rows: [] });

      const req = new Request("http://localhost/api/inventory/00000000-0000-4000-8000-000000000302/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quantity: 1,
          unit: "unit",
          department: dept,
          recipientName: "Victoria Nyarko",
        }),
      });

      const res = await POST(req, { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000302" }) });
      expect(res.status).toBe(201);
    }
  });

  it("supports Laundry usageArea deductions inside POST /api/hotels/housekeeping/supplies while keeping supply-only scoping", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "00000000-0000-4000-8000-000000000011", email: "hk@kumbi.com", name: "Victoria", role: "housekeeping" },
      error: null,
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ enabled: true }] }) // housekeeping_advanced = true
      .mockResolvedValueOnce({
        rows: [
          {
            id: "00000000-0000-4000-8000-000000000401",
            name: "Laundry detergent",
            category: "supply",
            department_scope: "housekeeping",
            quantity: "20",
            unit: "sachet",
            base_unit: "sachet",
            container_unit: null,
            quantity_per_container: "1",
            cost_per_container: null,
            cost_per_item: null,
            density_g_per_ml: null,
            reorder_level: "2",
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "mov-laundry-1" }] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const { POST } = await import("@/app/api/hotels/housekeeping/supplies/route");
    const req = new NextRequest("http://localhost/api/hotels/housekeeping/supplies", {
      method: "POST",
      body: JSON.stringify({
        usageArea: "laundry",
        items: [{ inventoryId: "00000000-0000-4000-8000-000000000401", quantity: 2, unit: "sachet" }],
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.deducted[0].quantityAfter).toBe(18);
  });
});
