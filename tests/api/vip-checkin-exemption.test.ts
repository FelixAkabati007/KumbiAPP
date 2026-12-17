import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockRequirePermission = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRecordFinancialLedgerEntry = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) => mockRecordFinancialLedgerEntry(...args),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-17T12:00:00.000Z"),
}));

describe("VIP / Complimentary Exemption pre-check-in payment and check-in flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-fd", name: "Grace", email: "fd@test.com", role: "frontDesk" },
      error: null,
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
  });

  it("rejects complimentary Exemption payment method when no active VIP authorization exists", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "res-1",
            reservation_number: "RES-001",
            status: "confirmed",
            room_id: null,
            base_price: "350.00",
            guest_name: "Regular Guest",
            is_vip: false,
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const { POST } = await import("@/app/api/hotels/reservations/[id]/payment/route");
    const res = await POST(
      new NextRequest("http://localhost/api/hotels/reservations/res-1/payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "complimentary" }),
      }),
      { params: Promise.resolve({ id: "res-1" }) },
    );

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toContain("VIP / Complimentary Authorization");
  });

  it("links a matching unlinked VIP authorization and records GHS 0.00 complimentary exemption", async () => {
    mockQuery
      // reservation query
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "res-vip",
            reservation_number: "RES-VIP-1",
            status: "confirmed",
            room_id: "room-5",
            base_price: "350.00",
            guest_name: "Mr. Frimpong",
            is_vip: false,
          },
        ],
      })
      // unlinked VIP authorization lookup
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "auth-1" }] })
      // link UPDATE
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      // existing pre-checkin transaction check
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      // INSERT transaction
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const { POST } = await import("@/app/api/hotels/reservations/[id]/payment/route");
    const res = await POST(
      new NextRequest("http://localhost/api/hotels/reservations/res-vip/payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "complimentary", authorizationId: "auth-1" }),
      }),
      { params: Promise.resolve({ id: "res-vip" }) },
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ reservationId: "res-vip", amount: 0, isVip: true });
    expect(mockRecordFinancialLedgerEntry).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ amount: 0, paymentMethod: "complimentary" }),
    );
  });

  it("checks in a pre-assigned VIP reservation with GHS 0.00 room charge and logs usage", async () => {
    mockQuery
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ room_type_id: "rt-1", stay_type: "overnight" }] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ room_type_id: "rt-1", room_number: "5" }] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ paid: false, is_vip: true }] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "room-5", room_number: "5" }] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "res-vip", guest_id: "g-1" }] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "auth-1", room_waived: true, approved_amount: "0", used_amount: "0" }],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // guest_folios insert
      .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // guest_folio_items insert
      .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // complimentary_authorization_usage insert
      .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // reservation_room_changes insert
      .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // hotel_activity_ledger insert
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "rec-1", snapshot: { guestName: "Mr. Frimpong", roomNumber: "5", items: [], total: 0 } }],
      }) // hotel_receipts insert
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ reservation_number: "VIP-001", total_charges: "0", room_number: "5" }] });

    const { POST } = await import("@/app/api/hotels/check-in/route");
    const res = await POST(
      new NextRequest("http://localhost/api/hotels/check-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reservationId: "res-vip", roomId: "room-5" }),
      }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ id: "res-vip", roomCharge: 0, totalCharges: 0, roomNumber: "5" });
  });
});
