import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRecipeDeductionQuantity } from "@/lib/inventory-units";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRequireFinanceAccess = vi.fn();
const mockGetSession = vi.fn();
const mockRecordFinancialLedgerEntry = vi.fn();
const mockBackfillCanonicalFinancialLedger = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (...args: unknown[]) => mockTransaction(...args),
}));

vi.mock("@/lib/api-auth", () => ({
  requireFinanceAccess: (...args: unknown[]) => mockRequireFinanceAccess(...args),
}));

vi.mock("@/lib/auth", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) =>
    mockRecordFinancialLedgerEntry(...args),
}));

vi.mock("@/lib/finance-backfill", () => ({
  backfillCanonicalFinancialLedger: (...args: unknown[]) =>
    mockBackfillCanonicalFinancialLedger(...args),
}));

import { POST as payrollPost } from "@/app/api/payroll/route";
import { PATCH as expensesPatch } from "@/app/api/expenses/route";
import { GET as pnlGet } from "@/app/api/finance/pnl/route";
import { POST as announcementsPost } from "@/app/api/announcements/route";

describe("Department Finance, Inventory & Admin Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireFinanceAccess.mockResolvedValue({
      session: { id: "finance-admin-1", role: "admin", email: "admin@kumbisaly.com" },
      error: null,
      actingAuthority: false,
    });
    mockGetSession.mockResolvedValue({
      id: "admin-1",
      role: "admin",
      email: "admin@kumbisaly.com",
    });
    mockRecordFinancialLedgerEntry.mockResolvedValue({ id: "ledger-1" });
    mockBackfillCanonicalFinancialLedger.mockResolvedValue(undefined);
  });

  it("records paid payroll into canonical_financial_ledger with journalType 'payroll'", async () => {
    const payrollId = "11111111-1111-4111-8111-111111111111";
    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM payroll_records pr WHERE pr.id = $1 FOR UPDATE")) {
        return {
          rows: [
            {
              id: payrollId,
              status: "processed",
              created_by: "other-finance-user",
              gross_amount: "1500.00",
              deductions: "300.00",
              net_amount: "1200.00",
              pay_period_end: "2026-12-31",
              staff_profile_id: "22222222-2222-4222-8222-222222222222",
              run_id: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("UPDATE payroll_records SET status")) {
        return { rows: [{ id: payrollId, status: "paid" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    mockTransaction.mockImplementationOnce(async (cb: (client: { query: typeof clientQuery }) => unknown) =>
      cb({ query: clientQuery }),
    );

    const res = await payrollPost(
      new Request("http://localhost/api/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "status",
          id: payrollId,
          status: "paid",
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mockRecordFinancialLedgerEntry).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventKey: `payroll-paid-${payrollId}`,
        amount: 1200,
        direction: "debit",
        status: "paid",
        source: "payroll",
        journalType: "payroll",
        entityType: "payroll_record",
        entityId: payrollId,
      }),
    );
  });

  it("records paid expenses into canonical_financial_ledger with journalType 'expense'", async () => {
    const expenseId = "33333333-3333-4333-8333-333333333333";
    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM public.expenses")) {
        return {
          rows: [
            {
              id: expenseId,
              status: "approved",
              requested_by: "other-requester",
              approved_by: "manager-1",
              amount: "450.00",
              currency: "GHS",
              title: "Kitchen gas refill",
              category: "utilities",
              department: "restaurant",
              payment_method: "cash",
              maintenance_ticket_id: null,
              receipt_url: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("UPDATE public.expenses")) {
        return { rows: [{ id: expenseId, status: "paid" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    mockTransaction.mockImplementationOnce(async (cb: (client: { query: typeof clientQuery }) => unknown) =>
      cb({ query: clientQuery }),
    );

    const res = await expensesPatch(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: expenseId,
          status: "paid",
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mockRecordFinancialLedgerEntry).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventKey: `expense-paid-${expenseId}`,
        amount: 450,
        direction: "debit",
        source: "expense",
        journalType: "expense",
        entityType: "expense",
        entityId: expenseId,
      }),
    );
  });

  it("excludes cancelled entries from P&L SQL queries and classifies expense/payroll sources", async () => {
    mockQuery.mockResolvedValue({ rows: [] });

    const res = await pnlGet(new Request("http://localhost/api/finance/pnl"));
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalled();

    const executedSqls = mockQuery.mock.calls.map((call) => String(call[0]));
    for (const sql of executedSqls) {
      expect(sql).not.toContain("'cancelled'");
    }
    expect(
      executedSqls.some(
        (sql) =>
          sql.includes("LOWER(COALESCE(source, '')) IN ('expense','payroll')") &&
          sql.includes("journal_type IN ('expense','payroll')"),
      ),
    ).toBe(true);
  });

  it("does not divide by chefYield when recipe and stock units are the same discrete unit", () => {
    expect(
      getRecipeDeductionQuantity(2, "bag", "bag", {
        chefYieldPerStockUnit: 10,
      }),
    ).toBe(2);

    // Portion/recipe yield conversions still apply across distinct units
    expect(
      getRecipeDeductionQuantity(5, "plate", "bag", {
        chefYieldPerStockUnit: 10,
      }),
    ).toBe(0.5);
  });

  it("allows targeting restaurantFrontDesk and waiterWaitress in announcements without role rank rejection", async () => {
    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes("INSERT INTO announcements")) {
        return {
          rows: [
            {
              id: "ann-1",
              title: "Dinner Brief",
              message: "Menu update at 5 PM",
              priority: "normal",
              audience_type: "roles",
              audience_roles: ["restaurantFrontDesk", "waiterWaitress"],
            },
          ],
        };
      }
      return { rows: [], rowCount: 2 };
    });
    mockTransaction.mockImplementationOnce(async (cb: (client: { query: typeof clientQuery }) => unknown) =>
      cb({ query: clientQuery }),
    );

    const res = await announcementsPost(
      new Request("http://localhost/api/announcements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Dinner Brief",
          message: "Menu update at 5 PM",
          priority: "normal",
          audienceType: "roles",
          audienceRoles: ["restaurantFrontDesk", "waiterWaitress"],
        }),
      }),
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.announcement.audience_roles).toEqual([
      "restaurantFrontDesk",
      "waiterWaitress",
    ]);
  });
});
