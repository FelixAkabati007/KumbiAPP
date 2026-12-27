import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("@/lib/db", () => ({
  query: (text: string, params?: unknown[]) => mockQuery(text, params),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

import { GET, POST } from "@/app/api/admin/data-reset/route";

describe("Admin Operational Data Reset (Modular Options + One-Time refundrequests Guard)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ id: "admin-1", role: "admin", email: "admin@kumbi.com" });
  });

  it("blocks non-admin access with 403", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "manager" }] });
    const res = await GET(new Request("http://localhost/api/admin/data-reset"));
    expect(res.status).toBe(403);
  });

  it("allows one-time refundrequests reset once, marks consumed, and blocks second attempt with 409", async () => {
    const executedSql: string[] = [];

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT u.role::text AS role")) {
        return { rows: [{ role: "admin" }], rowCount: 1 };
      }
      if (sql.includes("FROM system_settings")) {
        return { rows: [{ consumed: false }], rowCount: 1 };
      }
      if (sql.includes("FROM information_schema.tables")) {
        return {
          rows: [{ table_name: "inventory_variances" }, { table_name: "refundrequests" }],
          rowCount: 2,
        };
      }
      if (sql.includes("FROM pg_constraint")) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    mockTransaction.mockImplementation(async (cb) => {
      const client = {
        query: vi.fn(async (sql: string) => {
          executedSql.push(sql);
          return { rows: [], rowCount: 1 };
        }),
      };
      return cb(client as unknown as { query: typeof mockQuery });
    });

    const firstRes = await POST(
      new Request("http://localhost/api/admin/data-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation: "RESET OPERATIONAL DATA",
          selectedGroups: ["inventory_activity"],
          includeOneTimeRefundRequests: true,
        }),
      }),
    );

    expect(firstRes.status).toBe(200);
    const firstBody = await firstRes.json();
    expect(firstBody.oneTimeRefundRequestsConsumedNow).toBe(true);
    expect(executedSql.some((s) => s.includes('DELETE FROM "refundrequests"'))).toBe(true);
    expect(executedSql.some((s) => s.includes("INSERT INTO system_settings"))).toBe(true);

    // Now simulate consumed = true
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT u.role::text AS role")) {
        return { rows: [{ role: "admin" }], rowCount: 1 };
      }
      if (sql.includes("FROM system_settings")) {
        return { rows: [{ consumed: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const secondRes = await POST(
      new Request("http://localhost/api/admin/data-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation: "RESET OPERATIONAL DATA",
          selectedGroups: ["inventory_activity"],
          includeOneTimeRefundRequests: true,
        }),
      }),
    );
    expect(secondRes.status).toBe(409);
  });
});
