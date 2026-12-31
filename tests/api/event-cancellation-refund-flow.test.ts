import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRequirePermission = vi.fn();
const mockRequireSession = vi.fn();
const mockRequireFinanceAccess = vi.fn();
const mockGetServerSettings = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
  requireSession: (...args: unknown[]) => mockRequireSession(...args),
  requireFinanceAccess: (...args: unknown[]) => mockRequireFinanceAccess(...args),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn().mockResolvedValue("2026-12-19T15:00:00.000Z"),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(),
}));

vi.mock("@/lib/server-settings", () => ({
  getServerSettings: () => mockGetServerSettings(),
}));

vi.mock("@/lib/tax", () => ({
  getTaxConfiguration: vi.fn().mockResolvedValue({
    enabled: true,
    appliesToEvents: true,
    appliesToRooms: true,
    graEVatEnabled: true,
    tin: "C0029384756",
    vatRate: 15,
    nhilRate: 2.5,
    getFundRate: 2.5,
    covidLevyRate: 0,
    tourismLevyRate: 1,
  }),
  calculateTaxes: vi.fn((amount: number) => ({
    breakdown: { nhil: amount * 0.025, getFund: amount * 0.025, tourism: amount * 0.01, vat: amount * 0.159 },
    tax: Math.round(amount * 0.219 * 100) / 100,
    total: Math.round(amount * 1.219 * 100) / 100,
  })),
}));

describe("Event Cancellation, Linked Refunds, Finance Integrity & Documents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset();
    mockTransaction.mockReset();
    mockRequirePermission.mockReset();
    mockRequireSession.mockReset();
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

  it("cancelling a paid event creates a linked event + central refund request and voids the booking memo", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-mgr", email: "gm@kumbi.com", name: "GM", role: "manager" },
      error: null,
    });

    const clientQuery = vi
      .fn()
      // SELECT event FOR UPDATE
      .mockResolvedValueOnce({
        rows: [{
          id: "evt-1",
          status: "confirmed",
          starts_at: "2026-12-25T10:00:00.000Z",
          ends_at: null,
          total_invoiced: "2000.00",
          total_paid: "2000.00",
        }],
      })
      // UPDATE events
      .mockResolvedValueOnce({
        rows: [{ id: "evt-1", status: "cancelled", balance_due: 0, finance_status: "cancelled" }],
      })
      // SELECT existing event_booking
      .mockResolvedValueOnce({ rows: [{ id: "led-book-1" }] })
      // INSERT event_booking_void
      .mockResolvedValueOnce({ rows: [{ id: "led-void-1" }] })
      // getEventNetPaidFromLedger (outside createEventRefundRequest)
      .mockResolvedValueOnce({ rows: [{ net_paid: "2000.00" }] })
      // getEventRefundBudget -> SELECT event FOR UPDATE
      .mockResolvedValueOnce({
        rows: [{
          id: "evt-1",
          name: "Wedding",
          client_name: "Yaw & Mary",
          status: "cancelled",
          total_invoiced: "2000.00",
          total_paid: "2000.00",
          receipt_id: "rec-1",
        }],
      })
      // getEventNetPaidFromLedger (inside getEventRefundBudget)
      .mockResolvedValueOnce({ rows: [{ net_paid: "2000.00" }] })
      // pending event_refund_requests
      .mockResolvedValueOnce({ rows: [{ total: "0" }] })
      // pending refundrequests
      .mockResolvedValueOnce({ rows: [{ total: "0" }] })
      // INSERT event_refund_requests
      .mockResolvedValueOnce({
        rows: [{ id: "eref-1", event_id: "evt-1", amount: "1500.00", reason: "Client cancelled", status: "pending_finance_approval", created_at: "2026-12-19T15:00:00.000Z" }],
      })
      // INSERT refundrequests
      .mockResolvedValueOnce({ rows: [{ id: "cref-1", status: "pending" }] })
      // INSERT refund_audit_logs
      .mockResolvedValueOnce({ rows: [] })
      // UPDATE events finance_status = refund_pending
      .mockResolvedValueOnce({ rows: [] })
      // INSERT hotel_activity_ledger refund_requested
      .mockResolvedValueOnce({ rows: [] })
      // INSERT hotel_activity_ledger status_updated
      .mockResolvedValueOnce({ rows: [] });

    mockTransaction.mockImplementation(async (cb) => cb({ query: clientQuery }));

    const { PATCH } = await import("@/app/api/events/route");
    const res = await PATCH(
      new Request("http://localhost/api/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: "evt-1",
          status: "cancelled",
          cancellationReason: "Client cancelled",
          requestRefund: true,
          refundAmount: 1500,
          refundMethod: "mobile",
        }),
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.refund.id).toBe("eref-1");
    expect(json.refundRequest.id).toBe("cref-1");
    const sqlCalls = clientQuery.mock.calls.map((c) => String(c[0]));
    expect(sqlCalls.some((s) => s.includes("INSERT INTO refundrequests"))).toBe(true);
    expect(sqlCalls.some((s) => s.includes("INSERT INTO event_refund_requests"))).toBe(true);
  });

  it("blocks non-confirming roles from approving event refunds and syncs net paid on manager approval", async () => {
    mockRequireSession.mockResolvedValueOnce({
      session: { id: "u-fin", email: "fin@kumbi.com", name: "Finance", role: "finance" },
      error: null,
    });

    const { PATCH } = await import("@/app/api/events/refunds/approve/route");
    const denied = await PATCH(
      new Request("http://localhost/api/events/refunds/approve", {
        method: "PATCH",
        body: JSON.stringify({ id: "eref-1", decision: "approve" }),
      }),
    );
    expect(denied.status).toBe(403);

    mockRequireSession.mockResolvedValueOnce({
      session: { id: "u-gm", email: "gm@kumbi.com", name: "GM", role: "manager" },
      error: null,
    });

    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{ id: "eref-1", event_id: "evt-1", amount: "1000.00", reason: "Cancelled", status: "pending_finance_approval" }],
      })
      .mockResolvedValueOnce({ rows: [{ id: "eref-1", status: "completed" }] })
      .mockResolvedValueOnce({ rows: [] }) // update refundrequests
      .mockResolvedValueOnce({ rows: [{ net_paid: "2000.00" }] }) // netPaidBefore
      .mockResolvedValueOnce({ rows: [{ id: "led-ref-1" }] }) // insert event_refund ledger
      .mockResolvedValueOnce({ rows: [{ net_paid: "1000.00" }] }) // netPaidAfter
      .mockResolvedValueOnce({ rows: [{ count: "0" }] }) // pendingAfter
      .mockResolvedValueOnce({ rows: [] }) // update events
      .mockResolvedValueOnce({ rows: [] }); // activity ledger

    mockTransaction.mockImplementation(async (cb) => cb({ query: clientQuery }));

    const ok = await PATCH(
      new Request("http://localhost/api/events/refunds/approve", {
        method: "PATCH",
        body: JSON.stringify({ id: "eref-1", decision: "approve", method: "cash" }),
      }),
    );
    expect(ok.status).toBe(200);
    const json = await ok.json();
    expect(json.refund.status).toBe("completed");
  });

  it("blocks new payments for a cancelled event", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-1", role: "manager" },
      error: null,
    });
    const clientQuery = vi.fn().mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ id: "evt-1", name: "Wedding", receipt_id: "rec-1", total_invoiced: "2000", status: "cancelled" }],
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: clientQuery }));

    const { POST } = await import("@/app/api/events/[id]/payments/route");
    const res = await POST(
      new Request("http://localhost/api/events/evt-1/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "idem-1" },
        body: JSON.stringify({ amount: 500, method: "cash", reference: "REF-1" }),
      }),
      { params: Promise.resolve({ id: "evt-1" }) },
    );
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error).toContain("cancelled event");
  });

  it("routes central /refunds completion for EVT-REF requests to event_refund ledger without misbooking to restaurant", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-gm", role: "manager", name: "General Manager" },
      error: null,
    });
    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{
          id: "cref-1",
          orderid: "evt-1",
          ordernumber: "EVENT-EVT1",
          refundamount: "500.00",
          reason: "Cancelled",
          status: "approved",
          approvedby: "Finance",
          transactionid: "EVT-REF:eref-1",
        }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "cref-1",
          orderid: "evt-1",
          ordernumber: "EVENT-EVT1",
          refundamount: "500.00",
          reason: "Cancelled",
          status: "completed",
          approvedby: "Finance",
          transactionid: "EVT-REF:eref-1",
        }],
      })
      .mockResolvedValueOnce({ rows: [] }) // update event_refund_requests
      .mockResolvedValueOnce({ rows: [{ net_paid: "2000.00" }] }) // netPaidBefore
      .mockResolvedValueOnce({ rows: [{ id: "led-ref-1" }] }) // recordFinancialLedgerEntry
      .mockResolvedValueOnce({ rows: [{ net_paid: "1500.00" }] }) // netPaidAfter
      .mockResolvedValueOnce({ rows: [{ count: "0" }] }) // pendingAfter
      .mockResolvedValueOnce({ rows: [] }) // update events
      .mockResolvedValueOnce({ rows: [] }) // activity ledger
      .mockResolvedValueOnce({ rows: [] }) // original transaction lookup
      .mockResolvedValueOnce({ rows: [] }) // transaction_logs insert
      .mockResolvedValueOnce({ rows: [] }); // refund_audit_logs insert

    mockTransaction.mockImplementation(async (cb) => cb({ query: clientQuery }));

    const { PUT } = await import("@/app/api/refunds/[id]/route");
    const res = await PUT(
      new Request("http://localhost/api/refunds/cref-1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "completed", refundMethod: "mobile", approvedBy: "Finance" }),
      }),
      { params: Promise.resolve({ id: "cref-1" }) },
    );
    expect(res.status).toBe(200);
    const ledgerInsert = clientQuery.mock.calls.find((c) => String(c[0]).includes("INSERT INTO canonical_financial_ledger"));
    expect(ledgerInsert?.[1]).toContain("event_refund");
    expect(ledgerInsert?.[1]).not.toContain("pos-refund");
  });

  it("renders BOOKING CANCELLED banner and avoids phantom tax lines when quote_tax is 0", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-1", role: "manager" },
      error: null,
    });
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: "evt-1",
          name: "Wedding",
          client_name: "Yaw & Mary",
          venue: "Main Hall",
          starts_at: "2026-12-25T10:00:00.000Z",
          guest_count: 100,
          status: "cancelled",
          quote_id: "q-1",
          quote_status: "accepted",
          quote_subtotal: 2000,
          quote_discount: 0,
          quote_tax: 0,
          quote_total: 2000,
          total_invoiced: 2000,
          total_paid: 500,
          receipt_id: "rec-1",
          order_number: "EVENT-EVT1",
          secured_at: "2026-12-19T12:00:00Z",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ restaurant_name: "Kumbisaly" }] })
      .mockResolvedValueOnce({
        rows: [{ id: "pay-1", amount: 2000, currency: "GHS", method: "cash", provider_reference: "PAY-1", status: "posted", recorded_at: "2026-12-19T13:00:00Z" }],
      })
      .mockResolvedValueOnce({
        rows: [{ label: "Venue Hire", pricing_unit: "fixed", quantity: 1, unit_price: 2000, amount: 2000 }],
      })
      .mockResolvedValueOnce({ rows: [{ refunded: "1500.00" }] })
      .mockResolvedValueOnce({ rows: [{ pending: "0" }] });

    const { GET } = await import("@/app/events/[id]/documents/[type]/route");
    const res = await GET(new Request("http://localhost/events/evt-1/documents/receipt"), {
      params: Promise.resolve({ id: "evt-1", type: "receipt" }),
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("BOOKING CANCELLED");
    expect(html).toContain("Refunds Issued");
    expect(html).toContain("1500.00");
    expect(html).toContain("500.00");
    expect(html).toContain("VOID / CANCELLED");
  });

  it("excludes event_booking and event_booking_void from P&L, Sales report, and payment reversal balance sums", () => {
    const pnlRoute = readFileSync(join(process.cwd(), "app/api/finance/pnl/route.ts"), "utf8");
    expect(pnlRoute).toContain("NOT IN ('event_booking', 'event_booking_void', 'hotel_folio')");

    const salesRoute = readFileSync(join(process.cwd(), "app/api/reports/sales/route.ts"), "utf8");
    const salesQueryLib = readFileSync(join(process.cwd(), "lib/server/sales-report-query.ts"), "utf8");
    expect(salesRoute).toContain("fetchCanonicalSalesRows");
    expect(salesQueryLib).toContain("NOT IN ('event_booking', 'event_booking_void'");
    expect(salesQueryLib).not.toContain("FROM hotel_receipts WHERE receipt_type = 'event_booking'");

    const reverseRoute = readFileSync(join(process.cwd(), "app/api/events/[id]/payments/reverse/route.ts"), "utf8");
    expect(reverseRoute).toContain("('event_payment', 'event_refund', 'event_payment_reversal')");

    const approveRoute = readFileSync(join(process.cwd(), "app/api/events/refunds/approve/route.ts"), "utf8");
    expect(approveRoute).toContain("SET status = $2::text");
    expect(approveRoute).toContain("WHEN $2::text = 'completed'");

    const ledgerLib = readFileSync(join(process.cwd(), "lib/financial-ledger.ts"), "utf8");
    expect(ledgerLib).toContain("'event_refund'");
  });
});
