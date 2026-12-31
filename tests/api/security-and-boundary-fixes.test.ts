import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canAccessApiRoute, canAccessPageRoute } from "@/lib/roles";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockGetSession = vi.fn();
const mockRequireSession = vi.fn();
const mockRequireRole = vi.fn();
const mockRequireFinanceAccess = vi.fn();
const mockComparePassword = vi.fn();
const mockCheckConnection = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
  checkConnection: () => mockCheckConnection(),
}));

vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
  hashPassword: vi.fn(async () => "hashed"),
  comparePassword: (...args: unknown[]) => mockComparePassword(...args),
  signToken: vi.fn(() => "tok"),
}));

vi.mock("@/lib/api-auth", () => ({
  requireSession: () => mockRequireSession(),
  requireRole: (...args: unknown[]) => mockRequireRole(...args),
  requireFinanceAccess: () => mockRequireFinanceAccess(),
  requireCapability: vi.fn(async () => ({ session: { id: "u1", role: "admin" }, error: null })),
}));

vi.mock("@/lib/rate-limit", () => ({
  recordAndCheckLoginAttempt: vi.fn(async () => false),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-12T00:00:00.000Z"),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    set: vi.fn(),
    get: vi.fn(),
    getAll: vi.fn(() => []),
  })),
}));

describe("security, boundary, and backend recommendation fixes", () => {
  const originalEnv = process.env.NODE_ENV;
  const originalJwt = process.env.JWT_SECRET;
  const originalNextAuth = process.env.NEXTAUTH_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireSession.mockResolvedValue({ session: { id: "u1", role: "admin" }, error: null });
    mockRequireRole.mockResolvedValue({ session: { id: "u1", role: "admin" }, error: null });
    mockRequireFinanceAccess.mockResolvedValue({ session: { id: "fin1", role: "finance" }, error: null });
  });

  afterEach(() => {
    vi.stubEnv("NODE_ENV", originalEnv || "test");
    if (originalJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwt;
    if (originalNextAuth === undefined) delete process.env.NEXTAUTH_SECRET;
    else process.env.NEXTAUTH_SECRET = originalNextAuth;
  });

  it("keeps pure client tax engine free of @/lib/db imports", () => {
    const taxCalc = readFileSync(join(process.cwd(), "lib/tax-calc.ts"), "utf8");
    expect(taxCalc).not.toContain("@/lib/db");
    for (const rel of [
      "lib/integration-service.ts",
      "components/events/event-pricing-desk.tsx",
      "lib/hotel-receipt-print.ts",
      "components/receipt/statutory-levy-totals-section.tsx",
      "app/receipt/page.tsx",
      "app/pos/page.tsx",
      "app/gym/page.tsx",
      "app/reports/page.tsx",
    ]) {
      const src = readFileSync(join(process.cwd(), rel), "utf8");
      expect(src).not.toMatch(/from\s+["'](?:\.|@\/lib)\/tax["']/);
    }
  });

  it("registers previously unguarded pages and API prefixes in RBAC policy", () => {
    expect(canAccessPageRoute("waiterWaitress", "/performance")).toBe(true);
    expect(canAccessPageRoute("waiterWaitress", "/attendance")).toBe(true);
    expect(canAccessPageRoute("waiterWaitress", "/attendance/reports")).toBe(false);
    expect(canAccessPageRoute("manager", "/attendance/reports")).toBe(true);
    expect(canAccessPageRoute("kitchen", "/hotel-split-workspace")).toBe(false);
    expect(canAccessPageRoute("frontDesk", "/hotel-split-workspace")).toBe(true);
    expect(canAccessPageRoute("waiterWaitress", "/events")).toBe(false);
    expect(canAccessPageRoute("waiterWaitress", "/events/evt-1")).toBe(false);
    expect(canAccessPageRoute("frontDesk", "/events/evt-1")).toBe(true);
    expect(canAccessPageRoute("staff", "/payroll")).toBe(false);
    expect(canAccessPageRoute("finance", "/payroll")).toBe(true);
    expect(canAccessApiRoute("frontDesk", "/api/hotels/events")).toBe(true);
    expect(canAccessApiRoute("waiterWaitress", "/api/hotels/events")).toBe(false);
    expect(canAccessApiRoute("kitchen", "/api/kitchen/close-day")).toBe(true);
    expect(canAccessApiRoute("staff", "/api/sync")).toBe(true);
  });

  it("blocks /api/hotels/events and /api/menu/[id] GET without an active session", async () => {
    const unauth = new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
    mockRequireSession.mockResolvedValue({ session: null, error: unauth });

    const { GET: getHotelEvents } = await import("@/app/api/hotels/events/route");
    const evRes = await getHotelEvents(new Request("http://localhost/api/hotels/events"));
    expect(evRes.status).toBe(401);

    const { GET: getMenuById } = await import("@/app/api/menu/[id]/route");
    const menuRes = await getMenuById(new Request("http://localhost/api/menu/m1"), {
      params: Promise.resolve({ id: "m1" }),
    });
    expect(menuRes.status).toBe(401);

    const { GET: getMenuList } = await import("@/app/api/menu/route");
    const menuListUnauth = await getMenuList();
    expect(menuListUnauth.status).toBe(401);

    mockRequireSession.mockResolvedValueOnce({
      session: { id: "u-hk", role: "housekeeping" },
      error: null,
    });
    const menuListForbidden = await getMenuList();
    expect(menuListForbidden.status).toBe(403);
  });

  it("blocks hardcoded default password override when DB user exists or is deactivated", async () => {
    const { POST: loginPost } = await import("@/app/api/auth/login/route");

    // Existing admin who changed their password must NOT be bypassed by hardcoded default password
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          email: "admin@kumbisaly.com",
          name: "System Administrator",
          role: "admin",
          password_hash: "$2b$10$customChangedHash000000000000000000000000000000000000",
          email_verified: true,
          is_active: true,
        },
      ],
    });
    mockComparePassword.mockResolvedValueOnce(false);

    const overrideRes = await loginPost(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "admin@kumbisaly.com", password: "Admin@123456!" }),
      }),
    );
    expect(overrideRes.status).toBe(401);

    // Deactivated default account must stay deactivated
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          email: "admin@kumbisaly.com",
          name: "System Administrator",
          role: "admin",
          password_hash: "hash",
          email_verified: true,
          is_active: false,
        },
      ],
    });
    const deactivatedRes = await loginPost(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "admin@kumbisaly.com", password: "Admin@123456!" }),
      }),
    );
    expect(deactivatedRes.status).toBe(401);
    const deactivatedJson = await deactivatedRes.json();
    expect(deactivatedJson.code).toBe("account_deactivated");

    // Empty/null users.password_hash must fall back cleanly to staff_profiles.password_hash
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "u-staff-1",
          email: "staff@kumbisaly.com",
          name: "Staff Member",
          role: "waiterWaitress",
          password_hash: null,
          staff_password_hash: "staff-hash",
          email_verified: true,
          is_active: true,
        },
      ],
    });
    mockComparePassword.mockResolvedValueOnce(true);

    const staffFallbackRes = await loginPost(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "staff@kumbisaly.com", password: "ValidStaffPassword123!" }),
      }),
    );
    expect(staffFallbackRes.status).toBe(200);
    const staffFallbackJson = await staffFallbackRes.json();
    expect(staffFallbackJson.success).toBe(true);
    expect(staffFallbackJson.user.role).toBe("waiterWaitress");

    // Seeded default role account with non-bcrypt placeholder hash & unverified flag upgrades safely
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000009",
          email: "waiter@kumbisaly.com",
          name: "Service Waiter",
          role: "waiterWaitress",
          password_hash: "seeded!",
          email_verified: false,
          is_active: true,
        },
      ],
    });
    mockComparePassword.mockResolvedValueOnce(false);
    const seededDefaultRes = await loginPost(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "waiter@kumbisaly.com", password: "Waiter@123456!" }),
      }),
    );
    expect(seededDefaultRes.status).toBe(200);
    const seededDefaultJson = await seededDefaultRes.json();
    expect(seededDefaultJson.success).toBe(true);
    expect(seededDefaultJson.user.role).toBe("waiterWaitress");
  });

  it("provides non-PII public order tracking via GET /api/public/track/[orderNumber]", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: "ko-1",
            ordernumber: "ORD-1001",
            status: "preparing",
            ordertype: "dine-in",
            total: "120.50",
            createdat: "2026-12-12T10:00:00.000Z",
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ name: "Jollof Rice", quantity: 2, price: "60.25" }],
      });

    const { GET } = await import("@/app/api/public/track/[orderNumber]/route");
    const res = await GET(new Request("http://localhost/api/public/track/ORD-1001"), {
      params: Promise.resolve({ orderNumber: "ORD-1001" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      orderNumber: "ORD-1001",
      status: "preparing",
      orderType: "dine-in",
      total: 120.5,
      date: "2026-12-12T10:00:00.000Z",
      items: [{ name: "Jollof Rice", quantity: 2, price: 60.25 }],
    });
    expect(body.customerName).toBeUndefined();
  });

  it("updates both transaction_logs and canonical_financial_ledger on finance exception resolution", async () => {
    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ transaction_id: "TRX-1", metadata: { source: "shared" } }] })
      .mockResolvedValue({ rows: [] });
    mockTransaction.mockImplementationOnce(async (cb) => cb({ query: clientQuery }));

    const { PATCH } = await import("@/app/api/finance/exceptions/route");
    const res = await PATCH(
      new Request("http://localhost/api/finance/exceptions", {
        method: "PATCH",
        body: JSON.stringify({
          transactionId: "TRX-1",
          source: "hotel",
          reason: "Reclassified hotel settlement entry",
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE canonical_financial_ledger"),
      expect.arrayContaining(["hotel", expect.any(String), "TRX-1"]),
    );
  });

  it("runs canonical backfill at most once per cold start during P&L reads", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const { GET } = await import("@/app/api/finance/pnl/route");

    await GET(new Request("http://localhost/api/finance/pnl"));
    const firstCallCount = mockQuery.mock.calls.length;
    await GET(new Request("http://localhost/api/finance/pnl"));
    const secondDelta = mockQuery.mock.calls.length - firstCallCount;

    // Second GET runs only the 4 read queries (departments, exceptions, complimentary, unpaid liabilities) without repeating the 2 backfill writes
    expect(secondDelta).toBe(4);
  });

  it("returns 503 database_unavailable on forgot-password and reset-password when database is unreachable", async () => {
    mockQuery.mockRejectedValueOnce(new Error("Neon database connection string is not defined"));
    const { POST: forgotPost } = await import("@/app/api/auth/forgot-password/route");
    const forgotRes = await forgotPost(
      new Request("http://localhost/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "user@example.com" }),
      }),
    );
    expect(forgotRes.status).toBe(503);
    const forgotJson = await forgotRes.json();
    expect(forgotJson.code).toBe("database_unavailable");

    mockQuery.mockRejectedValueOnce(Object.assign(new Error("ECONNREFUSED"), { code: "08001" }));
    const { POST: resetPost } = await import("@/app/api/auth/reset-password/route");
    const resetRes = await resetPost(
      new Request("http://localhost/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "user@example.com",
          token: "tok",
          password: "StrongPassword123!",
        }),
      }),
    );
    expect(resetRes.status).toBe(503);
    const resetJson = await resetRes.json();
    expect(resetJson.code).toBe("database_unavailable");
  });

  it("enforces handler-level auth inside /api/blob, /api/units, /api/system/time, and /api/system/version", async () => {
    const unauth = new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
    mockRequireSession.mockResolvedValue({ session: null, error: unauth });
    mockRequireRole.mockResolvedValue({ session: null, error: unauth });

    const { GET: getBlob } = await import("@/app/api/blob/route");
    const blobRes = await getBlob(new Request("http://localhost/api/blob?pathname=test.png") as never);
    expect(blobRes.status).toBe(401);

    const { GET: getUnits } = await import("@/app/api/units/route");
    const unitsRes = await getUnits();
    expect(unitsRes.status).toBe(401);

    const { GET: getSystemTime } = await import("@/app/api/system/time/route");
    const timeRes = await getSystemTime();
    expect(timeRes.status).toBe(401);

    const { GET: getSystemVersion } = await import("@/app/api/system/version/route");
    const versionRes = await getSystemVersion(new Request("http://localhost/api/system/version") as never);
    expect(versionRes.status).toBe(401);
  });

  it("treats login, tracking, auth verification, and unauthorized routes as public unauthenticated paths", async () => {
    const { isPublicUnauthenticatedPath } = await import("@/lib/public-routes");
    expect(isPublicUnauthenticatedPath("/login")).toBe(true);
    expect(isPublicUnauthenticatedPath("/sign-up")).toBe(false);
    expect(isPublicUnauthenticatedPath("/auth/verify")).toBe(true);
    expect(isPublicUnauthenticatedPath("/unauthorized")).toBe(true);
    expect(isPublicUnauthenticatedPath("/track/ORD-TEST-001")).toBe(true);
    expect(isPublicUnauthenticatedPath("/pos")).toBe(false);
    expect(isPublicUnauthenticatedPath("/events/evt-1")).toBe(false);
  });
});
