import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { canAccessApiRoute, roleDashboardConfig } from "@/lib/roles";
import { hasCapability } from "@/lib/capabilities";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockDeductSupplyLines = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn(async () => {}),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => {}),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: vi.fn(async () => {}),
}));

vi.mock("@/lib/finance-backfill", () => ({
  backfillCanonicalFinancialLedger: vi.fn(async () => {}),
}));

vi.mock("@/lib/supply-deduction", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supply-deduction")>();
  return {
    ...actual,
    deductInventorySupplyLines: (...args: unknown[]) => mockDeductSupplyLines(...args),
  };
});

import { GET as pnlGet } from "@/app/api/finance/pnl/route";
import {
  GET as maintSuppliesGet,
  POST as maintSuppliesPost,
} from "@/app/api/hotels/maintenance/supplies/route";
import { GET as opsOverviewGet } from "@/app/api/operations/overview/route";

describe("Operations Manager (operationsManager) Role & Department Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      id: "ops-1",
      name: "Operations Lead",
      email: "ops@test.com",
      role: "operationsManager",
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("excludes paid expense/payroll entries from P&L Unclassified Exceptions Queue", async () => {
    mockGetSession.mockResolvedValue({
      id: "fin-1",
      name: "Finance Officer",
      email: "fin@test.com",
      role: "finance",
    });
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("EXISTS (SELECT 1 FROM users u")) {
        return { rows: [{ has_manager: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await pnlGet(new Request("http://localhost/api/finance/pnl"));
    expect(res.status).toBe(200);

    const exceptionQueries = mockQuery.mock.calls
      .map(([sql]) => String(sql))
      .filter((sql) => sql.includes("classificationResolvedAt"));
    expect(exceptionQueries).toHaveLength(1);
    expect(exceptionQueries[0]).toContain("NOT IN ('expense', 'payroll')");
    expect(exceptionQueries[0]).toContain("IN ('operations','maintenance','technical'");
  });

  it("allows operationsManager to list & deduct maintenance supplies against open tickets while blocking resolved tickets", async () => {
    const getRes = await maintSuppliesGet(
      new NextRequest("http://localhost/api/hotels/maintenance/supplies"),
    );
    expect(getRes.status).toBe(200);

    const ticketId = "11111111-1111-4111-8111-111111111111";
    const invId = "22222222-2222-4222-8222-222222222222";

    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          id: ticketId,
          ticket_number: "MT202612240001-AA",
          room_id: null,
          room_number: null,
          status: "in_progress",
        },
      ],
    });
    mockDeductSupplyLines.mockResolvedValueOnce([
      {
        inventoryId: invId,
        name: "LED Bulb 15W",
        quantityBefore: 20,
        quantityDeducted: 2,
        quantityAfter: 18,
        stockUnit: "unit",
        enteredQuantity: 2,
        enteredUnit: "unit",
        duplicateSkipped: false,
        lowStockTriggered: false,
      },
    ]);

    const postReq = new NextRequest(
      "http://localhost/api/hotels/maintenance/supplies",
      {
        method: "POST",
        body: JSON.stringify({
          ticketId,
          notes: "Replaced lobby bulbs",
          items: [{ inventoryId: invId, quantity: 2, unit: "unit" }],
        }),
      },
    );
    const postRes = await maintSuppliesPost(postReq);
    expect(postRes.status).toBe(201);
    const body = await postRes.json();
    expect(body.ticketNumber).toBe("MT202612240001-AA");
    expect(mockDeductSupplyLines).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        department: "Technical Operations",
        allowedScopes: ["operations", "shared", "hotel"],
        taskId: ticketId,
      }),
    );

    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          id: ticketId,
          ticket_number: "MT202612240001-AA",
          room_id: null,
          room_number: null,
          status: "resolved",
        },
      ],
    });
    const closedRes = await maintSuppliesPost(
      new NextRequest("http://localhost/api/hotels/maintenance/supplies", {
        method: "POST",
        body: JSON.stringify({
          ticketId,
          items: [{ inventoryId: invId, quantity: 1 }],
        }),
      }),
    );
    expect(closedRes.status).toBe(409);
  });

  it("enforces operationsManager / manager / admin on /api/operations/overview and keeps RBAC & capabilities aligned", async () => {
    expect(canAccessApiRoute("operationsManager", "/api/operations/overview")).toBe(true);
    expect(canAccessApiRoute("operationsManager", "/api/canonical-receipts")).toBe(true);
    expect(canAccessApiRoute("kitchen", "/api/operations/overview")).toBe(false);
    expect(roleDashboardConfig.operationsManager.categories).toContain("administration");
    expect(hasCapability("operationsManager", "attendance.approve")).toBe(true);
    expect(hasCapability("operationsManager", "reports.read")).toBe(false);

    mockGetSession.mockResolvedValue({
      id: "k-1",
      name: "Chef",
      email: "k@test.com",
      role: "kitchen",
    });
    const denied = await opsOverviewGet();
    expect(denied.status).toBe(403);

    mockGetSession.mockResolvedValue({
      id: "ops-1",
      name: "Operations Lead",
      email: "ops@test.com",
      role: "operationsManager",
    });
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("AS total")) {
        return { rows: [{ total: 450 }] };
      }
      return { rows: [{ count: 3 }] };
    });
    const allowed = await opsOverviewGet();
    expect(allowed.status).toBe(200);
    const body = await allowed.json();
    expect(body.metrics).toMatchObject({
      openTickets: 3,
      urgentTickets: 3,
      pendingRepairExpenses: 3,
      approvedUnpaidExpenses: 450,
    });
  });
});
