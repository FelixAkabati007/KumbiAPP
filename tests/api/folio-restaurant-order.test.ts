import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockRequirePermission = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockPublishRealtime = vi.fn();
const mockLockStock = vi.fn();
const mockDeductInventory = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: (...args: unknown[]) => mockPublishRealtime(...args),
}));

vi.mock("@/lib/tax", () => ({
  getTaxConfiguration: vi.fn(async () => ({ enabled: false, appliesToRooms: false })),
  calculateTaxes: vi.fn((amount: number) => ({ total: amount, tax: 0 })),
  roundMoney: vi.fn((n: number) => Math.round(n * 100) / 100),
}));

vi.mock("@/lib/pos-order-inventory", () => ({
  lockAndValidateDirectPosStock: (...args: unknown[]) => mockLockStock(...args),
  deductSingleOrderItemInventory: (...args: unknown[]) => mockDeductInventory(...args),
  toSafeUuid: (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null),
}));

describe("hotel folio restaurant-order inventory foreign key integrity", () => {
  const reservationId = "11111111-1111-4111-8111-111111111111";
  const folioId = "22222222-2222-4222-8222-222222222222";
  const kitchenOrderId = "33333333-3333-4333-8333-333333333333";
  const menuItemId = "44444444-4444-4444-8444-444444444444";
  const actorId = "55555555-5555-4555-8555-555555555555";
  const authId = "66666666-6666-4666-8666-666666666666";

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePermission.mockResolvedValue({
      session: { id: actorId, name: "Grace", email: "fd@test.com", role: "frontDesk" },
      error: null,
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockPublishRealtime.mockResolvedValue(undefined);
    mockLockStock.mockResolvedValue({ byId: new Map(), byName: new Map(), byBarcode: new Map() });
    mockDeductInventory.mockResolvedValue(undefined);
  });

  it("inserts kitchenorders first and passes kitchenorders.id (never folio.id) to deductSingleOrderItemInventory", async () => {
    const callOrder: string[] = [];

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM kitchenorders ko")) return { rowCount: 0, rows: [] };
      if (sql.includes("FROM menu_items mi")) {
        return {
          rowCount: 1,
          rows: [
            {
              id: menuItemId,
              name: "Multi-Fruit Drink",
              price: "7.00",
              barcode: null,
              category_slug: "beverages",
              inventory_mode: "direct",
              direct_inventory_id: "77777777-7777-4777-8777-777777777777",
              direct_units_per_sale: "1",
            },
          ],
        };
      }
      if (sql.includes("FROM guest_folios")) {
        return { rowCount: 1, rows: [{ id: folioId }] };
      }
      if (sql.includes("FROM reservations r")) {
        return {
          rowCount: 1,
          rows: [{ reservation_number: "RES-1", status: "checked_in", first_name: "Mr.", last_name: "Edward", room_number: "5" }],
        };
      }
      if (sql.includes("FROM complimentary_authorizations ca")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("table_name = 'kitchenorders'")) {
        return { rowCount: 1, rows: [{ "?column?": 1 }] };
      }
      if (sql.includes("INSERT INTO kitchenorders")) {
        callOrder.push("insert_kitchenorders");
        return { rowCount: 1, rows: [{ id: kitchenOrderId, ordernumber: "FO-REQ-1234" }] };
      }
      if (sql.includes("INSERT INTO kitchen_orderitems")) {
        callOrder.push("insert_kitchen_orderitems");
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("FROM transactions")) return { rowCount: 0, rows: [] };
      if (sql.includes("INSERT INTO transactions")) return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    });

    mockDeductInventory.mockImplementation(async () => {
      callOrder.push("deduct_inventory");
    });

    const { POST } = await import(
      "@/app/api/hotels/folios/[reservationId]/restaurant-order/route"
    );
    const res = await POST(
      new NextRequest(`http://localhost/api/hotels/folios/${reservationId}/restaurant-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: "FO-REQ-1234",
          items: [{ menuItemId, quantity: 1 }],
        }),
      }),
      { params: Promise.resolve({ reservationId }) },
    );

    expect(res.status).toBe(200);
    expect(callOrder).toEqual([
      "insert_kitchenorders",
      "insert_kitchen_orderitems",
      "deduct_inventory",
    ]);
    expect(mockDeductInventory).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: menuItemId, quantity: 1 }),
      expect.objectContaining({
        orderId: kitchenOrderId,
        orderNumber: "FO-REQ-1234",
        sourceType: "hotel_restaurant_order",
      }),
    );
    expect(mockDeductInventory).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ orderId: folioId }),
    );
  });

  it("honors uncapped (approved_amount = 0) VIP folio waivers and logs a valid 'restaurant' usage type", async () => {
    const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    let transactionAmount: string | undefined;
    let usageInsertSql: string | undefined;
    let usageInsertParams: unknown[] | undefined;

    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM kitchenorders ko")) return { rowCount: 0, rows: [] };
      if (sql.includes("FROM menu_items mi")) {
        return {
          rowCount: 1,
          rows: [
            {
              id: menuItemId,
              name: "Multi-Fruit Drink",
              price: "7.00",
              barcode: null,
              category_slug: "beverages",
              inventory_mode: "direct",
              direct_inventory_id: "77777777-7777-4777-8777-777777777777",
              direct_units_per_sale: "1",
            },
          ],
        };
      }
      if (sql.includes("FROM guest_folios")) return { rowCount: 1, rows: [{ id: folioId }] };
      if (sql.includes("FROM reservations r")) {
        return {
          rowCount: 1,
          rows: [{ reservation_number: "VIP-1", status: "checked_in", first_name: "Mr.", last_name: "Frimpong", room_number: "5" }],
        };
      }
      if (sql.includes("FROM complimentary_authorizations ca")) {
        return {
          rowCount: 1,
          rows: [{ id: authId, status: "active", valid_until: futureIso, folio_waived: true, approved_amount: "0", used_amount: "0" }],
        };
      }
      if (sql.includes("table_name = 'kitchenorders'")) return { rowCount: 1, rows: [{ "?column?": 1 }] };
      if (sql.includes("INSERT INTO kitchenorders")) {
        return { rowCount: 1, rows: [{ id: kitchenOrderId, ordernumber: "FO-VIP-1234" }] };
      }
      if (sql.includes("INSERT INTO kitchen_orderitems")) return { rowCount: 1, rows: [] };
      if (sql.includes("INSERT INTO complimentary_authorization_usage")) {
        usageInsertSql = sql;
        usageInsertParams = params;
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("FROM transactions")) return { rowCount: 0, rows: [] };
      if (sql.includes("INSERT INTO transactions")) {
        transactionAmount = String(params?.[1]);
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    });

    const { POST } = await import(
      "@/app/api/hotels/folios/[reservationId]/restaurant-order/route"
    );
    const res = await POST(
      new NextRequest(`http://localhost/api/hotels/folios/${reservationId}/restaurant-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: "FO-VIP-1234",
          items: [{ menuItemId, quantity: 1 }],
        }),
      }),
      { params: Promise.resolve({ reservationId }) },
    );

    expect(res.status).toBe(200);
    expect(transactionAmount).toBe("0.00");
    expect(usageInsertSql).toContain("'restaurant'");
    expect(usageInsertSql).not.toContain("'restaurant_order'");
    expect(usageInsertParams).toEqual([
      authId,
      kitchenOrderId,
      actorId,
      "7.00",
      "Restaurant order FO-VIP-1234 waived through VIP authorization",
    ]);
  });
});
