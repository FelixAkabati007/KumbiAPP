import { beforeEach, describe, expect, it, vi } from "vitest";
import { canAccessApiRoute } from "@/lib/roles";
import { hasCapability } from "@/lib/capabilities";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRecordFinancialLedgerEntry = vi.fn();
const mockUpsertCanonicalReceipt = vi.fn();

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

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => {}),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: vi.fn(async () => {}),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) =>
    mockRecordFinancialLedgerEntry(...args),
}));

vi.mock("@/lib/server/canonical-receipts-repository", () => ({
  upsertCanonicalReceipt: (...args: unknown[]) =>
    mockUpsertCanonicalReceipt(...args),
}));

vi.mock("@/lib/property-time", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/property-time")>();
  return {
    ...actual,
    getPropertyTimeZone: vi.fn(() => "Africa/Accra"),
    getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-24T13:00:00.000Z"),
  };
});

vi.mock("@/lib/server-settings", () => ({
  getServerSettings: vi.fn(async () => ({
    system: {
      enforceAttendanceBeforeAccess: false,
      taxConfiguration: { enabled: false, appliesToPos: true, vatRate: 15, nhilRate: 2.5, getFundRate: 2.5, tourismLevyRate: 1, covidLevyRate: 0 },
    },
  })),
}));

vi.mock("@/lib/tax", () => ({
  getTaxConfiguration: vi.fn(async () => ({ enabled: false, appliesToPos: true })),
  calculateTaxes: vi.fn((subtotal: number) => ({ tax: 0, total: subtotal, breakdown: {} })),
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

describe("Waiter / Waitress (waiterWaitress) System Engineering Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ 1: 1 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    mockGetSession.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000055",
      email: "waiter@kumbi.com",
      name: "Ama",
      role: "waiterWaitress",
    });
    mockUpsertCanonicalReceipt.mockResolvedValue({ id: "cr-1", receiptNumber: "ORD-1" });
  });

  it("aligns hotel folio API permissions and attendance capabilities for waiterWaitress and restaurantFrontDesk", () => {
    expect(canAccessApiRoute("waiterWaitress", "/api/hotels/checked-in")).toBe(false);
    expect(canAccessApiRoute("waiterWaitress", "/api/hotels/folios/res-1")).toBe(false);
    expect(canAccessApiRoute("restaurantFrontDesk", "/api/hotels/folios/res-1")).toBe(false);
    expect(canAccessApiRoute("frontDesk", "/api/hotels/checked-in")).toBe(true);
    expect(canAccessApiRoute("finance", "/api/hotels/folios/res-1")).toBe(true);

    expect(hasCapability("waiterWaitress", "attendance.read")).toBe(true);
    expect(hasCapability("waiterWaitress", "attendance.register")).toBe(true);
    expect(hasCapability("restaurantFrontDesk", "attendance.read")).toBe(true);
    expect(hasCapability("restaurantFrontDesk", "attendance.register")).toBe(true);
  });

  it("blocks cross-department canonical receipt writes while allowing waiterWaitress restaurant receipts", async () => {
    const { POST } = await import("@/app/api/canonical-receipts/route");

    for (const source of ["hotel", "event", "gym"]) {
      const denied = await POST(
        new Request("http://localhost/api/canonical-receipts", {
          method: "POST",
          body: JSON.stringify({ entityId: "ent-1", receiptNumber: "REC-1", source }),
        }),
      );
      expect(denied.status).toBe(403);
    }

    // Kitchen/housekeeping blocked entirely
    mockGetSession.mockResolvedValueOnce({ id: "k-1", email: "k@kumbi.com", role: "kitchen" });
    const deniedKitchen = await POST(
      new Request("http://localhost/api/canonical-receipts", {
        method: "POST",
        body: JSON.stringify({ entityId: "ent-1", receiptNumber: "ORD-1", source: "restaurant" }),
      }),
    );
    expect(deniedKitchen.status).toBe(403);

    // Waiter persists restaurant receipt cleanly
    const allowed = await POST(
      new Request("http://localhost/api/canonical-receipts", {
        method: "POST",
        body: JSON.stringify({ entityId: "ent-1", receiptNumber: "ORD-1", source: "restaurant" }),
      }),
    );
    expect(allowed.status).toBe(201);
  });

  it("allows waiterWaitress POS calls to /api/transactions/log without 403 and prevents unprivileged ledger writes", async () => {
    const { POST } = await import("@/app/api/transactions/log/route");
    const res = await POST(
      new Request("http://localhost/api/transactions/log", {
        method: "POST",
        body: JSON.stringify({
          orderId: "ord-1",
          amount: 120,
          status: "success",
          paymentMethod: "cash",
          skipFinancialLedger: false,
          metadata: { orderNumber: "ORD-LOG-1", source: "restaurant" },
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mockRecordFinancialLedgerEntry).not.toHaveBeenCalled();
  });

  it("skips opening the physical cash drawer when canOpenCashDrawer is false", async () => {
    const cashDrawerOpenSpy = vi.fn(async () => true);
    vi.doMock("@/lib/cash-drawer", () => ({
      getCashDrawerService: () => ({
        open: cashDrawerOpenSpy,
        getStatus: () => ({ isConnected: true, isOpen: false, error: null }),
        reconnect: async () => true,
      }),
    }));
    vi.doMock("@/lib/settings", () => ({
      getSettings: () => ({
        businessName: "Kumbi",
        businessAddress: "",
        businessPhone: "",
        businessEmail: "",
        account: { restaurantName: "Kumbi", address: "", phone: "", email: "" },
        notifications: { soundEnabled: false },
        system: {
          cashDrawer: { enabled: true },
          barcodeScanner: { enabled: false },
          thermalPrinter: { enabled: false },
          refunds: { enabled: true, maxManagerRefund: 500, requireApproval: true },
          taxConfiguration: { enabled: false, appliesToPos: true },
        },
      }),
    }));

    vi.resetModules();
    const { processPaymentWithIntegration } = await import("@/lib/integration-service");

    const ok = await processPaymentWithIntegration({
      amount: 50,
      subtotal: 50,
      tax: 0,
      method: "cash",
      orderNumber: "ORD-W1",
      orderType: "dine-in",
      tableNumber: "T2",
      canOpenCashDrawer: false,
      items: [{ id: "m1", name: "Soup", description: "", category: "ghanaian", price: 50, quantity: 1, inStock: true }],
    });

    expect(ok).toBe(true);
    expect(cashDrawerOpenSpy).not.toHaveBeenCalled();
    vi.doUnmock("@/lib/cash-drawer");
    vi.doUnmock("@/lib/settings");
  });

  it("writes discounted pricedItems into canonical_financial_ledger metadata on POS completion", async () => {
    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM information_schema.columns")) return { rows: [{ 1: 1 }], rowCount: 1 };
      if (sql.includes("INSERT INTO kitchenorders")) return { rows: [{ id: "ord-w-1" }], rowCount: 1 };
      if (sql.includes("SELECT id FROM transactions")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    });
    mockTransaction.mockImplementationOnce(async (cb: (client: { query: typeof clientQuery }) => unknown) =>
      cb({ query: clientQuery }),
    );

    const { POST } = await import("@/app/api/orders/complete/route");
    const res = await POST(
      new Request("http://localhost/api/orders/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderNumber: "ORD-WAITER-10",
          orderType: "dine-in",
          tableNumber: "T5",
          paymentMethod: "cash",
          total: 90,
          items: [{ id: "m-1", name: "Tilapia", price: 100, quantity: 1, discountPercent: 10 }],
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mockRecordFinancialLedgerEntry).toHaveBeenCalledTimes(1);
    const ledgerCall = mockRecordFinancialLedgerEntry.mock.calls[0]?.[1];
    expect(ledgerCall.metadata.items[0].price).toBe(90);
  });
});
