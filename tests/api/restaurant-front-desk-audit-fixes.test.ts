import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { canManageEvents, canPerformAction, roleDashboardConfig } from "@/lib/roles";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRecordFinancialLedgerEntry = vi.fn();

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
}));

vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn(async () => {}),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => {}),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) =>
    mockRecordFinancialLedgerEntry(...args),
  getPostedEntityCredits: vi.fn(async () => 0),
  getEventNetPaidFromLedger: vi.fn(async () => 0),
}));

vi.mock("@/lib/property-time", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/property-time")>();
  return {
    ...actual,
    getPropertyTimeZone: vi.fn(() => "Africa/Accra"),
    getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-24T12:00:00.000Z"),
    getAuthoritativeNow: vi.fn(async () => new Date("2026-12-24T12:00:00.000Z")),
  };
});

vi.mock("@/lib/server-settings", () => ({
  getServerSettings: vi.fn(async () => ({
    system: {
      enforceAttendanceBeforeAccess: false,
      taxConfiguration: {
        enabled: false,
        appliesToPos: true,
        vatRate: 15,
        nhilRate: 2.5,
        getFundRate: 2.5,
        tourismLevyRate: 1,
        covidLevyRate: 0,
      },
    },
  })),
}));

vi.mock("@/lib/tax", () => ({
  getTaxConfiguration: vi.fn(async () => ({
    enabled: false,
    appliesToPos: true,
    vatRate: 15,
    nhilRate: 2.5,
    getFundRate: 2.5,
    tourismLevyRate: 1,
    covidLevyRate: 0,
  })),
  calculateTaxes: vi.fn((subtotal: number) => ({
    tax: 0,
    total: subtotal,
    breakdown: {},
  })),
  roundMoney: (v: number) => Math.round(v * 100) / 100,
}));

vi.mock("@/lib/pos-order-inventory", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pos-order-inventory")>();
  return {
    ...actual,
    ensurePosOrderSchema: vi.fn(async () => {}),
    lockAndValidateDirectPosStock: vi.fn(async () => new Map()),
    deductSingleOrderItemInventory: vi.fn(async () => {}),
  };
});

describe("Restaurant Front Desk / POS system engineering audit fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
  });

  it("enforces read-only event capability and exposes dashboard categories cleanly", () => {
    expect(canManageEvents("restaurantFrontDesk")).toBe(false);
    expect(canManageEvents("waiterWaitress")).toBe(false);
    expect(canManageEvents("frontDesk")).toBe(true);
    expect(canManageEvents("manager")).toBe(true);
    expect(canManageEvents("admin")).toBe(true);
    expect(canPerformAction("restaurantFrontDesk", "events", "view")).toBe(true);
    expect(canPerformAction("restaurantFrontDesk", "events", "create")).toBe(false);
    expect(roleDashboardConfig.restaurantFrontDesk.categories).toEqual(["restaurant", "finance", "events"]);
  });

  it("rejects POS client price tampering against authoritative menu_items prices", async () => {
    mockGetSession.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      role: "restaurantFrontDesk",
      email: "rfd@kumbi.com",
    });

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("FROM menu_items WHERE id::text = ANY")) {
        return { rows: [{ id: "menu-jollof", price: "95.00" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const { POST } = await import("@/app/api/orders/complete/route");
    const res = await POST(
      new Request("http://localhost/api/orders/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderNumber: "ORD-TAMPER-1",
          orderType: "dine-in",
          paymentMethod: "cash",
          total: 1,
          items: [{ id: "menu-jollof", name: "Jollof Rice", price: 1, quantity: 1 }],
        }),
      }),
    );

    expect(res.status).toBe(409);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it("blocks restaurantFrontDesk from >10% or fixed discounts without signed supervisor token, and accepts verified tokens", async () => {
    mockGetSession.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      role: "restaurantFrontDesk",
      email: "rfd@kumbi.com",
    });

    const { POST: completeOrder } = await import("@/app/api/orders/complete/route");

    // 1. Fixed discount without approvalToken -> 403
    const deniedFixed = await completeOrder(
      new Request("http://localhost/api/orders/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderNumber: "ORD-DISC-1",
          total: 80,
          orderDiscount: { type: "fixed", value: 20, reason: "Unapproved comp" },
          items: [{ id: "menu-1", name: "Tilapia", price: 100, quantity: 1 }],
        }),
      }),
    );
    expect(deniedFixed.status).toBe(403);

    // 2. Percent > 10% without approvalToken -> 403
    const deniedPct = await completeOrder(
      new Request("http://localhost/api/orders/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderNumber: "ORD-DISC-2",
          total: 50,
          items: [{ id: "menu-1", name: "Tilapia", price: 100, quantity: 1, discountPercent: 50 }],
        }),
      }),
    );
    expect(deniedPct.status).toBe(403);

    // 3. Valid token signed for restaurantManager allows the same 50% concession
    const { createDiscountApprovalToken } = await import("@/lib/pos-pricing");
    const token = createDiscountApprovalToken({
      id: "22222222-2222-4222-8222-222222222222",
      name: "Rest Mgr",
      role: "restaurantManager",
    });

    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM information_schema.columns")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("INSERT INTO kitchenorders")) return { rows: [{ id: "ord-approved" }], rowCount: 1 };
      if (sql.includes("SELECT id FROM transactions")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    });
    mockTransaction.mockImplementationOnce(async (cb: (client: { query: typeof clientQuery }) => unknown) =>
      cb({ query: clientQuery }),
    );

    const approvedRes = await completeOrder(
      new Request("http://localhost/api/orders/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderNumber: "ORD-DISC-3",
          total: 50,
          orderDiscount: { type: "fixed", value: 50, reason: "VIP guest", approvalToken: token },
          items: [{ id: "menu-1", name: "Tilapia", price: 100, quantity: 1 }],
        }),
      }),
    );
    expect(approvedRes.status).toBe(200);
  });

  it("prevents double-taxing thermal receipt payloads when subtotal & tax are passed to integration service", async () => {
    const printReceiptSpy = vi.fn(
      async (_payload: {
        subtotal: number;
        tax: number;
        total: number;
        orderType: string;
        tableNumber: string;
      }) => true,
    );
    vi.doMock("@/lib/thermal-printer", () => ({
      getThermalPrinterService: () => ({
        printReceipt: printReceiptSpy,
        getStatus: () => ({ isConnected: true, paperStatus: "ok", error: null }),
        reconnect: async () => true,
      }),
    }));
    vi.doMock("@/lib/settings", () => ({
      getSettings: () => ({
        businessName: "Kumbi",
        businessAddress: "",
        businessPhone: "",
        businessEmail: "",
        account: { restaurantName: "Kumbi Restaurant", address: "", phone: "", email: "" },
        notifications: { soundEnabled: false },
        system: {
          cashDrawer: { enabled: false },
          barcodeScanner: { enabled: false },
          thermalPrinter: { enabled: true },
          refunds: { enabled: true, maxManagerRefund: 500, requireApproval: true },
          taxConfiguration: { enabled: true, appliesToPos: true, vatRate: 15, nhilRate: 2.5, getFundRate: 2.5, covidLevyRate: 0, tourismLevyRate: 1 },
        },
      }),
    }));

    vi.resetModules();
    const { processPaymentWithIntegration } = await import("@/lib/integration-service");

    const ok = await processPaymentWithIntegration({
      amount: 121,
      subtotal: 100,
      tax: 21,
      method: "card",
      orderNumber: "ORD-PRINT-1",
      orderType: "takeout",
      tableNumber: "T4",
      items: [
        {
          id: "m-1",
          name: "Banku",
          description: "",
          category: "ghanaian",
          price: 100,
          quantity: 1,
          inStock: true,
        },
      ],
    });

    expect(ok).toBe(true);
    expect(printReceiptSpy).toHaveBeenCalledTimes(1);
    const printedPayload = printReceiptSpy.mock.calls[0]?.[0];
    expect(printedPayload).toBeDefined();
    expect(printedPayload!.subtotal).toBe(100);
    expect(printedPayload!.tax).toBe(21);
    expect(printedPayload!.total).toBe(121);
    expect(printedPayload!.orderType).toBe("takeout");
    expect(printedPayload!.tableNumber).toBe("T4");
    vi.doUnmock("@/lib/thermal-printer");
    vi.doUnmock("@/lib/settings");
  });

  it("blocks restaurantFrontDesk from hotel/event/gym receipts and scopes recent/stats to restaurant only", async () => {
    mockGetSession.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      role: "restaurantFrontDesk",
      email: "rfd@kumbi.com",
    });

    const { GET: lookupGet } = await import("@/app/api/receipts/lookup/route");
    const deniedHotel = await lookupGet(
      new NextRequest("http://localhost/api/receipts/lookup?recent=true&source=hotel"),
    );
    expect(deniedHotel.status).toBe(403);

    const deniedEvent = await lookupGet(
      new NextRequest("http://localhost/api/receipts/lookup?query=EVT-1&source=event"),
    );
    expect(deniedEvent.status).toBe(403);

    await lookupGet(new NextRequest("http://localhost/api/receipts/lookup?recent=true&source=all"));
    const lookupSqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(lookupSqls.some((s) => s.includes("FROM hotel_receipts"))).toBe(false);
    expect(lookupSqls.some((s) => s.includes("FROM events"))).toBe(false);
    expect(lookupSqls.some((s) => s.includes("FROM kitchenorders"))).toBe(true);

    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM information_schema.tables")) {
        return {
          rows: [
            { table_name: "hotel_receipts" },
            { table_name: "kitchenorders" },
            { table_name: "canonical_receipts" },
          ],
        };
      }
      return { rows: [{ today: 3, week: 7, month: 12, total: 20 }] };
    });

    const { GET: statsGet } = await import("@/app/api/receipts/stats/route");
    const statsRes = await statsGet();
    expect(statsRes.status).toBe(200);
    const statsSqls = mockQuery.mock.calls.map((c) => String(c[0]));
    const unionQuery = statsSqls.find((s) => s.includes("unified_receipts")) || "";
    expect(unionQuery).not.toContain("FROM hotel_receipts");
    expect(unionQuery).toContain("FROM kitchenorders");
    expect(unionQuery).toContain("LOWER(COALESCE(cr.source, '')) = 'restaurant'");
  });

  it("blocks restaurantFrontDesk from creating, updating/cancelling, securing, or taking event payments", async () => {
    mockGetSession.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      role: "restaurantFrontDesk",
      email: "rfd@kumbi.com",
    });

    const { POST: createEvent, PATCH: patchEvent } = await import("@/app/api/events/route");
    const { POST: secureEvent } = await import("@/app/api/events/secure/route");
    const { POST: payEvent } = await import("@/app/api/events/[id]/payments/route");

    const resCreate = await createEvent(
      new Request("http://localhost/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Banquet", clientName: "X", venue: "Hall", startsAt: "2026-12-30T10:00:00Z", guestCount: 20 }),
      }),
    );
    expect(resCreate.status).toBe(403);
    expect((await resCreate.json()).error).toContain("read-only");

    const resCancel = await patchEvent(
      new Request("http://localhost/api/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: "evt-1", status: "cancelled", requestRefund: true }),
      }),
    );
    expect(resCancel.status).toBe(403);
    expect((await resCancel.json()).error).toContain("cannot modify or cancel");

    const resSecure = await secureEvent(
      new Request("http://localhost/api/events/secure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: "evt-1", quoteId: "q-1" }),
      }),
    );
    expect(resSecure.status).toBe(403);
    expect((await resSecure.json()).error).toContain("cannot secure");

    const resPay = await payEvent(
      new Request("http://localhost/api/events/evt-1/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "k-1" },
        body: JSON.stringify({ amount: 100, method: "cash", reference: "REF-1" }),
      }),
      { params: Promise.resolve({ id: "evt-1" }) },
    );
    expect(resPay.status).toBe(403);
    expect((await resPay.json()).error).toContain("cannot collect");
  });
});
