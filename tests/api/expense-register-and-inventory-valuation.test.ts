import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildInventoryCostPriceSql } from "@/lib/inventory-cost";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRequireFinanceAccess = vi.fn();
const mockRequirePermission = vi.fn();
const mockRecordFinancialLedgerEntry = vi.fn();
const mockPublishRealtime = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/api-auth", () => ({
  requireFinanceAccess: (...args: unknown[]) => mockRequireFinanceAccess(...args),
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) =>
    mockRecordFinancialLedgerEntry(...args),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: (...args: unknown[]) => mockPublishRealtime(...args),
}));

import { PATCH as expensesPatch } from "@/app/api/expenses/route";
import { PATCH as maintenanceExpenseWithdrawPatch } from "@/app/api/hotels/maintenance/[id]/expenses/route";

describe("Expense Register Approve/Deny/Withdraw, Ledger Attribution & Inventory Valuation Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireFinanceAccess.mockResolvedValue({
      session: {
        id: "2e2b8821-f3d9-40c9-8128-24c2203ebfb2",
        email: "felixakabati007@gmail.com",
        name: "Felix Akabati",
        role: "admin",
      },
      error: null,
      actingAuthority: false,
    });
    mockRequirePermission.mockResolvedValue({
      session: {
        id: "2e2b8821-f3d9-40c9-8128-24c2203ebfb2",
        email: "felixakabati007@gmail.com",
        name: "Felix Akabati",
        role: "admin",
      },
      error: null,
    });
    mockRecordFinancialLedgerEntry.mockResolvedValue("ledger-exp-1");
    mockPublishRealtime.mockResolvedValue(undefined);
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
  });

  it("allows solo Admin self-approval/payout (audited), requires override if active Finance exists, and enforces 403 four-eyes for non-Admin", async () => {
    const expenseRow = {
      id: "9ce5ae62-3362-4688-8188-eb8a257a3fc3",
      status: "submitted",
      requested_by: "2e2b8821-f3d9-40c9-8128-24c2203ebfb2",
      approved_by: null,
      amount: "200.00",
      currency: "GHS",
      title: "light bill",
      category: "utilities",
      department: "administration",
      vendor: "ECG",
      description: "Monthly bill",
      payment_method: "mobile_money",
      maintenance_ticket_id: null,
      receipt_url: null,
      requester_name: "Felix Akabati",
      requester_email: "felixakabati007@gmail.com",
      requester_role: "admin",
    };

    // 1) Non-admin finance user trying to self-approve -> 403 four-eyes
    mockRequireFinanceAccess.mockResolvedValueOnce({
      session: {
        id: "2e2b8821-f3d9-40c9-8128-24c2203ebfb2",
        email: "fin@kumbiapp.com",
        name: "Finance Officer",
        role: "finance",
      },
      error: null,
      actingAuthority: false,
    });
    mockQuery.mockResolvedValueOnce({ rows: [expenseRow], rowCount: 1 });
    const nonAdminSelfRes = await expensesPatch(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        body: JSON.stringify({ id: expenseRow.id, status: "approved" }),
      }),
    );
    expect(nonAdminSelfRes.status).toBe(403);

    // 2) Active Finance user exists -> Admin self-approval without adminOverride -> 409
    mockQuery
      .mockResolvedValueOnce({ rows: [expenseRow], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ has_finance: true }], rowCount: 1 });
    const overrideNeededRes = await expensesPatch(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        body: JSON.stringify({ id: expenseRow.id, status: "approved" }),
      }),
    );
    expect(overrideNeededRes.status).toBe(409);

    // 3) Solo Admin (no active Finance user) -> self-approval succeeds & audits override
    mockQuery
      .mockResolvedValueOnce({ rows: [expenseRow], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ has_finance: false }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ ...expenseRow, status: "approved" }], rowCount: 1 })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const soloAdminApproveRes = await expensesPatch(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        body: JSON.stringify({ id: expenseRow.id, status: "approved", note: "Approved solo" }),
      }),
    );
    expect(soloAdminApproveRes.status).toBe(200);
    const approvalLogCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO public.expense_approvals"),
    );
    expect(String(approvalLogCall?.[1]?.[3])).toContain("No Active Finance User");
    const auditLogCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO public.audit_logs"),
    );
    expect(auditLogCall?.[1]?.[1]).toBe("expense_admin_override");

    // 4) Denying (rejected) succeeds even if the acting reviewer had submitted it
    mockQuery
      .mockResolvedValueOnce({ rows: [expenseRow], rowCount: 1 }) // SELECT FOR UPDATE OF e
      .mockResolvedValueOnce({ rows: [{ ...expenseRow, status: "rejected" }], rowCount: 1 }) // UPDATE expenses
      .mockResolvedValue({ rows: [], rowCount: 1 }); // approval log + post-commit logs
    const denyRes = await expensesPatch(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        body: JSON.stringify({
          id: expenseRow.id,
          status: "rejected",
          note: "Duplicate electricity entry",
        }),
      }),
    );
    expect(denyRes.status).toBe(200);
    const denyBody = await denyRes.json();
    expect(denyBody.expense.status).toBe("rejected");

    // 5) Withdrawing (cancelled) succeeds for requester or admin
    mockQuery
      .mockResolvedValueOnce({ rows: [expenseRow], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ ...expenseRow, status: "cancelled" }], rowCount: 1 })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const withdrawRes = await expensesPatch(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        body: JSON.stringify({
          id: expenseRow.id,
          status: "cancelled",
          note: "Entered twice by mistake",
        }),
      }),
    );
    expect(withdrawRes.status).toBe(200);
    const withdrawBody = await withdrawRes.json();
    expect(withdrawBody.expense.status).toBe("cancelled");
  });

  it("blocks another non-admin finance user from cancelling someone else's submitted expense", async () => {
    mockRequireFinanceAccess.mockResolvedValueOnce({
      session: {
        id: "fin-user-99",
        email: "fin@kumbiapp.com",
        name: "Finance Officer",
        role: "finance",
      },
      error: null,
      actingAuthority: false,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "9ce5ae62-3362-4688-8188-eb8a257a3fc3",
          status: "submitted",
          requested_by: "other-user-1",
          approved_by: null,
          amount: "200.00",
          currency: "GHS",
          title: "light bill",
          category: "utilities",
          department: "administration",
        },
      ],
      rowCount: 1,
    });

    const res = await expensesPatch(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        body: JSON.stringify({
          id: "9ce5ae62-3362-4688-8188-eb8a257a3fc3",
          status: "cancelled",
        }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("includes performedBy, approvedBy, and items metadata when marking an expense paid", async () => {
    const expenseId = "44444444-4444-4444-8444-444444444444";
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: expenseId,
            status: "approved",
            requested_by: "ops-user-1",
            approved_by: "gm-user-1",
            amount: "320.00",
            currency: "GHS",
            title: "Generator fan belt",
            category: "maintenance",
            department: "operations",
            vendor: "Accra Parts Ltd",
            description: "Replaced belt",
            payment_method: "mobile_money",
            maintenance_ticket_id: "t-123",
            receipt_url: "/api/blob?pathname=maintenance-evidence/r.png",
            requester_name: "Ops Lead",
            requester_email: "ops@kumbiapp.com",
            requester_role: "operationsManager",
            approver_name: "Bernard Ateeliya",
            approver_email: "gm@kumbiapp.com",
            approver_role: "manager",
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [{ id: expenseId, status: "paid" }], rowCount: 1 })
      .mockResolvedValue({ rows: [], rowCount: 1 });

    const res = await expensesPatch(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        body: JSON.stringify({ id: expenseId, status: "paid" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(mockRecordFinancialLedgerEntry).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventKey: `expense-paid-${expenseId}`,
        journalType: "expense",
        metadata: expect.objectContaining({
          vendor: "Accra Parts Ltd",
          performedBy: expect.objectContaining({ id: "ops-user-1", name: "Ops Lead" }),
          approvedBy: expect.objectContaining({ id: "gm-user-1", name: "Bernard Ateeliya" }),
          items: [
            expect.objectContaining({
              name: "Generator fan belt",
              quantity: 1,
              price: 320,
            }),
          ],
        }),
      }),
    );
  });

  it("allows withdrawing a submitted maintenance repair claim via PATCH /api/hotels/maintenance/[id]/expenses", async () => {
    const ticketId = "a1d0510f-c807-4548-b556-1a894353632b";
    const expenseId = "fb41fb56-40a8-4835-b341-8403aa6a541e";
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: expenseId,
            status: "submitted",
            requested_by: "2e2b8821-f3d9-40c9-8128-24c2203ebfb2",
            title: "MT202612190001-3J Repair- Gas",
            amount: "200.00",
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ id: expenseId, status: "cancelled" }],
        rowCount: 1,
      })
      .mockResolvedValue({ rows: [], rowCount: 1 });

    const req = new NextRequest(`http://localhost/api/hotels/maintenance/${ticketId}/expenses`, {
      method: "PATCH",
      body: JSON.stringify({ expenseId, reason: "Duplicate claim cleanup" }),
    });
    const res = await maintenanceExpenseWithdrawPatch(req, {
      params: Promise.resolve({ id: ticketId }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.expense.status).toBe("cancelled");
  });

  it("wires proportional inventory cost_price updates across deductions, order cancellations, and top-up reversals", () => {
    const expr = buildInventoryCostPriceSql("$2::numeric");
    expect(expr).toContain("COALESCE(cost_per_container, 0) > 0 AND COALESCE(quantity_per_container, 0) > 0");
    expect(expr).toContain("COALESCE(cost_per_item, 0) > 0");
    expect(expr).toContain("COALESCE(quantity, 0) > 0 AND COALESCE(cost_price, 0) > 0");

    for (const relPath of [
      "lib/pos-order-inventory.ts",
      "lib/services/inventory-manager.ts",
      "lib/supply-deduction.ts",
      "app/api/orders/[id]/route.ts",
    ]) {
      const src = readFileSync(join(process.cwd(), relPath), "utf8");
      expect(src).toContain("buildInventoryCostPriceSql");
    }

    const rollbackSrc = readFileSync(
      join(process.cwd(), "app/api/inventory/top-up/[id]/action/route.ts"),
      "utf8",
    );
    expect(rollbackSrc).not.toContain("CEIL($1 / quantity_per_container)");
    expect(rollbackSrc).toContain("ROUND(($1::numeric / quantity_per_container), 4)");
    expect(rollbackSrc).toContain("cost_price = CASE");
  });

  it("keeps the Expense Register vertically scrollable with sticky headers and modal denial controls", () => {
    const uiSrc = readFileSync(join(process.cwd(), "app/expenses/page.tsx"), "utf8");
    expect(uiSrc).toContain("vertical-scroll-panel max-h-[min(46dvh,22rem)]");
    expect(uiSrc).toContain("sticky top-0 z-10");
    expect(uiSrc).not.toContain("window.prompt");
    expect(uiSrc).toContain("Deny Operating Expense");
    expect(uiSrc).toContain("exportExpensesCsv");
    expect(uiSrc).toContain("useToast");
  });
});
