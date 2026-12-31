import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import path from "node:path";

const mockRequireRole = vi.fn();
const mockRequirePermission = vi.fn();
const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRecordAndCheckLoginAttempt = vi.fn();
const mockClearSessionData = vi.fn();
const mockLockAndValidateDirectPosStock = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requireRole: (...args: unknown[]) => mockRequireRole(...args),
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/auth", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
  comparePassword: vi.fn().mockResolvedValue(true),
  signToken: vi.fn().mockResolvedValue("signed-jwt"),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) => mockTransaction(cb),
}));

vi.mock("@/lib/rate-limit", () => ({
  recordAndCheckLoginAttempt: (...args: unknown[]) => mockRecordAndCheckLoginAttempt(...args),
}));

vi.mock("@/lib/session-manager", () => ({
  clearSessionData: (...args: unknown[]) => mockClearSessionData(...args),
}));

vi.mock("@/lib/pos-order-inventory", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pos-order-inventory")>();
  return {
    ...actual,
    ensurePosOrderSchema: vi.fn().mockResolvedValue(undefined),
    lockAndValidateDirectPosStock: (...args: unknown[]) => mockLockAndValidateDirectPosStock(...args),
    recordDirectPosSaleInventory: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("@/lib/pos-pricing", () => ({
  validateAndResolvePosOrderPricing: vi.fn().mockResolvedValue({
    ok: true,
    pricedItems: [
      { id: "item-1", name: "Jollof Rice", price: 50, quantity: 1, category: "food" },
    ],
    pricedItemsSubtotal: 50,
  }),
  normalizePosPaymentMethod: vi.fn((m: string) => m || "cash"),
  createDiscountApprovalToken: vi.fn(() => "approval-token"),
  SUPERVISOR_DISCOUNT_ROLES: new Set(["admin", "manager", "generalManager", "restaurantManager"]),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: vi.fn().mockResolvedValue({ id: "led-1" }),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn().mockResolvedValue(undefined),
}));

const mockCookiesDelete = vi.fn();
const mockCookiesGet = vi.fn();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: mockCookiesGet,
    delete: mockCookiesDelete,
    set: vi.fn(),
  })),
}));

import { POST as faviconPost } from "@/app/api/favicon/route";
import { POST as verifyEmailPost } from "@/app/api/auth/verify-email/route";
import { POST as verifyManagerPost } from "@/app/api/auth/verify-manager/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { POST as completeOrderPost } from "@/app/api/orders/complete/route";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { runOperationalOutboxDrain } from "@/lib/outbox-processor";

describe("Batch 1 Security & Transactional Integrity Hardening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockRecordAndCheckLoginAttempt.mockResolvedValue(false);
    mockClearSessionData.mockResolvedValue(undefined);
    mockLockAndValidateDirectPosStock.mockResolvedValue({ items: [] });
  });

  it("blocks unauthenticated POST /api/favicon and removes /api/favicon from middleware isPublicApi", async () => {
    const middlewareSrc = readFileSync(path.join(process.cwd(), "middleware.ts"), "utf8");
    const isPublicBlock = middlewareSrc.slice(
      middlewareSrc.indexOf("const isPublicApi"),
      middlewareSrc.indexOf("if (isPublicApi)"),
    );
    expect(isPublicBlock).not.toContain('"/api/favicon"');

    mockRequireRole.mockResolvedValueOnce({
      session: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    });
    const req = new NextRequest("http://localhost/api/favicon", { method: "POST" });
    const res = await faviconPost(req);
    expect(res.status).toBe(401);
  });

  it("rejects expired verification tokens in POST /api/auth/verify-email", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "tok-1",
          expires_at: new Date(Date.now() - 60_000).toISOString(),
          used_at: null,
        },
      ],
      rowCount: 1,
    });

    const req = new Request("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "staff@kumbiapp.com", token: "expired-token" }),
    });
    const res = await verifyEmailPost(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.toLowerCase()).toContain("expired");
  });

  it("rate-limits and checks is_active = true in POST /api/auth/verify-manager", async () => {
    mockGetSession.mockResolvedValueOnce({ id: "cashier-1", role: "staff", email: "c@kumbiapp.com" });
    mockRecordAndCheckLoginAttempt.mockResolvedValueOnce(true);

    const rateLimitedReq = new Request("http://localhost/api/auth/verify-manager", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ managerEmailOrName: "admin@kumbiapp.com", pinOrPassword: "wrong" }),
    });
    const limitedRes = await verifyManagerPost(rateLimitedReq);
    expect(limitedRes.status).toBe(429);

    mockGetSession.mockResolvedValueOnce({ id: "cashier-1", role: "staff", email: "c@kumbiapp.com" });
    mockRecordAndCheckLoginAttempt.mockResolvedValueOnce(false);
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const inactiveReq = new Request("http://localhost/api/auth/verify-manager", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ managerEmailOrName: "disabled-mgr@kumbiapp.com", pinOrPassword: "secret" }),
    });
    await verifyManagerPost(inactiveReq);
    const sqlCall = String(mockQuery.mock.calls[0]?.[0] || "");
    expect(sqlCall).toContain("COALESCE(is_active, true) = true");
  });

  it("clears both auth_token and session_token on POST /api/auth/logout", async () => {
    mockCookiesGet.mockImplementation((name: string) =>
      name === "session_token" ? { value: "sess-tok-123" } : undefined,
    );
    const res = await logoutPost();
    expect(res.status).toBe(200);
    expect(mockClearSessionData).toHaveBeenCalledWith("sess-tok-123");
    expect(mockCookiesDelete).toHaveBeenCalledWith("auth_token");
    expect(mockCookiesDelete).toHaveBeenCalledWith("session_token");
  });

  it("does not allow Idempotency-Key alone to bypass ATTENDANCE_APPROVAL_REQUIRED or force allowZeroClamp", async () => {
    mockRequirePermission.mockResolvedValueOnce({
      session: null,
      error: NextResponse.json(
        { error: "Manager approval required", code: "ATTENDANCE_APPROVAL_REQUIRED" },
        { status: 403 },
      ),
    });

    const bypassAttemptReq = new Request("http://localhost/api/orders/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "online-idem-key-1",
      },
      body: JSON.stringify({
        orderNumber: "ORD-1",
        total: 50,
        items: [{ id: "item-1", name: "Jollof Rice", price: 50, quantity: 1 }],
      }),
    });
    const bypassRes = await completeOrderPost(bypassAttemptReq);
    expect(bypassRes.status).toBe(403);

    // Online request WITH approved attendance and Idempotency-Key must keep allowZeroClamp: false
    mockRequirePermission.mockResolvedValueOnce({
      session: { id: "u-pos", role: "staff", email: "pos@kumbiapp.com" },
      error: null,
    });
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM order_idempotency_keys")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM kitchenorders")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM information_schema.columns")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (sql.includes("INSERT INTO kitchenorders")) return { rows: [{ id: "ord-uuid-1" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });

    const onlineReq = new Request("http://localhost/api/orders/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "online-idem-key-2",
      },
      body: JSON.stringify({
        orderNumber: "ORD-2",
        total: 50,
        items: [{ id: "item-1", name: "Jollof Rice", price: 50, quantity: 1 }],
      }),
    });
    const onlineRes = await completeOrderPost(onlineReq);
    expect(onlineRes.status).toBe(200);
    expect(mockLockAndValidateDirectPosStock).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ allowZeroClamp: false }),
    );
  });

  it("resolves getCanonicalTransactionTimestamp locally without external aisenseapi fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const ts = await getCanonicalTransactionTimestamp();
    expect(Number.isNaN(new Date(ts).getTime())).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("uses SAVEPOINT and ROLLBACK TO SAVEPOINT in outbox drain so failed items do not trigger 25P02", async () => {
    const executedSql: string[] = [];
    mockQuery.mockImplementation(async (sql: string) => {
      executedSql.push(sql.trim());
      if (sql.includes("UPDATE operational_outbox") && sql.includes("SET status = 'processing'")) {
        return {
          rows: [
            {
              id: "ob-fail",
              event_type: "hotel.checked_out",
              aggregate_type: "reservation",
              aggregate_id: "res-1",
              payload: { roomId: "rm-1", reservationId: "res-1", guestId: "g-1", paid: 100 },
              attempts: 1,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("'checked_out'") && sql.includes("INSERT INTO hotel_activity_ledger")) {
        throw new Error("Simulated ledger failure");
      }
      return { rows: [], rowCount: 0 };
    });

    const result = await runOperationalOutboxDrain();
    expect(result.outbox).toEqual([{ id: "ob-fail", status: "retrying" }]);
    expect(executedSql).toContain("SAVEPOINT sp_outbox_item");
    expect(executedSql).toContain("ROLLBACK TO SAVEPOINT sp_outbox_item");
    expect(executedSql.some((s) => s.includes("last_error = $2"))).toBe(true);
  });
});
