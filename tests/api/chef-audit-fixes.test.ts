import { beforeEach, describe, expect, it, vi } from "vitest";
import { canAccessPageRoute, canEditRecipes } from "@/lib/roles";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();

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

vi.mock("@/lib/property-time", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/property-time")>();
  return {
    ...actual,
    getCanonicalTransactionTimestamp: vi.fn().mockResolvedValue("2026-12-24T12:00:00Z"),
  };
});

vi.mock("@/lib/performance-service", () => ({
  recordWorkforcePerformanceEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/db/ensure-topup-schema", () => ({
  ensureTopUpReviewSchema: vi.fn(async () => {}),
}));

vi.mock("@/lib/supply-deduction", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supply-deduction")>();
  return {
    ...actual,
    deductInventorySupplyLines: vi.fn(async () => [
      { inventoryId: "inv-1", itemName: "Flour", deducted: 2, unit: "kg", remaining: 8 },
    ]),
  };
});

import { PATCH as orderPatch } from "@/app/api/orders/[id]/route";
import { GET as chefRecipesGet } from "@/app/api/chef/recipes/route";
import { POST as inventoryPost } from "@/app/api/inventory/route";
import { POST as inventoryTopUpPost } from "@/app/api/inventory/[id]/top-up/route";
import { POST as inventoryIssuePost } from "@/app/api/inventory/[id]/issue/route";

describe("Chef (kitchen) System Engineering Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      id: "chef-uuid-1",
      name: "Chef Kojo",
      email: "chef@kumbisaly.com",
      role: "kitchen",
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) {
        return { rows: [{ "?column?": 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
  });

  it("blocks kitchen from cancelling paid orders via PATCH /api/orders/[id] while allowing ready updates", async () => {
    const cancelRes = await orderPatch(
      new Request("http://localhost/api/orders/ord-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "Cancelled" }),
      }),
      { params: Promise.resolve({ id: "ord-1" }) },
    );
    expect(cancelRes.status).toBe(403);

    const invalidRes = await orderPatch(
      new Request("http://localhost/api/orders/ord-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "bogus" }),
      }),
      { params: Promise.resolve({ id: "ord-1" }) },
    );
    expect(invalidRes.status).toBe(400);

    mockTransaction.mockImplementation(async (cb) => {
      const client = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes("SELECT id, ordernumber, status FROM kitchenorders")) {
            return { rowCount: 1, rows: [{ id: "ord-1", ordernumber: "ORD-50", status: "in-progress" }] };
          }
          if (sql.includes("UPDATE kitchenorders")) {
            return { rowCount: 1, rows: [{ id: "ord-1", ordernumber: "ORD-50", status: "ready" }] };
          }
          return { rowCount: 1, rows: [] };
        }),
      };
      return cb(client as unknown as { query: typeof mockQuery });
    });

    const readyRes = await orderPatch(
      new Request("http://localhost/api/orders/ord-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ready" }),
      }),
      { params: Promise.resolve({ id: "ord-1" }) },
    );
    expect(readyRes.status).toBe(200);
  });

  it("evaluates GET /api/chef/recipes shortages in stock units instead of false cross-unit comparisons", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) {
        return { rows: [{ "?column?": 1 }], rowCount: 1 };
      }
      return {
        rows: [
          {
            id: "dish-1",
            name: "Jollof Rice",
            description: "Spiced tomato rice",
            category: "ghanaian",
            ingredients: [
              {
                id: "ing-1",
                name: "Rice",
                quantity: 200,
                unit: "g",
                available: 5,
                inventoryUnit: "kg",
              },
              {
                id: "ing-2",
                name: "Tomato Paste",
                quantity: 3,
                unit: "kg",
                available: 2,
                inventoryUnit: "kg",
              },
              {
                id: "ing-3",
                name: "Ginger",
                quantity: 1,
                unit: "slice",
                available: 5,
                inventoryUnit: "kg",
              },
            ],
            steps: [],
          },
        ],
        rowCount: 1,
      };
    });

    const res = await chefRecipesGet();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toHaveLength(1);
    expect(data[0].ingredients[0]).toMatchObject({
      name: "Rice",
      requiredInStockUnit: 0.2,
      inStock: true,
      isUnitMismatch: false,
    });
    expect(data[0].ingredients[1]).toMatchObject({
      name: "Tomato Paste",
      requiredInStockUnit: 3,
      inStock: false,
      isUnitMismatch: false,
    });
    expect(data[0].ingredients[2]).toMatchObject({
      name: "Ginger",
      requiredInStockUnit: null,
      inStock: false,
      isUnitMismatch: true,
    });
  });

  it("blocks kitchen from direct POST /api/inventory creation and top-up cost overwrites", async () => {
    const createRes = await inventoryPost(
      new Request("http://localhost/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Saffron", quantity: 10, unit: "kg", cost: 900 }),
      }),
    );
    expect(createRes.status).toBe(403);

    const priceRes = await inventoryTopUpPost(
      new Request("http://localhost/api/inventory/inv-1/top-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quantityAdded: 2,
          reason: "Local price check",
          purchasePackagingPrice: 250,
        }),
      }),
      { params: Promise.resolve({ id: "inv-1" }) },
    );
    expect(priceRes.status).toBe(403);
  });

  it("scopes inventory issuance to Kitchen for kitchen role", async () => {
    const forbiddenRes = await inventoryIssuePost(
      new Request("http://localhost/api/inventory/inv-1/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quantity: 1,
          department: "Housekeeping",
          recipientName: "Esi",
        }),
      }),
      { params: Promise.resolve({ id: "inv-1" }) },
    );
    expect(forbiddenRes.status).toBe(403);

    const allowedRes = await inventoryIssuePost(
      new Request("http://localhost/api/inventory/inv-1/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quantity: 2,
          department: "Kitchen",
          recipientName: "Chef Kojo",
        }),
      }),
      { params: Promise.resolve({ id: "inv-1" }) },
    );
    expect(allowedRes.status).toBe(201);
  });

  it("allows kitchen access to Recipe & Inventory split workspace and /menu", () => {
    expect(canEditRecipes("kitchen")).toBe(true);
    expect(canAccessPageRoute("kitchen", "/menu")).toBe(true);
    expect(canAccessPageRoute("kitchen", "/menu-inventory-split-workspace")).toBe(true);
    expect(canAccessPageRoute("kitchen", "/kitchen")).toBe(true);
    expect(canAccessPageRoute("kitchen", "/inventory")).toBe(true);
  });
});
