import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canConfirmRefund, hasPermission } from "@/lib/roles";
import { financeClassificationMetadata } from "@/lib/finance-classification";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRequirePermission = vi.fn();
const mockRequireSession = vi.fn();
const mockGetServerSettings = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
  requireSession: (...args: unknown[]) => mockRequireSession(...args),
}));

vi.mock("@/lib/server-settings", () => ({
  getServerSettings: () => mockGetServerSettings(),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn().mockResolvedValue("2026-12-20T06:00:00.000Z"),
  getAuthoritativeNow: vi.fn().mockResolvedValue(new Date("2026-12-20T06:00:00.000Z")),
}));

describe("Finance P&L Integrity, Hotel Folio Instant Pay/Refund & 4-Role Refund Confirmation RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset();
    mockTransaction.mockReset();
    mockGetServerSettings.mockResolvedValue({
      system: {
        refunds: {
          enabled: true,
          allowedPaymentMethods: ["cash", "card", "mobile"],
          maxManagerRefund: 1000,
          approvalThreshold: 100,
          requireApproval: true,
          autoApproveSmallAmounts: false,
          smallAmountThreshold: 50,
          hotelCancellationWindowMinutes: 30,
        },
      },
    });
  });

  it("allows only admin, manager, hotelManager, and restaurantManager to confirm refunds while enabling hotelManager refunds access", () => {
    expect(canConfirmRefund("admin")).toBe(true);
    expect(canConfirmRefund("manager")).toBe(true);
    expect(canConfirmRefund("hotelManager")).toBe(true);
    expect(canConfirmRefund("restaurantManager")).toBe(true);

    expect(canConfirmRefund("frontDesk")).toBe(false);
    expect(canConfirmRefund("staff")).toBe(false);
    expect(canConfirmRefund("finance")).toBe(false);
    expect(canConfirmRefund("operationsManager")).toBe(false);
    expect(canConfirmRefund("kitchen")).toBe(false);

    expect(hasPermission("hotelManager", "refunds")).toBe(true);
  });

  it("blocks frontDesk/staff/finance from PUT /api/refunds/[id] and PATCH /api/events/refunds/approve with 403", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-fd", role: "frontDesk", name: "Reception" },
      error: null,
    });
    const { PUT } = await import("@/app/api/refunds/[id]/route");
    const deniedCentral = await PUT(
      new Request("http://localhost/api/refunds/r-1", {
        method: "PUT",
        body: JSON.stringify({ status: "approved", approvedBy: "Reception" }),
      }),
      { params: Promise.resolve({ id: "r-1" }) },
    );
    expect(deniedCentral.status).toBe(403);

    mockRequireSession.mockResolvedValue({
      session: { id: "u-fin", role: "finance", name: "Finance" },
      error: null,
    });
    const { PATCH } = await import("@/app/api/events/refunds/approve/route");
    const deniedEvent = await PATCH(
      new Request("http://localhost/api/events/refunds/approve", {
        method: "PATCH",
        body: JSON.stringify({ id: "eref-1", decision: "approve" }),
      }),
    );
    expect(deniedEvent.status).toBe(403);
  });

  it("classifies hotel-restaurant-paid-at-order to Restaurant and deduplicates backfill & excludes unpaid guest-folio charges", () => {
    expect(financeClassificationMetadata("hotel-restaurant-paid-at-order", "Restaurant")).toMatchObject({
      department: "Restaurant",
      businessUnit: "Restaurant",
    });

    const backfill = readFileSync(join(process.cwd(), "lib/finance-backfill.ts"), "utf8");
    expect(backfill).toContain("COALESCE(t.method::text, '') <> 'guest-folio'");
    expect(backfill).toContain("'pos-order:' || t.transaction_reference");

    const pnlRoute = readFileSync(join(process.cwd(), "app/api/finance/pnl/route.ts"), "utf8");
    expect(pnlRoute).toContain("COALESCE(payment_method, '') <> 'guest-folio'");
    expect(pnlRoute).toContain("'hotel_folio'");
  });

  it("processes Hotel Folio instant payment in PATCH /api/hotels/folios/[reservationId] with zero balance impact", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "11111111-1111-1111-1111-111111111111", name: "Front Desk", email: "fd@kumbi.com", role: "frontDesk" },
      error: null,
    });

    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{ id: "folio-1", reservation_status: "checked_in", reservation_number: "RES-101", guest_name: "John Mensah", room_number: "5" }],
      })
      .mockResolvedValueOnce({ rows: [] }) // insert guest_folio_items
      .mockResolvedValueOnce({ rows: [] }) // insert transactions
      .mockResolvedValueOnce({ rows: [{ id: "led-1" }] }) // recordFinancialLedgerEntry
      .mockResolvedValueOnce({
        rows: [{ id: "folio-1", total_charges: "170.00", paid_amount: "170.00", balance: "0.00" }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "item-1", description: "Toothbrush (Paid Instantly · cash)", total_amount: "20.00" }],
      });
    mockTransaction.mockImplementation(async (cb) => cb({ query: clientQuery }));

    const { PATCH } = await import("@/app/api/hotels/folios/[reservationId]/route");
    const res = await PATCH(
      new NextRequest("http://localhost/api/hotels/folios/22222222-2222-2222-2222-222222222222", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chargeType: "other",
          amount: 20,
          description: "Toothbrush",
          payNow: true,
          paymentMethod: "cash",
        }),
      }),
      { params: Promise.resolve({ reservationId: "22222222-2222-2222-2222-222222222222" }) },
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.balance).toBe("0.00");
    const ledgerCall = clientQuery.mock.calls.find((c) => String(c[0]).includes("INSERT INTO canonical_financial_ledger"));
    expect(ledgerCall?.[1]).toContain("credit");
    expect(ledgerCall?.[1]).toContain("hotel_folio_instant");
  });

  it("routes completed Hotel Folio refund via PUT /api/refunds/[id] to Hotel department and adjusts guest_folios", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "hm-1", name: "Hotel Manager", email: "hm@kumbi.com", role: "hotelManager" },
      error: null,
    });
    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{
          id: "ref-h-1",
          orderid: "res-1",
          ordernumber: "RES-101",
          customername: "John Mensah",
          refundamount: "20.00",
          reason: "Returned item",
          status: "approved",
          approvedby: "Hotel Manager",
          additionalnotes: "[FolioSource:hotel_folio] [Reservation:res-1] Item: Toothbrush",
        }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "ref-h-1",
          orderid: "res-1",
          ordernumber: "RES-101",
          customername: "John Mensah",
          refundamount: "20.00",
          reason: "Returned item",
          status: "completed",
          approvedby: "Hotel Manager",
          additionalnotes: "[FolioSource:hotel_folio] [Reservation:res-1] Item: Toothbrush",
        }],
      })
      .mockResolvedValueOnce({ rows: [] }) // transaction_logs lookup
      .mockResolvedValueOnce({ rows: [] }) // transactions lookup
      .mockResolvedValueOnce({ rows: [] }) // transaction_logs insert
      .mockResolvedValueOnce({ rows: [{ id: "led-ref-1" }] }) // canonical_financial_ledger insert
      .mockResolvedValueOnce({ rows: [] }) // guest_folios update
      .mockResolvedValueOnce({ rows: [] }); // refund_audit_logs insert

    mockTransaction.mockImplementation(async (cb) => cb({ query: clientQuery }));

    const { PUT } = await import("@/app/api/refunds/[id]/route");
    const res = await PUT(
      new Request("http://localhost/api/refunds/ref-h-1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "completed", refundMethod: "cash", approvedBy: "Hotel Manager" }),
      }),
      { params: Promise.resolve({ id: "ref-h-1" }) },
    );

    expect(res.status).toBe(200);
    const ledgerCall = clientQuery.mock.calls.find((c) => String(c[0]).includes("INSERT INTO canonical_financial_ledger"));
    expect(ledgerCall?.[1]).toContain("hotel_folio_refund");
    expect(ledgerCall?.[1]).not.toContain("pos-refund");
    const folioUpdate = clientQuery.mock.calls.find((c) => String(c[0]).includes("UPDATE guest_folios"));
    expect(folioUpdate).toBeTruthy();
  });
});
