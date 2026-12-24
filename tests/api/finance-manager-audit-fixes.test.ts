import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canAccessApiRoute,
  canAccessPageRoute,
  canConfirmRefund,
  roleDashboardConfig,
} from "@/lib/roles";
import {
  isCreditCollectionEntry,
  isExpenseOrPayrollEntry,
  isRefundEntry,
} from "@/components/finance/finance-utils";
import { computeGhanaMonthlyStatutoryDeductions } from "@/components/finance/payroll-desk";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: vi.fn(async () => ({ id: "led-fin-1" })),
}));

import { POST as payrollPost } from "@/app/api/payroll/route";
import { GET as financeOverviewGet } from "@/app/api/finance/overview/route";

describe("Finance (finance) Role & Department Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      id: "fin-1",
      name: "Finance Officer",
      email: "fin@test.com",
      role: "finance",
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("correctly separates credit collections from posted debit refunds, expenses, and payroll outflows", () => {
    const posSale = {
      status: "posted",
      direction: "credit",
      journal_type: "operational",
      source: "pos-order-completion",
    };
    const postedRefund = {
      status: "posted",
      direction: "debit",
      journal_type: "refund",
      source: "event_refund",
    };
    const paidExpense = {
      status: "paid",
      direction: "debit",
      journal_type: "expense",
      source: "expense",
    };
    const paidPayroll = {
      status: "paid",
      direction: "debit",
      journal_type: "payroll",
      source: "payroll",
    };

    expect(isCreditCollectionEntry(posSale)).toBe(true);
    expect(isCreditCollectionEntry(postedRefund)).toBe(false);
    expect(isCreditCollectionEntry(paidExpense)).toBe(false);
    expect(isCreditCollectionEntry(paidPayroll)).toBe(false);

    expect(isRefundEntry(postedRefund)).toBe(true);
    expect(isExpenseOrPayrollEntry(paidExpense)).toBe(true);
    expect(isExpenseOrPayrollEntry(paidPayroll)).toBe(true);
    expect(isExpenseOrPayrollEntry(posSale)).toBe(false);
  });

  it("computes Ghana statutory SSNIT 5.5% & PAYE deductions without negative net pay", () => {
    const lowEarner = computeGhanaMonthlyStatutoryDeductions(400, 0);
    expect(lowEarner.ssnitEmployee).toBe(22);
    expect(lowEarner.paye).toBe(0);
    expect(lowEarner.estimatedNet).toBe(378);

    const midEarner = computeGhanaMonthlyStatutoryDeductions(4000, 500);
    expect(midEarner.ssnitEmployee).toBe(220);
    expect(midEarner.paye).toBeGreaterThan(0);
    expect(midEarner.estimatedNet).toBeLessThan(4500);
    expect(midEarner.estimatedNet).toBeGreaterThan(0);
  });

  it("rejects payroll deductions exceeding gross pay and aggregates payroll_runs status across all records", async () => {
    mockQuery.mockResolvedValue({ rows: [{ has_manager: true }], rowCount: 1 });

    const invalidDirect = await payrollPost(
      new Request("http://localhost/api/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffProfileId: "11111111-1111-4111-8111-111111111111",
          payPeriodStart: "2026-12-01",
          payPeriodEnd: "2026-12-31",
          grossAmount: 1000,
          deductions: 1200,
          idempotencyKey: "payroll-test-overdeduct-1",
        }),
      }),
    );
    expect(invalidDirect.status).toBe(400);

    const runUpdates: string[] = [];
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("EXISTS (SELECT 1 FROM users u")) {
        return { rows: [{ has_manager: true }], rowCount: 1 };
      }
      if (sql.includes("FROM payroll_records pr WHERE pr.id = $1")) {
        return {
          rowCount: 1,
          rows: [
            {
              id: "33333333-3333-4333-8333-333333333333",
              status: "processed",
              created_by: "other-creator",
              gross_amount: "3000.00",
              deductions: "300.00",
              net_amount: "2700.00",
              pay_period_end: "2026-12-31",
              staff_profile_id: "11111111-1111-4111-8111-111111111111",
              run_id: "44444444-4444-4444-8444-444444444444",
            },
          ],
        };
      }
      if (sql.includes("UPDATE payroll_runs prun")) {
        runUpdates.push(sql);
      }
      return { rowCount: 1, rows: [{ id: "33333333-3333-4333-8333-333333333333", status: "paid" }] };
    });

    const payRes = await payrollPost(
      new Request("http://localhost/api/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "status",
          id: "33333333-3333-4333-8333-333333333333",
          status: "paid",
        }),
      }),
    );
    expect(payRes.status).toBe(200);
    expect(runUpdates).toHaveLength(1);
    expect(runUpdates[0]).toContain("NOT EXISTS (SELECT 1 FROM payroll_records WHERE run_id = prun.id AND status <> 'paid')");
  });

  it("enforces finance / manager / admin on /api/finance/overview and aligns RBAC boundaries", async () => {
    expect(canAccessApiRoute("finance", "/api/finance/overview")).toBe(true);
    expect(canAccessApiRoute("kitchen", "/api/finance/overview")).toBe(false);
    expect(canConfirmRefund("finance")).toBe(false);
    expect(canAccessPageRoute("finance", "/inventory")).toBe(false);
    expect(canAccessPageRoute("finance", "/operations")).toBe(false);
    expect(roleDashboardConfig.finance.categories).toContain("events");
    expect(roleDashboardConfig.finance.categories).toContain("administration");

    mockGetSession.mockResolvedValue({
      id: "k-1",
      name: "Chef",
      email: "k@test.com",
      role: "kitchen",
    });
    const denied = await financeOverviewGet();
    expect(denied.status).toBe(403);

    mockGetSession.mockResolvedValue({
      id: "fin-1",
      name: "Finance Officer",
      email: "fin@test.com",
      role: "finance",
    });
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("AS total")) {
        return { rows: [{ total: 1250.5 }] };
      }
      return { rows: [{ count: 4 }] };
    });
    const allowed = await financeOverviewGet();
    expect(allowed.status).toBe(200);
    const body = await allowed.json();
    expect(body.metrics).toMatchObject({
      submittedExpensesCount: 4,
      submittedExpensesAmount: 1250.5,
      pendingGymVerifications: 4,
      pendingPayrollRecords: 4,
      todayNetRevenue: 1250.5,
    });
  });
});
