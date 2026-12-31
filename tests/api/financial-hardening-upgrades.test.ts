import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mockRequireRole = vi.fn();
const mockRequirePermission = vi.fn();
const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockLockAndValidateDirectPosStock = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requireRole: (...args: unknown[]) => mockRequireRole(...args),
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getSession: (...args: unknown[]) => mockGetSession(...args),
  };
});

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) => mockTransaction(cb),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: vi.fn().mockResolvedValue(undefined),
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

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: vi.fn().mockResolvedValue({ id: "led-1" }),
}));

import { DELETE as inventoryDelete } from "@/app/api/inventory/[id]/route";
import { POST as completeOrderPost } from "@/app/api/orders/complete/route";
import { validateAndResolvePosOrderPricing } from "@/lib/pos-pricing";
import { createOfflineSyncToken } from "@/lib/pos-offline-token";
import { runDailyTrialBalanceReconciliation } from "@/lib/trial-balance";

describe("Financial Integrity Hardening Upgrades", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockLockAndValidateDirectPosStock.mockResolvedValue({ items: [] });
  });

  it("soft-archives inventory items in DELETE /api/inventory/[id] without dropping triggers or FKs", async () => {
    mockRequireRole.mockResolvedValueOnce({
      session: { id: "11111111-1111-4111-8111-111111111111", role: "admin" },
      error: null,
    });

    const executedSql: string[] = [];
    mockQuery.mockImplementation(async (sql: string) => {
      executedSql.push(sql);
      if (sql.includes("FROM inventory") && sql.includes("LIMIT 1")) {
        return { rows: [{ id: "inv-1", name: "Bottled Water" }], rowCount: 1 };
      }
      if (sql.includes("FROM menu_items mi")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("UPDATE inventory") && sql.includes("SET is_active = false")) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await inventoryDelete(
      new Request("http://localhost/api/inventory/inv-1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "inv-1" }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.archived).toBe(true);
    expect(executedSql.some((s) => s.includes("DROP TRIGGER"))).toBe(false);
    expect(executedSql.some((s) => s.includes("DROP CONSTRAINT"))).toBe(false);
    expect(executedSql.some((s) => s.includes("DELETE FROM inventory"))).toBe(false);
    expect(executedSql.some((s) => s.includes("SET is_active = false"))).toBe(true);
  });

  it("requires cryptographic X-Offline-Sync-Token for offline attendance bypass and allowZeroClamp", async () => {
    mockRequirePermission.mockResolvedValueOnce({
      session: null,
      error: NextResponse.json(
        { error: "Manager approval required", code: "ATTENDANCE_APPROVAL_REQUIRED" },
        { status: 403 },
      ),
    });

    // Missing token -> blocked (403)
    const unsignedReq = new Request("http://localhost/api/orders/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Offline-Sync": "true",
      },
      body: JSON.stringify({
        orderNumber: "ORD-UNSIGNED-1",
        total: 50,
        items: [{ id: "legacy-1", name: "Water", price: 50, quantity: 1 }],
      }),
    });
    const unsignedRes = await completeOrderPost(unsignedReq);
    expect(unsignedRes.status).toBe(403);

    // Valid signed offline token for the authenticated cashier -> allowed cleanly
    const validToken = createOfflineSyncToken({ id: "cashier-99", role: "staff" });
    mockRequirePermission.mockResolvedValueOnce({
      session: null,
      error: NextResponse.json(
        { error: "Manager approval required", code: "ATTENDANCE_APPROVAL_REQUIRED" },
        { status: 403 },
      ),
    });
    mockGetSession.mockResolvedValueOnce({
      id: "cashier-99",
      role: "staff",
      email: "cashier@kumbi.com",
    });
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT COUNT(*)::text AS count FROM menu_items")) return { rows: [{ count: "0" }], rowCount: 1 };
      if (sql.includes("FROM kitchenorders")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM information_schema.columns")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (sql.includes("INSERT INTO kitchenorders")) return { rows: [{ id: "ord-signed-1" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });

    const signedReq = new Request("http://localhost/api/orders/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Offline-Sync": "true",
        "X-Offline-Sync-Token": validToken,
      },
      body: JSON.stringify({
        orderNumber: "ORD-SIGNED-1",
        total: 50,
        items: [{ id: "legacy-1", name: "Water", price: 50, quantity: 1 }],
      }),
    });
    const signedRes = await completeOrderPost(signedReq);
    expect(signedRes.status).toBe(200);
    expect(mockLockAndValidateDirectPosStock).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ allowZeroClamp: true }),
    );
  });

  it("rejects tampered or missing UUID menu_items when catalog rows exist", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT COUNT(*)::text AS count FROM menu_items")) {
        return { rows: [{ count: "10" }], rowCount: 1 };
      }
      if (sql.includes("FROM menu_items")) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    const result = await validateAndResolvePosOrderPricing({
      sessionRole: "staff",
      total: 1,
      items: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          name: "Forged Item",
          price: 1,
          quantity: 1,
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(409);
    }
  });

  it("computes automated trial-balance parity and creates variance alerts when mismatched", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SUM(CASE WHEN direction = 'credit'")) {
        return { rows: [{ credits: "1000.00", debits: "200.00" }], rowCount: 1 };
      }
      if (sql.includes("FROM public.expenses WHERE status = 'paid'")) {
        return { rows: [{ source_total: "250.00", ledger_total: "200.00" }], rowCount: 1 };
      }
      if (sql.includes("FROM gym_payments WHERE verification_status = 'verified'")) {
        return { rows: [{ source_total: "300.00", ledger_total: "300.00" }], rowCount: 1 };
      }
      if (sql.includes("HAVING COUNT(*) > 1")) {
        return { rows: [{ dup_count: 0 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const result = await runDailyTrialBalanceReconciliation("2026-12-30T23:55:00.000Z");
    expect(result.balanced).toBe(false);
    expect(result.discrepancyCount).toBe(1);
    expect(result.checks.find((c) => c.name === "paid_expenses_vs_ledger")?.variance).toBe(50);
    expect(
      mockQuery.mock.calls.some(([sql]) => String(sql).includes("Daily Trial-Balance Variance Detected")),
    ).toBe(true);
  });
});
