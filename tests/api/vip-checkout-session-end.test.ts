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

vi.mock("@/lib/services/hotel-folio", () => ({
  syncOverdueRoomCharges: vi.fn(async () => ({ addedNights: 0, overdueNights: 0 })),
  syncShortStayRoomCharges: vi.fn(async () => ({ addedNights: 0, overdueNights: 0 })),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-18T05:00:00.000Z"),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) => mockRecordFinancialLedgerEntry(...args),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => undefined),
}));

describe("VIP checkout complimentary session closure", () => {
  const reservationId = "11111111-1111-4111-8111-111111111111";
  const roomId = "22222222-2222-4222-8222-222222222222";
  const guestId = "33333333-3333-4333-8333-333333333333";
  const folioId = "44444444-4444-4444-8444-444444444444";
  const actorId = "55555555-5555-4555-8555-555555555555";
  const authId = "66666666-6666-4666-8666-666666666666";

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePermission.mockResolvedValue({
      session: { id: actorId, name: "Front Desk", email: "fd@test.com", role: "frontDesk" },
      error: null,
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockRecordFinancialLedgerEntry.mockResolvedValue(undefined);
  });

  it("immediately ends active VIP complimentary authorizations and writes a checked_out audit record", async () => {
    let vipCloseSql = "";
    let auditParams: unknown[] | undefined;

    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM reservations r") && sql.includes("FOR UPDATE")) {
        return {
          rowCount: 1,
          rows: [{ id: reservationId, room_id: roomId, guest_id: guestId, status: "checked_in", check_in_date: "2026-12-17", checked_in_at: "2026-12-17T10:00:00Z" }],
        };
      }
      if (sql.includes("FROM guest_folios WHERE reservation_id")) {
        return { rowCount: 1, rows: [{ id: folioId, total_charges: "0", paid_amount: "0", balance: "0", extras_outstanding: "0" }] };
      }
      if (sql.includes("FROM guest_folio_items")) {
        return { rowCount: 1, rows: [{ category: "room", description: "VIP Complimentary Room Accommodation", quantity: 1, unit_amount: "0", total_amount: "0" }] };
      }
      if (sql.includes("FROM complimentary_authorization_usage u")) {
        return { rowCount: 1, rows: [{ complimentary_amount: "253.00" }] };
      }
      if (sql.includes("UPDATE reservations SET status = 'checked_out'")) {
        return { rowCount: 1, rows: [{ id: reservationId, room_id: roomId, guest_id: guestId, status: "checked_out" }] };
      }
      if (sql.includes("UPDATE rooms SET status = 'dirty'")) {
        return { rowCount: 1, rows: [{ id: roomId }] };
      }
      if (sql.includes("INSERT INTO housekeeping_tasks")) {
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("WHERE id = $1::uuid AND status = 'checked_out'")) {
        return { rowCount: 1, rows: [{ id: reservationId, status: "checked_out", room_id: roomId, guest_id: guestId }] };
      }
      if (sql.includes("UPDATE public.complimentary_authorizations")) {
        vipCloseSql = sql;
        return { rowCount: 1, rows: [{ id: authId }] };
      }
      if (sql.includes("INSERT INTO public.complimentary_authorization_audit")) {
        auditParams = params;
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("UPDATE hotel_receipts")) {
        return { rowCount: 1, rows: [{ id: "rcpt-1", snapshot: { paymentStatus: "paid" } }] };
      }
      if (sql.includes("INSERT INTO operational_outbox")) {
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("INSERT INTO notifications")) {
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    });

    const { POST } = await import("@/app/api/hotels/check-out/route");
    const res = await POST(
      new NextRequest("http://localhost/api/hotels/check-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reservationId, roomId, balancePaid: 0 }),
      }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.persisted).toBe(true);
    expect(body.vipSessionEnded).toBe(true);
    expect(body.closedAuthorizationIds).toEqual([authId]);
    expect(vipCloseSql).toContain("SET status = 'used'");
    expect(vipCloseSql).toContain("WHERE reservation_id = $1::uuid");
    expect(vipCloseSql).toContain("AND status = 'active'");
    expect(auditParams?.[0]).toBe(authId);
    expect(auditParams?.[1]).toBe(actorId);
    expect(JSON.parse(String(auditParams?.[2]))).toMatchObject({
      reservationId,
      roomId,
      complimentaryAmount: 253,
    });
  });

  it("sets vipSessionEnded false when a non-VIP reservation checks out", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM reservations r") && sql.includes("FOR UPDATE")) {
        return { rowCount: 1, rows: [{ id: reservationId, room_id: roomId, guest_id: guestId, status: "checked_in" }] };
      }
      if (sql.includes("FROM guest_folios WHERE reservation_id")) {
        return { rowCount: 1, rows: [{ id: folioId, total_charges: "100", paid_amount: "100", balance: "0", extras_outstanding: "0" }] };
      }
      if (sql.includes("FROM guest_folio_items")) return { rowCount: 0, rows: [] };
      if (sql.includes("FROM complimentary_authorization_usage u")) return { rowCount: 1, rows: [{ complimentary_amount: "0" }] };
      if (sql.includes("UPDATE reservations SET status = 'checked_out'")) return { rowCount: 1, rows: [{ id: reservationId, room_id: roomId, guest_id: guestId }] };
      if (sql.includes("UPDATE rooms SET status = 'dirty'")) return { rowCount: 1, rows: [{ id: roomId }] };
      if (sql.includes("INSERT INTO housekeeping_tasks")) return { rowCount: 1, rows: [] };
      if (sql.includes("WHERE id = $1::uuid AND status = 'checked_out'")) return { rowCount: 1, rows: [{ id: reservationId, status: "checked_out", room_id: roomId, guest_id: guestId }] };
      if (sql.includes("UPDATE public.complimentary_authorizations")) return { rowCount: 0, rows: [] };
      if (sql.includes("UPDATE hotel_receipts")) return { rowCount: 1, rows: [{ id: "rcpt-1", snapshot: {} }] };
      if (sql.includes("INSERT INTO operational_outbox")) return { rowCount: 1, rows: [] };
      if (sql.includes("INSERT INTO notifications")) return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    });

    const { POST } = await import("@/app/api/hotels/check-out/route");
    const res = await POST(
      new NextRequest("http://localhost/api/hotels/check-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reservationId, roomId, balancePaid: 0 }),
      }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.vipSessionEnded).toBe(false);
    expect(body.closedAuthorizationIds).toEqual([]);
  });
});
