import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  computeMaintenanceAuditFlags,
  validateMaintenanceExpenseSubmission,
} from "@/lib/maintenance-expenses";
import { canAccessApiRoute, canAccessPageRoute } from "@/lib/roles";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRequirePermission = vi.fn();
const mockRequireFinanceAccess = vi.fn();
const mockHasActiveRoleUser = vi.fn();
const mockPublishRealtime = vi.fn();
const mockRecordFinancialLedgerEntry = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction({ query: mockQuery }, cb),
}));

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
  requireFinanceAccess: () => mockRequireFinanceAccess(),
  hasActiveRoleUser: (...args: unknown[]) => mockHasActiveRoleUser(...args),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: (...args: unknown[]) => mockPublishRealtime(...args),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) => mockRecordFinancialLedgerEntry(...args),
}));

describe("Maintenance Ticket Creation, GM Fallback & Anti-Fraud Expense Controls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset();
    mockTransaction.mockReset();
    mockTransaction.mockImplementation(async (client: unknown, cb: (c: unknown) => Promise<unknown>) => cb(client));
    mockHasActiveRoleUser.mockResolvedValue(false);
    mockRequirePermission.mockResolvedValue({
      session: { id: "00000000-0000-4000-8000-000000000002", email: "gm@kumbiapp.com", name: "General Manager", role: "manager" },
      error: null,
    });
    mockRequireFinanceAccess.mockResolvedValue({
      session: { id: "00000000-0000-4000-8000-000000000002", email: "gm@kumbiapp.com", name: "General Manager", role: "manager" },
      error: null,
      actingAuthority: true,
    });
  });

  it("casts PostgreSQL notification type parameters explicitly to prevent 42P08 errors", () => {
    const src = readFileSync(join(process.cwd(), "app/api/hotels/maintenance/route.ts"), "utf8");
    expect(src).toContain("$1::varchar, $2::text, $3::varchar");
    expect(src).toContain("AND n.type = $3::varchar");
    const idSrc = readFileSync(join(process.cwd(), "app/api/hotels/maintenance/[id]/route.ts"), "utf8");
    expect(idSrc).toContain("$1::varchar, $2::text, $3::varchar");
    expect(idSrc).toContain("AND n.type = $3::varchar");
  });

  it("grants /hotels/maintenance and /api/maintenance/evidence & /api/blob access properly", () => {
    expect(canAccessPageRoute("manager", "/operations")).toBe(true);
    expect(canAccessPageRoute("operationsManager", "/operations")).toBe(true);
    expect(canAccessPageRoute("housekeeping", "/hotels/maintenance")).toBe(true);
    expect(canAccessPageRoute("frontDesk", "/hotels/maintenance")).toBe(true);
    expect(canAccessPageRoute("operationsManager", "/expenses")).toBe(false);
    expect(canAccessApiRoute("operationsManager", "/api/expenses")).toBe(false);
    expect(canAccessApiRoute("operationsManager", "/api/hotels/maintenance/123/expenses")).toBe(true);
    expect(canAccessApiRoute("operationsManager", "/api/maintenance/evidence")).toBe(true);
    expect(canAccessApiRoute("operationsManager", "/api/blob")).toBe(true);
  });

  it("creates a shared-area maintenance ticket and routes to GM when no operationsManager exists", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: "00000000-0000-4000-8000-000000000002", role: "manager" }] }) // resolveDefaultOperationsRecipient
      .mockResolvedValueOnce({ rows: [{ id: "00000000-0000-4000-8000-000000000002" }] }) // assigneeCheck
      .mockResolvedValueOnce({ rows: [{ count: "0" }] }) // generateTicketNumber
      .mockResolvedValueOnce({
        rows: [{ id: "t-1", ticket_number: "MT202612190001-AB", room_id: null, status: "open", assigned_to: "00000000-0000-4000-8000-000000000002" }],
      }) // insert maintenance_tickets
      .mockResolvedValueOnce({ rows: [] }) // insert notifications
      .mockResolvedValueOnce({ rows: [] }); // insert audit_logs

    const { POST } = await import("@/app/api/hotels/maintenance/route");
    const req = new NextRequest("http://localhost/api/hotels/maintenance", {
      method: "POST",
      body: JSON.stringify({
        roomId: null,
        issueDescription: "[Generator / Electrical] Main changeover switch tripping",
        severity: "high",
        estimatedCost: 450,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.ticket_number).toBe("MT202612190001-AB");

    const auditCall = mockQuery.mock.calls.find((c) => String(c[0]).includes("INSERT INTO audit_logs"));
    expect(auditCall).toBeDefined();
    expect(String(auditCall?.[1]?.[4])).toContain("gm_acting_operations_fallback");
  });

  it("enforces anti-fraud rules on maintenance expense submissions", async () => {
    const mockClient = {
      query: vi.fn(),
    };

    // 1) Missing ticket
    const missingTicket = await validateMaintenanceExpenseSubmission(mockClient as never, {
      maintenanceTicketId: null,
      vendor: "Kofi Electricals",
      amount: 150,
      paymentMethod: "mobile_money",
      quoteUrl: "/api/blob?pathname=maintenance-evidence/q.png",
      actorRole: "operationsManager",
    });
    expect(missingTicket.error?.status).toBe(400);

    // 2) Petty cash over GHS 200 blocked
    const cashTooHigh = await validateMaintenanceExpenseSubmission(mockClient as never, {
      maintenanceTicketId: "00000000-0000-4000-8000-000000000099",
      vendor: "Kofi Electricals",
      amount: 350,
      paymentMethod: "cash",
      quoteUrl: "/api/blob?pathname=maintenance-evidence/q.png",
      actorRole: "operationsManager",
    });
    expect(cashTooHigh.error?.status).toBe(400);
    expect(cashTooHigh.error?.error).toContain("capped at GHS 200");

    // 3) Quote/receipt required above GHS 100
    const missingProof = await validateMaintenanceExpenseSubmission(mockClient as never, {
      maintenanceTicketId: "00000000-0000-4000-8000-000000000099",
      vendor: "Kofi Electricals",
      amount: 120,
      paymentMethod: "mobile_money",
      actorRole: "operationsManager",
    });
    expect(missingProof.error?.status).toBe(400);

    // 4) Overrun >10% above estimate blocked for operationsManager
    mockClient.query
      .mockResolvedValueOnce({
        rows: [{ id: "00000000-0000-4000-8000-000000000099", ticket_number: "MT-1", status: "open", estimated_cost: "200", approved_budget: "200" }],
      })
      .mockResolvedValueOnce({
        rows: [{ committed_total: "150", duplicate_count: "0" }],
      });

    const overrun = await validateMaintenanceExpenseSubmission(mockClient as never, {
      maintenanceTicketId: "00000000-0000-4000-8000-000000000099",
      vendor: "Kofi Electricals",
      amount: 120,
      paymentMethod: "mobile_money",
      quoteUrl: "/api/blob?pathname=maintenance-evidence/q.png",
      actorRole: "operationsManager",
    });
    expect(overrun.error?.status).toBe(403);
    expect(overrun.error?.error).toContain("over 10%");
  });

  it("blocks self-payment and missing receipt on paid maintenance expenses in PATCH /api/expenses", async () => {
    const { PATCH } = await import("@/app/api/expenses/route");

    // Requester trying to mark their own expense paid -> 403
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: "e-1",
        status: "approved",
        requested_by: "00000000-0000-4000-8000-000000000002",
        approved_by: "admin-1",
        amount: "150",
        currency: "GHS",
        title: "AC Capacitor",
        category: "maintenance",
        department: "operations",
        payment_method: "mobile_money",
        maintenance_ticket_id: "t-1",
        receipt_url: "/api/blob?pathname=maintenance-evidence/r.png",
      }],
    });
    const selfPayRes = await PATCH(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        body: JSON.stringify({ id: "e-1", status: "paid" }),
      }),
    );
    expect(selfPayRes.status).toBe(403);

    // Different payer trying to mark maintenance expense > 100 paid with no receipt -> 400
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: "e-2",
        status: "approved",
        requested_by: "ops-1",
        approved_by: "admin-1",
        amount: "250",
        currency: "GHS",
        title: "Compressor",
        category: "maintenance",
        department: "operations",
        payment_method: "mobile_money",
        maintenance_ticket_id: "t-1",
        receipt_url: null,
      }],
    });
    const missingReceiptRes = await PATCH(
      new Request("http://localhost/api/expenses", {
        method: "PATCH",
        body: JSON.stringify({ id: "e-2", status: "paid" }),
      }),
    );
    expect(missingReceiptRes.status).toBe(400);
  });

  it("flags overrun, multiple claims, cash payouts, missing receipts, unverified resolutions, and same-actor approval/payment", () => {
    const flags = computeMaintenanceAuditFlags(
      [{ id: "t-1", ticket_number: "MT-99", status: "resolved", estimated_cost: "200", verified_by: null }],
      [
        {
          id: "e-1",
          maintenance_ticket_id: "t-1",
          title: "Valve",
          amount: "180",
          status: "paid",
          payment_method: "cash",
          receipt_url: null,
          approved_by: "u-fin",
          paid_by: "u-fin",
        },
        {
          id: "e-2",
          maintenance_ticket_id: "t-1",
          title: "Labour",
          amount: "100",
          status: "submitted",
          payment_method: "mobile_money",
          receipt_url: null,
        },
      ],
    );

    const codes = flags.map((f) => f.code);
    expect(codes).toContain("OVER_ESTIMATE");
    expect(codes).toContain("MULTIPLE_CLAIMS");
    expect(codes).toContain("UNVERIFIED_COMPLETION");
    expect(codes).toContain("CASH_PAYOUT");
    expect(codes).toContain("MISSING_RECEIPT");
    expect(codes).toContain("SAME_APPROVER_AND_PAYER");
  });

  it("supports status=unverified filter and returns global meta.statusSummary from GET /api/hotels/maintenance", async () => {
    mockRequirePermission.mockResolvedValue({
      session: { id: "gm-1", email: "gm@kumbi.com", name: "Bernard Ateeliya", role: "manager" },
      error: null,
    });
    mockHasActiveRoleUser.mockResolvedValue(false);
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("COUNT(*) FILTER (WHERE mt.status = 'open')")) {
        return {
          rows: [
            {
              open_count: 2,
              urgent_count: 1,
              in_progress_count: 3,
              resolved_count: 4,
              unverified_count: 1,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("mt.verified_by IS NULL AND mt.status IN ('resolved', 'completed', 'closed')")) {
        return {
          rows: [
            {
              id: "t-unv-1",
              ticket_number: "MT202612190001-3J",
              status: "resolved",
              assigned_to: "gm-1",
              verified_by: null,
              approved_or_paid_total: "300.00",
              committed_expense_total: "300.00",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const { GET } = await import("@/app/api/hotels/maintenance/route");
    const res = await GET(
      new NextRequest("http://localhost/api/hotels/maintenance?includeMeta=1&status=unverified"),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.tickets).toHaveLength(1);
    expect(data.tickets[0].ticket_number).toBe("MT202612190001-3J");
    expect(data.meta.statusSummary).toEqual({
      open: 2,
      urgent: 1,
      inProgress: 3,
      resolved: 4,
      unverified: 1,
    });
  });

  it("blocks self-verification & records budget changes in audit_logs via PATCH /api/hotels/maintenance/[id]", async () => {
    const ticketId = "11111111-1111-4111-8111-111111111111";
    const gmId = "22222222-2222-4222-8222-222222222222";
    const otherAdminId = "33333333-3333-4333-8333-333333333333";

    mockRequirePermission.mockResolvedValue({
      session: { id: gmId, email: "gm@kumbi.com", name: "Bernard Ateeliya", role: "manager" },
      error: null,
    });

    // Assignee trying to self-verify -> 403
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: ticketId, ticket_number: "MT-1", status: "resolved", assigned_to: gmId }],
      })
      .mockResolvedValueOnce({
        rows: [{ active_count: "1", submitted_count: "0", committed_total: "300", requester_ids: [otherAdminId] }],
      });

    const { PATCH } = await import("@/app/api/hotels/maintenance/[id]/route");
    const selfVerifyRes = await PATCH(
      new NextRequest(`http://localhost/api/hotels/maintenance/${ticketId}`, {
        method: "PATCH",
        body: JSON.stringify({ verifyCompletion: true }),
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(selfVerifyRes.status).toBe(403);

    // Budget revision succeeds and logs approvedBudget
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM public.maintenance_tickets WHERE id = $1::uuid FOR UPDATE")) {
        return { rows: [{ id: ticketId, ticket_number: "MT-1", status: "resolved", assigned_to: gmId }] };
      }
      if (sql.includes("FROM public.expenses")) {
        return { rows: [{ active_count: "1", submitted_count: "0", committed_total: "300", requester_ids: [otherAdminId] }] };
      }
      if (sql.includes("UPDATE maintenance_tickets")) {
        return {
          rows: [{ id: ticketId, ticket_number: "MT-1", estimated_cost: "300.00", approved_budget: "350.00" }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const budgetRes = await PATCH(
      new NextRequest(`http://localhost/api/hotels/maintenance/${ticketId}`, {
        method: "PATCH",
        body: JSON.stringify({ estimatedCost: 300, approvedBudget: 350 }),
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(budgetRes.status).toBe(200);
    const updatedTicket = await budgetRes.json();
    expect(updatedTicket.approved_budget).toBe("350.00");
  });
});
