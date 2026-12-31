import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const mockCheckDatabaseHealth = vi.fn();
const mockPoolQuery = vi.fn();

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    checkDatabaseHealth: (...args: unknown[]) => mockCheckDatabaseHealth(...args),
  };
});

import { GET as healthGet } from "@/app/api/health/route";
import { fetchCanonicalSalesRows } from "@/lib/server/sales-report-query";

describe("Batch 3 SQL Indexes, Query Pushdowns & UI Splits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("checks database health in GET /api/health and returns 503 when strict=1 and unreachable", async () => {
    mockCheckDatabaseHealth.mockResolvedValueOnce(true);
    const healthyRes = await healthGet(new Request("http://localhost/api/health"));
    expect(healthyRes.status).toBe(200);
    const healthyBody = await healthyRes.json();
    expect(healthyBody.status).toBe("ok");
    expect(healthyBody.database).toBe("connected");

    mockCheckDatabaseHealth.mockResolvedValueOnce(false);
    const strictFailRes = await healthGet(new Request("http://localhost/api/health?strict=1"));
    expect(strictFailRes.status).toBe(503);
    const failBody = await strictFailRes.json();
    expect(failBody.status).toBe("degraded");
    expect(failBody.database).toBe("unavailable");
  });

  it("pushes date range predicates down into transaction_logs, transactions, and canonical_financial_ledger CTEs", async () => {
    const queryMock = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    await fetchCanonicalSalesRows(
      { query: queryMock },
      { startDate: "2026-12-01", endDate: "2026-12-30", source: "restaurant" },
    );

    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0] as [string, unknown[]];
    expect(params).toContain("2026-12-01");
    expect(params).toContain("2026-12-30");
    expect(sql).toContain("interval '1 day'");
    expect(sql).toContain("(t.created_at AT TIME ZONE 'Africa/Accra')::date >=");
    expect(sql).toContain("(l.occurred_at AT TIME ZONE 'Africa/Accra')::date >=");
  });

  it("prevents retry of mutating writes on timeout/connection errors in lib/db.ts", () => {
    const dbSrc = readFileSync(path.join(process.cwd(), "lib/db.ts"), "utf8");
    expect(dbSrc).toContain("query_timeout: queryTimeoutMillis");
    expect(dbSrc).toContain("isReadOnlyQuery");
    expect(dbSrc).toContain("upperSql.startsWith(\"SELECT\")");
  });

  it("ships idempotent performance indexes migration and dynamic splits/skeletons", () => {
    const migrationSql = readFileSync(
      path.join(process.cwd(), "migrations/add_performance_indexes.sql"),
      "utf8",
    );
    expect(migrationSql).toContain("idx_signup_attempts_created_at");
    expect(migrationSql).toContain("idx_ledger_status_occurred_at");
    expect(migrationSql).toContain("idx_reservations_capacity_lookup");

    const housekeepingSrc = readFileSync(path.join(process.cwd(), "app/hotels/housekeeping/page.tsx"), "utf8");
    const kitchenSrc = readFileSync(path.join(process.cwd(), "app/kitchen/page.tsx"), "utf8");
    const menuSrc = readFileSync(path.join(process.cwd(), "app/menu/page.tsx"), "utf8");
    const inventorySrc = readFileSync(path.join(process.cwd(), "app/inventory/page.tsx"), "utf8");
    const performanceSrc = readFileSync(path.join(process.cwd(), "app/performance/page.tsx"), "utf8");
    const reportsSrc = readFileSync(path.join(process.cwd(), "app/reports/page.tsx"), "utf8");
    const posLoadingSrc = readFileSync(path.join(process.cwd(), "app/pos/loading.tsx"), "utf8");

    expect(housekeepingSrc).toContain("dynamic(");
    expect(kitchenSrc).toContain("dynamic(");
    expect(menuSrc).toContain("dynamic(");
    expect(menuSrc).toContain("visibleMenuLimit");
    expect(inventorySrc).toContain("visibleInventoryLimit");
    expect(performanceSrc).toContain("visibleStaffLimit");
    expect(reportsSrc).not.toContain("dynamic(() => Promise.resolve(ReportsPage)");
    expect(posLoadingSrc).toContain("Skeleton");
  });
});
