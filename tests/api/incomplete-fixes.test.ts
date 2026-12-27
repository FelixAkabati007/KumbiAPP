import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { activeFlagDistinctExpr, activeFlagExpr } from "@/lib/db/user-sql";
import { canAccessApiRoute } from "@/lib/roles";

const mockGetSession = vi.fn();
const mockRequirePermission = vi.fn();
const mockNotifyAdmins = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/server-notifications", () => ({
  notifyAdminsAndGeneralManagers: (...args: unknown[]) => mockNotifyAdmins(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

describe("incomplete task fixes", () => {
  const originalStripeKey = process.env.STRIPE_SECRET_KEY;
  const originalWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    mockRequirePermission.mockResolvedValue({ session: { id: "u-1", role: "admin" }, error: null });
  });

  afterEach(() => {
    if (originalStripeKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = originalStripeKey;

    if (originalWebhookSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalWebhookSecret;
  });

  it("builds live-Neon safe active-user SQL predicates", () => {
    expect(activeFlagExpr("u")).toContain("to_jsonb(u)->>'is_active'");
    expect(activeFlagDistinctExpr("u")).toContain("IS DISTINCT FROM false");
  });

  it("hardens user_role enum casts and active predicates across all updated API routes", () => {
    const routes = [
      "app/api/admin/data-reset/route.ts",
      "app/api/admin/termination-requests/route.ts",
      "app/api/attendance/feature-permissions/route.ts",
      "lib/attendance-reconcile.ts",
      "app/api/complaints/route.ts",
      "app/api/hotels/check-out/route.ts",
      "app/api/hotels/housekeeping/route.ts",
      "app/api/hotels/housekeeping/staff/route.ts",
      "app/api/hotels/maintenance/route.ts",
      "app/api/inventory/variance/route.ts",
      "app/api/inventory/[id]/top-up/route.ts",
    ];

    for (const rel of routes) {
      const content = readFileSync(join(process.cwd(), rel), "utf8");
      expect(content).toContain("@/lib/db/user-sql");
      expect(content).toContain("role::text");
    }
  });

  it("implements POST /api/monitoring/alert with auth, validation, and RBAC", async () => {
    expect(canAccessApiRoute("restaurantFrontDesk", "/api/monitoring/alert")).toBe(true);
    expect(canAccessApiRoute("finance", "/api/monitoring/alert")).toBe(true);

    const { POST } = await import("@/app/api/monitoring/alert/route");

    mockGetSession.mockResolvedValueOnce(null);
    const unauth = await POST(
      new Request("http://localhost/api/monitoring/alert", {
        method: "POST",
        body: JSON.stringify({ level: "error", message: "Test" }),
      }),
    );
    expect(unauth.status).toBe(401);

    mockGetSession.mockResolvedValueOnce({ id: "u-1", role: "restaurantFrontDesk" });
    const invalid = await POST(
      new Request("http://localhost/api/monitoring/alert", {
        method: "POST",
        body: JSON.stringify({ level: "error", message: "" }),
      }),
    );
    expect(invalid.status).toBe(400);

    mockGetSession.mockResolvedValueOnce({ id: "u-1", role: "restaurantFrontDesk" });
    const ok = await POST(
      new Request("http://localhost/api/monitoring/alert", {
        method: "POST",
        body: JSON.stringify({ level: "error", message: "Payment gateway timeout", context: { orderId: "o-1" } }),
      }),
    );
    expect(ok.status).toBe(200);
    expect(mockNotifyAdmins).toHaveBeenCalledTimes(1);
  });

  it("throws explicitly from unconfigured S3/R2 storage helpers", async () => {
    const { storageDownload, storageSignedUrl } = await import("@/lib/storage");
    await expect(storageDownload("b", "p")).rejects.toThrow(/not configured/i);
    await expect(storageSignedUrl("b", "p")).rejects.toThrow(/not configured/i);
  });

  it("persists and loads custom themes via settings", async () => {
    mockGetSession.mockResolvedValue({ id: "admin-1", role: "admin" });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ data: { customThemes: [] }, version: 2 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ data: { customThemes: [{ id: "t-1", name: "Sunset", config: { primary: "#f97316" } }] }, version: 3 }],
      });

    const { GET, POST } = await import("@/app/api/theme/themes/route");
    const postRes = await POST(
      new Request("http://localhost/api/theme/themes", {
        method: "POST",
        body: JSON.stringify({ id: "t-1", name: "Sunset", config: { primary: "#f97316" } }),
      }),
    );
    expect(postRes.status).toBe(200);

    const getRes = await GET();
    const list = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe("Sunset");
  });

  it("points receipt and global-search links to valid routes", () => {
    const receiptSrc = readFileSync(join(process.cwd(), "app/receipt/page.tsx"), "utf8");
    expect(receiptSrc).toContain('href="/hotels/check-in"');
    expect(receiptSrc).not.toContain('href="/hotels"');

    const searchSrc = readFileSync(join(process.cwd(), "components/global-search.tsx"), "utf8");
    expect(searchSrc).toContain('"/operations"');
    expect(searchSrc).toContain('"/hotels/housekeeping"');
    expect(searchSrc).not.toContain('href: "/maintenance"');
  });
});
