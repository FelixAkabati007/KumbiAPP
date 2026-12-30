import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockRequirePermission = vi.fn();
const mockRequireRole = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRecordFinancialLedgerEntry = vi.fn();
const mockLogAudit = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
  requireRole: (...args: unknown[]) => mockRequireRole(...args),
}));

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(async () => ({
    id: "u-admin",
    name: "Admin",
    email: "admin@kumbiapp.com",
    role: "admin",
  })),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => mockLogAudit(...args),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: vi.fn(async () => {}),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => {}),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-29T17:00:00.000Z"),
  getAuthoritativeNow: vi.fn(async () => new Date("2026-12-29T17:00:00.000Z")),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) =>
    mockRecordFinancialLedgerEntry(...args),
}));

vi.mock("@/lib/services/hotel-folio", () => ({
  syncOverdueRoomCharges: vi.fn(async () => ({ addedNights: 0, overdueNights: 0 })),
  syncShortStayRoomCharges: vi.fn(async () => ({ addedBlocks: 0, billableBlocks: 1 })),
}));

vi.mock("@/lib/tax", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tax")>();
  return {
    ...actual,
    getTaxConfiguration: vi.fn(async () => ({
      ...actual.defaultTaxConfiguration,
      enabled: true,
      appliesToRooms: true,
      appliesToPos: true,
      vatRate: 15,
      nhilRate: 2.5,
      getFundRate: 2.5,
      tourismLevyRate: 1.0,
      tourismLevyEnabled: true,
      covidLevyEnabled: false,
      covidLevyRate: 0,
      pricingMode: "exclusive" as const,
    })),
  };
});

import { GET as folioSuppliesGet } from "@/app/api/hotels/folios/supplies/route";
import { PATCH as folioPatch } from "@/app/api/hotels/folios/[reservationId]/route";
import { POST as housekeepingSuppliesPost } from "@/app/api/hotels/housekeeping/supplies/route";

describe("Hotel Folio Retail Segregation, Anti-Collusion Security & DB Audit Logging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePermission.mockResolvedValue({
      session: { id: "00000000-0000-4000-8000-000000000010", name: "Reception", email: "fd@kumbiapp.com", role: "frontDesk" },
      error: null,
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockRecordFinancialLedgerEntry.mockResolvedValue({ id: "led-folio-1" });
    mockLogAudit.mockResolvedValue(undefined);
  });

  it("queries ONLY approved Guest Retail amenities (is_guest_folio_item=true & selling_price>0), excluding bulbs/cleaning/kitchen", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("ALTER TABLE public.inventory")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM public.inventory i")) {
        return {
          rows: [
            {
              id: "sup-1",
              name: "Toothbrush",
              sku: "Brush",
              category: "supply",
              department_scope: "hotel",
              quantity: "24.0000",
              unit: "unit",
              selling_price: "15.00",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await folioSuppliesGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.supplies).toEqual([
      {
        id: "sup-1",
        name: "Toothbrush",
        sku: "Brush",
        category: "supply",
        departmentScope: "hotel",
        quantity: 24,
        unit: "unit",
        sellingPrice: 15,
      },
    ]);

    const sqlExecuted = mockQuery.mock.calls.find(([s]) => String(s).includes("FROM public.inventory i"))?.[0] as string;
    expect(sqlExecuted).toContain("IN ('hotel', 'shared')");
    expect(sqlExecuted).toContain("COALESCE(i.is_guest_folio_item, false) = true");
    expect(sqlExecuted).toContain("i.selling_price > 0");
    expect(sqlExecuted).not.toContain("cost_price");
    expect(sqlExecuted).not.toContain("cost_per_item");
  });

  it("enforces stored selling_price for retail items, applies GRA levies, deducts stock, and writes HOTEL_FOLIO_SUPPLY_SOLD audit log", async () => {
    const reservationId = "11111111-1111-4111-8111-111111111111";
    const supplyId = "22222222-2222-4222-8222-222222222222";

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM guest_folios gf")) {
        return {
          rows: [{
            id: "folio-1",
            reservation_status: "checked_in",
            reservation_number: "RES2026122900002",
            guest_name: "Adwoa",
            room_number: "19",
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM inventory") && sql.includes("FOR UPDATE")) {
        return {
          rows: [{
            id: supplyId,
            name: "Toothbrush",
            category: "supply",
            department_scope: "hotel",
            is_guest_folio_item: true,
            quantity: "24.0000",
            unit: "unit",
            selling_price: "15.00",
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("UPDATE guest_folios")) {
        return { rows: [{ id: "folio-1", reservation_id: reservationId, other_charges: "36.57", total_charges: "219.42", balance: "0.00" }], rowCount: 1 };
      }
      if (sql.includes("FROM guest_folio_items i")) {
        return { rows: [{ id: "gfi-1", category: "other", description: "Toothbrush (Paid Instantly · cash)", quantity: "2", unit_amount: "18.29", total_amount: "36.57", net_amount: "30.00", tax_amount: "6.57" }], rowCount: 1 };
      }
      return { rows: [{ id: "inv-upd" }], rowCount: 1 };
    });

    const res = await folioPatch(
      new NextRequest(`http://localhost/api/hotels/folios/${reservationId}`, {
        method: "PATCH",
        body: JSON.stringify({
          chargeType: "other",
          amount: 2,
          unitAmount: 1,
          quantity: 2,
          inventoryItemId: supplyId,
          description: "Toothbrush",
          payNow: true,
          paymentMethod: "cash",
        }),
      }),
      { params: Promise.resolve({ reservationId }) },
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.addedCharge.subtotal).toBe(30);
    expect(body.addedCharge.tax).toBe(6.57);
    expect(body.addedCharge.total).toBe(36.57);

    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "HOTEL_FOLIO_SUPPLY_SOLD",
        entityType: "INVENTORY",
        entityId: supplyId,
        details: expect.objectContaining({ quantitySold: 2, totalBilled: 36.57 }),
      }),
    );
  });

  it("blocks non-retail operational items (e.g. LED Light Bulbs / kitchen oil) from Folio and logs FOLIO_NON_RETAIL_SUPPLY_BLOCKED", async () => {
    const reservationId = "11111111-1111-4111-8111-111111111111";
    const bulbId = "33333333-3333-4333-8333-333333333333";

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM guest_folios gf")) {
        return {
          rows: [{ id: "folio-1", reservation_status: "checked_in", reservation_number: "RES-1", guest_name: "Test", room_number: "1" }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM inventory") && sql.includes("FOR UPDATE")) {
        return {
          rows: [{ id: bulbId, name: "LED Light Bulbs", category: "supply", department_scope: "hotel", is_guest_folio_item: false, quantity: "24", unit: "unit", selling_price: null }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await folioPatch(
      new NextRequest(`http://localhost/api/hotels/folios/${reservationId}`, {
        method: "PATCH",
        body: JSON.stringify({
          chargeType: "other",
          amount: 10,
          quantity: 1,
          inventoryItemId: bulbId,
        }),
      }),
      { params: Promise.resolve({ reservationId }) },
    );
    expect(res.status).toBe(409);
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "FOLIO_NON_RETAIL_SUPPLY_BLOCKED",
        entityId: bulbId,
      }),
    );
  });

  it("blocks Housekeeping from deducting unlinked supplies or Guest Retail items, and logs collusion attempts + excess usage to Neon", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "00000000-0000-4000-8000-000000000077", name: "Housekeeper", email: "hk@kumbi.com", role: "housekeeping" },
      error: null,
    });

    // 1) Unlinked deduction (missing taskId) blocked & logged
    mockQuery.mockResolvedValueOnce({ rows: [{ enabled: true }] });
    const unlinkedRes = await housekeepingSuppliesPost(
      new NextRequest("http://localhost/api/hotels/housekeeping/supplies", {
        method: "POST",
        body: JSON.stringify({
          items: [{ inventoryId: "44444444-4444-4444-8444-444444444444", quantity: 1, unit: "unit" }],
        }),
      }),
    );
    expect(unlinkedRes.status).toBe(400);
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "HOUSEKEEPING_UNLINKED_DEDUCTION_BLOCKED" }),
    );

    // 2) Attempt to deduct a Guest Retail amenity (Toothbrush) under housekeeping usage -> 403 + HOUSEKEEPING_DEDUCTION_SECURITY_BLOCK
    const taskId = "55555555-5555-4555-8555-555555555555";
    const toothbrushId = "22222222-2222-4222-8222-222222222222";
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("feature_toggles")) return { rows: [{ enabled: true }] };
      if (sql.includes("FROM public.housekeeping_tasks")) {
        return { rows: [{ id: taskId, room_id: "r-19", room_number: "19", task_type: "cleaning" }], rowCount: 1 };
      }
      if (sql.includes("FROM public.inventory") && sql.includes("FOR UPDATE")) {
        return {
          rows: [{
            id: toothbrushId,
            name: "Toothbrush",
            category: "supply",
            department_scope: "hotel",
            is_guest_folio_item: true,
            quantity: "24",
            unit: "unit",
            base_unit: "unit",
            container_unit: null,
            quantity_per_container: "1",
            cost_per_container: null,
            cost_per_item: "2.50",
            density_g_per_ml: null,
            reorder_level: "2",
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const retailAttemptRes = await housekeepingSuppliesPost(
      new NextRequest("http://localhost/api/hotels/housekeeping/supplies", {
        method: "POST",
        body: JSON.stringify({
          taskId,
          items: [{ inventoryId: toothbrushId, quantity: 3, unit: "unit" }],
        }),
      }),
    );
    expect(retailAttemptRes.status).toBe(403);
    expect((await retailAttemptRes.json()).code).toBe("RETAIL_ITEM_FORBIDDEN");
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "HOUSEKEEPING_DEDUCTION_SECURITY_BLOCK",
        details: expect.objectContaining({ code: "RETAIL_ITEM_FORBIDDEN" }),
      }),
    );

    // 3) Internal soap deduction exceeding Standard Room Kit allowance triggers manager notification + HOUSEKEEPING_EXCESS_SUPPLY_CONSUMPTION
    const soapId = "66666666-6666-4666-8666-666666666666";
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("feature_toggles")) return { rows: [{ enabled: true }] };
      if (sql.includes("FROM public.housekeeping_tasks")) {
        return { rows: [{ id: taskId, room_id: "r-19", room_number: "19", task_type: "cleaning" }], rowCount: 1 };
      }
      if (sql.includes("FROM public.inventory") && sql.includes("FOR UPDATE")) {
        return {
          rows: [{
            id: soapId,
            name: "Hand soap",
            category: "supply",
            department_scope: "housekeeping",
            is_guest_folio_item: false,
            quantity: "26",
            unit: "unit",
            base_unit: "unit",
            container_unit: null,
            quantity_per_container: "1",
            cost_per_container: null,
            cost_per_item: "2.00",
            density_g_per_ml: null,
            reorder_level: "2",
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("INSERT INTO public.inventory_movements")) return { rowCount: 1, rows: [{ id: "mov-soap" }] };
      if (sql.includes("FROM public.housekeeping_supply_kits")) {
        return { rows: [{ inventory_id: soapId, quantity: "1" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const excessRes = await housekeepingSuppliesPost(
      new NextRequest("http://localhost/api/hotels/housekeeping/supplies", {
        method: "POST",
        body: JSON.stringify({
          taskId,
          items: [{ inventoryId: soapId, quantity: 4, unit: "unit" }],
        }),
      }),
    );
    expect(excessRes.status).toBe(201);
    expect((await excessRes.json()).excessDetected).toBe(true);
    expect(mockQuery.mock.calls.some(([s]) => String(s).includes("Excess Housekeeping Usage"))).toBe(false);
    const notifInsert = mockQuery.mock.calls.find(([s]) => String(s).includes("INSERT INTO public.notifications"));
    expect(String(notifInsert?.[1]?.[0])).toContain("Excess Housekeeping Usage: Room 19");
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "HOUSEKEEPING_EXCESS_SUPPLY_CONSUMPTION",
        details: expect.objectContaining({
          roomNumber: "19",
          excessDetected: true,
        }),
      }),
    );
  });
});
