import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  canAccessApiRoute,
  canConfirmRefund,
  canPerformAction,
  roleCapabilities,
  roleDashboardConfig,
} from "@/lib/roles";
import { classifyRefundDepartment } from "@/lib/refund-scope";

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

vi.mock("@/lib/property-time", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/property-time")>();
  return {
    ...actual,
    getPropertyTimeZone: vi.fn(() => "Africa/Accra"),
    getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-24T10:00:00.000Z"),
  };
});

import { POST as reservationPaymentPost } from "@/app/api/hotels/reservations/[id]/payment/route";
import { POST as roomChangePost } from "@/app/api/hotels/folios/[reservationId]/room-change/route";
import { GET as hotelOverviewGet } from "@/app/api/hotel/overview/route";
import { GET as operationsOverviewGet } from "@/app/api/operations/overview/route";
import { POST as refundsPost } from "@/app/api/refunds/route";
import { PUT as refundByIdPut } from "@/app/api/refunds/[id]/route";
import {
  GET as attendanceManagerGet,
  PATCH as attendanceManagerPatch,
} from "@/app/api/attendance/manager/route";

vi.mock("@/lib/server-settings", () => ({
  getServerSettings: vi.fn(async () => ({
    system: {
      refunds: {
        enabled: true,
        requireApproval: true,
        autoApproveSmallAmounts: false,
        smallAmountThreshold: 0,
        approvalThreshold: 500,
        maxManagerRefund: 1000,
        allowedPaymentMethods: ["cash", "card", "mobile-money"],
      },
      hotels: {},
    },
  })),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => undefined),
}));

vi.mock("@/lib/tax", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tax")>();
  return {
    ...actual,
    getTaxConfiguration: vi.fn(async () => ({ ...actual.defaultTaxConfiguration, enabled: false })),
  };
});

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

  it("enforces hotelManager / manager / admin on /api/hotel/overview, uses valid Neon tables, and aligns capabilities + operations access", async () => {
    expect(canAccessApiRoute("hotelManager", "/api/hotel/overview")).toBe(true);
    expect(canAccessApiRoute("hotelManager", "/api/operations/overview")).toBe(true);
    expect(canAccessApiRoute("kitchen", "/api/hotel/overview")).toBe(false);
    expect(roleDashboardConfig.hotelManager.categories).toContain("finance");
    expect(canConfirmRefund("hotelManager")).toBe(true);
    expect(canConfirmRefund("finance")).toBe(false);

    // Capabilities parity with rolePermissions.hotelManager
    expect(Object.keys(roleCapabilities.hotelManager ?? {})).toEqual(
      expect.arrayContaining([
        "rooms",
        "reservations",
        "housekeeping",
        "maintenance",
        "operations",
        "checkIn",
        "checkOut",
        "guestFolio",
        "refunds",
        "reports",
        "gym",
        "gymPricing",
      ]),
    );
    expect(canPerformAction("hotelManager", "operations", "view")).toBe(true);
    expect(canPerformAction("hotelManager", "refunds", "manage")).toBe(true);
    expect(canPerformAction("hotelManager", "gymPricing", "edit")).toBe(true);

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
      pendingHotelAttendance: 5,
      todayHotelCollections: 5,
      lowStockHotelSupplies: 5,
    });

    const executedSql = mockQuery.mock.calls.map(([sql]) => String(sql)).join("\n");
    expect(executedSql).toContain("attendance_records");
    expect(executedSql).toContain("canonical_financial_ledger");
    expect(executedSql).not.toContain("attendance_logs");
    expect(executedSql).not.toContain("financial_ledger_entries");
    expect(executedSql).not.toContain("'reception'");
    expect(executedSql).not.toContain("'technician'");

    const opsAllowed = await operationsOverviewGet();
    expect(opsAllowed.status).toBe(200);
  });

  it("blocks hotelManager from submitting or confirming non-hotel refunds and classifies folio tags accurately", async () => {
    expect(
      classifyRefundDepartment({
        orderNumber: "RES-101",
        additionalNotes: "[FolioSource:hotel_folio_restaurant]",
      }),
    ).toBe("restaurant");
    expect(
      classifyRefundDepartment({
        orderNumber: "TXN-101",
        additionalNotes: "[FolioSource:hotel_folio]",
      }),
    ).toBe("hotel");
    expect(classifyRefundDepartment({ orderNumber: "EVENT-900" })).toBe("event");
    expect(classifyRefundDepartment({ orderNumber: "GYM-404" })).toBe("gym");

    // POST /api/refunds rejects explicit restaurant/event refund by hotelManager
    const deniedPost = await refundsPost(
      new NextRequest("http://localhost/api/refunds", {
        method: "POST",
        body: JSON.stringify({
          orderId: "ord-rest-1",
          orderNumber: "ORD-1234",
          customerName: "Walk-in",
          originalAmount: 100,
          refundAmount: 50,
          paymentMethod: "cash",
          reason: "Wrong dish",
          source: "restaurant",
        }),
      }),
    );
    expect(deniedPost.status).toBe(403);

    // PUT /api/refunds/[id] blocks hotelManager from confirming restaurant or event refund
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          id: "ref-rest-1",
          orderid: "ord-rest-1",
          ordernumber: "ORD-778",
          transactionid: null,
          additionalnotes: "[FolioSource:hotel_folio_restaurant]",
          status: "pending",
          refundamount: "50.00",
        },
      ],
    });
    const deniedPut = await refundByIdPut(
      new NextRequest("http://localhost/api/refunds/ref-rest-1", {
        method: "PUT",
        body: JSON.stringify({ status: "approved" }),
      }),
      { params: Promise.resolve({ id: "ref-rest-1" }) },
    );
    expect(deniedPut.status).toBe(403);

    // PUT /api/refunds/[id] allows hotelManager to approve hotel reservation refund
    mockQuery
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "ref-hotel-1",
            orderid: "res-1",
            ordernumber: "RES-505",
            transactionid: null,
            additionalnotes: "[FolioSource:hotel_folio]",
            status: "pending",
            refundamount: "120.00",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "ref-hotel-1", ordernumber: "RES-505", status: "approved" }],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });
    const allowedPut = await refundByIdPut(
      new NextRequest("http://localhost/api/refunds/ref-hotel-1", {
        method: "PUT",
        body: JSON.stringify({ status: "approved" }),
      }),
      { params: Promise.resolve({ id: "ref-hotel-1" }) },
    );
    expect(allowedPut.status).toBe(200);
  });

  it("scopes managerial attendance queue and decision PATCH for hotelManager to hotel staff only", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM attendance_records ar")) {
        if (sql.includes("WHERE ar.id = $1::uuid")) {
          return {
            rowCount: 1,
            rows: [{ staff_role: "kitchen", department: "Kitchen", job_classification: "Chef" }],
          };
        }
        return {
          rowCount: 2,
          rows: [
            {
              id: "att-fd-1",
              staff_id: "s-1",
              user_id: "u-1",
              staff_name: "Ama Reception",
              staff_role: "frontDesk",
              department: "Hotel",
              job_classification: "Reception",
              check_in_at: "2026-12-24T06:00:00.000Z",
              check_out_at: null,
              status: "pending",
              verification_status: "pending",
            },
            {
              id: "att-kit-1",
              staff_id: "s-2",
              user_id: "u-2",
              staff_name: "Kojo Chef",
              staff_role: "kitchen",
              department: "Restaurant",
              job_classification: "Chef",
              check_in_at: "2026-12-24T06:00:00.000Z",
              check_out_at: null,
              status: "pending",
              verification_status: "pending",
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const getRes = await attendanceManagerGet();
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.pending).toHaveLength(1);
    expect(getBody.pending[0].id).toBe("att-fd-1");

    const deniedPatch = await attendanceManagerPatch(
      new NextRequest("http://localhost/api/attendance/manager", {
        method: "PATCH",
        body: JSON.stringify({ id: "att-kit-1", status: "verified" }),
      }),
    );
    expect(deniedPatch.status).toBe(403);
  });
});
