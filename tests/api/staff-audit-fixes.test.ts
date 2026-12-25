import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  canAccessApiRoute,
  canPerformAction,
  roleCapabilities,
  roleDashboardConfig,
} from "@/lib/roles";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockUpsertCanonicalReceipt = vi.fn();

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getSession: (...args: unknown[]) => mockGetSession(...args),
  };
});

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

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

vi.mock("@/lib/server/canonical-receipts-repository", () => ({
  upsertCanonicalReceipt: (...args: unknown[]) => mockUpsertCanonicalReceipt(...args),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => {}),
}));

import { GET as transactionsGet } from "@/app/api/transactions/route";
import { GET as hotelActivityGet, POST as hotelActivityPost } from "@/app/api/hotel-activity/route";
import { GET as receiptStatsGet } from "@/app/api/receipts/stats/route";
import { GET as receiptLookupGet } from "@/app/api/receipts/lookup/route";
import { POST as canonicalReceiptsPost } from "@/app/api/canonical-receipts/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/refunds/route";
import { GET as refundLookupGet } from "@/app/api/refunds/lookup/route";
import { POST as performancePost } from "@/app/api/performance/route";

describe("Service Staff (staff) Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      id: "staff-1",
      name: "Service Staff",
      email: "staff@test.com",
      role: "staff",
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("FROM attendance_records ar")) {
        return { rows: [{ ok: 1 }], rowCount: 1 };
      }
      if (String(sql).includes("FROM information_schema.tables")) {
        return {
          rowCount: 3,
          rows: [
            { table_name: "hotel_receipts" },
            { table_name: "kitchenorders" },
            { table_name: "canonical_receipts" },
          ],
        };
      }
      if (String(sql).includes("WITH unified_receipts")) {
        return { rowCount: 1, rows: [{ today: 4, week: 10, month: 20, total: 50 }] };
      }
      return { rows: [], rowCount: 0 };
    });
    mockUpsertCanonicalReceipt.mockResolvedValue({ receiptNumber: "ORD-2026-001", source: "restaurant" });
  });

  it("keeps roleCapabilities.staff aligned with rolePermissions.staff including orderBoard and payments", () => {
    expect(Object.keys(roleCapabilities.staff ?? {})).toEqual(
      expect.arrayContaining(["pos", "orderBoard", "payments", "receipt", "refunds"]),
    );
    expect(canPerformAction("staff", "orderBoard", "view")).toBe(true);
    expect(canPerformAction("staff", "orderBoard", "edit")).toBe(true);
    expect(canPerformAction("staff", "payments", "view")).toBe(true);
    expect(canPerformAction("staff", "payments", "create")).toBe(true);
    expect(roleDashboardConfig.staff.primaryHref).toBe("/staff/attendance");
  });

  it("scopes GET /api/transactions for staff strictly to restaurant even when hotel source is requested", async () => {
    await transactionsGet(new Request("http://localhost/api/transactions?source=hotel"));
    const mainCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("SELECT l.id::text id"),
    );
    expect(mainCall).toBeTruthy();
    expect(mainCall?.[1]).toEqual(["restaurant", 1000]);
  });

  it("blocks staff on /api/hotel-activity while allowing frontDesk", async () => {
    expect(canAccessApiRoute("staff", "/api/hotel-activity")).toBe(false);
    const deniedGet = await hotelActivityGet(new Request("http://localhost/api/hotel-activity"));
    expect(deniedGet.status).toBe(403);

    const deniedPost = await hotelActivityPost(
      new Request("http://localhost/api/hotel-activity", {
        method: "POST",
        body: JSON.stringify({ eventType: "test", entityType: "room", description: "test" }),
      }),
    );
    expect(deniedPost.status).toBe(403);

    mockGetSession.mockResolvedValue({
      id: "fd-1",
      name: "Front Desk",
      email: "fd@test.com",
      role: "frontDesk",
    });
    const allowedGet = await hotelActivityGet(new Request("http://localhost/api/hotel-activity"));
    expect(allowedGet.status).toBe(200);
  });

  it("isolates receipt stats, receipt lookup, and canonical receipt persistence for staff to restaurant only", async () => {
    const statsRes = await receiptStatsGet();
    expect(statsRes.status).toBe(200);
    const statsCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("WITH unified_receipts"),
    );
    const statsSql = String(statsCall?.[0] ?? "");
    expect(statsSql).not.toContain("FROM hotel_receipts");
    expect(statsSql).toContain("AND LOWER(COALESCE(cr.source, '')) = 'restaurant'");

    const deniedLookup = await receiptLookupGet(
      new NextRequest("http://localhost/api/receipts/lookup?source=hotel&recent=true"),
    );
    expect(deniedLookup.status).toBe(403);

    const deniedCanonical = await canonicalReceiptsPost(
      new Request("http://localhost/api/canonical-receipts", {
        method: "POST",
        body: JSON.stringify({
          identity: { entityId: "res-1", receiptNumber: "RES-101", source: "hotel" },
        }),
      }),
    );
    expect(deniedCanonical.status).toBe(403);

    const allowedCanonical = await canonicalReceiptsPost(
      new Request("http://localhost/api/canonical-receipts", {
        method: "POST",
        body: JSON.stringify({
          identity: { entityId: "ord-1", receiptNumber: "ORD-101", source: "restaurant" },
        }),
      }),
    );
    expect(allowedCanonical.status).toBe(201);
  });

  it("scopes GET/POST /api/refunds and GET /api/refunds/lookup to restaurant only for staff", async () => {
    await refundsGet(new Request("http://localhost/api/refunds?statsOnly=true"));
    const statsCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FROM refundrequests"),
    );
    const statsSql = String(statsCall?.[0] ?? "");
    expect(statsSql).toContain("NOT LIKE 'RES-%'");
    expect(statsSql).toContain("NOT LIKE 'EVENT-%'");

    const deniedEventRefund = await refundsPost(
      new Request("http://localhost/api/refunds", {
        method: "POST",
        body: JSON.stringify({
          orderId: "evt-1",
          orderNumber: "EVENT-ABC123",
          customerName: "Client",
          originalAmount: 1000,
          refundAmount: 500,
          paymentMethod: "cash",
          reason: "Cancelled",
        }),
      }),
    );
    expect(deniedEventRefund.status).toBe(403);

    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("FROM attendance_records ar")) {
        return { rows: [{ ok: 1 }], rowCount: 1 };
      }
      if (String(sql).includes("FROM canonical_financial_ledger l")) {
        return {
          rowCount: 1,
          rows: [
            {
              transaction_id: "EVT-PAY-1",
              amount: "500.00",
              payment_method: "cash",
              status: "posted",
              metadata: {
                orderId: "evt-1",
                orderNumber: "EVENT-ABC123",
                source: "event",
              },
            },
          ],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const deniedRefundLookup = await refundLookupGet(
      new Request("http://localhost/api/refunds/lookup?orderNumber=EVENT-ABC123"),
    );
    expect(deniedRefundLookup.status).toBe(403);
  });

  it("rejects staff manual point adjustments on POST /api/performance with 403", async () => {
    const res = await performancePost(
      new Request("http://localhost/api/performance", {
        method: "POST",
        body: JSON.stringify({ staffId: "staff-1", points: 10, reason: "Self bonus" }),
      }),
    );
    expect(res.status).toBe(403);
  });
});
