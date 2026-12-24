import { beforeEach, describe, expect, it, vi } from "vitest";
import { canAccessApiRoute } from "@/lib/roles";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (...args: unknown[]) => mockTransaction(...args),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => {}),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: vi.fn(async () => {}),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn(async () => {}),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: vi.fn(async () => ({ id: "led-1" })),
}));

vi.mock("@/lib/finance-backfill", () => ({
  backfillCanonicalFinancialLedger: vi.fn(async () => {}),
}));

vi.mock("@/lib/tax-calc", () => ({
  calculateTaxes: vi.fn((subtotal: number) => ({ total: subtotal })),
  getTaxConfiguration: vi.fn(async () => ({ enabled: false })),
}));

vi.mock("@/lib/db/ensure-variance-table", () => ({
  ensureInventoryVariancesTable: vi.fn(async () => {}),
}));

vi.mock("@/lib/pos-order-inventory", () => ({
  toSafeUuid: vi.fn((v: unknown) => (typeof v === "string" ? v : null)),
  ensurePosOrderSchema: vi.fn(async () => {}),
  normalizePosPaymentMethod: vi.fn((m: string) => m || "cash"),
  lockAndValidateDirectPosStock: vi.fn(async () => ({})),
  deductSingleOrderItemInventory: vi.fn(async () => {}),
}));

import { GET as salesReportGet } from "@/app/api/reports/sales/route";
import { GET as pnlGet } from "@/app/api/finance/pnl/route";
import { GET as financeAccessGet } from "@/app/api/finance/access/route";
import { GET as recipientsGet } from "@/app/api/announcements/recipients/route";
import { GET as restaurantOverviewGet } from "@/app/api/restaurant/overview/route";
import { POST as varianceActionPost } from "@/app/api/inventory/variance/[id]/action/route";
import { POST as completeOrderPost } from "@/app/api/orders/complete/route";

describe("Restaurant Manager (restaurantManager) Role & Department Audit Fixes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("allows restaurantManager to fetch restaurant-scoped Sales Reports & P&L without 403", async () => {
    mockGetSession.mockResolvedValue({ id: "rm-1", role: "restaurantManager" });
    mockQuery.mockResolvedValue({ rows: [{ has_manager: true }] });

    const accessRes = await financeAccessGet();
    expect(accessRes.status).toBe(200);
    const accessBody = await accessRes.json();
    expect(accessBody.departmentScope).toBe("restaurant");
    expect(accessBody.readOnlyOversight).toBe(true);

    mockQuery.mockResolvedValue({ rows: [] });
    const salesRes = await salesReportGet(new Request("http://localhost/api/reports/sales?source=hotel"));
    expect(salesRes.status).toBe(200);
    // Even if query asks for hotel, server enforces source = restaurant for restaurantManager
    const salesSqlParams = mockQuery.mock.calls.at(-1)?.[1] as unknown[];
    expect(salesSqlParams).toContain("restaurant");
    expect(salesSqlParams).not.toContain("hotel");

    mockQuery.mockResolvedValue({ rows: [] });
    const pnlRes = await pnlGet(new Request("http://localhost/api/finance/pnl"));
    expect(pnlRes.status).toBe(200);
    const pnlBody = await pnlRes.json();
    expect(pnlBody.departmentScope).toBe("restaurant");
    expect(pnlBody.departments.map((d: { department: string }) => d.department)).toEqual(["restaurant"]);
    expect(pnlBody.exceptions).toEqual([]);
  });

  it("lets restaurantManager query restaurantFrontDesk and waiterWaitress recipients for announcements", async () => {
    mockGetSession.mockResolvedValue({ id: "rm-1", role: "restaurantManager" });
    mockQuery.mockResolvedValue({
      rows: [{ id: "u-waiter", name: "Kofi Waiter", email: "waiter@kumbi.com", role: "waiterWaitress" }],
    });

    const res = await recipientsGet(new Request("http://localhost/api/announcements/recipients?role=waiterWaitress"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.users).toHaveLength(1);

    mockQuery.mockResolvedValueOnce({
      rows: [{ id: "u-rfd", name: "Grace POS", email: "pos@kumbi.com", role: "restaurantFrontDesk" }],
    });
    const res2 = await recipientsGet(new Request("http://localhost/api/announcements/recipients?role=restaurantFrontDesk"));
    expect(res2.status).toBe(200);
  });

  it("prevents double-discount rejection in POST /api/orders/complete when POS sends both orderDiscount% and item discountPercent", async () => {
    mockGetSession.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      role: "restaurantManager",
      name: "Rest Mgr",
      email: "rm@kumbi.com",
    });

    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM information_schema.columns")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("INSERT INTO kitchenorders")) return { rows: [{ id: "ord-1" }], rowCount: 1 };
      if (sql.includes("SELECT id FROM transactions")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    });
    mockTransaction.mockImplementationOnce(async (cb: (client: { query: typeof clientQuery }) => unknown) =>
      cb({ query: clientQuery }),
    );

    // Original item 100, POS applied 10% ticket discount -> sent discountPercent: 10 + orderDiscount: 10% + total: 90
    const res = await completeOrderPost(
      new Request("http://localhost/api/orders/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderNumber: "ORD-PCT-10",
          orderType: "dine-in",
          paymentMethod: "cash",
          total: 90,
          orderDiscount: { type: "percent", value: 10, reason: "VIP guest" },
          items: [{ id: "item-1", name: "Jollof Rice", price: 100, quantity: 1, discountPercent: 10 }],
        }),
      }),
    );

    expect(res.status).toBe(200);
  });

  it("recalculates container_count and cost_price when restaurantManager approves inventory variance write-off", async () => {
    mockGetSession.mockResolvedValue({ id: "rm-1", role: "restaurantManager", email: "rm@kumbi.com" });

    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM inventory_variances v")) {
        return {
          rows: [{ id: "var-1", status: "pending", reported_by: "kitchen-1", quantity: 5, inventory_item_id: "inv-1", item_name: "Tomato Paste", item_unit: "tins", reason: "expired" }],
          rowCount: 1,
        };
      }
      if (sql.includes("UPDATE inventory")) {
        return { rows: [{ id: "inv-1", name: "Tomato Paste", quantity: 15, unit: "tins" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    mockTransaction.mockImplementationOnce(async (cb: (client: { query: typeof clientQuery }) => unknown) =>
      cb({ query: clientQuery }),
    );

    const res = await varianceActionPost(
      new Request("http://localhost/api/inventory/variance/var-1/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", notes: "Verified expired tins" }),
      }) as unknown as import("next/server").NextRequest,
      { params: Promise.resolve({ id: "var-1" }) },
    );

    expect(res.status).toBe(200);
    const updateInvCall = clientQuery.mock.calls.find((c) => String(c[0]).includes("UPDATE inventory"));
    expect(String(updateInvCall?.[0])).toContain("container_count = CASE");
    expect(String(updateInvCall?.[0])).toContain("cost_price = CASE");
  });

  it("serves Restaurant Service & Stock Pulse only to admin/manager/restaurantManager", async () => {
    expect(canAccessApiRoute("restaurantManager", "/api/restaurant/overview")).toBe(true);

    mockGetSession.mockResolvedValueOnce({ id: "w-1", role: "waiterWaitress" });
    const denied = await restaurantOverviewGet();
    expect(denied.status).toBe(403);

    mockGetSession.mockResolvedValueOnce({ id: "rm-1", role: "restaurantManager" });
    mockQuery.mockResolvedValue({ rows: [{ count: 4, total: 850.5 }] });
    const allowed = await restaurantOverviewGet();
    expect(allowed.status).toBe(200);
    const body = await allowed.json();
    expect(body.role).toBe("restaurantManager");
    expect(body.metrics.activeKitchenOrders).toBe(4);
  });
});
