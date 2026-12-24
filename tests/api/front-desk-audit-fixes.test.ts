import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { canAccessApiRoute, roleDashboardConfig } from "@/lib/roles";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRecordFinancialLedgerEntry = vi.fn();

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

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) =>
    mockRecordFinancialLedgerEntry(...args),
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
      refunds: {
        enabled: true,
        allowedPaymentMethods: ["cash", "card", "mobile"],
        autoApproveSmallAmounts: false,
        smallAmountThreshold: 0,
        requireApproval: true,
        approvalThreshold: 500,
        maxManagerRefund: 5000,
        hotelCancellationWindowMinutes: 120,
      },
    },
  })),
}));

vi.mock("@/lib/tax", () => ({
  getTaxConfiguration: vi.fn(async () => ({ enabled: false })),
  calculateTaxes: vi.fn((subtotal: number) => ({ total: subtotal, tax: 0, subtotal })),
  roundMoney: vi.fn((n: number) => Math.round(n * 100) / 100),
}));

import { GET as transactionsGet } from "@/app/api/transactions/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/refunds/route";
import { POST as roomsPost } from "@/app/api/hotels/rooms/route";
import { PATCH as roomPatch, DELETE as roomDelete } from "@/app/api/hotels/rooms/[id]/route";
import { POST as roomTypesPost } from "@/app/api/hotels/room-types/route";
import { POST as reservationsPost } from "@/app/api/hotels/reservations/route";
import { PATCH as reservationPatch } from "@/app/api/hotels/reservations/[id]/route";
import { POST as groupReservationPost } from "@/app/api/hotels/reservations/group/route";
import { PATCH as guestPatch } from "@/app/api/hotels/guests/[id]/route";
import { PATCH as folioPatch } from "@/app/api/hotels/folios/[reservationId]/route";
import { PATCH as cancelFolioOrderPatch } from "@/app/api/hotels/folios/[reservationId]/restaurant-order/[orderId]/route";
import { POST as checkOutPost } from "@/app/api/hotels/check-out/route";
import { syncOverdueRoomCharges } from "@/lib/services/hotel-folio";

describe("Hotel Front Desk / Reception (frontDesk) Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      id: "fd-1111-1111-4111-8111-111111111111",
      name: "Ama Reception",
      email: "frontdesk@kumbisaly.com",
      role: "frontDesk",
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockRecordFinancialLedgerEntry.mockResolvedValue({ id: "led-fd-1" });
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) {
        return { rows: [{ "?column?": 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
  });

  it("allows frontDesk and restaurantFrontDesk to access /api/transactions and exposes dashboard categories", async () => {
    expect(canAccessApiRoute("frontDesk", "/api/transactions")).toBe(true);
    expect(canAccessApiRoute("restaurantFrontDesk", "/api/transactions")).toBe(true);
    expect(roleDashboardConfig.frontDesk.categories).toEqual(
      expect.arrayContaining(["hotel", "finance", "technical", "events", "gym"]),
    );
    expect(roleDashboardConfig.restaurantFrontDesk.categories).toEqual(
      expect.arrayContaining(["restaurant", "finance", "events"]),
    );

    const res = await transactionsGet(new Request("http://localhost/api/transactions?limit=10"));
    expect(res.status).toBe(200);
    const ledgerQuery = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("SELECT l.id::text id") &&
      String(sql).includes("FROM canonical_financial_ledger l"),
    );
    expect(ledgerQuery).toBeDefined();
    expect(JSON.stringify(ledgerQuery?.[1] ?? [])).toContain("hotel");
  });

  it("scopes GET /api/refunds (stats & list) and POST /api/refunds to hotel sources for frontDesk", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) {
        return { rows: [{ "?column?": 1 }], rowCount: 1 };
      }
      if (sql.includes("COUNT(*)::text AS total")) {
        return {
          rows: [{ total: "2", pending: "1", approved: "0", rejected: "0", completed: "1", total_amount: "350" }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const statsRes = await refundsGet(new Request("http://localhost/api/refunds?statsOnly=true"));
    expect(statsRes.status).toBe(200);
    const statsSql = mockQuery.mock.calls
      .map(([s]) => String(s))
      .find((s) => s.includes("FROM refundrequests"));
    expect(statsSql).toContain("LIKE 'RES-%'");

    const deniedPost = await refundsPost(
      new Request("http://localhost/api/refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: "ord-1",
          orderNumber: "EVENT-99",
          customerName: "Client",
          originalAmount: 500,
          refundAmount: 100,
          paymentMethod: "cash",
          reason: "Test",
          source: "event",
        }),
      }),
    );
    expect(deniedPost.status).toBe(403);
  });

  it("restricts room creation, deletion, room-type creation, and rate changes to management while keeping status/notes editable", async () => {
    const createRoomRes = await roomsPost(
      new NextRequest("http://localhost/api/hotels/rooms", {
        method: "POST",
        body: JSON.stringify({ roomNumber: "99", roomTypeId: "rt-1", price: 10 }),
      }),
    );
    expect(createRoomRes.status).toBe(403);

    const deleteRoomRes = await roomDelete(
      new NextRequest("http://localhost/api/hotels/rooms/r-1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "r-1" }) },
    );
    expect(deleteRoomRes.status).toBe(403);

    const createTypeRes = await roomTypesPost(
      new NextRequest("http://localhost/api/hotels/room-types", {
        method: "POST",
        body: JSON.stringify({ name: "Free Suite", basePrice: 1, maxOccupants: 2 }),
      }),
    );
    expect(createTypeRes.status).toBe(403);

    const priceEditRes = await roomPatch(
      new NextRequest("http://localhost/api/hotels/rooms/r-1", {
        method: "PATCH",
        body: JSON.stringify({ price: "1.00" }),
      }),
      { params: Promise.resolve({ id: "r-1" }) },
    );
    expect(priceEditRes.status).toBe(403);

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (sql.includes("UPDATE rooms SET")) return { rows: [{ id: "r-1", room_number: "5", status: "maintenance" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });

    const statusEditRes = await roomPatch(
      new NextRequest("http://localhost/api/hotels/rooms/r-1", {
        method: "PATCH",
        body: JSON.stringify({ status: "maintenance", notes: "AC repair needed" }),
      }),
      { params: Promise.resolve({ id: "r-1" }) },
    );
    expect(statusEditRes.status).toBe(200);
  });

  it("blocks direct reservation price/paid overrides and custom discounts by frontDesk, and computes server group pricing cleanly", async () => {
    const patchTotalRes = await reservationPatch(
      new NextRequest("http://localhost/api/hotels/reservations/res-1", {
        method: "PATCH",
        body: JSON.stringify({ totalPrice: 0, paidAmount: 500 }),
      }),
      { params: Promise.resolve({ id: "res-1" }) },
    );
    expect(patchTotalRes.status).toBe(403);

    const discountRes = await reservationsPost(
      new NextRequest("http://localhost/api/hotels/reservations", {
        method: "POST",
        body: JSON.stringify({
          guestId: "11111111-1111-4111-8111-111111111111",
          roomTypeId: "22222222-2222-4222-8222-222222222222",
          checkInDate: "2026-12-25",
          checkOutDate: "2026-12-27",
          numberOfGuests: 1,
          discountPercent: 50,
        }),
      }),
    );
    expect(discountRes.status).toBe(403);

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (sql.includes("SELECT base_price, name FROM room_types")) {
        return { rows: [{ base_price: "350.00", name: "Standard Room" }], rowCount: 1 };
      }
      if (sql.includes("AS available")) return { rows: [{ available: "5" }], rowCount: 1 };
      if (sql.includes("AS reference")) return { rows: [{ reference: "GRP202612240001" }], rowCount: 1 };
      if (sql.includes("INSERT INTO booking_groups")) {
        return { rows: [{ id: "grp-1", booking_reference: "GRP202612240001", total_price: "1400.00" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO reservations")) {
        return { rows: [{ id: "r-new", reservation_number: "GRP202612240001-01" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const grpRes = await groupReservationPost(
      new NextRequest("http://localhost/api/hotels/reservations/group", {
        method: "POST",
        body: JSON.stringify({
          guestId: "11111111-1111-4111-8111-111111111111",
          roomTypeId: "22222222-2222-4222-8222-222222222222",
          checkInDate: "2026-12-24",
          checkOutDate: "2026-12-26",
          roomCount: 2,
          totalPrice: 1,
        }),
      }),
    );
    expect(grpRes.status).toBe(201);
    const grpInsert = mockQuery.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO booking_groups"));
    expect(grpInsert?.[1]?.[4]).toBe(1400);
    const childInsert = mockQuery.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO reservations"));
    expect(childInsert?.[1]?.[0]).toBe("GRP202612240001-01");
  });

  it("uses room_types.base_price fallback in syncOverdueRoomCharges, honors VIP room waivers, and rejects folio charges after checkout", async () => {
    const client = {
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes("COALESCE(rm.price, rt.base_price) AS room_rate")) {
          return {
            rows: [
              {
                room_id: "rm-1",
                check_in_date: "2026-12-20",
                check_out_date: "2026-12-22",
                room_rate: "350.00",
                is_vip_room_waived: false,
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes("INSERT INTO guest_folio_items")) return { rowCount: 2, rows: [{ id: "1" }, { id: "2" }] };
        if (sql.includes("AS count")) return { rowCount: 1, rows: [{ count: "2" }] };
        return { rowCount: 1, rows: [] };
      }),
    };

    const overdue = await syncOverdueRoomCharges(
      client as unknown as Parameters<typeof syncOverdueRoomCharges>[0],
      "11111111-1111-4111-8111-111111111111",
      new Date("2026-12-24T12:00:00Z"),
    );
    expect(overdue).toEqual({ addedNights: 2, overdueNights: 2 });

    // VIP room waiver suppresses extra overdue charges
    client.query.mockImplementationOnce(async () => ({
      rows: [
        {
          room_id: "rm-1",
          check_in_date: "2026-12-20",
          check_out_date: "2026-12-22",
          room_rate: "350.00",
          is_vip_room_waived: true,
        },
      ],
      rowCount: 1,
    }));
    const vipOverdue = await syncOverdueRoomCharges(
      client as unknown as Parameters<typeof syncOverdueRoomCharges>[0],
      "11111111-1111-4111-8111-111111111111",
      new Date("2026-12-24T12:00:00Z"),
    );
    expect(vipOverdue.addedNights).toBe(0);

    // Reject PATCH folio charge if reservation is already checked_out
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (sql.includes("FROM guest_folios gf")) {
        return { rows: [{ id: "f-1", reservation_status: "checked_out" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const checkedOutChargeRes = await folioPatch(
      new NextRequest("http://localhost/api/hotels/folios/11111111-1111-4111-8111-111111111111", {
        method: "PATCH",
        body: JSON.stringify({ chargeType: "service", amount: 50, description: "Laundry" }),
      }),
      { params: Promise.resolve({ reservationId: "11111111-1111-4111-8111-111111111111" }) },
    );
    expect(checkedOutChargeRes.status).toBe(409);
  });

  it("persists chosen checkout paymentMethod, reverses container_count + ledger on restaurant-order cancellation, and updates guest profiles", async () => {
    const invalidMethodRes = await checkOutPost(
      new NextRequest("http://localhost/api/hotels/check-out", {
        method: "POST",
        body: JSON.stringify({
          reservationId: "11111111-1111-4111-8111-111111111111",
          roomId: "22222222-2222-4222-8222-222222222222",
          balancePaid: 50,
          paymentMethod: "crypto",
        }),
      }),
    );
    expect(invalidMethodRes.status).toBe(400);

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (sql.includes("FROM reservations r") && sql.includes("FOR UPDATE OF r") && sql.includes("checked_in_at")) {
        return {
          rows: [{ id: "11111111-1111-4111-8111-111111111111", status: "checked_in", reservation_number: "RES-50", guest_name: "Kofi", room_number: "5" }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM reservations r") && sql.includes("COALESCE(rm.price, rt.base_price)")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("AS extras_outstanding")) {
        return { rows: [{ id: "f-1", total_charges: "500.00", paid_amount: "450.00", balance: "50.00", extras_outstanding: "50.00" }], rowCount: 1 };
      }
      if (sql.includes("UPDATE reservations SET status = 'checked_out'")) {
        return { rows: [{ id: "11111111-1111-4111-8111-111111111111", room_id: "22222222-2222-4222-8222-222222222222" }], rowCount: 1 };
      }
      if (sql.includes("UPDATE public.complimentary_authorizations")) return { rows: [], rowCount: 0 };
      if (sql.includes("WHERE id = $1::uuid AND status = 'checked_out'")) {
        return { rows: [{ id: "11111111-1111-4111-8111-111111111111", status: "checked_out", room_id: "22222222-2222-4222-8222-222222222222", guest_id: "g-1" }], rowCount: 1 };
      }
      return { rows: [{ id: "row-1" }], rowCount: 1 };
    });

    const cardCheckoutRes = await checkOutPost(
      new NextRequest("http://localhost/api/hotels/check-out", {
        method: "POST",
        body: JSON.stringify({
          reservationId: "11111111-1111-4111-8111-111111111111",
          roomId: "22222222-2222-4222-8222-222222222222",
          balancePaid: 50,
          paymentMethod: "card",
        }),
      }),
    );
    expect(cardCheckoutRes.status).toBe(200);
    expect(mockRecordFinancialLedgerEntry).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ paymentMethod: "card", amount: 50 }),
    );

    // Restaurant order cancellation updates container_count & canonical_financial_ledger
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (sql.includes("FROM kitchenorders ko")) {
        return { rows: [{ id: "33333333-3333-4333-8333-333333333333", status: "pending", ordernumber: "FO-1", total: 40, folio_item_id: "fi-1", folio_id: "f-1", total_amount: 40 }], rowCount: 1 };
      }
      if (sql.includes("FROM inventory_movements")) {
        return { rows: [{ inventory_id: "inv-1", quantity_delta: -2, menu_item_id: "m-1" }], rowCount: 1 };
      }
      return { rows: [{ id: "1" }], rowCount: 1 };
    });
    const cancelOrderRes = await cancelFolioOrderPatch(
      new NextRequest("http://localhost/api/hotels/folios/11111111-1111-4111-8111-111111111111/restaurant-order/33333333-3333-4333-8333-333333333333", {
        method: "PATCH",
        body: JSON.stringify({ reason: "Guest changed mind" }),
      }),
      {
        params: Promise.resolve({
          reservationId: "11111111-1111-4111-8111-111111111111",
          orderId: "33333333-3333-4333-8333-333333333333",
        }),
      },
    );
    expect(cancelOrderRes.status).toBe(200);
    expect(mockQuery.mock.calls.some(([s]) => String(s).includes("container_count"))).toBe(true);
    expect(mockQuery.mock.calls.some(([s]) => String(s).includes("UPDATE canonical_financial_ledger"))).toBe(true);

    // Guest profile edit
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (sql.includes("UPDATE guests SET")) return { rows: [{ id: "g-1", first_name: "Ama", phone: "+233551234567" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const guestUpdateRes = await guestPatch(
      new NextRequest("http://localhost/api/hotels/guests/g-1", {
        method: "PATCH",
        body: JSON.stringify({ phone: "+233551234567", idType: "Ghana Card", idNumber: "GHA-123" }),
      }),
      { params: Promise.resolve({ id: "g-1" }) },
    );
    expect(guestUpdateRes.status).toBe(200);
  });
});
