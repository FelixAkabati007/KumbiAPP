import { beforeEach, describe, expect, it, vi } from "vitest";

const mockQuery = vi.fn();
const mockRequirePermission = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
}));

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/tax", () => ({
  getTaxConfiguration: vi.fn().mockResolvedValue({
    enabled: false,
    appliesToEvents: false,
    appliesToRooms: false,
    graEVatEnabled: false,
    tin: "C000",
    vatRate: 15,
    nhilRate: 2.5,
    getFundRate: 2.5,
    covidLevyRate: 0,
    tourismLevyRate: 1,
  }),
  calculateTaxes: vi.fn(() => ({ breakdown: {}, tax: 0, total: 0 })),
}));

describe("Event Ordered Documents (Confirmation -> Invoice -> Receipt) & Receipt Route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset();
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-ops", email: "ops@kumbiapp.com", role: "operationsManager", name: "Ops Mgr" },
      error: null,
    });
  });

  it("serves Booking Confirmation at Step 1 before payment", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: "evt-1",
          name: "Annual Gala",
          client_name: "Acme Corp",
          venue: "Kumresh Conference Hall",
          starts_at: "2026-12-25T10:00:00.000Z",
          ends_at: null,
          guest_count: 100,
          status: "planning",
          quote_id: "q-1",
          quote_status: "draft",
          quote_subtotal: 1500,
          quote_discount: 0,
          quote_tax: 0,
          quote_total: 1500,
          total_paid: 0,
          receipt_id: null,
          secured_at: null,
        }],
      })
      .mockResolvedValueOnce({ rows: [{ restaurant_name: "Kumbisaly" }] })
      .mockResolvedValueOnce({ rows: [] }) // no payments
      .mockResolvedValueOnce({
        rows: [{ label: "Hall Hire", description: null, pricing_unit: "fixed", quantity: 1, unit_price: 1500, amount: 1500 }],
      });

    const { GET } = await import("@/app/events/[id]/documents/[type]/route");
    const res = await GET(new Request("http://localhost/events/evt-1/documents/confirmation"), {
      params: Promise.resolve({ id: "evt-1", type: "confirmation" }),
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("DOCUMENT 1 OF 3 · BOOKING CONFIRMATION");
    expect(html).toContain("Hall Hire");
  });

  it("blocks Event Invoice before quote approval and blocks Receipt before payment is recorded", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: "evt-1",
          name: "Annual Gala",
          client_name: "Acme Corp",
          venue: "Kumresh Conference Hall",
          starts_at: "2026-12-25T10:00:00.000Z",
          guest_count: 100,
          status: "planning",
          quote_id: "q-1",
          quote_status: "draft",
          quote_subtotal: 1500,
          quote_total: 1500,
          total_paid: 0,
          receipt_id: null,
          secured_at: null,
        }],
      })
      .mockResolvedValueOnce({ rows: [{ restaurant_name: "Kumbisaly" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const { GET } = await import("@/app/events/[id]/documents/[type]/route");
    const invRes = await GET(new Request("http://localhost/events/evt-1/documents/invoice"), {
      params: Promise.resolve({ id: "evt-1", type: "invoice" }),
    });
    expect(invRes.status).toBe(409);

    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: "evt-1",
          name: "Annual Gala",
          client_name: "Acme Corp",
          venue: "Kumresh Conference Hall",
          starts_at: "2026-12-25T10:00:00.000Z",
          guest_count: 100,
          status: "confirmed",
          quote_id: "q-1",
          quote_status: "accepted",
          quote_subtotal: 1500,
          quote_total: 1500,
          total_invoiced: 1500,
          total_paid: 0,
          receipt_id: "rec-1",
          secured_at: "2026-12-19T12:00:00Z",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ restaurant_name: "Kumbisaly" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const rcptRes = await GET(new Request("http://localhost/events/evt-1/documents/receipt"), {
      params: Promise.resolve({ id: "evt-1", type: "receipt" }),
    });
    expect(rcptRes.status).toBe(409);
    const rcptHtml = await rcptRes.text();
    expect(rcptHtml).toContain("Payment Required Before Issuing Receipt");
  });

  it("renders Official Payment Receipt cleanly once deposit/payment is recorded", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: "evt-1",
          name: "Annual Gala",
          client_name: "Acme Corp",
          venue: "Kumresh Conference Hall",
          starts_at: "2026-12-25T10:00:00.000Z",
          guest_count: 100,
          status: "confirmed",
          quote_id: "q-1",
          quote_status: "accepted",
          quote_subtotal: 1500,
          quote_discount: 100,
          quote_tax: 0,
          quote_total: 1400,
          total_invoiced: 1400,
          total_paid: 1400,
          receipt_id: "rec-1",
          order_number: "EVENT-EVT1",
          secured_at: "2026-12-19T12:00:00Z",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ restaurant_name: "Kumbisaly" }] })
      .mockResolvedValueOnce({
        rows: [{ id: "pay-1", amount: 1400, currency: "GHS", method: "mobile_money", provider_reference: "MOMO-123", status: "succeeded", recorded_at: "2026-12-19T12:15:00Z" }],
      })
      .mockResolvedValueOnce({
        rows: [{ label: "Hall Hire", description: null, pricing_unit: "fixed", quantity: 1, unit_price: 1500, amount: 1500 }],
      });

    const { GET } = await import("@/app/events/[id]/documents/[type]/route");
    const res = await GET(new Request("http://localhost/events/evt-1/documents/receipt"), {
      params: Promise.resolve({ id: "evt-1", type: "receipt" }),
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("DOCUMENT 3 OF 3 · OFFICIAL PAYMENT RECEIPT");
    expect(html).toContain("PAID IN FULL (GHS 0.00)");
    expect(html).toContain("MOMO-123");
  });

  it("allows events-permitted roles to fetch event receipts without Front Desk checkIn permission and prints event metadata", async () => {
    mockRequirePermission
      .mockResolvedValueOnce({ session: null, error: new Response("Forbidden", { status: 403 }) }) // checkIn denied
      .mockResolvedValueOnce({ session: { id: "u-ops", email: "ops@kumbiapp.com", role: "operationsManager" }, error: null }); // events allowed

    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: "rec-1",
          order_id: "evt-1",
          order_number: "EVENT-EVT1",
          receipt_type: "event_booking",
          version: 1,
          created_at: "2026-12-19T12:00:00Z",
          snapshot: {
            event: { name: "Annual Gala", client_name: "Acme Corp", venue: "Kumresh Hall", guest_count: 100, starts_at: "2026-12-25T10:00:00Z" },
            items: [{ description: "Hall Hire", quantity: 1, total_amount: 1500 }],
            subtotal: 1500,
            total: 1500,
          },
        }],
      })
      .mockResolvedValueOnce({ rows: [{ restaurant_name: "Kumbisaly" }] })
      .mockResolvedValueOnce({ rows: [{ name: "Annual Gala", client_name: "Acme Corp", venue: "Kumresh Hall", starts_at: "2026-12-25T10:00:00Z", guest_count: 100, total_invoiced: 1500, total_paid: 750, balance_due: 750 }] });

    const { GET } = await import("@/app/api/hotels/receipts/[receiptId]/route");
    const res = await GET(new Request("http://localhost/api/hotels/receipts/rec-1"), {
      params: Promise.resolve({ receiptId: "rec-1" }),
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Annual Gala");
    expect(html).toContain("Acme Corp");
    expect(html).not.toContain("Guest: undefined");
    expect(html).not.toContain("Room: undefined");
  });
});
