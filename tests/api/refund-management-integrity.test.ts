import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { extractLinkedGymRefundId } from "@/lib/gym/service";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRequirePermission = vi.fn();
const mockGetServerSettings = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/server-settings", () => ({
  getServerSettings: () => mockGetServerSettings(),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn().mockResolvedValue("2026-12-20T08:00:00.000Z"),
  getAuthoritativeNow: vi.fn().mockResolvedValue(new Date("2026-12-20T08:00:00.000Z")),
}));

describe("Refund Management Integrity & Audit Fixes", () => {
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

  it("allows hotelManager (with refunds permission, without payments) to verify orders via GET /api/refunds/lookup", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "hm-1", name: "Hotel Manager", role: "hotelManager" },
      error: null,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          transaction_id: "TX-ROOM-500",
          amount: "250.00",
          payment_method: "card",
          status: "posted",
          metadata: { orderId: "ord-500", orderNumber: "RES-500", customerName: "Kofi Mensah" },
        },
      ],
    });

    const { GET } = await import("@/app/api/refunds/lookup/route");
    const res = await GET(
      new Request("http://localhost/api/refunds/lookup?orderNumber=RES-500"),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(mockRequirePermission).toHaveBeenCalledWith("refunds");
    expect(data).toHaveLength(1);
    expect(data[0].transaction_id).toBe("TX-ROOM-500");
  });

  it("supports server-side statsOnly=true SQL aggregates and inclusive endDate in GET /api/refunds", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "fin-1", name: "Finance", role: "finance" },
      error: null,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          total: "312",
          pending: "8",
          approved: "4",
          rejected: "10",
          completed: "290",
          total_amount: "45210.50",
        },
      ],
    });

    const { GET } = await import("@/app/api/refunds/route");
    const res = await GET(
      new Request("http://localhost/api/refunds?statsOnly=true"),
    );
    expect(res.status).toBe(200);
    const stats = await res.json();
    expect(stats).toEqual({
      total: 312,
      pending: 8,
      approved: 4,
      rejected: 10,
      completed: 290,
      totalAmount: 45210.5,
    });

    mockQuery.mockResolvedValueOnce({ rows: [] });
    const filteredRes = await GET(
      new Request(
        "http://localhost/api/refunds?source=gym&endDate=2026-12-20&limit=not-a-number",
      ),
    );
    expect(filteredRes.status).toBe(200);
    const sqlText = String(mockQuery.mock.calls[1][0]);
    expect(sqlText).toContain("GYM-REF:%");
    expect(sqlText).toContain("+ INTERVAL '1 day'");
    expect(mockQuery.mock.calls[1][1]).toContain(200);
  });

  it("prevents concurrent hotel_folio over-refunds inside transaction using paid balance minus pending folio refunds", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "fd-1", name: "Front Desk", role: "frontDesk" },
      error: null,
    });

    const clientQuery = vi
      .fn()
      // Folio paid_amount check inside TX
      .mockResolvedValueOnce({ rows: [{ id: "res-1", paid_amount: "300.00" }] })
      // Existing pending hotel_folio refunds = 250
      .mockResolvedValueOnce({ rows: [{ total_pending: "250.00" }] });

    mockTransaction.mockImplementation(async (cb) => cb({ query: clientQuery }));

    const { POST } = await import("@/app/api/refunds/route");
    const res = await POST(
      new Request("http://localhost/api/refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: "res-1",
          orderNumber: "RES-101",
          reservationId: "res-1",
          source: "hotel_folio",
          customerName: "Ama Boateng",
          originalAmount: 300,
          refundAmount: 100,
          paymentMethod: "cash",
          reason: "Partial room refund",
        }),
      }),
    );

    expect(res.status).toBe(409);
    const payload = await res.json();
    expect(payload.error).toContain("paid folio balance");
  });

  it("records authenticated session actor instead of spoofed client approvedBy on PUT /api/refunds/[id]", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "gm-1", name: "Real GM", email: "gm@kumbi.com", role: "manager" },
      error: null,
    });

    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{ id: "ref-1", status: "pending", transactionid: null }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "ref-1", status: "approved", approvedby: "Real GM" }],
      })
      .mockResolvedValueOnce({ rows: [] });

    mockTransaction.mockImplementation(async (cb) => cb({ query: clientQuery }));

    const { PUT } = await import("@/app/api/refunds/[id]/route");
    const res = await PUT(
      new Request("http://localhost/api/refunds/ref-1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "approved",
          approvedBy: "Spoofed Admin Name",
        }),
      }),
      { params: Promise.resolve({ id: "ref-1" }) },
    );

    expect(res.status).toBe(200);
    const updateCall = clientQuery.mock.calls[1];
    expect(updateCall[1][0]).toBe("Real GM");
    expect(updateCall[1][0]).not.toBe("Spoofed Admin Name");
  });

  it("parses linked GYM-REF identifiers and includes Process/Details dialogs on app/refunds/page.tsx", () => {
    expect(extractLinkedGymRefundId("GYM-REF:abc-123")).toBe("abc-123");
    expect(extractLinkedGymRefundId("EVT-REF:abc-123")).toBeNull();

    const refundsPage = readFileSync(
      join(process.cwd(), "app/refunds/page.tsx"),
      "utf-8",
    );
    expect(refundsPage).toContain("Complete Refund Payout");
    expect(refundsPage).toContain("Refund Request Details");
    expect(refundsPage).toContain('<option value="gym">');
    expect(refundsPage).not.toContain('user.role === "Restaurant Manager"');

    const dialogSrc = readFileSync(
      join(process.cwd(), "components/refund-request-dialog.tsx"),
      "utf-8",
    );
    expect(dialogSrc).toContain("/api/refunds/lookup");
    expect(dialogSrc).not.toContain("/api/transactions");
  });
});
