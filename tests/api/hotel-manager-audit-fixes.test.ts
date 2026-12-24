import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  canAccessApiRoute,
  canConfirmRefund,
  roleDashboardConfig,
} from "@/lib/roles";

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

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) =>
    mockRecordFinancialLedgerEntry(...args),
}));

vi.mock("@/lib/property-time", () => ({
  getPropertyTimeZone: vi.fn(() => "Africa/Accra"),
  getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-24T10:00:00.000Z"),
}));

import { POST as reservationPaymentPost } from "@/app/api/hotels/reservations/[id]/payment/route";
import { POST as roomChangePost } from "@/app/api/hotels/folios/[reservationId]/room-change/route";
import { GET as hotelOverviewGet } from "@/app/api/hotel/overview/route";

describe("Hotel Manager (hotelManager) Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      id: "hm-1",
      name: "Hotel Lead",
      email: "hm@test.com",
      role: "hotelManager",
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockRecordFinancialLedgerEntry.mockResolvedValue({ id: "led-hm-1" });
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("charges full discounted multi-night total_price on pre-check-in payment instead of 1-night base_price", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            reservation_number: "RES-MULTI-10",
            status: "confirmed",
            room_id: "22222222-2222-4222-8222-222222222222",
            total_price: "1080.00",
            stay_type: "nightly",
            check_in_date: "2026-12-24",
            check_out_date: "2026-12-27",
            base_price: "400.00",
            room_type_name: "Executive Suite",
            guest_name: "Ama Mensah",
            is_vip: false,
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // existing transaction lookup
      .mockResolvedValueOnce({ rowCount: 1, rows: [] }); // INSERT transactions

    const req = new NextRequest(
      "http://localhost/api/hotels/reservations/11111111-1111-4111-8111-111111111111/payment",
      {
        method: "POST",
        body: JSON.stringify({ method: "cash" }),
      },
    );
    const res = await reservationPaymentPost(req, {
      params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.amount).toBe(1080);
    expect(mockRecordFinancialLedgerEntry).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ amount: 1080 }),
    );
  });

  it("falls back to base_price * nights when total_price is null on multi-night reservation", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "11111111-1111-4111-8111-111111111112",
            reservation_number: "RES-NIGHTS-3",
            status: "confirmed",
            room_id: "22222222-2222-4222-8222-222222222222",
            total_price: null,
            stay_type: "nightly",
            check_in_date: "2026-12-24",
            check_out_date: "2026-12-27",
            base_price: "400.00",
            room_type_name: "Deluxe Room",
            guest_name: "Kwame Boateng",
            is_vip: false,
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const req = new NextRequest(
      "http://localhost/api/hotels/reservations/11111111-1111-4111-8111-111111111112/payment",
      {
        method: "POST",
        body: JSON.stringify({ method: "card" }),
      },
    );
    const res = await reservationPaymentPost(req, {
      params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111112" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.amount).toBe(1200);
  });

  it("recalculates guest_folios totals and balance atomically on room-change", async () => {
    const resId = "33333333-3333-4333-8333-333333333333";
    const newTypeId = "44444444-4444-4444-8444-444444444444";
    const newRoomId = "55555555-5555-4555-8555-555555555555";

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM reservations r JOIN room_types")) {
        return {
          rowCount: 1,
          rows: [
            {
              id: resId,
              room_id: "66666666-6666-4666-8666-666666666666",
              room_type_id: "77777777-7777-4777-8777-777777777777",
              status: "checked_in",
              current_rate: "300.00",
            },
          ],
        };
      }
      if (sql.includes("FROM room_types rt LEFT JOIN rooms")) {
        return {
          rowCount: 1,
          rows: [{ id: newTypeId, base_price: "500.00", room_id: newRoomId }],
        };
      }
      if (sql.includes("UPDATE guest_folios gf")) {
        return {
          rowCount: 1,
          rows: [
            {
              id: "folio-1",
              room_charge: "500.00",
              total_charges: "500.00",
              paid_amount: "300.00",
              balance: "200.00",
            },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    });

    const req = new NextRequest(
      `http://localhost/api/hotels/folios/${resId}/room-change`,
      {
        method: "POST",
        body: JSON.stringify({
          roomTypeId: newTypeId,
          roomId: newRoomId,
          reason: "Guest upgraded to executive room",
        }),
      },
    );
    const res = await roomChangePost(req, {
      params: Promise.resolve({ reservationId: resId }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rateDifference).toBe(200);
    expect(body.folio).toEqual({
      id: "folio-1",
      roomCharge: 500,
      totalCharges: 500,
      paidAmount: 300,
      balance: 200,
    });
    const guestFolioUpdates = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("UPDATE guest_folios gf"),
    );
    expect(guestFolioUpdates).toHaveLength(1);
  });

  it("enforces hotelManager / manager / admin on /api/hotel/overview and keeps finance category + refund permission consistent", async () => {
    expect(canAccessApiRoute("hotelManager", "/api/hotel/overview")).toBe(true);
    expect(canAccessApiRoute("kitchen", "/api/hotel/overview")).toBe(false);
    expect(roleDashboardConfig.hotelManager.categories).toContain("finance");
    expect(canConfirmRefund("hotelManager")).toBe(true);
    expect(canConfirmRefund("finance")).toBe(false);

    mockGetSession.mockResolvedValue({
      id: "w-1",
      name: "Waiter",
      email: "w@test.com",
      role: "waiterWaitress",
    });
    const denied = await hotelOverviewGet();
    expect(denied.status).toBe(403);

    mockGetSession.mockResolvedValue({
      id: "hm-1",
      name: "Hotel Lead",
      email: "hm@test.com",
      role: "hotelManager",
    });
    mockQuery.mockResolvedValue({ rows: [{ count: 5, total: 5 }] });
    const allowed = await hotelOverviewGet();
    expect(allowed.status).toBe(200);
    const body = await allowed.json();
    expect(body.metrics).toMatchObject({
      availableRooms: 5,
      occupiedRooms: 5,
      pendingHousekeepingTasks: 5,
      pendingHotelRefunds: 5,
    });
  });
});
